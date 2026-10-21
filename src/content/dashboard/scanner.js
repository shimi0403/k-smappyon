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
      const lessonName = text(lesson?.querySelector(selectors.lessonTitle)) || namespace.constants.OTHER_LESSON_NAME;
      if (lessonName === namespace.constants.OTHER_LESSON_NAME) return;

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
    const candidates = document.querySelectorAll(".dispUpdateDeadline li, .ui-datalist-item, .lessonKeijiArea p, dl.keiji dd");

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
        lastSeenAt: new Date().toISOString()
      });
    });
  }

  function scanImportantNotices() {
    const selectors = namespace.constants.SELECTORS;
    const found = new Map();
    const candidates = document.querySelectorAll(`${selectors.uiDatalistItem}, ${selectors.lessonKeijiAreaP}, .dispUpdateKeiji li`);

    candidates.forEach((item) => {
      if (item.closest('[data-unipa-extension="true"]')) return;
      const titleElement = item.querySelector(selectors.textTitle);
      const title = text(titleElement);
      if (!title) return;
      if (item.querySelector(selectors.signPortal)?.textContent.match(/課題|アンケート/)) return;
      const bodyText = text(item);
      if (!/掲示/.test(bodyText) || !/重要|必読|変更|緊急/.test(title)) return;

      const date = text(item.querySelector(selectors.textDate));
      const from = Array.from(item.querySelectorAll(selectors.textFrom)).map(text).filter((value) => value && !/[\[\]：]/.test(value)).join(" ") || "学内通達";
      const id = makeId("notice", title, from, date);
      found.set(id, { id, type: "重要掲示", title, date, from, sourceElement: titleElement, lastSeenAt: new Date().toISOString() });
    });

    document.querySelectorAll(".portalSub .infoBtn").forEach((item) => {
      const title = text(item.querySelector(".span"));
      if (!title) return;
      const count = text(item.querySelector(".newNumber"));
      const sourceElement = item.querySelector("a, button");
      const date = count ? `未確認 ${count}件` : "";
      const id = makeId("information", title, "インフォメーション", date);
      found.set(id, {
        id,
        type: "インフォメーション",
        title,
        date,
        from: count ? `${count}件` : "",
        sourceElement,
        lastSeenAt: new Date().toISOString()
      });
    });

    document.querySelectorAll(".portalSub .linkArea .ui-datalist-item").forEach((item) => {
      const sourceElement = item.querySelector("a[href]");
      const title = text(sourceElement);
      if (!title) return;
      const id = makeId("portal-link", title, "リンク", "");
      found.set(id, {
        id,
        type: "リンク",
        title,
        date: "",
        from: "学内リンク",
        sourceElement,
        lastSeenAt: new Date().toISOString()
      });
    });

    scanBulletinTabs().forEach((item) => found.set(item.id, item));

    return Array.from(found.values());
  }

  function scanBulletinTabs() {
    const selectors = namespace.constants.SELECTORS;
    const found = new Map();

    document.querySelectorAll(selectors.bulletinRow || "dl.keiji").forEach((row) => {
      const link = row.querySelector("a.ui-commandlink, a[href]");
      const title = text(link);
      if (!title) return;
      const body = text(row);
      const dateMatch = body.match(/20\d\d\/\d\d?\/\d\d?/);
      const date = dateMatch ? dateMatch[0] : "";
      const category = text(row.querySelector(selectors.bulletinCategory || ".keijiCategory")) || "掲示板";
      const important = Boolean(row.querySelector(".iconColorAttention:not(.hiddenStyle)")) || /重要|緊急/.test(title);
      // 行ボタンが「既読にする」=現在未読、「未読にする」=現在既読。
      const unread = /既読にする/.test(body) ? true : /未読にする/.test(body) ? false : null;
      const id = makeId("bulletin", title, category, date);
      found.set(id, {
        id,
        type: important ? "重要掲示" : "掲示",
        title,
        date,
        from: category,
        unread,
        sourceElement: link,
        sourceRoute: "bulletin",
        lastSeenAt: new Date().toISOString()
      });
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
        const cells = Array.from(row.querySelectorAll("td")).map(text);
        const title = cells[groupIndex];
        const date = cells[deadlineIndex];
        if (!title) return;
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
    if (/回答済/.test(statusText) || statusElement?.classList.contains("signAlreadyAns")) return "answered";
    if (/回答中/.test(statusText) || statusElement?.classList.contains("signInAns")) return "in_progress";
    if (/未回答/.test(statusText) || statusElement?.classList.contains("signStillAns")) return "unanswered";
    if (statusElement?.classList.contains("ansTotal")) return "closed";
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

  // 一覧表の所属カテゴリ (授業利用/学生向けアンケート等)。panel配下の表題から取得する。
  function tableCategory(table) {
    const panel = table.closest?.(".ui-panel");
    const title = text(panel?.querySelector?.(".ui-panel-title"));
    return title || "";
  }

  function scanQuestionnaireListPage() {
    return Array.from(document.querySelectorAll(".enqHeaderGrid")).map((table) => {
      const titleElement = table.querySelector(".enqName a, .enqName");
      const title = text(titleElement);
      if (!title) return null;
      const date = text(table.querySelector(".kigen")).replace(/^期限[：:]?\s*/, "");
      const statusElement = table.querySelector(".sign");
      const statusText = text(statusElement);
      const status = parseEnqStatus(statusElement, statusText);
      const category = tableCategory(table);

      return {
        id: makeId("questionnaire", title, "", date),
        type: "アンケート",
        title,
        date,
        status,
        statusText: statusText || (status === "closed" ? "受付終了" : "状態不明"),
        category,
        studentTargeted: /学生向け/.test(category),
        sourceRoute: "questionnaires",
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
    let course = "";
    document.querySelectorAll(".cpTopArea .cpTgtName").forEach((courseEl) => {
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

  function scanAssignmentDetailPage() {
    if (!document.querySelector("[id*='kdiTstAccordion'] .singleTable")) return null;
    const title = readLabelValue(/課題名|タイトル/) || "無題の課題";
    const group = readLabelValue(/課題グループ/);
    const submissionPeriod = readLabelValue(/課題提出期間|回答期間/);
    const method = readLabelValue(/課題提出方法/);
    const course = readLabelValue(/コース|授業名|科目名/) || compactCourseName();
    const detail = readLabelValue(/課題内容/);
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
      const rateValue = Number.parseInt(rateText.replace(/[^\d]/g, ""), 10);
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

  function headerMap(table) {
    return Array.from(table.querySelectorAll("thead th")).map((cell) => text(cell));
  }

  function scanTimetablePage() {
    const found = new Map();
    const now = new Date().toISOString();

    function addEntry(entry) {
      if (!entry?.title) return;
      const key = entry.id || makeId("timetable", entry.title, entry.day || "", entry.period || "");
      const current = found.get(key);
      if (!current || Object.keys(entry.values || {}).length > Object.keys(current.values || {}).length) {
        found.set(key, { ...entry, id: key, lastSeenAt: now });
      }
    }

    // Table-shaped student timetable page.
    const candidates = Array.from(document.querySelectorAll("#funcContent table, .ui-datatable table, [id*='timetable'] table, [class*='timetable'] table"));
    const scored = candidates.map((table) => {
      const tableText = text(table);
      const dayCount = ["月", "火", "水", "木", "金", "土"].filter((day) => new RegExp(`${day}(?:曜|曜日)?`).test(tableText)).length;
      const hasPeriod = /時限|講時|校時|\d+\s*限/.test(tableText);
      const hasCourse = /科目|授業|講義|教室|担当/.test(tableText);
      const rowCount = table.querySelectorAll("tr").length;
      return { table, score: dayCount * 20 + (hasPeriod ? 25 : 0) + (hasCourse ? 15 : 0) + Math.min(rowCount, 20) };
    }).filter((candidate) => candidate.score >= 45)
      .sort((left, right) => right.score - left.score);

    const table = scored[0]?.table;
    if (table) {
      let headers = headerMap(table);
      if (!headers.length) {
        const headerRow = Array.from(table.querySelectorAll("tr")).find((row) => row.querySelectorAll("th").length >= 2);
        headers = Array.from(headerRow?.querySelectorAll("th, td") || []).map((cell) => text(cell));
      }

      Array.from(table.querySelectorAll("tbody tr, tr")).filter((row) => {
        if (row.closest("thead")) return false;
        const cells = Array.from(row.querySelectorAll(":scope > td"));
        return cells.length >= 2 && cells.some((cell) => text(cell));
      }).forEach((row, index) => {
        const cells = Array.from(row.querySelectorAll(":scope > td")).map((cell) => text(cell));
        if (!cells.some(Boolean)) return;
        const values = Object.fromEntries(cells.map((value, cellIndex) => [headers[cellIndex] || `列${cellIndex + 1}`, value]));
        const title = cells.find((value) => {
          if (value.length < 2) return false;
          if (/^(?:第\s*)?\d{1,2}\s*(?:時限|限|講時|校時)?$/.test(value)) return false;
          if (/^[月火水木金土日](?:曜(?:日)?)?$/.test(value)) return false;
          return true;
        }) || `時間割 ${index + 1}`;
        addEntry({
          id: makeId("timetable", title, cells[0], cells.join("|")),
          title,
          values,
          cells,
          source: "table"
        });
      });
    }

    // The portal's 「履修授業」 tab is card-shaped rather than a table.
    // Cards expose a compact marker such as 「火 4」, which is more stable
    // than the generated JSF ids and can be parsed even while the tab is hidden.
    document.querySelectorAll("#portalCont .lessonArea, #funcContent .lessonArea").forEach((card) => {
      const periodText = text(card.querySelector(".lessonHead .period, .lessonHead"));
      const match = periodText.match(/([月火水木金土日])(?:曜(?:日)?)?\s*(?:第\s*)?(\d{1,2})\s*(?:時限|限|講時|校時)?/u);
      if (!match) return;
      const day = match[1];
      const period = Number(match[2]);
      if (!Number.isInteger(period) || period < 1 || period > 12) return;
      const title = text(card.querySelector(".lessonTitle"));
      if (!title) return;
      const instructor = text(card.querySelector(".lessonDetail p"));
      const room = text(Array.from(card.querySelectorAll(".lessonDetail div")).find((node) => text(node)));
      const values = { 曜日: day, 時限: `${period}`, 科目: title };
      if (instructor) values.担当 = instructor;
      if (room) values.教室 = room;
      addEntry({
        id: makeId("timetable", title, day, String(period)),
        title,
        day,
        period,
        values,
        cells: [day, String(period), title, instructor, room].filter(Boolean),
        source: "course-card"
      });
    });

    return Array.from(found.values()).slice(0, 180);
  }

  function scanGradePage() {
    const candidates = Array.from(document.querySelectorAll("#funcContent table, .ui-datatable table"));
    const table = candidates.find((candidate) => /成績|評価|単位/.test(text(candidate)));
    if (!table) return [];
    const headers = headerMap(table);
    return Array.from(table.querySelectorAll("tbody tr")).map((row, index) => {
      const cells = Array.from(row.querySelectorAll("td")).map((cell) => text(cell));
      if (!cells.some(Boolean)) return null;
      const values = Object.fromEntries(cells.map((value, cellIndex) => [headers[cellIndex] || `列${cellIndex + 1}`, value]));
      const title = cells.find((value) => value.length >= 3 && !/^[ABCDF秀優良可不可認定合否\d.]+$/.test(value)) || `科目 ${index + 1}`;
      const grade = cells.find((value) => /^(秀|優|良|可|不可|認定|合|否|S|A\+?|B\+?|C\+?|D|F)$/i.test(value)) || "";
      return { id: makeId("grade", title, grade, cells.join("|")), title, grade, values, cells, lastSeenAt: new Date().toISOString() };
    }).filter(Boolean).slice(0, 120);
  }

  namespace.scanner = {
    scanPageDeadlines,
    scanImportantNotices,
    scanLotteryPage,
    scanQuestionnaireListPage,
    scanQuestionnaireAnswerPage,
    findCourseLinks,
    cleanCourseLabel,
    isStudentTargeted,
    getCourseContext,
    scanAssignmentDetailPage,
    scanAttendancePage,
    scanCourseTopCounts,
    scanTimetablePage,
    scanGradePage,
    stripTransient,
    makeId
  };
  globalThis.UnipaExt = namespace;
})();
