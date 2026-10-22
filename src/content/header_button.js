(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  // ページ内オーバーレイ (設定画面・更新履歴) を開く。frameUrl を渡すと iframe で表示する。
  // variant: "center" で画面中央・大きく表示する (更新履歴用)。
  function openOverlay({ title, frameUrl, variant }) {
    const existing = document.getElementById("unipa-settings-overlay");
    if (existing) {
      existing.remove();
      document.removeEventListener("keydown", closeOverlayOnEscape, true);
      return;
    }
    const overlay = document.createElement("div");
    overlay.id = "unipa-settings-overlay";
    overlay.dataset.unipaExtension = "true";
    const backdrop = document.createElement("div");
    backdrop.className = "unipa-settings-backdrop";
    backdrop.addEventListener("click", () => openOverlay({ title, frameUrl, variant }));
    const dialog = document.createElement("div");
    dialog.className = variant === "center" ? "unipa-settings-dialog unipa-settings-dialog--center" : "unipa-settings-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-label", title);
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "unipa-settings-close";
    closeButton.textContent = "閉じる";
    closeButton.addEventListener("click", () => openOverlay({ title, frameUrl, variant }));
    const frame = document.createElement("iframe");
    frame.className = "unipa-settings-frame";
    frame.setAttribute("title", title);
    try {
      frame.src = frameUrl;
    } catch (_error) {
      return;
    }
    dialog.append(closeButton, frame);
    overlay.append(backdrop, dialog);
    document.body?.append(overlay);
    document.addEventListener("keydown", closeOverlayOnEscape, true);
  }

  function closeOverlayOnEscape(event) {
    if (event.key === "Escape") document.getElementById("unipa-settings-overlay")?.remove();
  }

  // 設定ボタンを押したときの既定表示 (全画面設定)
  function openSettingsOverlay() {
    openOverlay({ title: "pyonの設定", frameUrl: chrome.runtime.getURL("src/popup/popup.html") });
  }

  // 右上の操作ボタンの隣にk-smappyon設定ボタンを同じUIで置く。
  // 公式と同形の li > a.headerBtn (画像2状態+見出し) で作る。
  // 設定ボタン (公式と同形の li > a.headerBtn) を作る。
  function createSettingsButton(model, openSettings) {
    const anchor = document.createElement("a");
    anchor.className = String(model.className || "ui-commandlink ui-widget headerBtn")
      .split(/\s+/).filter((name) => name && name !== "dispNone").join(" ");
    anchor.id = "unipa-ksmappyon-settings-button";
    anchor.dataset.unipaExtension = "true";
    anchor.href = "#";
    anchor.setAttribute("aria-label", "pyonの設定を開く");
    anchor.setAttribute("title", "pyonの設定を開く");
    // web_accessible_resources で公開済みの画像のみ使える (icon-48)。
    let iconUrl = "";
    try {
      iconUrl = chrome.runtime.getURL("icons/active/icon-48.png");
    } catch (_error) {}
    for (let index = 0; index < 2; index += 1) {
      const cell = document.createElement("span");
      if (iconUrl) {
        const image = document.createElement("img");
        image.src = iconUrl;
        image.alt = "pyon";
        cell.append(image, document.createElement("br"));
      }
      cell.append(document.createTextNode("pyon"));
      anchor.append(cell);
    }
    anchor.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openSettings(event);
    });
    const li = document.createElement("li");
    li.append(anchor);
    return li;
  }

  function apply(settings) {
    const debug = (message, extra) => namespace.utils.debugLog?.("header-button", message, extra);
    if (settings?.showHeaderActionButtons === false) {
      document.getElementById("unipa-ksmappyon-settings-button")?.remove();
      debug("skip", { reason: "header-actions-hidden" });
      return;
    }
    if (document.getElementById("unipa-ksmappyon-settings-button")?.isConnected) return;
    const nav = document.querySelector("#headerForm nav") || document.querySelector("header nav");
    const anchors = Array.from(nav?.querySelectorAll("a.headerBtn") || [])
      .filter((element) => !element.closest('[data-unipa-extension="true"]'));
    const settingAnchor = anchors.find((element) => /setting/i.test(element.textContent || ""));
    const visibleAnchor = anchors.find((element) => element.offsetParent !== null);
    const model = settingAnchor || visibleAnchor || anchors[0];
    if (!nav || !model) {
      debug("skip", { reason: "no-header-buttons" });
      return;
    }
    const openSettings = () => {
      try {
        openSettingsOverlay();
      } catch (_error) {
        try {
          window.open(chrome.runtime.getURL("src/popup/popup.html?view=full"), "_blank");
        } catch (_ignored) {}
      }
    };
    const li = createSettingsButton(model, openSettings);
    const settingLi = settingAnchor?.closest("li");
    if (settingLi?.isConnected) settingLi.insertAdjacentElement("beforebegin", li);
    else (model.closest("li") || nav).append(li);
    debug("配置", { after: settingLi ? "settingの左" : "末尾" });
  }

  namespace.headerButton = { apply, openOverlay };
  globalThis.UnipaExt = namespace;
})();
