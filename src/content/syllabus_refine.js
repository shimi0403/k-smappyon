(function () {
  const namespace = globalThis.UnipaExt || {};
  const { sleep } = namespace.utils;
  const PANEL_ID = "unipa-syllabus-refine";
  const DEEP_ID = "unipa-syllabus-deep";
  const HIDDEN_REASON = "syllabus-refine";
  const CACHE_KEY = namespace.constants?.storageKeys?.syllabusTexts || "unipa.syllabus.texts";
  const CACHE_LIMIT = 200;
  const CACHE_TEXT_LIMIT = 20000;
  const MAX_DEEP_FETCH = 30;
  const DEEP_FETCH_DELAY_MS = 350;
  let started = false;
  let observer = null;
  let timer = null;
  let keyword = "";
  let config = {};
  let running = false;
  let cancelRequested = false;
  let applyingFilter = false;

  function normalizeForSearch(value) {
    return String(value || "").normalize("NFKC").replace(/[\s　]+/g, " ").trim().toLowerCase();
  }

  function resultTable() {
    const area = document.getElementById("funcForm:jgyArea");
    if (!area) return null;
    return area.querySelector("table") || null;
  }

  function dataRows(table) {
    return Array.from(table.querySelectorAll("tr"))
      .filter((row) => !row.querySelector("th") && row.querySelector("td"));
  }

  function rowText(row) {
    return (row.innerText || row.textContent || "").replace(/[\s　]+/g, " ").trim();
  }

  function applyFilter() {
    const table = resultTable();
    if (!table) return;
    applyingFilter = true;
    try {
      const panel = ensurePanel(table);
      ensureDeepPanel();
      const words = keyword.split(/[\s　]+/).filter(Boolean).map(normalizeForSearch).filter(Boolean);
      let shown = 0;
      const rows = dataRows(table);
      rows.forEach((row) => {
        const haystack = normalizeForSearch(rowText(row));
        const hit = words.every((word) => haystack.includes(word));
        row.classList.toggle("unipa-user-hidden", !hit);
        if (hit) delete row.dataset.unipaHiddenReason;
        else row.dataset.unipaHiddenReason = HIDDEN_REASON;
        if (hit) shown += 1;
      });
      const count = panel.querySelector(`#${PANEL_ID}-count`);
      if (count) count.textContent = words.length ? `${shown} / ${rows.length}件` : `${rows.length}件`;
    } finally {
      applyingFilter = false;
    }
  }

  function scheduleApply() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try { applyFilter(); } catch (_error) { /* ignore */ }
    }, 150);
  }

  function ensurePanel(table) {
    let panel = document.getElementById(PANEL_ID);
    if (panel) return panel;
    panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.dataset.unipaExtension = "true";
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "結果内を絞り込み（科目・教員・曜日時限など、空白区切りでAND）";
    input.setAttribute("aria-label", "検索結果の絞り込み");
    input.value = keyword;
    input.addEventListener("input", () => {
      keyword = input.value;
      scheduleApply();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && input.value !== "") {
        event.preventDefault();
        keyword = "";
        input.value = "";
        applyFilter();
      }
    });
    const count = document.createElement("span");
    count.id = `${PANEL_ID}-count`;
    count.setAttribute("aria-live", "polite");
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "unipa-button";
    clear.textContent = "クリア";
    clear.addEventListener("click", () => {
      keyword = "";
      input.value = "";
      applyFilter();
      input.focus();
    });
    panel.append(input, count, clear);
    table.insertAdjacentElement("beforebegin", panel);
    return panel;
  }

  function columnIndexes(table) {
    const map = {};
    Array.from(table.querySelectorAll("th")).forEach((th) => {
      const label = ((th.innerText || th.textContent) || "").replace(/[\s　]+/g, "");
      if (map.title === undefined && label.includes("授業科目")) map.title = th.cellIndex;
      else if (map.teacher === undefined && label.includes("担当教員")) map.teacher = th.cellIndex;
      else if (map.time === undefined && label.includes("曜日時限")) map.time = th.cellIndex;
    });
    return map;
  }

  function rowInfo(row, map) {
    const cells = Array.from(row.querySelectorAll("td"));
    const textOf = (index) => {
      if (index == null || !cells[index]) return "";
      return ((cells[index].innerText || cells[index].textContent) || "").replace(/[\s　]+/g, " ").trim();
    };
    const link = row.querySelector("a[id$='jugyoKmkName']")
      || Array.from(row.querySelectorAll("a")).find((a) => (a.getAttribute("onclick") || "").includes("PrimeFaces.ab"))
      || row.querySelector("a");
    const title = textOf(map.title);
    const teacher = textOf(map.teacher);
    const time = textOf(map.time);
    return {
      title, teacher, time, link,
      key: [title, teacher, time].filter(Boolean).join("|")
    };
  }

  function visibleDialogs() {
    return Array.from(document.querySelectorAll(".ui-dialog")).filter((dlg) => {
      if (dlg.hidden || dlg.getAttribute("aria-hidden") === "true") return false;
      const style = getComputedStyle(dlg);
      return style.display !== "none" && style.visibility !== "hidden";
    });
  }

  function dialogBodyText(node) {
    return ((node.innerText || node.textContent) || "").replace(/[\s　]+/g, " ").trim();
  }

  function dialogText(dlg) {
    const parts = Array.from(dlg.querySelectorAll(".fr-box.fr-view"))
      .map(dialogBodyText)
      .filter(Boolean);
    if (parts.length) return parts.join("\n");
    const content = dlg.querySelector(".ui-dialog-content.ui-widget-content") || dlg.querySelector(".ui-dialog-content");
    return dialogBodyText(content || dlg);
  }

  async function readCache() {
    try {
      const result = await namespace.storage.read(CACHE_KEY);
      return result[CACHE_KEY] || {};
    } catch (_error) {
      // 読取失敗を空cacheと区別する (呼出側が全体上書きを止めるため)
      return null;
    }
  }

  async function writeCache(cache) {
    try {
      const keys = Object.keys(cache);
      if (keys.length > CACHE_LIMIT) {
        keys.sort((a, b) => String(cache[a]?.at || "") < String(cache[b]?.at || "") ? -1 : 1);
        keys.slice(0, keys.length - CACHE_LIMIT).forEach((key) => delete cache[key]);
      }
      await namespace.storage.write({ [CACHE_KEY]: cache });
    } catch (_error) { /* ignore */ }
  }

  async function waitForDialogText(before) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (cancelRequested) return null;
      const open = visibleDialogs();
      const target = open.find((dlg) => {
        const text = dialogText(dlg);
        return text.length > 50 && !before.has(text);
      }) || (before.size === 0 ? open.find((dlg) => dialogText(dlg).length > 50) : null);
      if (target) {
        const first = dialogText(target);
        await sleep(400);
        if (cancelRequested) return null;
        const second = dialogText(target);
        if (second.length >= first.length && second.length > 50) return target;
      }
      await sleep(250);
    }
    return null;
  }

  function closeDialog(dlg) {
    const closer = dlg.querySelector(".ui-dialog-titlebar-close");
    if (closer) (namespace.utils?.safeClick || ((node) => node.click()))(closer);
  }

  function markRowHit(row) {
    row.classList.add("unipa-syllabus-hit");
    const firstCell = row.querySelector("td");
    if (firstCell && !firstCell.querySelector(".unipa-syllabus-hit-badge")) {
      const badge = document.createElement("span");
      badge.className = "unipa-syllabus-hit-badge";
      badge.dataset.unipaExtension = "true";
      badge.textContent = "本文一致";
      firstCell.prepend(badge);
    }
  }

  async function runDeepSearch(rawWords, onStatus) {
    const table = resultTable();
    if (!table) return;
    const words = rawWords.map(normalizeForSearch).filter(Boolean);
    if (!words.length) {
      onStatus("語句を入力してください");
      return;
    }
    clearHitMarks();
    const map = columnIndexes(table);
    const entries = dataRows(table)
      .filter((row) => !row.classList?.contains?.("unipa-user-hidden"))
      .map((row) => ({ row, info: rowInfo(row, map) }))
      .filter((entry) => entry.info.link && entry.info.key);
    const loadedCache = await readCache();
    const cacheWritable = loadedCache !== null;
    const cache = loadedCache || {};
    let matched = 0;
    let checked = 0;
    let fetched = 0;
    let limitReached = false;
    let unsaved = 0;
    try {
      for (const entry of entries) {
        if (cancelRequested) break;
        onStatus(`確認中 ${checked + 1} / ${entries.length}件…`);
        let text = cache[entry.info.key]?.text;
        if (typeof text !== "string") {
          if (fetched >= MAX_DEEP_FETCH) {
            limitReached = true;
            break;
          }
          fetched += 1;
          const before = new Set(visibleDialogs().map(dialogText));
          (namespace.utils?.safeClick || ((node) => node.click()))(entry.info.link);
          const dlg = await waitForDialogText(before);
          if (dlg == null) continue;
          text = dialogText(dlg);
          closeDialog(dlg);
          const closeDeadline = Date.now() + 2000;
          while (Date.now() < closeDeadline && visibleDialogs().includes(dlg)) {
            await sleep(100);
          }
          await sleep(DEEP_FETCH_DELAY_MS);
          cache[entry.info.key] = { text: text.slice(0, CACHE_TEXT_LIMIT), at: new Date().toISOString() };
          unsaved += 1;
          if (unsaved >= 10) {
            if (cacheWritable) await writeCache(cache);
            unsaved = 0;
          }
        }
        checked += 1;
        const normalizedText = normalizeForSearch(text);
        if (words.every((word) => normalizedText.includes(word))) {
          matched += 1;
          markRowHit(entry.row);
        }
      }
    } finally {
      if (unsaved > 0 && cacheWritable) await writeCache(cache);
    }
    if (limitReached) {
      onStatus(`上限${MAX_DEEP_FETCH}件で停止しました。上の絞り込み欄で件数を絞ってから再実行してください（本文一致 ${matched} / ${checked}件）`);
    } else if (!cancelRequested) {
      onStatus(`完了：本文一致 ${matched} / ${checked}件`);
    } else {
      onStatus(`中断しました（本文一致 ${matched}件）`);
    }
  }

  function ensureDeepPanel() {
    let panel = document.getElementById(DEEP_ID);
    if (panel) return panel;
    const table = resultTable();
    const refine = document.getElementById(PANEL_ID);
    panel = document.createElement("div");
    panel.id = DEEP_ID;
    panel.dataset.unipaExtension = "true";
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "本文内の語句（空白区切りでAND）";
    input.setAttribute("aria-label", "シラバス本文の横断検索");
    const go = document.createElement("button");
    go.type = "button";
    go.className = "unipa-button is-primary";
    go.textContent = "本文まで検索";
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!running) go.click();
      } else if (event.key === "Escape" && input.value !== "") {
        event.preventDefault();
        input.value = "";
      }
    });
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "unipa-button";
    cancel.textContent = "中断";
    cancel.hidden = true;
    const status = document.createElement("span");
    status.id = `${DEEP_ID}-status`;
    status.setAttribute("aria-live", "polite");
    go.addEventListener("click", async () => {
      if (running) return;
      const words = input.value.split(/[\s　]+/).filter(Boolean);
      if (!words.length) {
        status.textContent = "語句を入力してください";
        input.focus();
        return;
      }
      running = true;
      cancelRequested = false;
      go.disabled = true;
      cancel.hidden = false;
      try {
        await runDeepSearch(words, (message) => { status.textContent = message; });
      } finally {
        running = false;
        go.disabled = false;
        cancel.hidden = true;
      }
    });
    cancel.addEventListener("click", () => {
      cancelRequested = true;
    });
    panel.append(input, go, cancel, status);
    if (refine) refine.insertAdjacentElement("afterend", panel);
    else if (table) table.insertAdjacentElement("beforebegin", panel);
    else return panel;
    return panel;
  }

  function clearHitMarks() {
    document.querySelectorAll(".unipa-syllabus-hit-badge").forEach((badge) => badge.remove());
    document.querySelectorAll("tr.unipa-syllabus-hit").forEach((row) => row.classList.remove("unipa-syllabus-hit"));
  }

  function scan() {
    const table = resultTable();
    if (!table) {
      document.getElementById(PANEL_ID)?.remove();
      document.getElementById(DEEP_ID)?.remove();
      return;
    }
    ensurePanel(table);
    ensureDeepPanel();
    applyFilter();
  }

  function isSyllabusPage() {
    if (resultTable()) return true;
    const loc = `${location.pathname}${location.search}`;
    if (/Kmh006/i.test(loc)) return true;
    const heading = document.querySelector("#funcHeader, #funcContent h1, #funcContent h2, .ui-breadcrumb")?.textContent || "";
    return /シラバス/.test(heading);
  }

  function start(settings) {
    config = settings || config || {};
    if (config.syllabusSearchToolsEnabled === false) {
      stop();
      return;
    }
    if (!isSyllabusPage()) {
      if (started) stop();
      return;
    }
    if (started) {
      scheduleApply();
      return;
    }
    started = true;
    scan();
    const watchRoot = document.getElementById("funcContent") || namespace.utils?.getObserveBodyRoot?.() || document.documentElement;
    if (!observer && watchRoot) {
      observer = new MutationObserver((mutations) => {
        if (applyingFilter) return;
        const onlySelf = mutations.every((m) => {
          const el = m.target instanceof Element ? m.target : m.target?.parentElement;
          if (el?.closest?.(`#${PANEL_ID}, #${DEEP_ID}, [data-unipa-extension]`)) return true;
          const nodes = [...(m.addedNodes || []), ...(m.removedNodes || [])];
          return nodes.length > 0 && nodes.every((n) => n.nodeType === 1 && n.matches?.("[data-unipa-extension], .unipa-syllabus-hit-badge"));
        });
        if (onlySelf) return;
        scheduleApply();
      });
      observer.observe(watchRoot, { childList: true, subtree: true });
    }
  }

  function stop() {
    cancelRequested = true;
    running = false;
    started = false;
    clearTimeout(timer);
    timer = null;
    observer?.disconnect();
    observer = null;
    document.getElementById(PANEL_ID)?.remove();
    document.getElementById(DEEP_ID)?.remove();
    document.querySelectorAll(`[data-unipa-hidden-reason="${HIDDEN_REASON}"]`).forEach((row) => {
      row.classList.remove("unipa-user-hidden");
      delete row.dataset.unipaHiddenReason;
    });
    clearHitMarks();
    keyword = "";
  }

  namespace.syllabusRefine = { start, stop, _helpers: { readCache } };
  globalThis.UnipaExt = namespace;
})();
