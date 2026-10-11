(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};
  let config = null;
  let started = false;
  let changed = false;
  let saving = false;
  let saveTimer = null;
  let observer = null;
  let banner = null;
  let toast = null;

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

  function ensureCharacterCounter() {
    const textarea = document.querySelector("textarea[id*='tstContent'], textarea.answerTextInput");
    const limits = findCharacterLimits();
    if (!textarea || !limits) return;

    let counter = document.getElementById("unipa-character-counter");
    if (!counter) {
      counter = document.createElement("div");
      counter.id = "unipa-character-counter";
      counter.className = "unipa-ext-character-counter";
      counter.setAttribute("role", "status");
      textarea.insertAdjacentElement("afterend", counter);
    }

    const update = () => {
      const count = Array.from(textarea.value || "").length;
      counter.dataset.state = count > limits.max ? "over" : count < limits.min ? "under" : "ok";
      counter.textContent = `${count}文字`;
    };

    if (counter.dataset.bound !== "true") {
      textarea.addEventListener("input", update);
      counter.dataset.bound = "true";
    }
    update();
  }

  function ensureUi() {
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "unipa-auto-save-banner";
      banner.className = "unipa-ext-autosave-banner";
      banner.setAttribute("role", "status");
      banner.innerHTML = '<span class="unipa-ext-autosave-dot"></span><span>未保存の変更があります</span><span class="unipa-ext-autosave-meta">自動保存待機中</span>';
      document.body.prepend(banner);
    }
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "unipa-auto-save-toast";
      toast.className = "unipa-ext-toast";
      toast.setAttribute("role", "status");
      document.body.appendChild(toast);
    }
  }

  function showBanner(visible, message) {
    if (!banner || config?.showBanner === false) return;
    banner.classList.toggle("is-visible", Boolean(visible));
    const meta = banner.querySelector(".unipa-ext-autosave-meta");
    if (meta && message) meta.textContent = message;
  }

  function showToast(message, state = "success") {
    if (!toast || config?.showToast === false) return;
    toast.textContent = message;
    toast.dataset.state = state;
    toast.classList.add("is-visible");
    window.setTimeout(() => toast?.classList.remove("is-visible"), 2400);
  }

  function resetTimer() {
    clearTimeout(saveTimer);
    saveTimer = null;
  }

  function scheduleSave() {
    if (!started || !changed || saving) return;
    if (namespace.utils.isJstMaintenanceWindow()) {
      showBanner(true, "メンテナンス中のため自動保存を停止しています");
      return;
    }
    resetTimer();
    const seconds = Math.min(300, Math.max(10, Number(config?.autosaveInterval) || 60));
    showBanner(true, `${seconds}秒後に一時保存`);
    saveTimer = window.setTimeout(() => performTemporarySave().catch(() => {}), seconds * 1000);
  }

  function markChanged(event) {
    const target = event?.target;
    if (target && target.closest?.("#custom-unipa-questionnaire-panel")) return;
    if (target && !target.matches?.("textarea, input:not([type='hidden']):not([type='button']):not([type='submit']), select, [contenteditable='true']")) return;
    changed = true;
    showBanner(true, "自動保存待機中");
    scheduleSave();
  }

  function waitForResult(timeoutMs = 7000) {
    return new Promise((resolve) => {
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        const text = Array.from(document.querySelectorAll(".ui-messages-info, .ui-growl-item, #messageDialogArea, .ui-messages-error"))
          .map((node) => node.textContent || "").join(" ");
        if (/保存|登録|完了/.test(text)) {
          clearInterval(timer);
          resolve({ ok: true });
          return;
        }
        if (/エラー|失敗|入力してください/.test(text)) {
          clearInterval(timer);
          resolve({ ok: false, message: text.trim() });
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          clearInterval(timer);
          resolve({ ok: true, uncertain: true });
        }
      }, 180);
    });
  }

  async function performTemporarySave() {
    if (!started || saving || !changed) return false;
    if (namespace.utils.isJstMaintenanceWindow()) {
      showBanner(true, "メンテナンス中のため自動保存を停止しています");
      showToast("定期メンテナンス中(2:00〜5:00)のため一時保存しませんでした", "error");
      return false;
    }
    const saveButton = getSaveButton();
    if (!saveButton) {
      showToast("一時保存ボタンを確認できませんでした", "error");
      return false;
    }

    saving = true;
    resetTimer();
    showBanner(true, "一時保存中…");
    saveButton.click();

    const confirmDeadline = Date.now() + 3500;
    while (Date.now() < confirmDeadline) {
      const confirmButton = getConfirmButton();
      if (confirmButton) {
        confirmButton.click();
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    const result = await waitForResult();
    saving = false;
    if (result.ok) {
      changed = false;
      showBanner(false);
      showToast(result.uncertain ? "一時保存を実行しました" : "一時保存しました");
      return true;
    }

    // 予備経路: クリック無反応時は直接POSTを1回試す
    const retryButton = getSaveButton();
    if (retryButton) {
      const fallback = await namespace.utils.postPartialForm?.(retryButton);
      namespace.utils.debugLog?.("autosave", "予備経路", fallback);
      if (fallback?.ok) {
        changed = false;
        showBanner(false);
        showToast("一時保存しました");
        return true;
      }
    }

    showBanner(true, "保存を確認してください");
    showToast("一時保存を確認できませんでした", "error");
    return false;
  }

  function start(settings) {
    config = { ...(config || {}), ...(settings || {}) };
    if (!isAssignmentPage()) {
      stop();
      document.getElementById("unipa-auto-save-banner")?.remove();
      document.getElementById("unipa-auto-save-toast")?.remove();
      return;
    }
    if (started) {
      scheduleSave();
      return;
    }

    started = true;
    ensureUi();
    ensureCharacterCounter();
    document.addEventListener("input", markChanged, true);
    document.addEventListener("change", markChanged, true);
    observer = new MutationObserver((mutations) => {
      if (mutations.some((mutation) => Array.from(mutation.addedNodes).some((node) => node.nodeType === 1 && node.matches?.(".ui-fileupload-files tr")))) {
        changed = true;
        scheduleSave();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function stop() {
    resetTimer();
    if (!started) return;
    started = false;
    document.removeEventListener("input", markChanged, true);
    document.removeEventListener("change", markChanged, true);
    observer?.disconnect();
    observer = null;
    document.getElementById("unipa-character-counter")?.remove();
    banner?.remove();
    toast?.remove();
    banner = null;
    toast = null;
    changed = false;
    saving = false;
  }

  namespace.autoSave = {
    start,
    stop
  };
  globalThis.UnipaExt = namespace;
})();
