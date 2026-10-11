(function () {
  const namespace = globalThis.UnipaExt || {};

  function extractDueDate(input) {
    const text = String(input || "");
    const matches = Array.from(text.matchAll(/(\d{4})[\/-年](\d{1,2})[\/-月](\d{1,2})日?(?:\([^)]*\))?(?:\s+(\d{1,2}):(\d{2}))?/g));
    if (matches.length) {
      const match = matches[matches.length - 1];
      const date = new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        match[4] === undefined ? 23 : Number(match[4]),
        match[5] === undefined ? 59 : Number(match[5]),
        59
      );
      return Number.isNaN(date.getTime()) ? null : date;
    }

    const partial = text.match(/(?:^|[^\d])(\d{1,2})[\/-月](\d{1,2})日?(?:\([^)]*\))?(?:\s+(\d{1,2}):(\d{2}))?/);
    if (!partial) return null;
    const now = new Date();
    let date = new Date(now.getFullYear(), Number(partial[1]) - 1, Number(partial[2]), partial[3] ? Number(partial[3]) : 23, partial[4] ? Number(partial[4]) : 59, 59);
    if (date.getTime() < now.getTime() - 2 * 86400000) date.setFullYear(date.getFullYear() + 1);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function sortDeadlinesByDate(deadlines) {
    return [...(deadlines || [])].sort((left, right) => {
      const leftDate = extractDueDate(left.date || left.dueAt || "");
      const rightDate = extractDueDate(right.date || right.dueAt || "");
      return (leftDate?.getTime() ?? Number.MAX_SAFE_INTEGER) - (rightDate?.getTime() ?? Number.MAX_SAFE_INTEGER);
    });
  }

  function formatRelative(input) {
    const due = input instanceof Date ? input : extractDueDate(input);
    if (!due) return "期限未定";
    const diff = due.getTime() - Date.now();
    const days = Math.ceil(diff / 86400000);
    if (diff < 0) return "期限切れ";
    if (days === 0) return "本日";
    if (days === 1) return "明日";
    return `残り${days}日`;
  }

  namespace.dateUtils = { extractDueDate, sortDeadlinesByDate, formatRelative };
  globalThis.UnipaExt = namespace;
})();
