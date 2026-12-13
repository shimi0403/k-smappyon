(function () {
  const namespace = globalThis.UnipaExt || {};

  // 期限行テキストから課題/アンケート候補を抽出する純パーサ。
  // signPortal badge が取れない構造変化 (PrimeFaces側のclass変更等) への fallback 用。
  // lesson はテキストから推定しない (科目名と誤認誘発を防ぐ)。DOM文脈の hint のみ受け付ける。
  const FULL_DATE_RE = /(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})日?(?:\([^)]*\)|（[^）]*）)?(?:\s*(\d{1,2}):(\d{2}))?/g;
  const SHORT_DATE_RE = /(?<![\d\/:])(\d{1,2})[\/](\d{1,2})(?![\d\/])(?:\([^)]*\)|（[^）]*）)?(?:\s*(\d{1,2}):(\d{2}))?/;
  const DEADLINE_LABEL_RE = /(?:提出|申込|回答)?期限(?:日|時刻|を含む)?[：:]?\s*/g;
  const TRAILING_NOISE_RE = /(?:まで|以下同様)\s*[。.]?\s*$/;

  function collapseSpaces(value) {
    return String(value || "").replace(/[\s\u3000]+/g, " ").trim();
  }

  function findDateText(raw) {
    const text = String(raw || "");
    const full = Array.from(text.matchAll(FULL_DATE_RE));
    if (full.length) return full[full.length - 1][0].trim();
    const partial = text.match(SHORT_DATE_RE);
    if (!partial) return null;
    const m = Number(partial[1]);
    const d = Number(partial[2]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return partial[0].trim();
  }

  function cleanTitle(raw, dateText) {
    let value = String(raw || "");
    if (dateText) value = value.split(dateText).join(" ");
    value = value
      .replace(/【[^】]*】/g, " ")
      .replace(DEADLINE_LABEL_RE, " ")
      .replace(TRAILING_NOISE_RE, "");
    value = collapseSpaces(value)
      // 先頭の飾り記号・区切りを落とす
      .replace(/^[・*※■◆●○▶►▸>＞:\s]+/, "")
      .replace(/[\s\u3000]*[／/|｜、,，:\s]*[-–ー]*\s*$/, "");
    return value;
  }

  // hints: { title, lesson } は DOM 側の特定 (textTitle要素 / 科目列) を優先させる。
  function parseCandidate(rawText, hints = {}) {
    const raw = String(rawText || "");
    if (!raw.trim()) return null;

    const classification = namespace.classificationUtils?.classify?.(raw) || null;
    if (!classification) return null;

    const dateText = findDateText(raw);
    if (!dateText) return null;

    const title = collapseSpaces(hints.title) || cleanTitle(raw, dateText);
    if (!title) return null;

    const lesson = collapseSpaces(hints.lesson) || null;

    return { type: classification, title, date: dateText, lesson };
  }

  // badge経路とfallback経路の "近い題名" を dataProcessor.cacheMatches 相当で統合する。
  // ID一致だけでは分離した同一タスク (badge経路の短題名 vs 行本文由来の長題名) を1本化する。
  function dedupeSimilarEntries(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const cacheMatches = namespace.dataProcessor?.cacheMatches;
    if (!cacheMatches) return list;
    const keep = [];
    list.forEach((entry) => {
      const similar = keep.some((existing) => cacheMatches(
        { title: entry.title, lessonName: entry.lessonName || "", date: entry.date || entry.dueAt || "" },
        { title: existing.title, lessonName: existing.lessonName || "", date: existing.date || existing.dueAt || "" }
      ));
      if (!similar) keep.push(entry);
    });
    return keep;
  }

  namespace.deadlineHarvest = { parseCandidate, dedupeSimilarEntries };
  globalThis.UnipaExt = namespace;
})();
