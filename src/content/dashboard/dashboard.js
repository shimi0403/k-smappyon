(function () {
  const namespace = globalThis.UnipaExt || {};
  const RESCAN_DELAY = 1500;
  let started = false;
  let observer = null;
  let timer = null;
  let processing = false;
  let rerunRequested = false;
  let lastRun = null;
  let lastQuestionnaireSubmitFingerprint = "";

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

  const normalizeKey = namespace.utils.normalizeKey;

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
      toast.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1200;max-width:min(520px,calc(100vw - 32px));padding:10px 16px;border-radius:999px;background:var(--unipa-inverse-bg, #333);color:var(--unipa-inverse-text, #fff);font-size:13px;";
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
    if (!entries.length) {
      // 空一覧でも取得時刻を残す。残さないと未取得判定が永続し毎回全科目巡回になる。
      // 一覧DOMが空 (行ゼロ) の場合、未回答・回答中の保存済み項目は消えた項目 (ゴースト) なので刈る。
      const prev = await storageGet(keys.questionnaireEntries);
      const prevEntries = normalizeStoredList(prev[keys.questionnaireEntries]);
      const kept = prevEntries.filter((item) => !["unanswered", "in_progress"].includes(item?.status));
      if (kept.length !== prevEntries.length) {
        namespace.utils.debugLog?.("dashboard", "空一覧のためゴーストを刈り取り", { removed: prevEntries.length - kept.length });
      }
      await storageSet({
        [keys.questionnaireEntries]: {
          entries: kept,
          fetchedAt: nowIso(),
          source: "current-page-empty"
        }
      });
      return;
    }
    // 関連キーを一括取得し、下流へ共有する（逐次読書の削減）
    const snapshot = await storageGet([
      keys.submittedCache,
      keys.revertedTasks,
      keys.questionnaireEntries,
      keys.questionnaireCourseMap,
      keys.profileCourseState,
      keys.timetableEntries
    ]);
    const submittedCache = snapshot[keys.submittedCache] || {};
    const revertedTasks = snapshot[keys.revertedTasks] || {};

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
    const prevEntries = normalizeStoredList(snapshot[keys.questionnaireEntries]);
    const merged = new Map();
    prevEntries.forEach((item) => {
      if (item?.id) merged.set(item.id, item);
    });
    serializable(entries).forEach((item) => merged.set(item.id, item));
    // 同題名の新IDが出たら旧IDをstale双子として刈る (期限表記揺れ対策)
    const liveIds = new Set(serializable(entries).map((item) => item.id));
    const liveTitles = new Set(serializable(entries).map((item) => normalizeKey(item?.title)).filter(Boolean));
    merged.forEach((item, id) => {
      if (!liveIds.has(id) && liveTitles.has(normalizeKey(item?.title))) merged.delete(id);
    });
    const allEntries = Array.from(merged.values()).slice(-500);

    await storageSet({
      [keys.questionnaireEntries]: { entries: allEntries, fetchedAt: nowIso(), source: "current-page" },
      [keys.submittedCache]: submittedCache
    });
    // 共有スナップショット上で順に処理し、書込は最後に集約する
    const shared = {
      courseMap: { ...(snapshot[keys.questionnaireCourseMap] || {}) },
      state: snapshot[keys.profileCourseState] || {},
      courses: normalizeStoredList(snapshot[keys.timetableEntries]),
      mapDirty: false,
      entriesDirty: false
    };
    shared.seen = { ...(shared.state.seen || {}) };
    learnCourseContext(allEntries, shared);
    purgeStudentMappings(allEntries, shared);
    carryOverQuestionnaireState(allEntries, shared);
    inferQuestionnaireCourses(allEntries, shared);
    const writes = {};
    if (shared.mapDirty) writes[keys.questionnaireCourseMap] = shared.courseMap;
    writes[keys.profileCourseState] = { ...(shared.state || {}), seen: shared.trimmedSeen, updatedAt: new Date().toISOString() };
    if (shared.entriesDirty) {
      writes[keys.questionnaireEntries] = { entries: serializable(allEntries), fetchedAt: nowIso(), source: "current-page" };
    }
    await storageSet(writes);
  }

  // 学生向けの既存対応を破棄する (文脈学習で誤紐付けされた分の一掃)
  function purgeStudentMappings(allEntries, shared) {
    const courseMap = shared?.courseMap || {};
    const targets = (allEntries || []).filter(isStudentEntry);
    if (!targets.length) return;
    let purged = 0;
    targets.forEach((entry) => {
      if (courseMap[entry.id]) {
        delete courseMap[entry.id];
        purged += 1;
      }
    });
    if (!purged) return;
    namespace.utils.debugLog?.("dashboard", "学生向け対応を除外", { purged });
    if (shared) shared.mapDirty = true;
  }

  // 科目文脈のある画面では、その場の回答行に一致する件名のみ対応表へ記録する。
  // 全未回答の一括紐付けは誤科目の原因になるため行わない (到達主義)。
  function learnCourseContext(allEntries, shared) {
    const course = namespace.scanner.getCourseContext?.();
    if (!course) return;
    const courseMap = shared?.courseMap || {};
    let purged = 0;
    Object.keys(courseMap).forEach((id) => {
      if (/ui-button/i.test(String(courseMap[id] || ""))) {
        delete courseMap[id];
        purged += 1;
      }
    });
    const visible = new Set();
    try {
      document.querySelectorAll(".enqHeaderGrid .enqName").forEach((node) => {
        const title = normalizeKey(node.textContent);
        if (title) visible.add(title);
      });
    } catch (_error) {}
    const matchVisible = (title) => {
      const want = normalizeKey(title);
      if (!want) return false;
      if (visible.has(want)) return true;
      if (want.length < 8) return false;
      for (const seen of visible) {
        if (seen.length >= 8 && (seen.includes(want) || want.includes(seen))) return true;
      }
      return false;
    };
    let added = 0;
    (allEntries || []).forEach((entry) => {
      if (!entry?.id || isStudentEntry(entry)) return;
      if (!["unanswered", "in_progress"].includes(entry.status)) return;
      if (!matchVisible(entry.title)) return;
      if (courseMap[entry.id] !== course) {
        courseMap[entry.id] = course;
        added += 1;
      }
    });
    if (!added && !purged) return;
    namespace.utils.debugLog?.("dashboard", "文脈で対応表を更新", { course, added, purged, visibleRows: visible.size });
    if (shared) shared.mapDirty = true;
  }

  // 既見アンケートとの部分一致・定期配信の継承。新規IDでも同一件名なら旧状態を引き継ぎ、
  // 他科目のmarkに波及させない。seen登録簿は profileCourseState.seen に保持する。
  function carryOverQuestionnaireState(allEntries, shared) {
    const normalize = normalizeKey;
    const courseMap = shared?.courseMap || {};
    const seen = shared?.seen || {};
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
    if (shared) {
      shared.trimmedSeen = trimmed;
      if (inherited) shared.mapDirty = true;
    }
    if (!inherited) return;
    namespace.utils.debugLog?.("dashboard", "既見から対応を継承", { inherited });
  }

  // 題名末の（）名と履修授業カードの担当教員を突合し、科目を自動推定する。
  // 学習済み対応表は優先し、推定分のみ {ID: 科目名} で追記する。
  function inferQuestionnaireCourses(entries, shared) {
    const normalize = normalizeKey;
    const isOrgName = (name) => /(事務課|事務部|センター|課|部|室|委員会|事務室|サポート)/.test(name);
    const targets = (entries || []).filter((entry) =>
      entry?.id && entry?.title && !isStudentEntry(entry) && ["unanswered", "in_progress"].includes(entry.status));
    if (!targets.length) return;
    const courses = (shared?.courses || []).filter((course) =>
      course?.title && (course.values?.担当 || (course.source === "course-card" && (course.cells || []).length >= 4)));
    const courseMap = shared?.courseMap || {};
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
    if (shared) {
      shared.mapDirty = true;
      shared.entriesDirty = true;
    }
  }

  // アンケート回答画面: 設問を抽出し、一覧キャッシュの同名件名へ紐付ける。
  // 回答画面は route=unknown のため、設問の有無で判定する。
  // 完了メッセージ検出時は回答済みとして submittedCache へ記録する (badge消灯の前提)。
  async function processQuestionnaireAnswer() {
    const keys = namespace.constants.storageKeys;
    const scanned = namespace.scanner.scanQuestionnaireAnswerPage();
    if (!scanned) return;
    const normalize = normalizeKey;
    const want = normalize(scanned.title);
    const completionText = Array.from(document.querySelectorAll(".ui-messages-info, .ui-growl-item, #messageDialogArea"))
      .map((node) => node.textContent || "").join(" ").replace(/\s+/g, " ").trim();
    // 汎用の「完了」単語は誤検出の元。回答画面の明示文言のみ識別に使う。
    const completed = /回答しました|提出しました|受付しました|登録しました/.test(completionText);
    const result = await storageGet([keys.questionnaireEntries, keys.submittedCache, keys.revertedTasks]);
    const entries = normalizeStoredList(result[keys.questionnaireEntries]);
    const submittedCache = result[keys.submittedCache] || {};
    const revertedTasks = result[keys.revertedTasks] || {};
    let matched = 0;
    let submitted = 0;
    entries.forEach((entry) => {
      if (!entry?.title) return;
      const has = normalize(entry.title);
      if (has !== want && !(has.length >= 8 && want.length >= 8 && (has.includes(want) || want.includes(has)))) return;
      entry.questions = scanned.questions;
      entry.questionsScannedAt = scanned.scannedAt;
      matched += 1;
      if (completed && !revertedTasks[entry.id]) {
        entry.status = "answered";
        entry.statusText = "回答済み";
        submittedCache[entry.id] = {
          id: entry.id,
          title: entry.title,
          lessonName: "アンケート",
          date: entry.date,
          type: "アンケート",
          submittedAt: nowIso()
        };
        submitted += 1;
      }
    });
    if (!matched) return;
    namespace.utils.debugLog?.("dashboard", `アンケート設問 ${scanned.questions.length}件を${matched}件に紐付け`);
    const writes = { [keys.questionnaireEntries]: { entries: serializable(entries), fetchedAt: result[keys.questionnaireEntries]?.fetchedAt || nowIso(), source: "answer-page-merged" } };
    if (submitted) {
      const fingerprint = `${want}:${completionText}`;
      if (fingerprint !== lastQuestionnaireSubmitFingerprint) {
        lastQuestionnaireSubmitFingerprint = fingerprint;
        writes[keys.submittedCache] = submittedCache;
        namespace.utils.debugLog?.("dashboard", `アンケート回答 ${submitted}件を提出済みに記録`);
      }
    }
    await storageSet(writes);
  }

  async function processAssignment() {
    const keys = namespace.constants.storageKeys;
    const detail = namespace.scanner.scanAssignmentDetailPage();
    namespace.utils.debugLog?.("dashboard", `課題詳細走査 ${detail ? "取得" : "未検出"}`);
    if (detail) {
      const result = await storageGet(keys.assignmentDetails);
      const details = result[keys.assignmentDetails] || {};
      details[detail.id] = detail;
      // 無制限増殖の防止。上限100件で古い記録から整理する。
      const ids = Object.keys(details);
      if (ids.length > 100) {
        ids.slice(0, ids.length - 100).forEach((id) => { delete details[id]; });
      }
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
    // 無制限増殖の防止。上限30科目で古い記録から整理する。
    const names = Object.keys(merged);
    if (names.length > 30) {
      names
        .sort((a, b) => String(merged[a]?.fetchedAt || "") < String(merged[b]?.fetchedAt || "") ? -1 : 1)
        .slice(0, names.length - 30)
        .forEach((name) => { delete merged[name]; });
    }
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
      keys.questionnaireCourseMap,
      keys.attendanceEntries,
      keys.timetableEntries,
      keys.gradeEntries,
      keys.bulletinEntries,
      keys.submittedCache,
      keys.bulletinReadItems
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
    // 提出済みcacheの突合トレース (debug ON時のみ)。どの走査行とも一致しないcache件だけを出す。
    Object.values(cleaned.submittedCache).forEach((cacheItem) => {
      const matched = sourceDeadlines.filter((item) => namespace.dataProcessor.cacheMatches?.(item, cacheItem));
      if (!matched.length) {
        namespace.utils.debugLog?.("dashboard", "提出済み突合不可", {
          title: cacheItem.title,
          lessonName: cacheItem.lessonName,
          scanCount: sourceDeadlines.length
        });
      }
    });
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

    const dashboardState = {
      deadlines,
      questionnaires: normalizeStoredList(result[keys.questionnaireEntries]),
      courseMap: result[keys.questionnaireCourseMap] || {},
      notices: mergedNotices,
      attendance: normalizeStoredList(result[keys.attendanceEntries]),
      timetable: normalizeStoredList(result[keys.timetableEntries]),
      grades: normalizeStoredList(result[keys.gradeEntries]),
      submittedCache: cleaned.submittedCache,
      readNotices: result[keys.bulletinReadItems] || {},
      settings,
      updatedAt: nowIso(),
      questionnaireFetchedAt: result[keys.questionnaireEntries]?.fetchedAt || "",
      attendanceFetchedAt: result[keys.attendanceEntries]?.fetchedAt || "",
      timetableFetchedAt: result[keys.timetableEntries]?.fetchedAt || "",
      gradeFetchedAt: result[keys.gradeEntries]?.fetchedAt || ""
    };
    namespace.uiRenderer?.renderDashboard?.(dashboardState, target);
    try {
      namespace.uiRenderer?.injectImportantExtras?.(dashboardState);
    } catch (_error) {}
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

  function wizardActive() {
    // 更新wizard動作中は巡回が直接rescanするため、observer由来の重複走査を抑止する。
    // (page_enhancerの展開抑止と同一判定)
    if (document.getElementById("unipa-update-wizard")) return true;
    try {
      return sessionStorage.getItem("unipa.update.wizard.active") === "1";
    } catch (_error) {
      return false;
    }
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      if (!mutationIsOnlyExtension(mutations) && !wizardActive()) scheduleRescan();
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
