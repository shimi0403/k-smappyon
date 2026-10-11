(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const DAYS = ["月", "火", "水", "木", "金", "土"];
  const MAX_PERIOD = 7;

  function normalize(value) {
    return String(value || "").replace(/[\s　]+/g, " ").trim();
  }

  function isEmptyCell(value) {
    const text = normalize(value);
    return !text || /^(?:-|－|―|なし|休講|未登録)$/u.test(text);
  }

  function findPeriod(value) {
    const text = normalize(value);
    const marked = text.match(/(?:第\s*)?(\d{1,2})\s*(?:時限|限|講時|校時)/u);
    const plain = text.match(/^\s*(\d{1,2})\s*$/u);
    const match = marked || plain;
    const period = match ? Number(match[1]) : NaN;
    return Number.isInteger(period) && period >= 1 && period <= 12 ? period : null;
  }

  function findDay(value) {
    const match = normalize(value).match(/([月火水木金土日])(?:曜(?:日)?)?/u);
    return match?.[1] || null;
  }

  function firstValue(values, pattern) {
    const entry = Object.entries(values || {}).find(([key]) => pattern.test(normalize(key)));
    return entry ? normalize(entry[1]) : "";
  }

  function addCourse(matrix, day, period, title) {
    if (!DAYS.includes(day) || !Number.isInteger(period) || period < 1 || period > 12) return;
    const key = `${day}:${period}`;
    if (!matrix.has(key)) matrix.set(key, new Set());
    const clean = normalize(title);
    if (clean && !isEmptyCell(clean)) matrix.get(key).add(clean);
  }

  function parseEntries(entries) {
    const matrix = new Map();

    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      const values = entry?.values || {};
      const pairs = Object.entries(values);
      const periodValue = firstValue(values, /時限|講時|校時|限/u);
      const explicitPeriod = findPeriod(periodValue) || findPeriod(entry?.period);

      // Matrix-shaped timetable: one row per period and weekday columns.
      if (explicitPeriod) {
        pairs.forEach(([header, value]) => {
          const day = findDay(header);
          if (!day || isEmptyCell(value)) return;
          addCourse(matrix, day, explicitPeriod, value);
        });
      }

      // List-shaped timetable: one course per row with weekday/period columns.
      const explicitDay = findDay(firstValue(values, /曜日|曜/u)) || findDay(entry?.day) || findDay(entry?.period);
      const rowText = [entry?.title, ...(entry?.cells || []), ...Object.values(values)].map(normalize).filter(Boolean);
      const fallbackDay = explicitDay || rowText.map(findDay).find(Boolean);
      const fallbackPeriod = explicitPeriod || rowText.map(findPeriod).find(Boolean);
      if (fallbackDay && fallbackPeriod) {
        const title = entry?.title || firstValue(values, /科目|授業|講義|名称/u) || rowText.find((value) => {
          return value.length >= 2 && !findDay(value) && !/^\d{1,2}(?:時限|限)?$/u.test(value);
        });
        addCourse(matrix, fallbackDay, fallbackPeriod, title || "授業");
      }
    });

    const occupiedPeriods = Array.from(matrix.keys()).map((key) => Number(key.split(":")[1])).filter(Number.isFinite);
    const maxPeriod = Math.max(5, Math.min(MAX_PERIOD, occupiedPeriods.length ? Math.max(...occupiedPeriods) : 5));
    const rows = [];
    const free = [];

    const cells = Object.create(null);
    DAYS.forEach((day) => {
      for (let period = 1; period <= maxPeriod; period += 1) {
        const courses = Array.from(matrix.get(`${day}:${period}`) || []);
        const occupied = courses.length > 0;
        // 1限を除き、授業が登録されていない時限はすべて空きコマとして扱う。
        const isFree = !occupied && period >= 2;
        const item = { day, period, courses, occupied, free: isFree };
        rows.push(item);
        cells[`${day}:${period}`] = item;
        if (isFree) free.push(item);
      }
    });

    return { days: DAYS, maxPeriod, rows, cells, free, hasData: matrix.size > 0 };
  }

  function csvEscape(value) {
    return `"${String(value ?? "").replaceAll('"', '""')}"`;
  }

  function getCell(schedule, day, period) {
    return schedule?.cells?.[`${day}:${period}`] || schedule?.rows?.find((item) => item.day === day && item.period === period) || null;
  }

  function toCsv(schedule) {
    const rows = [["曜日", "時限", "状態", "授業"]];
    schedule.rows.forEach((item) => {
      rows.push([item.day, item.period, item.occupied ? "授業" : item.free ? "空きコマ" : "空き", item.courses.join("／")]);
    });
    return `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\r\n")}`;
  }

  namespace.scheduleTools = { parseEntries, getCell, toCsv, csvEscape };
  globalThis.UnipaExt = namespace;
})();
