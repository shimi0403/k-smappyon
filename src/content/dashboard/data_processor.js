(function () {
  const namespace = globalThis.UnipaExt || {};

  const SUBMITTED_STATUS_RE = /提出済|提出終了|提出完了|確認済|採点済/;
  const COMPLETED_STATUS_RE = /提出済|提出終了|提出完了|確認済|採点済|回答済/;

  function isSubmittedAssignmentStatus(statusText, node = null) {
    if (node?.classList?.contains?.("signEndSubmit") || node?.querySelector?.(".signEndSubmit")) {
      return true;
    }
    return SUBMITTED_STATUS_RE.test(String(statusText || ""));
  }

  // 一覧行と課題詳細ページは取得元が違い、タイトル・科目名・提出期限の文字列が微妙にずれる。
  // 【…】等の装飾と空白を除いた中身で比較し、科目名は NFKC 正規化のうえ含まれ合い (部分一致) で救済する。
  function normalizeTitleText(value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/【[^】]*】/g, "")
      .replace(/\([^)]*\)|（[^）]*）/g, "")
      .replace(/[\s\u3000]+/g, "")
      .toLowerCase();
  }

  function courseSharesWithin(parent, child) {
    const a = normalizeRawText(parent);
    const b = normalizeRawText(child);
    if (!a || !b) return true;
    if (a === b) return true;
    const short = a.length <= b.length ? a : b;
    const long = a.length <= b.length ? b : a;
    return long.length >= 4 ? long.includes(short) : a === b;
  }

  // 空白と大小だけを無視した素の題名。装飾を削ると別タスクが同一化する場合の同一判定に使う。
  function normalizeRawText(value) {
    return namespace.utils?.normalizeKey
      ? namespace.utils.normalizeKey(value)
      : String(value || "").normalize("NFKC").replace(/[\s\u3000]+/g, "").toLowerCase();
  }

  // 日付・時刻表記を除いた回次/番号列を抽出する。
  // 【第1回】リアクションペーパー vs 【第2回】リアクションペーパー のような長題名の別回タスク誤統合を防ぐ。
  function extractSequenceNumbers(value) {
    const cleaned = String(value || "")
      .normalize("NFKC")
      .replace(/\d{4}[\/-年]\d{1,2}[\/-月]\d{1,2}日?/g, " ")
      .replace(/\d{1,2}[\/月]\d{1,2}日?/g, " ")
      .replace(/\d{1,2}:\d{2}/g, " ");
    const tokens = [];
    const re = /\d+|[①-⑳]/g;
    let m;
    while ((m = re.exec(cleaned))) {
      const code = m[0].charCodeAt(0);
      tokens.push(code >= 0x2460 && code <= 0x2473 ? String(code - 0x245f) : String(Number(m[0])));
    }
    return tokens;
  }

  function hasConflictingSequence(leftTitle, rightTitle) {
    const left = extractSequenceNumbers(leftTitle);
    const right = extractSequenceNumbers(rightTitle);
    if (!left.length || !right.length) return false;
    return left.join(",") !== right.join(",");
  }

  function isTitlePayloadMatch(itemTitle, cacheTitle) {
    const item = normalizeTitleText(itemTitle);
    const cache = normalizeTitleText(cacheTitle);
    if (!item || !cache) return false;
    if (hasConflictingSequence(itemTitle, cacheTitle)) return false;
    if (item === cache) {
      // 装飾除去後が6文字未満の短題名 (「【第1回】レポート」→「レポート」) は、
      // 素の題名も同じときだけ同一とみなす。番号・回が違う別タスクを飲み込まない。
      if (item.length >= 6) return true;
      return normalizeRawText(itemTitle) === normalizeRawText(cacheTitle);
    }
    // 部分一致は6文字未満にしない。短い題名(「課題3」等)は別課題のcacheに飲み込まれる。
    if (item.length < 6 || cache.length < 6) return false;
    return item.includes(cache) || cache.includes(item);
  }

  function datesCompatibleForMatch(leftDate, rightDate, toleranceMs = 12 * 3600000) {
    const a = String(leftDate || "").trim();
    const b = String(rightDate || "").trim();
    if (!a || !b) return true;
    const norm = namespace.utils?.normalizeTestDate
      || ((s) => s.replace(/（[^）]*）|\([^)]*\)|あと\d+[日時間分秒]+/g, "").replace(/[\s\u3000]+/g, ""));
    if (norm(a) === norm(b)) return true;
    const da = namespace.dateUtils?.extractDueDate?.(a);
    const db = namespace.dateUtils?.extractDueDate?.(b);
    if (da && db) {
      if (da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate()) return true;
      return Math.abs(da.getTime() - db.getTime()) <= toleranceMs;
    }
    const ymdA = a.match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
    const ymdB = b.match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
    if (ymdA && ymdB) {
      return Number(ymdA[1]) === Number(ymdB[1]) && Number(ymdA[2]) === Number(ymdB[2]) && Number(ymdA[3]) === Number(ymdB[3]);
    }
    return true;
  }

  function cacheMatches(item, cacheItem) {
    if (!item || !cacheItem) return false;
    if (item.id && cacheItem.id && item.id === cacheItem.id) return true;
    if (!datesCompatibleForMatch(item.date, cacheItem.date)) return false;
    return isTitlePayloadMatch(item.title, cacheItem.title)
      && courseSharesWithin(item.lessonName, cacheItem.lessonName);
  }

  function isExpired(item, now = Date.now()) {
    const due = namespace.dateUtils.extractDueDate(item?.date || item?.dueAt || "");
    return Boolean(due && due.getTime() < now);
  }

  function isPreOpenTask(item, now = Date.now()) {
    if (!item) return false;
    if (item.status === "upcoming") return true;
    const statusText = String(item.statusText || "");
    const textPreOpen = /受付開始前|受付前|提出開始前|提出期間前|公開前|開始前/.test(statusText);
    const startAt = item.startDate ? namespace.dateUtils?.extractDueDate?.(item.startDate) : null;
    if (startAt) {
      return now < startAt.getTime();
    }
    return textPreOpen;
  }

  function isSubmitted(item, submittedCache, cacheValues = null) {
    if (!item || !submittedCache) return false;
    if (item.id && submittedCache[item.id]) return true;
    const list = cacheValues || Object.values(submittedCache);
    return list.some((cacheItem) => cacheMatches(item, cacheItem));
  }

  function isIncomplete(item, submittedCache, now = Date.now(), cacheValues = null) {
    return Boolean(item?.title) && !isSubmitted(item, submittedCache, cacheValues) && !isExpired(item, now);
  }

  function deduplicateAndSort(rawItems, submittedCache) {
    const byId = new Map();
    const now = Date.now();
    const cacheValues = Object.values(submittedCache || {});
    (rawItems || []).forEach((item) => {
      if (!isIncomplete(item, submittedCache, now, cacheValues)) return;
      const key = item.id || namespace.scanner.makeId(item.type, item.title, item.lessonName, item.date);
      byId.set(key, { ...item, id: key, status: item.status || "unsubmitted" });
    });
    return namespace.dateUtils.sortDeadlinesByDate(Array.from(byId.values()));
  }

  function cleanExpiredCache(submittedCache, cleanupDays = 7) {
    const next = { ...(submittedCache || {}) };
    const days = Math.max(0, Number(cleanupDays) || 0);
    if (days === 0) return { submittedCache: next, cacheModified: false };
    const now = Date.now();
    let cacheModified = false;

    Object.keys(next).forEach((key) => {
      const due = namespace.dateUtils.extractDueDate(next[key]?.date || "");
      if (due && now > due.getTime() + days * 86400000) {
        delete next[key];
        cacheModified = true;
      }
    });
    return { submittedCache: next, cacheModified };
  }

  function normalizeHiddenScope(value) {
    return String(value || "")
      .normalize("NFKC")
      .replace(/【[^】]*】/g, " ")
      .replace(/\(\d+\)/g, " ")
      .replace(/^[×✕✖○●〇◎□◇☆★0-9\s．・:：\-–ー]+/, "")
      .replace(/[（）()[\]［］「」『』・:：\s\u3000]/g, "")
      .toLowerCase();
  }

  function hiddenGroupOf(item) {
    const rawType = String(item?.type || "");
    return /アンケ/.test(rawType) ? "enq" : /課題|テスト/.test(rawType) ? "task" : "notice";
  }

  function hiddenScopesOf(item) {
    const scopes = new Set();
    [item?.lessonName, item?.from, item?.rawLessonName].forEach((val) => {
      const raw = normalizeRawText(val);
      if (raw) scopes.add(raw);
      const cleaned = normalizeHiddenScope(val);
      if (cleaned) scopes.add(cleaned);
    });
    return Array.from(scopes);
  }

  function makeHiddenKey(item) {
    if (!item?.title) return "";
    const group = hiddenGroupOf(item);
    const title = normalizeRawText(item.title);
    const scope = normalizeRawText(item.lessonName || item.from || "");
    return `hid:${group}:${title}|${scope}`;
  }

  function hiddenKeyCandidates(item) {
    if (!item) return [];
    const keys = new Set();
    if (item.id) keys.add(String(item.id));
    if (item.key) keys.add(String(item.key));
    if (!item.title) return Array.from(keys);
    const group = hiddenGroupOf(item);
    const title = normalizeRawText(item.title);
    if (!title) return Array.from(keys);
    const primary = makeHiddenKey(item);
    if (primary) keys.add(primary);
    const scopes = hiddenScopesOf(item);
    if (!scopes.length) {
      keys.add(`hid:${group}:${title}|`);
    } else {
      scopes.forEach((scope) => {
        keys.add(`hid:${group}:${title}|${scope}`);
      });
    }
    return Array.from(keys);
  }

  function isHiddenItem(item, hiddenItems) {
    if (!item || !hiddenItems || typeof hiddenItems !== "object") return false;
    const candidates = hiddenKeyCandidates(item);
    if (candidates.some((k) => Boolean(hiddenItems[k]))) return true;
    if (!item.title) return false;
    const itemGroup = hiddenGroupOf(item);
    const itemTitle = normalizeRawText(item.title);
    if (!itemTitle) return false;
    const itemScopes = hiddenScopesOf(item);
    return Object.values(hiddenItems).some((entry) => {
      if (!entry || !entry.title) return false;
      if (hiddenGroupOf(entry) !== itemGroup) return false;
      if (normalizeRawText(entry.title) !== itemTitle) return false;
      const entryScopes = hiddenScopesOf(entry);
      if (!entryScopes.length && !itemScopes.length) return true;
      if (!entryScopes.length || !itemScopes.length) return false;
      return itemScopes.some((s) => entryScopes.includes(s));
    });
  }

  // 公式一覧・巡回結果のどれにも存在しなくなった古い非表示項目を自動整理する。
  // 未取得/未巡回の種別 (portalScanned=false, questionnaireFetched=false 等) や
  // 非表示直後 (15分以内)・省略表示中 (もっと見る有り)・日表示のみの授業掲示は誤消去防止のため保護する。
  const HIDDEN_PRUNE_GRACE_MS = 15 * 60 * 1000;

  function pruneStaleHiddenItems(hiddenItems, context = {}) {
    if (!hiddenItems || typeof hiddenItems !== "object") {
      return { hiddenItems: {}, removedCount: 0, modified: false };
    }
    const entries = Object.entries(hiddenItems);
    if (!entries.length) return { hiddenItems: {}, removedCount: 0, modified: false };

    const now = Number.isFinite(Number(context.now)) ? Number(context.now) : Date.now();
    const portalScanned = Boolean(context.portalScanned);
    const portalHasMore = Boolean(context.portalHasMore);
    const deadlinesScanned = context.deadlinesScanned !== undefined ? Boolean(context.deadlinesScanned) : portalScanned;
    const portalRows = Array.isArray(context.portalRows) ? context.portalRows : [];
    const lessonKeijiRows = Array.isArray(context.lessonKeijiRows) ? context.lessonKeijiRows : [];
    const lessonKeijiScanned = Boolean(context.lessonKeijiScanned);
    const allDayRows = Array.isArray(context.allDayRows) ? context.allDayRows : [];
    const allDayDate = String(context.allDayDate || "").trim();
    const allDayScanned = Boolean(context.allDayScanned);
    const deadlines = Array.isArray(context.deadlines) ? context.deadlines : [];
    const questionnaires = Array.isArray(context.questionnaires) ? context.questionnaires : [];
    const tests = Array.isArray(context.tests) ? context.tests : [];
    const lessonBulletins = Array.isArray(context.lessonBulletins) ? context.lessonBulletins : [];
    const questionnaireFetched = Boolean(context.questionnaireFetched);
    const testFetched = Boolean(context.testFetched);
    const courseMap = context.courseMap && typeof context.courseMap === "object" ? context.courseMap : {};

    const resolveScoped = (item) => {
      if (!item || item.lessonName) return item;
      const mapped = courseMap[item.id] || (!item.studentTargeted && item.category ? item.category : "");
      return mapped ? { ...item, lessonName: mapped } : item;
    };

    const matchesAny = (list, key, entry) => {
      const normalizedKey = makeHiddenKey(entry);
      const single = normalizedKey && normalizedKey !== key ? { [key]: entry, [normalizedKey]: entry } : { [key]: entry };
      return list.some((item) => {
        if (!item) return false;
        if (isHiddenItem(item, single)) return true;
        const scoped = resolveScoped(item);
        return scoped !== item && isHiddenItem(scoped, single);
      });
    };

    const next = {};
    let removedCount = 0;
    entries.forEach(([key, entry]) => {
      if (!entry || !entry.title) {
        removedCount += 1;
        return;
      }
      const hiddenAtMs = entry.hiddenAt ? Date.parse(entry.hiddenAt) : NaN;
      if (Number.isFinite(hiddenAtMs) && now - hiddenAtMs >= 0 && now - hiddenAtMs < HIDDEN_PRUNE_GRACE_MS) {
        next[key] = entry;
        return;
      }
      const rawType = String(entry.type || "");
      const source = String(entry.source || "");
      let keep = true;
      if (/アンケ/.test(rawType)) {
        if (questionnaireFetched) {
          keep = matchesAny(questionnaires, key, entry) || matchesAny(portalRows, key, entry) || matchesAny(lessonKeijiRows, key, entry);
        }
      } else if (/テスト/.test(rawType)) {
        if (testFetched) {
          keep = matchesAny(tests, key, entry) || matchesAny(portalRows, key, entry) || matchesAny(lessonKeijiRows, key, entry);
        }
      } else if (/課題/.test(rawType)) {
        if (deadlinesScanned) {
          keep = matchesAny(deadlines, key, entry) || matchesAny(portalRows, key, entry) || matchesAny(lessonKeijiRows, key, entry);
        }
      } else if (/終日/.test(rawType) || source === "allday") {
        const entryDate = String(entry.date || "").trim();
        if (allDayScanned && allDayRows.length > 0 && allDayDate && (!entryDate || entryDate === allDayDate)) {
          keep = matchesAny(allDayRows, key, entry);
        } else if (entryDate) {
          const parsed = namespace.dateUtils?.extractDueDate?.(entryDate);
          if (parsed && parsed.getTime() < now - 2 * 24 * 60 * 60 * 1000) keep = false;
        }
      } else if (source === "lesson-keiji" || source === "portal-lesson" || source === "bulletin-page") {
        if (lessonKeijiScanned) {
          keep = matchesAny(lessonKeijiRows, key, entry) || matchesAny(portalRows, key, entry) || matchesAny(lessonBulletins, key, entry);
        }
      } else if (portalScanned && !portalHasMore) {
        keep = matchesAny(portalRows, key, entry) || matchesAny(lessonKeijiRows, key, entry) || matchesAny(lessonBulletins, key, entry);
      }

      if (keep) next[key] = entry;
      else removedCount += 1;
    });

    return { hiddenItems: next, removedCount, modified: removedCount > 0 };
  }

  function isCompletedItem(item, submittedCache, questionnaires) {
    if (!item?.title) return false;
    const statusLabel = String(item.statusText || item.status || "");
    if (/^(?:submitted|answered)$/.test(statusLabel) || COMPLETED_STATUS_RE.test(statusLabel)) {
      return true;
    }
    if (isSubmitted(item, submittedCache)) return true;
    if (Array.isArray(questionnaires) && questionnaires.length) {
      return questionnaires.some(
        (entry) =>
          entry?.status === "answered" &&
          !(item.id && entry.id && item.id === entry.id) &&
          datesCompatibleForMatch(item.date, entry.date) &&
          isTitlePayloadMatch(item.title, entry.title) &&
          courseSharesWithin(item.lessonName || item.from, entry.lessonName || "")
      );
    }
    return false;
  }

  const GENERIC_ENQ_LABELS = /^(?:授業利用アンケート|学生向けアンケート|アンケート|授業評価)$/;

  function isGenericEnqLabel(value) {
    if (namespace.utils?.isGenericCourseLabel) return namespace.utils.isGenericCourseLabel(value);
    const norm = normalizeRawText(value);
    return !norm || GENERIC_ENQ_LABELS.test(norm);
  }

  function resolveEnqCourse(entry, courseMap) {
    if (namespace.utils?.resolveCourseLabel) {
      return namespace.utils.resolveCourseLabel(
        entry?.studentTargeted ? "" : entry?.lessonName,
        courseMap?.[entry?.id]
      );
    }
    const direct = String(entry?.lessonName || "").trim();
    if (direct && !isGenericEnqLabel(direct)) return direct;
    const mapped = String(courseMap?.[entry?.id] || "").trim();
    if (mapped && !isGenericEnqLabel(mapped)) return mapped;
    return "";
  }

  function enqDatesCompatible(leftDate, rightDate) {
    const a = String(leftDate || "").trim();
    const b = String(rightDate || "").trim();
    if (!a || !b) return true;
    const norm = namespace.utils?.normalizeTestDate
      || ((s) => s.replace(/（[^）]*）|\([^)]*\)|あと\d+[日時間分秒]+/g, "").replace(/[\s\u3000]+/g, ""));
    if (norm(a) === norm(b)) return true;
    const da = namespace.dateUtils?.extractDueDate?.(a)?.getTime?.();
    const db = namespace.dateUtils?.extractDueDate?.(b)?.getTime?.();
    if (Number.isFinite(da) && Number.isFinite(db)) return Math.abs(da - db) <= 60000;
    return false;
  }

  function isProfileSource(entry) {
    return entry?.sourceRoute === "profile" || entry?.source === "profile";
  }

  function hasValidEnqCourse(value) {
    return Boolean(String(value || "").trim() && !isGenericEnqLabel(value));
  }

  function mergeEnqPair(primary, secondary) {
    if (!secondary) return primary;
    const next = { ...primary };
    if (secondary.status === "answered" && primary.status !== "answered") {
      next.status = "answered";
      next.statusText = secondary.statusText || "回答済";
    } else if ((!next.status || next.status === "unknown") && secondary.status && secondary.status !== "unknown") {
      next.status = secondary.status;
      if (secondary.statusText) next.statusText = secondary.statusText;
    }
    if ((!Array.isArray(next.questions) || !next.questions.length) && Array.isArray(secondary.questions) && secondary.questions.length) {
      next.questions = secondary.questions;
      next.questionsScannedAt = secondary.questionsScannedAt;
    }
    if (!hasValidEnqCourse(next.lessonName) && hasValidEnqCourse(secondary.lessonName)) {
      next.lessonName = secondary.lessonName;
    }
    if (isProfileSource(secondary) && !isProfileSource(primary)) {
      next.sourceRoute = "profile";
      next.source = "profile";
      if (hasValidEnqCourse(secondary.lessonName)) next.lessonName = secondary.lessonName;
    }
    if (!next.date && secondary.date) next.date = secondary.date;
    if (!next.category && secondary.category) next.category = secondary.category;
    return next;
  }

  // 科目特定前のアンケートキャッシュが特定後のものと共存・重複している場合、必ず特定前を削除する。
  function deduplicateQuestionnaires(rawEntries, courseMap = {}) {
    const list = Array.isArray(rawEntries) ? rawEntries.filter((e) => e && e.title) : [];
    if (list.length <= 1) return list.slice();

    const metaList = list.map((item, idx) => {
      const course = resolveEnqCourse(item, courseMap);
      return {
        item,
        idx,
        normTitle: normalizeRawText(item.title),
        course,
        normCourse: normalizeRawText(course),
        hasCourse: Boolean(course),
        student: Boolean(item.studentTargeted)
      };
    });

    const scopedByTitle = new Map();
    metaList.forEach((m) => {
      if (!m.hasCourse) return;
      const arr = scopedByTitle.get(m.normTitle) || [];
      arr.push(m);
      scopedByTitle.set(m.normTitle, arr);
    });

    const mergedTargets = new Map();
    const filtered = [];
    metaList.forEach((m) => {
      if (!m.hasCourse && !m.student) {
        const scopedList = scopedByTitle.get(m.normTitle) || [];
        const compat = scopedList.find((s) => isProfileSource(s.item) && enqDatesCompatible(m.item.date, s.item.date))
          || scopedList.find((s) => enqDatesCompatible(m.item.date, s.item.date));
        if (compat) {
          // 特定前の状態を特定後へ引き継ぎ、特定前自体は削除する。
          mergedTargets.set(compat.idx, mergeEnqPair(mergedTargets.get(compat.idx) || compat.item, m.item));
          return;
        }
      }
      filtered.push(m);
    });

    // 同一 (題名 + 特定後科目名 + 日時) の二重IDも1本化する。クラスプロファイル収集を優先表示する。
    const scoreOf = (m) => (m.item.status === "answered" ? 1000 : m.item.status === "in_progress" ? 500 : 0)
      + (isProfileSource(m.item) ? 200 : 0)
      + (hasValidEnqCourse(m.item.lessonName) ? 20 : 0)
      + (m.hasCourse ? 10 : 0)
      + (Array.isArray(m.item.questions) && m.item.questions.length ? 5 : 0);

    const byGroup = new Map();
    filtered.forEach((m) => {
      const currentItem = mergedTargets.get(m.idx) || m.item;
      const key = `${m.normTitle}\u0000${m.student ? "1" : "0"}`;
      const bucket = byGroup.get(key) || [];
      const existing = bucket.find((b) => {
        if (!enqDatesCompatible(b.item.date, currentItem.date)) return false;
        if (m.student || b.student) return true;
        if (!b.hasCourse && !m.hasCourse) return true;
        if (b.hasCourse && m.hasCourse) return courseSharesWithin(b.course, m.course);
        return false;
      });
      if (!existing) {
        bucket.push({ ...m, item: currentItem });
        byGroup.set(key, bucket);
      } else {
        const candidate = { ...m, item: currentItem };
        const keepNew = scoreOf(candidate) > scoreOf(existing);
        existing.item = keepNew ? mergeEnqPair(currentItem, existing.item) : mergeEnqPair(existing.item, currentItem);
        if (keepNew) {
          existing.course = candidate.course;
          existing.normCourse = candidate.normCourse;
          existing.hasCourse = candidate.hasCourse;
        }
      }
    });

    const out = [];
    byGroup.forEach((bucket) => bucket.forEach((b) => out.push(b.item)));
    return out;
  }

  // ポータル行・一覧行からタイトル・宛先を除いたステータス周辺のテキストのみを取り出す。
  // タイトルに「提出済み」「回答済み」等の語が含まれても完了誤判定しないための共通抽出。
  function extractStatusText(row) {
    if (!row) return "";
    const explicit = Array.from(row.querySelectorAll?.(".sign, .ans, dd.stateIcon, .status") || [])
      .map((node) => node.textContent || "")
      .join(" ")
      .replace(/[\s\u3000]+/g, " ")
      .trim();
    if (explicit) return explicit;
    const collect = (node) => {
      if (!node) return [];
      if (node.nodeType === 3) return [String(node.textContent || "")];
      if (node.matches?.(".textTitle, .textFrom, .unipa-trash-btn, [data-unipa-extension='trash-btn']")) return [];
      const list = node.childNodes?.length ? Array.from(node.childNodes) : Array.from(node.children || []);
      if (!list.length) return [String(node.textContent || "")];
      return list.flatMap(collect);
    };
    return collect(row).join(" ").replace(/[\s\u3000]+/g, " ").trim();
  }

  const LESSON_BULLETIN_MAX_AGE_MS = 30 * 86400000;
  const LESSON_BULLETIN_LIMIT = 200;
  const LESSON_BULLETIN_PRIORITY = {
    "portal-lesson": 3,
    "portal-support": 2,
    "bulletin-page": 1
  };

  function bulletinDateSortValue(entry) {
    const raw = String(entry?.date || "").trim();
    const m = raw.match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (!m) return 0;
    const yyyy = Number(m[1]);
    const mm = Number(m[2]) - 1;
    const dd = Number(m[3]);
    const hh = m[4] ? Number(m[4]) : 0;
    const mi = m[5] ? Number(m[5]) : 0;
    return Date.UTC(yyyy, mm, dd, hh, mi);
  }

  const NON_BULLETIN_SIGN_RE = /課題|アンケ|テスト|コース|授業評価|シラバス|成績|就活|終日/;
  const NON_BULLETIN_CLASS_RE = /\b(?:signPortalKadai|signPortalPjKadai|signPortalCoursekadai|signPortalEnquete|signPortalTest|signPortalCourseTest|signPortalCourse|signPortalJugyohyoka)\b/;

  // 授業掲示ではない種別 (課題・アンケ・コース教材など) を判定する。
  // scanner と保存済みレコードの両方で同じ規則を使うため、ここに一本化する。
  function isNonLessonBulletinSign(rawSignText = "", rawSignClass = "") {
    const sign = String(rawSignText || "").replace(/[\s\u3000]+/g, "");
    if (NON_BULLETIN_SIGN_RE.test(sign)) return true;
    return NON_BULLETIN_CLASS_RE.test(String(rawSignClass || ""));
  }

  function isLessonBulletinEntry(entry) {
    if (!entry || !entry.title) return false;
    return !isNonLessonBulletinSign(entry.signText || entry.type, entry.signClass);
  }

  function mergeLessonBulletins(existingEntries = [], incomingEntries = [], options = {}) {
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const fullLessonListScanned = Boolean(options.fullLessonListScanned);
    const portalSupportScanned = Boolean(options.portalSupportScanned);
    const bulletinPageScanned = Boolean(options.bulletinPageScanned);
    const activeDayKeys = new Set(Array.from(options.activeDayCourseKeys || []).filter(Boolean));
    const normTitleKey = (v) => String(v || "")
      .normalize("NFKC")
      .replace(/[\s\u3000]+/g, "")
      .toLowerCase();
    const normCourseKey = (v) => String(v || "")
      .normalize("NFKC")
      .replace(/【[^】]*】/g, "")
      .replace(/[（(]\d{2,}[)）]/g, "")
      .replace(/[（）()[\]［］「」『』・:：\s\u3000]/g, "")
      .toLowerCase();
    const extractYmdKey = (raw) => {
      const m = String(raw || "").trim().match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
      if (!m) return "";
      return `${m[1]}-${String(Number(m[2])).padStart(2, "0")}-${String(Number(m[3])).padStart(2, "0")}`;
    };

    const keptExisting = (Array.isArray(existingEntries) ? existingEntries : []).filter((entry) => {
      if (!isLessonBulletinEntry(entry)) return false;
      const seenMs = Date.parse(entry.lastSeenAt || "");
      if (Number.isFinite(seenMs) && now - seenMs > LESSON_BULLETIN_MAX_AGE_MS) return false;
      const src = String(entry.source || "");
      if (src === "portal-lesson") {
        if (fullLessonListScanned) return false;
        if (activeDayKeys.size) {
          const courseKey = normCourseKey(entry.lessonName || entry.from);
          if (courseKey && activeDayKeys.has(courseKey)) return false;
        }
      } else if (src === "portal-support" && portalSupportScanned) {
        return false;
      } else if (src === "bulletin-page" && bulletinPageScanned) {
        return false;
      }
      return true;
    });

    const combined = keptExisting.concat((Array.isArray(incomingEntries) ? incomingEntries : []).filter(isLessonBulletinEntry));
    const bucketsByKey = new Map();
    combined.forEach((entry) => {
      const baseKey = `${normTitleKey(entry.title)}|${normCourseKey(entry.lessonName || entry.from)}`;
      const entryYmd = extractYmdKey(entry.date);
      const bucket = bucketsByKey.get(baseKey) || [];
      const existingIdx = bucket.findIndex((existing) => {
        const existingYmd = extractYmdKey(existing.date);
        return !entryYmd || !existingYmd || entryYmd === existingYmd;
      });
      if (existingIdx < 0) {
        bucket.push({ ...entry });
        bucketsByKey.set(baseKey, bucket);
        return;
      }
      const existing = bucket[existingIdx];
      const nextPri = LESSON_BULLETIN_PRIORITY[entry.source] || 0;
      const prevPri = LESSON_BULLETIN_PRIORITY[existing.source] || 0;
      const primary = nextPri >= prevPri ? entry : existing;
      const secondary = nextPri >= prevPri ? existing : entry;
      bucket[existingIdx] = {
        ...secondary,
        ...primary,
        date: primary.date || secondary.date || "",
        lessonName: primary.lessonName || secondary.lessonName || "",
        from: primary.from || secondary.from || "",
        signText: primary.signText || secondary.signText || "掲示",
        signClass: primary.signClass || secondary.signClass || "signPortal signPortalKeiji signPortalLetterSpace",
        category: primary.category || secondary.category || "",
        isNew: Boolean(primary.isNew || secondary.isNew),
        isImportant: Boolean(primary.isImportant || secondary.isImportant),
        lastSeenAt: String(primary.lastSeenAt || "") >= String(secondary.lastSeenAt || "")
          ? (primary.lastSeenAt || secondary.lastSeenAt || "")
          : (secondary.lastSeenAt || primary.lastSeenAt || "")
      };
    });

    const merged = [];
    bucketsByKey.forEach((bucket) => {
      bucket.forEach((entry) => merged.push(entry));
    });
    return merged
      .sort((a, b) => (
        (bulletinDateSortValue(b) - bulletinDateSortValue(a))
        || String(b.lastSeenAt || "").localeCompare(String(a.lastSeenAt || ""))
      ))
      .slice(0, LESSON_BULLETIN_LIMIT);
  }

  namespace.dataProcessor = {
    deduplicateAndSort,
    cleanExpiredCache,
    isExpired,
    isPreOpenTask,
    isSubmitted,
    isSubmittedAssignmentStatus,
    cacheMatches,
    makeHiddenKey,
    hiddenKeyCandidates,
    isHiddenItem,
    pruneStaleHiddenItems,
    isCompletedItem,
    deduplicateQuestionnaires,
    extractStatusText,
    isNonLessonBulletinSign,
    isLessonBulletinEntry,
    mergeLessonBulletins
  };
  globalThis.UnipaExt = namespace;
})();
