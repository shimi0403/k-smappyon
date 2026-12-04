(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const COUNTER_CLASS = "unipa-questionnaire-counter";
  const SUMMARY_CLASS = "unipa-questionnaire-counter-summary";
  let observer = null;
  let timer = null;
  const trackedFields = [];
  const fieldCleanups = [];
  const frameCleanups = [];

  const normalize = namespace.utils.normalizeText;

  function isQuestionnairePage() {
    const route = namespace.pageContext?.detectPageType?.();
    if (route === "questionnaires") return true;
    if (document.querySelector("[id$='dispTestTime'], [id^='funcForm:que']")) return true;
    const text = normalize(Array.from(document.querySelectorAll(".ui-breadcrumb, #funcHeader, #funcContent h1, #funcContent h2"))
      .map((element) => element.textContent)
      .join(" "));
    return /アンケート|授業評価/.test(text);
  }

  function hasOfficialLengthDisplay(field) {
    const scope = field.closest?.("td, .col_que, tr") || field.parentElement?.parentElement;
    return Boolean(scope?.querySelector?.(".answerTextLength"));
  }

  function readLimit(field, kind) {
    const names = kind === "max"
      ? ["maxlength", "data-p-maxlength", "data-maxlength", "data-max-length"]
      : ["minlength", "data-p-minlength", "data-minlength", "data-min-length"];
    for (const name of names) {
      const raw = field.getAttribute?.(name);
      if (raw === null || raw === undefined || String(raw).trim() === "") continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value <= 0) continue;
      if (kind === "max" && value >= 2147483647) continue;
      return value;
    }
    return null;
  }

  function fieldValue(field) {
    if (field.matches?.("[contenteditable='true']")) return field.innerText || field.textContent || "";
    return field.value || "";
  }

  function isCandidate(field) {
    if (!field || field.closest?.("[data-unipa-extension], .searchArea, .ui-selectonemenu, .ui-calendar, .ui-spinner")) return false;
    if (field.disabled || field.readOnly || field.type === "hidden") return false;
    const max = readLimit(field, "max");
    const min = readLimit(field, "min");
    if (hasOfficialLengthDisplay(field) && min === null && max === null) return false;
    if (field.matches("textarea, [contenteditable='true']")) return true;
    const context = normalize(field.closest("tr, td, .ui-panel, .ui-fieldset, .question, .enqQuestion")?.textContent);
    return max !== null || min !== null || /自由記述|コメント|意見|理由|回答内容|記述/.test(context);
  }

  function counterAnchor(field) {
    return field.closest(".sceditor-container, .fr-box, .ui-inputfield") || field;
  }

  function updateCounter(field, counter) {
    const count = namespace.utils.countCharacters(fieldValue(field));
    const min = readLimit(field, "min");
    const max = readLimit(field, "max");
    const overMax = max !== null && count > max;
    const underMin = min !== null && count > 0 && count < min;
    const inRange = !overMax && !underMin && (
      (min !== null && count >= min) || (min === null && max !== null && count > 0)
    );
    const parts = [`現在${count}文字`];
    if (max !== null) {
      const pct = Math.min(999, Math.round((count / max) * 100));
      parts.push(`/ ${max}文字 (${pct}%)`);
    } else if (min !== null) {
      parts.push(count >= min ? `/ ${min}文字以上 達成` : `/ 最小${min}文字`);
    }
    counter.textContent = parts.join(" ");
    counter.classList.toggle("is-error", overMax);
    counter.classList.toggle("is-warning", underMin);
    counter.classList.toggle("is-ok", inRange);
    counter.dataset.count = String(count);
    refreshSummary();
  }

  function findAnswerButton() {
    return document.querySelector(".enqFotterArea .btnAnswer, .enqFotterArea button[type='submit'], .enqFotterArea button, button.btnAnswer");
  }

  function refreshSummary() {
    for (let index = trackedFields.length - 1; index >= 0; index -= 1) {
      if (!trackedFields[index]?.isConnected) trackedFields.splice(index, 1);
    }
    const answerButton = findAnswerButton();
    let summary = document.querySelector(`.${SUMMARY_CLASS}`);
    if (!trackedFields.length || !answerButton) {
      summary?.remove();
      return;
    }
    let total = 0;
    trackedFields.forEach((field) => {
      total += namespace.utils.countCharacters(fieldValue(field));
    });
    if (!summary) {
      summary = document.createElement("span");
      summary.className = SUMMARY_CLASS;
      summary.dataset.unipaExtension = "true";
      summary.setAttribute("role", "status");
      summary.setAttribute("aria-live", "polite");
      answerButton.insertAdjacentElement("beforebegin", summary);
    }
    summary.textContent = `合計${total}文字`;
  }

  function attach(field) {
    if (!isCandidate(field) || field.dataset.unipaCounterAttached === "true") return;
    field.dataset.unipaCounterAttached = "true";
    if (!trackedFields.includes(field)) trackedFields.push(field);
    const counter = document.createElement("div");
    counter.className = COUNTER_CLASS;
    counter.dataset.unipaExtension = "true";
    counter.setAttribute("role", "status");
    counter.setAttribute("aria-live", "polite");
    const anchor = counterAnchor(field);
    const insertTarget = field === field.ownerDocument?.body && field.ownerDocument?.defaultView?.frameElement
      ? field.ownerDocument.defaultView.frameElement
      : anchor;
    insertTarget.insertAdjacentElement("afterend", counter);
    const refresh = () => updateCounter(field, counter);
    field.addEventListener("input", refresh);
    field.addEventListener("change", refresh);
    fieldCleanups.push({
      node: field,
      cleanup: () => {
        field.removeEventListener("input", refresh);
        field.removeEventListener("change", refresh);
        counter.remove();
        delete field.dataset.unipaCounterAttached;
      }
    });
    refresh();
  }

  function pruneDisconnectedCleanups() {
    for (let i = fieldCleanups.length - 1; i >= 0; i -= 1) {
      if (!fieldCleanups[i].node?.isConnected) {
        fieldCleanups[i].cleanup();
        fieldCleanups.splice(i, 1);
      }
    }
    for (let i = frameCleanups.length - 1; i >= 0; i -= 1) {
      if (!frameCleanups[i].node?.isConnected) {
        frameCleanups[i].cleanup();
        frameCleanups.splice(i, 1);
      }
    }
  }

  function attachEditorFrames() {
    document.querySelectorAll("#funcContent iframe").forEach((frame) => {
      if (frame.dataset.unipaCounterFrame === "true") return;
      frame.dataset.unipaCounterFrame = "true";
      const connect = () => {
        try {
          const body = frame.contentDocument?.body;
          if (!body || !body.isContentEditable) return;
          attach(body);
        } catch (_error) {
          // Cross-origin editor frames cannot be inspected.
        }
      };
      frame.addEventListener("load", connect);
      frameCleanups.push({
        node: frame,
        cleanup: () => {
          frame.removeEventListener("load", connect);
          delete frame.dataset.unipaCounterFrame;
        }
      });
      connect();
    });
  }

  function scan() {
    pruneDisconnectedCleanups();
    if (!isQuestionnairePage()) return;
    document.querySelectorAll("#funcContent textarea, #funcContent input[type='text'], #funcContent [contenteditable='true']").forEach(attach);
    attachEditorFrames();
    refreshSummary();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 120);
  }

  function start() {
    if (window.top !== window) return;
    scan();
    const watchRoot = document.getElementById("funcContent") || document.documentElement;
    const isRelevantRoute = isQuestionnairePage() || /\/(?:xuk|jga|jgk)\d+/i.test(location.pathname || "");
    if (!observer && watchRoot && isRelevantRoute) {
      observer = new MutationObserver((mutations) => {
        const hostOnly = mutations.every((mutation) => [...mutation.addedNodes, ...mutation.removedNodes].every((node) => {
          const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
          if (!element) return true;
          if (element.matches?.(`.${COUNTER_CLASS}, .${SUMMARY_CLASS}`)) return true;
          return Boolean(element.closest?.(`.${COUNTER_CLASS}, .${SUMMARY_CLASS}`));
        }));
        if (!hostOnly) schedule();
      });
      observer.observe(watchRoot, { childList: true, subtree: true });
    }
  }

  function stop() {
    clearTimeout(timer);
    timer = null;
    observer?.disconnect();
    observer = null;
    while (fieldCleanups.length) fieldCleanups.pop().cleanup();
    while (frameCleanups.length) frameCleanups.pop().cleanup();
    trackedFields.length = 0;
    document.querySelectorAll(`.${COUNTER_CLASS}, .${SUMMARY_CLASS}`).forEach((node) => node.remove());
    document.querySelectorAll("[data-unipa-counter-attached]").forEach((field) => delete field.dataset.unipaCounterAttached);
  }

  namespace.questionnaireCounter = { start, stop };
  globalThis.UnipaExt = namespace;
})();
