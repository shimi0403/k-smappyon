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
    const result = await chrome.storage.local.get([keys.submittedCache, keys.revertedTasks]);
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
    }
    await chrome.storage.local.set({ [keys.submittedCache]: cache, [keys.revertedTasks]: reverted });
    namespace.utils.debugLog?.("assignment", submitted ? "提出済み記録" : "提出済み解除", {
      key,
      title: meta.title,
      lessonName: meta.lessonName,
      cacheEntries: Object.keys(cache).length
    });
  }

  function interceptAssignmentSubmission() {
    // 完了文言の表示領域はgrowl/messages/ダイアログで差があるため、既知領域を一括収集する。
    const messages = Array.from(document.querySelectorAll(".ui-messages, .ui-messages-info, .ui-growl-item, #messageArea, #messageDialogArea"));
    const completionText = messages.map((node) => node.textContent || "").join(" ").replace(/\s+/g, " ").trim();
    if (!/完了|受付|登録しました|提出しました/.test(completionText)) {
      if (!missMessageLogged && /提出/.test(completionText)) {
        missMessageLogged = true;
        namespace.utils.debugLog?.("assignment", "完了メッセージ未検出", { snippet: completionText.slice(0, 100) });
      }
      return;
    }
    const meta = getMeta();
    namespace.utils.debugLog?.("assignment", "完了メッセージ検出", {
      snippet: completionText.slice(0, 100),
      meta: { id: meta.id, title: meta.title, lessonName: meta.lessonName, date: meta.date }
    });
    const fingerprint = `${meta.id}:${completionText}`;
    if (fingerprint === lastCompletionFingerprint) return;
    lastCompletionFingerprint = fingerprint;
    namespace.submissionValidator?.clearFileEvidence?.(meta);
    setSubmitted(meta, true);
  }

  async function injectManualSubmissionButton() {
    if (namespace.pageContext?.detectPageType?.() !== "assignment") return;
    const target = document.querySelector(".btnAreaBottom .btnAreaCell.alignCenter, .btnArea .alignCenter, .ui-panel-footer");
    if (!target) return;
    const meta = getMeta();
    const key = makeCacheKey(meta);
    const result = await chrome.storage.local.get(namespace.constants.storageKeys.submittedCache);
    const cache = result[namespace.constants.storageKeys.submittedCache] || {};
    const isSubmitted = Boolean(cache[key]);

    let button = document.getElementById("custom-manual-submit-btn");
    if (!button) {
      button = document.createElement("button");
      button.id = "custom-manual-submit-btn";
      button.type = "button";
      button.className = "unipa-ext-manual-submit";
      target.appendChild(button);
    }
    button.dataset.submitted = String(isSubmitted);
    button.textContent = isSubmitted ? "提出済みマークを解除" : "提出済みとして記録";
    button.onclick = async () => {
      const next = button.dataset.submitted !== "true";
      await setSubmitted(meta, next);
      button.dataset.submitted = String(next);
      button.textContent = next ? "提出済みマークを解除" : "提出済みとして記録";
    };
  }

  namespace.submissionHandler = { interceptAssignmentSubmission, injectManualSubmissionButton, setSubmitted };
  globalThis.UnipaExt = namespace;
})();
