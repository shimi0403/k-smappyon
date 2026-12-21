(function () {
  const namespace = globalThis.UnipaExt || {};
  const RESCAN_DELAY = 1500;
  const PORTAL_RESCAN_DELAY = 150;
  let started = false;
  let observer = null;
  let timer = null;
  let processing = false;
  let processPromise = null;
  let rerunRequested = false;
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
      toast.style.display = "none";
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
    // 日表示・月表示・履修授業のどのタブが開いていても同一の #portalCont タブコンテナを基準にし、
    // タブ切り替え時にダッシュボードが #portalSupport の上下へ移動しないよう固定する。
    const contTarget = document.querySelector(namespace.selectors?.DOM?.portalContTabs || "#portalCont > .ui-tabs, #portalCont");
    if (contTarget && isVisiblePortalTarget(contTarget)) return contTarget;
    const bottom = document.getElementById("mainWrapBottomPortal");
    if (bottom) return bottom;
    const lessonList = document.getElementById("portalLessonList");
    if (lessonList) return lessonList.parentElement || lessonList;
    return null;
  }

  const STALE_PROFILE_MS = 30 * 86400000;

  function resolveQuestionnaireCourse(entry, courseMap = {}) {
    if (namespace.utils?.resolveCourseLabel) {
      return namespace.utils.resolveCourseLabel(
        entry?.studentTargeted ? "" : entry?.lessonName,
        courseMap?.[entry?.id]
      );
    }
    const direct = String(entry?.lessonName || courseMap?.[entry?.id] || "").trim();
    return /^(?:授業利用アンケート|学生向けアンケート|アンケート|授業評価)$/.test(direct) ? "" : direct;
  }

  function isStaleProfileItem(item, now = Date.now()) {
    if (!item || (item.source !== "profile" && item.source !== "profile-test" && item.sourceRoute !== "profile")) {
      return false;
    }
    if (namespace.dateUtils?.extractDueDate?.(item?.date || item?.dueAt || "")) return false;
    const seenAt = Date.parse(item?.lastSeenAt || "");
    return Number.isFinite(seenAt) && (now - seenAt > STALE_PROFILE_MS);
  }

  function keepExistingCourseRecords(prevList, { course, paginator, isScopeTarget }) {
    const courseNorm = normalizeKey(course);
    const currentPage = paginator?.currentPage || 1;
    const hasMulti = Boolean(paginator?.hasMultiplePages) || prevList.some((item) =>
      isScopeTarget(item) && courseNorm && normalizeKey(item.lessonName) === courseNorm && (item.page || 1) > 1
    );
    return prevList.filter((item) => {
      if (!item?.id) return false;
      if (!isScopeTarget(item)) return true;
      if (!courseNorm || normalizeKey(item.lessonName) !== courseNorm) return true;
      if (!hasMulti) return false;
      return (item.page || 1) !== currentPage;
    });
  }

  function isQuestionnaireAnswerOrEvalPage() {
    if (typeof document?.querySelector !== "function") return false;
    if (document.querySelector(".enqHeaderTitle, .questListArea")) return true;
    const headerText = String(document.querySelector("#funcHeader, .ui-breadcrumb, [id*='breadCrumb']")?.textContent || "");
    return /授業評価/.test(headerText);
  }

  function isConfirmedEmptyQuestionnaireList() {
    if (isQuestionnaireAnswerOrEvalPage()) return false;
    if (typeof document?.querySelector !== "function") return true;
    const funcContent = document.querySelector("#funcContent");
    if (!funcContent) return true;
    if (document.querySelector(".ui-datatable-empty-message, .ui-messages, .enqHeaderGrid")) return true;
    const text = String(funcContent.textContent || "");
    if (/対象データがありません|該当データがありません|アンケートはありません/.test(text)) return true;
    return /回答対象アンケート/.test(text);
  }

  async function processQuestionnaires(options = {}) {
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
      // 個別回答画面 (.enqHeaderTitle / .questListArea)・授業評価画面・Ajax 描画前は誤削除しない。
      if (options.fullList !== true || !isConfirmedEmptyQuestionnaireList()) return;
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
      keys.profileCourseState
    ]);
    const submittedCache = snapshot[keys.submittedCache] || {};
    const revertedTasks = snapshot[keys.revertedTasks] || {};
    const courseMapSnap = snapshot[keys.questionnaireCourseMap] || {};

    entries.forEach((entry) => {
      if (entry.status === "answered" && !revertedTasks[entry.id]) {
        submittedCache[entry.id] = {
          id: entry.id,
          title: entry.title,
          lessonName: resolveQuestionnaireCourse(entry, courseMapSnap),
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
    const nextList = serializable(entries);
    const isProfileItem = (x) => x?.sourceRoute === "profile" || x?.source === "profile";
    nextList.forEach((item) => {
      const prev = merged.get(item.id);
      if (prev && isProfileItem(prev) && !isProfileItem(item)) {
        merged.set(item.id, {
          ...item,
          lessonName: prev.lessonName || item.lessonName,
          source: prev.source || prev.sourceRoute,
          sourceRoute: prev.sourceRoute,
          questions: item.questions?.length ? item.questions : prev.questions,
          questionsScannedAt: item.questionsScannedAt || prev.questionsScannedAt
        });
      } else {
        merged.set(item.id, item);
      }
    });
    // 同題名・同科目・同一期限の新IDが出たら旧IDをstale双子として刈る (別科目・別期限アンケート誤削除を防止)
    const liveIds = new Set(nextList.map((item) => item.id));
    const normDate = namespace.utils?.normalizeTestDate
      || ((v) => String(v || "").replace(/（[^）]*）|\([^)]*\)|あと\d+[日時間分秒]+/g, "").replace(/[\s\u3000]+/g, ""));
    const sameEnqDate = (a, b) => !a || !b || normDate(a) === normDate(b);
    merged.forEach((item, id) => {
      if (liveIds.has(id)) return;
      const titleKey = normalizeKey(item?.title);
      if (!titleKey) return;
      const lessonKey = normalizeKey(item?.lessonName);
      const sameScopeMatch = nextList.some((next) =>
        normalizeKey(next?.title) === titleKey &&
        normalizeKey(next?.lessonName) === lessonKey &&
        sameEnqDate(item?.date, next?.date)
      );
      if (sameScopeMatch) {
        merged.delete(id);
      } else if (!lessonKey) {
        const sameDateWithCourse = nextList.some((next) =>
          normalizeKey(next?.lessonName) &&
          normalizeKey(next?.title) === titleKey &&
          sameEnqDate(item?.date, next?.date)
        );
        if (sameDateWithCourse) merged.delete(id);
      }
    });
    const dedupe = namespace.dataProcessor?.deduplicateQuestionnaires;
    const rawAllEntries = Array.from(merged.values()).slice(-500);
    let allEntries = dedupe ? dedupe(rawAllEntries, courseMapSnap) : rawAllEntries;

    await storageSet({
      [keys.questionnaireEntries]: { entries: allEntries, fetchedAt: nowIso(), source: "current-page" },
      [keys.submittedCache]: submittedCache
    });
    // 共有スナップショット上で順に処理し、書込は最後に集約する
    const shared = {
      courseMap: { ...courseMapSnap },
      state: snapshot[keys.profileCourseState] || {},
      mapDirty: false,
      entriesDirty: false
    };
    shared.seen = { ...(shared.state.seen || {}) };
    learnCourseContext(allEntries, shared);
    purgeStudentMappings(allEntries, shared);
    carryOverQuestionnaireState(allEntries, shared);
    if (dedupe) {
      const cleanedAfterLearn = dedupe(allEntries, shared.courseMap);
      if (cleanedAfterLearn.length !== allEntries.length) {
        allEntries = cleanedAfterLearn;
        shared.entriesDirty = true;
      }
    }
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
      if (entry.lessonName && normalizeKey(entry.lessonName) !== normalizeKey(course)) return;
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
          const parseMs = (raw) => namespace.dateUtils?.extractDueDate?.(raw)?.getTime?.() ?? Date.parse(raw || "");
          const prevDate = parseMs(prev.d);
          const curDate = parseMs(entry.date);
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
    const result = await storageGet([keys.questionnaireEntries, keys.submittedCache, keys.revertedTasks, keys.questionnaireCourseMap]);
    const entries = normalizeStoredList(result[keys.questionnaireEntries]);
    const submittedCache = result[keys.submittedCache] || {};
    const revertedTasks = result[keys.revertedTasks] || {};
    const courseMap = result[keys.questionnaireCourseMap] || {};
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
          lessonName: resolveQuestionnaireCourse(entry, courseMap),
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
    // ストレージI/Oの遅延や失敗に引きずられずコピーボタンを即座に表示する
    namespace.submissionHandler?.injectAssignmentCopyButton?.();
    const keys = namespace.constants.storageKeys;
    const detail = namespace.scanner.scanAssignmentDetailPage();
    namespace.utils.debugLog?.("dashboard", `課題詳細走査 ${detail ? "取得" : "未検出"}`);
    if (detail) {
      const result = await storageGet(keys.assignmentDetails);
      const details = result[keys.assignmentDetails] || {};
      const prev = details[detail.id];
      const mergedNames = (detail.attachmentNames?.length ? detail.attachmentNames : prev?.attachmentNames) || [];
      details[detail.id] = {
        ...detail,
        hasAttachment: Boolean(detail.hasAttachment || mergedNames.length),
        attachmentNames: mergedNames
      };
      // 無制限増殖の防止。上限100件で古い記録から整理する。
      const ids = Object.keys(details);
      if (ids.length > 100) {
        ids.slice(0, ids.length - 100).forEach((id) => { delete details[id]; });
      }
      await storageSet({ [keys.assignmentDetails]: details });
    }
    namespace.submissionHandler?.interceptAssignmentSubmission?.();
    await namespace.submissionHandler?.injectManualSubmissionButton?.();
  }

  async function processProfileAssignments() {
    const keys = namespace.constants.storageKeys;
    const scanned = namespace.scanner.scanProfileAssignments?.() || [];
    const completedScanned = namespace.scanner.scanCompletedProfileAssignments?.() || [];
    const course = namespace.scanner.getCourseContext?.() || "";
    const hasTable = Boolean(document.querySelector?.(namespace.selectors?.DOM?.assignmentTable || "[id='funcForm:gakKdiTstList'], [id$='gakKdiTstList']"));
    if (!scanned.length && !completedScanned.length && (!hasTable || !course)) return;

    const result = await storageGet([keys.deadlineEntries, keys.submittedCache, keys.revertedTasks]);
    const submittedCache = { ...(result[keys.submittedCache] || {}) };
    const revertedTasks = result[keys.revertedTasks] || {};
    let cacheDirty = false;
    completedScanned.forEach((item) => {
      if (!item?.id || revertedTasks[item.id]) return;
      const alreadyMatched = Boolean(submittedCache[item.id]) || Object.values(submittedCache).some((entry) =>
        namespace.dataProcessor?.cacheMatches?.(item, entry)
      );
      if (!alreadyMatched) {
        submittedCache[item.id] = {
          id: item.id,
          title: item.title,
          lessonName: item.lessonName || course,
          date: item.date,
          type: "課題",
          status: "submitted",
          submittedAt: nowIso()
        };
        cacheDirty = true;
      }
    });

    const tableNode = document.querySelector?.(namespace.selectors?.DOM?.assignmentTable || "[id='funcForm:gakKdiTstList'], [id$='gakKdiTstList']");
    const paginator = namespace.scanner.getPaginatorState?.(tableNode) || { currentPage: 1, hasMultiplePages: false };
    const prev = normalizeStoredList(result[keys.deadlineEntries]);
    const kept = hasTable && course
      ? keepExistingCourseRecords(prev, { course, paginator, isScopeTarget: (item) => item?.source === "profile" })
      : prev.filter((item) => Boolean(item?.id));
    const merged = namespace.dataProcessor.deduplicateAndSort(
      kept.concat(serializable(scanned)),
      submittedCache
    );
    const writes = {
      [keys.deadlineEntries]: { entries: serializable(merged), fetchedAt: nowIso(), source: "profile-assignments" }
    };
    if (cacheDirty) writes[keys.submittedCache] = submittedCache;
    await storageSet(writes);
  }

  async function processProfileTests() {
    const keys = namespace.constants.storageKeys;
    const domSelectors = namespace.selectors?.DOM || {};
    const tableSel = [
      domSelectors.testTable || "[id='funcForm:testList'], [id$='testList']",
      domSelectors.testStateTable || "[id$='testStateList']"
    ].join(", ");
    const tableNode = document.querySelector?.(tableSel);
    const hasTable = Boolean(tableNode);
    if (!hasTable) return;

    const scanned = namespace.scanner.scanProfileTests?.() || [];
    const course = namespace.scanner.getCourseContext?.() || "";
    const paginator = namespace.scanner.getPaginatorState?.(tableNode) || { currentPage: 1, hasMultiplePages: false };
    const result = await storageGet(keys.testEntries);
    const prev = normalizeStoredList(result[keys.testEntries]).filter((item) => item?.id && item.type === "テスト" && !isStaleProfileItem(item));
    const kept = keepExistingCourseRecords(prev, { course, paginator, isScopeTarget: () => true });

    const byId = new Map();
    kept.forEach((item) => byId.set(item.id, item));
    serializable(scanned).forEach((item) => {
      if (item?.id && item.type === "テスト") byId.set(item.id, item);
    });

    const normDate = namespace.utils?.normalizeTestDate
      || ((v) => String(v || "").replace(/[（(][^）)]*[）)]/g, "").replace(/[\s\u3000]+/g, ""));
    const entriesList = Array.from(byId.values());
    const scopedKeys = entriesList
      .filter((item) => Boolean(String(item.lessonName || "").trim()))
      .map((item) => ({
        title: normalizeKey(item.title),
        date: normDate(item.date)
      }));
    const deduped = entriesList.filter((item) => {
      if (String(item.lessonName || "").trim()) return true;
      const t = normalizeKey(item.title);
      const d = normDate(item.date);
      return !scopedKeys.some((s) => s.title === t && (!d || !s.date || s.date === d));
    });
    const entries = deduped
      .sort((a, b) => ((a.status === "unsubmitted" ? 0 : 1) - (b.status === "unsubmitted" ? 0 : 1)))
      .slice(0, 300);
    await storageSet({
      [keys.testEntries]: { entries, fetchedAt: nowIso(), source: "profile-tests" }
    });
    namespace.utils.debugLog?.("dashboard", `テスト走査 ${scanned.length}件`, { course, total: entries.length });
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
    const lessonBulletinsKey = keys.lessonBulletinEntries || "unipa.lesson.bulletins";
    const enrolledCoursesKey = keys.enrolledCourses || "unipa.enrolled.courses";
    const target = findPortalTarget();
    if (!target) return;

    const settings = await namespace.storage.getSettings();
    const currentDeadlines = namespace.scanner.scanPageDeadlines();
    const hiddenSeqBefore = namespace.uiRenderer?.getHiddenMutationSeq?.() ?? 0;
    const result = await storageGet([
      keys.deadlineEntries,
      keys.questionnaireEntries,
      keys.testEntries,
      lessonBulletinsKey,
      enrolledCoursesKey,
      keys.assignmentDetails,
      keys.questionnaireCourseMap,
      keys.profileCourseState,
      keys.attendanceEntries,
      keys.submittedCache,
      keys.revertedTasks,
      keys.hiddenPortalItems,
      keys.courseServerCounts,
      keys.licenseState
    ]);

    const cleaned = namespace.dataProcessor.cleanExpiredCache(result[keys.submittedCache] || {}, settings.cleanupDays);
    const prunedCount = Math.max(0, Object.keys(result[keys.submittedCache] || {}).length - Object.keys(cleaned.submittedCache).length);
    const revertedTasks = result[keys.revertedTasks] || {};
    let portalSubmittedDirty = false;
    document.querySelectorAll?.(namespace.selectors?.DOM?.portalListItem || "#portalSupport .ui-datalist-item").forEach((row) => {
      if (row.dataset?.unipaExtension === "true") return;
      const signEl = row.querySelector?.(namespace.selectors?.DOM?.signPortal || ".signPortal");
      const signText = String(signEl?.textContent || "").replace(/[\s\u3000]+/g, "");
      if (!(/課題/.test(signText) || signEl?.classList?.contains?.("signPortalKadai"))) return;
      const rowStatusText = namespace.dataProcessor?.extractStatusText?.(row)
        || String(row.querySelector?.(".sign, .ans, dd.stateIcon")?.textContent || "").replace(/[\s\u3000]+/g, " ");
      const isRowSubmitted = namespace.dataProcessor?.isSubmittedAssignmentStatus
        ? namespace.dataProcessor.isSubmittedAssignmentStatus(rowStatusText, row)
        : (Boolean(row.querySelector?.(".signEndSubmit")) || /提出済|提出終了|提出完了|確認済|採点済/.test(rowStatusText));
      if (!isRowSubmitted) return;
      const title = String(row.querySelector?.(namespace.selectors?.DOM?.textTitle || ".textTitle")?.textContent || row.querySelector?.("a")?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
      if (!title) return;
      const date = String(row.querySelector?.(namespace.selectors?.DOM?.textDate || ".textDate")?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
      const from = Array.from(row.querySelectorAll?.(namespace.selectors?.DOM?.textFrom || ".textFrom") || []).map((n) => (n.textContent || "").trim()).join("").replace(/^\[|\]$/g, "").trim();
      const id = namespace.scanner.makeId("課題", title, from, date);
      if (revertedTasks[id] || cleaned.submittedCache[id]) return;
      const alreadyMatched = Object.values(cleaned.submittedCache).some((c) => namespace.dataProcessor.cacheMatches?.({ id, title, lessonName: from, date }, c));
      if (!alreadyMatched) {
        cleaned.submittedCache[id] = { id, title, lessonName: from, date, type: "課題", status: "submitted", submittedAt: nowIso() };
        portalSubmittedDirty = true;
      }
    });

    if (prunedCount > 0) {
      notifyCleanup(prunedCount);
      namespace.utils.debugLog?.("dashboard", "期限切れ履歴を整理", { prunedCount });
    }
    const rawQuestionnaires = normalizeStoredList(result[keys.questionnaireEntries]);
    const courseMap = result[keys.questionnaireCourseMap] || {};
    const dedupe = namespace.dataProcessor?.deduplicateQuestionnaires;
    const cleanedQuestionnaires = dedupe ? dedupe(rawQuestionnaires, courseMap) : rawQuestionnaires;
    const activeDeadlines = normalizeStoredList(result[keys.deadlineEntries]).filter((item) => !isStaleProfileItem(item));
    const serverCounts = result[keys.courseServerCounts] || {};
    const serverCountList = Object.entries(serverCounts);
    const hasPortalFeed = Boolean(
      document.querySelector?.("#portalLessonList .lessonMain, #portalSchedule2 .lessonMain")
    );
    const isClearedByCourseCount = (item) => {
      if (!item || (item.source !== "profile" && item.sourceRoute !== "profile")) return false;
      if (namespace.dataProcessor?.isPreOpenTask?.(item)) return false;
      const itemCourse = normalizeKey(item.lessonName);
      if (!itemCourse) return false;
      const seenMs = Date.parse(item.lastSeenAt || "");
      return serverCountList.some(([cName, rec]) => {
        if (normalizeKey(cName) !== itemCourse) return false;
        const btn = rec?.buttons?.["課題提出"];
        if (!btn || !btn.hasBadge || btn.total <= 0 || btn.remaining !== 0) return false;
        const recMs = Date.parse(rec.fetchedAt || "");
        return !Number.isFinite(seenMs) || (Number.isFinite(recMs) && recMs >= seenMs);
      });
    };
    const storedExtras = activeDeadlines.filter((item) => {
      if (isClearedByCourseCount(item)) return false;
      if (item?.source === "lottery" || item?.source === "profile" || item?.sourceRoute === "profile") return true;
      return !hasPortalFeed || (item?.sourceRoute !== "portal" && item?.sourceRoute !== "portal-fallback");
    });
    const sourceDeadlines = currentDeadlines.length || hasPortalFeed
      ? currentDeadlines.concat(storedExtras)
      : activeDeadlines;
    const mergedDeadlines = namespace.deadlineHarvest?.dedupeSimilarEntries?.(sourceDeadlines) || sourceDeadlines;
    const persistDeadlines = namespace.dataProcessor.deduplicateAndSort(mergedDeadlines, {});
    const deadlines = namespace.dataProcessor.deduplicateAndSort(mergedDeadlines, cleaned.submittedCache);
    // 提出済みcacheの突合トレース (debug ON時のみ)。どの走査行とも一致しないcache件だけを出す。
    if (settings.debugLoggingEnabled === true) {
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
    }
    namespace.utils.debugLog?.("dashboard", "ポータル集約", {
      deadlines: deadlines.length,
      questionnaires: cleanedQuestionnaires.length,
      targetFound: Boolean(target)
    });

    const storedTests = normalizeStoredList(result[keys.testEntries]);
    const domSelectors = namespace.selectors?.DOM || {};
    const extractRowSummary = (row, fallbackLessonName = "", source = "") => {
      const cleanText = (node) => String(node?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
      const title = cleanText(row.querySelector?.(domSelectors.textTitle || ".textTitle"))
        || Array.from(row.querySelectorAll?.("a") || []).map(cleanText).find(Boolean)
        || "";
      if (!title) return null;
      const signEl = row.querySelector?.(domSelectors.signPortal || ".signPortal");
      const signText = String(signEl?.textContent || "").replace(/[\s\u3000]+/g, "");
      const type = /アンケ/.test(signText)
        ? "アンケート"
        : /テスト/.test(signText)
          ? "テスト"
          : (/課題/.test(signText) || signEl?.classList?.contains?.("signPortalKadai"))
            ? "課題"
            : (signText || "掲示");
      const rawFrom = Array.from(row.querySelectorAll?.(domSelectors.textFrom || ".textFrom") || [])
        .map((n) => (n.textContent || "").trim())
        .join("")
        .replace(/^\[|\]$/g, "")
        .trim();
      const cleanedFrom = /^(?:アンケート|掲示|重要|期限あり)$/.test(rawFrom) ? "" : rawFrom;
      const cleanedFallback = fallbackLessonName
        ? (namespace.scanner?.cleanCourseLabel?.(fallbackLessonName) || fallbackLessonName)
        : "";
      const lessonName = cleanedFallback || cleanedFrom;
      const from = cleanedFrom || cleanedFallback;
      const date = cleanText(row.querySelector?.(domSelectors.textDate || ".textDate"));
      return {
        type,
        title,
        from,
        lessonName,
        ...(fallbackLessonName && fallbackLessonName !== lessonName ? { rawLessonName: fallbackLessonName } : {}),
        date,
        source
      };
    };
    const portalListRoot = document.querySelector?.("#portalSupport");
    const portalRows = [];
    if (portalListRoot) {
      portalListRoot.querySelectorAll?.(domSelectors.portalListItem || ".ui-datalist-item").forEach((row) => {
        if (row.hasAttribute?.("data-unipa-extension") || row.closest?.("[data-unipa-ext-panel]")) return;
        const summary = extractRowSummary(row, "", "portal-support");
        if (summary) portalRows.push(summary);
      });
    }
    const portalHasMore = Boolean(
      portalListRoot &&
      Array.from(portalListRoot.querySelectorAll?.("a, button") || []).some((node) => {
        if (node.closest?.("[data-unipa-extension], [data-unipa-ext-panel]")) return false;
        return /もっと見る/.test(String(node.textContent || ""));
      })
    );
    const lessonKeijiRows = [];
    const lessonKeijiSel = domSelectors.lessonKeijiScanItem || domSelectors.lessonKeijiItem || ".lessonKeijiArea p, .lessonKeijiArea li";
    document.querySelectorAll?.(lessonKeijiSel).forEach((row) => {
      if (row.closest?.("[data-unipa-extension], [data-unipa-ext-panel]")) return;
      const card = row.closest?.(domSelectors.lessonArea || ".lessonArea");
      const fallbackLesson = String(card?.querySelector?.(domSelectors.lessonTitle || ".lessonTitle")?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
      const summary = extractRowSummary(row, fallbackLesson, "lesson-keiji");
      if (summary) lessonKeijiRows.push(summary);
    });
    const lessonAreaSel = domSelectors.lessonArea || ".lessonArea";
    const lessonKeijiAreaSel = domSelectors.lessonKeijiArea || ".lessonKeijiArea";
    const portalLessonListSel = domSelectors.portalLessonList || "#portalLessonList";
    const portalLessonAreas = document.querySelectorAll?.(`${portalLessonListSel} ${lessonAreaSel}`) || [];
    const lessonKeijiScanned = portalLessonAreas.length > 0 && Boolean(document.querySelector?.(`${portalLessonListSel} ${lessonKeijiAreaSel}`));
    const storedEnrolled = normalizeStoredList(result[enrolledCoursesKey]?.courses || result[enrolledCoursesKey]);
    const domEnrolled = namespace.scanner?.scanEnrolledCourses?.(document) || [];
    const attendanceEnrolled = normalizeStoredList(result[keys.attendanceEntries])
      .filter((item) => item?.title)
      .map((item) => ({
        name: item.title,
        teachers: item.instructor ? [item.instructor] : []
      }));
    const extraCourseNames = [
      ...Object.keys(result[keys.profileCourseState]?.courses || {}),
      ...Object.keys(serverCounts),
      ...deadlines.map((item) => item?.lessonName),
      ...cleanedQuestionnaires.map((item) => item?.lessonName),
      ...storedTests.map((item) => item?.lessonName)
    ].filter(Boolean);
    const mergedEnrolledCourses = mergeEnrolledCourses(storedEnrolled, domEnrolled.concat(attendanceEnrolled), extraCourseNames);
    const rawBulletins = normalizeStoredList(result[lessonBulletinsKey]);
    const scannedBulletins = namespace.scanner?.scanPortalLessonBulletins?.(document, mergedEnrolledCourses) || [];
    // 一度取得した履修授業の掲示は既読や表示切替後に公式一覧から消えても30日間保持し、自動削除しない。
    const mergedBulletins = namespace.dataProcessor?.mergeLessonBulletins
      ? namespace.dataProcessor.mergeLessonBulletins(rawBulletins, scannedBulletins, {
          fullLessonListScanned: false,
          portalSupportScanned: false,
          activeDayCourseKeys: []
        })
      : scannedBulletins;

    const allDayRoot = document.querySelector?.("#portalSchedule1");
    const allDayDate = String(document.querySelector?.(domSelectors.portalDateDisp || "#portalDate .dateDisp")?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
    const allDayRows = [];
    if (allDayRoot) {
      const allDaySel = domSelectors.portalAllDayItem || "#portalSchedule1 .ourscheduleArea p, #portalSchedule1 .myscheduleArea .ui-datalist-item, #portalSchedule1 .myscheduleArea p";
      allDayRoot.querySelectorAll?.(allDaySel).forEach((row) => {
        if (row.closest?.("[data-unipa-extension]")) return;
        if (row.parentElement?.closest?.(".unipa-allday-row")) return;
        const link = row.querySelector?.("a");
        if (!link && row.querySelector?.("button:not(.unipa-trash-btn)")) return;
        const linkText = String(link?.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
        const title = linkText || String(row.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
        if (!title || /^マイスケジュール追加$/.test(title)) return;
        allDayRows.push({ type: "終日予定", title, date: allDayDate, lessonName: "", source: "allday" });
      });
    }
    const allDayScanned = Boolean(allDayRoot && allDayRows.length > 0);
    const portalScanned = Boolean(portalListRoot && portalRows.length > 0);
    const deadlinesScanned = portalScanned || deadlines.length > 0;
    const questionnaireFetched = Boolean(result[keys.questionnaireEntries]?.fetchedAt) || cleanedQuestionnaires.length > 0;
    const testFetched = Boolean(result[keys.testEntries]?.fetchedAt) || storedTests.length > 0;
    const hiddenMutatedDuringScan = (namespace.uiRenderer?.getHiddenMutationSeq?.() ?? 0) !== hiddenSeqBefore;
    let rawHiddenItems = result[keys.hiddenPortalItems] || {};
    if (hiddenMutatedDuringScan) {
      const latestHidden = await storageGet([keys.hiddenPortalItems]);
      rawHiddenItems = latestHidden[keys.hiddenPortalItems] || {};
    }
    const prunedHidden = (!hiddenMutatedDuringScan && namespace.dataProcessor?.pruneStaleHiddenItems)
      ? namespace.dataProcessor.pruneStaleHiddenItems(rawHiddenItems, {
          portalScanned,
          portalHasMore,
          deadlinesScanned,
          portalRows,
          lessonKeijiScanned,
          lessonKeijiRows,
          allDayScanned,
          allDayDate,
          allDayRows,
          deadlines,
          questionnaires: cleanedQuestionnaires,
          tests: storedTests,
          lessonBulletins: mergedBulletins,
          questionnaireFetched,
          testFetched,
          courseMap
        })
      : { hiddenItems: rawHiddenItems, removedCount: 0, modified: false };
    if (prunedHidden.modified) {
      namespace.utils.debugLog?.("dashboard", "古い非表示項目を自動整理", { removedCount: prunedHidden.removedCount });
    }

    const portalWrites = {};
    if (JSON.stringify(mergedEnrolledCourses) !== JSON.stringify(storedEnrolled)) {
      portalWrites[enrolledCoursesKey] = {
        courses: mergedEnrolledCourses,
        fetchedAt: nowIso()
      };
    }
    const nextBulletins = serializable(mergedBulletins);
    const prevBulletins = serializable(rawBulletins);
    if (JSON.stringify(nextBulletins) !== JSON.stringify(prevBulletins)) {
      portalWrites[lessonBulletinsKey] = {
        entries: nextBulletins,
        fetchedAt: nowIso(),
        source: "portal"
      };
    }
    const nextDeadlines = serializable(persistDeadlines);
    const prevDeadlines = serializable(normalizeStoredList(result[keys.deadlineEntries]));
    if (JSON.stringify(nextDeadlines) !== JSON.stringify(prevDeadlines)) {
      portalWrites[keys.deadlineEntries] = {
        entries: nextDeadlines,
        fetchedAt: result[keys.deadlineEntries]?.fetchedAt || nowIso(),
        source: result[keys.deadlineEntries]?.source || "portal"
      };
    }
    if (cleaned.cacheModified || portalSubmittedDirty || !result[keys.submittedCache]) {
      portalWrites[keys.submittedCache] = cleaned.submittedCache;
    }
    if (cleanedQuestionnaires.length !== rawQuestionnaires.length) {
      portalWrites[keys.questionnaireEntries] = {
        entries: serializable(cleanedQuestionnaires),
        fetchedAt: result[keys.questionnaireEntries]?.fetchedAt || nowIso(),
        source: "portal-deduped"
      };
    }
    if (prunedHidden.modified) {
      portalWrites[keys.hiddenPortalItems] = prunedHidden.hiddenItems;
    }
    if (Object.keys(portalWrites).length) await storageSet(portalWrites);

    const featureAccess = namespace.license?.getFeatureAccess
      ? namespace.license.getFeatureAccess(result[keys.licenseState])
      : { proActive: true, customTheme: true, customBg: true, dashboard: true };
    const dashboardProLocked = !featureAccess.dashboard;
    const dashboardProPreview = dashboardProLocked && Boolean(namespace.proPreview?.getState?.().dashboard);

    const dashboardState = {
      deadlines,
      questionnaires: cleanedQuestionnaires,
      tests: storedTests,
      lessonBulletins: mergedBulletins,
      enrolledCourses: mergedEnrolledCourses,
      courseMap,
      attendance: normalizeStoredList(result[keys.attendanceEntries]),
      submittedCache: cleaned.submittedCache,
      assignmentDetails: result[keys.assignmentDetails] || {},
      hiddenItems: prunedHidden.hiddenItems,
      settings,
      dashboardProLocked,
      dashboardProPreview,
      updatedAt: nowIso(),
      questionnaireFetchedAt: result[keys.questionnaireEntries]?.fetchedAt || "",
      attendanceFetchedAt: result[keys.attendanceEntries]?.fetchedAt || ""
    };
    withPausedObserver(() => {
      namespace.uiRenderer?.renderDashboard?.(dashboardState, target);
      namespace.uiRenderer?.syncPortalVisuals?.(dashboardState, { skipDashboard: true });
    });
  }

  function mergeEnrolledCourses(existingList = [], domCourses = [], extraNames = []) {
    const normalizeMatch = namespace.scanner?.normalizeCourseMatchKey || normalizeKey;
    const cleanName = namespace.scanner?.cleanCourseLabel || ((v) => String(v || "").replace(/[\s\u3000]+/g, " ").trim());
    const byKey = new Map();
    const upsert = (entry) => {
      const rawName = typeof entry === "string" ? entry : entry?.name;
      const name = cleanName(rawName) || String(rawName || "").replace(/[\s\u3000]+/g, " ").trim();
      if (!name || name === namespace.constants.OTHER_LESSON_NAME || namespace.utils?.isGenericCourseLabel?.(name)) return;
      if (/^(?:TOP|ホーム|もどる|戻る|一覧|ヘルプ)$/i.test(name)) return;
      const key = String((typeof entry === "object" && entry?.key) || normalizeMatch(name));
      if (!key || key.length < 2) return;
      const current = byKey.get(key) || { name, key, teachers: [] };
      if (name.length > current.name.length) current.name = name;
      const teacherSet = new Set(current.teachers);
      if (typeof entry === "object" && Array.isArray(entry?.teachers)) {
        entry.teachers.forEach((teacher) => {
          const cleanTeacher = String(teacher || "").replace(/[\s\u3000]+/g, " ").trim();
          if (cleanTeacher) teacherSet.add(cleanTeacher);
        });
      }
      current.teachers = Array.from(teacherSet);
      byKey.set(key, current);
    };
    normalizeStoredList(existingList).forEach(upsert);
    normalizeStoredList(domCourses).forEach(upsert);
    normalizeStoredList(extraNames).forEach(upsert);
    return Array.from(byKey.values());
  }

  async function processEnrolledCoursesSnapshot() {
    const keys = namespace.constants.storageKeys;
    const enrolledCoursesKey = keys.enrolledCourses || "unipa.enrolled.courses";
    const domCourses = namespace.scanner?.scanEnrolledCourses?.(document) || [];
    if (!domCourses.length) return;
    const stored = await storageGet([enrolledCoursesKey]);
    const prev = normalizeStoredList(stored[enrolledCoursesKey]?.courses || stored[enrolledCoursesKey]);
    const merged = mergeEnrolledCourses(prev, domCourses);
    if (JSON.stringify(merged) !== JSON.stringify(prev)) {
      await storageSet({ [enrolledCoursesKey]: { courses: merged, fetchedAt: nowIso() } });
    }
  }

  async function processBulletin() {
    const keys = namespace.constants.storageKeys;
    const lessonBulletinsKey = keys.lessonBulletinEntries || "unipa.lesson.bulletins";
    const enrolledCoursesKey = keys.enrolledCourses || "unipa.enrolled.courses";
    const hasToggle = Boolean(document.querySelector?.(namespace.selectors?.DOM?.bulletinLessonToggle || ".rishuJugyoButton"));
    if (!hasToggle) return;
    const result = await storageGet([lessonBulletinsKey, enrolledCoursesKey, keys.profileCourseState, keys.courseServerCounts]);
    const prevBulletins = normalizeStoredList(result[lessonBulletinsKey]);
    const enrolledCourses = mergeEnrolledCourses(
      normalizeStoredList(result[enrolledCoursesKey]?.courses || result[enrolledCoursesKey]),
      [],
      [
        ...Object.keys(result[keys.profileCourseState]?.courses || {}),
        ...Object.keys(result[keys.courseServerCounts] || {})
      ]
    );
    const scanned = namespace.scanner?.scanBulletinPageLessonBulletins?.(document, enrolledCourses) || [];
    const merged = namespace.dataProcessor?.mergeLessonBulletins
      ? namespace.dataProcessor.mergeLessonBulletins(prevBulletins, scanned, { bulletinPageScanned: false })
      : scanned;
    if (JSON.stringify(serializable(merged)) !== JSON.stringify(serializable(prevBulletins))) {
      await storageSet({
        [lessonBulletinsKey]: { entries: serializable(merged), fetchedAt: nowIso(), source: "bulletin-page" }
      });
    }
    namespace.utils.debugLog?.("dashboard", `授業掲示走査 ${scanned.length}件`, { total: merged.length });
  }

  async function processCurrentPage() {
    if (processing) {
      rerunRequested = true;
      return processPromise;
    }
    processing = true;
    processPromise = (async () => {
    try {
      const route = namespace.pageContext?.markDocument?.().route || namespace.pageContext?.detectPageType?.() || "unknown";
      namespace.utils.debugLog?.("dashboard", `処理開始 route=${route}`);
      if (route === "portal") await processPortal();
      else if (route === "questionnaires") {
        if (!isQuestionnaireAnswerOrEvalPage()) await processQuestionnaires({ fullList: true });
      }
      else if (route === "profile") {
        await processEnrolledCoursesSnapshot();
        await processQuestionnaires();
        await processProfileAssignments();
        await processProfileTests();
      }
      else if (route === "bulletin") await processBulletin();
      else if (route === "timetable") await processEnrolledCoursesSnapshot();
      else if (route === "assignment") await processAssignment();
      else if (route === "attendance") await processAttendance();
      else if (route === "lottery") await processLottery();
      else if (route === "unknown") await processProfileTests();
      await processCourseTopCounts();
      await processQuestionnaireAnswer();
      if (route !== "portal" && namespace.uiRenderer?.enhanceOfficialPortal) {
        const keys = namespace.constants.storageKeys;
        const snap = await storageGet([keys.submittedCache, keys.questionnaireEntries, keys.hiddenPortalItems, keys.questionnaireCourseMap]);
        withPausedObserver(() => {
          namespace.uiRenderer.enhanceOfficialPortal({
            submittedCache: snap[keys.submittedCache] || {},
            questionnaires: normalizeStoredList(snap[keys.questionnaireEntries]),
            hiddenItems: snap[keys.hiddenPortalItems] || {},
            courseMap: snap[keys.questionnaireCourseMap] || {}
          });
        });
      }
    } catch (error) {
      console.error("[k-smappyon] page analysis failed", error);
    } finally {
      processing = false;
      processPromise = null;
      if (rerunRequested) {
        rerunRequested = false;
        scheduleRescan();
      }
    }
    })();
    return processPromise;
  }

  function scheduleRescan(delay = RESCAN_DELAY) {
    clearTimeout(timer);
    timer = setTimeout(processCurrentPage, delay);
  }

  function observeDocument() {
    const watchRoot = namespace.utils?.getObserveBodyRoot?.() || document.documentElement;
    if (!observer || !watchRoot) return;
    observer.observe(watchRoot, { childList: true, subtree: true });
  }

  function withPausedObserver(fn) {
    if (!observer) return fn();
    observer.disconnect();
    try {
      return fn();
    } finally {
      observer.takeRecords?.();
      observeDocument();
    }
  }

  function isExtensionNode(node) {
    if (!node) return false;
    if (namespace.utils?.isExtensionNode) return namespace.utils.isExtensionNode(node);
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element) return false;
    const selector = `#${namespace.constants.PANEL_ID}, #unipa-dashboard-pro-teaser, #unipa-pro-preview-bar, #unipa-update-wizard, #unipa-syllabus-refine, #unipa-syllabus-deep, #unipa-auto-save-banner, #unipa-auto-save-toast, #unipa-character-counter, .unipa-questionnaire-counter, [data-unipa-extension], [data-unipa-cp-part]`;
    return Boolean(element.matches?.(selector) || element.closest?.(selector));
  }

  function mutationIsOnlyExtension(mutations) {
    if (namespace.utils?.isExtensionMutationOnly) return namespace.utils.isExtensionMutationOnly(mutations);
    return mutations.every((mutation) => {
      if (isExtensionNode(mutation.target)) return true;
      const changedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
      return !changedNodes.length || changedNodes.every((node) => node.nodeType !== 1 || isExtensionNode(node));
    });
  }

  function wizardActive() {
    // 更新wizard動作中は巡回が直接rescanするため、observer由来の重複走査を抑止する。
    // 完了バナー表示中は抑止しない。
    const wizardEl = document.getElementById("unipa-update-wizard");
    if (wizardEl && !wizardEl.classList?.contains?.("is-complete")) return true;
    try {
      return sessionStorage.getItem("unipa.update.wizard.active") === "1";
    } catch (_error) {
      return false;
    }
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    const dom = namespace.selectors?.DOM || {};
    const portalMutationSel = [
      dom.portalMain || "#portalSupport",
      dom.portalLessonList || "#portalLessonList",
      "#portalSchedule1",
      dom.portalSchedule2 || "#portalSchedule2"
    ].join(", ");
    const fastRescanSel = [
      portalMutationSel,
      dom.bulletinTabArea || "[id*='tabArea']",
      dom.bulletinLessonToggle || ".rishuJugyoButton",
      dom.bulletinKeijiItem || "dl.keiji, dl#keiji",
      dom.assignmentAccordion || "[id*='kdiTstAccordion']"
    ].join(", ");
    observer = new MutationObserver((mutations) => {
      if (mutationIsOnlyExtension(mutations) || wizardActive()) return;
      const portalListChanged = mutations.some((mutation) => {
        const target = mutation.target?.nodeType === Node.ELEMENT_NODE ? mutation.target : mutation.target?.parentElement;
        return Boolean(target?.closest?.(portalMutationSel));
      });
      const bulletinListChanged = !portalListChanged && mutations.some((mutation) => {
        const target = mutation.target?.nodeType === Node.ELEMENT_NODE ? mutation.target : mutation.target?.parentElement;
        return Boolean(target?.closest?.(fastRescanSel));
      });
      const assignmentAppeared = !portalListChanged && !bulletinListChanged && Boolean(
        document.querySelector(dom.assignmentAccordion || "[id*='kdiTstAccordion']") &&
        !document.getElementById("unipa-copy-assignment-btn")
      );
      if (portalListChanged) {
        const cachedState = namespace.uiRenderer?.getLastState?.();
        if (cachedState && !processing) {
          withPausedObserver(() => namespace.uiRenderer?.syncPortalVisuals?.(cachedState, { skipDashboard: true }));
        }
      }
      scheduleRescan((portalListChanged || bulletinListChanged || assignmentAppeared) ? PORTAL_RESCAN_DELAY : RESCAN_DELAY);
    });
    observeDocument();
  }

  function bindPortalTabRescan() {
    const navSel = namespace.selectors?.DOM?.portalContTabLink || "#portalCont > .ui-tabs > .ui-tabs-nav a, #portalCont .ui-tabs-nav a";
    const contRoot = document.querySelector?.(namespace.selectors?.DOM?.portalContTabs || "#portalCont > .ui-tabs, #portalCont");
    if (!contRoot || contRoot.dataset?.unipaTabRescanBound === "1") return;
    if (contRoot.dataset) contRoot.dataset.unipaTabRescanBound = "1";
    contRoot.addEventListener("click", (event) => {
      if (!started) return;
      const anchor = event.target?.closest?.(navSel);
      if (!anchor || anchor.closest?.("[data-unipa-extension]")) return;
      scheduleRescan(300);
    });
  }

  function start() {
    if (window.top !== window) return Promise.resolve();
    if (!started) {
      started = true;
      startObserver();
    }
    bindPortalTabRescan();
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "unknown";
    if (wizardActive() && route !== "portal") {
      return processPromise || Promise.resolve();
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
    document.getElementById("unipa-dashboard-pro-teaser")?.remove();
    namespace.uiRenderer?.cleanupOfficialPortal?.();
    namespace.submissionHandler?.removeAssignmentUi?.();
  }

  function rescan() {
    return processCurrentPage();
  }

  function exportDeadlinesToIcs(items) {
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//k-smappyon//JA", "CALSCALE:GREGORIAN"];
    const dtStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    (items || []).forEach((item) => {
      const due = namespace.dateUtils.extractDueDate(item.date);
      if (!due) return;
      const stamp = due.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
      const uid = `${item.id || namespace.storage.stableHash(item.title)}@k-smappyon`;
      const escape = (value) => String(value || "").replace(/\r\n?/g, "\n").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
      lines.push("BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${dtStamp}`, `DTSTART:${stamp}`, `DTEND:${stamp}`, `SUMMARY:${escape(item.title)}`, `DESCRIPTION:${escape(`${item.type || "課題"} / ${item.lessonName || ""} / ${item.date || ""}`)}`, "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.join("\r\n");
  }

  namespace.deadlineDashboard = { start, stop, rescan, exportDeadlinesToIcs };
  globalThis.UnipaExt = namespace;
})();
