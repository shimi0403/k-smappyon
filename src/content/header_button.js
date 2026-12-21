(function () {
  "use strict";
  const namespace = globalThis.UnipaExt || {};

  const OVERLAY_ID = (namespace.selectors?.DOM?.settingsOverlay || "#unipa-settings-overlay").replace(/^#/, "");
  const SPOTLIGHT_ID = (namespace.selectors?.DOM?.settingsSpotlight || "#unipa-settings-spotlight").replace(/^#/, "");
  const SPOTLIGHT_KEY = namespace.constants?.storageKeys?.installSpotlight || "ksmappyon.install.spotlight";

  // ページ内オーバーレイ (設定画面・更新履歴) を開く。frameUrl を渡すと iframe で表示する。
  // variant: "center" で画面中央・大きく表示する (更新履歴用)。
  let activeFrameWindow = null;
  let previouslyFocused = null;
  let spotlightRepositionHandler = null;
  let spotlightEscHandler = null;
  let spotlightCheckPending = false;

  function closeOverlayOnMessage(event) {
    if (!activeFrameWindow || event.source !== activeFrameWindow) return;
    const expectedOrigin = new URL(chrome.runtime.getURL("")).origin;
    if (event.origin !== expectedOrigin) return;
    if (event.data?.type === "UNIPA_CLOSE_SETTINGS_OVERLAY") closeOverlay();
  }

  function closeOverlay() {
    const hadOverlay = Boolean(document.getElementById(OVERLAY_ID));
    document.getElementById(OVERLAY_ID)?.remove();
    activeFrameWindow = null;
    document.removeEventListener("keydown", closeOverlayOnEscape, true);
    window.removeEventListener("message", closeOverlayOnMessage);
    const settingsBtn = document.getElementById("unipa-ksmappyon-settings-button");
    settingsBtn?.setAttribute("aria-expanded", "false");
    const restoreTarget = previouslyFocused;
    previouslyFocused = null;
    if (hadOverlay) {
      const target = restoreTarget?.isConnected ? restoreTarget : settingsBtn;
      target?.focus?.();
    }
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
    previouslyFocused = document.activeElement;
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
    closeButton.textContent = "×";
    closeButton.setAttribute("aria-label", "設定を閉じる");
    closeButton.title = "閉じる (Esc)";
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
    document.getElementById("unipa-ksmappyon-settings-button")?.setAttribute("aria-expanded", "true");
    activeFrameWindow = frame.contentWindow || null;
    document.addEventListener("keydown", closeOverlayOnEscape, true);
    window.addEventListener("message", closeOverlayOnMessage);
    closeButton.focus?.();
  }

  function closeOverlayOnEscape(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeOverlay();
    }
  }

  // 設定ボタンを押したときの既定表示 (全画面設定)
  function openSettingsOverlay() {
    openOverlay({ title: "pyonの設定", frameUrl: chrome.runtime.getURL("src/popup/popup.html?embedded=1") });
  }

  function removeInstallSpotlight() {
    document.getElementById(SPOTLIGHT_ID)?.remove();
    document.getElementById("unipa-ksmappyon-settings-button")?.classList?.remove("unipa-install-spotlight-target");
    if (spotlightRepositionHandler) {
      window.removeEventListener("resize", spotlightRepositionHandler);
      window.removeEventListener("scroll", spotlightRepositionHandler, true);
      spotlightRepositionHandler = null;
    }
    if (spotlightEscHandler) {
      document.removeEventListener("keydown", spotlightEscHandler, true);
      spotlightEscHandler = null;
    }
  }

  async function dismissInstallSpotlight() {
    removeInstallSpotlight();
    try {
      await chrome.storage?.local?.set?.({
        [SPOTLIGHT_KEY]: { pending: false, dismissedAt: new Date().toISOString() }
      });
    } catch (_error) {}
  }

  function positionInstallSpotlight(target, ring, popover) {
    if (!target?.isConnected || !ring || !popover) return;
    const rect = target.getBoundingClientRect();
    const pad = 2;
    const left = Math.max(0, Math.round(rect.left - pad));
    const top = Math.max(0, Math.round(rect.top - pad));
    const width = Math.max(36, Math.round(rect.width + pad * 2));
    const height = Math.max(36, Math.round(rect.height + pad * 2));
    ring.style.left = `${left}px`;
    ring.style.top = `${top}px`;
    ring.style.width = `${width}px`;
    ring.style.height = `${height}px`;
    const popTop = Math.min(window.innerHeight - 130, top + height + 12);
    const popRight = Math.max(12, Math.round(window.innerWidth - (left + width)));
    popover.style.top = `${Math.max(12, popTop)}px`;
    popover.style.right = `${popRight}px`;
  }

  async function maybeShowInstallSpotlight(settings) {
    if (window.top !== window || settings?.extensionEnabled === false || settings?.showHeaderActionButtons === false) return;
    if (document.getElementById(OVERLAY_ID) || document.getElementById("loginForm")) return;
    const target = document.getElementById("unipa-ksmappyon-settings-button");
    if (!target?.isConnected || document.getElementById(SPOTLIGHT_ID) || spotlightCheckPending) return;
    spotlightCheckPending = true;
    try {
      const bag = await chrome.storage?.local?.get?.(SPOTLIGHT_KEY);
      if (bag?.[SPOTLIGHT_KEY]?.pending !== true) return;
      if (!target.isConnected || document.getElementById(SPOTLIGHT_ID) || document.getElementById(OVERLAY_ID)) return;

      const root = document.createElement("div");
      root.id = SPOTLIGHT_ID;
      root.className = "unipa-settings-spotlight";
      root.dataset.unipaExtension = "settings-spotlight";
      root.setAttribute("role", "dialog");
      root.setAttribute("aria-modal", "false");
      root.setAttribute("aria-label", "k-smappyon の設定ボタン案内");

      const ring = document.createElement("div");
      ring.className = "unipa-settings-spotlight__ring";
      ring.addEventListener("click", () => { dismissInstallSpotlight(); });

      const popover = document.createElement("div");
      popover.className = "unipa-settings-spotlight__popover";
      const title = document.createElement("strong");
      title.textContent = "k-smappyon の設定はここから開けます";
      const desc = document.createElement("p");
      const licensingOn = Boolean(namespace.license?.isLicensingEnabled?.());
      desc.textContent = licensingOn
        ? "テーマ変更・機能設定・Pro 認証は右上の「pyon」からいつでも開けます。"
        : "テーマ変更・機能の ON/OFF は右上の「pyon」からいつでも調整できます。";
      const actions = document.createElement("div");
      actions.className = "unipa-settings-spotlight__actions";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "unipa-button is-primary";
      openBtn.textContent = "設定を開く";
      openBtn.addEventListener("click", async () => {
        await dismissInstallSpotlight();
        openSettingsOverlay();
      });
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "unipa-text-button";
      okBtn.dataset.unipaSpotlightDismiss = "true";
      okBtn.textContent = "閉じる";
      okBtn.addEventListener("click", () => { dismissInstallSpotlight(); });
      actions.append(openBtn, okBtn);
      popover.append(title, desc, actions);

      root.append(ring, popover);
      document.body?.append(root);
      target.classList.add("unipa-install-spotlight-target");
      positionInstallSpotlight(target, ring, popover);

      const spotlightStartScrollY = window.scrollY || 0;
      spotlightRepositionHandler = () => {
        if (!target.isConnected || !root.isConnected) {
          removeInstallSpotlight();
          return;
        }
        if (Math.abs((window.scrollY || 0) - spotlightStartScrollY) > 60) {
          dismissInstallSpotlight();
          return;
        }
        positionInstallSpotlight(target, ring, popover);
      };
      spotlightEscHandler = (event) => {
        if (event.key === "Escape") dismissInstallSpotlight();
      };
      window.addEventListener("resize", spotlightRepositionHandler);
      window.addEventListener("scroll", spotlightRepositionHandler, true);
      document.addEventListener("keydown", spotlightEscHandler, true);
    } catch (_error) {
    } finally {
      spotlightCheckPending = false;
    }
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
    anchor.setAttribute("aria-haspopup", "dialog");
    anchor.setAttribute("aria-expanded", "false");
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
      removeInstallSpotlight();
      closeOverlay();
      debug("skip", { reason: "header-actions-hidden" });
      return;
    }
    if (document.getElementById("unipa-ksmappyon-settings-button")?.isConnected) {
      maybeShowInstallSpotlight(settings);
      return;
    }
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
      if (document.getElementById(SPOTLIGHT_ID)) dismissInstallSpotlight();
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
    maybeShowInstallSpotlight(settings);
  }

  namespace.headerButton = { apply, openOverlay, closeOverlay, removeInstallSpotlight };
  globalThis.UnipaExt = namespace;
})();
