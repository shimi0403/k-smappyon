(function () {
  const namespace = globalThis.UnipaExt || {};

  // モダンUI (MD3相当) の適用状態を data 属性で示す。
  // theme.css は html[data-unipa-theme="modern"] 配下でのみ効くため、
  // modernUiEnabled=false なら legacy (従来スタイル) に戻る。
  // 配色は themeMode (light/dark/system) で決める。
  // ただし Dark Reader 等の外部ダーク拡張が有効なときは Dark Reader 側に任せる
  // (CSS側で :not([data-unipa-darkreader="true"]) を付けて自前ダークを効かせない)。
  function resolveThemeMode(mode, prefersDark) {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return prefersDark ? "dark" : "light";
  }

  function applyThemeAttributes(htmlElement, settings, prefersDark) {
    if (!htmlElement?.dataset) return;
    const modern = settings?.modernUiEnabled !== false;
    htmlElement.dataset.unipaTheme = modern ? "modern" : "legacy";
    if (!modern) {
      delete htmlElement.dataset.unipaThemeMode;
      return;
    }
    htmlElement.dataset.unipaThemeMode = resolveThemeMode(
      String(settings?.themeMode || "system"),
      Boolean(prefersDark)
    );
  }

  namespace.themeUtils = { resolveThemeMode, applyThemeAttributes };
  globalThis.UnipaExt = namespace;
})();
