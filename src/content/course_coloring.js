(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  const normalize = (value) => namespace.utils?.normalizeText?.(value) ?? String(value || "");

  function isClassProfilePage() {
    return Boolean(document.querySelector(".cpTopArea, .jugyoListArea, [id*='cpTopArea'], [id*='jugyoList']"));
  }

  function clearForeignCourseColors() {
    if (!namespace.courseColors) return;
    // ダッシュボードの色分けは ui_renderer が所有するため消さない
    const panel = document.getElementById(namespace.constants?.PANEL_ID || "");
    document.querySelectorAll(".unipa-course-colored, .unipa-course-colored--row, .unipa-course-colored--cell, .unipa-weekday-colored")
      .forEach((element) => {
        if (panel && (element === panel || panel.contains(element))) return;
        namespace.courseColors.clearCourseColor(element);
      });
  }

  function applyCardColors(card) {
    if (!namespace.courseColors) return;
    if (card.closest?.("[data-unipa-extension='true']")) return;
    const title = normalize(card.querySelector(".lessonTitle")?.textContent);
    if (title) namespace.courseColors.applyCourseColor(card, title);
    const periodText = normalize(card.querySelector(".lessonHead .period, .lessonHead")?.textContent);
    const dayMatch = periodText.match(/^([月火水木金土日])/) || [];
    const periodMatch = periodText.match(/(\d{1,2})\s*(?:時限|限|講時|校時)?/) || [];
    const badges = card.querySelectorAll(".lessonHead .period, .lessonHead");
    if (dayMatch[1]) {
      badges.forEach((badge) => {
        if (badge.closest("[data-unipa-extension='true']")) return;
        namespace.courseColors.applyWeekdayColor(badge, dayMatch[1], { period: periodMatch[1] });
      });
    } else if (/オンデマンド/i.test(card.textContent || "")) {
      badges.forEach((badge) => {
        if (badge.closest("[data-unipa-extension='true']")) return;
        namespace.courseColors.applyWeekdayColor(badge, null, { ondemand: true });
      });
    }
  }

  function applyRowColor(row) {
    if (!namespace.courseColors) return;
    if (row.closest?.("[data-unipa-extension='true']")) return;
    const key = normalize(row.querySelector("th, td, .ui-panel-title")?.textContent);
    if (key) namespace.courseColors.applyCourseColor(row, key);
  }

  function applyWithinCardContainer(container) {
    container.querySelectorAll(".lessonArea").forEach(applyCardColors);
  }

  function applyWithinClassProfile(container) {
    container.querySelectorAll("tr, .ui-panel").forEach(applyRowColor);
  }

  /**
   * 科目色分けの適用。
   * root を渡すとそのノードを含む該当コンテナだけを対象に early適用できる。
   * clear:false なら既存の他所への色を消さずに追加だけする (早期適用用)。
   */
  function apply(settings, options = {}) {
    if (!namespace.courseColors) return;
    const enabled = settings?.courseColorCodingEnabled !== false;
    if (options.clear !== false) clearForeignCourseColors();
    if (!enabled) return;

    const root = options.root || null;
    if (root) {
      const containers = new Set();
      ["#portalCont", "#funcContent"].forEach((selector) => {
        const found = root.closest?.(selector);
        if (found) containers.add(found);
        if (root.matches?.(selector)) containers.add(root);
      });
      containers.forEach(applyWithinCardContainer);

      if (isClassProfilePage()) {
        const profile = root.closest?.(".jugyoListArea");
        if (profile) applyWithinClassProfile(profile);
        else if (root.matches?.(".jugyoListArea")) applyWithinClassProfile(root);
      }
      return;
    }

    // 授業カード（ポータル・時間割の lessonArea）
    document.querySelectorAll("#portalCont .lessonArea, #funcContent .lessonArea").forEach(applyCardColors);
    // 科目リンク（公式 a.ctrl-globalFixed）の着色は廃止
    // クラスプロファイルの科目行
    if (isClassProfilePage()) {
      document.querySelectorAll(".jugyoListArea tr, .jugyoListArea .ui-panel").forEach(applyRowColor);
    }
  }

  namespace.courseColoring = { apply, clearForeignCourseColors, isClassProfilePage };
  globalThis.UnipaExt = namespace;
})();
