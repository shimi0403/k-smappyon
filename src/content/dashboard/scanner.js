(function () {
  const namespace = globalThis.UnipaExt || {};

  function text(node) {
    return namespace.utils.normalizeText(node?.textContent);
  }

  function makeId(type, title, lessonName, date) {
    return `${type}:${namespace.storage.stableHash([type, title, lessonName || "", date || ""].join("|"))}`;
  }

  function stripTransient(item) {
    const { sourceElement, ...serializable } = item;
    return serializable;
  }

  function getPaginatorState(scope = document) {
    const container = scope?.querySelector?.(".ui-paginator")
      ? scope
      : (scope?.closest?.(".ui-datatable, .ui-datalist, [id$='testList'], [id$='testStateList'], [id$='gakKdiTstList']") || scope);
    const rootEl = container?.querySelector?.(".ui-paginator") || null;
    if (!rootEl) return { currentPage: 1, pageCount: 1, hasMultiplePages: false, nextButton: null };
    const pages = Array.from(rootEl.querySelectorAll?.(".ui-paginator-page") || []);
    const activeEl = pages.find((node) => node.classList?.contains?.("ui-state-active"));
    const activeNum = Number(String(activeEl?.textContent || "").trim());
    const currentText = text(rootEl.querySelector?.(".ui-paginator-current"));
    const curMatch = currentText.match(/\(?\s*(\d+)\s*(?:\/|of)\s*(\d+)/i);
    const currentPage = Number.isFinite(activeNum) && activeNum > 0
      ? activeNum
      : (curMatch ? Number(curMatch[1]) : 1);
    const pageCount = Math.max(pages.length || 0, curMatch ? Number(curMatch[2]) : 0, currentPage) || 1;
    const nextButton = Array.from(rootEl.querySelectorAll?.(".ui-paginator-next") || [])
      .find((node) => !node.classList?.contains?.("ui-state-disabled") && !node.disabled) || null;
    return {
      currentPage,
      pageCount,
      hasMultiplePages: pageCount > 1 || Boolean(nextButton),
      nextButton
    };
  }

  function createColumnResolver(specs) {
    const cache = new WeakMap();
    return (tbody) => {
      if (!tbody) return {};
      if (cache.has(tbody)) return cache.get(tbody);
      const wrap = tbody.closest?.("table, .ui-datatable") || tbody.parentElement;
      const ths = Array.from(wrap?.querySelectorAll?.("thead th") || []);
      const findIdx = (idPattern, labelPattern, fallback) => {
        if (!ths.length) return fallback;
        const hit = ths.findIndex((th) => {
          const cid = String(th.id || "").split(":").pop() || "";
          return idPattern.test(cid) || labelPattern.test(text(th));
        });
        return hit >= 0 ? hit : -1;
      };
      const cols = {};
      Object.entries(specs).forEach(([key, [idPat, labelPat, fb]]) => {
        cols[key] = findIdx(idPat, labelPat, fb);
      });
      cache.set(tbody, cols);
      return cols;
    };
  }

  function scanPageDeadlines() {
    const selectors = namespace.constants.SELECTORS;
    const found = new Map();

    document.querySelectorAll(selectors.signPortal).forEach((badge) => {
      if (badge.closest('[data-unipa-extension="true"]')) return;
      const container = badge.closest("li, p, .ui-datalist-item, .lessonKeijiArea") || badge.parentElement;
      if (!container) return;
      const titleElement = container.querySelector(selectors.textTitle);
      if (!titleElement) return;

      const title = text(titleElement);
      const date = text(container.querySelector(selectors.textDate));
      const type = namespace.classificationUtils.classify(`${text(badge)} ${title}`);
      if (!title || !type) return;

      const lesson = badge.closest(selectors.lessonMain);
      let lessonName = text(lesson?.querySelector(selectors.lessonTitle));
      if (!lesson) {
        if (type !== "課題" || badge.classList?.contains?.("signPortalKeiji")) return;
        const fromText = Array.from(container.querySelectorAll(selectors.textFrom))
          .map((node) => text(node))
          .find(Boolean) || "";
        const m = fromText.match(/\[([^\]]+)\]/);
        lessonName = m ? m[1].trim() : fromText.replace(/^[\[\(]|[\]\)]$/g, "").trim();
      }
      if (!lessonName || lessonName === namespace.constants.OTHER_LESSON_NAME) return;

      const id = makeId(type, title, lessonName, date);
      found.set(id, {
        id,
        type,
        title,
        date,
        lessonName,
        status: "unsubmitted",
        sourceRoute: "portal",
        sourceElement: titleElement,
        lastSeenAt: new Date().toISOString()
      });
    });

    harvestFallbackDeadlines(found);
    const entries = Array.from(found.values());
    return namespace.deadlineHarvest?.dedupeSimilarEntries?.(entries) ?? entries;
  }

  // 構造変化 (signPortal badge消失等) へのfallback: 期限日付+課題keywordを持つ行を
  // 純パーサ (deadlineHarvest) で埋める。アンケートは専用取得経路があり、
  // テスト収集は本拡張の対象外のため、課題のみを対象とする。
  function harvestFallbackDeadlines(found) {
    const selectors = namespace.constants.SELECTORS;
    const domSelectors = namespace.selectors?.DOM || {};
    const deadlineRows = domSelectors.portalDeadlineRow || ".dispUpdateDeadline li, [id*='dispTab_1'] .ui-datalist-item";
    const candidates = document.querySelectorAll(`${deadlineRows}, .ui-datalist-item, .lessonKeijiArea p, dl.keiji dd`);

    candidates.forEach((row) => {
      if (row.closest('[data-unipa-extension="true"]')) return;
      // badge経路が既に担う行は触らない (同一行再解析のIO削減)
      if (row.querySelector(selectors.signPortal)) return;
      if (row.textContent.length > 400) return; // ページ全体級の巨大コンテナを除外

      const lessonElement = row.closest(selectors.lessonMain)?.querySelector(selectors.lessonTitle);
      const parsed = namespace.deadlineHarvest?.parseCandidate?.(text(row), { lesson: text(lessonElement) });
      if (!parsed) return;
      if (parsed.type !== "課題") return;
      const lessonName = parsed.lesson;
      if (!lessonName || lessonName === namespace.constants.OTHER_LESSON_NAME) return;

      const id = makeId(parsed.type, parsed.title, lessonName, parsed.date);
      if (found.has(id)) return;
      found.set(id, {
        id,
        type: parsed.type,
        title: parsed.title.slice(0, 120),
        date: parsed.date,
        lessonName,
        status: "unsubmitted",
        sourceRoute: "portal-fallback",
        sourceElement: row.querySelector("a") || row,
        lastSeenAt: new Date().toISOString()
      });
    });
  }

  const resolveAssignmentCols = createColumnResolver({
    startDate: [/tstStartDatetime/i, /提出開始日時|開始日時/, -1],
    endDate: [/tstEndDatetime/i, /提出終了日時|終了日時/, -1],
    status: [/kdiStatus/i, /^ステータス$/, -1],
    unsubmitted: [/miTeiShutsu/i, /^未提出$/, -1],
    submittedAt: [/tstDatetime/i, /^提出日時$/, -1]
  });

  function collectProfileAssignmentRows({ completedOnly = false } = {}) {
    const domSelectors = namespace.selectors?.DOM || {};
    const rowSelector = domSelectors.assignmentTableRow || "[id='funcForm:gakKdiTstList_data'] tr[data-ri], [id$='gakKdiTstList_data'] tr[data-ri]";
    const rows = Array.from(document.querySelectorAll(rowSelector));
    if (!rows.length) return [];

    const courseName = getCourseContext() || compactCourseName() || namespace.constants.OTHER_LESSON_NAME;
    const found = new Map();

    rows.forEach((row) => {
      if (row.closest('[data-unipa-extension]')) return;
      const cells = Array.from(row.children || []);
      const cols = resolveAssignmentCols(row.parentElement);
      const kindText = text(row.querySelector(".colSize8, td:first-child"));
      if (/テスト|小テスト/.test(kindText) && !/課題|レポート|リポート/.test(kindText)) return;

      const titleElement = row.querySelector(".colSizeTitle a, .colSizeTitle");
      const title = text(titleElement);
      if (!title) return;

      const nonEmptyDates = Array.from(row.querySelectorAll(".dateDisp")).map(text).filter(Boolean);
      const startFromCol = cols.startDate >= 0 ? text(cells[cols.startDate]) : "";
      const endFromCol = cols.endDate >= 0 ? text(cells[cols.endDate]) : "";
      const startDate = startFromCol || (nonEmptyDates.length >= 2 ? nonEmptyDates[0] : "");
      const date = endFromCol || (nonEmptyDates.length >= 2 ? nonEmptyDates[1] : (nonEmptyDates[0] || ""));

      const nonTitleCellText = cells
        .filter((cell) => !cell.classList?.contains?.("colSizeTitle") && !cell.querySelector?.(".colSizeTitle, a"))
        .map(text)
        .join(" ");
      const statusCell = cols.status >= 0 ? cells[cols.status] : null;
      const statusText = text(row.querySelector(".sign, .ans, dd.stateIcon, [class*='state']") || statusCell) || nonTitleCellText;
      const unsubText = cols.unsubmitted >= 0 ? text(cells[cols.unsubmitted]) : "";
      const submittedAtText = cols.submittedAt >= 0 ? text(cells[cols.submittedAt]) : "";
      const isClosed = /締切|受付終了|期間外/.test(statusText);
      const isPreOpen = Boolean(row.querySelector(".signStillAccept")) || /受付開始前|受付前|提出開始前|提出期間前|公開前|開始前/.test(statusText);
      const isSubmittedStatus = namespace.dataProcessor?.isSubmittedAssignmentStatus
        ? namespace.dataProcessor.isSubmittedAssignmentStatus(statusText, row)
        : (Boolean(row.querySelector(".signEndSubmit")) || /提出済|提出終了|提出完了|確認済|採点済/.test(statusText));
      const hasSubmittedRecord = !isPreOpen && Boolean(submittedAtText) && !/[○〇]/.test(unsubText) && !/再提出/.test(statusText);
      const isCompleted = isSubmittedStatus || hasSubmittedRecord;
      if (completedOnly ? !isCompleted : (isCompleted || isClosed)) return;

      const id = makeId("課題", title, courseName, date);
      if (found.has(id)) return;
      const paginator = getPaginatorState(row);
      found.set(id, {
        id,
        type: "課題",
        title: title.slice(0, 120),
        date,
        ...(startDate ? { startDate } : {}),
        lessonName: courseName,
        status: completedOnly ? "submitted" : (isPreOpen ? "upcoming" : "unsubmitted"),
        statusText,
        ...(paginator.hasMultiplePages ? { page: paginator.currentPage } : {}),
        source: "profile",
        sourceRoute: "profile",
        sourceElement: row.querySelector(".colSizeTitle a") || titleElement,
        lastSeenAt: new Date().toISOString()
      });
    });

    return Array.from(found.values());
  }

  function scanProfileAssignments() {
    return collectProfileAssignmentRows({ completedOnly: false });
  }

  function scanCompletedProfileAssignments() {
    return collectProfileAssignmentRows({ completedOnly: true });
  }

  const resolveTestCols = createColumnResolver({
    group: [/testGrp/i, /テストグループ/, 0],
    title: [/testName/i, /^テスト名$/, 1],
    endDate: [/testjisEndDatetime/i, /テスト終了日時/, 3],
    status: [/testStatus/i, /ステータス/, 4],
    unsubmitted: [/mjsCount/i, /未提出/, 5],
    course: [/courseName/i, /^コース$/, -1],
    conductedAt: [/testjisDatetime/i, /テスト実施日時/, -1]
  });

  // クラスプロファイルのテスト一覧(Jga00701: testList) および学習状況(Jga02106: testStateList)からテストのみ抽出する。
  // アンケート機能の小テストや課題テーブル(gakKdiTstList)はここには含めない。
  function scanProfileTests() {
    const domSelectors = namespace.selectors?.DOM || {};
    const pageCourse = getCourseContext();
    const rowSel = [
      domSelectors.testTableRow || "[id='funcForm:testList_data'] tr[data-ri], [id$='testList_data'] tr[data-ri]",
      domSelectors.testStateTableRow || "[id$='testStateList_data'] tr[data-ri]"
    ].join(", ");

    const found = new Map();
    document.querySelectorAll(rowSel).forEach((row) => {
      if (row.closest?.('[data-unipa-extension="true"]')) return;
      if (row.classList?.contains?.("ui-datatable-empty-message")) return;
      const cells = Array.from(row.children || []);
      if (cells.length < 3 || row.querySelector("td[colspan]")) return;

      const cols = resolveTestCols(row.parentElement);
      const titleCell = (cols.title >= 0 ? cells[cols.title] : null) || row.querySelector(".colSizeTestName, .colTestName");
      const titleLink = titleCell?.querySelector?.("a, span");
      const title = text(titleLink || titleCell);
      if (!title || /対象データがありません/.test(title)) return;

      const date = cols.endDate >= 0 ? text(cells[cols.endDate]) : "";
      const statusCell = cols.status >= 0 ? cells[cols.status] : null;
      const statusText = text(statusCell?.querySelector?.(".sign") || statusCell);
      const mjsText = cols.unsubmitted >= 0 ? text(cells[cols.unsubmitted]) : "";
      const conductedAt = cols.conductedAt >= 0 ? text(cells[cols.conductedAt]) : "";
      const rowCourse = cols.course >= 0 ? cleanCourseLabel(text(cells[cols.course])) : "";
      const course = rowCourse || pageCourse || "";

      const preOpenByText = /受付開始前|受付前|実施前|準備中/.test(statusText);
      const pendingByText = /受付中|未受験|未提出|解答中|回答中|受験中/.test(statusText);
      const hasPendingMark = /○/.test(mjsText);
      const missingUnsubmitted = cols.unsubmitted >= 0 && !hasPendingMark && Boolean(conductedAt);
      const completed = !pendingByText && !preOpenByText && (
        /テスト完了|結果公開中|採点済|受験済|提出済|実施済/.test(statusText) ||
        missingUnsubmitted
      );
      const closed = !completed && !pendingByText && !preOpenByText && /受付終了|期間外|終了|締切/.test(statusText);
      const status = completed ? "submitted" : preOpenByText ? "upcoming" : closed ? "closed" : "unsubmitted";

      const id = makeId("test", title, course, date);
      const paginator = getPaginatorState(row);
      const existing = found.get(id);
      if (!existing || (status === "submitted" && existing.status !== "submitted")) {
        found.set(id, {
          id,
          type: "テスト",
          title,
          date,
          lessonName: course,
          status,
          statusText: statusText || (hasPendingMark ? "未受験" : ""),
          ...(paginator.hasMultiplePages ? { page: paginator.currentPage } : {}),
          source: "profile-test",
          sourceRoute: "profile",
          sourceElement: titleLink || null,
          lastSeenAt: new Date().toISOString()
        });
      }
    });
    return Array.from(found.values());
  }

  // 授業TOPの機能ボタン残り件数（残り1/1件）。自前badgeとの突合材料。
  function scanCourseTopCounts() {
    const course = getCourseContext();
    if (!course) return [];
    const targets = ["課題提出", "コース学習", "テスト", "アンケート回答"];
    const found = [];
    const used = new Set();
    document.querySelectorAll("button").forEach((element) => {
      const label = text(element);
      const hit = targets.find((name) => label === name || label.startsWith(name));
      if (!hit || used.has(hit)) return;
      used.add(hit);
      const match = label.match(/残り\s*(\d+)\s*[／/]\s*(\d+)\s*件/);
      found.push({
        course,
        button: hit,
        remaining: match ? Number(match[1]) : 0,
        total: match ? Number(match[2]) : 0,
        hasBadge: Boolean(match)
      });
    });
    return found;
  }

  function scanLotteryPage() {
    const found = new Map();

    document.querySelectorAll("table[role='grid'], .ui-datatable table").forEach((table) => {
      const headers = Array.from(table.querySelectorAll("thead th")).map((cell) => text(cell.querySelector(".ui-column-title")) || text(cell));
      const groupIndex = headers.findIndex((header) => /抽選グループ/.test(header));
      const deadlineIndex = headers.findIndex((header) => /申込期限/.test(header));
      if (groupIndex < 0 || deadlineIndex < 0) return;
      const wishIndex = headers.findIndex((header) => header === "希望" || /希望状況/.test(header));
      table.querySelectorAll("tbody tr").forEach((row) => {
        if (row.classList.contains("ui-datatable-empty-message")) return;
        const rawCells = Array.from(row.querySelectorAll("td"));
        if (rawCells.length < 2 || rawCells.some((td) => Number(td.getAttribute("colspan") || 1) >= headers.length)) return;
        const cells = rawCells.map(text);
        const title = cells[groupIndex];
        const date = cells[deadlineIndex];
        if (!title || /対象データがありません|該当データがありません/.test(title)) return;
        const wish = wishIndex >= 0 ? cells[wishIndex] : "";
        const id = makeId("lottery", title, "抽選希望登録", date);
        found.set(id, {
          id,
          type: "抽選",
          title,
          date,
          lessonName: "抽選希望登録",
          status: "unsubmitted",
          statusText: wish || "申込受付中",
          source: "lottery",
          sourceRoute: "lottery",
          sourceElement: row.querySelector("a[href]"),
          lastSeenAt: new Date().toISOString()
        });
      });
    });

    return Array.from(found.values());
  }

  function parseEnqStatus(statusElement, statusText) {
    const label = String(statusText || text(statusElement) || "").trim();
    if (/回答済/.test(label)) return "answered";
    if (/回答中/.test(label)) return "in_progress";
    if (/未回答/.test(label)) return "unanswered";
    if (/受付終了|回答終了|締切|期限切れ|期間外|終了/.test(label)) return "closed";
    // .signAlreadyAns は UNIPA が「回答中」にも付与するため完了判定に使わない
    if (statusElement?.classList?.contains("signInAns")) return "in_progress";
    if (statusElement?.classList?.contains("signStillAns")) return "unanswered";
    if (statusElement?.classList?.contains("ansTotal")) return "closed";
    return "unknown";
  }

  // 学生向け判定。区分優先、旧 entries には題名末の組織名で判定する。
  function isStudentTargeted(entry) {
    if (!entry) return false;
    if (entry.studentTargeted) return true;
    const title = String(entry.title || "");
    if (/学生向け/.test(entry.category || "")) return true;
    const tail = title.match(/[（(]([^（）()]+)[）)]?\s*$/);
    return Boolean(tail && /(事務課|事務部|センター|サポート|委員会|事務室)/.test(tail[1]));
  }

  // 一覧表の所属カテゴリ (授業利用/学生向けアンケート等)。
  // 本番 UNIPA の DOM は .ui-panel (見出し) と table.enqHeaderGrid が親子ではなく兄弟で並ぶため、
  // 先祖 .ui-panel に無ければ直前の兄弟要素を遡って見出しパネルを取得する。
  function tableCategory(table) {
    const ancestor = table.closest?.(".ui-panel");
    const ancestorTitle = text(ancestor?.querySelector?.(".ui-panel-title"));
    if (ancestorTitle) return ancestorTitle;
    let prev = table.previousElementSibling;
    while (prev) {
      if (prev.classList?.contains?.("ui-panel")) {
        const title = text(prev.querySelector?.(".ui-panel-title"));
        if (title) return title;
      } else {
        const directTitle = text(prev.querySelector?.(".ui-panel-title"));
        if (directTitle) return directTitle;
      }
      prev = prev.previousElementSibling;
    }
    return "";
  }

  function isInsideEndedAccordion(table) {
    const content = table.closest?.(".ui-accordion-content");
    if (!content) return false;
    let prev = content.previousElementSibling;
    while (prev && prev.tagName === "SCRIPT") prev = prev.previousElementSibling;
    return /回答終了/.test(text(prev));
  }

  function scanQuestionnaireListPage() {
    const domSelectors = namespace.selectors?.DOM || {};
    const gridSelector = domSelectors.enqHeaderGrid || ".enqHeaderGrid";
    const pageCourse = getCourseContext();
    const seenIds = new Set();

    return Array.from(document.querySelectorAll(gridSelector)).map((table) => {
      const titleElement = table.querySelector(".enqName a, .enqName");
      const title = text(titleElement);
      if (!title) return null;
      const date = text(table.querySelector(".kigen")).replace(/^期限[：:]?\s*/, "");
      const statusElement = table.querySelector(".sign, .ans");
      const statusText = text(statusElement);
      let status = parseEnqStatus(statusElement, statusText);
      if (status === "unknown" && isInsideEndedAccordion(table)) status = "closed";
      const category = tableCategory(table);
      const studentTargeted = /学生向け/.test(category);
      const explicitCourse = cleanCourseLabel(text(table.querySelector(".lessonTitle, .enqCourse, .courseName")));
      const lessonName = studentTargeted ? "" : (explicitCourse || pageCourse || "");
      const scopeKey = lessonName || category || "";
      let id = makeId("questionnaire", title, scopeKey, date);
      let variant = 1;
      while (seenIds.has(id)) {
        variant += 1;
        id = makeId("questionnaire", title, `${scopeKey}#${variant}`, date);
      }
      seenIds.add(id);

      const currentRoute = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
      const isProfile = currentRoute === "profile" || Boolean(pageCourse);

      return {
        id,
        type: "アンケート",
        title,
        lessonName,
        date,
        status,
        statusText: statusText || (status === "closed" ? "受付終了" : "状態不明"),
        category,
        studentTargeted,
        source: isProfile ? "profile" : "questionnaires",
        sourceRoute: isProfile ? "profile" : "questionnaires",
        sourceElement: titleElement,
        lastSeenAt: new Date().toISOString()
      };
    }).filter(Boolean);
  }

  // アンケート回答画面: 設問文・選択肢・記述欄の対応を抽出する。
  // 行 (tr[data-ri]) = 1設問。 stems は .fr-view、欄対応は DOM 順序で保持する。
  function scanQuestionnaireAnswerPage() {
    const header = document.querySelector(".enqHeaderTitle");
    if (!header) return null;
    const title = text(header);
    if (!title) return null;
    const textFields = Array.from(document.querySelectorAll(
      "#funcContent textarea, #funcContent input[type='text'], #funcContent [contenteditable='true']"
    ));
    const rows = Array.from(document.querySelectorAll(".questListArea tr[data-ri]"));
    if (!rows.length) return null;
    const questions = rows.map((row) => {
      const stem = text(row.querySelector(".fr-view")) || text(row).slice(0, 120);
      const options = Array.from(row.querySelectorAll("label")).map((label) => text(label)).filter(Boolean).slice(0, 20);
      const field = row.querySelector("textarea, input[type='text'], [contenteditable='true']");
      return {
        text: stem,
        options,
        fieldKey: field ? (field.id || field.name || "") : "",
        fieldIndex: field ? textFields.indexOf(field) : -1
      };
    }).filter((question) => question.text);
    if (!questions.length) return null;
    return { title, questions, scannedAt: new Date().toISOString() };
  }

  // 科目名の洗浄。NFKC統一後に注記・コード・目印を除去する。
  // 例: 「×1 法と社会参加（ワークルール入門） 【月曜日オンデマンド型授業】(1835)ui-button」
  // →「法と社会参加（ワークルール入門）」。括弧内が名称の一部 (私たちと司法) は保持する。
  function cleanCourseLabel(raw) {
    const normalized = String(raw || "").normalize("NFKC");
    return normalized
      .replace(/【[^】]*】/g, " ")
      .replace(/\(\d+\)/g, " ")
      .replace(/^[×✕✖○●〇◎□◇☆★0-9\s．・:：\-–ー]+/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // プロファイル左パネルの科目リンクを列挙する。
  // 左パネルに科目が揃っていない画面 (授業画面直行など) では、本文の
  // syncTransition / addSubmitParam ('funcForm') を持つ遷移リンクから補う。
  // (資料・Zoom等の無関係リンクは遷移コマンドを持たないため混入しない)
  function looksLikeCourseCommand(link) {
    const onclick = String(link.getAttribute?.("onclick") || "");
    return /syncTransition|addSubmitParam\('funcForm'/.test(onclick);
  }
  function findCourseLinks() {
    if (!document.querySelector(".jugyoListArea, .yobiContArea, .cpTopArea")) return [];
    const links = [];
    const seen = new Set();
    const collect = (root) => {
      root.querySelectorAll("a").forEach((link, index) => {
        if (link.closest("[data-unipa-extension='true']")) return;
        const clone = link.cloneNode(true);
        clone.querySelectorAll("[data-unipa-extension='true'], button, .ui-button, img, .ui-icon").forEach((node) => node.remove());
        const label = cleanCourseLabel(text(clone));
        if (!label || seen.has(label)) return;
        if (/^(TOP|ホーム|もどる|戻る|一覧|ヘルプ)$/i.test(label)) return;
        seen.add(label);
        links.push({ index, label });
      });
    };
    const left = document.querySelector("#funcLeftContent");
    if (left) collect(left);
    // 左パネルに公示科目が揃っていない場合、本文の遷移コマンドリンクで補完する。
    // (授業画面直行時に左パネルが当日科目のみになる構成の対策)
    // 同一条件はクラスプロファイル画面でのみ発火させる。portal等の
    // addSubmitParam('funcForm') カード (クラスプロファイル遷移ボタン) を科目として誤認する防止。
    const body = document.querySelector("#funcContent");
    if (links.length < 2 && body && document.querySelector(".yobiContArea, .cpTopArea")) {
      body.querySelectorAll("a").forEach((link) => {
        if (!looksLikeCourseCommand(link)) return;
        if (link.closest("[data-unipa-extension='true']")) return;
        const clone = link.cloneNode(true);
        clone.querySelectorAll("[data-unipa-extension='true'], button, .ui-button, img, .ui-icon").forEach((node) => node.remove());
        const label = cleanCourseLabel(text(clone));
        if (!label || seen.has(label)) return;
        if (/^(TOP|ホーム|もどる|戻る|一覧|ヘルプ)$/i.test(label)) return;
        seen.add(label);
        links.push({ index: links.length, label, command: true });
      });
    }
    return links.slice(0, 30);
  }

  // 単一科目表示の科目文脈を返す。なければ空文字。
  // 内包ボタン等のUI文言は除去する。
  function getCourseContext() {
    const domSelectors = namespace.selectors?.DOM || {};
    let course = "";
    document.querySelectorAll(domSelectors.courseTopArea || ".cpTopArea .cpTgtName").forEach((courseEl) => {
      if (course) return;
      const clone = courseEl.cloneNode(true);
      clone.querySelectorAll("button, .ui-button, img, .ui-icon").forEach((node) => node.remove());
      const rawCourse = text(clone);
      if (!rawCourse || /K-SMAPY|TOP|ホーム/.test(rawCourse)) return;
      const cleaned = cleanCourseLabel(rawCourse);
      if (cleaned) course = cleaned;
    });
    return course;
  }

  function readLabelValue(labelPattern) {
    const rows = Array.from(document.querySelectorAll(".singleTable tr"));
    const row = rows.find((candidate) => labelPattern.test(text(candidate.querySelector("td:first-child, th:first-child"))));
    return text(row?.querySelector("td:nth-child(2)"));
  }


  function compactCourseName() {
    const header = document.querySelector("#funcHeader .cpTgtName, .cpTgtName");
    if (header) {
      const clone = header.cloneNode(true);
      clone.querySelectorAll("button, a, img, input, .ui-button-text, .ui-icon").forEach((node) => node.remove());
      const value = text(clone).replace(/^\d+\s*/, "").trim();
      if (value) return value;
    }
    const breadcrumb = text(document.querySelector(".ui-breadcrumb"));
    return breadcrumb.replace(/^(TOP|ホーム)\s*/, "").trim();
  }

  function collectDialogAttachmentNames() {
    const names = [];
    const seen = new Set();
    document.querySelectorAll(".ui-dialog .fileListArea .tableDownloadRow").forEach((row) => {
      const clone = row.cloneNode(true);
      clone.querySelectorAll?.("button, input, .ui-button")?.forEach((node) => node.remove?.());
      const label = text(clone) || text(row.querySelector?.("a, span"));
      if (label && !seen.has(label)) {
        seen.add(label);
        names.push(label);
      }
    });
    return names;
  }

  function scanAssignmentDetailPage() {
    if (!document.querySelector("[id*='kdiTstAccordion'] .singleTable")) return null;
    const title = readLabelValue(/課題名|タイトル/) || "無題の課題";
    const group = readLabelValue(/課題グループ/);
    const submissionPeriod = readLabelValue(/課題提出期間|回答期間/);
    const method = readLabelValue(/課題提出方法/);
    const course = readLabelValue(/コース|授業名|科目名/) || compactCourseName();
    const detail = readLabelValue(/課題内容/);
    const rows = Array.from(document.querySelectorAll(".singleTable tr"));
    const attachRow = rows.find((candidate) => /添付ファイル/.test(text(candidate.querySelector("td:first-child, th:first-child"))));
    const attachCell = attachRow?.querySelector?.("td:nth-child(2)") || null;
    const attachText = text(attachCell);
    const hasAttachmentButton = Boolean(attachCell?.querySelector?.("button, a"));
    const dialogNames = collectDialogAttachmentNames();
    const hasAttachment = Boolean(hasAttachmentButton || dialogNames.length || (attachText && !/^(?:なし|-)$/.test(attachText)));
    const characterMatch = method.match(/最小入力文字数\s*[：:]?\s*(\d+).*?最大入力文字数\s*[：:]?\s*(\d+)/);
    const id = makeId("assignment", title, course, submissionPeriod);
    const record = {
      id,
      type: "課題",
      title,
      group,
      lessonName: course,
      date: submissionPeriod,
      method,
      detail,
      hasAttachment,
      attachmentNames: dialogNames,
      minChars: characterMatch ? Number(characterMatch[1]) : null,
      maxChars: characterMatch ? Number(characterMatch[2]) : null,
      requiresFile: /ファイル提出/.test(method),
      sourceRoute: "assignment",
      lastSeenAt: new Date().toISOString()
    };
    return record;
  }

  function inferSessionDate(value, now = new Date()) {
    const match = String(value || "").match(/(\d{1,2})\/(\d{1,2})/);
    if (!match) return null;
    const month = Number(match[1]);
    const day = Number(match[2]);
    let year = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    if (currentMonth <= 3 && month >= 9) year -= 1;
    if (currentMonth >= 9 && month <= 3) year += 1;
    const date = new Date(year, month - 1, day, 23, 59, 59, 999);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function scanAttendancePage() {
    const now = new Date();
    const rows = Array.from(document.querySelectorAll(".attendanceInfo tbody tr"));
    const found = new Map();
    rows.forEach((row) => {
      const subjectCell = row.querySelector("td.colSizeBetterLong");
      const rateCell = row.querySelector("td.colSizeRate");
      if (!subjectCell || !rateCell) return;
      const rawTitle = text(subjectCell).replace(/^\d+\s*/, "");
      const match = rawTitle.match(/^(.*)（(.*)）$/);
      const rateText = text(rateCell);
      const parsedRate = Number.parseFloat(rateText.replace(/[^\d.]/g, ""));
      const rateValue = Number.isFinite(parsedRate) ? parsedRate : Number.NaN;
      const sessionCells = Array.from(row.querySelectorAll("td.colSizeFixed"));
      // 休講セルは日付を持っても実施回数に数えない。
      let cancelledSessions = 0;
      const sessionDates = sessionCells.map((cell) => {
        if (/休/.test(text(cell))) {
          cancelledSessions += 1;
          return null;
        }
        return inferSessionDate(text(cell.querySelector(".jugyoDate")), now);
      }).filter(Boolean);
      const totalSessions = sessionDates.length;
      const pastSessions = sessionDates.filter((date) => date.getTime() <= now.getTime()).length;
      const presentSessions = Number.isFinite(rateValue) && pastSessions > 0
        ? Math.max(0, Math.min(pastSessions, Math.round((rateValue / 100) * pastSessions)))
        : null;
      const period = text(row.querySelector("td.colSizeYobiJigen"));
      const id = makeId("attendance", rawTitle, period, "");
      const record = {
        id,
        title: match ? match[1].trim() : rawTitle,
        instructor: match ? match[2].trim() : "",
        period,
        rateText,
        rateValue: Number.isFinite(rateValue) ? rateValue : null,
        managed: !/管理されていません/.test(rateText),
        totalSessions,
        pastSessions,
        presentSessions,
        cancelledSessions,
        lastSeenAt: new Date().toISOString()
      };
      const previous = found.get(id);
      // The host page can render desktop/mobile copies of the same table. Keep
      // the copy with the richer session history so projections are not doubled.
      if (!previous || record.totalSessions > previous.totalSessions || record.pastSessions > previous.pastSessions) {
        found.set(id, record);
      }
    });
    return Array.from(found.values());
  }

  const OFFICE_FROM_RE = /教務|事務|学生課|キャリア|支援|センター|図書館|保健|委員会|学部|研究科|本部|大学/;

  function normalizeCourseMatchKey(raw) {
    return String(raw || "")
      .normalize("NFKC")
      .replace(/【[^】]*】/g, "")
      .replace(/[（(]\d{2,}[)）]/g, "")
      .replace(/[（）()[\]［］「」『』・:：\s\u3000]/g, "")
      .toLowerCase();
  }

  // dataProcessor 未読込時 (テストでの単体読込など) のフォールバック。通常経路は共通判定を使う。
  const FALLBACK_NON_BULLETIN_SIGN_RE = /課題|アンケ|テスト|コース|授業評価|シラバス|成績|就活|終日/;
  const FALLBACK_NON_BULLETIN_CLASS_RE = /\b(?:signPortalKadai|signPortalPjKadai|signPortalCoursekadai|signPortalEnquete|signPortalTest|signPortalCourseTest|signPortalCourse|signPortalJugyohyoka)\b/;

  function isBulletinKind(rawSignText, signEl = null) {
    const sign = String(rawSignText || "").replace(/[\s\u3000]+/g, "");
    const signClass = String(signEl?.className || "");
    const shared = namespace.dataProcessor?.isNonLessonBulletinSign;
    const nonBulletin = typeof shared === "function"
      ? shared(sign, signClass)
      : FALLBACK_NON_BULLETIN_SIGN_RE.test(sign) || FALLBACK_NON_BULLETIN_CLASS_RE.test(signClass);
    if (nonBulletin) return false;
    return Boolean(sign || signEl?.classList?.contains?.("signPortal"));
  }

  function isValidCourseCandidate(name) {
    if (!name || name === namespace.constants.OTHER_LESSON_NAME) return false;
    if (namespace.utils?.isGenericCourseLabel?.(name)) return false;
    return !/^(?:TOP|ホーム|もどる|戻る|一覧|ヘルプ)$/i.test(name);
  }

  function scanEnrolledCourses(doc = document) {
    const dom = namespace.selectors?.DOM || {};
    const byKey = new Map();
    const upsert = (rawName, teachers = []) => {
      const cleaned = cleanCourseLabel(rawName) || String(rawName || "").replace(/[\s\u3000]+/g, " ").trim();
      if (!isValidCourseCandidate(cleaned)) return;
      const key = normalizeCourseMatchKey(cleaned);
      if (!key || key.length < 2) return;
      const entry = byKey.get(key) || { name: cleaned, key, teachers: new Set() };
      if (cleaned.length > entry.name.length) entry.name = cleaned;
      (teachers || []).forEach((teacher) => {
        const cleanTeacher = String(teacher || "").replace(/[\s\u3000]+/g, " ").trim();
        if (cleanTeacher && !OFFICE_FROM_RE.test(cleanTeacher)) entry.teachers.add(cleanTeacher);
      });
      byKey.set(key, entry);
    };

    const cardSel = `${dom.portalLessonList || "#portalLessonList"} ${dom.lessonArea || ".lessonArea"}, ${dom.portalSchedule2 || "#portalSchedule2"} ${dom.lessonArea || ".lessonArea"}`;
    doc.querySelectorAll?.(cardSel)?.forEach((card) => {
      if (card.closest?.("[data-unipa-extension]")) return;
      const title = text(card.querySelector?.(dom.lessonTitle || ".lessonTitle"));
      const teachers = Array.from(card.querySelectorAll?.(dom.lessonTeacherLink || ".lessonDetail a") || [])
        .map((node) => text(node))
        .filter(Boolean);
      upsert(title, teachers);
    });

    doc.querySelectorAll?.(".jugyoListArea tr, .jugyoListArea .ui-panel")?.forEach((row) => {
      if (row.closest?.("[data-unipa-extension]") || row.classList?.contains?.("yobiContArea")) return;
      const target = row.querySelector?.("a, th, td, .ui-panel-title") || row;
      if (!target) return;
      const clone = target.cloneNode ? target.cloneNode(true) : null;
      clone?.querySelectorAll?.("[data-unipa-extension], button, .ui-button, img, .ui-icon")?.forEach((node) => node.remove());
      upsert(text(clone || target));
    });

    doc.querySelectorAll?.(dom.courseTopArea || ".cpTopArea .cpTgtName")?.forEach((node) => {
      upsert(text(node));
    });

    doc.querySelectorAll?.("[data-unipa-timetable-course]")?.forEach((node) => {
      upsert(node.dataset?.unipaTimetableCourse || "");
    });

    return Array.from(byKey.values()).map((entry) => ({
      name: entry.name,
      key: entry.key,
      teachers: Array.from(entry.teachers)
    }));
  }

  function matchEnrolledCourse({ title = "", from = "", courses = [] } = {}) {
    const list = (Array.isArray(courses) ? courses : [])
      .map((item) => {
        if (typeof item === "string") {
          const name = cleanCourseLabel(item) || item.trim();
          return { name, key: normalizeCourseMatchKey(name), teachers: [] };
        }
        const name = String(item?.name || "").trim();
        const key = String(item?.key || normalizeCourseMatchKey(name));
        return { name, key, teachers: Array.isArray(item?.teachers) ? item.teachers : [] };
      })
      .filter((item) => item.name && item.key);
    if (!list.length) return "";

    const fromText = String(from || "").replace(/[\s\u3000]+/g, " ").trim();
    const fromNorm = normalizeCourseMatchKey(fromText);
    const titleNorm = normalizeCourseMatchKey(title);
    const fromIsOffice = OFFICE_FROM_RE.test(fromText);

    if (fromNorm) {
      const exactCourse = list.find((c) => c.key === fromNorm);
      if (exactCourse) return exactCourse.name;
    }

    if (!fromIsOffice && fromNorm.length >= 3) {
      const partialCourse = list
        .filter((c) => c.key.length >= 3 && (fromNorm.includes(c.key) || c.key.includes(fromNorm)))
        .sort((a, b) => b.key.length - a.key.length)[0];
      if (partialCourse) return partialCourse.name;
    }

    if (titleNorm.length >= 3) {
      const titleMatch = list
        .filter((c) => c.key.length >= 3 && titleNorm.includes(c.key))
        .sort((a, b) => b.key.length - a.key.length)[0];
      if (titleMatch) return titleMatch.name;
    }

    if (!fromIsOffice && fromNorm.length >= 2) {
      const teacherMatches = list.filter((c) =>
        c.teachers.some((t) => {
          const tNorm = normalizeCourseMatchKey(t);
          return tNorm.length >= 2 && tNorm === fromNorm;
        })
      );
      if (teacherMatches.length) return teacherMatches[0].name;
      if (fromNorm.length >= 3) {
        const partialTeacherMatches = list.filter((c) =>
          c.teachers.some((t) => {
            const tNorm = normalizeCourseMatchKey(t);
            return tNorm.length >= 3 && fromNorm.includes(tNorm);
          })
        );
        if (partialTeacherMatches.length) return partialTeacherMatches[0].name;
      }
    }

    return "";
  }

  function extractRowFromField(row, dom) {
    return Array.from(row.querySelectorAll?.(dom.textFrom || ".textFrom") || [])
      .map((node) => text(node))
      .join("")
      .replace(/^\[|\]$/g, "")
      .trim();
  }

  function scanPortalLessonBulletins(doc = document, enrolledCourses = []) {
    const dom = namespace.selectors?.DOM || {};
    const collected = [];
    const seenKeys = new Set();
    const normTitleKey = (v) => (
      namespace.utils?.normalizeKey
        ? namespace.utils.normalizeKey(v)
        : String(v || "").normalize("NFKC").replace(/[\s\u3000]+/g, "").toLowerCase()
    );
    const extractRowTitle = (row) => (
      text(row.querySelector?.(dom.textTitle || ".textTitle"))
      || Array.from(row.querySelectorAll?.("a") || []).map((node) => text(node)).find(Boolean)
      || ""
    );
    const pushItem = (entry) => {
      if (!entry?.title) return;
      const dedupeKey = `${normTitleKey(entry.title)}|${normalizeCourseMatchKey(entry.lessonName || entry.from)}|${entry.date || ""}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      collected.push(entry);
    };

    const rowPartSel = dom.lessonKeijiScanItem || dom.lessonKeijiItem || ".lessonKeijiArea p, .lessonKeijiArea li";
    const lessonRowSel = rowPartSel
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .flatMap((part) => [
        `${dom.portalLessonList || "#portalLessonList"} ${part}`,
        `${dom.portalSchedule2 || "#portalSchedule2"} ${part}`
      ])
      .join(", ");
    doc.querySelectorAll?.(lessonRowSel)?.forEach((row) => {
      if (row.closest?.("[data-unipa-extension], [data-unipa-ext-panel]")) return;
      const signEl = row.querySelector?.(dom.signPortal || ".signPortal");
      const signText = text(signEl);
      const title = extractRowTitle(row);
      if (!title) return;
      if (signEl) {
        if (!isBulletinKind(signText, signEl)) return;
      } else if (/^(?:課題|アンケ|テスト|終日)/.test(title)) {
        return;
      }
      const card = row.closest?.(`${dom.lessonArea || ".lessonArea"}, ${dom.lessonMain || ".lessonMain"}`);
      const rawCardTitle = text(card?.querySelector?.(dom.lessonTitle || ".lessonTitle"));
      const cardLesson = cleanCourseLabel(rawCardTitle) || rawCardTitle;
      const rawFrom = extractRowFromField(row, dom);
      const lessonName = cardLesson || rawFrom;
      if (!lessonName) return;
      const date = text(row.querySelector?.(dom.textDate || ".textDate"));
      const labelType = signText || "掲示";
      pushItem({
        id: makeId("授業掲示", title, lessonName, date),
        type: labelType,
        signText: labelType,
        signClass: String(signEl?.className || "signPortal signPortalKeiji signPortalLetterSpace").trim(),
        title,
        date,
        lessonName,
        ...(rawCardTitle && rawCardTitle !== lessonName ? { rawLessonName: rawCardTitle } : {}),
        from: rawFrom || lessonName,
        source: "portal-lesson",
        fromFullList: Boolean(row.closest?.(dom.portalLessonList || "#portalLessonList")),
        isNew: false,
        isImportant: /重要/.test(title),
        lastSeenAt: new Date().toISOString()
      });
    });

    const courses = enrolledCourses.length ? enrolledCourses : scanEnrolledCourses(doc);
    doc.querySelectorAll?.(dom.portalListItem || "#portalSupport li.ui-datalist-item")?.forEach((row) => {
      if (row.hasAttribute?.("data-unipa-extension") || row.closest?.("[data-unipa-extension], [data-unipa-ext-panel]")) return;
      const signEl = row.querySelector?.(dom.signPortal || ".signPortal");
      if (!signEl) return;
      const signText = text(signEl);
      if (!isBulletinKind(signText, signEl)) return;
      const title = extractRowTitle(row);
      if (!title) return;
      const rawFrom = extractRowFromField(row, dom);
      const matchedCourse = matchEnrolledCourse({ title, from: rawFrom, courses });
      if (!matchedCourse) return;
      const date = text(row.querySelector?.(dom.textDate || ".textDate"));
      const labelType = signText || "掲示";
      pushItem({
        id: makeId("授業掲示", title, matchedCourse, date),
        type: labelType,
        signText: labelType,
        signClass: String(signEl?.className || "signPortal signPortalKeiji signPortalLetterSpace").trim(),
        title,
        date,
        lessonName: matchedCourse,
        from: rawFrom || matchedCourse,
        source: "portal-support",
        fromFullList: false,
        isNew: false,
        isImportant: /重要/.test(title),
        lastSeenAt: new Date().toISOString()
      });
    });

    return collected;
  }

  function isOwnLessonBulletinToggleActive(toggle) {
    if (!toggle) return false;
    const ownInput = toggle.querySelector?.("input[type='radio'][value='1']");
    if (ownInput && (ownInput.checked || ownInput.hasAttribute?.("checked"))) return true;
    const activeBtn = toggle.querySelector?.(".ui-button.ui-state-active");
    if (activeBtn && /自分に関する掲示のみ/.test(text(activeBtn))) return true;
    return false;
  }

  const LESSON_BULLETIN_CATEGORY_RE = /授業|休講|補講|時間割変更|教室変更/;

  function scanBulletinPageLessonBulletins(doc = document, enrolledCourses = []) {
    const dom = namespace.selectors?.DOM || {};
    const toggles = Array.from(doc.querySelectorAll?.(dom.bulletinLessonToggle || ".rishuJugyoButton") || []);
    if (!toggles.length) return [];

    const courses = enrolledCourses.length ? enrolledCourses : scanEnrolledCourses(doc);
    const items = [];
    const seen = new Set();
    const normTitleKey = (v) => (
      namespace.utils?.normalizeKey
        ? namespace.utils.normalizeKey(v)
        : String(v || "").normalize("NFKC").replace(/[\s\u3000]+/g, "").toLowerCase()
    );

    toggles.forEach((toggle) => {
      const ownOnly = isOwnLessonBulletinToggleActive(toggle);
      const scope = toggle.closest?.(".ui-tabs-panel") || toggle.parentElement?.closest?.("div, section") || doc;
      const dls = Array.from(scope.querySelectorAll?.(dom.bulletinKeijiItem || "dl.keiji, dl#keiji") || []);
      dls.forEach((dl) => {
        if (dl.closest?.("[data-unipa-extension]")) return;
        const category = text(dl.querySelector?.(".keijiCategory"));
        if (category && !LESSON_BULLETIN_CATEGORY_RE.test(category)) return;
        const titleEl = dl.querySelector?.("a.ui-commandlink, a");
        const title = text(titleEl);
        if (!title) return;
        const rawText = String(dl.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
        let metaText = rawText;
        const titleIdx = metaText.lastIndexOf(title);
        if (titleIdx >= 0) metaText = `${metaText.slice(0, titleIdx)} ${metaText.slice(titleIdx + title.length)}`;
        if (category) {
          const catIdx = metaText.indexOf(category);
          if (catIdx >= 0) metaText = `${metaText.slice(0, catIdx)} ${metaText.slice(catIdx + category.length)}`;
        }
        const dateRe = /\d{4}\/\d{1,2}\/\d{1,2}(?:\s+\d{1,2}:\d{2})?/g;
        const metaDates = Array.from(metaText.matchAll(dateRe));
        const allDates = metaDates.length ? metaDates : Array.from(rawText.matchAll(dateRe));
        const date = allDates.length ? allDates[allDates.length - 1][0] : "";
        const bracketRe = /\[([^\]]+)\]/g;
        const metaBrackets = Array.from(metaText.matchAll(bracketRe));
        const allBrackets = metaBrackets.length ? metaBrackets : Array.from(rawText.matchAll(bracketRe));
        const rawFrom = allBrackets.length ? allBrackets[allBrackets.length - 1][1].trim() : "";
        const matchedCourse = matchEnrolledCourse({ title, from: rawFrom, courses });
        if (!ownOnly && !matchedCourse) return;
        const lessonName = matchedCourse || rawFrom;
        const key = `${normTitleKey(title)}|${normalizeCourseMatchKey(lessonName)}|${date}`;
        if (seen.has(key)) return;
        seen.add(key);

        const newIcon = dl.querySelector?.(".iconColorNew");
        const impIcon = dl.querySelector?.(".iconColorAttention");
        const isNew = Boolean(newIcon && !newIcon.classList?.contains?.("hiddenStyle"));
        const isImportant = Boolean(impIcon && !impIcon.classList?.contains?.("hiddenStyle")) || /重要/.test(title);
        items.push({
          id: makeId("授業掲示", title, lessonName, date),
          type: "掲示",
          signText: "掲示",
          signClass: "signPortal signPortalKeiji signPortalLetterSpace",
          category: category || "授業に関する連絡",
          title,
          date,
          lessonName,
          from: rawFrom || lessonName,
          source: "bulletin-page",
          isNew,
          isImportant,
          lastSeenAt: new Date().toISOString()
        });
      });
    });

    return items;
  }

  namespace.scanner = {
    scanPageDeadlines,
    scanProfileAssignments,
    scanCompletedProfileAssignments,
    scanProfileTests,
    scanLotteryPage,
    scanQuestionnaireListPage,
    scanQuestionnaireAnswerPage,
    parseEnqStatus,
    findCourseLinks,
    cleanCourseLabel,
    isStudentTargeted,
    getCourseContext,
    scanAssignmentDetailPage,
    scanAttendancePage,
    scanCourseTopCounts,
    scanEnrolledCourses,
    matchEnrolledCourse,
    scanPortalLessonBulletins,
    scanBulletinPageLessonBulletins,
    isBulletinKind,
    normalizeCourseMatchKey,
    getPaginatorState,
    stripTransient,
    makeId
  };
  globalThis.UnipaExt = namespace;
})();
