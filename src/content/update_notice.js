(function () {
  const namespace = globalThis.UnipaExt || {};
  const NOTICE_ID = "unipa-update-notice";
  const key = namespace.constants?.storageKeys?.updateNotice || "ksmappyon.update.notice";
  const { read, write } = namespace.storage || {};

  function currentVersion() {
    try {
      return String(chrome.runtime.getManifest().version || "");
    } catch (_error) {
      return "";
    }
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

  function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
  }

  function removeNotice() {
    document.getElementById(NOTICE_ID)?.remove();
  }

  function renderNotice(version, onAfter) {
    removeNotice();
    const rootElement = el("div", "unipa-update-notice");
    rootElement.id = NOTICE_ID;
    rootElement.setAttribute("data-unipa-extension", "true");

    const card = el("div", "unipa-update-notice__card");
    const title = el("strong", "unipa-update-notice__title", `k-smappyon v${version} に更新されました`);
    const body = el("span", "unipa-update-notice__text", "設定画面のON/OFFと固定の不具合を修正。スマートモードと「設定の固定」を独立させ、重要タブに課題・アンケートを統合できるようにしました。");
    const actions = el("div", "unipa-update-notice__actions");

    const startButton = el("button", "unipa-update-notice__button");
    startButton.type = "button";
    startButton.textContent = "確認を始める";
    startButton.addEventListener("click", async () => {
      let result = null;
      try {
        result = await namespace.updateWizard?.start?.({ source: "update-notice" });
      } catch (_error) {
        result = null;
      }
      // wizardが実行を拒否した場合 (DL実行中など) はバナーを維持し、承認記録を書かない。
      if (result?.ok === false) return;
      await dismiss();
      onAfter?.();
    });

    // 更新履歴 (welcome画面) をトーストから見る
    const notesButton = el("button", "unipa-update-notice__button unipa-update-notice__button--ghost");
    notesButton.type = "button";
    notesButton.textContent = "更新履歴";
    notesButton.addEventListener("click", () => {
      try {
        window.open(chrome.runtime.getURL("src/welcome/welcome.html"), "_blank", "noopener");
      } catch (_error) {}
    });

    const laterButton = el("button", "unipa-update-notice__button unipa-update-notice__button--ghost");
    laterButton.type = "button";
    laterButton.textContent = "後で";
    laterButton.addEventListener("click", async () => {
      await dismiss();
      onAfter?.();
    });

    actions.append(startButton, notesButton, laterButton);
    card.append(title, body, actions);
    rootElement.append(card);
    document.body?.append(rootElement);
  }

  async function dismiss() {
    await saveRecord({ version: currentVersion(), dismissedAt: new Date().toISOString() });
    removeNotice();
  }

  async function start(_settings) {
    if (window.top !== window || !document.body) return;
    const version = currentVersion();
    const record = await readRecord();
    const decision = decideNotice(record, version);
    if (decision.baseline) {
      await saveRecord({ version });
      return;
    }
    if (decision.show) renderNotice(version);
  }

  function stop() {
    removeNotice();
  }

  namespace.updateNotice = { decideNotice, start, stop };
  globalThis.UnipaExt = namespace;
})();
