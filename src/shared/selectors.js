(function () {
  const namespace = globalThis.UnipaExt || {};

  const rules = {
    headingSelectors: [
      "h1",
      "h2",
      ".page-title",
      ".title",
      "#title",
      "[role='heading']"
    ]
  };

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
    for (const selector of rules.headingSelectors) {
      const element = document.querySelector(selector);
      const text = element && element.textContent ? element.textContent.trim() : "";
      if (text) {
        return text;
      }
    }

    return document.title || location.pathname || "UNIPAページ";
  }

  namespace.selectors = {
    rules,
    isLikelyUnipaPage,
    getPageTitle
  };

  globalThis.UnipaExt = namespace;
})();
