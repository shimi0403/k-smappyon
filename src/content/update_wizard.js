(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { el, button, sleep } = namespace.utils;
  const WIZARD_ID = "unipa-update-wizard";
  const TOKEN_KEY = "unipa.update.wizard.tab-token";
  const STEPS = [
    { route: "questionnaires", label: "アンケート" },
    { route: "profile", label: "クラスプロファイル" },
    { route: "portal", label: "ホーム" }
  ];
  let scanTimer = null;
  let autoAdvanceTimer = null;
  let enqFallbackTimer = null;
  const pendingRetryTimers = new Set();
  let transitionPending = false;

  function scheduleRetryTimer(fn, delay) {
    const id = setTimeout(() => {
      pendingRetryTimers.delete(id);
      fn();
    }, delay);
    pendingRetryTimers.add(id);
    return id;
  }

  function clearRetryTimers() {
    pendingRetryTimers.forEach((id) => clearTimeout(id));
    pendingRetryTimers.clear();
  }
  const AUTO_ADVANCE_DELAY_MS = 20;
  // セッション切れで自動確認をやり直す上限
  const SESSION_RETRY_LIMIT = 2;
  const TRANSITION_UNLOCK_MS = 300;
  const NAVIGATE_TIMEOUT_MS = 2000;
  const FRESH_CACHE_MS = 10 * 60 * 1000;
  const DL_STATE_TTL_MS = 10 * 60 * 1000;
  let fallbackTabToken = "";

  function tabToken() {
    try {
      let token = sessionStorage.getItem(TOKEN_KEY);
      if (!token) {
        token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        sessionStorage.setItem(TOKEN_KEY, token);
      }
      return token;
    } catch (_error) {
      if (!fallbackTabToken) fallbackTabToken = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      return fallbackTabToken;
    }
  }

  // 保存済みstepsから出欠 (廃止手順) を除く。stepIndexが旧配列の位置のまま残っている
  // ため、route照合で是正する (attendance位置の残留stateでportalを飛び越えない)。
  function normalizeStateSteps(state) {
    if (!state || !Array.isArray(state.steps) || !state.steps.some((step) => step?.route === "attendance")) return state;
    const original = state.steps;
    const index = Math.min(original.length - 1, Math.max(0, Number(state.stepIndex) || 0));
    const route = original[index]?.route;
    const filtered = state.steps = original.filter((step) => step?.route !== "attendance");
    if (route && route !== "attendance") {
      const nextIndex = filtered.findIndex((step) => step?.route === route);
      state.stepIndex = nextIndex >= 0 ? nextIndex : 0;
    } else {
      state.stepIndex = Math.min(filtered.length - 1, index);
    }
    return state;
  }

  async function readState() {
    const key = namespace.constants.storageKeys.updateWizard;
    const result = await namespace.storage.read(key);
    return normalizeStateSteps(result[key] || null);
  }

  // ログイン画面 (セッション切れ) にいる間は自動ログインの完了を待つ。
  // セッションが死んだまま巡回を始めると POST が失効してエラー画面になり、
  // そのまま自動確認が中止されるため、開始前に落ち着かせる。
  // ログイン画面の完了を待つ (自動ログインが戻るのを待つ)。
  async function waitForLoginSettled(timeoutMs = 30000) {
    const started = Date.now();
    let sawLogin = false;
    while (Date.now() - started < timeoutMs) {
      const latest = await readState().catch(() => null);
      if (latest && latest.tabToken === tabToken() && latest.active === false) return "stopped";
      const route = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
      if (route === "login") sawLogin = true;
      else if (sawLogin) return true;
      else if (route) return true;
      await sleep(500);
    }
    const after = await readState().catch(() => null);
    if (after && after.tabToken === tabToken() && after.active === false) return "stopped";
    return false;
  }

  // 遷移ロックは取得した側だけが解放する。複数回の解放で二重遷移を防ぐ。
  function lockTransition() {
    if (transitionPending) return false;
    transitionPending = true;
    return true;
  }

  function unlockTransitionLater() {
    setTimeout(() => { transitionPending = false; }, TRANSITION_UNLOCK_MS);
  }

  function unlockTransition() {
    transitionPending = false;
  }

  async function writeState(state) {
    const key = namespace.constants.storageKeys.updateWizard;
    await namespace.storage.write({ [key]: state });
    return state;
  }

  function stepsOf(state) {
    if (Array.isArray(state?.steps) && state.steps.length) return state.steps.filter((step) => step?.route !== "attendance");
    return STEPS;
  }

  function currentStep(state) {
    const steps = stepsOf(state);
    return steps[Math.min(steps.length - 1, Math.max(0, Number(state?.stepIndex) || 0))];
  }

  async function runRescanBounded() {
    try {
      const rescan = namespace.deadlineDashboard?.rescan?.();
      if (rescan && typeof rescan.then === "function") {
        // ページアンロード前にキャッシュ書き込みが完了するよう十分待機する (正常完了時は即返る)
        await Promise.race([rescan.catch(() => null), sleep(3000)]);
      }
    } catch (_error) {
      // rescan 失敗でも進行自体は継続する
    }
  }

  async function scanPagesWithPaginator() {
    await runRescanBounded();
    for (let step = 1; step < 10; step += 1) {
      const pag = namespace.scanner?.getPaginatorState?.();
      if (!pag?.nextButton) break;
      const prevPage = pag.currentPage;
      namespace.utils.safeClick(pag.nextButton);
      const deadline = Date.now() + 1800;
      let advanced = false;
      while (Date.now() < deadline) {
        await sleep(80);
        const nextPag = namespace.scanner?.getPaginatorState?.();
        if (nextPag && nextPag.currentPage !== prevPage) {
          advanced = true;
          break;
        }
      }
      if (!advanced) break;
      await runRescanBounded();
    }
  }

  async function scanCurrentPage(state) {
    if (!state || state.tabToken !== tabToken()) return state;
    // 完了・停止済みの書込で復活させない (完了パネル後のゾンビ化防止)
    if (state.active === false) return state;
    const before = await readState().catch(() => null);
    if (before && before.tabToken === tabToken() && before.active === false) return before;
    await scanPagesWithPaginator();
    const after = await readState().catch(() => null);
    if (after && after.tabToken === tabToken() && after.active === false) return after;
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    const completed = { ...(state.completed || {}), [route]: new Date().toISOString() };
    return writeState({ ...state, completed, updatedAt: new Date().toISOString() });
  }

  async function navigateExpected(state, deadline = Date.now() + NAVIGATE_TIMEOUT_MS) {
    if (transitionPending) {
      if (Date.now() > deadline) return false;
      await sleep(TRANSITION_UNLOCK_MS);
      const fresh = await readState().catch(() => null);
      return navigateExpected(fresh || state, deadline);
    }
    const step = currentStep(state);
    if (!step) return false;
    if (!lockTransition()) return false;
    let ownsLock = true;
    try {
      const stepIndex = Number(state.stepIndex || 0);
      const current = namespace.pageContext?.detectPageType?.() || "unknown";
      // 目的のページに既にいる場合は到達扱い。再遷移しない (クラスプロファイル滞在中の
      // 「移動できないため次へ進みます」誤表示の防止)。
      if (current === step.route) {
        if (step.route === "profile") {
          // クラスプロファイル滞在時は通常進行ではなく科目巡回を回す
          await finishProfileTick(state).catch(() => null);
          return true;
        }
        render(state, `「${step.label}」は表示中です。次へ進みます。`);
        return true;
      }
      // クラスプロファイル: ホームからはカード直行、他画面からは正規にホーム経由で移動する。
      if (step.route === "profile" && current !== "portal") {
        render(state, "クラスプロファイルへ移動します。", false, { autoAdvance: false });
        const result = await gotoProfileSmart();
        return Boolean(result?.ok);
      }
      const result = await namespace.pageContext?.activateRoute?.(step.route);
      if (result?.reason === "navigation-in-progress" && Date.now() < deadline) {
        // 次の試行へロックを引き継ぐため、ここで同期的に解放する
        ownsLock = false;
        unlockTransition();
        await sleep(TRANSITION_UNLOCK_MS);
        const fresh = await readState().catch(() => null);
        return navigateExpected(fresh || state, deadline);
      }
      if (!result?.ok && result?.reason !== "navigation-in-progress") {
        // 次へ自動進行できる状態は異常停止ではないため、赤エラー(.is-error)を出さない。
        render(state, `「${step.label}」を確認して次へ進みます。`, false);
        scheduleRetryTimer(() => next(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
      }
      return Boolean(result?.ok);
    } finally {
      if (ownsLock) unlockTransitionLater();
    }
  }

  async function isFreshStep(route) {
    try {
      const keys = namespace.constants.storageKeys;
      const key = route === "questionnaires" ? keys.questionnaireEntries : null;
      if (!key) return false;
      const result = await namespace.storage.read(key);
      const fetchedAt = Date.parse(result?.[key]?.fetchedAt || "");
      return Number.isFinite(fetchedAt) && Date.now() - fetchedAt < FRESH_CACHE_MS;
    } catch (_error) {
      return false;
    }
  }

  async function completeWizard(state, steps = stepsOf(state)) {
    try {
      clearActiveFlag();
      await writeState({ ...state, active: false, finishedAt: new Date().toISOString(), stepIndex: steps.length });
      const verify = await readState().catch(() => null);
      namespace.utils.debugLog?.("wizard", "完了", { persisted: verify?.active === false });
    } catch (error) {
      namespace.utils.debugLog?.("wizard", "完了失敗", { message: error?.message || String(error) });
      throw error;
    }
    renderComplete(steps);
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
    if (route === "portal") {
      Promise.resolve(namespace.deadlineDashboard?.rescan?.()).catch(() => {});
    }
    return true;
  }

  async function skipFreshSteps(state) {
    // 手動更新はキャッシュの新鮮さに関わらず必ず訪問する。
    // 新鮮スキップはログイン直後の自動確認のみに適用する。
    const allowFreshSkip = state?.source === "automatic-login";
    let current = state;
    while (current?.active) {
      const steps = stepsOf(current);
      const index = Number(current.stepIndex) || 0;
      if (index >= steps.length) break;
      const step = steps[index];
      if (!step) break;
      if (step.route === "portal") break;
      if (current.completed?.[step.route]) {
        const nextIndex = index + 1;
        current = await writeState({ ...current, stepIndex: nextIndex, updatedAt: new Date().toISOString() });
        if (nextIndex >= steps.length) break;
        continue;
      }
      if (!allowFreshSkip) break;
      if (!(await isFreshStep(step.route))) break;
      const nextIndex = index + 1;
      current = await writeState({ ...current, stepIndex: nextIndex, updatedAt: new Date().toISOString() });
      if (nextIndex >= steps.length) break;
    }
    return current;
  }

  async function next(state) {
    if (!state?.active) {
      namespace.utils.debugLog?.("wizard", "次へ抑止", { reason: "inactive" });
      return;
    }
    if (transitionPending) {
      namespace.utils.debugLog?.("wizard", "次へ待機", { reason: "遷移中" });
      scheduleRetryTimer(() => readState().then((fresh) => next(fresh || state)).catch(() => null), TRANSITION_UNLOCK_MS);
      return;
    }
    // ロック取得失敗は再試行する (戻り値無視の二重進行を防ぐ)
    if (!lockTransition()) {
      namespace.utils.debugLog?.("wizard", "次へ待機", { reason: "遷移中" });
      scheduleRetryTimer(() => readState().then((fresh) => next(fresh || state)).catch(() => null), TRANSITION_UNLOCK_MS);
      return;
    }
    let ownsLock = true;
    try {
      const steps = stepsOf(state);
      // 並行next()の二重進行・中止後ゾンビ復活を抑止。
      const myIndex = Number(state.stepIndex || 0);
      const freshCheck = await readState().catch(() => null);
      if (freshCheck && freshCheck.tabToken === tabToken() && (freshCheck.active === false || Number(freshCheck.stepIndex || 0) !== myIndex)) {
        namespace.utils.debugLog?.("wizard", "次へ抑止", { reason: freshCheck.active === false ? "inactive" : "進行済み", myIndex, current: freshCheck.stepIndex });
        return;
      }
      namespace.utils.debugLog?.("wizard", "次へ", { stepIndex: state?.stepIndex, steps: steps.map((s) => s.route), completed: Object.keys(state?.completed || {}), build: namespace.build });
      const route = namespace.pageContext?.detectPageType?.() || "unknown";
      const scanned = route === currentStep(state)?.route ? await scanCurrentPage(state) : state;
      // 書込直前に再検証。待機中に他者が進行・完了していたら何もしない (二重完了防止)。
      const verify = await readState().catch(() => null);
      if (verify && verify.tabToken === tabToken() &&
          (Number(verify.stepIndex || 0) !== myIndex || verify.active === false)) {
        namespace.utils.debugLog?.("wizard", "次へ抑止", { reason: "確定前進行", myIndex, current: verify.stepIndex });
        return;
      }
      const nextIndex = Math.min(steps.length, (Number(scanned.stepIndex) || 0) + 1);
      if (nextIndex >= steps.length) {
        await completeWizard(scanned, steps);
        return;
      }
      const nextState = await writeState({ ...scanned, stepIndex: nextIndex, updatedAt: new Date().toISOString() });
      const advanced = await skipFreshSteps(nextState);
      if (Number(advanced.stepIndex || 0) >= stepsOf(advanced).length) {
        await completeWizard(advanced, stepsOf(advanced));
        return;
      }
      render(advanced, `${currentStep(advanced).label}画面へ移動します。`);
      // ロックを navigateExpected へ受け渡す（以降は相手が解放する）
      ownsLock = false;
      unlockTransition();
      await navigateExpected(advanced);
    } finally {
      if (ownsLock && transitionPending) unlockTransition();
    }
  }

  const ACTIVE_FLAG = "unipa.update.wizard.active";
  function markActiveFlag() {
    try {
      sessionStorage.setItem(ACTIVE_FLAG, "1");
    } catch (_error) {}
    try {
      // 案内中はUI倍率のzoomをCSS側で無効化する (適用中のグワつき防止)
      document.documentElement.dataset.unipaWizardActive = "true";
    } catch (_error) {}
  }
  function clearActiveFlag() {
    try {
      sessionStorage.removeItem(ACTIVE_FLAG);
    } catch (_error) {}
    try {
      delete document.documentElement.dataset.unipaWizardActive;
    } catch (_error) {}
  }

  async function stop() {
    clearActiveFlag();
    const state = await readState();
    if (state) await writeState({ ...state, active: false, stoppedAt: new Date().toISOString() });
    clearTimeout(autoAdvanceTimer);
    clearTimeout(scanTimer);
    clearTimeout(enqFallbackTimer);
    clearRetryTimers();
    enqFallbackTimer = null;
    document.getElementById(WIZARD_ID)?.remove();
  }

  function progressText(state) {
    const steps = stepsOf(state);
    const index = Math.min(steps.length - 1, Math.max(0, Number(state?.stepIndex) || 0));
    return `${index + 1} / ${steps.length}`;
  }

  function renderComplete(steps = STEPS) {
    document.getElementById(WIZARD_ID)?.remove();
    const root = el("aside", "unipa-update-wizard is-complete");
    root.id = WIZARD_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "status");
    const body = el("div", "unipa-update-wizard__body");
    const names = steps.map((step) => step.label).join("・");
    body.append(el("strong", "", "更新確認が完了しました"), el("p", "", names ? `${names}を同じタブで順番に確認しました。` : "確認が完了しました。"));
    root.append(body, button("閉じる", "unipa-update-wizard__button", () => root.remove()));
    document.body.append(root);
    // 完了パネルは自動で閉じる (クリック不要)。2秒表示。
    window.setTimeout(() => {
      try {
        document.getElementById(WIZARD_ID)?.remove();
      } catch (_error) {}
    }, 2000);
  }

  function render(state, message = "", error = false, options = {}) {
    document.getElementById(WIZARD_ID)?.remove();
    const ownTab = !state?.tabToken || state.tabToken === tabToken();
    if (!ownTab) return;
    if (!error && !state?.active) return;
    const step = currentStep(state);
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    const matched = Boolean(state?.active && step && route === step.route);
    const root = el("aside", `unipa-update-wizard${error ? " is-error" : ""}`);
    root.id = WIZARD_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("aria-label", "更新ウィザード");
    if (error) root.setAttribute("role", "alert");

    const body = el("div", "unipa-update-wizard__body");
    const heading = el("div", "unipa-update-wizard__heading");
    heading.append(
      el("strong", "", error && !state?.active ? "更新ウィザード：エラー" : `更新ウィザード：${step?.label || ""}`),
      el("span", "", error && !state?.active ? "停止" : progressText(state))
    );
    body.append(heading, el("p", "", message || (matched ? "確認しています。" : `${step?.label || ""}画面へ移動して確認します。`)));

    const actions = el("div", "unipa-update-wizard__actions");
    const steps = stepsOf(state);
    const isLast = (Number(state?.stepIndex) || 0) >= steps.length - 1;
    if (state?.active) {
      if (matched) actions.append(button(isLast ? "完了" : "確認して次へ", "unipa-update-wizard__button is-primary", () => readState().then((fresh) => next(fresh || state)).catch(() => null)));
      else actions.append(button(`${step.label}へ移動`, "unipa-update-wizard__button is-primary", () => readState().then((fresh) => navigateExpected(fresh || state)).catch(() => null)));
      actions.append(button("中止", "unipa-update-wizard__button", stop));
    } else {
      actions.append(button("閉じる", "unipa-update-wizard__button", () => root.remove()));
    }
    root.append(body, actions);
    document.body.append(root);

    clearTimeout(scanTimer);
    clearTimeout(autoAdvanceTimer);
    if (matched && options.autoAdvance !== false) {
      if (step.route === "profile") {
        autoAdvanceTimer = setTimeout(() => finishProfileTick(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
      } else {
        autoAdvanceTimer = setTimeout(() => next(state).catch(() => null), AUTO_ADVANCE_DELAY_MS);
      }
    }
  }

  async function start(options = {}) {
    // 展開抑止がawait前に判定できるよう同期で印を付ける
    markActiveFlag();
    namespace.utils.debugLog?.("wizard", "起動", { source: options.source || "manual", build: namespace.build });
    const token = tabToken();
    let existing = null;
    try {
      existing = await readState();
    } catch (_error) {
      clearActiveFlag();
      return { ok: false };
    }
    const manual = !options.source || options.source === "manual";
    const recentActive = Boolean(
      existing?.active && existing.tabToken === token &&
      Date.now() - Date.parse(existing.updatedAt || existing.startedAt || "") < 15000
    );
    if (recentActive && !manual) {
      render(existing, "課題検索はすでに開始されています。");
      return { ok: true, alreadyActive: true };
    }
    transitionPending = false;
    clearTimeout(autoAdvanceTimer);
    clearTimeout(scanTimer);
    clearTimeout(enqFallbackTimer);
    clearRetryTimers();

    // 資料DL実行中は開始しない (並行遷移による操作無効防止)
    try {
      const dlKey = namespace.constants.storageKeys.materialDownload;
      const dlStored = await namespace.storage.read(dlKey).catch(() => null);
      const dl = dlStored?.[dlKey];
      if (dl?.active && dl.tabToken === token &&
          Date.now() - Date.parse(dl.updatedAt || "") < DL_STATE_TTL_MS) {
        clearActiveFlag();
        namespace.utils.debugLog?.("wizard", "起動抑止", { reason: "download実行中" });
        return { ok: false, reason: "download-running" };
      }
    } catch (_error) {}

    const steps = [...STEPS];

    const state = {
      active: true,
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      tabToken: token,
      stepIndex: 0,
      steps,
      completed: {},
      source: options.source || "manual",
      autoAdvance: true,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const automatic = state.source === "automatic-login";
    await writeState(state);

    // セッション切れでログイン画面にいる場合は、状態を保存した上で自動ログイン完了を待つ
    // (自動ログインで別ページへフル遷移しても resume() で巡回を引き継げる)
    const startRoute = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
    if (startRoute === "login") {
      namespace.utils.debugLog?.("wizard", "起動待機 (自動ログイン完了待ち)", { route: startRoute });
      render(state, "セッションが切れています。ログインの完了を待っています。");
      const settled = await waitForLoginSettled();
      if (settled === "stopped") {
        clearActiveFlag();
        return { ok: false, reason: "stopped" };
      }
      if (!settled) {
        clearActiveFlag();
        const stopped = { ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "login-timeout" };
        await writeState(stopped);
        render(stopped, "K-SMAPYIIへのログインがタイムアウトしました。ブラウザでログインし直してください。", true);
        return { ok: false, reason: "login-timeout" };
      }
    }
    const advanced = await skipFreshSteps(state);
    const targetSteps = stepsOf(advanced);
    if (Number(advanced.stepIndex || 0) >= targetSteps.length) {
      await completeWizard(advanced, targetSteps);
      return { ok: true, started: true, automatic, allSkipped: true };
    }
    const startMsg = automatic
      ? `ログインを確認しました。${targetSteps.map((step) => step.label).join("・")}を自動で確認します。`
      : `${currentStep(advanced)?.label || ""}画面から順番に確認します。`;
    render(advanced, startMsg);
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    if (route !== currentStep(advanced)?.route) await navigateExpected(advanced);
    return { ok: true, started: true, automatic };
  }

  async function resume() {
    markActiveFlag();
    // 直接遷移フローはwizardとは独立に駆動する (各ページloadで前進)
    await pumpDirectNav().catch(() => null);
    const state = await readState();
    namespace.utils.debugLog?.("wizard", "再開", {
      active: Boolean(state?.active),
      stepIndex: state?.stepIndex,
      step: currentStep(state)?.route,
      route: namespace.pageContext?.detectPageType?.() || "unknown",
      own: state?.tabToken === tabToken(),
      build: namespace.build
    });
    if (!state?.active || state.tabToken !== tabToken()) {
      clearActiveFlag();
      return;
    }
    if (state.autoAdvance !== true) await writeState({ ...state, autoAdvance: true, updatedAt: new Date().toISOString() });
    // エラー画面判定: 通常ページ本文への誤爆を防ぐため #errForm または エラーページシェルのみ見る
    const bodyText = String(document.body?.innerText || "");
    const errFormText = String(document.getElementById("errForm")?.innerText || "");
    const hasNavShell = Boolean(document.getElementById("menuForm") || document.getElementById("portalDate") || document.getElementById("mainMenu"));
    const isErrorShell = document.title === "Error Page" || !hasNavShell;
    const errorText = errFormText || (isErrorShell ? bodyText : "");
    const currentRoute = namespace.pageContext?.detectPageType?.() || "unknown";
    const conflictError = /別の画面で操作|他の画面で操作|別画面で操作/.test(errorText);
    const sessionBroken = !conflictError && /セッション.*(切れ|無効|タイムアウト)/.test(errorText);
    if (conflictError) {
      clearActiveFlag();
      const stopped = { ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "conflict-error" };
      await writeState(stopped);
      namespace.utils.debugLog?.("wizard", "操作競合エラー: 停止", { route: currentRoute });
      render(stopped, "別の画面で操作されたため更新確認を停止しました。トップ画面へ戻ってから再度お試しください。", true);
      return;
    }
    const route = currentRoute;
    // ログイン画面では「セッション切れ」等の案内文言があってもエラー表示にせず自動ログイン完了を待つ。
    if (route === "login") {
      namespace.utils.debugLog?.("wizard", "ログイン画面: 自動ログイン完了を待ち", { route });
      render(state, "セッションが切れています。K-SMAPYIIにログインし直してください。ログイン後は自動で巡回を続けます。", false);
      return;
    }
    if (sessionBroken) {
      const retries = Number(state.sessionRetries) || 0;
      if (retries < SESSION_RETRY_LIMIT) {
        const loginUrl = namespace.loginSessionHelper?.resolveLoginReturnUrl?.() || "";
        const nextRetry = { ...state, sessionRetries: retries + 1, updatedAt: new Date().toISOString() };
        await writeState(nextRetry);
        namespace.utils.debugLog?.("wizard", "セッションエラー: 再試行", { retries: retries + 1, route: currentRoute });
        render(nextRetry, `セッションを再確認しています (${retries + 1}/${SESSION_RETRY_LIMIT})。`, false);
        scheduleRetryTimer(() => {
          if (loginUrl) {
            try { location.replace(loginUrl); } catch (_error) { location.href = loginUrl; }
          } else {
            resume().catch(() => null);
          }
        }, loginUrl ? 600 : 1200);
        return;
      }
      clearActiveFlag();
      const stopped = { ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "error-page" };
      await writeState(stopped);
      render(stopped, "セッションが切れました。K-SMAPYIIにログインし直してから再度実行してください。", true);
      return;
    }
    // 正常なページが読めたので再試行枠を戻す
    if (Number(state.sessionRetries) > 0) {
      await writeState({ ...state, sessionRetries: 0, updatedAt: new Date().toISOString() });
    }
    if (route === currentStep(state)?.route) {
      if (state.navStuck || state.unknownAttempts) {
        await writeState({ ...state, navStuck: 0, unknownAttempts: 0, updatedAt: new Date().toISOString() });
      }
      if (currentStep(state)?.route === "profile") {
        await finishProfileTick(state);
        return;
      }
      render({ ...state, autoAdvance: true }, "自動確認を続けています。");
      return;
    }
    // 同一手順での連続遷移は打ち切る (往復ループ防止)
    const index = Number(state.stepIndex || 0);
    let navStuck = Number(state.navStuck || 0);
    if (state.lastNavIndex === index && Date.now() - Number(state.lastNavAt || 0) < 60000) navStuck += 1;
    else navStuck = 0;
    if (navStuck >= 3) {
      clearActiveFlag();
      const stopped = { ...state, active: false, stoppedAt: new Date().toISOString(), stopReason: "nav-loop" };
      await writeState(stopped);
      render(stopped, "画面移動を繰り返したため中止しました。手動で移動して「確認して次へ」を押してください。", true);
      return;
    }
    if (route === "unknown") {
      const attempts = Number(state.unknownAttempts || 0) + 1;
      await writeState({ ...state, lastNavIndex: index, lastNavAt: Date.now(), navStuck, unknownAttempts: attempts, updatedAt: new Date().toISOString() });
      if (attempts <= 3) {
        render(state, "画面を確認しています。");
        scheduleRetryTimer(() => resume().catch(() => null), 400);
        return;
      }
    } else {
      await writeState({ ...state, lastNavIndex: index, lastNavAt: Date.now(), navStuck, updatedAt: new Date().toISOString() });
    }
    render({ ...state, autoAdvance: true }, "自動確認を続けています。");
    scheduleRetryTimer(() => navigateExpected(state).catch(() => null), 10);
  }

  function hasValidEnqCourse(value) {
    if (namespace.utils?.isGenericCourseLabel) return !namespace.utils.isGenericCourseLabel(value);
    const clean = normalizeCourseName(value);
    return Boolean(clean && !/^(?:授業利用アンケート|学生向けアンケート|アンケート|授業評価)$/.test(clean));
  }

  function resolveDirectCourse(entry, courseMap = {}, fallbackItem = null) {
    if (namespace.utils?.resolveCourseLabel) {
      return namespace.utils.resolveCourseLabel(
        courseMap?.[entry?.id],
        entry?.studentTargeted ? "" : entry?.lessonName,
        entry?.studentTargeted ? "" : fallbackItem?.lessonName
      );
    }
    const mapped = String(courseMap?.[entry?.id] || "").trim();
    if (hasValidEnqCourse(mapped)) return mapped;
    if (!entry?.studentTargeted) {
      const direct = String(entry?.lessonName || fallbackItem?.lessonName || "").trim();
      if (hasValidEnqCourse(direct)) return direct;
    }
    return "";
  }

  function normalizeCourseName(value) {
    // NFKCで全角数字等を統一後、空白除去・小文字化し、先頭の既読数目印 (×1/0) を剥離する
    return String(value || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase().replace(/^[×✕✖○●〇◎□◇☆★0-9.・:：\-–ー]+/, "");
  }

  // プロファイル手順中の科目巡回。true=遷移・待機のため通常進行を止める。
  // TOP復帰なし。科目表示で取得したら直接次科目リンクを押す。遷移前待機0.5秒。
  // 記録: mapped=対応済み / empty=回答ゼロ。emptyは未対応集合の変化時のみ解除。
  async function profileCrawlTick(state) {
    clearTimeout(autoAdvanceTimer);
    if (currentStep(state)?.route !== "profile") return false;
    // 完了・停止済みは即 return (古いtimerの空転防止)
    if (state.active === false) return false;
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    const keys = namespace.constants.storageKeys;
    // 巡回移動ではnavStuckの往復検出に当たらないよう鎖を切る
    await writeState({ ...state, navStuck: 0, lastNavIndex: -1, lastNavAt: 0, updatedAt: new Date().toISOString() });
    const submittedKey = keys.submittedCache || "submittedCache";
    const stored = await namespace.storage.read([keys.questionnaireEntries, keys.questionnaireCourseMap, keys.profileCourseState, keys.deadlineEntries, submittedKey]);
    const settings = await namespace.storage.getSettings().catch(() => null);
    // 実測で左パネル非表示リンクもDOMに存在し展開なしで即遷移可能なため、
    // 毎科目のアコーディオン展開待ちを廃止し巡回速度を大幅に上げる。
    // ONなら取得済みに関わらず全科目を訪問する (既定ON)
    const forceCheckAll = settings?.profileQuestionnaireCheckAll === true;
    const rawEntries = namespace.utils.normalizeStoredList(stored[keys.questionnaireEntries]);
    const courseMap = stored[keys.questionnaireCourseMap] || {};
    const submittedCache = stored[submittedKey] || {};
    const entries = namespace.dataProcessor?.deduplicateQuestionnaires?.(rawEntries, courseMap) || rawEntries;
    const unmapped = entries.filter((item) =>
      ["unanswered", "in_progress"].includes(item?.status) &&
      !submittedCache[item.id] &&
      !courseMap[item.id] &&
      !hasValidEnqCourse(item?.lessonName) &&
      !(namespace.scanner.isStudentTargeted ? namespace.scanner.isStudentTargeted(item) : item.studentTargeted));
    const courseState = stored[keys.profileCourseState] || {};
    const courses = { ...(courseState.courses || {}) };
    // 全科目ONは毎回全件再訪する。run単位の訪問済みで判定し、過去の記録は無視する。
    const runId = state.id || "";
    let runVisited = (courseState.lastRunId === runId && Array.isArray(courseState.runVisited))
      ? [...courseState.runVisited]
      : [];
    // mode印はrun毎にリセットする (先頭でボタン→以降科目のみ、を毎回再現)
    let enqMode = courseState.lastRunId === runId ? Boolean(courseState.enqMode) : false;
    let enqChecked = (courseState.lastRunId === runId && Array.isArray(courseState.enqChecked))
      ? [...courseState.enqChecked]
      : [];
    let testChecked = (courseState.lastRunId === runId && Array.isArray(courseState.testChecked))
      ? [...courseState.testChecked]
      : [];
    const unmappedIds = unmapped.map((item) => item.id).sort();
    const course = namespace.scanner.getCourseContext?.() || "";
    debug("開始", {
      build: namespace.build,
      unmapped: unmappedIds.length,
      titles: unmapped.slice(0, 3).map((item) => String(item?.title || "").slice(0, 40)),
      recorded: Object.keys(courses).length,
      visited: runVisited.length,
      course: course || "(TOP)",
      links: (namespace.scanner.findCourseLinks?.() || []).length,
      forceCheckAll
    });
    const prevUnmapped = Array.isArray(courseState.unmappedIds) ? courseState.unmappedIds : null;
    const saveCourses = (patch) => namespace.storage.write({
      [keys.profileCourseState]: { ...courseState, courses, unmappedIds, lastRunId: runId, runVisited, enqMode, enqChecked, testChecked, updatedAt: new Date().toISOString(), ...patch }
    });
    if (prevUnmapped && JSON.stringify(prevUnmapped) !== JSON.stringify(unmappedIds)) {
      Object.keys(courses).forEach((key) => {
        if (courses[key]?.status === "empty") delete courses[key];
      });
      debug("空mark解除", { before: prevUnmapped.length, now: unmappedIds.length });
      // 未対応の減少は直前訪問科目の学習成功とみなす
      if (prevUnmapped.length > unmappedIds.length && courseState.lastCourse) {
        courses[normalizeCourseName(courseState.lastCourse)] = { status: "mapped", at: new Date().toISOString() };
        debug("対応確定", { course: courseState.lastCourse });
      }
    }
    const MAPPED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    const isFreshMapped = (record) => record?.status === "mapped" &&
      (Date.now() - Date.parse(record.at || "") < MAPPED_TTL_MS);
    const pickNextLinks = () => {
      // アンケート未取得時は絞らず全科目を巡回する (対応表の学習前)。
      // 空取得済みとの区別はfetchedAtで行う (全回答済みの空も全走査にしない)。
      const neverFetched = !stored[keys.questionnaireEntries]?.fetchedAt;
      const known = new Set();
      namespace.utils.normalizeStoredList(stored[keys.deadlineEntries]).forEach((item) => {
        const name = normalizeCourseName(item?.lessonName);
        if (name) known.add(name);
      });
      const current = normalizeCourseName(namespace.scanner.getCourseContext?.() || "");
      const last = courseState.lastRunId === runId ? normalizeCourseName(courseState.lastCourse || "") : "";
      const all = namespace.scanner.findCourseLinks?.() || [];
      const links = all
        // 全科目確認ONなら既知集合で絞らない (表記揺れで全滅するため)。未取得・未対応残ありも絞らない (対応科目不明のため)。
        .filter((link) => forceCheckAll || neverFetched || unmappedIds.length > 0 || !known.size || known.has(normalizeCourseName(link.label)))
        // 直前訪問の往復を防ぐため現科目・前科目は除外する
        .filter((link) => normalizeCourseName(link.label) !== current && normalizeCourseName(link.label) !== last)
        .filter((link) => {
          const key = normalizeCourseName(link.label);
          // 全科目確認ON・未取得時は今runの訪問済みのみ除外し、過去の記録は無視して毎回全件見る
          if (forceCheckAll || neverFetched) return !runVisited.includes(key);
          const record = courses[key];
          if (!record) return true;
          if (isFreshMapped(record) || record.status === "empty") return false;
          return (record.attempts || 0) < 2;
        })
        // 未訪問優先・試行少順で全科目を一巡させる
        .sort((a, b) => {
          const ka = normalizeCourseName(a.label);
          const kb = normalizeCourseName(b.label);
          const va = forceCheckAll ? (runVisited.includes(ka) ? 1 : 0) : (courses[ka] ? 1 : 0);
          const vb = forceCheckAll ? (runVisited.includes(kb) ? 1 : 0) : (courses[kb] ? 1 : 0);
          return (va - vb) || ((courses[ka]?.attempts || 0) - (courses[kb]?.attempts || 0));
        });
      // 候補ログは変化時のみ (idle反復の騒音削減)。初出は必ず出す。
      const candidateSig = `${all.length}:${known.size}:${links.length}:${forceCheckAll}`;
      if (candidateSig !== lastCandidateSig) {
        lastCandidateSig = candidateSig;
        debug("候補", { total: all.length, known: known.size, eligible: links.length, forceCheckAll });
      }
      return links;
    };
    // javascript: href付きaのclick()はCSP違反で遮断されるため、
    // 発火中だけhrefを外して既定動作の遷移を抑止する (紐付きハンドラは通常通り実行される)
    const safeClick = namespace.utils.safeClick;
    // 候補を順に試し、押下できた時点で真。不一致は次候補へ (全体中止なし)。
    // ボタンと科目名は遷移開始時に左パネルから確定させる。
    const clickFirstLink = async (links) => {
      const clean = (value) => namespace.scanner.cleanCourseLabel
        ? normalizeCourseName(namespace.scanner.cleanCourseLabel(value))
        : normalizeCourseName(value);
      const anchors = Array.from(document.querySelectorAll("#funcLeftContent a"))
        .filter((node) => !node.closest("[data-unipa-extension='true']"));
      for (const link of (links || []).slice(0, 5)) {
        const want = normalizeCourseName(link.label);
        const anchor = anchors.find((node) => clean(node.textContent) === want)
          || anchors.find((node) => clean(node.textContent).includes(want) || want.includes(clean(node.textContent)));
        if (!anchor) {
          debug("候補skip", { course: link.label });
          continue;
        }
        // 非表示のアコーディオン内リンクもDOM上にある限り即クリックで遷移できる。
        if (!anchor.isConnected) {
          debug("候補skip", { course: link.label, reason: "detached" });
          continue;
        }
        render(state, `「${link.label}」へ移動します。`, false, { autoAdvance: false });
        if (!runVisited.includes(want)) runVisited.push(want);
        await saveCourses({ lastCourse: link.label });
        safeClick(anchor);
        debug("移動", { course: link.label, from: location.pathname });
        return true;
      }
      debug("中止", { reason: "対象不一致" });
      return false;
    };
    async function resolveCandidateLinks() {
      let links = pickNextLinks();
      if (!links.length && !document.querySelectorAll("#funcLeftContent a").length) {
        try {
          await namespace.pageEnhancer?.expandAccordions?.(settings || {}, true);
          links = pickNextLinks();
        } catch (_error) {}
      }
      return links;
    }
    // 科目表示内の機能ボタン/パネルを探す。左パネルや自前UIは除外。
    const findFuncButton = (label) => Array.from(document.querySelectorAll("#funcHeader button, #funcContent button, #functionHeaderForm button, #funcContent a.cpFuncPanel"))
      .filter((node) => !node.closest("[data-unipa-extension='true']"))
      .find((node) => {
        const txt = String(node.textContent || "").replace(/[\s\u3000]+/g, " ").trim();
        return txt === label || txt.startsWith(label) || (label === "アンケート回答" && txt.includes("アンケート回答"));
      }) || null;
    if (course) {
      render(state, `「${course}」を確認しています。`, false, { autoAdvance: false });
      const courseKey = normalizeCourseName(course);
      const prevRecord = courses[courseKey] || {};
      const topCounts = namespace.scanner.scanCourseTopCounts?.() || [];
      const testButton = findFuncButton("テスト");
      const testCountInfo = topCounts.find((c) => c.button === "テスト");
      const hasRemainingTest = Boolean(testButton && !testChecked.includes(courseKey) &&
        (forceCheckAll || (testCountInfo && testCountInfo.remaining > 0) || testButton.classList?.contains?.("newBtnInfo")));
      let rows = document.querySelectorAll(".enqHeaderGrid").length;
      if (rows > 0 && !enqChecked.includes(courseKey)) {
        enqChecked = Array.from(new Set([...enqChecked, courseKey]));
      }
      const scheduleFallbackTick = () => {
        clearTimeout(enqFallbackTimer);
        enqFallbackTimer = setTimeout(() => {
          if (transitionPending) return;
          readState().then((fresh) => {
            if (fresh?.active && fresh.tabToken === tabToken()) finishProfileTick(fresh);
          }).catch(() => null);
        }, 6000);
      };
      const enqButton = findFuncButton("アンケート回答");
      const onCourseTopWithEnqPanel = Boolean(enqButton && enqButton.matches?.("a.cpFuncPanel"));
      if (!rows && (!enqMode || onCourseTopWithEnqPanel) && !enqChecked.includes(courseKey) && enqButton) {
        enqMode = true;
        enqChecked = Array.from(new Set([...enqChecked, courseKey]));
        await saveCourses({ enqMode: true, enqChecked, lastCourse: course });
        debug("アンケート開", { course, mode: true });
        render(state, `「${course}」のアンケートを開いています。`, false, { autoAdvance: false });
        safeClick(enqButton);
        // ページ遷移完了前に次科目を二重クリックしないようここで一旦待つ (無遷移環境用保険のみ)
        scheduleFallbackTick();
        return true;
      }
      if (hasRemainingTest) {
        testChecked = Array.from(new Set([...testChecked, courseKey]));
        await saveCourses({ testChecked, enqChecked, lastCourse: course });
        debug("テスト開", { course });
        render(state, `「${course}」のテストを確認しています。`, false, { autoAdvance: false });
        safeClick(testButton);
        scheduleFallbackTick();
        return true;
      }
      if (prevRecord.status === "empty" && !unmappedIds.length && (!forceCheckAll || runVisited.includes(courseKey))) {
        debug("終了", { reason: "空済み", course });
        return false;
      }
      await scanPagesWithPaginator();
      rows = document.querySelectorAll(".enqHeaderGrid").length;
      if (rows) {
        if (!enqMode) enqMode = true;
        if (!enqChecked.includes(courseKey)) enqChecked = Array.from(new Set([...enqChecked, courseKey]));
      }
      // 実際に中身を走査した現在科目もrunVisitedに含め、巡回後半に初回科目へ再戻りする無駄遷移を防ぐ
      if (courseKey && !runVisited.includes(courseKey)) runVisited.push(courseKey);
      const testedOnlySubpage = testChecked.includes(courseKey) && !enqChecked.includes(courseKey) && !enqButton;
      if (!rows && !testedOnlySubpage) {
        const prev = courses[courseKey] || {};
        courses[courseKey] = { ...prev, status: "empty", attempts: (prev.attempts || 0) + 1, at: new Date().toISOString() };
        await saveCourses({ lastCourse: course });
        debug("空科目", { course });
      } else {
        const record = courses[courseKey] || {};
        courses[courseKey] = { ...record, attempts: (record.attempts || 0) + 1, at: new Date().toISOString() };
        await saveCourses({ lastCourse: course });
        debug(rows ? "学習" : "サブページ確認", { course, rows });
      }
      const nextLinks = await resolveCandidateLinks();
      if (!nextLinks.length) {
        debug("終了", { reason: "巡回対象なし" });
        return false;
      }
      return clickFirstLink(nextLinks);
    }
    const nextLinks = await resolveCandidateLinks();
    if (!nextLinks.length) {
      debug("終了", { reason: "巡回対象なし", unmapped: unmapped.length });
      await saveCourses({});
      return false;
    }
    // 未対応ゼロかつ全科目記録済みなら新規発見不要。巡回せず手順を進める (全科目確認ON・未取得時を除く)。
    const neverFetchedEntries = !stored[keys.questionnaireEntries]?.fetchedAt;
    if (!unmapped.length && !forceCheckAll && !neverFetchedEntries && courses[normalizeCourseName(nextLinks[0].label)]) {
      debug("終了", { reason: "対応済み", unmapped: 0 });
      await saveCourses({});
      return false;
    }
    return clickFirstLink(nextLinks);
  }

  // 巡回終了時は次手順へ進める (終了のまま放置すると再tickの空転になる)
  // 停滞計数: 移動成功・手順外遷移・進行で0に戻る。再読込で消えないようsession保持。
  const NO_PROGRESS_KEY = "unipa.profile.no-progress";
  const getNoProgress = () => {
    try {
      return Number(sessionStorage.getItem(NO_PROGRESS_KEY) || 0) || 0;
    } catch (_error) {
      return 0;
    }
  };
  const setNoProgress = (count) => {
    try {
      sessionStorage.setItem(NO_PROGRESS_KEY, String(count));
    } catch (_error) {}
  };
  let lastCandidateSig = "";
  // 同タブ内の二重駆動を直列化する。二重clickはJSFのViewState競合
  // (別の画面で操作エラー) を起こすため、先行tickがある間は後続を捨てる。
  let profileTickInFlight = false;
  async function finishProfileTick(state) {
    // 古いtimer由来の陳腐stateで動かさない。最新を読んで非activeなら即 return (完了後の空転防止)。
    let fresh = null;
    try {
      fresh = await readState();
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "状態読取失敗", { message: error?.message || String(error) });
      return;
    }
    if (!fresh?.active || fresh.tabToken !== tabToken()) {
      namespace.utils.debugLog?.("course-crawl", "待機", { reason: !fresh?.active ? "inactive" : "別タブ" });
      return;
    }
    if (currentStep(fresh)?.route !== "profile") {
      namespace.utils.debugLog?.("course-crawl", "待機", { reason: "手順外", step: currentStep(fresh)?.route });
      setNoProgress(0);
      return;
    }
    let moved = false;
    if (profileTickInFlight) {
      namespace.utils.debugLog?.("course-crawl", "待機", { reason: "tick実行中" });
      return;
    }
    profileTickInFlight = true;
    try {
      moved = await profileCrawlTick(fresh);
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "tick失敗", { message: error?.message || String(error) });
    } finally {
      profileTickInFlight = false;
    }
    if (moved) {
      setNoProgress(0);
      return;
    }
    const before = Number(fresh.stepIndex || 0);
    try {
      await next(fresh);
    } catch (error) {
      namespace.utils.debugLog?.("wizard", "次へ失敗", { message: error?.message || String(error) });
    }
    let after = null;
    try {
      after = await readState();
    } catch (_error) {}
    if (after && Number(after.stepIndex || 0) === before && after.active) {
      const count = getNoProgress() + 1;
      setNoProgress(count);
      namespace.utils.debugLog?.("course-crawl", "進行なし", { count });
      if (count >= 8) {
        clearActiveFlag();
        await writeState({ ...after, active: false, stoppedAt: new Date().toISOString(), stopReason: "profile-stall" }).catch(() => null);
        render({ ...after, active: false }, "クラスプロファイルの確認が進まないため中止しました。手動で移動して「確認して次へ」を押してください。", true);
      }
    } else {
      setNoProgress(0);
    }
  }

  // ダッシュボード→回答の直接遷移はページ跨ぎのため状態駆動で行う。
  // 単一async flowではJSF全画面遷移でcontextが死に、profile放置・二重POSTになる。
  const DIRECT_DEADLINE_MS = 120000;
  const DIRECT_ATTEMPTS = 25;
  const DIRECT_REPUMP_MS = 700;
  let directTimer = null;
  // 実ユーザー操作を拾い、直行state中ならpumpが明け渡す。拡張自身の合成click (.click())
  // はpointer/keyを発火しないため区別できる。
  let directUserTouched = false;
  ["pointerdown", "keydown", "touchstart"].forEach((type) => {
    document.addEventListener(type, () => { directUserTouched = true; }, { capture: true, passive: true });
  });

  // 他画面から旧ViewState/rx-tokenを再発射するとUNIPA側で操作競合エラーになるため、
  // 必ず正規のルート (ホーム経由→ポータルカード) で遷移する。
  async function gotoProfileSmart() {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    if (route === "portal") {
      if (document.readyState !== "complete") await sleep(150);
      const via = await namespace.pageContext?.activateRoute?.("profile");
      return { ok: Boolean(via?.ok), via: "portal-route" };
    }
    const via = await namespace.pageContext?.activateRoute?.("portal");
    debug("ホーム経由遷移", { from: route, ok: Boolean(via?.ok) });
    return { ok: Boolean(via?.ok), via: "portal-hop" };
  }

  function clearDirectTimer() {
    try { clearTimeout(directTimer); } catch (_error) {}
    directTimer = null;
  }

  function scheduleDirectPump(ms = DIRECT_REPUMP_MS) {
    clearDirectTimer();
    directTimer = setTimeout(() => pumpDirectNav().catch(() => null), ms);
  }

  async function readDirectState() {
    try {
      const key = namespace.constants.storageKeys.directNav;
      const result = await namespace.storage.read(key);
      return result?.[key] || null;
    } catch (_error) {
      return null;
    }
  }

  async function writeDirectState(state) {
    try {
      const key = namespace.constants.storageKeys.directNav;
      await namespace.storage.write({ [key]: { ...(state || {}), updatedAt: new Date().toISOString() } });
    } catch (_error) {}
  }

  async function clearDirectState() {
    clearDirectTimer();
    try {
      const key = namespace.constants.storageKeys.directNav;
      await namespace.storage.write({ [key]: null });
    } catch (_error) {}
  }

  function matchesNormalizedTitle(candidateText, normTitle) {
    const rowTitle = String(candidateText || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
    return Boolean(rowTitle && (rowTitle === normTitle ||
      (rowTitle.length >= 8 && normTitle.length >= 8 && (rowTitle.includes(normTitle) || normTitle.includes(rowTitle)))));
  }

  const DIRECT_FEATURE_SPECS = {
    questionnaires: {
      kind: "questionnaires",
      funcLabel: "アンケート回答",
      validStatuses: ["unanswered", "in_progress", "answered"],
      rollback: "questionnaires",
      isListOpen: () => document.querySelectorAll(".enqHeaderGrid").length > 0,
      isAnswerScreen: () => Boolean(namespace.scanner.scanQuestionnaireAnswerPage?.()),
      linkSelector: ".enqHeaderGrid .enqName a"
    },
    assignments: {
      kind: "assignments",
      funcLabel: "課題提出",
      validStatuses: ["unsubmitted", "submitted", "closed"],
      rollback: "profile",
      isListOpen: () => Boolean(document.querySelector("[id$='gakKdiTstList_data'], [id$='kdiStateList_data'], [id$='gakKdiTstList']")),
      isAnswerScreen: () => Boolean(document.querySelector("[id*='kdiTstAccordion'] .singleTable, .singleTable [id*='tstContent'], .ui-fileupload")),
      linkSelector: "[id$='gakKdiTstList_data'] .colSizeTitle a, [id$='gakKdiTstList_data'] tr[data-ri] a, [id$='kdiStateList_data'] tr[data-ri] a"
    },
    tests: {
      kind: "tests",
      funcLabel: "テスト",
      validStatuses: ["unsubmitted", "submitted", "closed"],
      rollback: "profile",
      isListOpen: () => Boolean(document.querySelector("[id$='testList_data'], [id$='testStateList_data'], [id$='testList']")),
      isAnswerScreen: () => Boolean(document.querySelector("[id$='dispTestTime'], [id^='funcForm:que'], .answerTextInput")),
      linkSelector: "[id$='testList_data'] .colSizeTestName a, [id$='testList_data'] tr[data-ri] a, [id$='testStateList_data'] tr[data-ri] a"
    },
    course: {
      kind: "course",
      funcLabel: "",
      validStatuses: [],
      rollback: "profile",
      isListOpen: () => false,
      isAnswerScreen: () => false,
      linkSelector: ""
    }
  };

  function getDirectSpec(kind) {
    return DIRECT_FEATURE_SPECS[kind] || DIRECT_FEATURE_SPECS.questionnaires;
  }

  function findDirectTargetLink(kind, normTitle) {
    const spec = getDirectSpec(kind);
    const links = Array.from(document.querySelectorAll(spec.linkSelector))
      .filter((a) => !a.closest("[data-unipa-extension='true']"));
    if (!normTitle) return null;
    return links.find((a) => matchesNormalizedTitle(a.textContent, normTitle)) || null;
  }

  function cleanCourseLabelText(value) {
    return namespace.scanner.cleanCourseLabel
      ? normalizeCourseName(namespace.scanner.cleanCourseLabel(value))
      : normalizeCourseName(value);
  }

  function findCourseAnchor(want) {
    const anchors = Array.from(document.querySelectorAll("#funcLeftContent a"))
      .filter((node) => !node.closest("[data-unipa-extension='true']"));
    if (!anchors.length) return null;
    return anchors.find((node) => cleanCourseLabelText(node.textContent) === want)
      || anchors.find((node) => cleanCourseLabelText(node.textContent).includes(want) || want.includes(cleanCourseLabelText(node.textContent)))
      || null;
  }

  // 失敗時は一覧/プロファイルへ戻して状態を消す (放置防止)。best-effort。
  async function failDirectNav(state, at) {
    const rollbackRoute = getDirectSpec(state?.kind).rollback;
    namespace.utils.debugLog?.("course-crawl", "直行失敗", { at, kind: state?.kind, course: state?.course, rollback: rollbackRoute });
    await clearDirectState();
    try {
      await namespace.pageContext?.activateRoute?.(rollbackRoute);
    } catch (_error) {}
    return false;
  }

  async function pumpDirectNav() {
    clearDirectTimer();
    const debugPump = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    let state = null;
    try {
      state = await readDirectState();
    } catch (_error) {
      return;
    }
    if (!state?.active || state.tabToken !== tabToken()) return;
    if (directUserTouched) {
      // ユーザーが自前で動いた。押し戻さずstateだけ消す。
      await clearDirectState();
      debugPump("直行解除", { reason: "手動操作", course: state.course });
      return;
    }
    if (Date.now() > Number(state.deadline || 0)) {
      await failDirectNav(state, "timeout");
      return;
    }
    // wizard起動中は触らない (二重POST防止)
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) {
        await clearDirectState();
        debugPump("直行抑止", { reason: "wizard実行中" });
        return;
      }
    } catch (_error) {}
    // エラー画面では打ち切る (#errForm またはナビ無しのエラーシェル限定で、通常掲示本文の誤爆を防ぐ)
    try {
      const errText = namespace.utils?.getErrorShellText
        ? namespace.utils.getErrorShellText(document)
        : (() => {
            const errForm = document.getElementById("errForm");
            const hasNormalShell = Boolean(document.getElementById("portalSupport") || document.getElementById("menuForm") || document.getElementById("funcContent"));
            const isErrorShell = Boolean(errForm) || (!hasNormalShell && /Error\s*Page|エラー/i.test(String(document.title || "")));
            return isErrorShell ? String(errForm?.innerText || document.body?.innerText || "") : "";
          })();
      if (errText && /別の画面で操作|セッション.*(切れ|無効|タイムアウト)|タイムアウトしました/.test(errText)) {
        await failDirectNav(state, "error-page");
        return;
      }
    } catch (_error) {}
    const spec = getDirectSpec(state.kind);
    const targetKind = spec.kind;
    const route = namespace.pageContext?.detectPageType?.() || "unknown";
    const bump = async (patch) => {
      state = { ...state, ...(patch || {}), updatedAt: new Date().toISOString() };
      await writeDirectState(state);
    };
    const touch = async () => {
      const attempts = Number(state.attempts || 0) + 1;
      if (attempts > DIRECT_ATTEMPTS) {
        await failDirectNav(state, "attempts");
        return false;
      }
      await bump({ attempts });
      return true;
    };
    // 回答/提出/受験画面に到達していたら完了
    try {
      if (spec.isAnswerScreen()) {
        debugPump("直行完了", { kind: targetKind, course: state.course });
        await clearDirectState();
        return;
      }
    } catch (_error) {}
    // 一覧にいる場合は手動開放可能のため終了 (steer不要)。科目ページは対象外。
    if (route === "questionnaires" && state.phase === "to-profile") {
      try {
        if (!namespace.scanner.scanQuestionnaireAnswerPage?.()) {
          debugPump("直行終了", { at: "一覧到達", course: state.course });
          await clearDirectState();
          return;
        }
      } catch (_error) {}
    }
    const onTargetCourse = () => {
      const current = namespace.scanner.getCourseContext?.() || "";
      return current && normalizeCourseName(current) === normalizeCourseName(state.course);
    };
    if (state.phase === "to-profile" && route === "profile") {
      await bump({ phase: "to-course", attempts: 0 });
    }
    if (state.phase === "to-profile") {
      // profileへ1hop。他画面からは直行POST (確保時) → 失敗時ホーム経由へ落とす。
      if (!lockTransition()) { scheduleDirectPump(); return; }
      try {
        const result = await gotoProfileSmart();
        if (!result?.ok) { await failDirectNav(state, result?.via || "portal経由"); return; }
        if (!(await touch())) return;
        scheduleDirectPump(1500);
        return;
      } finally {
        unlockTransitionLater();
      }
    }
    if (state.phase === "to-course") {
      if (onTargetCourse()) {
        if (targetKind === "course") {
          debugPump("科目直行完了", { course: state.course });
          await clearDirectState();
          return;
        }
        await bump({ phase: "to-answer", attempts: 0 });
      } else {
        if (route !== "profile") {
          await bump({ phase: "to-profile", attempts: 0 });
          scheduleDirectPump(100);
          return;
        }
        // 可視リンクが無ければ強制全開 (リンク不在防止)
        try {
          const visible = Array.from(document.querySelectorAll("#funcLeftContent a"))
            .filter((node) => !node.closest("[data-unipa-extension='true']"))
            .some((node) => node.offsetParent !== null);
          if (!visible) {
            const settings = await namespace.storage.getSettings().catch(() => ({}));
            await namespace.pageEnhancer?.expandAccordions?.(settings || {}, true);
          }
        } catch (_error) {}
        if (!lockTransition()) { scheduleDirectPump(); return; }
        try {
          const anchor = findCourseAnchor(normalizeCourseName(state.course));
          if (!anchor) {
            if (!(await touch())) return;
            scheduleDirectPump();
            return;
          }
          namespace.utils.safeClick(anchor);
          if (!(await touch())) return;
          scheduleDirectPump(1500);
          return;
        } finally {
          unlockTransitionLater();
        }
      }
    }
    if (state.phase === "to-answer" || state.phase === "to-item") {
      if (!onTargetCourse() && route === "profile") {
        await bump({ phase: "to-course", attempts: 0 });
        scheduleDirectPump(100);
        return;
      }
      const listPresent = spec.isListOpen();
      // 行不在なら機能ボタンを開く。1回のみ。
      if (!listPresent && !state.enqClick) {
        const funcBtn = Array.from(document.querySelectorAll("#funcHeader button, #funcContent button, #funcContent a.cpFuncPanel"))
          .filter((node) => !node.closest("[data-unipa-extension='true']"))
          .find((node) => String(node.textContent || "").includes(spec.funcLabel)) || null;
        if (funcBtn) {
          await bump({ enqClick: true });
          if (!lockTransition()) { scheduleDirectPump(); return; }
          try {
            namespace.utils.safeClick(funcBtn);
          } finally {
            unlockTransitionLater();
          }
          debugPump("機能開", { kind: targetKind, course: state.course });
          if (!(await touch())) return;
          scheduleDirectPump(1500);
          return;
        }
      }
      const link = findDirectTargetLink(targetKind, state.normTitle);
      if (!link) {
        // 既に該当機能の一覧画面までは確実に到達しており、個別行一致が無い場合でもそのまま留める
        if (listPresent && onTargetCourse()) {
          const listWaitCount = Number(state.listWaitCount || 0) + 1;
          if (listWaitCount >= 2 || !state.normTitle) {
            debugPump("直行機能到達", { kind: targetKind, course: state.course });
            await clearDirectState();
            return;
          }
          await bump({ listWaitCount });
          scheduleDirectPump(600);
          return;
        }
        if (!(await touch())) return;
        scheduleDirectPump();
        return;
      }
      if (!lockTransition()) { scheduleDirectPump(); return; }
      try {
        namespace.utils.safeClick(link);
      } finally {
        unlockTransitionLater();
      }
      // 回答/提出/テスト画面到着は次loadで検出。遷移しなければrepumpで再試行。
      if (!(await touch())) return;
      scheduleDirectPump(1500);
      return;
    }
  }

  // ダッシュボード・重要タブからの直接遷移 (アンケート/課題/テスト共通エンジン)。
  // 科目がある場合はプロファイル→科目→対象機能(・対象行)へ直行し、不可時は false を返す。
  async function openCourseFeatureDirect(item, kind = "questionnaires") {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) {
        debug("直行抑止", { reason: "wizard実行中" });
        return false;
      }
      const keys = namespace.constants.storageKeys;
      const spec = getDirectSpec(kind);
      const targetKind = spec.kind;
      const entriesKey = targetKind === "tests"
        ? (keys.testEntries || "unipa.test.entries")
        : targetKind === "assignments"
          ? keys.deadlineEntries
          : keys.questionnaireEntries;
      const stored = await namespace.storage.read([entriesKey, keys.questionnaireCourseMap]).catch(() => null);
      const entries = namespace.utils.normalizeStoredList(stored?.[entriesKey]);
      const courseMap = stored?.[keys.questionnaireCourseMap] || {};
      const entry = entries.find((candidate) => candidate?.id === item?.id) || item;
      if (!entry || (entry.status && !spec.validStatuses.includes(entry.status))) {
        debug("直行抑止", { reason: "対象外", kind: targetKind, status: entry?.status });
        return false;
      }
      const course = resolveDirectCourse(entry, courseMap, item);
      if (!course || namespace.utils?.isGenericCourseLabel?.(course)) {
        debug("直行抑止", { reason: "対応表なし", kind: targetKind });
        return false;
      }
      if (!lockTransition()) {
        debug("直行抑止", { reason: "遷移中" });
        return false;
      }
      let delegated = false;
      try {
        const normTitle = String(entry.title || "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
        const currentCourse = namespace.scanner.getCourseContext?.() || "";
        if (currentCourse && normalizeCourseName(currentCourse) === normalizeCourseName(course)) {
          const link = findDirectTargetLink(targetKind, normTitle);
          if (link) {
            debug("直行", { mode: "行直接", kind: targetKind, course });
            namespace.utils.safeClick(link);
            return true;
          }
          if (!spec.isListOpen()) {
            const funcBtn = Array.from(document.querySelectorAll("#funcHeader button, #funcContent button, #funcContent a.cpFuncPanel"))
              .filter((node) => !node.closest("[data-unipa-extension='true']"))
              .find((node) => String(node.textContent || "").includes(spec.funcLabel)) || null;
            if (funcBtn) {
              debug("直行", { mode: "科目内機能開", kind: targetKind, course });
              namespace.utils.safeClick(funcBtn);
              return true;
            }
          } else {
            return true;
          }
        }
        await writeDirectState({
          active: true,
          kind: targetKind,
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
          tabToken: tabToken(),
          entryId: entry.id,
          title: entry.title || "",
          normTitle,
          course,
          phase: "to-profile",
          attempts: 0,
          deadline: Date.now() + DIRECT_DEADLINE_MS,
          startedAt: new Date().toISOString()
        });
        delegated = true;
        unlockTransition();
        directUserTouched = false;
        await pumpDirectNav().catch(() => null);
        return true;
      } finally {
        if (!delegated) unlockTransitionLater();
      }
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "直行失敗", { kind, message: error?.message || String(error) });
      return false;
    }
  }

  function openAnswerDirect(item) {
    return openCourseFeatureDirect(item, "questionnaires");
  }

  function openAssignmentDirect(item) {
    return openCourseFeatureDirect(item, "assignments");
  }

  function openTestDirect(item) {
    return openCourseFeatureDirect(item, "tests");
  }

  async function openCourseDirect(courseName) {
    const clean = String(courseName || "").replace(/[\s　]+/g, " ").trim();
    if (!clean || namespace.utils?.isGenericCourseLabel?.(clean)) return false;
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) return false;
      const currentCourse = namespace.scanner?.getCourseContext?.() || "";
      if (currentCourse && normalizeCourseName(currentCourse) === normalizeCourseName(clean)) return true;
      await writeDirectState({
        active: true,
        kind: "course",
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
        tabToken: tabToken(),
        entryId: "",
        title: "",
        normTitle: "",
        course: clean,
        phase: "to-profile",
        attempts: 0,
        deadline: Date.now() + DIRECT_DEADLINE_MS,
        startedAt: new Date().toISOString()
      });
      directUserTouched = false;
      await pumpDirectNav().catch(() => null);
      return true;
    } catch (_error) {
      return false;
    }
  }

  namespace.updateWizard = { start, stop, resume, openAnswerDirect, openAssignmentDirect, openTestDirect, openCourseDirect };

  // 資料一括DL。選択科目を巡回し、行→詳細→添付確認→ファイルDLを順次実行する。
  const DL_ID = "unipa-material-download";
  let dlCancelled = false;
  let dlExpired = false;

  function renderDlPanel(message, done = false, count = 0) {
    document.getElementById(DL_ID)?.remove();
    const root = el("aside", `unipa-update-wizard${done ? " is-complete" : ""}`);
    root.id = DL_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "status");
    const body = el("div", "unipa-update-wizard__body");
    body.append(el("strong", "", done ? `資料DL完了（${count}件）` : "資料DL中"), el("p", "", message));
    const actions = el("div", "unipa-update-wizard__actions");
    if (done) {
      actions.append(button("閉じる", "unipa-update-wizard__button", () => root.remove()));
      window.setTimeout(() => { try { root.remove(); } catch (_error) {} }, 3000);
    } else {
      actions.append(button("中止", "unipa-update-wizard__button", () => {
        dlCancelled = true;
        writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded: 0, updatedAt: new Date().toISOString() });
      }));
    }
    root.append(body, actions);
    document.body.append(root);
  }

  function cancelDownload() {
    dlCancelled = true;
    writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded: 0, updatedAt: new Date().toISOString() });
  }

  // DL実行状態。遷移で文脈が死ぬためstorageに保持し、再読込後に再開する。
  const DL_POLL_MS = 100;
  let dlRunning = false;

  async function readDlState() {
    try {
      const key = namespace.constants.storageKeys.materialDownload;
      const result = await namespace.storage.read(key);
      return result?.[key] || null;
    } catch (_error) {
      return null;
    }
  }

  async function writeDlState(value) {
    try {
      const key = namespace.constants.storageKeys.materialDownload;
      await namespace.storage.write({ [key]: value });
    } catch (_error) {}
  }

  async function downloadMaterials(courses, options = {}) {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    const list = (courses || []).map((name) => String(name || "").trim()).filter(Boolean);
    const groupFilter = Array.isArray(options.groups) ? options.groups.map((name) => String(name || "")) : null;
    const materialFilter = Array.isArray(options.materials) ? options.materials.map((name) => String(name || "")) : null;
    // 空指定=現在の一覧のみ処理する（一覧内ボタン用）。科目移動は行わない。
    const targets = list.length ? list : [null];
    if (!list.length) {
      const rowsNow = document.querySelectorAll("td.colSizeTitle a").length;
      if (!rowsNow) return { ok: false, reason: "not-material-list" };
    }
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) return { ok: false, reason: "wizard実行中" };
    } catch (_error) {}
    if (dlRunning) return { ok: false, reason: "実行中" };
    await writeDlState({
      active: true,
      tabToken: tabToken(),
      targets,
      courseIndex: 0,
      done: [],
      downloaded: 0,
      groupFilter,
      materialFilter,
      updatedAt: new Date().toISOString()
    });
    debug("DL開始", { targets });
    return runDlLoop();
  }

  async function resumeDownload() {
    if (dlRunning) return;
    const st = await readDlState();
    if (!st?.active || st.tabToken !== tabToken()) return;
    if (Date.now() - Date.parse(st.updatedAt || "") > DL_STATE_TTL_MS) {
      await writeDlState({ ...(st || {}), active: false, updatedAt: new Date().toISOString() });
      return;
    }
    try {
      const running = await readState().catch(() => null);
      if (running?.active && running.tabToken === tabToken()) return;
    } catch (_error) {}
    namespace.utils.debugLog?.("course-crawl", "DL再開", { done: (st.done || []).length });
    return runDlLoop();
  }

  async function runDlLoop() {
    const debug = (message, extra) => namespace.utils.debugLog?.("course-crawl", message, extra);
    if (dlRunning) return { ok: false, reason: "実行中" };
    if (!lockTransition()) return { ok: false, reason: "遷移中" };
    dlRunning = true;
    dlCancelled = false;
    dlExpired = false;
    markActiveFlag();
    const persist = async (patch) => {
      const st = await readDlState();
      if (!st || st.tabToken !== tabToken()) return null;
      const next = { ...st, ...patch, updatedAt: new Date().toISOString() };
      await writeDlState(next);
      return next;
    };
    let downloaded = 0;
    try {
      let st = await readDlState();
      if (!st?.active || st.tabToken !== tabToken()) {
        dlRunning = false;
        unlockTransitionLater();
        return { ok: false, reason: "no-state" };
      }
      const targets = Array.isArray(st.targets) && st.targets.length ? st.targets : [null];
      let courseIndex = Number(st.courseIndex || 0);
      const groupFilter = st.groupFilter || null;
      const materialFilter = st.materialFilter || null;
      downloaded = Number(st.downloaded || 0);
      const safeClick = namespace.utils.safeClick;
      const clean = (value) => namespace.scanner.cleanCourseLabel
        ? normalizeCourseName(namespace.scanner.cleanCourseLabel(value))
        : normalizeCourseName(value);
      const gotoCourse = async (course) => {
        const want = normalizeCourseName(course);
        const current = namespace.scanner.getCourseContext?.() || "";
        if (current && normalizeCourseName(current) === want) return true;
        const route = namespace.pageContext?.detectPageType?.() || "unknown";
        if (route !== "profile") {
          // 他画面からは一度ホームへ戻り、カードボタン (addSubmitParam) でクラスプロファイルへ。
          if (route !== "portal") {
            const via = await namespace.pageContext?.activateRoute?.("portal");
            if (!via?.ok) return false;
            await sleep(500);
          }
          const control = namespace.pageContext?.findControlByText?.(["クラスプロファイル", "クラスプロファイルトップ"], document, { preferFuncFormSubmit: true });
          if (control) {
            safeClick(control);
            await sleep(500);
          } else {
            const via = await namespace.pageContext?.activateRoute?.("profile");
            if (!via?.ok) return false;
            await sleep(500);
          }
        }
        for (let i = 0; i < 32; i += 1) {
          if (dlCancelled) return false;
          const anchors = Array.from(document.querySelectorAll("#funcLeftContent a"))
            .filter((node) => !node.closest("[data-unipa-extension='true']"));
          if (anchors.length) {
            const anchor = anchors.find((node) => clean(node.textContent) === want)
              || anchors.find((node) => clean(node.textContent).includes(want) || want.includes(clean(node.textContent)));
            if (anchor) {
              safeClick(anchor);
              for (let j = 0; j < 32; j += 1) {
                await sleep(DL_POLL_MS);
                const now = namespace.scanner.getCourseContext?.() || "";
                if (now && normalizeCourseName(now) === want) return true;
              }
              return false;
            }
          }
          await sleep(DL_POLL_MS);
        }
        return false;
      };
      const findTextButton = (label) => Array.from(document.querySelectorAll("button"))
        .filter((node) => !node.closest("[data-unipa-extension='true']"))
        .find((node) => String(node.textContent || "").trim() === label)
        || Array.from(document.querySelectorAll("button"))
          .filter((node) => !node.closest("[data-unipa-extension='true']"))
          .find((node) => String(node.textContent || "").replace(/[\s　]+/g, " ").includes(label)) || null;
      const isShown = (node) => {
        try {
          return getComputedStyle(node).display !== "none";
        } catch (_error) {
          return node.style?.display !== "none";
        }
      };
      for (; courseIndex < targets.length; courseIndex += 1) {
        const course = targets[courseIndex];
        if (dlCancelled) break;
        const bodyNow = String(document.body?.innerText || "");
        if (/別の画面で操作/.test(bodyNow)) {
          debug("DL中止", { reason: "操作無効画面" });
          break;
        }
        if (/自動的にログアウト/.test(bodyNow)) {
          debug("DL中止", { reason: "セッション切れ" });
          renderDlPanel("セッション切れ画面のため中断。この画面を閉じて再ログインしてください。", true, downloaded);
          dlExpired = true;
          dlCancelled = true;
          break;
        }
        if (course) {
          renderDlPanel(`「${course}」へ移動中…`);
          if (!await gotoCourse(course)) {
            debug("DLskip", { course, reason: "科目移動失敗" });
            renderDlPanel(`「${course}」へ移動失敗。次科目へ…`);
            await sleep(600);
            await persist({ courseIndex: courseIndex + 1, downloaded });
            continue;
          }
        } else {
          renderDlPanel("この一覧を処理中…");
        }
        let preRows = Array.from(document.querySelectorAll("td.colSizeTitle a")).filter((node) => !node.closest("[data-unipa-extension='true']"));
        if (!preRows.length) {
          const matButton = findTextButton("授業資料");
          if (!matButton) {
            debug("DLskip", { course, reason: "授業資料ボタンなし" });
            renderDlPanel(`「${course}」に授業資料ボタンなし。次科目へ…`);
            await sleep(600);
            await persist({ courseIndex: courseIndex + 1, downloaded });
            continue;
          }
          safeClick(matButton);
        }
        let rows = [];
        for (let i = 0; i < 32; i += 1) {
          await sleep(DL_POLL_MS);
          rows = Array.from(document.querySelectorAll("td.colSizeTitle a")).filter((node) => !node.closest("[data-unipa-extension='true']"));
          if (rows.length) break;
        }
        debug("DL行", { course, rows: rows.length });
        const rowGroup = (link) => String(link.closest("tr")?.querySelector("td:first-child")?.textContent || "").replace(/[\s　]+/g, " ").trim() || "未分類";
        const rowTitleOf = (link) => String(link.textContent || "").replace(/[\s　]+/g, " ").trim();
        const isWanted = (link) => {
          if (materialFilter) return materialFilter.includes(rowTitleOf(link));
          return !groupFilter || groupFilter.includes(rowGroup(link));
        };
        const doneTitles = new Set((await readDlState())?.done || []);
        const failedTitles = new Map();
        const syncToList = async () => {
          for (let i = 0; i < 32; i += 1) {
            await sleep(DL_POLL_MS);
            if (document.querySelectorAll("td.colSizeTitle a").length) return true;
          }
          const back = findTextButton("授業資料");
          if (back) {
            safeClick(back);
            for (let i = 0; i < 32; i += 1) {
              await sleep(DL_POLL_MS);
              if (document.querySelectorAll("td.colSizeTitle a").length) return true;
            }
          }
          if (course && await gotoCourse(course)) {
            const matButton = findTextButton("授業資料");
            if (matButton) {
              safeClick(matButton);
              for (let i = 0; i < 32; i += 1) {
                await sleep(DL_POLL_MS);
                if (document.querySelectorAll("td.colSizeTitle a").length) return true;
              }
            }
          }
          return false;
        };
        let guard = 0;
        while (guard++ < 60) {
          if (dlCancelled) break;
          const innerBody = String(document.body?.innerText || "");
          if (/別の画面で操作|自動的にログアウト/.test(innerBody)) {
            debug("DL中止", { reason: "エラー画面" });
            dlCancelled = true;
            break;
          }
          const live = Array.from(document.querySelectorAll("td.colSizeTitle a")).filter((node) => !node.closest("[data-unipa-extension='true']"));
          const rowLink = live.find((node) => isWanted(node) && !doneTitles.has(rowTitleOf(node)) && (failedTitles.get(rowTitleOf(node)) || 0) < 2) || null;
          if (!rowLink) {
            if (!live.length) {
              debug("DL再同期", { course });
              if (!await syncToList()) {
                debug("DLskip", { course, reason: "一覧復帰失敗" });
                break;
              }
              continue;
            }
            debug("DL残判定", {
              course,
              live: live.map((node) => rowTitleOf(node).slice(0, 30)),
              done: Array.from(doneTitles).map((title) => String(title).slice(0, 30))
            });
            break;
          }
          const wantTitle = rowTitleOf(rowLink);
          const rowTitle = wantTitle.slice(0, 40);
          renderDlPanel(`「${course || "この一覧"}」 済${doneTitles.size} ${rowTitle}`);
          try {
            safeClick(rowLink);
          } catch (_error) {
            failedTitles.set(wantTitle, (failedTitles.get(wantTitle) || 0) + 1);
            continue;
          }
          let attach = null;
          for (let i = 0; i < 32; i += 1) {
            await sleep(DL_POLL_MS);
            attach = findTextButton("添付資料を確認");
            if (attach) break;
          }
          if (!attach) {
            debug("DLskip", { course, rowTitle, reason: "添付なし" });
            doneTitles.add(wantTitle);
            await persist({ done: Array.from(doneTitles), downloaded });
          } else {
            safeClick(attach);
            const findFileDialog = () => {
              const dialogs = Array.from(document.querySelectorAll(".ui-dialog"))
                .filter((dialog) => /ファイル一覧/.test(dialog.textContent || ""));
              return dialogs.find(isShown) || dialogs[0] || null;
            };
            let fileDialog = null;
            for (let i = 0; i < 32; i += 1) {
              await sleep(DL_POLL_MS);
              fileDialog = findFileDialog();
              if (fileDialog) break;
            }
            let files = [];
            if (fileDialog) {
              for (let i = 0; i < 32; i += 1) {
                files = Array.from(fileDialog.querySelectorAll(".fileListArea .tableDownloadRow button")).filter((node) =>
                  !node.closest(".dispNone") && !node.classList.contains("dispNone") && node.querySelector(".fa-download"));
                if (files.length) break;
                await sleep(DL_POLL_MS);
              }
            }
            if (files.length) {
              try {
                await chrome.runtime?.sendMessage?.({
                  type: namespace.constants.messages.materialDlExpect || "UNIPA_MATERIAL_DL_EXPECT",
                  materialTitle: wantTitle,
                  courseName: course || "",
                  totalFiles: files.length
                });
              } catch (_error) {}
            }
            for (const file of files) {
              if (dlCancelled) break;
              file.click();
              downloaded += 1;
              await persist({ done: Array.from(doneTitles), downloaded });
              await sleep(2000);
            }
            debug("DL取得", { course, rowTitle, files: files.length });
            if (fileDialog) {
              const closer = fileDialog.querySelector(".ui-dialog-titlebar-close");
              if (closer) safeClick(closer);
              for (let i = 0; i < 8; i += 1) {
                await sleep(DL_POLL_MS);
                if (!isShown(fileDialog)) break;
              }
              if (isShown(fileDialog)) {
                debug("DL注意", { course, rowTitle, reason: "ダイアログ残留" });
              }
            }
            // 残留オーバーレイは次行の押下を塞ぐため除去する
            Array.from(document.querySelectorAll(".ui-widget-overlay"))
              .filter((overlay) => {
                if (getComputedStyle(overlay).display === "none") return false;
                return !Array.from(document.querySelectorAll(".ui-dialog")).some((dialog) => {
                  try {
                    return getComputedStyle(dialog).display !== "none";
                  } catch (_error) {
                    return false;
                  }
                });
              })
              .forEach((overlay) => overlay.remove());
            doneTitles.add(wantTitle);
            await persist({ done: Array.from(doneTitles), downloaded });
          }
          // 詳細にいるため即時で一覧へ戻す。既に戻っている場合のみ待機を省略する。
          let listed = document.querySelectorAll("td.colSizeTitle a").length > 0;
          if (!listed) {
            const back = findTextButton("授業資料");
            if (back) {
              safeClick(back);
              for (let i = 0; i < 40; i += 1) {
                await sleep(DL_POLL_MS);
                if (document.querySelectorAll("td.colSizeTitle a").length) {
                  listed = true;
                  break;
                }
              }
            }
          }
          if (!listed) debug("DL注意", { course, rowTitle, reason: "一覧復帰は次周回の再同期に委任" });
        }
        debug("DL科目完了", { course, done: doneTitles.size });
        await persist({ courseIndex: courseIndex + 1, downloaded, done: [] });
      }
      if (!dlExpired) renderDlPanel(dlCancelled ? "中止しました。" : `完了。${downloaded}件をダウンロードしました。`, true, downloaded);
      debug("DL完了", { downloaded, cancelled: dlCancelled });
      await writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded, updatedAt: new Date().toISOString() });
      return { ok: true, downloaded, cancelled: dlCancelled };
    } catch (error) {
      namespace.utils.debugLog?.("course-crawl", "DL失敗", { message: error?.message || String(error) });
      renderDlPanel("失敗しました。", true, downloaded);
      await writeDlState({ active: false, tabToken: tabToken(), targets: [], courseIndex: 0, done: [], downloaded, updatedAt: new Date().toISOString() });
      return { ok: false, reason: "exception" };
    } finally {
      dlRunning = false;
      clearActiveFlag();
      unlockTransitionLater();
      try {
        chrome.runtime?.sendMessage?.({ type: namespace.constants.messages.materialDlClear || "UNIPA_MATERIAL_DL_CLEAR" })?.catch?.(() => null);
      } catch (_error) {}
    }
  }

  namespace.updateWizard.downloadMaterials = downloadMaterials;
  namespace.updateWizard.resumeDownload = resumeDownload;
  namespace.updateWizard.cancelDownload = cancelDownload;
  globalThis.UnipaExt = namespace;
})();
