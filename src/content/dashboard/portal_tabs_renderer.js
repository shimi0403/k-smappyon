(function () {
  "use strict";

  // ポータル上部拡張タブ（履修授業の掲示 / テスト / 提出済み / 非表示）および公式タブアイコン付与
  const namespace = globalThis.UnipaExt || {};
  const { el, button } = namespace.utils;
  const domSelectors = namespace.selectors?.DOM || {};

  const OFFICIAL_EXT_TAB_SPECS = [
    { key: "lessonBulletins", liId: "unipa-ext-tab-lesson-bulletins-li", panelId: "unipa-ext-tab-lesson-bulletins", extKind: "lesson-bulletins-tab" },
    { key: "tests", liId: "unipa-ext-tab-tests-li", panelId: "unipa-ext-tab-tests", extKind: "tests-tab" },
    { key: "submitted", liId: "unipa-ext-tab-submitted-li", panelId: "unipa-ext-tab-submitted", extKind: "submitted-tab" },
    { key: "hidden", liId: "unipa-ext-tab-hidden-li", panelId: "unipa-ext-tab-hidden", extKind: "hidden-tab" }
  ];

  const PORTAL_TAB_ICON_PATHS = {
    important: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 8v4", "M12 16h.01"],
    deadline: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M12 6v6l4 2"],
    lessonBulletins: ["M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5z", "M8 7h8", "M8 11h6"],
    tests: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M9 13h6", "M9 17h3"],
    submitted: ["M22 11.08V12a10 10 0 1 1-5.93-9.14", "M9 11l3 3L22 4"],
    hidden: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"]
  };

  let activeOfficialExtTab = null;
  let officialSubmittedQuery = "";

  function resolveTabPanelByLink(anchor, nav = null, panelsWrap = null) {
    if (!anchor) return null;
    try {
      const hash = new URL(anchor.href, location.href).hash;
      if (hash && hash.length > 1) {
        const panel = document.getElementById(decodeURIComponent(hash.slice(1)));
        if (panel) return panel;
      }
    } catch (_error) {}
    const li = anchor.closest?.("li");
    const ariaControls = li?.getAttribute?.("aria-controls");
    if (ariaControls) {
      const panel = document.getElementById(ariaControls);
      if (panel) return panel;
    }
    if (nav && panelsWrap && li) {
      const officialLis = Array.from(nav.children || []).filter((item) => !item?.dataset?.unipaExtension);
      const officialPanels = Array.from(panelsWrap.children || []).filter((panel) => panel.classList?.contains?.("ui-tabs-panel") && !panel?.dataset?.unipaExtension);
      const idx = officialLis.indexOf(li);
      if (idx >= 0 && officialPanels[idx]) return officialPanels[idx];
    }
    return null;
  }

  function ensurePortalTabIcon(anchor, iconKey, labelText = null) {
    if (!anchor) return;
    const paths = PORTAL_TAB_ICON_PATHS[iconKey];
    if (labelText !== null) {
      let labelEl = anchor.querySelector?.(".unipa-portal-tab-label");
      if (!labelEl) {
        anchor.textContent = "";
        labelEl = el("span", "unipa-portal-tab-label", labelText);
        anchor.append(labelEl);
      } else if (labelEl.textContent !== labelText) {
        labelEl.textContent = labelText;
      }
    }
    if (!paths) return;
    const existingIcon = anchor.querySelector?.(".unipa-portal-tab-icon");
    if (!existingIcon) {
      const svg = namespace.utils?.createSvgIcon?.(paths, {
        className: "unipa-portal-tab-icon",
        size: 14,
        strokeWidth: 2,
        extension: true
      });
      if (svg) {
        svg.dataset.unipaTabIcon = iconKey;
        anchor.prepend?.(svg);
      }
    }
    anchor.closest?.("li")?.classList?.add?.("unipa-portal-tab-with-icon");
  }

  function createOfficialExtRow({ signClass, signText, title, date, from, leftControl, rightControl, extraBadge = null, onOpen, extraRowClass = "" }) {
    const li = el("li", `ui-datalist-item unipa-hidden-official-row unipa-ext-official-row${extraRowClass ? ` ${extraRowClass}` : ""}`);
    li.dataset.unipaExtension = "true";
    const wrap = el("span", "unipa-hidden-official-wrap");
    if (leftControl) wrap.append(leftControl);
    wrap.append(el("span", signClass, signText));
    if (extraBadge) wrap.append(extraBadge);
    if (date) wrap.append(el("span", "textDate unipa-hidden-date", date));
    if (typeof onOpen === "function") {
      const link = el("a", "ui-commandlink ui-widget textTitle unipa-hidden-title", title);
      link.href = "#";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        onOpen();
      });
      wrap.append(link);
    } else {
      wrap.append(el("span", "textTitle unipa-hidden-title", title));
    }
    if (from) wrap.append(el("span", "textFrom unipa-hidden-from", `[${from}]`));
    if (rightControl) wrap.append(rightControl);
    li.append(wrap);
    return li;
  }

  function syncOfficialSelection(officialLi, officialPanel, nav, officialPanels) {
    if (officialLi) {
      Array.from(nav?.children || []).forEach((li) => {
        if (li?.dataset?.unipaExtension) return;
        const isTarget = li === officialLi;
        li.classList?.toggle?.("ui-tabs-selected", isTarget);
        li.classList?.toggle?.("ui-state-active", isTarget);
        li.setAttribute?.("aria-selected", String(isTarget));
      });
    }
    if (officialPanel) {
      (officialPanels || []).forEach((panel) => {
        const isTarget = panel === officialPanel;
        panel.style.display = isTarget ? "block" : "none";
        if (isTarget) panel.classList?.remove?.("ui-helper-hidden");
        panel.setAttribute?.("aria-hidden", String(!isTarget));
      });
    }
  }

  function activateOfficialExtPanel(tabsRoot, activeKey, clickedAnchor = null) {
    const nav = tabsRoot?.querySelector?.(".ui-tabs-nav");
    const panelsWrap = tabsRoot?.querySelector?.(".ui-tabs-panels");
    if (!nav || !panelsWrap) return;

    const extLis = new Map();
    const extPanels = new Map();
    OFFICIAL_EXT_TAB_SPECS.forEach((spec) => {
      const li = document.getElementById(spec.liId);
      const panel = document.getElementById(spec.panelId);
      if (li) extLis.set(spec.key, li);
      if (panel) extPanels.set(spec.key, panel);
    });

    const allPanels = Array.from(panelsWrap.children || []).filter((node) => node.classList?.contains?.("ui-tabs-panel"));
    const isHiddenByExt = (node) => Boolean(node?.classList?.contains?.("unipa-user-hidden"));
    const setSupportEmptyHidden = (node, hidden) => {
      if (!node) return;
      if (hidden) {
        node.classList?.add?.("unipa-user-hidden");
        if (node.dataset) node.dataset.unipaHiddenReason = "portal-support-empty";
      } else if (node.dataset?.unipaHiddenReason === "portal-support-empty") {
        node.classList?.remove?.("unipa-user-hidden");
        delete node.dataset.unipaHiddenReason;
      }
    };
    const visibleOfficialLis = Array.from(nav.children || []).filter((li) => !li?.dataset?.unipaExtension && !isHiddenByExt(li));
    const portalSupportEl = tabsRoot.closest?.("#portalSupport") || document.getElementById?.("portalSupport") || null;
    if (!visibleOfficialLis.length && !extLis.size) {
      allPanels.forEach((panel) => {
        panel.style.display = "none";
        panel.setAttribute?.("aria-hidden", "true");
      });
      setSupportEmptyHidden(panelsWrap, true);
      const hasShortcutBtns = Boolean(nav.querySelector?.('li[data-unipa-extension="portal-nav-shortcut"]'));
      setSupportEmptyHidden(portalSupportEl, !hasShortcutBtns);
      return;
    }
    setSupportEmptyHidden(panelsWrap, false);
    setSupportEmptyHidden(portalSupportEl, false);

    const targetLi = activeKey ? extLis.get(activeKey) : null;
    const targetPanel = activeKey ? extPanels.get(activeKey) : null;

    if (targetLi && targetPanel) {
      Array.from(nav.children || []).forEach((li) => {
        const isTarget = li === targetLi;
        li.classList?.toggle?.("ui-tabs-selected", isTarget);
        li.classList?.toggle?.("ui-state-active", isTarget);
        li.setAttribute?.("aria-selected", String(isTarget));
      });
      allPanels.forEach((panel) => {
        const isTarget = panel === targetPanel;
        panel.style.display = isTarget ? "block" : "none";
        if (isTarget) panel.classList?.remove?.("ui-helper-hidden");
        panel.setAttribute?.("aria-hidden", String(!isTarget));
      });
      return;
    }

    const wasExtActive = Boolean(clickedAnchor) && (
      Array.from(extLis.values()).some((li) =>
        li.classList?.contains?.("ui-tabs-selected") || li.classList?.contains?.("ui-state-active")
      ) ||
      Array.from(extPanels.values()).some((panel) => panel.style?.display === "block")
    );

    extLis.forEach((li) => {
      li.classList?.remove?.("ui-tabs-selected", "ui-state-active");
      li.setAttribute?.("aria-selected", "false");
    });
    extPanels.forEach((panel) => {
      panel.style.display = "none";
      panel.setAttribute?.("aria-hidden", "true");
    });

    const officialPanels = allPanels.filter((panel) => !panel?.dataset?.unipaExtension);
    if (clickedAnchor) {
      if (wasExtActive || typeof window.PrimeFaces === "undefined") {
        const officialLi = clickedAnchor.closest?.("li");
        const officialPanel = resolveTabPanelByLink(clickedAnchor, nav, panelsWrap);
        syncOfficialSelection(officialLi, officialPanel, nav, officialPanels);
      }
      return;
    }

    const hasVisibleOfficialPanel = officialPanels.some((panel) =>
      !isHiddenByExt(panel) &&
      panel.style?.display !== "none" &&
      !panel.classList?.contains?.("ui-helper-hidden") &&
      panel.getAttribute?.("aria-hidden") !== "true"
    );
    if (hasVisibleOfficialPanel) return;

    const currentOfficialLi = visibleOfficialLis.find((li) =>
      li.classList?.contains?.("ui-tabs-selected") ||
      li.classList?.contains?.("ui-state-active") ||
      li.getAttribute?.("aria-selected") === "true"
    );
    const fallbackLi = currentOfficialLi || visibleOfficialLis[0] || null;
    if (!fallbackLi) {
      const fallbackExtKey = OFFICIAL_EXT_TAB_SPECS.map((spec) => spec.key).find((key) => extLis.has(key) && extPanels.has(key));
      if (fallbackExtKey) {
        const autoLi = extLis.get(fallbackExtKey);
        const autoPanel = extPanels.get(fallbackExtKey);
        Array.from(nav.children || []).forEach((li) => {
          const isTarget = li === autoLi;
          li.classList?.toggle?.("ui-tabs-selected", isTarget);
          li.classList?.toggle?.("ui-state-active", isTarget);
          li.setAttribute?.("aria-selected", String(isTarget));
        });
        allPanels.forEach((panel) => {
          const isTarget = panel === autoPanel;
          panel.style.display = isTarget ? "block" : "none";
          if (isTarget) panel.classList?.remove?.("ui-helper-hidden");
          panel.setAttribute?.("aria-hidden", String(!isTarget));
        });
      }
      return;
    }
    const fallbackPanel = resolveTabPanelByLink(fallbackLi?.querySelector?.("a"), nav, panelsWrap)
      || officialPanels.find((panel) => !isHiddenByExt(panel))
      || null;
    syncOfficialSelection(fallbackLi, fallbackPanel, nav, officialPanels);
  }

  function renderSearchableExtTabPanel({
    panel,
    state,
    cfg,
    searchId,
    placeholder,
    noMatchPrefix,
    queryValue,
    onQueryChange,
    getItems,
    filterItems,
    fullSig,
    deps
  }) {
    let searchInput = panel.querySelector(`#${searchId}`);
    let countEl = panel.querySelector(".unipa-submitted-search__count");
    let resultsHost = panel.querySelector(".unipa-submitted-results");
    const renderRows = (sourceItems, q, activeState = deps.getLastState() || state) => {
      if (!resultsHost) return;
      resultsHost.textContent = "";
      const filtered = filterItems(sourceItems, q, activeState);
      if (countEl) countEl.textContent = `${filtered.length}/${sourceItems.length}件`;
      if (!sourceItems.length) {
        resultsHost.append(el("div", "unipa-hidden-official-empty", cfg.empty));
        return;
      }
      if (!filtered.length) {
        resultsHost.append(el("div", "unipa-hidden-official-empty", `「${String(q || "").trim()}」に一致する${noMatchPrefix}はありません。`));
        return;
      }
      const list = el("ul", "ui-datalist-data unipa-hidden-official-list");
      filtered.forEach((item) => list.append(cfg.buildRow(item)));
      resultsHost.append(list);
    };
    let rebuilt = false;
    if (!searchInput || !resultsHost) {
      rebuilt = true;
      panel.textContent = "";
      const { bar, input, count } = deps.createSubmittedSearchBar({
        id: searchId,
        value: queryValue,
        totalCount: cfg.items.length,
        filteredCount: filterItems(cfg.items, queryValue, state).length,
        placeholder,
        onInput: (q) => {
          onQueryChange(q);
          const curState = deps.getLastState() || state;
          renderRows(getItems(curState), q, curState);
        }
      });
      searchInput = input;
      countEl = count;
      resultsHost = el("div", "unipa-submitted-results");
      panel.append(bar, resultsHost);
    }
    if (rebuilt || panel.dataset?.unipaTabSig !== fullSig) {
      renderRows(cfg.items, queryValue, state);
      if (panel.dataset) panel.dataset.unipaTabSig = fullSig;
    }
  }

  function renderOfficialExtensionTabs(state, deps) {
    if (!state) return;
    const tabsRoot = document.querySelector?.("#portalSupport .ui-tabs");
    const nav = tabsRoot?.querySelector?.(".ui-tabs-nav");
    const panelsWrap = tabsRoot?.querySelector?.(".ui-tabs-panels");
    if (!tabsRoot || !nav || !panelsWrap) return;

    if (!nav.dataset.unipaHiddenBind) {
      nav.dataset.unipaHiddenBind = "1";
      nav.addEventListener("click", (event) => {
        const link = event.target?.closest?.("li > a");
        const li = link?.closest?.("li");
        if (!li || !nav.contains(li)) return;
        if (li.dataset?.unipaExtension === "shortcut-tab" || li.dataset?.unipaExtension === "portal-nav-shortcut") return;
        const extKey = li.dataset?.unipaExtKey || null;
        if (extKey) {
          event.preventDefault();
          event.stopPropagation();
          activeOfficialExtTab = extKey;
          activateOfficialExtPanel(tabsRoot, extKey);
          if (extKey === "lessonBulletins") {
            const rawCount = (deps.getLastState() || state)?.lessonBulletins?.length || 0;
            if (rawCount === 0) {
              Promise.resolve(namespace.deadlineDashboard?.rescan?.()).catch(() => {});
            }
          }
          return;
        }
        activeOfficialExtTab = null;
        activateOfficialExtPanel(tabsRoot, null, link);
      });
      nav.addEventListener("keydown", (event) => {
        const currentLi = event.target?.closest?.("li[role='tab']");
        if (!currentLi || !nav.contains(currentLi)) return;
        const isExt = Boolean(currentLi.dataset?.unipaExtKey);
        if (isExt && event.key === " ") {
          const link = currentLi.querySelector?.("a");
          if (link) {
            event.preventDefault();
            link.click();
          }
          return;
        }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const visibleTabs = Array.from(nav.children || []).filter((li) => (
          li.getAttribute?.("role") === "tab"
          && !li.classList?.contains?.("unipa-user-hidden")
          && li.dataset?.unipaExtension !== "shortcut-tab"
          && li.dataset?.unipaExtension !== "portal-nav-shortcut"
        ));
        const idx = visibleTabs.indexOf(currentLi);
        if (idx < 0 || !visibleTabs.length) return;
        event.preventDefault();
        let next = idx;
        if (event.key === "ArrowLeft") next = (idx - 1 + visibleTabs.length) % visibleTabs.length;
        else if (event.key === "ArrowRight") next = (idx + 1) % visibleTabs.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = visibleTabs.length - 1;
        const nextLi = visibleTabs[next];
        (nextLi?.querySelector?.("a") || nextLi)?.focus?.();
      });
    }

    const lessonBulletinList = deps.visibleLessonBulletins(state);
    const testsList = deps.visibleTests(state);
    const submittedList = deps.submittedAssignmentItems(state);
    const hiddenList = deps.hiddenEntries(state);
    const hasKnownCourseSource = Boolean(
      (state?.enrolledCourses || []).length
      || document.querySelector?.("#portalLessonList .lessonArea, #portalSchedule2 .lessonArea")
    );

    const configs = {
      lessonBulletins: {
        visible: state.settings?.showLessonBulletinTab !== false,
        label: lessonBulletinList.length ? `履修授業の掲示 (${lessonBulletinList.length})` : "履修授業の掲示",
        items: lessonBulletinList,
        empty: hasKnownCourseSource
          ? "履修授業の掲示はありません。"
          : "現在表示できる履修授業の掲示はありません。下の「履修授業」タブや「掲示」画面を開くと履修科目の掲示が自動取得されます。",
        buildRow: (entry) => {
          const trashBtn = deps.createTrashButton(entry.title, (target) => deps.toggleHiddenItem(deps.getLastState() || state, target, true));
          trashBtn._unipaItemData = entry;
          const fallbackSpec = deps.signSpecForType(entry.type);
          const signClass = entry.signClass || fallbackSpec.signClass;
          const signText = entry.signText || fallbackSpec.signText;
          const newBadge = entry.isNew ? el("span", "unipa-lesson-bulletin-new", "新着") : null;
          const row = createOfficialExtRow({
            signClass,
            signText,
            extraBadge: newBadge,
            title: entry.title,
            date: entry.date,
            from: entry.lessonName || entry.from,
            leftControl: trashBtn,
            onOpen: () => deps.openLessonBulletinItem(entry),
            extraRowClass: "is-lesson-bulletin-entry"
          });
          if (state?.settings?.courseColorCodingEnabled !== false && entry.lessonName) {
            const palette = namespace.courseColors?.colorForCourse?.(entry.lessonName);
            if (palette?.border) row.style?.setProperty?.("--unipa-lesson-accent", palette.border);
          }
          return row;
        }
      },
      tests: {
        visible: state.settings?.showTestsTab !== false && testsList.length > 0,
        label: "テスト",
        items: testsList,
        empty: "",
        buildRow: (entry) => {
          const trashBtn = deps.createTrashButton(entry.title, (target) => deps.toggleHiddenItem(deps.getLastState() || state, target, true));
          trashBtn._unipaItemData = entry;
          return createOfficialExtRow({
            signClass: "signPortal signPortalTest signPortalLetterSpace unipa-kind-test",
            signText: "テスト",
            title: entry.title,
            date: entry.date,
            from: entry.lessonName,
            leftControl: trashBtn,
            rightControl: entry.statusText ? el("span", "unipa-ext-official-status", entry.statusText) : null,
            onOpen: () => deps.openTaskItem(entry)
          });
        }
      },
      submitted: {
        visible: state.settings?.showSubmittedTab !== false,
        label: submittedList.length ? `提出済み (${submittedList.length})` : "提出済み",
        items: submittedList,
        empty: "提出済みの課題はありません。",
        buildRow: (entry) => createOfficialExtRow({
          signClass: "signPortal signPortalKadai signPortalLetterSpace unipa-kind-task",
          signText: "課題",
          title: entry.title,
          date: entry.date,
          from: entry.lessonName,
          rightControl: button("未提出に戻す", "unipa-text-button unipa-restore-btn", async () => {
            await namespace.submissionHandler.setSubmitted(entry, false);
            namespace.deadlineDashboard?.rescan?.();
          }),
          onOpen: () => deps.openTaskItem(entry),
          extraRowClass: "is-submitted-entry"
        })
      },
      hidden: {
        visible: state.settings?.showHiddenTab !== false,
        label: hiddenList.length ? `非表示 (${hiddenList.length})` : "非表示",
        items: hiddenList,
        empty: "非表示にした項目はありません。掲示パネル左側のゴミ箱アイコンから追加できます。",
        buildRow: (entry) => {
          const restoreBtn = deps.createTrashButton(entry.title, (item) => deps.toggleHiddenItem(deps.getLastState() || state, item, false), { restore: true });
          restoreBtn._unipaItemData = entry;
          const spec = deps.signSpecForType(entry.type);
          return createOfficialExtRow({
            signClass: spec.signClass,
            signText: spec.signText,
            title: entry.title,
            date: entry.date,
            from: entry.lessonName,
            leftControl: restoreBtn,
            rightControl: button("元に戻す", "unipa-text-button unipa-restore-btn", () => deps.toggleHiddenItem(deps.getLastState() || state, entry, false))
          });
        }
      }
    };

    const shortcutAnchor = nav.querySelector('li[data-unipa-extension="portal-nav-shortcut"], li[data-unipa-extension="shortcut-tab"]');
    OFFICIAL_EXT_TAB_SPECS.forEach((spec) => {
      const cfg = configs[spec.key];
      let li = document.getElementById(spec.liId);
      let panel = document.getElementById(spec.panelId);
      if (!cfg.visible) {
        if (activeOfficialExtTab === spec.key) activeOfficialExtTab = null;
        li?.remove();
        panel?.remove();
        return;
      }
      if (!li) {
        li = el("li", "ui-state-default ui-corner-top");
        li.id = spec.liId;
        li.setAttribute("role", "tab");
        li.setAttribute("aria-controls", spec.panelId);
        li.dataset.unipaExtension = spec.extKind;
        li.dataset.unipaExtKey = spec.key;
        const anchor = el("a", "", "");
        anchor.href = `#${spec.panelId}`;
        li.append(anchor);
        if (shortcutAnchor) nav.insertBefore(li, shortcutAnchor);
        else nav.append(li);
      }
      const tabAnchor = li.querySelector("a");
      if (tabAnchor) ensurePortalTabIcon(tabAnchor, spec.key, cfg.label);

      if (!panel) {
        panel = el("div", "ui-tabs-panel ui-widget-content ui-corner-bottom unipa-ext-tab-panel");
        panel.id = spec.panelId;
        panel.setAttribute("role", "tabpanel");
        panel.setAttribute("aria-labelledby", spec.liId);
        panel.dataset.unipaExtension = spec.extKind;
        panel.dataset.unipaExtPanel = spec.key;
        panelsWrap.append(panel);
      }
      const buildSig = cfg.items.length
        ? cfg.items.map((item) => `${item.id || item.title}:${item.lessonName || ""}:${item.date || ""}:${item.statusText || ""}:${item.type || ""}`).join("|")
        : `empty:${cfg.empty}`;
      if (spec.key === "submitted") {
        const detailsSig = Object.entries(state?.assignmentDetails || {})
          .map(([key, detail]) => [
            key,
            detail?.updatedAt || detail?.submittedAt || "",
            detail?.detail || "",
            Array.isArray(detail?.attachmentNames) ? detail.attachmentNames.join(",") : ""
          ].join(":"))
          .join("|");
        const searchId = (domSelectors.officialSubmittedSearch || "#unipa-official-submitted-search").replace(/^#/, "");
        renderSearchableExtTabPanel({
          panel,
          state,
          cfg,
          searchId,
          placeholder: "提出済み課題を検索（課題名・科目・本文）",
          noMatchPrefix: "提出済み課題",
          queryValue: officialSubmittedQuery,
          onQueryChange: (q) => { officialSubmittedQuery = q; },
          getItems: deps.submittedAssignmentItems,
          filterItems: deps.filterSubmittedEntries,
          fullSig: `${buildSig}#d${detailsSig}`,
          deps
        });
      } else {
        const panelSig = spec.key === "lessonBulletins"
          ? `${buildSig}#lb:${cfg.items.map((item) => `${item.isNew ? 1 : 0}:${item.source || ""}:${item.from || ""}`).join("|")}#c:${state?.settings?.courseColorCodingEnabled !== false ? 1 : 0}#hc:${hasKnownCourseSource ? 1 : 0}`
          : buildSig;
        if (panel.dataset?.unipaTabSig !== panelSig || !panel.children.length) {
          panel.textContent = "";
          if (!cfg.items.length) {
            panel.append(el("div", "unipa-hidden-official-empty", cfg.empty));
          } else {
            const list = el("ul", "ui-datalist-data unipa-hidden-official-list");
            cfg.items.forEach((item) => list.append(cfg.buildRow(item)));
            panel.append(list);
          }
          if (panel.dataset) panel.dataset.unipaTabSig = panelSig;
        }
      }
    });

    Array.from(nav.children || []).forEach((li) => {
      if (li?.dataset?.unipaExtension) return;
      const anchor = li.querySelector?.("a");
      if (!anchor) return;
      const label = deps.cleanDomText(anchor);
      if (label === "重要") ensurePortalTabIcon(anchor, "important");
      else if (label === "期限あり") ensurePortalTabIcon(anchor, "deadline");
    });

    activateOfficialExtPanel(tabsRoot, activeOfficialExtTab);
  }

  function cleanup() {
    activeOfficialExtTab = null;
    officialSubmittedQuery = "";
    const tabsRoot = document.querySelector?.("#portalSupport .ui-tabs");
    if (tabsRoot) activateOfficialExtPanel(tabsRoot, null);
    OFFICIAL_EXT_TAB_SPECS.forEach((spec) => {
      document.getElementById(spec.liId)?.remove();
      document.getElementById(spec.panelId)?.remove();
    });
  }

  namespace.portalTabsRenderer = {
    OFFICIAL_EXT_TAB_SPECS,
    renderOfficialExtensionTabs,
    activateOfficialExtPanel,
    cleanup
  };
  globalThis.UnipaExt = namespace;
})();
