(function () {
  const namespace = globalThis.UnipaExt || {};
  const constants = namespace.constants || {};
  const storage = namespace.storage || {};
  const utils = namespace.utils || {};
  const DOM = namespace.selectors?.DOM || {};

  const GUIDE_ID = "unipa-onboarding-guide";
  const TOUR_ID = "unipa-onboarding-tour";
  const HIGHLIGHT_CLASS = "unipa-tour-highlight";
  const WELCOME_URL = "src/welcome/welcome.html?mode=setup";

  let activeCallbacks = {};
  let currentTourIndex = 0;
  let activeTourSteps = [];
  let highlightedElement = null;
  let lastAppliedMessage = "";

  const el = utils.el || ((tag, className, textContent) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
  });

  function makeButton(text, className, handler) {
    const node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      handler(event);
    });
    return node;
  }

  function storageKeys() {
    return constants.storageKeys || {};
  }

  function currentVersion() {
    return utils.getManifestVersion?.() || "";
  }

  function isPortalPage() {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    return route === "portal";
  }

  function clearHighlight() {
    if (highlightedElement) {
      highlightedElement.classList.remove(HIGHLIGHT_CLASS);
      highlightedElement = null;
    }
    document.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((node) => node.classList.remove(HIGHLIGHT_CLASS));
  }

  function removeGuide() {
    document.getElementById(GUIDE_ID)?.remove();
  }

  function removeTour() {
    clearHighlight();
    document.getElementById(TOUR_ID)?.remove();
  }

  function findInsertAnchor() {
    const dashId = constants.PANEL_ID ? `#${constants.PANEL_ID}` : "";
    const dashboard = document.querySelector(DOM.dashboardPanel || dashId || "#unipa-learning-dashboard");
    if (dashboard && dashboard.parentElement) return { node: dashboard, where: "beforebegin" };
    const tabs = document.querySelector(DOM.portalTabsContainer || "#portalSupport .ui-tabs");
    if (tabs && tabs.parentElement) return { node: tabs, where: "beforebegin" };
    const main = document.querySelector("#portalSupport, #portalMain, #portalLessonList");
    if (main && main.parentElement) return { node: main, where: "beforebegin" };
    return null;
  }

  function mountGuideNode(node) {
    removeGuide();
    const anchor = findInsertAnchor();
    if (anchor) {
      anchor.node.insertAdjacentElement(anchor.where, node);
      return;
    }
    document.body?.prepend(node);
  }

  function guessActivePresetId(settings) {
    const presets = constants.presets || {};
    if (!settings) return "standard";
    if (settings.dashboardEnabled === false && settings.autosaveEnabled === false) return "appearance";
    if (
      settings.dashboardEnabled === true &&
      settings.dashboardShowAttendance === presets.full?.dashboardShowAttendance &&
      settings.autoLoginClickEnabled === presets.full?.autoLoginClickEnabled
    ) {
      return "full";
    }
    if (settings.dashboardEnabled === true) return "standard";
    return "";
  }

  async function applyPresetChoice(presetId) {
    const keys = storageKeys();
    const nextSettings = await storage.applyPreset?.(presetId);
    if (!nextSettings) return;
    const now = new Date().toISOString();
    await storage.write({
      [keys.onboardingCompleted || "ksmappyon.onboarding.completed"]: {
        presetId,
        completedAt: now,
        version: currentVersion()
      },
      [keys.presetMigrationState || "ksmappyon.preset.migration"]: {
        status: "migrated",
        presetId,
        decidedAt: now
      }
    });
    const entry = (constants.presetCatalog || []).find((item) => item.id === presetId);
    lastAppliedMessage = `「${entry?.label || presetId}」を適用しました。いつでも設定から変更できます。`;
    await storage.sendMessage?.({ type: constants.messages?.settingsChanged || "UNIPA_SETTINGS_CHANGED" }).catch(() => null);
    await activeCallbacks.onSettingsApplied?.(nextSettings);
  }

  async function dismissGuide(decisionMode, keptExisting = false) {
    const keys = storageKeys();
    const now = new Date().toISOString();
    const updates = {
      [keys.presetMigrationState || "ksmappyon.preset.migration"]: {
        status: "dismissed",
        keptExisting,
        decidedAt: now
      }
    };
    if (decisionMode === "setup") {
      updates[keys.onboardingCompleted || "ksmappyon.onboarding.completed"] = {
        presetId: "standard",
        completedAt: now,
        version: currentVersion()
      };
    }
    await storage.write(updates);
    lastAppliedMessage = "";
    removeGuide();
  }

  function renderAppliedBanner(message) {
    const root = el("section", "unipa-onboarding-guide is-applied");
    root.id = GUIDE_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("aria-label", "設定切り替え完了");

    const card = el("div", "unipa-onboarding-guide__card");
    const header = el("div", "unipa-onboarding-guide__header");
    header.append(el("span", "unipa-onboarding-guide__badge", "k-smappyon"), el("strong", "", "使い方を切り替えました"));
    const body = el("p", "unipa-onboarding-guide__body", message);
    const actions = el("div", "unipa-onboarding-guide__actions");
    actions.append(
      makeButton("1分ツアーを見る", "unipa-button is-primary", () => {
        removeGuide();
        lastAppliedMessage = "";
        startTour(0);
      }),
      makeButton("閉じる", "unipa-button", () => {
        lastAppliedMessage = "";
        removeGuide();
      })
    );
    card.append(header, body, actions);
    root.append(card);
    mountGuideNode(root);
  }

  function renderGuideCard(decision, settings) {
    const isMigrate = decision.mode === "migrate";
    const activeId = guessActivePresetId(settings);
    const catalog = constants.presetCatalog || [];

    const root = el("section", `unipa-onboarding-guide${isMigrate ? " is-migrate" : " is-setup"}`);
    root.id = GUIDE_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("aria-label", isMigrate ? "初期設定の移行案内" : "初回案内");

    const card = el("div", "unipa-onboarding-guide__card");
    const header = el("div", "unipa-onboarding-guide__header");
    header.append(
      el("span", "unipa-onboarding-guide__badge", "k-smappyon"),
      el(
        "strong",
        "unipa-onboarding-guide__title",
        isMigrate
          ? "初期設定を見直しました（あなたの現在の設定はそのままです）"
          : "k-smappyon へようこそ（標準: 課題・締切をまとめる）"
      )
    );

    const descText = isMigrate
      ? (decision.isLegacyPreset
          ? "現在は旧配布設定（ダッシュボードOFF・モダンUI OFF等）のまま保持しています。黙って上書きしないため、お好みの使い方に切り替えるか、今の設定のまま続けるか選べます。"
          : "既存の設定はそのまま保持しています。3つの基本プリセットへ切り替えるか、今の設定のまま続けられます。")
      : "ポータル上部に学習ダッシュボードを追加しました。自動ログインや自動巡回などの自動通信は標準OFFです。お好みでいつでも切り替えられます。";
    const body = el("p", "unipa-onboarding-guide__body", descText);

    const presetRow = el("div", "unipa-onboarding-guide__presets");
    catalog.forEach((item) => {
      const isActive = !isMigrate && item.id === activeId;
      const pill = makeButton("", `unipa-onboarding-guide__pill${isActive ? " is-active" : ""}`, () => {
        applyPresetChoice(item.id);
      });
      pill.dataset.presetId = item.id;
      const top = el("span", "unipa-onboarding-guide__pill-title", item.label);
      const sub = el("small", "unipa-onboarding-guide__pill-badge", item.id === "standard" ? "おすすめ標準" : item.badge);
      pill.append(top, sub);
      presetRow.append(pill);
    });

    const actions = el("div", "unipa-onboarding-guide__actions");
    if (isMigrate) {
      actions.append(
        makeButton("新しい標準に切り替える", "unipa-button is-primary", () => applyPresetChoice("standard")),
        makeButton("今の設定のまま続ける", "unipa-button", () => dismissGuide("migrate", true)),
        makeButton("1分ツアーを見る", "unipa-button", () => startTour(0))
      );
    } else {
      actions.append(
        makeButton("1分ツアーを見る", "unipa-button is-primary", () => startTour(0)),
        makeButton("詳細セットアップを開く", "unipa-button", () => {
          try {
            window.open(chrome.runtime.getURL(WELCOME_URL), "_blank", "noopener");
          } catch (_error) {}
        }),
        makeButton("OK（閉じる）", "unipa-button", () => dismissGuide("setup", false))
      );
    }

    card.append(header, body, presetRow, actions);
    root.append(card);
    mountGuideNode(root);
  }

  function buildTourSteps() {
    const candidates = [
      {
        id: "dashboard",
        selector: DOM.dashboardPanel || "#unipa-learning-dashboard",
        title: "1. 学習ダッシュボード（k-smappyon 追加）",
        body: "未提出の課題とアンケートをポータル上部にまとめました。「k-smappyon 追加」の目印があり、折りたたみや非表示にもできます。"
      },
      {
        id: "courses",
        selector: "#portalLessonList .lessonTitle, #portalLessonList .lessonMain, #portalCont .lessonArea",
        title: "2. 科目カラーと件数バッジ",
        body: "授業ごとに自動で色分けされ、課題やアンケートの残り件数バッジが表示されます。"
      },
      {
        id: "settings",
        selector: `${DOM.settingsButton || "#unipa-ksmappyon-settings-button"}, #headerForm nav`,
        title: "3. 設定のカスタマイズ",
        body: "ヘッダー右上の「pyon」ボタンや拡張機能アイコンから、テーマ・背景・各項目の表示ON/OFFをいつでも変更できます。"
      },
      {
        id: "portal",
        selector: "#portalSupport, #portalMain, #portalLessonList",
        title: "4. 公式ポータルはそのまま使えます",
        body: "下の公式メニューは元のまま利用できます。自動ログインや自動巡回などの自動通信は標準OFFなので安心です。"
      }
    ];
    const resolved = candidates
      .map((step) => ({ ...step, target: document.querySelector(step.selector) }))
      .filter((step) => Boolean(step.target));
    return resolved.length ? resolved : [{ ...candidates[candidates.length - 1], target: document.body }];
  }

  async function finishTour(completed) {
    const keys = storageKeys();
    const now = new Date().toISOString();
    removeTour();
    const updates = {
      [keys.onboardingTourState || "ksmappyon.onboarding.tour"]: {
        active: false,
        completed: Boolean(completed),
        completedAt: now
      }
    };
    const existing = await storage.read([keys.onboardingCompleted || "ksmappyon.onboarding.completed"]);
    if (!existing?.[keys.onboardingCompleted || "ksmappyon.onboarding.completed"]) {
      updates[keys.onboardingCompleted || "ksmappyon.onboarding.completed"] = {
        presetId: "standard",
        completedAt: now,
        version: currentVersion()
      };
    }
    await storage.write(updates);
  }

  function renderTourStep(index) {
    if (!activeTourSteps.length) activeTourSteps = buildTourSteps();
    currentTourIndex = Math.max(0, Math.min(index, activeTourSteps.length - 1));
    const step = activeTourSteps[currentTourIndex];
    const total = activeTourSteps.length;

    clearHighlight();
    if (step.target && step.target !== document.body) {
      step.target.classList.add(HIGHLIGHT_CLASS);
      highlightedElement = step.target;
      try {
        step.target.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (_error) {}
    }

    document.getElementById(TOUR_ID)?.remove();
    const tour = el("aside", "unipa-onboarding-tour");
    tour.id = TOUR_ID;
    tour.dataset.unipaExtension = "true";
    tour.setAttribute("role", "dialog");
    tour.setAttribute("aria-label", "k-smappyon 初回ツアー");

    const card = el("div", "unipa-onboarding-tour__card");
    const top = el("div", "unipa-onboarding-tour__top");
    top.append(
      el("span", "unipa-onboarding-tour__counter", `初回ツアー ${currentTourIndex + 1} / ${total}`),
      makeButton("スキップ", "unipa-onboarding-tour__close", () => finishTour(false))
    );
    const title = el("h3", "unipa-onboarding-tour__title", step.title);
    const body = el("p", "unipa-onboarding-tour__body", step.body);

    const actions = el("div", "unipa-onboarding-tour__actions");
    if (currentTourIndex > 0) {
      actions.append(makeButton("戻る", "unipa-button", () => renderTourStep(currentTourIndex - 1)));
    }
    if (currentTourIndex < total - 1) {
      actions.append(makeButton("次へ", "unipa-button is-primary", () => renderTourStep(currentTourIndex + 1)));
    } else {
      actions.append(makeButton("完了する", "unipa-button is-primary", () => finishTour(true)));
    }

    card.append(top, title, body, actions);
    tour.append(card);
    document.body?.append(tour);
  }

  async function startTour(stepIndex = 0) {
    activeTourSteps = buildTourSteps();
    const keys = storageKeys();
    await storage.write({
      [keys.onboardingTourState || "ksmappyon.onboarding.tour"]: {
        active: true,
        step: stepIndex,
        startedAt: new Date().toISOString()
      }
    }).catch(() => null);
    renderTourStep(stepIndex);
  }

  let running = false;
  let tourStartTimer = null;

  async function start(settings, callbacks = {}) {
    activeCallbacks = callbacks || activeCallbacks;
    if (window.top !== window || !document.body) return;
    if (settings?.extensionEnabled === false || !isPortalPage()) {
      stop();
      return;
    }
    running = true;

    const keys = storageKeys();
    const bag = await storage.read?.([
      keys.settings || "unipa.settings",
      keys.onboardingCompleted || "ksmappyon.onboarding.completed",
      keys.presetMigrationState || "ksmappyon.preset.migration",
      keys.onboardingTourState || "ksmappyon.onboarding.tour"
    ]);
    if (!running) return;
    const stored = bag?.[keys.settings || "unipa.settings"] || null;
    const onboardingCompleted = bag?.[keys.onboardingCompleted || "ksmappyon.onboarding.completed"] || null;
    const migrationState = bag?.[keys.presetMigrationState || "ksmappyon.preset.migration"] || null;
    const tourState = bag?.[keys.onboardingTourState || "ksmappyon.onboarding.tour"] || null;

    if (lastAppliedMessage) {
      renderAppliedBanner(lastAppliedMessage);
    } else {
      const decision = utils.decideOnboardingMode?.({ stored, onboardingCompleted, migrationState }) || { mode: "none" };
      if (decision.mode === "migrate" || decision.mode === "setup") {
        renderGuideCard(decision, settings);
      } else {
        removeGuide();
      }
    }

    if (tourState?.active === true) {
      // ダッシュボードや科目色の描画直後に対象をハイライトするため少し待ってからツアー開始
      clearTimeout(tourStartTimer);
      tourStartTimer = setTimeout(() => {
        tourStartTimer = null;
        if (running && document.body) {
          activeTourSteps = buildTourSteps();
          renderTourStep(Number(tourState.step) || 0);
        }
      }, 250);
    } else {
      removeTour();
    }
  }

  function stop() {
    running = false;
    clearTimeout(tourStartTimer);
    tourStartTimer = null;
    lastAppliedMessage = "";
    removeGuide();
    removeTour();
  }

  namespace.onboardingGuide = { start, stop, startTour };
  globalThis.UnipaExt = namespace;
})();
