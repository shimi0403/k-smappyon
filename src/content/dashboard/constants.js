(function () {
  const namespace = globalThis.UnipaExt || {};
  
  const dom = namespace.selectors?.DOM || {};
  namespace.constants = Object.assign(namespace.constants || {}, {
    PANEL_ID: 'unipa-learning-dashboard',
    SELECTORS: {
      signPortal: dom.signPortal || '.signPortal',
      textTitle: dom.textTitle || '.textTitle',
      textDate: dom.textDate || '.textDate',
      lessonMain: dom.lessonMain || '.lessonMain',
      lessonTitle: dom.lessonTitle || '.lessonTitle',
      uiDatalistItem: dom.uiDatalistItem || '.ui-datalist-item',
      lessonKeijiAreaP: dom.lessonKeijiAreaP || '.lessonKeijiArea p',
      textFrom: dom.textFrom || '.textFrom'
    },
    OTHER_LESSON_NAME: '授業外・その他',
    ASSIGNMENT_KEYWORDS: ["課題", "提出", "レポート", "報告書"],
    SURVEY_KEYWORDS: ["アンケート", "授業評価", "回答"]
  });

  globalThis.UnipaExt = namespace;
})();