(function () {
  const namespace = globalThis.UnipaExt || {};

  namespace.classificationUtils = {
    classify: function (text) {
      const consts = namespace.constants;
      const value = String(text || "");
      const explicitSurvey = (consts.SURVEY_KEYWORDS || []).filter((k) => k !== "回答");
      if (explicitSurvey.some((k) => value.includes(k))) return "アンケート";
      if ((consts.ASSIGNMENT_KEYWORDS || []).some((k) => value.includes(k))) return "課題";
      if ((consts.SURVEY_KEYWORDS || []).some((k) => value.includes(k))) return "アンケート";
      return null;
    }
  };

  globalThis.UnipaExt = namespace;
})();