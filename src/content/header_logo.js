(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  // 公式ロゴ画像を拡張のヘッダー画像 (icons/upLogo.png) に差し替える。
  // 対象: header の大学ロゴ (位置指定) と #headerForm 内の upLogo/univLogo、
  //       そして errpage 等の upex-logo.gif (利用側からの指定)。
  const LOGO_SELECTOR = "img[src*='upLogo' i], img[src*='univLogo' i], img[src*='upex-logo' i]";
  const HEADER_LOGO_SELECTOR = "#headerForm > header > a:first-child img";
  // 差し替え前の公式画像を隠すCSS (差し替え完了|data属性| のものだけ表示する)。
  // 隠す対象は「差し替え対象そのもの」だけに絞る (差し替えない画像を消さないため)。
  const HIDE_CSS_SELECTOR = [
    "img[src*='upex-logo' i]:not([data-unipa-logo-replaced='true'])",
    "#headerForm > header > a:first-child img:not([data-unipa-logo-replaced='true'])",
    "#headerForm img[src*='upLogo' i]:not([data-unipa-logo-replaced='true'])",
    "#headerForm img[src*='univLogo' i]:not([data-unipa-logo-replaced='true'])"
  ].join(", ");

  // 差し替え対象かどうか。右上の操作ボタン画像 (headerBtn/nav) は除外する。
  function isLogoImage(img) {
    if (!img || img.closest?.("[data-unipa-extension='true']")) return false;
    const original = img.dataset?.unipaOriginalSrc || img.getAttribute?.("src") || "";
    // errpage/upex-logo.gif は公式の意匠画像 (差し替え指定あり)
    if (/upex-logo/i.test(original)) return true;
    if (img.closest?.(".headerBtn, nav")) return false;
    if (img.closest?.(HEADER_LOGO_SELECTOR)) return true;
    if (img.closest?.("#headerForm") && /upLogo|univLogo/i.test(original)) return true;
    return false;
  }

  // 差し替え中だけ公式画像を隠す (無効時は隠さない)。
  function setHideFlag(enabled) {
    const html = document.documentElement;
    if (!html?.dataset) return;
    if (enabled) html.dataset.unipaLogoHide = "true";
    else delete html.dataset.unipaLogoHide;
  }

  function restore(img) {
    if (!img) return;
    if (img.dataset?.unipaOriginalSrc) img.setAttribute("src", img.dataset.unipaOriginalSrc);
    if (img.dataset?.unipaOriginalHeight) img.setAttribute("height", img.dataset.unipaOriginalHeight);
    else img.removeAttribute?.("height");
    if (img.dataset) {
      delete img.dataset.unipaLogoReplaced;
      delete img.dataset.unipaOriginalSrc;
      delete img.dataset.unipaOriginalHeight;
    }
  }

  function collect(root) {
    const found = [];
    const push = (element) => {
      if (element && !found.includes(element)) found.push(element);
    };
    if (root?.matches?.(LOGO_SELECTOR)) push(root);
    root?.querySelectorAll?.(LOGO_SELECTOR).forEach(push);
    root?.querySelectorAll?.(HEADER_LOGO_SELECTOR).forEach(push);
    return found;
  }

  /**
   * ロゴ差し替え。root を渡すとその配下だけを対象にする (document_start の早期適用用)。
   */
  function apply(settings, options = {}) {
    const root = options.root || document;
    const enabled = settings?.replaceHeaderLogoEnabled !== false;

    // 誤って置換済みの画像があれば先に戻す
    const replaced = [];
    if (root?.matches?.("img[data-unipa-logo-replaced='true']")) replaced.push(root);
    root?.querySelectorAll?.("img[data-unipa-logo-replaced='true']").forEach((img) => replaced.push(img));
    replaced.forEach((img) => {
      if (!isLogoImage(img)) restore(img);
    });

    if (!enabled) {
      replaced.forEach((img) => restore(img));
      setHideFlag(false);
      return;
    }
    setHideFlag(true);

    collect(root).forEach((img) => {
      if (img.closest?.("[data-unipa-extension='true']")) return;
      if (!isLogoImage(img)) return;
      if (img.dataset?.unipaLogoReplaced === "true") return;
      if (!img.dataset?.unipaOriginalSrc) {
        img.dataset.unipaOriginalSrc = img.getAttribute("src") || img.src || "";
        img.dataset.unipaOriginalHeight = img.getAttribute("height") || "";
      }
      try {
        img.src = chrome.runtime.getURL("icons/upLogo.png");
      } catch (_error) {
        return;
      }
      const originalHeight = parseInt(img.dataset.unipaOriginalHeight || "", 10);
      if (Number.isFinite(originalHeight) && originalHeight > 0) {
        img.setAttribute("height", String(Math.max(16, Math.round(originalHeight * 0.8))));
        const originalWidth = parseInt(img.getAttribute("width") || "", 10);
        if (Number.isFinite(originalWidth) && originalWidth > 0) {
          img.setAttribute("width", String(Math.round(originalWidth * 0.8)));
        }
      } else {
        img.setAttribute("height", "40");
      }
      img.dataset.unipaLogoReplaced = "true";
    });
  }

  namespace.headerLogo = { apply, isLogoImage, restore, setHideFlag, LOGO_SELECTOR, HIDE_CSS_SELECTOR };
  globalThis.UnipaExt = namespace;
})();
