(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  // 公式ロゴ画像を拡張のヘッダー画像 (icons/upLogo.png) に差し替える。
  // 対象: header の大学ロゴ (位置指定) と #headerForm 内の upLogo/univLogo、
  //       そして errpage 等の upex-logo.gif (利用側からの指定)。
  const LOGO_SELECTOR = "img[src*='upLogo' i], img[src*='univLogo' i], img[src*='upex-logo' i]";
  const HEADER_LOGO_SELECTOR = "#headerForm > header > a:first-child img";
  // 差し替えに使う画像。
  //  公式ロゴ (upLogo/univLogo) は icons/upLogo.png
  //  停止画面の意匠画像 (errpage/upex-logo.gif) は icons/k-smappyonheader.png
  //    (添付画像の比率 1409:302 を保つ = width だけ指定し height は任せる)
  const REPLACEMENT_ASSET = {
    default: "icons/upLogo.png",
    stop: "icons/k-smappyonheader.png"
  };
  const STOP_LOGO_PATTERN = /upex-logo/i;
  // 差し替え前の公式画像を隠すCSS (差し替え完了|data属性| のものだけ表示する)。
  // 隠す対象は「差し替え対象そのもの」だけに絞る (差し替えない画像を消さないため)。
  //  - 停止画面の意匠画像 (upex-logo) はページ内のどこでも差し替える
  //  - ヘッダーの大学ロゴは位置指定のみ (src依存だと nav/headerBtn の画像まで巻き込む)
  const HIDE_CSS_SELECTORS = [
    "img[src*='upex-logo' i]:not([data-unipa-logo-replaced='true'])",
    "#headerForm > header > a:first-child img:not([data-unipa-logo-replaced='true'])"
  ];
  const HIDE_CSS_SELECTOR = HIDE_CSS_SELECTORS.join(", ");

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
    const current = html.dataset.unipaLogoHide;
    // 変化が無ければ書き換えない (属性変更はページ全体 Causes style 再計算になるため)
    if (enabled) {
      if (current !== "true") html.dataset.unipaLogoHide = "true";
    } else if (current) {
      delete html.dataset.unipaLogoHide;
    }
  }

  function restore(img) {
    if (!img) return;
    if (img.dataset?.unipaOriginalSrc) img.setAttribute("src", img.dataset.unipaOriginalSrc);
    if (img.dataset?.unipaOriginalHeight) img.setAttribute("height", img.dataset.unipaOriginalHeight);
    else img.removeAttribute?.("height");
    if (img.dataset?.unipaOriginalWidth) img.setAttribute("width", img.dataset.unipaOriginalWidth);
    else img.removeAttribute?.("width");
    if (img.dataset) {
      delete img.dataset.unipaLogoReplaced;
      delete img.dataset.unipaOriginalSrc;
      delete img.dataset.unipaOriginalHeight;
      delete img.dataset.unipaOriginalWidth;
    }
  }

  // 差し替えた全ての公式画像を元に戻す (拡張を無効にしたとき用)。
  function restoreAll(root) {
    const scope = root || document;
    const list = [];
    if (scope?.matches?.("img[data-unipa-logo-replaced='true']")) list.push(scope);
    scope?.querySelectorAll?.("img[data-unipa-logo-replaced='true']").forEach((img) => list.push(img));
    list.forEach((img) => restore(img));
    return list.length;
  }

  function collect(root) {    const found = [];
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
        img.dataset.unipaOriginalWidth = img.getAttribute("width") || "";
      }
      const originalSrc = img.dataset.unipaOriginalSrc || "";
      const isStopLogo = STOP_LOGO_PATTERN.test(originalSrc);
      try {
        img.src = chrome.runtime.getURL(isStopLogo ? REPLACEMENT_ASSET.stop : REPLACEMENT_ASSET.default);
      } catch (_error) {
        return;
      }
      const originalHeight = parseInt(img.dataset.unipaOriginalHeight || "", 10);
      const originalWidth = parseInt(img.dataset.unipaOriginalWidth || "", 10);
      if (isStopLogo) {
        // 停止画面の意匠画像: 添付画像の比率 (1409:302) を保つため width だけ指定し、
        // height は指定しない (ブラウザが元画像の比率で自動計算する)。
        const width = Number.isFinite(originalWidth) && originalWidth > 0 ? originalWidth : 300;
        img.setAttribute("width", String(width));
        img.removeAttribute("height");
      } else if (Number.isFinite(originalHeight) && originalHeight > 0) {
        img.setAttribute("height", String(Math.max(16, Math.round(originalHeight * 0.8))));
        if (Number.isFinite(originalWidth) && originalWidth > 0) {
          img.setAttribute("width", String(Math.round(originalWidth * 0.8)));
        }
      } else {
        img.setAttribute("height", "40");
      }
      img.dataset.unipaLogoReplaced = "true";
    });
  }

  namespace.headerLogo = { apply, isLogoImage, restore, restoreAll, setHideFlag, LOGO_SELECTOR, HIDE_CSS_SELECTOR, HIDE_CSS_SELECTORS, REPLACEMENT_ASSET };
  globalThis.UnipaExt = namespace;
})();
