(function () {
  const namespace = globalThis.UnipaExt || {};
  const RESCAN_DELAY = 500;
  let started = false;
  let observer = null;
  let timer = null;
  let processing = false;
  let rerunRequested = false;
  let lastRun = null;

  function nowIso() {
    return new Date().toISOString();
  }

  function storageGet(keys) {
    // 共有層へ委譲する (更新直後の無効化エラーを握り潰すため。直接呼出しはクラッシュする)
    return namespace.storage.read(keys);
  }

  function storageSet(value) {
    return namespace.storage.write(value);
  }

  function serializable(items) {
    return (items || []).map((item) => namespace.scanner.stripTransient(item));
  }

  function normalizeStoredList(value) {
    return namespace.utils.normalizeStoredList(value);
  }

  function normalizeKey(value) {
    return String(value || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
  }

  function isStudentEntry(entry) {
    if (!entry) return false;
    if (namespace.scanner.isStudentTargeted) return namespace.scanner.isStudentTargeted(entry);
    return Boolean(entry.studentTargeted);
  }

  function notifyCleanup(count) {
    let toast = document.getElementById("unipa-cleanup-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "unipa-cleanup-toast";
      toast.dataset.unipaExtension = "true";
      toast.setAttribute("role", "status");
      toast.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1200;max-width:min(520px,calc(100vw - 32px));padding:10px 16px;border-radius:999px;background:#333;color:#fff;font-size:13px;";
      document.body?.appendChild(toast);
    }
    toast.textContent = `期限切れの完了履歴${count}件を整理しました`;
    toast.style.display = "block";
    window.setTimeout(() => { toast.style.display = "none"; }, 4000);
  }

  function isVisiblePortalTarget(element) {
    if (!element?.isConnected) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return true;
  }

  function findPortalTarget() {
    const candidates = ["funcForm:j_idt387:j_idt2205", "funcForm:j_idt387:j_idt388"]
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    if (candidates.length === 2) {
      const visible = candidates.filter(isVisiblePortalTarget);
      if (visible.length === 1) return visible[0];
      if (visible.length === 2) {
        const [first, second] = visible;
        return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) ? second : first;
      }
      // 両方とも非表示の場合は下のフォールバックに任せる
    }
    if (candidates.length === 1) {
      if (isVisiblePortalTarget(candidates[0])) return candidates[0];
    }
    const bottom = document.getElementById("mainWrapBottomPortal");
    if (bottom) return bottom;
    const lessonList = document.getElementById("portalLessonList");
    if (lessonList) return lessonList.parentElement || lessonList;
    return null;
  }

  async function notifyLearningItems(kind, entries, settings) {
    await namespace.storage.sendMessage({
      type: namespace.constants.messages.learningItemsUpdated,
      kind,
      entries: serializable(entries),
      settings
    });
  }

  async function processQuestionnaires() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanQuestionnaireListPage();
    namespace.utils.debugLog?.("dashboard", `アンケート走査 ${entries.length}件`, {
      categories: entries.reduce((map, entry) => {
        const key = entry?.category || (entry?.studentTargeted ? "学生向け" : "区分なし");
        map[key] = (map[key] || 0) + 1;
        return map;
      }, {})
    });
    if (!entries.length) return;
    const settings = await namespace.storage.getSettings();
    const result = await storageGet([keys.submittedCache, keys.revertedTasks]);
    const submittedCache = result[keys.submittedCache] || {};
    const revertedTasks = result[keys.revertedTasks] || {};

    entries.forEach((entry) => {
      if (entry.status === "answered" && !revertedTasks[entry.id]) {
        submittedCache[entry.id] = {
          id: entry.id,
          title: entry.title,
          lessonName: "アンケート",
          date: entry.date,
          type: "アンケート",
          submittedAt: nowIso()
        };
      } else if (["unanswered", "in_progress"].includes(entry.status)) {
        delete submittedCache[entry.id];
      }
    });

    // 絞り込み一覧は部分集合のためID基準で統合する (全件上書きで全体が欠ける不具合の対策)
    const prevEntries = normalizeStoredList((await storageGet(keys.questionnaireEntries))[keys.questionnaireEntries]);
    const merged = new Map();
    prevEntries.forEach((item) => {
      if (item?.id) merged.set(item.id, item);
    });
    serializable(entries).forEach((item) => merged.set(item.id, item));
    const allEntries = Array.from(merged.values());

    await storageSet({
      [keys.questionnaireEntries]: { entries: allEntries, fetchedAt: nowIso(), source: "current-page" },
      [keys.submittedCache]: submittedCache
    });
    await learnCourseContext(allEntries);
    await purgeStudentMappings(allEntries);
    await carryOverQuestionnaireState(allEntries);
    await inferQuestionnaireCourses(allEntries);
    await notifyLearningItems("questionnaires", entries, settings);
  }

  // 学生向けの既存対応を破棄する (文脈学習で誤紐付けされた分の一掃)
  async function purgeStudentMappings(allEntries) {
    const keys = namespace.constants.storageKeys;
    const targets = (allEntries || []).filter(isStudentEntry);
    if (!targets.length) return;
    const stored = await storageGet(keys.questionnaireCourseMap);
    const courseMap = { ...(stored[keys.questionnaireCourseMap] || {}) };
    let purged = 0;
    targets.forEach((entry) => {
      if (courseMap[entry.id]) {
        delete courseMap[entry.id];
        purged += 1;
      }
    });
    if (!purged) return;
    namespace.utils.debugLog?.("dashboard", "学生向け対応を除外", { purged });
    await storageSet({ [keys.questionnaireCourseMap]: courseMap });
  }

  // 科目文脈のある画面では、その場で対応表へ記録する。文脈は正として上書きする。
  async function learnCourseContext(allEntries) {
    const keys = namespace.constants.storageKeys;
    const course = namespace.scanner.getCourseContext?.();
    if (!course) return;
    const stored = await storageGet(keys.questionnaireCourseMap);
    const courseMap = { ...(stored[keys.questionnaireCourseMap] || {}) };
    let purged = 0;
    Object.keys(courseMap).forEach((id) => {
      if (/ui-button/i.test(String(courseMap[id] || ""))) {
        delete courseMap[id];
        purged += 1;
      }
    });
    let added = 0;
    (allEntries || []).forEach((entry) => {
      if (!entry?.id || isStudentEntry(entry)) return;
      if (!["unanswered", "in_progress"].includes(entry.status)) return;
      if (courseMap[entry.id] !== course) {
        courseMap[entry.id] = course;
        added += 1;
      }
    });
    if (!added && !purged) return;
    namespace.utils.debugLog?.("dashboard", "文脈で対応表を更新", { course, added, purged });
    await storageSet({ [keys.questionnaireCourseMap]: courseMap });
  }

  // 既見アンケートとの部分一致・定期配信の継承。新規IDでも同一件名なら旧状態を引き継ぎ、
  // 他科目のmarkに波及させない。seen登録簿は profileCourseState.seen に保持する。
  async function carryOverQuestionnaireState(allEntries) {
    const keys = namespace.constants.storageKeys;
    const normalize = normalizeKey;
    const stored = await storageGet([keys.questionnaireCourseMap, keys.profileCourseState]);
    const courseMap = { ...(stored[keys.questionnaireCourseMap] || {}) };
    const state = stored[keys.profileCourseState] || {};
    const seen = { ...(state.seen || {}) };
    let inherited = 0;
    (allEntries || []).forEach((entry) => {
      if (!entry?.id || courseMap[entry.id] || isStudentEntry(entry)) return;
      const title = normalize(entry.title);
      if (!title) return;
      const hit = Object.keys(seen).find((id) => {
        if (id === entry.id) return false;
        const prev = seen[id];
        const prevTitle = normalize(prev.t);
        if (!prevTitle) return false;
        // 同一題名: 定期配信 (前回期限から6〜9日後) または同一期限
        if (prevTitle === title) {
          const prevDate = Date.parse(prev.d || "");
          const curDate = Date.parse(entry.date || "");
          if (!prev.d || !entry.date || prev.d === entry.date) return true;
          if (Number.isFinite(prevDate) && Number.isFinite(curDate)) {
            const days = Math.round((curDate - prevDate) / 86400000);
            if (days >= 6 && days <= 9) return true;
          }
          return false;
        }
        // 部分一致: 同一期限かつ題名の包含 (短文の誤爆防止で8文字以上)
        if (title.length >= 8 && prevTitle.length >= 8 &&
            (title.includes(prevTitle) || prevTitle.includes(title)) &&
            prev.d && entry.date && prev.d === entry.date) return true;
        return false;
      });
      if (hit && courseMap[hit]) {
        courseMap[entry.id] = courseMap[hit];
        inherited += 1;
      }
      seen[entry.id] = { t: String(entry.title || "").slice(0, 36), d: entry.date || "" };
    });
    // storageの1項目8KB制限に収める (80字×300件で溢れて書込失敗するため40件に抑制)
    const seenIds = Object.keys(seen).slice(-40);
    const trimmed = {};
    seenIds.forEach((id) => { trimmed[id] = seen[id]; });
    await storageSet({ [keys.profileCourseState]: { ...(state || {}), seen: trimmed, updatedAt: new Date().toISOString() } });
    if (!inherited) return;
    namespace.utils.debugLog?.("dashboard", "既見から対応を継承", { inherited });
    await storageSet({ [keys.questionnaireCourseMap]: courseMap });
  }

  // 題名末の（）名と履修授業カードの担当教員を突合し、科目を自動推定する。
  // 学習済み対応表は優先し、推定分のみ {ID: 科目名} で追記する。
  async function inferQuestionnaireCourses(entries) {
    const keys = namespace.constants.storageKeys;
    const normalize = normalizeKey;
    const isOrgName = (name) => /(事務課|事務部|センター|課|部|室|委員会|事務室|サポート)/.test(name);
    const targets = (entries || []).filter((entry) =>
      entry?.id && entry?.title && !isStudentEntry(entry) && ["unanswered", "in_progress"].includes(entry.status));
    if (!targets.length) return;
    const stored = await storageGet([keys.timetableEntries, keys.questionnaireCourseMap]);
    const courses = normalizeStoredList(stored[keys.timetableEntries]).filter((course) =>
      course?.title && (course.values?.担当 || (course.source === "course-card" && (course.cells || []).length >= 4)));
    const courseMap = { ...(stored[keys.questionnaireCourseMap] || {}) };
    namespace.utils.debugLog?.("dashboard", "科目推定の材料", {
      targets: targets.length,
      courses: courses.length,
      mapped: targets.filter((entry) => courseMap[entry.id]).length
    });
    if (!courses.length) return;
    let added = 0;
    targets.forEach((entry) => {
      if (courseMap[entry.id]) return;
      const nameMatch = String(entry.title).match(/[（(]([^（）()]+)[）)]?\s*$/);
      const sender = normalize(nameMatch?.[1] || "");
      if (!sender || isOrgName(nameMatch[1])) return;
      const matched = courses.filter((course) => {
        const instructor = normalize(course.values?.担当 || (course.source === "course-card" ? (course.cells?.[3] || "") : ""));
        return instructor && (instructor === sender || instructor.includes(sender) || sender.includes(instructor));
      });
      if (!matched.length) return;
      let pick = matched[0];
      let basis = "担当教員一致";
      if (matched.length > 1) {
        // 同一教員の複数担当は題名との類似で決定。決まらなければ登録しない
        const titleNorm = normalize(entry.title);
        const scored = matched.filter((course) => {
          const courseNorm = normalize(course.title);
          return courseNorm.length >= 2 && (titleNorm.includes(courseNorm) || courseNorm.includes(titleNorm.slice(0, 8)));
        });
        if (scored.length !== 1) return;
        pick = scored[0];
        basis = "担当教員＋科目類似";
      }
      courseMap[entry.id] = pick.title;
      entry.inferredCourse = pick.title;
      entry.inferBasis = basis;
      added += 1;
    });
    if (!added) return;
    namespace.utils.debugLog?.("dashboard", `アンケート科目推定 ${added}件`);
    await storageSet({ [keys.questionnaireCourseMap]: courseMap });
    await storageSet({ [keys.questionnaireEntries]: { entries: serializable(entries), fetchedAt: nowIso(), source: "current-page" } });
  }

  // アンケート回答画面: 設問を抽出し、一覧キャッシュの同名件名へ紐付ける。
  // 回答画面は route=unknown のため、設問の有無で判定する。
  async function processQuestionnaireAnswer() {
    const keys = namespace.constants.storageKeys;
    const scanned = namespace.scanner.scanQuestionnaireAnswerPage();
    if (!scanned) return;
    const normalize = normalizeKey;
    const want = normalize(scanned.title);
    const result = await storageGet(keys.questionnaireEntries);
    const entries = normalizeStoredList(result[keys.questionnaireEntries]);
    let matched = 0;
    entries.forEach((entry) => {
      if (!entry?.title) return;
      const has = normalize(entry.title);
      if (has !== want && !(has.length >= 8 && want.length >= 8 && (has.includes(want) || want.includes(has)))) return;
      entry.questions = scanned.questions;
      entry.questionsScannedAt = scanned.scannedAt;
      matched += 1;
    });
    if (!matched) return;
    namespace.utils.debugLog?.("dashboard", `アンケート設問 ${scanned.questions.length}件を${matched}件に紐付け`);
    await storageSet({ [keys.questionnaireEntries]: { entries: serializable(entries), fetchedAt: result[keys.questionnaireEntries]?.fetchedAt || nowIso(), source: "answer-page-merged" } });
  }

  async function processAssignment() {
    const keys = namespace.constants.storageKeys;
    const detail = namespace.scanner.scanAssignmentDetailPage();
    namespace.utils.debugLog?.("dashboard", `課題詳細走査 ${detail ? "取得" : "未検出"}`);
    if (detail) {
      const result = await storageGet(keys.assignmentDetails);
      const details = result[keys.assignmentDetails] || {};
      details[detail.id] = detail;
      await storageSet({ [keys.assignmentDetails]: details });
    }
    namespace.submissionValidator?.render?.();
    namespace.submissionHandler?.interceptAssignmentSubmission?.();
    await namespace.submissionHandler?.injectManualSubmissionButton?.();
  }

  async function processAttendance() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanAttendancePage();
    namespace.utils.debugLog?.("dashboard", `出欠走査 ${entries.length}件`);
    if (!entries.length) return;
    await storageSet({ [keys.attendanceEntries]: { entries, fetchedAt: nowIso(), source: "current-page" } });
  }

  // 授業資料一覧。科目別訪問のためID基準で統合する。
  async function processMaterials() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanMaterialListPage();
    namespace.utils.debugLog?.("dashboard", `資料走査 ${entries.length}件`, {
      unconfirmed: entries.filter((entry) => entry?.unconfirmed).length
    });
    if (!entries.length) return;
    const prevEntries = normalizeStoredList((await storageGet(keys.materialEntries))[keys.materialEntries]);
    const merged = new Map();
    prevEntries.forEach((item) => {
      if (item?.id) merged.set(item.id, item);
    });
    serializable(entries).forEach((item) => merged.set(item.id, item));
    await storageSet({
      [keys.materialEntries]: { entries: Array.from(merged.values()).slice(-300), fetchedAt: nowIso(), source: "current-page" }
    });
  }

  // 授業TOPの公式残り件数を記録する。自前badgeとの突合材料（表示は変えない）。
  async function processCourseTopCounts() {
    const keys = namespace.constants.storageKeys;
    const counts = namespace.scanner.scanCourseTopCounts?.() || [];
    if (!counts.length) return;
    const stored = await storageGet(keys.courseServerCounts);
    const merged = { ...(stored[keys.courseServerCounts] || {}) };
    counts.forEach((item) => {
      if (!item?.course || !item?.button) return;
      const record = merged[item.course] || { course: item.course, buttons: {} };
      record.buttons[item.button] = { remaining: item.remaining, total: item.total, hasBadge: item.hasBadge };
      record.fetchedAt = nowIso();
      merged[item.course] = record;
    });
    namespace.utils.debugLog?.("dashboard", "公式残り件数を記録", { courses: counts.length });
    await storageSet({ [keys.courseServerCounts]: merged });
  }

  async function processTimetable() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanTimetablePage();
    namespace.utils.debugLog?.("dashboard", `時間割走査 ${entries.length}件`);
    if (!entries.length) return;
    await storageSet({ [keys.timetableEntries]: { entries, fetchedAt: nowIso(), source: "current-page" } });
  }

  async function processGrades() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanGradePage();
    namespace.utils.debugLog?.("dashboard", `成績走査 ${entries.length}件`);
    if (!entries.length) return;
    await storageSet({ [keys.gradeEntries]: { entries, fetchedAt: nowIso(), source: "current-page" } });
  }

  async function processBulletin() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanImportantNotices();
    namespace.utils.debugLog?.("dashboard", `掲示走査 ${entries.length}件`);
    if (!entries.length) return;
    const result = await storageGet(keys.bulletinEntries);
    const merged = new Map();
    normalizeStoredList(result[keys.bulletinEntries]).forEach((item) => {
      if (item?.id) merged.set(item.id, item);
    });
    serializable(entries).forEach((item) => merged.set(item.id, item));
    const cutoff = Date.now() - 30 * 86400000;
    const pruned = Array.from(merged.values()).filter((item) => {
      const posted = Date.parse(item.date || "");
      return !Number.isFinite(posted) || posted >= cutoff;
    }).slice(-200);
    await storageSet({ [keys.bulletinEntries]: pruned });
  }

  async function processLottery() {
    const keys = namespace.constants.storageKeys;
    const entries = namespace.scanner.scanLotteryPage();
    namespace.utils.debugLog?.("dashboard", `抽選走査 ${entries.length}件`);
    if (!entries.length) return;
    const result = await storageGet(keys.deadlineEntries);
    const merged = new Map();
    normalizeStoredList(result[keys.deadlineEntries]).forEach((item) => {
      if (item?.id) merged.set(item.id, item);
    });
    serializable(entries).forEach((item) => merged.set(item.id, item));
    await storageSet({ [keys.deadlineEntries]: Array.from(merged.values()) });
    const settings = await namespace.storage.getSettings();
    await namespace.storage.sendMessage({
      type: namespace.constants.messages.deadlinesUpdated,
      entries: serializable(entries).map((entry) => ({ ...entry, dueAt: namespace.dateUtils.extractDueDate(entry.date)?.toISOString() || "" })),
      settings
    });
  }

  async function processPortal() {
    const keys = namespace.constants.storageKeys;
    const target = findPortalTarget();
    if (!target) return;

    const settings = await namespace.storage.getSettings();
    const currentDeadlines = namespace.scanner.scanPageDeadlines();
    const notices = namespace.scanner.scanImportantNotices();
    const portalTimetable = namespace.scanner.scanTimetablePage();
    if (portalTimetable.length) {
      await storageSet({ [keys.timetableEntries]: { entries: serializable(portalTimetable), fetchedAt: nowIso(), source: "portal-course-cards" } });
    }
    const result = await storageGet([
      keys.deadlineEntries,
      keys.questionnaireEntries,
      keys.attendanceEntries,
      keys.timetableEntries,
      keys.gradeEntries,
      keys.bulletinEntries,
      keys.materialEntries,
      keys.submittedCache,
      keys.hiddenTasks,
      keys.hiddenQuestionnaires,
      keys.bulletinReadItems,
      keys.taskReminders
    ]);

    const cleaned = namespace.dataProcessor.cleanExpiredCache(result[keys.submittedCache] || {}, settings.cleanupDays);
    const prunedCount = Math.max(0, Object.keys(result[keys.submittedCache] || {}).length - Object.keys(cleaned.submittedCache).length);
    if (prunedCount > 0) {
      notifyCleanup(prunedCount);
      namespace.utils.debugLog?.("dashboard", "期限切れ履歴を整理", { prunedCount });
    }
    const storedLottery = normalizeStoredList(result[keys.deadlineEntries]).filter((item) => item?.source === "lottery");
    const sourceDeadlines = (currentDeadlines.length ? currentDeadlines.concat(storedLottery) : normalizeStoredList(result[keys.deadlineEntries]));
    const deadlines = namespace.dataProcessor.deduplicateAndSort(sourceDeadlines, cleaned.submittedCache);
    const liveNoticeIds = new Set(notices.map((notice) => notice.id));
    const storedBulletins = normalizeStoredList(result[keys.bulletinEntries]).filter((item) => item?.id && !liveNoticeIds.has(item.id));
    const mergedNotices = notices.concat(storedBulletins);
    lastRun = {
      at: nowIso(),
      route: "portal",
      counts: {
        deadlines: deadlines.length,
        notices: mergedNotices.length,
        questionnaires: normalizeStoredList(result[keys.questionnaireEntries]).length,
        targetFound: Boolean(target)
      }
    };
    namespace.utils.debugLog?.("dashboard", "ポータル集約", lastRun.counts);

    await storageSet({ [keys.deadlineEntries]: serializable(deadlines), [keys.submittedCache]: cleaned.submittedCache });
    await namespace.storage.sendMessage({
      type: namespace.constants.messages.deadlinesUpdated,
      entries: serializable(deadlines).map((entry) => ({ ...entry, dueAt: namespace.dateUtils.extractDueDate(entry.date)?.toISOString() || "" })),
      settings
    });

    namespace.uiRenderer?.renderDashboard?.({
      deadlines,
      questionnaires: normalizeStoredList(result[keys.questionnaireEntries]),
      notices: mergedNotices,
      attendance: normalizeStoredList(result[keys.attendanceEntries]),
      timetable: normalizeStoredList(result[keys.timetableEntries]),
      grades: normalizeStoredList(result[keys.gradeEntries]),
      materials: normalizeStoredList(result[keys.materialEntries]),
      submittedCache: cleaned.submittedCache,
      hiddenTasks: result[keys.hiddenTasks] || {},
      hiddenQuestionnaires: result[keys.hiddenQuestionnaires] || {},
      readNotices: result[keys.bulletinReadItems] || {},
      taskReminders: result[keys.taskReminders] || {},
      settings,
      updatedAt: nowIso(),
      questionnaireFetchedAt: result[keys.questionnaireEntries]?.fetchedAt || "",
      attendanceFetchedAt: result[keys.attendanceEntries]?.fetchedAt || "",
      timetableFetchedAt: result[keys.timetableEntries]?.fetchedAt || "",
      gradeFetchedAt: result[keys.gradeEntries]?.fetchedAt || "",
      materialFetchedAt: result[keys.materialEntries]?.fetchedAt || ""
    }, target);
  }

  async function processCurrentPage() {
    if (processing) {
      rerunRequested = true;
      return;
    }
    processing = true;
    try {
      const route = namespace.pageContext?.markDocument?.().route || namespace.pageContext?.detectPageType?.() || "unknown";
      lastRun = { at: nowIso(), route, counts: null };
      namespace.utils.debugLog?.("dashboard", `処理開始 route=${route}`);
      if (route === "portal") await processPortal();
      else if (route === "questionnaires" || route === "profile") await processQuestionnaires();
      else if (route === "assignment") await processAssignment();
      else if (route === "attendance") await processAttendance();
      else if (route === "timetable") await processTimetable();
      else if (route === "grades") await processGrades();
      else if (route === "bulletin") await processBulletin();
      else if (route === "lottery") await processLottery();
      else if (route === "materials") await processMaterials();
      await processCourseTopCounts();
      await processQuestionnaireAnswer();
    } catch (error) {
      console.error("[k-smappyon] page analysis failed", error);
    } finally {
      processing = false;
      if (rerunRequested) {
        rerunRequested = false;
        scheduleRescan();
      }
    }
  }

  function scheduleRescan() {
    clearTimeout(timer);
    timer = setTimeout(processCurrentPage, RESCAN_DELAY);
  }

  function isExtensionNode(node) {
    if (!node) return false;
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element) return false;
    const selector = `#${namespace.constants.PANEL_ID}, #${namespace.constants.ui.autosaveRootId}, #unipa-submission-validator, #unipa-maintenance-banner, #unipa-update-wizard, #unipa-syllabus-refine, #unipa-syllabus-deep, #unipa-auto-save-banner, #unipa-auto-save-toast, #unipa-character-counter, .unipa-questionnaire-counter, [data-unipa-extension='true']`;
    return Boolean(element.matches?.(selector) || element.closest?.(selector));
  }

  function mutationIsOnlyExtension(mutations) {
    return mutations.every((mutation) => {
      const changedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
      if (changedNodes.length) return changedNodes.every(isExtensionNode);
      return isExtensionNode(mutation.target);
    });
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      if (!mutationIsOnlyExtension(mutations)) scheduleRescan();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function start() {
    if (window.top !== window) return Promise.resolve();
    if (!started) {
      started = true;
      startObserver();
    }
    return processCurrentPage();
  }

  function stop() {
    started = false;
    clearTimeout(timer);
    timer = null;
    observer?.disconnect();
    observer = null;
    document.getElementById(namespace.constants.PANEL_ID)?.remove();
  }

  function rescan() {
    return processCurrentPage();
  }

  function exportDeadlinesToIcs(items) {
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//k-smappyon//JA", "CALSCALE:GREGORIAN"];
    (items || []).forEach((item) => {
      const due = namespace.dateUtils.extractDueDate(item.date);
      if (!due) return;
      const stamp = due.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
      const uid = `${item.id || namespace.storage.stableHash(item.title)}@unipa-ui-helper`;
      const escape = (value) => String(value || "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
      lines.push("BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stamp}`, `DTSTART:${stamp}`, `DTEND:${stamp}`, `SUMMARY:${escape(item.title)}`, `DESCRIPTION:${escape(`${item.type || "課題"} / ${item.lessonName || ""} / ${item.date || ""}`)}`, "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.join("\r\n");
  }

  namespace.deadlineDashboard = { start, stop, rescan, exportDeadlinesToIcs, getLastRun: () => (lastRun ? { ...lastRun } : null) };
  globalThis.UnipaExt = namespace;
})();
