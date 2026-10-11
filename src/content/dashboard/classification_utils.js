(function () {
  const namespace = globalThis.UnipaExt || {};

  namespace.classificationUtils = {
    classify: function (text) {
      const consts = namespace.constants;
      if (consts.SURVEY_KEYWORDS.some(k => text.includes(k))) return "アンケート";
      if (consts.ASSIGNMENT_KEYWORDS.some(k => text.includes(k))) return "課題";
      return null;
    }
  };

  globalThis.UnipaExt = namespace;
})();