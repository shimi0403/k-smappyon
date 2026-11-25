(function () {
  const namespace = globalThis.UnipaExt || {};

  // 標準プリセット（「課題・締切をまとめる」）。
  // ダッシュボード（コンパクト）・モダンUI・クラスプロファイル左パネル自動展開を有効にしつつ、
  // 自動遷移・自動ログインや勝手な見た目改変は既定OFFにして安全性を保つ。
  const STANDARD_SETTINGS = {
    extensionEnabled: true,
    autosaveEnabled: true,
    autosaveInterval: 300,
    outageAutoSubmitEnabled: true,
    externalLinkNewTabEnabled: true,
    dashboardEnabled: true,
    dashboardShowTasks: true,
    dashboardShowQuestionnaires: true,
    dashboardShowTests: true,
    dashboardShowAttendance: false,
    dashboardShowSubmitted: true,
    questionnaireCharacterCountEnabled: true,
    stopQuestionnaireTimer: false,
    syllabusSearchToolsEnabled: true,
    syllabusSearchSoundEnabled: false,
    autoQuestionnaireRefreshMode: "off",
    profileQuestionnaireCheckAll: false,
    attendanceMinimumRate: 67,
    defaultClassSessions: 15,
    cleanupDays: 7,
    showProjectButton: true,
    showCourseLearningButton: true,
    showLearningStatusButton: true,
    showCourseEvaluationAnswerButton: true,
    showCourseEvaluationResultsButton: true,
    showClickerButton: true,
    showSyllabusButton: true,
    showClassProfileButton: true,
    showTestButton: true,
    showQuestionnaireButton: true,
    showQuestionAnswerButton: true,
    showAssignmentButton: true,
    showMaterialsButton: true,
    showMyScheduleAdd: true,
    showLessonMemo: true,
    showTopMenuContainer: true,
    showTopMenuCommon: true,
    showTopMenuAcademic: true,
    showTopMenuRegistration: true,
    showTopMenuAttendance: true,
    showTopMenuCareer: true,
    topMenuRefineEnabled: true,
    materialBulkDownloadEnabled: true,
    showHeaderActionButtons: true,
    replaceHeaderLogoEnabled: false,
    hideHeaderPersonalInfo: false,
    hideFooterEnabled: false,
    hideMonthScheduleTabEnabled: false,
    autoLoginClickEnabled: false,
    autoReturnOnSessionTimeoutEnabled: true,
    closeStaleLoginTabsEnabled: false,
    showLegacyDeadlinePanel: true,
    portalConsolidationEnabled: false,
    portalCleanupEnabled: false,
    portalLessonBoxEnabled: true,
    portalLessonColumns: 3,
    portalLessonButtonIconsEnabled: true,
    portalLessonCardAssistEnabled: true,
    courseColorCodingEnabled: true,
    profileCountBadgeEnabled: true,
    classProfileRefineEnabled: true,
    classProfileAutoExpandEnabled: true,
    classProfileSidebarFontSize: 14,
    monospaceFontEnabled: false,
    themeMode: "system",
    customThemeEnabled: false,
    customThemePreset: "matcha",
    customThemeBg: "#f3f6f1",
    customThemeSurface: "#ffffff",
    customThemeText: "#1c261d",
    customThemeAccent: "#2f6f4e",
    customBgEnabled: false,
    customBgAutoThemeEnabled: false,
    customBgOverlayOpacity: 35,
    customBgBlur: 0,
    customBgPanelOpacity: 88,
    customBgPositionX: 50,
    customBgPositionY: 50,
    lockOfficialSettings: false,
    debugLoggingEnabled: false
  };

  const customThemePresets = [
    { id: "matcha", label: "抹茶", bg: "#f3f6f1", surface: "#ffffff", text: "#1c261d", accent: "#2f6f4e" },
    { id: "sakura", label: "桜", bg: "#fbf4f6", surface: "#ffffff", text: "#2d1b22", accent: "#b83b66" },
    { id: "navy", label: "ネイビー", bg: "#0e1525", surface: "#182238", text: "#e6ecf8", accent: "#5aa9ff" },
    { id: "mono", label: "モノクロ", bg: "#f4f4f5", surface: "#ffffff", text: "#18181b", accent: "#27272a" },
    { id: "midnight", label: "ミッドナイト", bg: "#14111d", surface: "#1f1a2e", text: "#ece8f6", accent: "#a78bfa" }
  ];

  // 初回導入・移行カードで選べる3プリセット。
  const presets = {
    appearance: {
      ...STANDARD_SETTINGS,
      dashboardEnabled: false,
      portalLessonBoxEnabled: false,
      portalLessonButtonIconsEnabled: false,
      portalLessonCardAssistEnabled: false,
      autosaveEnabled: false,
      outageAutoSubmitEnabled: false,
      questionnaireCharacterCountEnabled: false,
      syllabusSearchToolsEnabled: false,
      materialBulkDownloadEnabled: false,
      externalLinkNewTabEnabled: false,
      autoReturnOnSessionTimeoutEnabled: false,
      classProfileRefineEnabled: false,
      classProfileAutoExpandEnabled: false
    },
    standard: {
      ...STANDARD_SETTINGS
    },
    full: {
      ...STANDARD_SETTINGS,
      dashboardShowAttendance: true,
      classProfileAutoExpandEnabled: true,
      stopQuestionnaireTimer: true,
      autoLoginClickEnabled: true,
      closeStaleLoginTabsEnabled: true
    }
  };

  const presetCatalog = [
    {
      id: "appearance",
      label: "見た目だけ",
      badge: "最小構成",
      summary: "公式の並びを保ったまま、配色と科目カラー・件数バッジだけを整えます。",
      highlights: ["ダークモード・フラット配色対応", "授業カード・曜日別の科目カラー", "課題ダッシュボードや自動操作はOFF"]
    },
    {
      id: "standard",
      label: "課題・締切をまとめる",
      badge: "おすすめ・標準",
      summary: "ポータル上部に学習ダッシュボードを足し、入力の下書き保護や授業補助を使います。",
      highlights: ["学習ダッシュボードをON", "下書き自動保存・文字数カウントON", "自動ログイン・自動巡回はOFF（左パネル自動展開ON）"]
    },
    {
      id: "full",
      label: "全部使う",
      badge: "フル機能",
      summary: "出欠までダッシュボードへ集約し、曜日自動展開や回答タイマー停止・自動ログインも有効にします。",
      highlights: ["出欠含む全タブ統合ダッシュボード", "クラスプロファイル曜日パネル自動展開", "回答タイマー停止・自動ログインON"]
    }
  ];

  namespace.constants = {
    presets,
    presetCatalog,
    customThemePresets,
    unipaHostnames: ["ksmapy.kokugakuin.ac.jp"],
    storageKeys: {
      autosaveEntries: "unipa.autosave.entries",
      settings: "unipa.settings",
      customBgImage: "unipa.custom.bg-image",
      pageState: "unipa.page.state",
      deadlineEntries: "unipa.deadline.entries",
      questionnaireEntries: "unipa.questionnaire.entries",
      testEntries: "unipa.test.entries",
      assignmentDetails: "unipa.assignment.details",
      attendanceEntries: "unipa.attendance.entries",
      courseServerCounts: "unipa.course.server-counts",
      materialDownload: "unipa.material.download",
      submittedCache: "submittedCache",
      hiddenPortalItems: "unipa.hidden.portal-items",
      outageQueue: "unipa.outage.queue",
      revertedTasks: "revertedTasks",
      questionnaireCourseMap: "unipa.questionnaire.course-map",
      profileCourseState: "unipa.profile.course-state",
      updateWizard: "unipa.update.wizard",
      directNav: "unipa.questionnaire.direct",
      onboardingCompleted: "ksmappyon.onboarding.completed",
      presetMigrationState: "ksmappyon.preset.migration",
      onboardingTourState: "ksmappyon.onboarding.tour",
      menuMap: "unipa.menu.map",
      updateNotice: "ksmappyon.update.notice",
      licenseState: "ksmappyon.license.state",
      autoRefreshSession: "ksmappyon.auto-refresh.session",
      syllabusTexts: "unipa.syllabus.texts"
    },
    defaults: { ...STANDARD_SETTINGS },
    // 「設定の固定」がONのあいだ 入力できなくするキー：公式の表示トグル一式。
    // 値そのものは変えない (ユーザーの選んだ表示はそのまま使われる)。
    lockedVisibleSettingKeys: [
      "showLegacyDeadlinePanel",
      "showTopMenuContainer",
      "showTopMenuCommon",
      "showTopMenuAcademic",
      "showTopMenuRegistration",
      "showTopMenuAttendance",
      "showTopMenuCareer",
      "showHeaderActionButtons",
      "showProjectButton",
      "showCourseLearningButton",
      "showLearningStatusButton",
      "showCourseEvaluationAnswerButton",
      "showCourseEvaluationResultsButton",
      "showClickerButton",
      "showSyllabusButton",
      "showClassProfileButton",
      "showTestButton",
      "showQuestionnaireButton",
      "showQuestionAnswerButton",
      "showAssignmentButton",
      "showMaterialsButton",
      "showMyScheduleAdd",
      "showLessonMemo",
      "hideHeaderPersonalInfo",
      "hideFooterEnabled",
      "hideMonthScheduleTabEnabled",
      "portalCleanupEnabled"
    ],

    messages: {
      pageSeen: "UNIPA_PAGE_SEEN",
      settingsChanged: "UNIPA_SETTINGS_CHANGED",
      clearLocalData: "UNIPA_CLEAR_LOCAL_DATA",
      navigateRoute: "UNIPA_NAVIGATE_ROUTE",
      keepalivePing: "UNIPA_KEEPALIVE_PING",
      materialDlExpect: "UNIPA_MATERIAL_DL_EXPECT",
      materialDlClear: "UNIPA_MATERIAL_DL_CLEAR",
      licenseVerify: "UNIPA_LICENSE_VERIFY",
      licenseDeactivate: "UNIPA_LICENSE_DEACTIVATE",
      licenseStatus: "UNIPA_LICENSE_STATUS"
    }
  };

  globalThis.UnipaExt = namespace;
})();
