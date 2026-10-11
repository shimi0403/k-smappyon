(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const PANEL_ID = "unipa-submission-validator";
  const FILE_EVIDENCE_PREFIX = "ksmappyon.assignment.file.";
  const FILE_EVIDENCE_TTL_MS = 6 * 60 * 60 * 1000;
  let enabled = true;
  let installed = false;
  let refreshTimer = null;
  let uploadObserver = null;

  function normalize(value) {
    return String(value || "").replace(/\r\n?/g, "\n").trim();
  }

  function currentMeta() {
    return namespace.scanner?.scanAssignmentDetailPage?.() || null;
  }

  function assignmentEvidenceKey(meta = currentMeta()) {
    const id = normalize(meta?.id || [meta?.title, meta?.lessonName, meta?.date].filter(Boolean).join("|") || location.pathname);
    return `${FILE_EVIDENCE_PREFIX}${id}`;
  }

  function readFileEvidence(meta = currentMeta()) {
    try {
      const raw = sessionStorage.getItem(assignmentEvidenceKey(meta));
      if (!raw) return null;
      const evidence = JSON.parse(raw);
      if (!evidence?.at || Date.now() - Number(evidence.at) > FILE_EVIDENCE_TTL_MS) {
        sessionStorage.removeItem(assignmentEvidenceKey(meta));
        return null;
      }
      return evidence;
    } catch (_error) {
      return null;
    }
  }

  function rememberFileEvidence(meta = currentMeta(), detail = {}) {
    if (!meta) return;
    try {
      sessionStorage.setItem(assignmentEvidenceKey(meta), JSON.stringify({
        at: Date.now(),
        name: normalize(detail.name),
        source: normalize(detail.source || "selection")
      }));
    } catch (_error) {
      // sessionStorage may be unavailable in restricted browser modes.
    }
  }

  function clearFileEvidence(meta = currentMeta()) {
    try {
      sessionStorage.removeItem(assignmentEvidenceKey(meta));
    } catch (_error) {
      // Ignore storage failures and continue with live DOM checks.
    }
  }

  function answerElement() {
    return document.querySelector("textarea.answerTextInput, textarea[id$='tstContent'], [contenteditable='true'].fr-element");
  }

  function answerText() {
    const element = answerElement();
    if (!element) return "";
    return element.matches("textarea, input") ? element.value : element.innerText || element.textContent || "";
  }

  function relevantFileInput(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== "file") return false;
    if (input.closest(".ui-fileupload, [id*='fileUpload'], [id*='fileUploader'], [class*='fileUpload']")) return true;
    return /file|upload|attach|tst/i.test(`${input.id} ${input.name} ${input.className}`);
  }

  function fileInputHasSelection() {
    return Array.from(document.querySelectorAll("input[type='file']"))
      .filter(relevantFileInput)
      .some((input) => input.files?.length > 0 || normalize(input.value));
  }

  function looksLikeFilename(value) {
    const text = normalize(value).replace(/\s+/g, " ");
    if (!text || /選択してください|選択されていません|未選択|ファイルなし|^なし$/i.test(text)) return false;
    return /[^\\/\s]+\.[A-Za-z0-9]{1,12}(?:\s|$|[（(])/u.test(text);
  }

  function uploadRowHasFile(row) {
    if (!row || row.hidden || row.getAttribute?.("aria-hidden") === "true") return false;
    const text = normalize(row.textContent).replace(/\s+/g, " ");
    if (!text) return false;
    if (looksLikeFilename(text)) return true;
    const cells = row.querySelectorAll?.("td") || [];
    return cells.length >= 2 && !/ファイルを選択|選択してください|未選択|ファイルなし/i.test(text) && /KB|MB|GB|取消|削除|アップロード/i.test(text);
  }

  function uploadedFileExistsFromDom() {
    const filenameSelectors = [
      ".ui-fileupload-filename",
      ".ui-fileupload-file-name",
      ".fileupload-filename",
      ".uploaded-file-name",
      ".attachment-name",
      "[id*='fileName']",
      "[id*='filename']",
      "[class*='fileName']",
      "[class*='filename']"
    ];
    if (Array.from(document.querySelectorAll(filenameSelectors.join(","))).some((node) => looksLikeFilename(node.textContent || node.value))) {
      return true;
    }

    const uploadRows = document.querySelectorAll(
      ".ui-fileupload-files tbody tr, .ui-fileupload-files > tr, .ui-fileupload-content tr, [id*='fileUpload'] tr, [id*='fileUploader'] tr"
    );
    if (Array.from(uploadRows).some(uploadRowHasFile)) return true;

    const hiddenTokens = Array.from(document.querySelectorAll("input[type='hidden']")).filter((input) => {
      const key = `${input.id} ${input.name}`;
      return /(?:^|[:_.-])(?:file(?:name)?|upload|attach(?:ment)?|temp)(?:$|[:_.-])/i.test(key) && normalize(input.value) && !/^(?:0|false|null|undefined)$/i.test(normalize(input.value));
    });
    if (hiddenTokens.some((input) => looksLikeFilename(input.value) || normalize(input.value).length >= 8)) return true;

    return Array.from(document.querySelectorAll(".singleTable tr, .ui-panelgrid tr, [id*='kdiTstAccordion'] tr")).some((row) => {
      const cells = row.querySelectorAll("th, td");
      if (cells.length < 2 || !/添付ファイル|提出ファイル|アップロードファイル/.test(normalize(cells[0].textContent))) return false;
      const valueCell = cells[1];
      const value = normalize(valueCell.textContent);
      if (valueCell.querySelector("a[href], button[title*='削除'], .ui-fileupload-cancel")) return true;
      return looksLikeFilename(value) || Boolean(value && !/選択してください|未選択|なし/.test(value));
    });
  }

  function hasUploadError() {
    return Array.from(document.querySelectorAll(
      ".ui-fileupload .ui-messages-error, .ui-fileupload .ui-message-error, [id*='fileUpload'] .ui-messages-error, [id*='fileUploader'] .ui-messages-error"
    )).some((node) => {
      const style = getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden" && normalize(node.textContent);
    });
  }

  function hasFileEvidence(meta = currentMeta()) {
    if (fileInputHasSelection()) return true;
    if (uploadedFileExistsFromDom()) {
      rememberFileEvidence(meta, { source: "dom" });
      return true;
    }
    return Boolean(readFileEvidence(meta));
  }

  function validate(meta = currentMeta()) {
    if (!meta) return { ok: true, errors: [], warnings: [], count: 0, meta: null };
    const errors = [];
    const warnings = [];
    const text = answerText();
    const count = namespace.utils.countCharacters(text);

    if (Number.isFinite(meta.minChars) && count < meta.minChars) {
      errors.push(`本文が${meta.minChars - count}文字不足しています（現在${count}文字／最低${meta.minChars}文字）。`);
    }
    if (Number.isFinite(meta.maxChars) && count > meta.maxChars) {
      errors.push(`本文が${count - meta.maxChars}文字超過しています（現在${count}文字／最大${meta.maxChars}文字）。`);
    }

    const requiresFile = meta.requiresFile === true || /ファイル提出/.test(meta.method || "");
    if (requiresFile && !hasFileEvidence(meta)) {
      errors.push("提出に必要なファイルが選択されていません。");
    }

    if (!requiresFile && /ウェブ提出/.test(meta.method || "") && count === 0) {
      warnings.push("提出本文が空欄です。課題の指示を確認してください。");
    }

    return { ok: errors.length === 0, errors, warnings, count, meta };
  }

  function panelTarget() {
    return document.querySelector("[id*='kdiTstAccordion'] .singleTable")?.parentElement ||
      document.querySelector("[id*='kdiTstAccordion']") ||
      document.querySelector(".btnAreaBottom, .btnArea") ||
      document.getElementById("funcContent");
  }

  function ensurePanel() {
    if (namespace.pageContext?.detectPageType?.() !== "assignment") {
      document.getElementById(PANEL_ID)?.remove();
      return null;
    }
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = document.createElement("section");
      panel.id = PANEL_ID;
      panel.className = "unipa-submission-validator";
      panel.dataset.unipaExtension = "true";
      panel.setAttribute("aria-live", "polite");
      panel.tabIndex = -1;
      const target = panelTarget();
      target?.insertAdjacentElement("afterend", panel);
    }
    return panel;
  }

  function render(result = validate()) {
    const panel = ensurePanel();
    if (!panel || !result.meta) return;
    const rules = [];
    if (result.meta.requiresFile || /ファイル提出/.test(result.meta.method || "")) rules.push("ファイル必須");

    panel.className = `unipa-submission-validator ${result.ok ? "is-ok" : "is-error"}`;
    const messages = [...result.errors, ...result.warnings];
    panel.innerHTML = "";
    const head = document.createElement("div");
    head.className = "unipa-submission-validator__head";
    const title = document.createElement("strong");
    title.textContent = result.ok ? "提出前チェック" : "提出前に修正が必要です";
    const count = document.createElement("span");
    count.textContent = `本文 ${result.count}文字`;
    head.append(title, count);
    panel.append(head);

    if (rules.length) {
      const rule = document.createElement("p");
      rule.className = "unipa-submission-validator__rules";
      rule.textContent = rules.join("／");
      panel.append(rule);
    }

    if (messages.length) {
      const list = document.createElement("ul");
      messages.forEach((message) => {
        const item = document.createElement("li");
        item.textContent = message;
        list.append(item);
      });
      panel.append(list);
    } else {
      const ok = document.createElement("p");
      ok.textContent = "現在の入力内容では必須条件を満たしています。提出前に内容をもう一度確認してください。";
      panel.append(ok);
    }
  }

  function isFinalSubmitButton(element) {
    const button = element?.closest?.("button, input[type='submit'], input[type='button'], a");
    if (!button) return null;
    const text = normalize(button.querySelector?.(".ui-button-text")?.textContent || button.value || button.textContent || button.title);
    const title = normalize(button.title);
    if (text === "提出" || /設定した内容を提出/.test(title)) return button;
    return null;
  }

  function isFileCancelButton(element) {
    return element?.closest?.(".ui-fileupload-cancel, [class*='fileupload'][class*='cancel'], button[title*='ファイル'][title*='削除']");
  }

  function intercept(event) {
    if (!enabled) return;

    if (isFileCancelButton(event.target)) {
      setTimeout(() => {
        if (!fileInputHasSelection() && !uploadedFileExistsFromDom()) clearFileEvidence();
        scheduleRender();
      }, 350);
      return;
    }

    const submit = isFinalSubmitButton(event.target);
    if (!submit) return;
    const result = validate();
    render(result);
    if (result.ok) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const panel = ensurePanel();
    panel?.scrollIntoView({ block: "center", behavior: "smooth" });
    panel?.focus?.();
  }

  function handleFileChange(event) {
    const input = event.target;
    if (!relevantFileInput(input)) return;
    const file = input.files?.[0];
    if (file || normalize(input.value)) {
      rememberFileEvidence(currentMeta(), { name: file?.name || input.value, source: "input" });
    }
    scheduleRender();
  }

  function inspectUploadState() {
    const meta = currentMeta();
    if (hasUploadError()) clearFileEvidence(meta);
    else if (uploadedFileExistsFromDom()) rememberFileEvidence(meta, { source: "dom" });
  }

  function scheduleRender() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      inspectUploadState();
      render(validate());
    }, 120);
  }

  function startUploadObserver() {
    if (uploadObserver || !document.body) return;
    uploadObserver = new MutationObserver((mutations) => {
      const relevant = mutations.some((mutation) => {
        if (mutation.type === "characterData") {
          return Boolean(mutation.target?.parentElement?.closest?.(".ui-fileupload, [id*='fileUpload'], [id*='fileUploader']"));
        }
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        return nodes.some((node) => node.nodeType === Node.ELEMENT_NODE && (
          node.matches?.(".ui-fileupload-files, .ui-fileupload-content, .ui-messages-error, [id*='fileUpload'], [id*='fileUploader']") ||
          node.querySelector?.(".ui-fileupload-files, .ui-fileupload-content, .ui-messages-error, [id*='fileUpload'], [id*='fileUploader']")
        ));
      });
      if (relevant) scheduleRender();
    });
    uploadObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function start(settings = {}) {
    enabled = settings.submissionValidationEnabled !== false;
    if (!installed) {
      installed = true;
      document.addEventListener("click", intercept, true);
      document.addEventListener("input", scheduleRender, true);
      document.addEventListener("change", handleFileChange, true);
      startUploadObserver();
    }
    if (enabled) scheduleRender();
    else document.getElementById(PANEL_ID)?.remove();
  }

  function stop() {
    enabled = false;
    document.getElementById(PANEL_ID)?.remove();
  }

  namespace.submissionValidator = {
    start,
    stop,
    render,
    clearFileEvidence
  };
  globalThis.UnipaExt = namespace;
})();
