(function () {
  const namespace = globalThis.UnipaExt || {};

  // モダンUI (MD3相当) の適用状態を data 属性で示す。
  // theme.css は html[data-unipa-theme="modern"] 配下でのみ効くため、
  // modernUiEnabled=false なら legacy (従来スタイル) に戻る。
  // ダーク配色は拡張が持たない: Dark Reader 等の外部ダーク拡張が担当する
  // (拡張自身の色宣言は !important を使わず上書き可能性を残す)。
  function applyThemeAttributes(htmlElement, settings) {
    if (!htmlElement?.dataset) return;
    const modern = settings?.modernUiEnabled !== false;
    htmlElement.dataset.unipaTheme = modern ? "modern" : "legacy";
    delete htmlElement.dataset.unipaThemeMode; // 旧版の残留属性を掃除
  }

  namespace.themeUtils = { applyThemeAttributes };
  globalThis.UnipaExt = namespace;
})();
