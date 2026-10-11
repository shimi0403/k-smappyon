(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const COUNTER_CLASS = "unipa-questionnaire-counter";
  const SUMMARY_CLASS = "unipa-questionnaire-counter-summary";
  let observer = null;
  let timer = null;
  let started = false;
  const trackedFields = [];

  function normalize(value) {
    return String(value || "").replace(/[\s　]+/g, " ").trim();
  }

  function isQuestionnairePage() {
    const route = namespace.pageContext?.detectPageType?.();
    if (route === "questionnaires") return true;
    const text = normalize(Array.from(document.querySelectorAll(".ui-breadcrumb, #funcHeader, #funcContent h1, #funcContent h2"))
      .map((element) => element.textContent)
      .join(" "));
    return /アンケート|授業評価/.test(text);
  }

  function readLimit(field, kind) {
    const names = kind === "max"
      ? ["maxlength", "data-p-maxlength", "data-maxlength", "data-max-length"]
      : ["minlength", "data-p-minlength", "data-minlength", "data-min-length"];
    for (const name of names) {
      const value = Number(field.getAttribute?.(name));
      if (!Number.isFinite(value) || value < 0) continue;
      if (kind === "max" && value >= 2147483647) continue;
      if (kind === "min" && value <= 0) continue;
      return value;
    }
    return null;
  }

  function fieldValue(field) {
    if (field.matches?.("[contenteditable='true']")) return field.innerText || field.textContent || "";
    return field.value || "";
  }

  function isCandidate(field) {
    if (!field || field.closest?.("[data-unipa-extension='true'], .searchArea, .ui-selectonemenu, .ui-calendar, .ui-spinner")) return false;
    if (field.disabled || field.readOnly || field.type === "hidden") return false;
    if (field.matches("textarea, [contenteditable='true']")) return true;
    const max = readLimit(field, "max");
    const min = readLimit(field, "min");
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
    counter.textContent = `現在${count}文字`;
    counter.classList.toggle("is-error", max !== null && count > max);
    counter.classList.toggle("is-warning", min !== null && count > 0 && count < min);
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
    summary.classList.toggle("is-warning", false);
    summary.classList.toggle("is-error", false);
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
    anchor.insertAdjacentElement("afterend", counter);
    const refresh = () => updateCounter(field, counter);
    field.addEventListener("input", refresh);
    field.addEventListener("change", refresh);
    field.addEventListener("keyup", refresh);
    refresh();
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
      connect();
    });
  }

  function scan() {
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
    started = true;
    scan();
    if (!observer && document.documentElement) {
      observer = new MutationObserver((mutations) => {
        const hostOnly = mutations.every((mutation) => [...mutation.addedNodes, ...mutation.removedNodes].every((node) => {
          const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
          if (!element) return true;
          if (element.matches?.(`.${COUNTER_CLASS}, .${SUMMARY_CLASS}`)) return true;
          return Boolean(element.closest?.(`.${COUNTER_CLASS}, .${SUMMARY_CLASS}`));
        }));
        if (!hostOnly) schedule();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  function stop() {
    started = false;
    clearTimeout(timer);
    timer = null;
    observer?.disconnect();
    observer = null;
    trackedFields.length = 0;
    document.querySelectorAll(`.${COUNTER_CLASS}, .${SUMMARY_CLASS}`).forEach((node) => node.remove());
    document.querySelectorAll("[data-unipa-counter-attached]").forEach((field) => delete field.dataset.unipaCounterAttached);
  }

  namespace.questionnaireCounter = { start, stop };
  globalThis.UnipaExt = namespace;
})();
