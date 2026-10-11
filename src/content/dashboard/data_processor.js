(function () {
  const namespace = globalThis.UnipaExt || {};

  function cacheMatches(item, cacheItem) {
    if (!item || !cacheItem) return false;
    if (item.id && cacheItem.id && item.id === cacheItem.id) return true;
    return item.title === cacheItem.title && (!item.lessonName || !cacheItem.lessonName || item.lessonName === cacheItem.lessonName);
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

  namespace.dataProcessor = { deduplicateAndSort, cleanExpiredCache, isExpired, isSubmitted };
  globalThis.UnipaExt = namespace;
})();
