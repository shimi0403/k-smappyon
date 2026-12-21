(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  const normalize = (value) => namespace.utils?.normalizeText?.(value) ?? String(value || "");

  function isClassProfilePage() {
    return Boolean(document.querySelector(".cpTopArea, .jugyoListArea, [id*='cpTopArea'], [id*='jugyoList']"));
  }

  function isTimetablePage() {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
    if (route === "timetable") return true;
    if (document.querySelector(".zoneTimetable")) return true;
    const heading = normalize(document.querySelector("#funcHeader, #funcContent h1, #funcContent h2, .ui-breadcrumb")?.textContent);
    return /学生時間割表/.test(heading);
  }

  function extractTimetableCourseName(cell) {
    if (!cell || cell.closest?.("[data-unipa-extension]")) return "";
    // 本番 K-SMAPYⅡ 時間割セルは .colHyoka (期間内試験/リポート/平常点) + .jugyo-info (科目名・教員・教室) の構造
    const infoRoot = cell.querySelector?.(".jugyo-info") || cell;
    const preferred = infoRoot.querySelector?.(".lessonTitle, .jugyoName, .kamokuName, a:not([data-unipa-extension]), strong");
    if (preferred && !preferred.closest?.(".colHyoka")) {
      const candidate = normalize(preferred.textContent);
      if (candidate && candidate.length >= 2 && !/^(?:\d{1,5}|[月火水木金土日]曜?|\d+限|オンデマンド|期間内試験|リポート|レポート|平常点|筆記試験|小テスト|実技|口頭試問|その他|[\-ー―－]+)$/.test(candidate)) {
        return candidate;
      }
    }
    const rawLines = String(infoRoot.innerText || infoRoot.textContent || "")
      .split(/\r?\n/)
      .map((line) => normalize(line))
      .filter(Boolean);
    for (const line of rawLines) {
      if (/^(?:\d{1,5}|[月火水木金土日]曜?|\d+限|オンデマンド|前期|後期|通年|\d+単位|渋谷|たまプラーザ|遠隔|期間内試験|リポート|レポート|平常点|筆記試験|小テスト|実技|口頭試問|その他|[\-ー―－]+)$/.test(line)) continue;
      if (line.length >= 2) return line;
    }
    return "";
  }

  function applyTimetableColors() {
    if (!namespace.courseColors || !isTimetablePage()) return;
    const tables = Array.from(document.querySelectorAll("#funcContent table, .zoneTimetable table"));
    tables.forEach((table) => {
      if (table.closest?.("[data-unipa-extension]")) return;
      const headers = Array.from(table.querySelectorAll("thead th, tr:first-child th")).map((th) => normalize(th.textContent));
      const weekdayColIndexes = new Set();
      headers.forEach((text, index) => {
        if (/^[月火水木金土日](?:曜(?:日)?)?$/.test(text)) weekdayColIndexes.add(index);
      });
      const isWeeklyGrid = weekdayColIndexes.size >= 4;
      const isCreditSummaryTable = headers.some((text) => /科目分類|卒業要件|修得済|履修中単位|合計単位/.test(text));
      const isOndemandList = !isWeeklyGrid && !isCreditSummaryTable && headers.some((text) => /授業科目|授業名|時間割/.test(text));
      if (!isWeeklyGrid && !isOndemandList) return;

      const bodyRows = Array.from(table.querySelectorAll("tbody tr, tr")).filter((tr) => tr.querySelector("td"));
      const hasColYobi = isWeeklyGrid && Boolean(table.querySelector("td.colYobi"));
      bodyRows.forEach((row) => {
        const cells = Array.from(row.children).filter((c) => c.tagName === "TD" || c.tagName === "TH");
        if (isWeeklyGrid) {
          cells.forEach((cell, idx) => {
            if (cell.tagName !== "TD") return;
            // rowspan がある本番時間割表では列インデックスがずれるため .colYobi で判定する
            if (hasColYobi ? !cell.classList.contains("colYobi") : !weekdayColIndexes.has(idx)) return;
            const courseName = extractTimetableCourseName(cell);
            if (!courseName) return;
            namespace.courseColors.applyCourseColor(cell, courseName, { variant: "cell" });
            cell.dataset.unipaTimetableCourse = courseName;
          });
        } else {
          const subjectIdx = headers.findIndex((text) => /授業科目|授業名/.test(text));
          const targetCell = cells[subjectIdx >= 0 ? subjectIdx : 1] || cells[0];
          const courseName = extractTimetableCourseName(targetCell);
          if (!courseName) return;
          namespace.courseColors.applyCourseColor(row, courseName, { variant: "row" });
          row.dataset.unipaTimetableCourse = courseName;
        }
      });
    });
  }

  function clearForeignCourseColors() {
    if (!namespace.courseColors) return;
    // ダッシュボードの色分けは ui_renderer が所有するため消さない
    const panel = document.getElementById(namespace.constants?.PANEL_ID || "unipa-learning-dashboard");
    document.querySelectorAll(".unipa-course-colored, .unipa-course-colored--row, .unipa-course-colored--cell, .unipa-weekday-colored")
      .forEach((element) => {
        if (panel && (element === panel || panel.contains(element))) return;
        namespace.courseColors.clearCourseColor(element);
      });
    document.querySelectorAll("[data-unipa-timetable-course]").forEach((el) => {
      delete el.dataset.unipaTimetableCourse;
    });
  }

  function applyCardColors(card) {
    if (!namespace.courseColors) return;
    if (card.closest?.("[data-unipa-extension]")) return;
    const title = normalize(card.querySelector(".lessonTitle")?.textContent);
    if (title) namespace.courseColors.applyCourseColor(card, title);
    const periodText = normalize(card.querySelector(".lessonHead .period, .lessonHead")?.textContent);
    const dayMatch = periodText.match(/^([月火水木金土日])/) || [];
    const periodMatch = periodText.match(/(\d{1,2})\s*(?:時限|限|講時|校時)?/) || [];
    const periodNodes = card.querySelectorAll(".lessonHead .period");
    const badges = periodNodes.length ? periodNodes : card.querySelectorAll(".lessonHead");
    if (dayMatch[1]) {
      badges.forEach((badge) => {
        if (badge.closest("[data-unipa-extension]")) return;
        namespace.courseColors.applyWeekdayColor(badge, dayMatch[1], { period: periodMatch[1] });
      });
    } else if (/オンデマンド/i.test(card.textContent || "")) {
      badges.forEach((badge) => {
        if (badge.closest("[data-unipa-extension]")) return;
        namespace.courseColors.applyWeekdayColor(badge, null, { ondemand: true });
      });
    }
  }

  function applyRowColor(row) {
    if (!namespace.courseColors) return;
    if (row.closest?.("[data-unipa-extension]")) return;
    // 左ペイン曜日コンテナ (.yobiContArea) にはハッシュ色を付けず統一外観を保つ
    if (row.classList?.contains("yobiContArea")) return;
    const key = normalize(row.querySelector("th, td, .ui-panel-title")?.textContent);
    if (key) namespace.courseColors.applyCourseColor(row, key);
  }

  /**
   * 科目色分けの適用。
   * root を渡すとそのノードを含む該当コンテナだけを対象に early適用できる。
   * clear:false なら既存の他所への色を消さずに追加だけする (早期適用用)。
   */
  function apply(settings, options = {}) {
    if (!namespace.courseColors) return;
    const enabled = settings?.extensionEnabled !== false && settings?.courseColorCodingEnabled !== false;
    if (options.clear !== false) clearForeignCourseColors();
    if (!enabled) return;

    const root = options.root || null;
    if (root) {
      // 早期適用: 追加されたノード配下だけを対象にする (コンテナ全体を走査すると O(n^2) になる)
      const cards = [];
      if (root.matches?.(".lessonArea")) cards.push(root);
      root.querySelectorAll?.(".lessonArea").forEach((card) => cards.push(card));
      cards.forEach(applyCardColors);

      if (isClassProfilePage()) {
        const profile = root.closest?.(".jugyoListArea") || (root.matches?.(".jugyoListArea") ? root : null);
        if (profile) {
          const rows = [];
          if (root.matches?.("tr, .ui-panel")) rows.push(root);
          root.querySelectorAll?.("tr, .ui-panel").forEach((row) => rows.push(row));
          rows.forEach(applyRowColor);
        } else {
          root.querySelectorAll?.(".jugyoListArea tr, .jugyoListArea .ui-panel").forEach(applyRowColor);
        }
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
    // 公式「学生時間割表」の科目セル・オンデマンド行
    if (isTimetablePage()) {
      applyTimetableColors();
    }
  }

  namespace.courseColoring = { apply, clearForeignCourseColors, isClassProfilePage, isTimetablePage, extractTimetableCourseName };
  globalThis.UnipaExt = namespace;
})();
