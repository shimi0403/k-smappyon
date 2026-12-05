(function () {
  const namespace = globalThis.UnipaExt || {};

  const HEADING_SELECTORS = ["h1", "h2", ".page-title", ".title", "#title", "[role='heading']"];

  function isLikelyUnipaPage() {
    // ローカルの開発・テスト環境（file://, localhost, 127.0.0.1 等）での動作を完全にサポートする
    if (location.protocol === "file:" || 
        location.hostname === "localhost" || 
        location.hostname === "127.0.0.1" || 
        location.hostname.startsWith("192.168.")) {
      return true;
    }
    const host = location.hostname.toLowerCase();
    const unipaHosts = namespace.constants.unipaHostnames || [];
    // manifest.json で注入先ドメインを制限済みのため、ホスト名の完全一致のみで判定する。
    // 本文テキストによるフォールバックは "unipa" という文字列を含む任意のページ
    // （例: GitHub 上の unipa_ui_extension リポジトリ）で偽陽性を引き起こすため使用しない。
    return unipaHosts.some((unipaHost) => host === unipaHost.toLowerCase());
  }

  function getPageTitle() {
    for (const selector of HEADING_SELECTORS) {
      const element = document.querySelector(selector);
      const text = element && element.textContent ? element.textContent.trim() : "";
      if (text) {
        return text;
      }
    }

    return document.title || location.pathname || "UNIPAページ";
  }

  const DOM = {
    heading: HEADING_SELECTORS,
    signPortal: ".signPortal",
    textTitle: ".textTitle",
    textDate: ".textDate",
    lessonMain: ".lessonMain",
    lessonTitle: ".lessonTitle",
    uiDatalistItem: ".ui-datalist-item",
    lessonKeijiAreaP: ".lessonKeijiArea p",
    textFrom: ".textFrom",
    timerDisplay: "[id$='dispTestTime']",
    headerLogo: "#headerForm > header > a:first-child img",
    settingsOverlay: "#unipa-settings-overlay",
    updateNotice: "#unipa-update-notice",
    dashboardPanel: "#unipa-learning-dashboard",
    portalTabsContainer: "#portalSupport .ui-tabs",
    portalSupportTabLink: "#portalSupport .ui-tabs-nav a",
    portalContTabs: "#portalCont > .ui-tabs, #portalCont",
    portalContTabLink: "#portalCont > .ui-tabs > .ui-tabs-nav a, #portalCont .ui-tabs-nav a",
    portalMain: "#portalMain, #portalSupport",
    portalDeadlineTab: "[id='funcForm:j_idt176'], [id*='dispTab_1'], .dispUpdateDeadline",
    portalDeadlineRow: ".dispUpdateDeadline li, [id*='dispTab_1'] .ui-datalist-item",
    portalDate: "#portalDate",
    portalDateDisp: "#portalDate .dateDisp",
    portalSchedule2: "#portalSchedule2",
    portalLessonList: "#portalLessonList",
    lessonArea: ".lessonArea",
    lessonTeacherLink: ".lessonDetail a",
    lessonBtnArea: "#portalSchedule2 .lessonBtnArea, #portalLessonList .lessonBtnArea",
    lessonBtnControl: "#portalSchedule2 .lessonBtnArea button, #portalSchedule2 .lessonBtnArea a, #portalLessonList .lessonBtnArea button, #portalLessonList .lessonBtnArea a",
    cpFuncPanel: "a.cpFuncPanel",
    portalListItem: "#portalSupport li.ui-datalist-item",
    portalAllDayItem: "#portalSchedule1 .ourscheduleArea p, #portalSchedule1 .myscheduleArea .ui-datalist-item, #portalSchedule1 .myscheduleArea p",
    lessonKeijiArea: ".lessonKeijiArea",
    lessonKeijiItem: ".lessonKeijiArea p",
    lessonKeijiScanItem: ".lessonKeijiArea p, .lessonKeijiArea li",
    stateIcon: "dd.stateIcon",
    assignmentTable: "[id='funcForm:gakKdiTstList'], [id$='gakKdiTstList']",
    assignmentTableRow: "[id='funcForm:gakKdiTstList_data'] tr[data-ri], [id$='gakKdiTstList_data'] tr[data-ri]",
    testTable: "[id='funcForm:testList'], [id$='testList']",
    testTableRow: "[id='funcForm:testList_data'] tr[data-ri], [id$='testList_data'] tr[data-ri]",
    testStateTable: "[id$='testStateList']",
    testStateTableRow: "[id$='testStateList_data'] tr[data-ri]",
    enqHeaderGrid: ".enqHeaderGrid",
    courseTopArea: ".cpTopArea .cpTgtName",
    cpYobiArea: "#funcLeftContent .yobiContArea",
    topMenuContainer: "#mainMenu",
    topMenuMenubar: "#menu .ui-menubar",
    topMenuParentItem: "#menu .ui-menubar > .ui-menu-list > li",
    topMenuChildList: "#menu .ui-menu-child td > ul.ui-menu-list",
    topMenuItemLink: "#menu .ui-menu-child a.ui-menuitem-link",
    officialThemeTab: "[id='funcForm:tabArea:themeTab'], [id$=':themeTab']",
    testAnswerRoot: ".quePanel, .queContentPanel, .queSelPanel, .allQueDispDiv, .oneQueDispDiv, .ansTextArea, [id$='dispTestTime']",
    officialSubmittedSearch: "#unipa-official-submitted-search",
    officialLessonBulletinSearch: "#unipa-official-lesson-bulletin-search",
    dashboardSubmittedSearch: "#unipa-dashboard-submitted-search",
    bulletinTabArea: "[id*='tabArea']",
    bulletinLessonToggle: ".rishuJugyoButton",
    bulletinKeijiItem: "dl.keiji, dl#keiji",
    settingsSpotlight: "#unipa-settings-spotlight",
    draftTextFields: "textarea:not([disabled]):not([readonly]), [contenteditable='true'], .fr-element[contenteditable='true']"
  };

  namespace.selectors = {
    isLikelyUnipaPage,
    getPageTitle,
    DOM
  };

  // MAIN world の page_bridge.js はこのモジュールを直接読めない。
  // document_start の isolated world から DOM 経由で正規セレクタを渡す。
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.unipaTestAnswerRoot = DOM.testAnswerRoot;
  }

  globalThis.UnipaExt = namespace;
})();
