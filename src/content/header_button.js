(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  const OVERLAY_ID = (namespace.selectors?.DOM?.settingsOverlay || "#unipa-settings-overlay").replace(/^#/, "");

  // ページ内オーバーレイ (設定画面・更新履歴) を開く。frameUrl を渡すと iframe で表示する。
  // variant: "center" で画面中央・大きく表示する (更新履歴用)。
  let activeFrameWindow = null;

  function closeOverlayOnMessage(event) {
    if (!activeFrameWindow || event.source !== activeFrameWindow) return;
    const expectedOrigin = new URL(chrome.runtime.getURL("")).origin;
    if (event.origin !== expectedOrigin) return;
    if (event.data?.type === "UNIPA_CLOSE_SETTINGS_OVERLAY") closeOverlay();
  }

  function closeOverlay() {
    document.getElementById(OVERLAY_ID)?.remove();
    activeFrameWindow = null;
    document.removeEventListener("keydown", closeOverlayOnEscape, true);
    window.removeEventListener("message", closeOverlayOnMessage);
  }

  function openOverlay({ title, frameUrl, variant }) {
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) {
      if (existing.dataset.unipaFrameUrl === frameUrl) {
        closeOverlay();
        return;
      }
      const existingDialog = existing.querySelector(".unipa-settings-dialog");
      const existingFrame = existing.querySelector(".unipa-settings-frame");
      if (existingDialog && existingFrame) {
        existing.dataset.unipaFrameUrl = frameUrl;
        existingDialog.className = variant === "center" ? "unipa-settings-dialog unipa-settings-dialog--center" : "unipa-settings-dialog";
        existingDialog.setAttribute("aria-label", title);
        existingFrame.setAttribute("title", title);
        try { existingFrame.src = frameUrl; } catch (_error) {}
        activeFrameWindow = existingFrame.contentWindow || null;
        return;
      }
      closeOverlay();
    }
    if (!document.body) return;
    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.dataset.unipaExtension = "true";
    overlay.dataset.unipaFrameUrl = frameUrl;
    const backdrop = document.createElement("div");
    backdrop.className = "unipa-settings-backdrop";
    backdrop.addEventListener("click", closeOverlay);
    const dialog = document.createElement("div");
    dialog.className = variant === "center" ? "unipa-settings-dialog unipa-settings-dialog--center" : "unipa-settings-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", title);
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "unipa-settings-close";
    closeButton.textContent = "閉じる";
    closeButton.addEventListener("click", closeOverlay);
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
    activeFrameWindow = frame.contentWindow || null;
    document.addEventListener("keydown", closeOverlayOnEscape, true);
    window.addEventListener("message", closeOverlayOnMessage);
  }

  function closeOverlayOnEscape(event) {
    if (event.key === "Escape") closeOverlay();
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
        image.alt = "";
        image.width = 20;
        image.height = 20;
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
    if (settings?.extensionEnabled === false || settings?.showHeaderActionButtons === false) {
      const btn = document.getElementById("unipa-ksmappyon-settings-button");
      (btn?.closest("li") || btn)?.remove();
      closeOverlay();
      debug("skip", { reason: "header-actions-hidden" });
      return;
    }
    if (document.getElementById("unipa-ksmappyon-settings-button")?.isConnected) return;
    const nav = document.querySelector("#headerForm nav") || document.querySelector("header nav");
    const anchors = Array.from(nav?.querySelectorAll("a.headerBtn") || [])
      .filter((element) => !element.closest("[data-unipa-extension]"));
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
    else (model.closest("li")?.parentElement || nav).append(li);
    debug("配置", { after: settingLi ? "settingの左" : "末尾" });
  }

  namespace.headerButton = { apply, openOverlay, closeOverlay };
  globalThis.UnipaExt = namespace;
})();
