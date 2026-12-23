(function () {
  const namespace = globalThis.UnipaExt || {};
  let lastCompletionFingerprint = "";
  // 完了メッセージ非検出のログはページload毎に1回のみ (rescan連打でのスパム防止)。
  let missMessageLogged = false;

  function getMeta() {
    return namespace.scanner.scanAssignmentDetailPage() || {
      id: namespace.scanner.makeId("assignment", "無題の課題", "", ""),
      title: "無題の課題",
      lessonName: "課題",
      date: "期限不明",
      type: "課題"
    };
  }

  function makeCacheKey(meta) {
    return meta.id || namespace.scanner.makeId("assignment", meta.title, meta.lessonName, meta.date);
  }

  async function setSubmitted(meta, submitted) {
    const keys = namespace.constants.storageKeys;
    const result = await namespace.storage.read([keys.submittedCache, keys.revertedTasks]);
    const cache = result[keys.submittedCache] || {};
    const reverted = result[keys.revertedTasks] || {};
    const key = makeCacheKey(meta);

    if (submitted) {
      cache[key] = {
        id: key,
        title: meta.title,
        lessonName: meta.lessonName,
        date: meta.date,
        type: meta.type || "課題",
        submittedAt: new Date().toISOString()
      };
      delete reverted[key];
    } else {
      delete cache[key];
      reverted[key] = true;
      // 一覧由来(makeId("課題", ...))と詳細由来(makeId("assignment", ...))でキーが異なる場合も確実に解除する
      Object.keys(cache).forEach((existingKey) => {
        if (namespace.dataProcessor?.cacheMatches?.(meta, cache[existingKey])) {
          delete cache[existingKey];
          reverted[existingKey] = true;
        }
      });
    }
    await namespace.storage.write({ [keys.submittedCache]: cache, [keys.revertedTasks]: reverted });
    namespace.utils.debugLog?.("assignment", submitted ? "提出済み記録" : "提出済み解除", {
      key,
      title: meta.title,
      lessonName: meta.lessonName,
      cacheEntries: Object.keys(cache).length
    });
  }

  function interceptAssignmentSubmission() {
    if (namespace.pageContext?.detectPageType?.() !== "assignment") return;
    // 完了文言の表示領域はgrowl/messages/ダイアログで差があるため、既知領域を一括収集する。
    const messages = Array.from(document.querySelectorAll(".ui-messages, .ui-messages-info, .ui-growl-item, #messageArea, #messageDialogArea"));
    const completionText = messages.map((node) => node.textContent || "").join(" ").replace(/\s+/g, " ").trim();
    const isTemporarySaveMessage = /一時保存|下書き/.test(completionText);
    const hasMessageCompletion = !isTemporarySaveMessage && /提出しました|提出が完了|提出を受け付け|提出受付|完了しました|登録しました/.test(completionText);
    const statusBadge = document.querySelector("#funcContent .signEndSubmit, #funcContent .singleTable .sign");
    const statusBadgeText = String(statusBadge?.textContent || "").replace(/\s+/g, " ").trim();
    const hasStatusCompletion = Boolean(
      statusBadge &&
      (namespace.dataProcessor?.isSubmittedAssignmentStatus?.(statusBadgeText, statusBadge)
        || /提出済|提出終了|提出完了|確認済|採点済/.test(statusBadgeText))
    );
    if (!hasMessageCompletion && !hasStatusCompletion) {
      if (!missMessageLogged && /提出/.test(completionText)) {
        missMessageLogged = true;
        namespace.utils.debugLog?.("assignment", "完了メッセージ未検出", { snippet: completionText.slice(0, 100) });
      }
      return;
    }
    const meta = getMeta();
    const reasonText = completionText || statusBadgeText;
    namespace.utils.debugLog?.("assignment", "完了メッセージ検出", {
      snippet: reasonText.slice(0, 100),
      meta: { id: meta.id, title: meta.title, lessonName: meta.lessonName, date: meta.date }
    });
    const fingerprint = `${meta.id}:${reasonText}`;
    if (fingerprint === lastCompletionFingerprint) return;
    lastCompletionFingerprint = fingerprint;
    syncSubmittedVisual(true);
    Promise.resolve(setSubmitted(meta, true)).then(() => {
      injectManualSubmissionButton();
      namespace.deadlineDashboard?.rescan?.();
    });
  }

  function syncSubmittedVisual(submitted) {
    document.querySelectorAll("[id*='kdiTstAccordion'] .ui-accordion-header, .singleTable, .btnAreaBottom, .btnArea").forEach((node) => {
      node.classList.toggle("unipa-item-completed", Boolean(submitted));
    });
  }

  function collectInlineAttachmentNames() {
    const names = [];
    const seen = new Set();
    const rows = Array.from(document.querySelectorAll(".singleTable tr"));
    const attachRow = rows.find((candidate) => /添付ファイル/.test(String(candidate.querySelector("td:first-child, th:first-child")?.textContent || "")));
    const cell = attachRow?.querySelector?.("td:nth-child(2)");
    if (!cell) return names;
    const add = (raw) => {
      const cleaned = String(raw || "").replace(/\s+/g, " ").trim();
      if (!cleaned || /^(?:なし|-|添付ファイル|ダウンロード|確認|開く)$/.test(cleaned)) return;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        names.push(cleaned);
      }
    };
    cell.querySelectorAll("a, .fileName, .tableDownloadRow").forEach((node) => add(node.textContent));
    if (!names.length) {
      const clone = cell.cloneNode(true);
      clone.querySelectorAll?.("button, input, .ui-button")?.forEach((node) => node.remove?.());
      add(clone.textContent);
    }
    return names;
  }

  function formatAssignmentMarkdown(meta) {
    const info = meta || {};
    const lines = [`# ${info.title || "無題の課題"}`, ""];
    if (info.lessonName) lines.push(`- 科目: ${info.lessonName}`);
    if (info.group) lines.push(`- 課題グループ: ${info.group}`);
    if (info.date) lines.push(`- 提出期間: ${info.date}`);
    if (info.method) lines.push(`- 提出方法: ${info.method}`);
    const names = Array.isArray(info.attachmentNames) ? info.attachmentNames.filter(Boolean) : [];
    if (names.length) {
      lines.push(`- 添付ファイル: ${names.join(" / ")}`);
    } else if (info.hasAttachment) {
      lines.push("- 添付ファイル: あり");
    } else {
      lines.push("- 添付ファイル: なし");
    }
    if (info.detail) {
      lines.push("", "## 課題内容", info.detail);
    }
    return lines.join("\n");
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_error) {}
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "true");
      area.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
      document.body?.append(area);
      area.select();
      const copied = document.execCommand?.("copy") === true;
      area.remove();
      return copied;
    } catch (_error) {
      return false;
    }
  }

  function readMultilineDetail() {
    const rows = Array.from(document.querySelectorAll(".singleTable tr"));
    const detailRow = rows.find((candidate) => /課題内容/.test(String(candidate.querySelector("td:first-child, th:first-child")?.textContent || "")));
    const cell = detailRow?.querySelector?.("td:nth-child(2)");
    if (!cell) return "";
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        parts.push(String(node.textContent || ""));
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === "BR") {
        parts.push("\n");
        return;
      }
      const isBlock = /^(?:P|DIV|LI|TR|H[1-6]|PRE|BLOCKQUOTE)$/.test(tag);
      if (isBlock && parts.length && !parts[parts.length - 1].endsWith("\n")) parts.push("\n");
      Array.from(node.childNodes || []).forEach(walk);
      if (isBlock && parts.length && !parts[parts.length - 1].endsWith("\n")) parts.push("\n");
    };
    walk(cell);
    return parts.join("")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[ \t\u3000]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function resolveAssignmentCopyMeta() {
    const meta = getMeta();
    const multilineDetail = readMultilineDetail();
    const inlineNames = collectInlineAttachmentNames();
    let cachedNames = [];
    try {
      const key = namespace.constants?.storageKeys?.assignmentDetails;
      if (key) {
        const stored = await namespace.storage.read(key);
        const rec = stored?.[key]?.[meta.id];
        if (Array.isArray(rec?.attachmentNames)) cachedNames = rec.attachmentNames;
      }
    } catch (_error) {}
    const mergedNames = Array.from(new Set([...(meta.attachmentNames || []), ...inlineNames, ...cachedNames].filter(Boolean)));
    return {
      ...meta,
      detail: multilineDetail || meta.detail || "",
      hasAttachment: Boolean(meta.hasAttachment || mergedNames.length),
      attachmentNames: mergedNames
    };
  }

  function removeAssignmentUi() {
    document.querySelectorAll(".ui-accordion-header.unipa-has-copy-btn").forEach((el) => el.classList.remove("unipa-has-copy-btn"));
    document.getElementById("unipa-assignment-copy-bar")?.remove();
    document.getElementById("unipa-copy-assignment-btn")?.remove();
    document.getElementById("custom-manual-submit-btn")?.remove();
  }

  function injectAssignmentCopyButton() {
    if (namespace.pageContext?.detectPageType?.() !== "assignment") {
      removeAssignmentUi();
      return;
    }
    const accSel = namespace.selectors?.DOM?.assignmentAccordion || "[id*='kdiTstAccordion']";
    const accHeader = document.querySelector(`${accSel} > .ui-accordion-header, ${accSel} .ui-accordion-header`);
    const table = document.querySelector(`${accSel} .singleTable, .singleTable`);
    const fallbackTarget = document.querySelector(".btnAreaBottom .btnAreaCell.alignCenter, .btnArea .alignCenter, .ui-panel-footer");
    if (!accHeader && !table && !fallbackTarget) {
      document.getElementById("unipa-assignment-copy-bar")?.remove();
      document.getElementById("unipa-copy-assignment-btn")?.remove();
      return;
    }

    let copyBtn = document.getElementById("unipa-copy-assignment-btn");
    if (!copyBtn) {
      copyBtn = document.createElement("button");
      copyBtn.id = "unipa-copy-assignment-btn";
      copyBtn.type = "button";
      copyBtn.dataset.unipaExtension = "true";
      copyBtn.className = "unipa-button unipa-ext-copy-assignment";
      copyBtn.textContent = "課題内容をコピー";
      copyBtn.title = "課題のタイトル・期限・本文・添付ファイル名をMarkdown形式でコピーします";
      if (accHeader) {
        accHeader.classList.add("unipa-has-copy-btn");
        copyBtn.classList.add("is-in-accordion-header");
        accHeader.appendChild(copyBtn);
      } else if (table && table.parentElement) {
        let bar = document.getElementById("unipa-assignment-copy-bar");
        if (!bar) {
          bar = document.createElement("div");
          bar.id = "unipa-assignment-copy-bar";
          bar.className = "unipa-assignment-copy-bar";
          bar.dataset.unipaExtension = "true";
          table.insertAdjacentElement("beforebegin", bar);
        }
        bar.appendChild(copyBtn);
      } else if (fallbackTarget) {
        fallbackTarget.appendChild(copyBtn);
      }
    }

    copyBtn.onclick = async (event) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      const payload = formatAssignmentMarkdown(await resolveAssignmentCopyMeta());
      const ok = await copyTextToClipboard(payload);
      clearTimeout(copyBtn._resetTimer);
      copyBtn.dataset.copied = ok ? "true" : "error";
      copyBtn.textContent = ok ? "コピーしました" : "コピーできませんでした";
      copyBtn._resetTimer = window.setTimeout(() => {
        if (!copyBtn.isConnected) return;
        delete copyBtn.dataset.copied;
        copyBtn.textContent = "課題内容をコピー";
      }, 1800);
    };
  }

  async function injectManualSubmissionButton() {
    if (namespace.pageContext?.detectPageType?.() !== "assignment") return;
    injectAssignmentCopyButton();
    const target = document.querySelector(".btnAreaBottom .btnAreaCell.alignCenter, .btnArea .alignCenter, .ui-panel-footer");
    if (!target) return;
    const meta = getMeta();
    const key = makeCacheKey(meta);
    const result = await namespace.storage.read(namespace.constants.storageKeys.submittedCache);
    const cache = result[namespace.constants.storageKeys.submittedCache] || {};
    const isSubmitted = Boolean(cache[key] || namespace.dataProcessor?.isSubmitted?.(meta, cache));

    let button = document.getElementById("custom-manual-submit-btn");
    if (!button) {
      button = document.createElement("button");
      button.id = "custom-manual-submit-btn";
      button.type = "button";
      button.dataset.unipaExtension = "true";
      button.className = "unipa-button is-primary unipa-ext-manual-submit";
      target.appendChild(button);
    }
    button.dataset.submitted = String(isSubmitted);
    button.textContent = isSubmitted ? "提出済みマークを解除" : "提出済みとして記録";
    syncSubmittedVisual(isSubmitted);
    button.onclick = async () => {
      const next = button.dataset.submitted !== "true";
      await setSubmitted(meta, next);
      button.dataset.submitted = String(next);
      button.textContent = next ? "提出済みマークを解除" : "提出済みとして記録";
      syncSubmittedVisual(next);
      namespace.deadlineDashboard?.rescan?.();
    };
  }

  namespace.submissionHandler = {
    interceptAssignmentSubmission,
    injectManualSubmissionButton,
    injectAssignmentCopyButton,
    removeAssignmentUi,
    formatAssignmentMarkdown,
    setSubmitted
  };
  globalThis.UnipaExt = namespace;
})();
