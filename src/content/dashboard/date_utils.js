(function () {
  const namespace = globalThis.UnipaExt || {};

  function buildValidatedDate(year, month, day, hour, minute) {
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return null;
    }
    const date = new Date(year, month - 1, day, hour, minute, 59);
    if (Number.isNaN(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return null;
    }
    return date;
  }

  function extractDueDate(input) {
    const text = String(input || "");
    const matches = Array.from(text.matchAll(/(\d{4})[\/-年](\d{1,2})[\/-月](\d{1,2})(?:(?:日?[（(][^）)]*[）)]\s*|日\s*|日?\s+)(\d{1,2}):(\d{2})|日?(?:[（(][^）)]*[）)])?)/g));
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const match = matches[i];
      const date = buildValidatedDate(
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] === undefined ? 23 : Number(match[4]),
        match[5] === undefined ? 59 : Number(match[5])
      );
      if (date) return date;
    }

    const partialMatches = Array.from(text.matchAll(/(?:^|[^\d])(\d{1,2})[\/月](\d{1,2})(?![\d\/])(?:(?:日?[（(][^）)]*[）)]\s*|日\s*|日?\s+)(\d{1,2}):(\d{2})|日?(?:[（(][^）)]*[）)])?)/g));
    if (!partialMatches.length) return null;
    const now = new Date();
    for (let i = partialMatches.length - 1; i >= 0; i -= 1) {
      const partial = partialMatches[i];
      const month = Number(partial[1]);
      const day = Number(partial[2]);
      const hour = partial[3] === undefined ? 23 : Number(partial[3]);
      const minute = partial[4] === undefined ? 59 : Number(partial[4]);
      let date = buildValidatedDate(now.getFullYear(), month, day, hour, minute);
      if (!date) continue;
      // 年跨ぎ（現在より約半年以上過去の月日）のみ来年扱いとし、直近の期限切れ課題が来年に化けるのを防ぐ
      if (date.getTime() < now.getTime() - 180 * 86400000) {
        date = buildValidatedDate(now.getFullYear() + 1, month, day, hour, minute) || date;
      }
      return date;
    }
    return null;
  }

  function sortDeadlinesByDate(deadlines) {
    return (deadlines || [])
      .map((item, index) => ({
        item,
        index,
        ts: extractDueDate(item?.date || item?.dueAt || "")?.getTime() ?? Number.MAX_SAFE_INTEGER
      }))
      .sort((left, right) => (left.ts - right.ts) || (left.index - right.index))
      .map((entry) => entry.item);
  }

  function formatRelative(input) {
    const due = input instanceof Date ? input : extractDueDate(input);
    if (!due || Number.isNaN(due.getTime())) return "期限未定";
    const now = new Date();
    if (due.getTime() < now.getTime()) return "期限切れ";
    // 残り時間ではなく暦日で数える。当日23:59の期限を「明日」と誤表示しない。
    const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate());
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((dueDay.getTime() - today.getTime()) / 86400000);
    if (days <= 0) return "本日";
    if (days === 1) return "明日";
    return `残り${days}日`;
  }

  namespace.dateUtils = { extractDueDate, sortDeadlinesByDate, formatRelative };
  globalThis.UnipaExt = namespace;
})();
