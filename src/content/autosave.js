(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};
  let config = null;
  let started = false;
  let changed = false;
  let saving = false;
  let saveTimer = null;
  let observer = null;
  let counterBinding = null;

  function isAssignmentPage() {
    return namespace.pageContext?.detectPageType?.() === "assignment" || Boolean(document.querySelector("[id*='kdiTstAccordion']"));
  }

  function getSaveButton() {
    return Array.from(document.querySelectorAll("button, input[type='button'], input[type='submit']"))
      .find((button) => {
        const text = String(button.innerText || button.textContent || button.value || "").replace(/\s+/g, "").trim();
        return text === "一時保存" && !button.disabled;
      }) || null;
  }

  function getConfirmButton() {
    return Array.from(document.querySelectorAll(".ui-confirmdialog-yes, .ui-dialog-buttonpane button, .ui-dialog-buttonpane .ui-button"))
      .find((button) => {
        if (button.offsetParent === null || button.disabled) return false;
        const text = String(button.innerText || button.textContent || button.value || "").trim();
        return ["OK", "はい", "保存"].includes(text);
      }) || null;
  }


  function findCharacterLimits() {
    const scope = document.querySelector("[id*='kdiTstAccordion']") || document;
    const content = String(scope.textContent || "").replace(/[\s　]+/g, " ");
    const match = content.match(/最小入力文字数\s*[：:]?\s*(\d+).*?最大入力文字数\s*[：:]?\s*(\d+)/);
    if (!match) return null;
    return { min: Number(match[1]), max: Number(match[2]) };
  }

  function detachCharacterCounter() {
    if (counterBinding) {
      counterBinding.textarea?.removeEventListener?.("input", counterBinding.handler);
      counterBinding = null;
    }
    document.getElementById("unipa-character-counter")?.remove();
  }

  function ensureCharacterCounter() {
    const textarea = document.querySelector("textarea[id*='tstContent'], textarea.answerTextInput");
    const limits = findCharacterLimits();
    if (!textarea || !limits) return;

    let counter = document.getElementById("unipa-character-counter");
    if (!counter) {
      counter = document.createElement("div");
      counter.id = "unipa-character-counter";
      counter.className = "unipa-ext-character-counter";
      counter.dataset.unipaExtension = "true";
      counter.setAttribute("role", "status");
      textarea.insertAdjacentElement("afterend", counter);
    }

    const update = () => {
      const count = namespace.utils?.countCharacters?.(textarea.value) ?? Array.from(textarea.value || "").length;
      counter.dataset.state = count > limits.max ? "over" : count < limits.min ? "under" : "ok";
      counter.textContent = `${count}文字`;
    };

    if (!counterBinding || counterBinding.textarea !== textarea) {
      if (counterBinding) counterBinding.textarea?.removeEventListener?.("input", counterBinding.handler);
      textarea.addEventListener("input", update);
      counterBinding = { textarea, handler: update };
    }
    update();
  }

  function resetTimer() {
    clearTimeout(saveTimer);
    saveTimer = null;
  }

  function scheduleSave() {
    if (!started || !changed || saving) return;
    if (namespace.utils.isJstMaintenanceWindow()) return;
    resetTimer();
    const seconds = Math.min(600, Math.max(10, Number(config?.autosaveInterval) || 300));
    saveTimer = window.setTimeout(() => performTemporarySave().catch(() => {}), seconds * 1000);
  }

  function markChanged(event) {
    const target = event?.target;
    if (target && target.closest?.("[data-unipa-extension], #unipa-learning-dashboard")) return;
    if (target && !target.matches?.("textarea, input:not([type='hidden']):not([type='button']):not([type='submit']), select, [contenteditable='true']")) return;
    changed = true;
    scheduleSave();
  }

  function readStatusMessages() {
    return Array.from(document.querySelectorAll(".ui-messages-info, .ui-growl-item, #messageDialogArea, .ui-messages-error"))
      .map((node) => node.textContent || "").join(" ").trim();
  }

  function waitForResult(baseline, timeoutMs = 7000) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        if (!started) {
          clearInterval(timer);
          resolve({ ok: false, stopped: true });
          return;
        }
        const text = readStatusMessages();
        if (text && text !== baseline) {
          if (/エラー|失敗|入力してください/.test(text)) {
            clearInterval(timer);
            resolve({ ok: false, message: text });
            return;
          }
          if (/保存|登録|完了/.test(text)) {
            clearInterval(timer);
            resolve({ ok: true });
            return;
          }
        }
        if (Date.now() - startedAt >= timeoutMs) {
          clearInterval(timer);
          resolve({ ok: false, uncertain: true });
        }
      }, 180);
    });
  }

  async function performTemporarySave() {
    if (!started || saving || !changed) return false;
    if (namespace.utils.isJstMaintenanceWindow()) return false;
    const hasOpenDialog = Array.from(document.querySelectorAll(".ui-dialog")).some((dialog) => {
      if (dialog.hidden || dialog.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(dialog);
      return style.display !== "none" && style.visibility !== "hidden";
    });
    if (hasOpenDialog) return false;
    const saveButton = getSaveButton();
    if (!saveButton) return false;

    saving = true;
    resetTimer();
    const baseline = readStatusMessages();
    const click = namespace.utils?.safeClick || ((node) => node.click());
    click(saveButton);

    const confirmDeadline = Date.now() + 3500;
    while (Date.now() < confirmDeadline) {
      if (!started) { saving = false; return false; }
      const confirmButton = getConfirmButton();
      if (confirmButton) {
        click(confirmButton);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    const result = await waitForResult(baseline);
    saving = false;
    if (!started || result.stopped) return false;
    if (result.ok) {
      changed = false;
      return true;
    }

    // 予備経路: クリック無反応(タイムアウト)時のみ直接POSTを1回試す (明示エラー時は二重送信しない)
    if (result.uncertain) {
      const retryButton = getSaveButton();
      if (retryButton) {
        const fallback = await namespace.utils.postPartialForm?.(retryButton);
        if (!started) return false;
        namespace.utils.debugLog?.("autosave", "予備経路", fallback);
        if (fallback?.ok) {
          changed = false;
          return true;
        }
      }
    }

    return false;
  }

  function start(settings) {
    config = { ...(config || {}), ...(settings || {}) };
    if (!isAssignmentPage()) {
      stop();
      return;
    }
    if (started) {
      scheduleSave();
      return;
    }

    started = true;
    ensureCharacterCounter();
    document.addEventListener("input", markChanged, true);
    document.addEventListener("change", markChanged, true);
    observer = new MutationObserver((mutations) => {
      let hasFileRow = false;
      let hasTextarea = false;
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes || []) {
          if (node.nodeType !== 1) continue;
          if (node.matches?.(".ui-fileupload-files tr")) hasFileRow = true;
          if (node.matches?.("textarea") || node.querySelector?.("textarea")) hasTextarea = true;
        }
      }
      if (hasTextarea) ensureCharacterCounter();
      if (hasFileRow) {
        changed = true;
        scheduleSave();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function stop() {
    resetTimer();
    if (!started) {
      detachCharacterCounter();
      return;
    }
    started = false;
    document.removeEventListener("input", markChanged, true);
    document.removeEventListener("change", markChanged, true);
    observer?.disconnect();
    observer = null;
    detachCharacterCounter();
    changed = false;
    saving = false;
  }

  namespace.autoSave = {
    start,
    stop
  };
  globalThis.UnipaExt = namespace;
})();
