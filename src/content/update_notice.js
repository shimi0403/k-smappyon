(function () {
  const namespace = globalThis.UnipaExt || {};
  const NOTICE_ID = "unipa-update-notice";
  const key = namespace.constants?.storageKeys?.updateNotice || "ksmappyon.update.notice";
  const { read, write } = namespace.storage || {};
  const el = namespace.utils?.el || ((tag, className, textContent) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
  });
  let running = false;
  let escHandler = null;
  let previouslyFocused = null;

  function currentVersion() {
    return namespace.utils?.getManifestVersion?.() || "";
  }

  // 純状態判定: 表示要否 + 基準record作成要否。
  // 初回 (record無し) は 表示せず 基準を作る だけ。バナーは「バージョンが変わった後」に出る。
  function decideNotice(record, version) {
    const baseline = !record || (!record.version && !record.dismissedAt);
    if (!version) return { show: false, baseline };
    if (baseline) return { show: false, baseline: true };
    return { show: record.version !== version, baseline: false };
  }

  async function readRecord() {
    const bag = await read([key]);
    const record = bag?.[key];
    return record && typeof record === "object" ? record : null;
  }

  async function saveRecord(record) {
    const current = currentVersion();
    const bag = await read([key]);
    const previous = bag?.[key] || {};
    await write({
      [key]: {
        ...previous,
        ...record,
        version: current,
        // 更新前の版を保持する (更新履歴の「2.2 → 2.3」表示用)
        previousVersion: previous.previousVersion || (previous.version && previous.version !== current ? previous.version : ""),
        recordedAt: new Date().toISOString()
      }
    });
  }

  function removeNotice({ restoreFocus = true } = {}) {
    document.getElementById(NOTICE_ID)?.remove();
    if (escHandler) {
      document.removeEventListener("keydown", escHandler, true);
      escHandler = null;
    }
    const target = previouslyFocused;
    previouslyFocused = null;
    if (restoreFocus && target?.isConnected) {
      target.focus?.();
    }
  }

  function isWizardOrOverlayBlocking() {
    try {
      if (sessionStorage.getItem("unipa.update.wizard.active") === "1") return true;
    } catch (_error) {}
    return Boolean(
      document.getElementById("unipa-update-wizard")
      || document.getElementById("unipa-material-download")
      || document.getElementById("unipa-settings-overlay")
    );
  }

  async function shouldShow() {
    const version = currentVersion();
    const record = await readRecord();
    return decideNotice(record, version).show;
  }

  function renderNotice(version) {
    const prev = document.activeElement;
    removeNotice({ restoreFocus: false });
    previouslyFocused = prev;
    const licensingEnabled = Boolean(namespace.license?.isLicensingEnabled?.());
    const rootElement = el("div", "unipa-update-notice");
    rootElement.id = NOTICE_ID;
    rootElement.setAttribute("data-unipa-extension", "true");
    rootElement.setAttribute("role", "dialog");
    rootElement.setAttribute("aria-modal", "true");
    rootElement.setAttribute("aria-label", `k-smappyon v${version} 更新案内`);

    const card = el("div", "unipa-update-notice__card");
    const title = el("strong", "unipa-update-notice__title", `k-smappyon v${version} に更新されました`);
    const bodyText = "ダッシュボード調整・壁紙ぼかし補完・自動配色の品質を改善しました。";
    const body = el("span", "unipa-update-notice__text", bodyText);
    const highlights = el("ul", "unipa-update-notice__highlights");
    const highlightItems = [
      "学習ダッシュボードのサイズ統一と 3 段階切替・ドラッグリサイズに対応",
      "背景画像のサイズ外配置・ぼかし補完とマウス操作に対応",
      licensingEnabled
        ? "OKLCH 自動配色・アクセシビリティ・BOOTH 連携の品質を改善"
        : "OKLCH 自動配色・アクセシビリティ・UI 細部を改善"
    ];
    highlightItems.forEach((text) => {
      highlights.append(el("li", "", text));
    });
    const actions = el("div", "unipa-update-notice__actions");

    // 更新履歴 (リリースノート) は別ページへ飛ばさず、右上の設定と同じオーバーレイで見る
    const notesButton = el("button", "unipa-update-notice__button");
    notesButton.type = "button";
    notesButton.textContent = "更新履歴を見る";
    notesButton.addEventListener("click", (event) => {
      // 公式ページにクリックが伝わると遷移されるため止める
      event.preventDefault();
      event.stopPropagation();
      try {
        saveRecord({ version: currentVersion(), dismissedAt: new Date().toISOString() }).catch(() => null);
        namespace.headerButton?.openOverlay?.({
          title: "更新履歴",
          frameUrl: chrome.runtime.getURL("src/welcome/welcome.html?mode=update&embed=1"),
          variant: "center"
        });
        // オーバーレイを開いたらトーストは隠す (更新履歴側で既読化される)
        removeNotice({ restoreFocus: false });
      } catch (_error) {}
    });

    const laterButton = el("button", "unipa-update-notice__button unipa-update-notice__button--ghost");
    laterButton.type = "button";
    laterButton.textContent = "あとで閉じる";
    laterButton.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      await dismiss();
    });

    actions.append(notesButton, laterButton);
    card.append(title, body, highlights, actions);
    rootElement.append(card);
    document.body?.append(rootElement);
    escHandler = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss();
      }
    };
    document.addEventListener("keydown", escHandler, true);
    notesButton.focus?.();
  }

  async function dismiss() {
    await saveRecord({ version: currentVersion(), dismissedAt: new Date().toISOString() });
    removeNotice();
  }

  async function start(_settings) {
    if (window.top !== window || !document.body) return;
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement?.dataset?.unipaPage || "";
    if (route === "login") return;
    running = true;
    const version = currentVersion();
    const record = await readRecord();
    if (!running) return;
    const decision = decideNotice(record, version);
    if (decision.baseline) {
      await saveRecord({ version });
      return;
    }
    if (decision.show && !isWizardOrOverlayBlocking()) renderNotice(version);
  }

  function stop() {
    running = false;
    removeNotice();
  }

  namespace.updateNotice = { decideNotice, shouldShow, start, stop };
  globalThis.UnipaExt = namespace;
})();
