(function () {
  "use strict";

  // ポータル授業カード補助・履修授業曜日グループ化・ボタンアイコン化・時間割直行ジャンプ
  const namespace = globalThis.UnipaExt || {};
  const { el, createSvgIcon } = namespace.utils;
  const normalize = namespace.utils.normalizeText;

  const COLLAPSED_DAYS_KEY = "unipa.lesson.day.collapsed";
  const MINI_COPY_ICON_PATHS = ["M9 9h11v11H9z", "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"];
  const LESSON_BUTTON_ICON_PATHS = {
    syllabus: [
      "M2 4.5h6.5A3.5 3.5 0 0 1 12 8v12a2.5 2.5 0 0 0-2.5-2.5H2z",
      "M22 4.5h-6.5A3.5 3.5 0 0 0 12 8v12a2.5 2.5 0 0 1 2.5-2.5H22z"
    ],
    cp: [
      "M3 4.5h18a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z",
      "M8 21h8",
      "M12 17v4",
      "M7 9h4",
      "M7 12.5h9"
    ]
  };
  const LESSON_WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日", "その他"];

  let globalUiHooksBound = false;
  let getSettingsRef = () => ({});

  function readCollapsedDays() {
    try {
      const raw = localStorage.getItem(COLLAPSED_DAYS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_error) {
      return new Set();
    }
  }

  function toggleCollapsedDay(day) {
    const set = readCollapsedDays();
    if (set.has(day)) set.delete(day);
    else set.add(day);
    try {
      localStorage.setItem(COLLAPSED_DAYS_KEY, JSON.stringify(Array.from(set)));
    } catch (_error) {}
    return set.has(day);
  }

  function createMiniCopyIcon() {
    return createSvgIcon(MINI_COPY_ICON_PATHS, { size: 12, strokeWidth: 2 });
  }

  function enhancePortalLessonCards(settings) {
    const enabled = settings?.extensionEnabled !== false && settings?.portalLessonCardAssistEnabled !== false;
    document.querySelectorAll("#portalSchedule2 .lessonArea, #portalLessonList .lessonArea").forEach((card) => {
      card.querySelectorAll(".unipa-lesson-color-btn").forEach((n) => n.remove());
      if (!enabled) {
        card.querySelectorAll(".unipa-lesson-copy-btn").forEach((n) => n.remove());
        return;
      }
      const titleEl = card.querySelector(".lessonTitle");
      const btnArea = card.querySelector(".lessonBtnArea");
      const anchorParent = btnArea || titleEl?.parentElement || card.querySelector(".lessonMain");
      if (!anchorParent || !titleEl) return;
      const title = normalize(titleEl.textContent);
      const teacher = normalize(card.querySelector(".teacherName, a[onclick*='teacher'], .lessonMain a:not(.textTitle)")?.textContent);
      const room = normalize(card.querySelector(".roomName, .classroom")?.textContent);
      if (!card.querySelector(".unipa-lesson-copy-btn") && title) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "unipa-lesson-copy-btn";
        copyBtn.dataset.unipaExtension = "true";
        copyBtn.title = "授業名・教員情報をコピー";
        copyBtn.setAttribute("aria-label", `${title}の授業情報をコピー`);
        const initialIcon = createMiniCopyIcon();
        if (initialIcon) copyBtn.append(initialIcon);
        copyBtn.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();
          const payload = [title, teacher, room].filter(Boolean).join(" / ");
          let copied = false;
          if (typeof navigator.clipboard?.writeText === "function") {
            try {
              await navigator.clipboard.writeText(payload);
              copied = true;
            } catch (_error) {
              copied = false;
            }
          }
          if (!copied && typeof document.execCommand === "function" && document.body) {
            const temp = document.createElement("textarea");
            temp.value = payload;
            temp.setAttribute("readonly", "");
            temp.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
            document.body.append(temp);
            try {
              temp.select();
              copied = Boolean(document.execCommand("copy"));
            } catch (_error) {
              copied = false;
            } finally {
              temp.remove();
            }
          }
          if (!copyBtn.isConnected) return;
          clearTimeout(copyBtn._resetTimer);
          copyBtn.dataset.copied = copied ? "1" : "error";
          copyBtn.textContent = copied ? "済" : "失敗";
          copyBtn._resetTimer = window.setTimeout(() => {
            copyBtn._resetTimer = null;
            if (!copyBtn.isConnected) return;
            delete copyBtn.dataset.copied;
            copyBtn.textContent = "";
            const nextIcon = createMiniCopyIcon();
            if (nextIcon) copyBtn.append(nextIcon);
          }, 1200);
        });
        if (btnArea) btnArea.append(copyBtn);
        else titleEl.insertAdjacentElement("afterend", copyBtn);
      }
    });
  }

  function toggleWeekdayHeader(dayHeader) {
    if (!dayHeader || !dayHeader.dataset.weekdayKey) return;
    const day = dayHeader.dataset.weekdayKey;
    const collapsed = toggleCollapsedDay(day);
    dayHeader.classList.toggle("is-collapsed", collapsed);
    dayHeader.setAttribute("aria-expanded", String(!collapsed));
    const ul = dayHeader.parentElement;
    if (ul) {
      let active = false;
      Array.from(ul.children || []).sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0)).forEach((item) => {
        if (item === dayHeader) { active = true; return; }
        if (item.classList?.contains("unipa-lesson-weekday-header")) { active = false; return; }
        if (active) item.classList?.toggle?.("unipa-lesson-day-collapsed", collapsed);
      });
    }
  }

  function ensureGlobalUiHooks(getSettings) {
    if (typeof getSettings === "function") getSettingsRef = getSettings;
    if (globalUiHooksBound) return;
    globalUiHooksBound = true;
    document.addEventListener("click", (event) => {
      if (getSettingsRef()?.extensionEnabled === false) return;
      const dayHeader = event.target?.closest?.("#portalLessonList .unipa-lesson-weekday-header");
      if (dayHeader) toggleWeekdayHeader(dayHeader);
    });
    document.addEventListener("keydown", (event) => {
      if (getSettingsRef()?.extensionEnabled === false) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      const dayHeader = event.target?.closest?.("#portalLessonList .unipa-lesson-weekday-header");
      if (!dayHeader || !dayHeader.dataset.weekdayKey) return;
      event.preventDefault();
      toggleWeekdayHeader(dayHeader);
    });
  }

  function applySavedCollapsedDays() {
    const collapsedSet = readCollapsedDays();
    const ul = document.querySelector("#portalLessonList ul.ui-datalist-data");
    if (!ul) return;
    let currentDay = "";
    Array.from(ul.children || []).sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0)).forEach((item) => {
      if (item.classList?.contains("unipa-lesson-weekday-header")) {
        currentDay = item.dataset.weekdayKey || "";
        const isCollapsed = collapsedSet.has(currentDay);
        item.classList.toggle("is-collapsed", isCollapsed);
        item.setAttribute("aria-expanded", String(!isCollapsed));
        return;
      }
      if (currentDay && item.matches?.("li.ui-datalist-item")) {
        item.classList.toggle("unipa-lesson-day-collapsed", collapsedSet.has(currentDay));
      }
    });
  }

  function applyPortalLessonLayout(settings, getSettings) {
    ensureGlobalUiHooks(getSettings);
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    const active = route === "portal" && settings.extensionEnabled !== false;
    namespace.themeUtils?.applyLessonBoxAttributes?.(document.documentElement, settings, { active });
    if (route === "portal") {
      enhancePortalLessonCards(settings);
      applySavedCollapsedDays();
    }
  }

  function classifyLessonControl(control, getControlText) {
    if (!control) return "";
    if (control.dataset?.unipaLessonIcon === "syllabus" || control.dataset?.unipaLessonIcon === "cp") {
      return control.dataset.unipaLessonIcon;
    }
    const text = getControlText(control);
    if (/^シラバス(?:照会|紹介)/.test(text)) return "syllabus";
    if (/^クラスプロファイル/.test(text)) return "cp";
    return "";
  }

  function hideLessonButtonText(control) {
    const labelSpan = control.querySelector(".ui-button-text");
    if (labelSpan) {
      labelSpan.classList.add("unipa-lesson-btn-label");
      return;
    }
    Array.from(control.childNodes).forEach((node) => {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return;
      const wrap = document.createElement("span");
      wrap.className = "unipa-lesson-btn-label";
      wrap.dataset.unipaLessonTextWrap = "true";
      wrap.textContent = node.textContent;
      node.replaceWith(wrap);
    });
  }

  function restoreLessonButtonIcons() {
    document.querySelectorAll(".unipa-lesson-btn-svg").forEach((svg) => svg.remove());
    document.querySelectorAll("[data-unipa-lesson-text-wrap='true']").forEach((wrap) => {
      wrap.replaceWith(document.createTextNode(wrap.textContent || ""));
    });
    document.querySelectorAll(".unipa-lesson-btn-label").forEach((label) => label.classList.remove("unipa-lesson-btn-label"));
    document.querySelectorAll(".unipa-lesson-iconized").forEach((control) => {
      control.classList.remove("unipa-lesson-iconized");
      delete control.dataset.unipaLessonIcon;
      if (control.dataset.unipaAddedTitle) {
        control.removeAttribute("title");
        delete control.dataset.unipaAddedTitle;
      }
      if (control.dataset.unipaAddedAria) {
        control.removeAttribute("aria-label");
        delete control.dataset.unipaAddedAria;
      }
    });
    document.querySelectorAll(".unipa-lesson-btn-area-iconized").forEach((area) => area.classList.remove("unipa-lesson-btn-area-iconized"));
  }

  function extractWeekdayFromText(headText, titleText) {
    const periodMatch = String(headText || "").match(/([0-9０-９]+)/);
    const period = periodMatch
      ? Number(periodMatch[1].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)))
      : 95;
    let day = "";
    const headDay = String(headText || "").match(/^([月火水木金土日])(?:曜?日?)?(?:\s|$|[0-9０-９])/u)
      || String(headText || "").match(/([月火水木金土日])曜日?/u);
    if (headDay) {
      day = headDay[1];
    } else if (titleText) {
      const titleEndDay = String(titleText).match(/([月火水木金土日])曜日?(?:オンデマンド[^】\]\)）]*)?[】\]\)）\s]*$/u)
        || String(titleText).match(/([月火水木金土日])曜日?/u);
      if (titleEndDay) day = titleEndDay[1];
    }
    const dayIdx = LESSON_WEEKDAYS.indexOf(day);
    return {
      day: dayIdx >= 0 ? LESSON_WEEKDAYS[dayIdx] : "その他",
      dayIdx: dayIdx >= 0 ? dayIdx : LESSON_WEEKDAYS.length - 1,
      period
    };
  }

  function parseLessonWeekdayOrder(item) {
    return extractWeekdayFromText(
      normalize(item.querySelector(".lessonHead")?.textContent),
      normalize(item.querySelector(".lessonTitle")?.textContent)
    );
  }

  function clearLessonWeekdayHeaders() {
    document.querySelectorAll("#portalLessonList .unipa-lesson-weekday-header").forEach((node) => node.remove());
    document.querySelectorAll("#portalLessonList ul.ui-datalist-data > li.ui-datalist-item").forEach((node) => {
      node.classList.remove("unipa-lesson-day-collapsed");
      if (node.dataset.unipaWeekdayOrdered) {
        node.style.order = "";
        delete node.dataset.unipaWeekdayOrdered;
      }
    });
  }

  function organizeLessonListByWeekday(settings) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    if (route !== "portal" || settings?.extensionEnabled === false) {
      clearLessonWeekdayHeaders();
      return;
    }
    const ul = document.querySelector("#portalLessonList ul.ui-datalist-data");
    if (!ul) return;
    const rawItems = Array.from(ul.children || []).filter(
      (node) => node.matches?.("li.ui-datalist-item") && !node.classList?.contains("unipa-lesson-weekday-header")
    );
    if (!rawItems.length) return;

    const annotated = rawItems.map((li, index) => {
      const info = parseLessonWeekdayOrder(li);
      const titleText = normalize(li.querySelector(".lessonTitle")?.textContent);
      return { li, index, titleText, ...info };
    });

    const sorted = [...annotated].sort((a, b) =>
      (a.dayIdx - b.dayIdx) || (a.period - b.period) || (a.index - b.index)
    );
    const groups = [];
    sorted.forEach((entry) => {
      let grp = groups.find((g) => g.day === entry.day);
      if (!grp) {
        grp = { day: entry.day, entries: [] };
        groups.push(grp);
      }
      grp.entries.push(entry);
    });

    // UNIPA の collectData() は #funcForm 内の input の DOM 順を比較して未保存判定するため、
    // 既存の li.ui-datalist-item は DOM 上で移動せず CSS order で並べる。
    let orderRank = 1;
    const desiredItemOrders = new Map();
    const desiredHeaders = [];
    groups.forEach((g, grpIdx) => {
      desiredHeaders.push({
        day: g.day,
        count: String(g.entries.length),
        order: String(orderRank++),
        isFirst: grpIdx === 0
      });
      g.entries.forEach((entry) => {
        desiredItemOrders.set(entry.li, String(orderRank++));
      });
    });

    const currentHeaders = Array.from(ul.querySelectorAll(":scope > li.unipa-lesson-weekday-header"));
    const headersMatch = currentHeaders.length === desiredHeaders.length && desiredHeaders.every((dh, idx) => {
      const ch = currentHeaders[idx];
      return ch.dataset.weekdayKey === dh.day && ch.dataset.weekdayCount === dh.count && ch.style.order === dh.order;
    });
    const itemsMatch = rawItems.every((li) => li.style.order === desiredItemOrders.get(li));
    if (headersMatch && itemsMatch) return;

    ul.querySelectorAll(":scope > .unipa-lesson-weekday-header").forEach((node) => node.remove());
    desiredHeaders.forEach((dh) => {
      const headerLi = document.createElement("li");
      headerLi.className = `ui-datalist-item unipa-lesson-weekday-header ctrl-ignoreModify${dh.isFirst ? " is-first-group" : ""}`;
      headerLi.dataset.unipaExtension = "true";
      headerLi.dataset.weekdayKey = dh.day;
      headerLi.dataset.weekdayCount = dh.count;
      headerLi.style.order = dh.order;
      headerLi.setAttribute("role", "button");
      headerLi.tabIndex = 0;
      headerLi.setAttribute("aria-expanded", "true");
      headerLi.setAttribute("aria-label", `${dh.day === "その他" ? "その他" : `${dh.day}曜日`}の授業（${dh.count}件）を開閉`);
      const label = el("span", "unipa-lesson-weekday-label", dh.day === "その他" ? "その他" : `${dh.day}曜日`);
      const count = el("span", "unipa-lesson-weekday-count", dh.count);
      headerLi.append(label, count);
      ul.append(headerLi);
    });
    rawItems.forEach((li) => {
      li.style.order = desiredItemOrders.get(li) || "";
      li.dataset.unipaWeekdayOrdered = "1";
    });
  }

  function applyLessonButtonIcons(settings, getControlText) {
    const route = namespace.pageContext?.detectPageType?.() || document.documentElement.dataset.unipaPage || "";
    const enabled = route === "portal"
      && settings?.extensionEnabled !== false
      && settings?.portalLessonButtonIconsEnabled !== false;
    if (!enabled) {
      restoreLessonButtonIcons();
      return;
    }
    const controlSel = namespace.selectors?.DOM?.lessonBtnControl || "#portalSchedule2 .lessonBtnArea button, #portalSchedule2 .lessonBtnArea a";
    const areaSel = namespace.selectors?.DOM?.lessonBtnArea || "#portalSchedule2 .lessonBtnArea";
    document.querySelectorAll(controlSel).forEach((control) => {
      const kind = classifyLessonControl(control, getControlText);
      if (!kind) return;
      if (control.dataset.unipaLessonIcon === kind && control.querySelector(".unipa-lesson-btn-svg")) return;
      const fallbackLabel = kind === "syllabus" ? "シラバス照会" : "クラスプロファイル";
      if (!control.title) {
        control.title = fallbackLabel;
        control.dataset.unipaAddedTitle = "1";
      }
      if (!control.getAttribute("aria-label")) {
        control.setAttribute("aria-label", control.title || fallbackLabel);
        control.dataset.unipaAddedAria = "1";
      }
      control.dataset.unipaLessonIcon = kind;
      control.classList.add("unipa-lesson-iconized");
      control.closest(areaSel)?.classList?.add("unipa-lesson-btn-area-iconized");
      hideLessonButtonText(control);
      if (!control.querySelector(".unipa-lesson-btn-svg")) {
        const iconSvg = createSvgIcon(LESSON_BUTTON_ICON_PATHS[kind] || [], {
          className: "unipa-lesson-btn-svg",
          size: 16,
          strokeWidth: 1.9,
          extension: true
        });
        if (iconSvg) control.prepend(iconSvg);
      }
    });
  }

  function enhanceTimetableDirectJump(settings) {
    if (settings?.extensionEnabled === false) return;
    if (!namespace.courseColoring?.isTimetablePage?.()) {
      document.querySelectorAll(".unipa-tt-cp-jump").forEach((node) => node.remove());
      return;
    }
    const extract = namespace.courseColoring?.extractTimetableCourseName;
    const targets = new Map();
    document.querySelectorAll("[data-unipa-timetable-course]").forEach((node) => {
      const course = node.dataset.unipaTimetableCourse;
      if (course) targets.set(node, course);
    });
    if (!targets.size && typeof extract === "function") {
      document.querySelectorAll("#funcContent table, .zoneTimetable table").forEach((table) => {
        if (table.closest?.("[data-unipa-extension]")) return;
        const headers = Array.from(table.querySelectorAll("thead th, tr:first-child th")).map((th) => normalize(th.textContent));
        const weekdayCols = new Set();
        headers.forEach((txt, idx) => {
          if (/^[月火水木金土日](?:曜(?:日)?)?$/.test(txt)) weekdayCols.add(idx);
        });
        if (weekdayCols.size < 4) return;
        const hasColYobi = Boolean(table.querySelector("td.colYobi"));
        Array.from(table.querySelectorAll("tbody tr, tr")).filter((tr) => tr.querySelector("td")).forEach((row) => {
          Array.from(row.children).forEach((cell, idx) => {
            if (cell.tagName !== "TD") return;
            if (hasColYobi ? !cell.classList.contains("colYobi") : !weekdayCols.has(idx)) return;
            const course = extract(cell);
            if (course) targets.set(cell, course);
          });
        });
      });
    }
    targets.forEach((courseName, host) => {
      const mount = host.tagName === "TR" ? (host.querySelector("td:last-child") || host) : host;
      if (!mount || mount.querySelector(".unipa-tt-cp-jump")) return;
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "unipa-tt-cp-jump";
      jump.dataset.unipaExtension = "true";
      jump.dataset.unipaTimetableJump = courseName;
      jump.title = `「${courseName}」のクラスプロファイルを開く`;
      jump.setAttribute("aria-label", `「${courseName}」のクラスプロファイルを開く`);
      jump.textContent = "クラスプロファイル";
      jump.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        namespace.updateWizard?.openCourseDirect?.(courseName);
      });
      mount.append(jump);
    });
  }

  namespace.portalLessonEnhancer = {
    applyPortalLessonLayout,
    organizeLessonListByWeekday,
    clearLessonWeekdayHeaders,
    applyLessonButtonIcons,
    restoreLessonButtonIcons,
    enhanceTimetableDirectJump
  };
  globalThis.UnipaExt = namespace;
})();
