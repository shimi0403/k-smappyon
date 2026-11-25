(() => {
  "use strict";

  const namespace = globalThis.UnipaExt || {};

  /*
   * Dark Reader 検出ウォッチャ。
   * Dark Reader 等の外部ダーク拡張が動く場合、html[data-unipa-darkreader="true"] を立てる。
   * theme.css はこの属性の下で自前の pin 色 (background/color/border-color) を解除し、
   * 外部拡張の配色に譲る (形 = radius / 帯 / no-shadow は pin したまま)。
   * 検出: Dark Reader 自身のマーカー
   *   - html[data-darkreader-mode]  (dynamic / filter / static)
   *   - <style id="dark-reader-style">
   *   - <meta name="darkreader">
   *   - <style|meta class="darkreader">
   */
  function detect(doc) {
    try {
      return Boolean(
        doc?.querySelector?.("html[data-darkreader-mode]")
        || doc?.querySelector?.("#dark-reader-style")
        || doc?.querySelector?.("meta[name=darkreader]")
        || doc?.querySelector?.("style.darkreader")
        || doc?.querySelector?.("link.darkreader")
      );
    } catch (_error) {
      return false;
    }
  }

  // 純関数: 現在の doc 状態に合わせて属性を立てる/消す。立ったら true。
  function syncAttr(html, doc) {
    if (!html?.dataset) return false;
    if (detect(doc)) {
      if (html.dataset.unipaDarkreader !== "true") html.dataset.unipaDarkreader = "true";
      return true;
    }
    if ("unipaDarkreader" in html.dataset) delete html.dataset.unipaDarkreader;
    return false;
  }

  function start(doc) {
    if (!doc || typeof doc.querySelector !== "function" || !doc.documentElement?.dataset) {
      return { stop() {} };
    }
    const html = doc.documentElement;
    let timer = null;
    let observer = null;
    let attrObserver = null;
    const scheduleSync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => syncAttr(html, doc), 200);
    };
    try {
      // Dark Reader は <style> を後から注入するので head を監視する。
      observer = new MutationObserver(scheduleSync);
      observer.observe(doc.head ?? doc, { childList: true, subtree: true });
      attrObserver = new MutationObserver(scheduleSync);
      attrObserver.observe(html, { attributes: true, attributeFilter: ["data-darkreader-mode"] });
    } catch (_error) {
      observer = null;
      attrObserver = null;
    }
    syncAttr(html, doc);
    return {
      stop() {
        observer?.disconnect?.();
        attrObserver?.disconnect?.();
        clearTimeout(timer);
        if ("unipaDarkreader" in html.dataset) delete html.dataset.unipaDarkreader;
      }
    };
  }

  namespace.darkReaderWatcher = { detect, syncAttr, start };
  globalThis.UnipaExt = namespace;
})();
