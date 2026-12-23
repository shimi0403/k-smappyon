(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};
  const DRAFT_KEY = namespace.constants?.storageKeys?.autosaveEntries || "unipa.autosave.entries";
  const DRAFT_BAR_ID = "unipa-local-draft-bar";
  const MAX_DRAFT_PAGES = 30;
  const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const LOCAL_SAVE_DEBOUNCE_MS = 1200;

  let config = null;
  let started = false;
  let changed = false;
  let dirty = false;
  let saving = false;
  let saveTimer = null;
  let localSaveTimer = null;
  let bypassBeforeUnloadUntil = 0;
  let observer = null;
  let counterBinding = null;
  let restoreCheckedKey = "";

  function isLoginPage() {
    return (namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage) === "login"
      || Boolean(document.getElementById("loginForm"));
  }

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

  function isDraftEligibleField(node) {
    if (!node || node.nodeType !== 1) return false;
    if (namespace.utils?.isExtensionNode?.(node)) return false;
    if (node.closest?.("#unipa-outage-drafts, #unipa-learning-dashboard, [data-unipa-extension]")) return false;
    if (node.matches?.("input[type='password'], input[type='hidden']")) return false;
    const isTextarea = node.tagName === "TEXTAREA";
    const isEditable = node.getAttribute?.("contenteditable") === "true" || node.classList?.contains?.("fr-element");
    if (!isTextarea && !isEditable) return false;
    if (node.disabled || node.readOnly) return false;
    // Froala エディタの裏に隠された textarea は .fr-element と二重になるため可視側を優先
    if (isTextarea && node.closest?.(".fr-box") && node.closest(".fr-box").querySelector(".fr-element[contenteditable='true']")) {
      return false;
    }
    const idOrName = `${node.id || ""} ${node.name || ""}`;
    if (/(?:search|keyword|filter|refine)/i.test(idOrName)) return false;
    return true;
  }

  function collectDraftFields() {
    const selector = namespace.selectors?.DOM?.draftTextFields
      || "textarea:not([disabled]):not([readonly]), [contenteditable='true'], .fr-element[contenteditable='true']";
    return Array.from(document.querySelectorAll(selector)).filter(isDraftEligibleField);
  }

  function getFieldKey(field, index) {
    if (field.id) return `id:${field.id}`;
    if (field.name) return `name:${field.name}`;
    const hostId = field.closest?.("[id]")?.id || "";
    return hostId ? `host:${hostId}:${index}` : `idx:${index}`;
  }

  function readFieldValue(field) {
    if (field.tagName === "TEXTAREA") return String(field.value || "");
    return String(field.innerText ?? field.textContent ?? "");
  }

  function writeFieldValue(field, value) {
    const next = String(value || "");
    if (field.tagName === "TEXTAREA") {
      field.value = next;
    } else {
      field.textContent = next;
    }
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function getLegacyDraftPageKey() {
    const norm = namespace.utils?.normalizeText || ((v) => String(v || "").replace(/[\s　]+/g, " ").trim());
    const contextHint = norm(
      document.querySelector(".cpTopArea .cpTgtName, [id*='kdiTstAccordion'] .ui-accordion-header, .enqHeaderGrid .enqName, #funcHeader h1, #funcHeader h2, #funcContent h1, #funcContent h2")?.textContent || ""
    ).slice(0, 80);
    return `${location.pathname || "/"}::${contextHint || "default"}`;
  }

  function readAssignmentItemTitle(norm) {
    const accSel = namespace.selectors?.DOM?.assignmentAccordion || "[id*='kdiTstAccordion']";
    const rows = Array.from(document.querySelectorAll(`${accSel} .singleTable tr, .singleTable tr`));
    for (const row of rows) {
      const label = norm(row.querySelector?.("th, td:first-child")?.textContent || "");
      if (/^課題名$|^アンケート名$|^テスト名$/.test(label)) {
        const val = norm(row.querySelector?.("td:nth-child(2)")?.textContent || "");
        if (val) return val.slice(0, 80);
      }
    }
    return "";
  }

  function getDraftPageKey() {
    const norm = namespace.utils?.normalizeText || ((v) => String(v || "").replace(/[\s　]+/g, " ").trim());
    const headerText = norm(document.querySelector("#funcHeader")?.textContent || "");
    const funcIdMatch = headerText.match(/\[([A-Za-z0-9]+)\]/);
    // JSF POST遷移ではlocation.pathnameが1画面遅延するため[FuncId]を優先する
    const scope = funcIdMatch ? funcIdMatch[1] : (location.pathname || "/");
    const courseSel = namespace.selectors?.DOM?.courseTopArea || ".cpTopArea .cpTgtName";
    const courseName = norm(document.querySelector(courseSel)?.textContent || "").slice(0, 80);
    const itemTitle = readAssignmentItemTitle(norm)
      || norm(document.querySelector(".enqHeaderGrid .enqName, #funcContent h1, #funcContent h2")?.textContent || "").slice(0, 80);
    const parts = [courseName, itemTitle].filter(Boolean);
    if (!parts.length) {
      const fallback = norm(document.querySelector("#funcHeader h1, #funcHeader h2")?.textContent || "").slice(0, 80);
      parts.push(fallback || "default");
    }
    return `${scope}::${parts.join("::")}`;
  }

  function formatDraftTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${mm}/${dd} ${hh}:${mi}`;
  }

  function pruneDraftMap(map) {
    const now = Date.now();
    const entries = Object.entries(map && typeof map === "object" ? map : {})
      .filter(([, item]) => item && typeof item === "object" && item.fields && typeof item.fields === "object")
      .filter(([, item]) => {
        const ts = Date.parse(item.updatedAt || "");
        return !Number.isFinite(ts) || now - ts <= DRAFT_TTL_MS;
      })
      .sort((a, b) => Date.parse(b[1].updatedAt || 0) - Date.parse(a[1].updatedAt || 0))
      .slice(0, MAX_DRAFT_PAGES);
    return Object.fromEntries(entries);
  }

  async function readDraftMap() {
    try {
      const bag = await namespace.storage?.read?.(DRAFT_KEY);
      const raw = bag?.[DRAFT_KEY];
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch (_error) {
      // 読取失敗を空mapと区別する (呼出側が全体上書きを止めるため)
      return null;
    }
  }

  async function writeDraftMap(map) {
    try {
      await namespace.storage?.write?.({ [DRAFT_KEY]: pruneDraftMap(map) });
    } catch (_error) {}
  }

  async function saveLocalDraftNow() {
    if (!started || isLoginPage()) return;
    const fields = collectDraftFields();
    if (!fields.length) return;
    const snapshot = {};
    let hasContent = false;
    fields.forEach((field, index) => {
      const val = readFieldValue(field);
      if (val.trim().length > 0) {
        snapshot[getFieldKey(field, index)] = val;
        hasContent = true;
      }
    });
    const pageKey = getDraftPageKey();
    const map = await readDraftMap();
    if (map === null) return;
    if (!hasContent) {
      if (map[pageKey]) {
        delete map[pageKey];
        await writeDraftMap(map);
      }
      return;
    }
    map[pageKey] = {
      fields: snapshot,
      updatedAt: new Date().toISOString(),
      pathname: location.pathname || "/"
    };
    await writeDraftMap(map);
  }

  function scheduleLocalDraftSave() {
    clearTimeout(localSaveTimer);
    localSaveTimer = window.setTimeout(() => {
      saveLocalDraftNow().catch(() => {});
    }, LOCAL_SAVE_DEBOUNCE_MS);
  }

  async function clearCurrentLocalDraft() {
    clearTimeout(localSaveTimer);
    localSaveTimer = null;
    document.getElementById(DRAFT_BAR_ID)?.remove();
    const pageKey = getDraftPageKey();
    const legacyKey = getLegacyDraftPageKey();
    const map = await readDraftMap();
    let changedMap = false;
    if (map?.[pageKey]) {
      delete map[pageKey];
      changedMap = true;
    }
    if (legacyKey !== pageKey && map?.[legacyKey]) {
      delete map[legacyKey];
      changedMap = true;
    }
    if (changedMap) await writeDraftMap(map);
  }

  function removeDraftRestoreBar() {
    document.getElementById(DRAFT_BAR_ID)?.remove();
  }

  async function checkAndRenderDraftRestoreBar() {
    if (!started || isLoginPage()) return;
    const fields = collectDraftFields();
    if (!fields.length) return;
    const pageKey = getDraftPageKey();
    const legacyKey = getLegacyDraftPageKey();
    if (restoreCheckedKey === pageKey && document.getElementById(DRAFT_BAR_ID)) return;
    const map = await readDraftMap();
    const saved = map?.[pageKey]?.fields ? map[pageKey] : (legacyKey !== pageKey ? map?.[legacyKey] : null);
    if (!saved?.fields || typeof saved.fields !== "object") return;

    const restorable = fields
      .map((field, index) => ({ field, key: getFieldKey(field, index) }))
      .filter(({ field, key }) => {
        const draftVal = saved.fields[key];
        return typeof draftVal === "string" && draftVal.trim().length > 0 && readFieldValue(field).trim() !== draftVal.trim();
      });
    if (!restorable.length) return;

    restoreCheckedKey = pageKey;
    removeDraftRestoreBar();
    const bar = document.createElement("div");
    bar.id = DRAFT_BAR_ID;
    bar.className = "unipa-local-draft-bar";
    bar.dataset.unipaExtension = "true";
    bar.setAttribute("role", "status");
    bar.setAttribute("aria-live", "polite");

    const stamp = formatDraftTime(saved.updatedAt);
    const msg = document.createElement("span");
    msg.className = "unipa-local-draft-bar__text";
    msg.textContent = stamp
      ? `前回の入力下書き（${stamp} 端末保存）があります。`
      : "前回の入力下書き（端末保存）があります。";

    const actions = document.createElement("div");
    actions.className = "unipa-local-draft-bar__actions";

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "unipa-local-draft-bar__btn is-primary";
    restoreBtn.textContent = "下書きを復元";
    restoreBtn.addEventListener("click", () => {
      restorable.forEach(({ field, key }) => writeFieldValue(field, saved.fields[key]));
      dirty = true;
      changed = true;
      removeDraftRestoreBar();
    });

    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.className = "unipa-local-draft-bar__btn";
    discardBtn.textContent = "下書きを削除";
    discardBtn.addEventListener("click", () => {
      clearCurrentLocalDraft().catch(() => {});
    });

    actions.append(restoreBtn, discardBtn);
    bar.append(msg, actions);

    const anchor = fields[0].closest?.("form, .singleTable, .quePanel, .ui-panel, #funcContent") || fields[0];
    anchor.insertAdjacentElement("beforebegin", bar);
  }

  function onBeforeUnload(event) {
    if (!started || !dirty || Date.now() < bypassBeforeUnloadUntil) return;
    try {
      if (document.getElementById("unipa-update-wizard")
        || document.getElementById("unipa-session-timeout-banner")
        || sessionStorage.getItem("unipa.update.wizard.active") === "1") return;
    } catch (_error) {}
    if (!collectDraftFields().some((field) => readFieldValue(field).trim().length > 0)) return;
    event.preventDefault();
    event.returnValue = "";
  }

  function onDocumentActionClick(event) {
    const target = event?.target?.closest?.("button, input[type='submit'], input[type='button'], a.ui-commandlink");
    if (!target || namespace.utils?.isExtensionNode?.(target)) return;
    const text = String(target.innerText || target.textContent || target.value || "").replace(/\s+/g, "").trim();
    if (/^(?:提出|回答|登録|一時保存|保存|確認|次へ|確定|送信|完了)/.test(text)) {
      bypassBeforeUnloadUntil = Date.now() + 6000;
    }
  }

  function onFormSubmit() {
    bypassBeforeUnloadUntil = Date.now() + 6000;
    dirty = false;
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
    if (!isAssignmentPage()) return;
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
      counter.setAttribute("aria-live", "polite");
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
    if (!started || !changed || saving || !isAssignmentPage()) return;
    if (namespace.utils?.isJstMaintenanceWindow?.()) return;
    resetTimer();
    const seconds = Math.min(600, Math.max(10, Number(config?.autosaveInterval) || 300));
    saveTimer = window.setTimeout(() => performTemporarySave().catch(() => {}), seconds * 1000);
  }

  function markChanged(event) {
    const target = event?.target;
    if (target && namespace.utils?.isExtensionNode?.(target)) return;
    if (target && target.closest?.("[data-unipa-extension], #unipa-learning-dashboard, #unipa-outage-drafts")) return;
    if (target && !target.matches?.("textarea, input:not([type='hidden']):not([type='button']):not([type='submit']):not([type='password']), select, [contenteditable='true']")) return;
    if (isDraftEligibleField(target)) {
      dirty = true;
      scheduleLocalDraftSave();
    }
    if (isAssignmentPage()) {
      changed = true;
      scheduleSave();
    }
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
    if (!started || saving || !changed || !isAssignmentPage()) return false;
    if (namespace.utils?.isJstMaintenanceWindow?.()) return false;
    const hasOpenDialog = Array.from(document.querySelectorAll(".ui-dialog")).some((dialog) => {
      if (dialog.hidden || dialog.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(dialog);
      return style.display !== "none" && style.visibility !== "hidden";
    });
    if (hasOpenDialog) return false;
    const saveButton = getSaveButton();
    if (!saveButton) return false;

    saving = true;
    bypassBeforeUnloadUntil = Date.now() + 8000;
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
      dirty = false;
      clearCurrentLocalDraft().catch(() => {});
      return true;
    }

    if (result.uncertain) {
      const retryButton = getSaveButton();
      if (retryButton) {
        const fallback = await namespace.utils?.postPartialForm?.(retryButton);
        if (!started) return false;
        namespace.utils?.debugLog?.("autosave", "予備経路", fallback);
        if (fallback?.ok) {
          changed = false;
          dirty = false;
          clearCurrentLocalDraft().catch(() => {});
          return true;
        }
      }
    }

    return false;
  }

  function start(settings) {
    config = { ...(config || {}), ...(settings || {}) };
    if (isLoginPage()) {
      stop();
      return;
    }
    if (started) {
      ensureCharacterCounter();
      checkAndRenderDraftRestoreBar().catch(() => {});
      scheduleSave();
      return;
    }

    started = true;
    ensureCharacterCounter();
    checkAndRenderDraftRestoreBar().catch(() => {});
    document.addEventListener("input", markChanged, true);
    document.addEventListener("change", markChanged, true);
    document.addEventListener("click", onDocumentActionClick, true);
    document.addEventListener("submit", onFormSubmit, true);
    window.addEventListener("beforeunload", onBeforeUnload);

    const watchRoot = namespace.utils?.getObserveBodyRoot?.() || document.documentElement;
    if (watchRoot) {
      observer = new MutationObserver((mutations) => {
        if (namespace.utils?.isExtensionMutationOnly?.(mutations)) return;
        let hasFileRow = false;
        let hasDraftField = false;
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes || []) {
            if (node.nodeType !== 1 || namespace.utils?.isExtensionNode?.(node)) continue;
            if (node.matches?.(".ui-fileupload-files tr")) hasFileRow = true;
            if (isDraftEligibleField(node) || node.querySelector?.("textarea, [contenteditable='true']")) {
              hasDraftField = true;
            }
          }
        }
        if (hasDraftField) {
          ensureCharacterCounter();
          checkAndRenderDraftRestoreBar().catch(() => {});
        }
        if (hasFileRow && isAssignmentPage()) {
          changed = true;
          dirty = true;
          scheduleSave();
        }
      });
      observer.observe(watchRoot, { childList: true, subtree: true });
    }
  }

  function stop() {
    resetTimer();
    clearTimeout(localSaveTimer);
    localSaveTimer = null;
    removeDraftRestoreBar();
    restoreCheckedKey = "";
    if (!started) {
      detachCharacterCounter();
      return;
    }
    started = false;
    document.removeEventListener("input", markChanged, true);
    document.removeEventListener("change", markChanged, true);
    document.removeEventListener("click", onDocumentActionClick, true);
    document.removeEventListener("submit", onFormSubmit, true);
    window.removeEventListener("beforeunload", onBeforeUnload);
    observer?.disconnect();
    observer = null;
    detachCharacterCounter();
    changed = false;
    dirty = false;
    saving = false;
  }

  namespace.autoSave = {
    start,
    stop,
    saveLocalDraftNow,
    clearCurrentLocalDraft,
    getDraftPageKey
  };
  globalThis.UnipaExt = namespace;
})();
