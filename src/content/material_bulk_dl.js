(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { el, button, createSvgIcon } = namespace.utils || {};
  const DL_HISTORY_KEY = "unipa.material.dl.history";
  const DIALOG_ID = "unipa-material-group-dialog";

  function collectMaterialTitles() {
    const seen = new Map();
    document.querySelectorAll("td.colSizeTitle a").forEach((link) => {
      if (link.closest("[data-unipa-extension='true']")) return;
      const title = String(link.textContent || "").replace(/[\s　]+/g, " ").trim();
      if (!title || seen.has(title)) return;
      const row = link.closest("tr");
      const group = String(row?.querySelector("td:first-child")?.textContent || "").replace(/[\s　]+/g, " ").trim();
      seen.set(title, group);
    });
    return seen;
  }

  function readDlHistory() {
    try {
      const raw = localStorage.getItem(DL_HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_error) {
      return new Set();
    }
  }

  function recordDlHistory(course, titles) {
    try {
      const set = readDlHistory();
      (titles || []).forEach((title) => set.add(`${course || ""}::${title}`));
      const trimmed = Array.from(set).slice(-300);
      localStorage.setItem(DL_HISTORY_KEY, JSON.stringify(trimmed));
    } catch (_error) {}
  }

  function openMaterialGroupDialog() {
    document.getElementById(DIALOG_ID)?.remove();
    const seen = collectMaterialTitles();
    const courseName = namespace.scanner?.getCourseContext?.() || "";
    const historySet = readDlHistory();
    const titles = Array.from(seen.keys());
    const hasUnseen = titles.some((title) => !historySet.has(`${courseName}::${title}`));
    const root = el("div");
    root.id = DIALOG_ID;
    root.dataset.unipaExtension = "true";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "ダウンロードする授業資料の選択");
    const body = el("div", "unipa-material-group-dialog__body");
    body.append(
      el("strong", "", "DLする授業資料"),
      el("p", "", "添付が1件なら「授業資料名.拡張子」へ名前を変更し、複数ファイルや拡張子不明時は資料名フォルダにまとめて保存します（既DL記録はスキップ可）。")
    );
    const bulkTools = el("div", "unipa-material-group-dialog__tools");
    const list = el("div", "unipa-material-group-dialog__list");
    const boxes = titles.map((title) => {
      const downloadedBefore = historySet.has(`${courseName}::${title}`);
      const box = el("input");
      box.type = "checkbox";
      box.checked = hasUnseen ? !downloadedBefore : true;
      box.value = title;
      box.dataset.downloadedBefore = downloadedBefore ? "1" : "0";
      const suffix = seen.get(title) ? `（${seen.get(title)}）` : "";
      const caption = el("span", "", `${title}${suffix}${downloadedBefore ? " [DL済]" : ""}`);
      const item = el("label", `unipa-material-group-dialog__item${downloadedBefore ? " is-downloaded" : ""}`);
      item.append(box, caption);
      list.append(item);
      return box;
    });
    const setChecked = (predicate) => boxes.forEach((box) => { box.checked = predicate(box); });
    bulkTools.append(
      button("すべて選択", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => setChecked(() => true)),
      button("未DLのみ選択", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => setChecked((b) => b.dataset.downloadedBefore !== "1")),
      button("すべて解除", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => setChecked(() => false))
    );
    body.append(bulkTools, list);
    const actions = el("div", "unipa-material-group-dialog__actions");
    const close = button("閉じる", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => root.remove());
    const start = button("DL開始", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only", () => {
      const selected = boxes.filter((box) => box.checked).map((box) => box.value);
      if (!selected.length) return;
      root.remove();
      try {
        const run = namespace.updateWizard?.downloadMaterials?.([], { materials: selected });
        Promise.resolve(run)
          .then((res) => {
            if (res && res.ok !== false && !res.cancelled) recordDlHistory(courseName, selected);
          })
          .catch((error) => console.error("[k-smappyon] material download failed", error));
      } catch (error) {
        console.error("[k-smappyon] material download failed", error);
      }
    });
    actions.append(close, start);
    body.append(actions);
    root.append(body);
    document.body.append(root);
  }

  function apply(settings) {
    if (settings?.materialBulkDownloadEnabled !== true) {
      stop();
      return;
    }
    document.querySelectorAll(".btnSelectColLocation [data-unipa-material-bulk='true']").forEach((elNode) => elNode.remove());

    const tables = Array.from(document.querySelectorAll("#funcContent .ui-datatable, #funcContent table, .ui-datatable"));
    const materialTables = tables.filter((node) => {
      const targetTable = node.matches("table") ? node : node.querySelector("table");
      return Boolean(targetTable && Array.from(targetTable.querySelectorAll("thead th")).some((cell) => /授業資料名/.test(cell.textContent || "")));
    });
    const hostList = new Set();
    materialTables.forEach((node) => {
      const dt = node.closest(".ui-datatable") || (node.classList?.contains("ui-datatable") ? node : null);
      if (dt) hostList.add(dt);
      else hostList.add(node);
    });

    hostList.forEach((host) => {
      const pagTop = host.querySelector(":scope > .ui-paginator-top, .ui-paginator-top");
      const targetSlot = pagTop || host.parentElement;
      if (!targetSlot) return;
      if (pagTop && pagTop.querySelector(".unipa-material-bulk-left")) return;
      if (!pagTop && host.previousElementSibling?.classList?.contains("unipa-material-bulk-left")) return;

      const wrap = el("div", "unipa-material-bulk-left");
      wrap.dataset.unipaExtension = "true";
      const dlButton = document.createElement("button");
      dlButton.type = "button";
      dlButton.className = "ui-button ui-widget ui-state-default ui-corner-all unipa-material-bulk-btn";
      dlButton.dataset.unipaMaterialBulk = "true";
      dlButton.dataset.unipaExtension = "true";
      dlButton.title = "選択した授業資料を「資料名.拡張子」（複数は資料名フォルダ）として一括ダウンロードします";
      const icon = createSvgIcon?.(["M12 3v12", "M7 10l5 5 5-5", "M5 20h14"], {
        className: "unipa-material-bulk-svg",
        size: 15,
        strokeWidth: 1.9,
        extension: true
      });
      const label = document.createElement("span");
      label.className = "ui-button-text ui-c";
      label.textContent = "一括ダウンロード";
      dlButton.append(...(icon ? [icon] : []), label);
      dlButton.addEventListener("click", openMaterialGroupDialog);
      wrap.append(dlButton);

      if (pagTop) pagTop.prepend(wrap);
      else host.insertAdjacentElement("beforebegin", wrap);
    });
  }

  function stop() {
    document.querySelectorAll("[data-unipa-material-bulk='true'], .unipa-material-bulk-left").forEach((element) => element.remove());
    document.getElementById(DIALOG_ID)?.remove();
  }

  namespace.materialBulkDl = { apply, stop };
  globalThis.UnipaExt = namespace;
})();
