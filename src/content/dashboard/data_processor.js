(function () {
  const namespace = globalThis.UnipaExt || {};

  // 一覧行と課題詳細ページは取得元が違い、タイトル・科目名・提出期限の文字列が微妙にずれる。
  // 【…】等の装飾と空白を除いた中身で比較し、科目名は含まれ合い (部分一致) で救済する。
  function normalizeTitleText(value) {
    return String(value || "")
      .replace(/【[^】]*】/g, "")
      .replace(/\([^)]*\)|（[^）]*）/g, "")
      .replace(/[\s\u3000]+/g, "")
      .toLowerCase();
  }

  function courseSharesWithin(parent, child) {
    const a = String(parent || "").replace(/[\s\u3000]+/g, "");
    const b = String(child || "").replace(/[\s\u3000]+/g, "");
    if (!a || !b) return true;
    if (a === b) return true;
    const short = a.length <= b.length ? a : b;
    const long = a.length <= b.length ? b : a;
    return long.length >= 4 ? long.includes(short) : a === b;
  }

  // 空白と大小だけを無視した素の題名。装飾を削ると別タスクが同一化する場合の同一判定に使う。
  function normalizeRawText(value) {
    return String(value || "").replace(/[\s\u3000]+/g, "").toLowerCase();
  }

  function isTitlePayloadMatch(itemTitle, cacheTitle) {
    const item = normalizeTitleText(itemTitle);
    const cache = normalizeTitleText(cacheTitle);
    if (!item || !cache) return false;
    if (item === cache) {
      // 装飾除去後が6文字未満の短題名 (「【第1回】レポート」→「レポート」) は、
      // 素の題名も同じときだけ同一とみなす。番号・回が違う別タスクを飲み込まない。
      if (item.length >= 6) return true;
      return normalizeRawText(itemTitle) === normalizeRawText(cacheTitle);
    }
    // 部分一致は6文字未満にしない。短い題名(「課題3」等)は別課題のcacheに飲み込まれる。
    if (item.length < 6 || cache.length < 6) return false;
    return item.includes(cache) || cache.includes(item);
  }

  function cacheMatches(item, cacheItem) {
    if (!item || !cacheItem) return false;
    if (item.id && cacheItem.id && item.id === cacheItem.id) return true;
    return isTitlePayloadMatch(item.title, cacheItem.title)
      && courseSharesWithin(item.lessonName, cacheItem.lessonName);
  }

  function isExpired(item, now = Date.now()) {
    const due = namespace.dateUtils.extractDueDate(item?.date || item?.dueAt || "");
    return Boolean(due && due.getTime() < now);
  }

  function isSubmitted(item, submittedCache) {
    return Object.values(submittedCache || {}).some((cacheItem) => cacheMatches(item, cacheItem));
  }

  function isIncomplete(item, submittedCache, now = Date.now()) {
    return Boolean(item?.title) && !isSubmitted(item, submittedCache) && !isExpired(item, now);
  }

  function deduplicateAndSort(rawItems, submittedCache) {
    const byId = new Map();
    const now = Date.now();
    (rawItems || []).forEach((item) => {
      if (!isIncomplete(item, submittedCache, now)) return;
      const key = item.id || namespace.scanner.makeId(item.type, item.title, item.lessonName, item.date);
      byId.set(key, { ...item, id: key, status: item.status || "unsubmitted" });
    });
    return namespace.dateUtils.sortDeadlinesByDate(Array.from(byId.values()));
  }

  function cleanExpiredCache(submittedCache, cleanupDays = 7) {
    const next = { ...(submittedCache || {}) };
    const days = Math.max(0, Number(cleanupDays) || 0);
    if (days === 0) return { submittedCache: next, cacheModified: false };
    const now = Date.now();
    let cacheModified = false;

    Object.keys(next).forEach((key) => {
      const due = namespace.dateUtils.extractDueDate(next[key]?.date || "");
      if (due && now > due.getTime() + days * 86400000) {
        delete next[key];
        cacheModified = true;
      }
    });
    return { submittedCache: next, cacheModified };
  }

  namespace.dataProcessor = { deduplicateAndSort, cleanExpiredCache, isExpired, isSubmitted, cacheMatches };
  globalThis.UnipaExt = namespace;
})();
