(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};

  // 科目ごとに固定される12色。30°ずつ離して判別しやすくし、
  // 境界は濃い色、背景は淡い色にして本文の可読性を保つ。
  const HUE_COUNT = 12;
  const WEEKDAY_COLORS = {
    月: "#175cd3",
    火: "#0e7490",
    水: "#067647",
    木: "#b54708",
    金: "#c11574",
    土: "#6941c6",
    日: "#d92d20"
  };

  // オンデマンド等（曜日なし）の表示色
  const ONDEMAND_COLOR = "#64748b";

  function hashString(value) {
    let hash = 2166136261;
    const input = String(value || "");
    for (let index = 0; index < input.length; index += 1) {
      hash = Math.imul(hash ^ input.charCodeAt(index), 16777619);
    }
    return hash >>> 0;
  }

  function hexToHsl(hex) {
    const value = String(hex || "").replace("#", "");
    if (!/^[0-9a-fA-F]{6}$/.test(value)) return null;
    const r = parseInt(value.slice(0, 2), 16) / 255;
    const g = parseInt(value.slice(2, 4), 16) / 255;
    const b = parseInt(value.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const light = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: Math.round(light * 100) };
    const delta = max - min;
    const sat = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let hue = 0;
    if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
    else if (max === g) hue = ((b - r) / delta + 2) / 6;
    else hue = ((r - g) / delta + 4) / 6;
    return { h: Math.round(hue * 360), s: Math.round(sat * 100), l: Math.round(light * 100) };
  }

  // 同じ曜日内で時限が進むほど少しずつ濃くする（1限が最も明るい）
  function weekdayShade(day, period) {
    const base = hexToHsl(WEEKDAY_COLORS[day]);
    if (!base) return null;
    const step = Number.isFinite(Number(period)) ? Math.min(11, Math.max(1, Number(period))) : 1;
    const light = Math.max(24, base.l - (step - 1) * 4);
    return `hsl(${base.h}, ${base.s}%, ${light}%)`;
  }

  function colorForCourse(name) {
    const hue = (hashString(name) % HUE_COUNT) * (360 / HUE_COUNT);
    return {
      border: `hsl(${hue}, 72%, 42%)`,
      soft: `hsl(${hue}, 85%, 94%)`,
      text: `hsl(${hue}, 68%, 30%)`
    };
  }

  function clearCourseColor(element) {
    if (!element) return;
    element.classList.remove("unipa-course-colored", "unipa-course-colored--row", "unipa-course-colored--cell", "unipa-weekday-colored");
    element.style.removeProperty("--unipa-course-border");
    element.style.removeProperty("--unipa-course-soft");
    element.style.removeProperty("--unipa-course-text");
    element.style.removeProperty("--unipa-weekday-color");
    element.style.removeProperty("--unipa-weekday-shade");
    if (element.dataset) delete element.dataset.courseName;
  }

  function applyCourseColor(element, name, options = {}) {
    if (!element || !name) return false;
    const palette = colorForCourse(name);
    const cls = options?.variant === "cell" || element.tagName === "TD"
      ? "unipa-course-colored--cell"
      : (element.tagName === "TR" ? "unipa-course-colored--row" : "unipa-course-colored");
    element.classList.add(cls);
    element.style.setProperty("--unipa-course-border", palette.border);
    element.style.setProperty("--unipa-course-soft", palette.soft);
    element.style.setProperty("--unipa-course-text", palette.text);
    if (element.dataset) element.dataset.courseName = String(name).slice(0, 60);
    return true;
  }

  function applyWeekdayColor(element, day, options = {}) {
    if (!element) return false;
    let color = null;
    if (day && WEEKDAY_COLORS[day]) {
      color = options.period != null ? (weekdayShade(day, options.period) || WEEKDAY_COLORS[day]) : WEEKDAY_COLORS[day];
    } else if (options.ondemand) {
      color = ONDEMAND_COLOR;
    }
    if (!color) return false;
    element.classList.add("unipa-weekday-colored");
    element.style.setProperty("--unipa-weekday-color", color);
    return true;
  }

  namespace.courseColors = {
    colorForCourse,
    clearCourseColor,
    applyCourseColor,
    applyWeekdayColor,
    weekdayShade
  };
  globalThis.UnipaExt = namespace;
})();
