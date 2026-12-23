import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

function makeDomNode(opts = {}) {
  const classes = new Set(String(opts.className || "").split(/\s+/).filter(Boolean));
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const listeners = new Map();
  let children = opts.children || [];
  let text = opts.textContent;
  let parentElement = opts.parentElement || null;

  const matchesToken = (target, tok) => {
    if (!tok) return true;
    const tag = (target.tagName || "DIV").toUpperCase();
    const clsList = String(target.className || "").split(/\s+/).filter(Boolean);
    const idVal = target.id || "";
    const parts = tok.match(/(?:^[a-zA-Z0-9_-]+|[#.][a-zA-Z0-9_-]+|\[[^\]]+\])/g);
    if (!parts) return false;
    return parts.every((p) => {
      if (p.startsWith("#")) return idVal === p.slice(1);
      if (p.startsWith(".")) return clsList.includes(p.slice(1));
      if (p.startsWith("[")) {
        if (p.includes("data-unipa-extension")) return Boolean(target.dataset?.unipaExtension);
        const endMatch = p.match(/^\[id\$=['"]([^'"]+)['"]\]$/);
        if (endMatch) return idVal.endsWith(endMatch[1]);
        const eqMatch = p.match(/^\[id=['"]([^'"]+)['"]\]$/);
        if (eqMatch) return idVal === eqMatch[1];
        const hasAttr = p.match(/^\[([a-zA-Z0-9_-]+)\]$/);
        if (hasAttr) return target.hasAttribute?.(hasAttr[1]);
        const eqAttr = p.match(/^\[([a-zA-Z0-9_-]+)=['"]([^'"]+)['"]\]$/);
        if (eqAttr) return target.getAttribute?.(eqAttr[1]) === eqAttr[2];
        return false;
      }
      return tag === p.toUpperCase();
    });
  };

  const matchesSimple = (sel, target = node) => {
    const trimmed = String(sel || "").trim();
    if (!trimmed) return false;
    if (trimmed.includes(",")) return trimmed.split(",").some((part) => matchesSimple(part, target));
    const segments = trimmed.split(/\s+/).filter(Boolean);
    if (segments.length <= 1) return matchesToken(target, segments[0]);
    if (!matchesToken(target, segments[segments.length - 1])) return false;
    let cur = target.parentElement;
    for (let i = segments.length - 2; i >= 0; i -= 1) {
      while (cur && !matchesToken(cur, segments[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  };

  const collectText = (n) => {
    if (typeof n._rawText === "string") return n._rawText;
    return (n.children || []).map(collectText).join(" ");
  };

  const node = {
    tagName: String(opts.tagName || "DIV").toUpperCase(),
    id: opts.id || "",
    _rawText: text,
    get textContent() {
      return collectText(this);
    },
    set textContent(v) {
      this._rawText = String(v ?? "");
      if (!v) children = [];
    },
    get innerText() {
      return collectText(this);
    },
    get className() {
      return Array.from(classes).join(" ");
    },
    set className(v) {
      classes.clear();
      String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
    },
    dataset: { ...(opts.dataset || {}) },
    style: {
      setProperty: (k, v) => { node.style[k] = v; },
      removeProperty: (k) => { delete node.style[k]; }
    },
    tabIndex: 0,
    focus: () => {},
    prepend: (...items) => {
      items.reverse().forEach((item) => {
        if (typeof item === "string") {
          children.unshift(makeDomNode({ tagName: "#TEXT", textContent: item, parentElement: node }));
        } else if (item && typeof item === "object") {
          if (item.tagName === "#FRAG") {
            const kids = [...item.children];
            kids.reverse().forEach((k) => {
              k.parentElement = node;
              children.unshift(k);
            });
            return;
          }
          item.parentElement = node;
          children.unshift(item);
        }
      });
    },
    insertAdjacentElement: (pos, elNode) => {
      if (!elNode) return elNode;
      if (pos === "afterbegin") {
        node.prepend(elNode);
        return elNode;
      }
      if (!parentElement || !Array.isArray(parentElement.childrenList || parentElement.children)) return elNode;
      const list = parentElement.children;
      const idx = list.indexOf(node);
      if (idx < 0) return elNode;
      elNode.parentElement = parentElement;
      if (pos === "beforebegin") list.splice(idx, 0, elNode);
      else if (pos === "afterend") list.splice(idx + 1, 0, elNode);
      return elNode;
    },
    isConnected: opts.isConnected !== false,
    offsetWidth: opts.offsetWidth ?? 40,
    href: opts.href || "",
    get parentElement() {
      return parentElement;
    },
    set parentElement(p) {
      parentElement = p;
    },
    get children() {
      return children;
    },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (x, force) => {
        const next = force === undefined ? !classes.has(x) : Boolean(force);
        if (next) classes.add(x);
        else classes.delete(x);
        return next;
      },
      contains: (x) => classes.has(x)
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    hasAttribute: (k) => attrs.has(k),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener: (type, fn) => {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    click: () => {
      const evt = { preventDefault: () => {}, stopPropagation: () => {}, currentTarget: node, target: node };
      (listeners.get("click") || []).forEach((fn) => fn(evt));
    },
    removeEventListener: () => {},
    closest: (sel) => {
      let cur = node;
      while (cur) {
        if (cur._matchOverride?.(sel) || matchesSimple(sel, cur)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    cloneNode: (deep = false) => {
      const cloned = makeDomNode({
        tagName: node.tagName,
        id: node.id,
        className: node.className,
        textContent: typeof node._rawText === "string" ? node._rawText : undefined,
        dataset: { ...node.dataset },
        attrs: Object.fromEntries(attrs.entries()),
        _matchOverride: opts._matchOverride
      });
      if (deep && Array.isArray(children) && children.length) {
        cloned.append(...children.map((c) => c.cloneNode(true)));
      }
      return cloned;
    },
    append: (...items) => {
      items.forEach((item) => {
        if (typeof item === "string") {
          children.push(makeDomNode({ tagName: "SPAN", textContent: item, parentElement: node }));
          return;
        }
        if (item && typeof item === "object") {
          if (item.tagName === "#FRAG") {
            const kids = [...item.children];
            kids.forEach((k) => { k.parentElement = node; children.push(k); });
            return;
          }
          item.parentElement = node;
          children.push(item);
        }
      });
    },
    appendChild: (item) => {
      node.append(item);
      return item;
    },
    get childrenList() {
      return children;
    },
    insertBefore: (newNode, refNode) => {
      if (!newNode) return newNode;
      newNode.parentElement = node;
      const idx = refNode ? children.indexOf(refNode) : -1;
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    remove: () => {
      if (parentElement && Array.isArray(parentElement.children)) {
        const idx = parentElement.children.indexOf(node);
        if (idx >= 0) parentElement.children.splice(idx, 1);
      }
      parentElement = null;
    },
    matches: (sel) => node._matchOverride?.(sel) || matchesSimple(sel),
    querySelector: (sel) => node.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => {
      const results = [];
      const walk = (cur) => {
        (cur.children || []).forEach((child) => {
          if (child.matches?.(sel)) results.push(child);
          walk(child);
        });
      };
      walk(node);
      return results;
    }
  };
  if (opts._matchOverride) node._matchOverride = opts._matchOverride;
  children.forEach((c) => {
    if (c && typeof c === "object") c.parentElement = node;
  });
  return node;
}

function loadEnv({ route = "portal", store = {}, docRoot = null } = {}) {
  let backingStore = JSON.parse(JSON.stringify(store));
  const rootEl = docRoot || makeDomNode({ tagName: "BODY" });
  const docHtml = makeDomNode({ tagName: "HTML", dataset: { unipaPage: route } });
  const bySelector = (sel) => {
    const parts = String(sel || "").split(",").map((s) => s.trim()).filter(Boolean);
    const out = [];
    const seen = new Set();
    const walk = (n) => {
      if (parts.some((p) => n.matches?.(p)) && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
      (n.children || []).forEach(walk);
    };
    walk(rootEl);
    return out;
  };

  globalThis.window = { setTimeout, clearTimeout };
  globalThis.window.top = globalThis.window;
  globalThis.location = { href: "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml", pathname: "/uprx/up/pk/pky001/Pky00102.xhtml" };
  globalThis.chrome = {
    runtime: { id: "test-ext-id" },
    storage: {
      local: {
        get: async (req) => {
          if (Array.isArray(req)) return Object.fromEntries(req.map((k) => [k, backingStore[k]]));
          if (typeof req === "string") return { [req]: backingStore[req] };
          return { ...backingStore };
        },
        set: async (patch) => {
          backingStore = { ...backingStore, ...JSON.parse(JSON.stringify(patch)) };
        },
        remove: async (keys) => {
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete backingStore[k]);
        }
      }
    }
  };
  globalThis.document = {
    documentElement: docHtml,
    body: rootEl,
    title: "K-SMAPYⅡ",
    createElement: (tag) => makeDomNode({ tagName: tag }),
    createTextNode: (txt) => makeDomNode({ tagName: "#TEXT", textContent: txt }),
    createDocumentFragment: () => makeDomNode({ tagName: "#FRAG" }),
    getElementById: (id) => {
      const walk = (n) => {
        if (n.id === id) return n;
        for (const c of n.children || []) {
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(rootEl);
    },
    querySelector: (sel) => bySelector(sel)[0] || null,
    querySelectorAll: (sel) => bySelector(sel),
    addEventListener: () => {}
  };

  globalThis.UnipaExt = {
    pageContext: {
      markDocument: () => ({ route }),
      detectPageType: () => route,
      ROUTES: {}
    }
  };

  const modules = [
    "src/shared/constants.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/shared/selectors.js",
    "src/content/dashboard/constants.js",
    "src/content/dashboard/classification_utils.js",
    "src/content/dashboard/date_utils.js",
    "src/content/dashboard/deadline_harvest.js",
    "src/content/dashboard/data_processor.js",
    "src/content/dashboard/scanner.js",
    "src/content/dashboard/submission_handler.js",
    "src/content/dashboard/portal_tabs_renderer.js",
    "src/content/dashboard/ui_renderer.js",
    "src/content/dashboard/dashboard.js"
  ];
  for (const rel of modules) {
    new Function(fs.readFileSync(path.join(root, "..", rel), "utf8"))();
  }
  return {
    ns: globalThis.UnipaExt,
    getStore: () => backingStore,
    setStore: (next) => { backingStore = JSON.parse(JSON.stringify(next)); }
  };
}

test("scanner.parseEnqStatus: .signAlreadyAns 付きでも文言不明や回答中を answered にしない", () => {
  const { ns } = loadEnv();
  const inProgress = makeDomNode({ tagName: "SPAN", className: "sign signAlreadyAns", textContent: "回答中" });
  const ambiguous = makeDomNode({ tagName: "SPAN", className: "sign signAlreadyAns", textContent: "" });
  const answered = makeDomNode({ tagName: "SPAN", className: "sign signAlreadyAns", textContent: "回答済" });

  assert.equal(ns.scanner.parseEnqStatus(inProgress), "in_progress");
  assert.notEqual(ns.scanner.parseEnqStatus(ambiguous), "answered", ".signAlreadyAns クラスだけで回答済みにしない");
  assert.equal(ns.scanner.parseEnqStatus(answered), "answered");
});

test("scanner.scanProfileTests: testStateList などヘッダ列違いで未受験を提出済に誤分類せずグループ名を科目名にしない", () => {
  const thCourse = makeDomNode({ tagName: "TH", id: "funcForm:testStateList:col_courseName", textContent: "コース" });
  const thName = makeDomNode({ tagName: "TH", id: "funcForm:testStateList:col_testName", textContent: "テスト名" });
  const thEnd = makeDomNode({ tagName: "TH", id: "funcForm:testStateList:col_testjisEndDatetime", textContent: "テスト終了日時" });
  const thCond = makeDomNode({ tagName: "TH", id: "funcForm:testStateList:col_testjisDatetime", textContent: "テスト実施日時" });
  const thStatus = makeDomNode({ tagName: "TH", id: "funcForm:testStateList:col_testStatus", textContent: "ステータス" });
  const thead = makeDomNode({ tagName: "THEAD", children: [makeDomNode({ tagName: "TR", children: [thCourse, thName, thEnd, thCond, thStatus] })] });

  // 注意: mjsCount(未提出) 列は存在しない、conductedAt(実施日時) は入力あり、status は「未受験」
  const row1 = makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": "0" },
    children: [
      makeDomNode({ tagName: "TD", textContent: "民法入門 【月曜1限】" }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "A", textContent: "第2回小テスト" })] }),
      makeDomNode({ tagName: "TD", textContent: "2099/12/01 23:59" }),
      makeDomNode({ tagName: "TD", textContent: "2099/11/10 10:00" }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "sign", textContent: "未受験" })] })
    ]
  });

  // 2テーブル目: testList で courseName 無し・cpTopArea も無し -> group名(確認テスト) を lessonName に混入させない
  const thGrp = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testGrp", textContent: "テストグループ名" });
  const thName2 = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testName", textContent: "テスト名" });
  const thStart2 = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testjisStartDatetime", textContent: "テスト開始日時" });
  const thEnd2 = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testjisEndDatetime", textContent: "テスト終了日時" });
  const thSt2 = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testStatus", textContent: "ステータス" });
  const thMjs2 = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_mjsCount", textContent: "未提出" });
  const thead2 = makeDomNode({ tagName: "THEAD", children: [makeDomNode({ tagName: "TR", children: [thGrp, thName2, thStart2, thEnd2, thSt2, thMjs2] })] });
  const row2 = makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": "0" },
    children: [
      makeDomNode({ tagName: "TD", textContent: "確認テスト" }),
      makeDomNode({ tagName: "TD", className: "colSizeTestName", children: [makeDomNode({ tagName: "A", textContent: "中間テスト" })] }),
      makeDomNode({ tagName: "TD", textContent: "2099/10/01 09:00" }),
      makeDomNode({ tagName: "TD", textContent: "2099/12/05 23:59" }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "sign", textContent: "受付中" })] }),
      makeDomNode({ tagName: "TD", textContent: "○" })
    ]
  });

  const tbody1 = makeDomNode({
    tagName: "TBODY",
    id: "funcForm:testStateList_data",
    children: [row1],
    _matchOverride: (s) => s.includes("testStateList_data")
  });
  const tbl1 = makeDomNode({
    tagName: "TABLE",
    id: "funcForm:testStateList",
    children: [thead, tbody1],
    _matchOverride: (s) => s.includes("testStateList") && !s.includes("tr")
  });

  const tbody2 = makeDomNode({
    tagName: "TBODY",
    id: "funcForm:testList_data",
    children: [row2],
    _matchOverride: (s) => s.includes("testList_data")
  });
  const tbl2 = makeDomNode({
    tagName: "TABLE",
    id: "funcForm:testList",
    children: [thead2, tbody2],
    _matchOverride: (s) => s.includes("testList") && !s.includes("tr")
  });

  const rootBody = makeDomNode({ tagName: "BODY", children: [tbl1, tbl2] });
  row1._matchOverride = (s) => s.includes("testStateList_data");
  row2._matchOverride = (s) => s.includes("testList_data");
  row1.querySelector = (s) => (s.includes("colspan") ? null : makeDomNode({ className: "sign", textContent: "未受験" }));
  row2.querySelector = (s) => (s.includes("colspan") ? null : s.includes("sign") ? makeDomNode({ className: "sign", textContent: "受付中" }) : null);

  const { ns } = loadEnv({ route: "profile", docRoot: rootBody });
  const tests = ns.scanner.scanProfileTests();
  const stateTest = tests.find((t) => t.title === "第2回小テスト");
  const groupTest = tests.find((t) => t.title === "中間テスト");

  assert.equal(stateTest?.status, "unsubmitted", "mjsCount列が無い testStateList で未受験を submitted 誤分類しない");
  assert.equal(stateTest?.lessonName, "民法入門");
  assert.equal(groupTest?.lessonName, "", "course 未特定時にテストグループ名(確認テスト)を科目名に入れない");
});

test("scanner.collectProfileAssignmentRows: .sign 欠如時に課題タイトル内の語句で完了誤判定しない", () => {
  const row = makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": "0" },
    children: [
      makeDomNode({ tagName: "TD", className: "colSize8", textContent: "課題" }),
      makeDomNode({ tagName: "TD", className: "colSizeTitle", children: [makeDomNode({ tagName: "A", textContent: "提出済み事項の確認レポート" })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "dateDisp", textContent: "2099/12/20 23:59" })] }),
      makeDomNode({ tagName: "TD", textContent: "未提出" })
    ],
    _matchOverride: (s) => s.includes("gakKdiTstList_data")
  });
  const tbody = makeDomNode({ tagName: "TBODY", id: "funcForm:gakKdiTstList_data", children: [row] });
  const courseHead = makeDomNode({ tagName: "SPAN", className: "cpTgtName", textContent: "情報システム論" });
  const body = makeDomNode({ tagName: "BODY", children: [courseHead, tbody] });

  const { ns } = loadEnv({ route: "profile", docRoot: body });
  const items = ns.scanner.scanProfileAssignments();
  assert.equal(items.length, 1, "タイトルに『提出済み』『確認』があってもステータスが未提出なら収集されること");
  assert.equal(items[0].status, "unsubmitted");
});

test("dashboard: 回答済みアンケートの submittedCache 保存時に lessonName をハードコード『アンケート』で潰さない", async () => {
  // 1) 一覧画面経由 (courseMap のみで科目が判明)
  const gridTitle = makeDomNode({ tagName: "A", textContent: "第5回アンケート" });
  const grid = makeDomNode({
    tagName: "TABLE",
    className: "enqHeaderGrid",
    children: [
      makeDomNode({ tagName: "TD", className: "enqName", children: [gridTitle] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "kigen", textContent: "2099/12/01 23:59" })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "sign signAlreadyAns", textContent: "回答済" })] })
    ]
  });
  const env1 = loadEnv({
    route: "questionnaires",
    docRoot: makeDomNode({ tagName: "BODY", children: [grid] })
  });
  const expectedId = env1.ns.scanner.scanQuestionnaireListPage()[0].id;
  env1.setStore({
    "unipa.questionnaire.course-map": { [expectedId]: "日本史概説" },
    submittedCache: {},
    revertedTasks: {}
  });
  await env1.ns.deadlineDashboard.rescan();
  const cached1 = env1.getStore().submittedCache[expectedId];
  assert.equal(cached1?.lessonName, "日本史概説", "processQuestionnaires は courseMap の科目名を submittedCache に保存する");

  // 2) 回答完了画面経由 (processQuestionnaireAnswer)
  const ansTitle = makeDomNode({ tagName: "DIV", className: "enqHeaderTitle", textContent: "第5回アンケート" });
  const questRow = makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": "0" },
    children: [
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "DIV", className: "fr-view", textContent: "授業の感想" })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "TEXTAREA" })] })
    ]
  });
  const questArea = makeDomNode({ tagName: "DIV", className: "questListArea", children: [questRow] });
  const completeMsg = makeDomNode({ tagName: "DIV", className: "ui-messages-info", textContent: "アンケートに回答しました。" });
  const env2 = loadEnv({
    route: "unknown",
    docRoot: makeDomNode({ tagName: "BODY", children: [ansTitle, questArea, completeMsg] }),
    store: {
      "unipa.questionnaire.entries": {
        entries: [{ id: expectedId, type: "アンケート", title: "第5回アンケート", lessonName: "日本史概説", date: "2099/12/01 23:59", status: "unanswered" }]
      },
      "unipa.questionnaire.course-map": {},
      submittedCache: {},
      revertedTasks: {}
    }
  });
  await env2.ns.deadlineDashboard.rescan();
  const cached2 = env2.getStore().submittedCache[expectedId];
  assert.equal(cached2?.lessonName, "日本史概説", "processQuestionnaireAnswer は entry.lessonName を 'アンケート' で上書きしない");
});

test("dashboard.processPortal: portal課題とprofile課題の表記揺れ重複を統合し、掲示タイトル内の文字でsubmittedCache誤登録しない", async () => {
  const rowNormalTitleContainsSubmitted = makeDomNode({
    tagName: "LI",
    className: "ui-datalist-item",
    children: [
      makeDomNode({ tagName: "SPAN", className: "signPortal signPortalKadai", textContent: "課題" }),
      makeDomNode({ tagName: "SPAN", className: "textDate", textContent: "2099/12/10(木) 23:59" }),
      makeDomNode({ tagName: "A", className: "textTitle", textContent: "提出済み形式の確認演習レポート" }),
      makeDomNode({ tagName: "SPAN", className: "textFrom", textContent: "[哲学入門]" })
    ]
  });
  const portalUl = makeDomNode({ tagName: "UL", className: "ui-datalist-data", children: [rowNormalTitleContainsSubmitted] });
  const tabImp = makeDomNode({ tagName: "DIV", id: "tab-imp", className: "ui-tabs-panel", children: [portalUl] });
  const nav = makeDomNode({ tagName: "UL", className: "ui-tabs-nav", children: [makeDomNode({ tagName: "LI", children: [makeDomNode({ tagName: "A", href: "#tab-imp", textContent: "重要" })] })] });
  const tabs = makeDomNode({ tagName: "DIV", className: "ui-tabs", children: [nav, makeDomNode({ tagName: "DIV", className: "ui-tabs-panels", children: [tabImp] })] });
  const portalSupport = makeDomNode({ tagName: "DIV", id: "portalSupport", children: [tabs] });
  const bottom = makeDomNode({ tagName: "DIV", id: "mainWrapBottomPortal" });

  const env = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, bottom] }),
    store: {
      "unipa.deadline.entries": [
        {
          id: "profile-variant-1",
          type: "課題",
          title: "【重要】提出済み形式の確認演習レポート",
          lessonName: "哲学入門",
          date: "2099/12/10 23:59",
          status: "unsubmitted",
          source: "profile",
          sourceRoute: "profile"
        }
      ],
      submittedCache: {},
      revertedTasks: {}
    }
  });

  await env.ns.deadlineDashboard.rescan();
  const store = env.getStore();
  const entries = env.ns.utils.normalizeStoredList(store["unipa.deadline.entries"]);

  assert.equal(Object.keys(store.submittedCache || {}).length, 0, "タイトル内の『提出済み』文字で submittedCache に誤登録しないこと");
  assert.equal(entries.length, 1, "portal と profile で装飾や日付表記が少し違う同一課題が1件に重複統合されること");
});

test("dashboard.processProfileTests: 特定前(空科目)テストの重複排除と未提出優先維持", async () => {
  const thName = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testName", textContent: "テスト名" });
  const thEnd = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testjisEndDatetime", textContent: "テスト終了日時" });
  const thSt = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testStatus", textContent: "ステータス" });
  const thMjs = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_mjsCount", textContent: "未提出" });
  const thead = makeDomNode({ tagName: "THEAD", children: [makeDomNode({ tagName: "TR", children: [thName, thEnd, thSt, thMjs] })] });
  const row = makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": "0" },
    children: [
      makeDomNode({ tagName: "TD", className: "colSizeTestName", children: [makeDomNode({ tagName: "A", textContent: "第1回テスト" })] }),
      makeDomNode({ tagName: "TD", textContent: "2099/11/30(月) 23:59" }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "sign", textContent: "受付中" })] }),
      makeDomNode({ tagName: "TD", textContent: "○" })
    ],
    _matchOverride: (s) => s.includes("testList_data")
  });
  const tbody = makeDomNode({ tagName: "TBODY", id: "funcForm:testList_data", children: [row], _matchOverride: (s) => s.includes("testList_data") });
  const tbl = makeDomNode({ tagName: "TABLE", id: "funcForm:testList", children: [thead, tbody], _matchOverride: (s) => s.includes("testList") && !s.includes("tr") });
  const courseHead = makeDomNode({
    tagName: "DIV",
    className: "cpTopArea",
    children: [makeDomNode({ tagName: "SPAN", className: "cpTgtName", textContent: "統計学" })]
  });

  const env = loadEnv({
    route: "profile",
    docRoot: makeDomNode({ tagName: "BODY", children: [courseHead, tbl] }),
    store: {
      "unipa.test.entries": {
        entries: [
          {
            id: "test|第1回テスト||2099/11/30 23:59",
            type: "テスト",
            title: "第1回テスト",
            lessonName: "",
            date: "2099/11/30 23:59",
            status: "unsubmitted",
            source: "profile-test"
          }
        ]
      }
    }
  });
  await env.ns.deadlineDashboard.rescan();
  const entries = env.getStore()["unipa.test.entries"]?.entries || [];
  assert.equal(entries.length, 1, "科目特定後の同テスト登録時に特定前レコードが消え1件化されること");
  assert.equal(entries[0].lessonName, "統計学");
});

test("uiRenderer.enhanceOfficialPortal: .signAlreadyAns 付き『回答中』を隠さず、タイトル語句でも隠さない", () => {
  const rowInProgress = makeDomNode({
    tagName: "LI",
    className: "ui-datalist-item",
    children: [
      makeDomNode({ tagName: "SPAN", className: "signPortal", textContent: "アンケ" }),
      makeDomNode({ tagName: "A", className: "textTitle", textContent: "学期末アンケート" }),
      makeDomNode({ tagName: "SPAN", className: "sign signAlreadyAns", textContent: "回答中" })
    ]
  });
  const rowTitleTrap = makeDomNode({
    tagName: "LI",
    className: "ui-datalist-item",
    children: [
      makeDomNode({ tagName: "SPAN", className: "signPortal signPortalKeiji", textContent: "掲示" }),
      makeDomNode({ tagName: "A", className: "textTitle", textContent: "回答済みの方への補足連絡" })
    ]
  });
  const gridInProgress = makeDomNode({
    tagName: "TABLE",
    className: "enqHeaderGrid",
    children: [
      makeDomNode({ tagName: "TD", className: "enqName", children: [makeDomNode({ tagName: "A", textContent: "学期末アンケート" })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "sign signAlreadyAns ans", textContent: "回答中" })] })
    ]
  });
  const portalSupport = makeDomNode({ tagName: "DIV", id: "portalSupport", children: [rowInProgress, rowTitleTrap] });
  const { ns } = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, gridInProgress] })
  });

  ns.uiRenderer.enhanceOfficialPortal({
    submittedCache: {},
    questionnaires: [{ id: "q1", title: "学期末アンケート", status: "in_progress", statusText: "回答中" }],
    hiddenItems: {},
    courseMap: {}
  });

  assert.equal(rowInProgress.classList.contains("unipa-completed-hidden"), false, "ポータル上の『回答中 (.signAlreadyAns)』アンケートを非表示にしない");
  assert.equal(gridInProgress.classList.contains("unipa-item-completed"), false, "enqHeaderGrid の『回答中 (.signAlreadyAns)』に完了色クラスを付けない");
  assert.equal(rowTitleTrap.classList.contains("unipa-completed-hidden"), false, "掲示タイトル内の『回答済み』文言で非表示にしない");
});

test("uiRenderer: テストタブから非表示にした項目は hiddenItems に type='テスト' で保持される", async () => {
  const ul = makeDomNode({ tagName: "UL", className: "ui-datalist-data" });
  const nav = makeDomNode({
    tagName: "UL",
    className: "ui-tabs-nav",
    children: [makeDomNode({ tagName: "LI", children: [makeDomNode({ tagName: "A", href: "#tab-imp", textContent: "重要" })] })]
  });
  const panels = makeDomNode({
    tagName: "DIV",
    className: "ui-tabs-panels",
    children: [makeDomNode({ tagName: "DIV", id: "tab-imp", className: "ui-tabs-panel", children: [ul] })]
  });
  const portalSupport = makeDomNode({
    tagName: "DIV",
    id: "portalSupport",
    children: [makeDomNode({ tagName: "DIV", className: "ui-tabs", children: [nav, panels] })]
  });
  const env = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport] })
  });

  env.ns.uiRenderer.renderOfficialExtensionTabs({
    deadlines: [],
    questionnaires: [],
    tests: [{ id: "t1", type: "テスト", title: "確率統計テスト", lessonName: "確率統計", date: "2099/12/15", status: "unsubmitted", source: "profile-test" }],
    submittedCache: {},
    hiddenItems: {},
    settings: {}
  });

  const testTrashBtn = globalThis.document.getElementById("unipa-ext-tab-tests")?.querySelector(".unipa-trash-btn");
  assert.ok(testTrashBtn, "公式テストタブ行にゴミ箱ボタンが描画されること");
  testTrashBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  const hiddenMap = env.getStore()["unipa.hidden.portal-items"] || {};
  const records = Object.values(hiddenMap);
  assert.equal(records.length, 1, "テストが hiddenItems に記録されること");
  assert.equal(records[0].type, "テスト", "非表示テストの種別 type が『課題』に潰されず『テスト』で保存されること");
});

test("utils: resolveCourseLabel / normalizeTestDate が汎用アンケート名を除外し曜日・空白揺れを正規化する", () => {
  const { ns } = loadEnv();
  assert.equal(ns.utils.isGenericCourseLabel?.("授業利用アンケート"), true);
  assert.equal(ns.utils.isGenericCourseLabel?.("学生向けアンケート"), true);
  assert.equal(ns.utils.resolveCourseLabel?.("アンケート", "経済学概論"), "経済学概論");
  assert.equal(ns.utils.normalizeTestDate?.("2099/11/30(月) 23:59"), ns.utils.normalizeTestDate?.("2099/11/30 23:59"));
});

test("ページネーション対応: 2ページ目の課題・テストを走査しても1ページ目の同科目データが消えない", async () => {
  const thName = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testName", textContent: "テスト名" });
  const thEnd = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testjisEndDatetime", textContent: "テスト終了日時" });
  const thSt = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_testStatus", textContent: "ステータス" });
  const thMjs = makeDomNode({ tagName: "TH", id: "funcForm:testList:col_mjsCount", textContent: "未提出" });
  const thead = makeDomNode({ tagName: "THEAD", children: [makeDomNode({ tagName: "TR", children: [thName, thEnd, thSt, thMjs] })] });
  const rowPage2 = makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": "10" },
    children: [
      makeDomNode({ tagName: "TD", className: "colSizeTestName", children: [makeDomNode({ tagName: "A", textContent: "第11回小テスト" })] }),
      makeDomNode({ tagName: "TD", textContent: "2099/12/20 23:59" }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "sign", textContent: "受付中" })] }),
      makeDomNode({ tagName: "TD", textContent: "○" })
    ],
    _matchOverride: (s) => s.includes("testList_data")
  });
  const tbody = makeDomNode({ tagName: "TBODY", id: "funcForm:testList_data", children: [rowPage2], _matchOverride: (s) => s.includes("testList_data") });
  const paginator = makeDomNode({
    tagName: "DIV",
    className: "ui-paginator",
    children: [
      makeDomNode({ tagName: "A", className: "ui-paginator-page", textContent: "1" }),
      makeDomNode({ tagName: "A", className: "ui-paginator-page ui-state-active", textContent: "2" })
    ]
  });
  const tbl = makeDomNode({
    tagName: "DIV",
    id: "funcForm:testList",
    children: [makeDomNode({ tagName: "TABLE", children: [thead, tbody] }), paginator],
    _matchOverride: (s) => s.includes("testList") && !s.includes("_data") && !s.includes("tr")
  });
  const courseHead = makeDomNode({
    tagName: "DIV",
    className: "cpTopArea",
    children: [makeDomNode({ tagName: "SPAN", className: "cpTgtName", textContent: "統計学" })]
  });

  const env = loadEnv({
    route: "profile",
    docRoot: makeDomNode({ tagName: "BODY", children: [courseHead, tbl] }),
    store: {
      "unipa.test.entries": {
        entries: [
          { id: "test:p1", type: "テスト", title: "第1回小テスト", lessonName: "統計学", date: "2099/11/01 23:59", status: "unsubmitted", source: "profile-test", page: 1 }
        ]
      }
    }
  });
  await env.ns.deadlineDashboard.rescan();
  const entries = env.getStore()["unipa.test.entries"]?.entries || [];
  assert.equal(entries.length, 2, "2ページ目を開いても1ページ目の同科目テストが消滅せず両方保持されること");
});

test("processPortal: 期限未定かつ30日超過の未確認プロファイル課題ゴーストを整理し、テストをダッシュボードにも統合表示する", async () => {
  const oldIso = new Date(Date.now() - 40 * 86400000).toISOString();
  const recentIso = new Date().toISOString();
  const bottom = makeDomNode({ tagName: "DIV", id: "mainWrapBottomPortal" });
  const portalSupport = makeDomNode({ tagName: "DIV", id: "portalSupport" });

  const env = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, bottom] }),
    store: {
      "unipa.deadline.entries": [
        { id: "stale-ghost", type: "課題", title: "古い期限なし課題", lessonName: "物理学", date: "", status: "unsubmitted", source: "profile", lastSeenAt: oldIso },
        { id: "fresh-nodate", type: "課題", title: "最近の期限なし課題", lessonName: "物理学", date: "", status: "unsubmitted", source: "profile", lastSeenAt: recentIso }
      ],
      "unipa.test.entries": {
        entries: [
          { id: "dash-test-1", type: "テスト", title: "単元確認テスト", lessonName: "物理学", date: "2099/12/15 23:59", status: "unsubmitted", statusText: "受付中", source: "profile-test" }
        ]
      },
      submittedCache: {},
      revertedTasks: {}
    }
  });

  await env.ns.deadlineDashboard.rescan();
  const deadlines = env.ns.utils.normalizeStoredList(env.getStore()["unipa.deadline.entries"]);
  assert.equal(deadlines.some((d) => d.id === "stale-ghost"), false, "30日超過かつ期限未定のプロファイル課題ゴーストが整理されること");
  assert.equal(deadlines.some((d) => d.id === "fresh-nodate"), true, "直近観測された課題は保持されること");

  const dashTestTab = globalThis.document.getElementById("unipa-tab-tests");
  const dashEl = globalThis.document.getElementById("unipa-learning-dashboard");
  assert.ok(dashTestTab, "テスト取得時はダッシュボードに「テスト」タブが表示されること");
  assert.ok(dashEl?.textContent?.includes("単元確認テスト"), "ダッシュボード概要内にも未受験テストが表示されること");
  assert.equal(dashEl?.querySelectorAll(".unipa-task-card").length, 1, "テストカードで課題用 .unipa-task-card クラスを汚染しないこと");
});

test("questionnaire_counter: テスト受験画面(.answerTextLength有り)では重複カウンターを出さず無記載/制限付き欄のみ表示する", () => {
  const timerNode = makeDomNode({ tagName: "SPAN", id: "dispTestTime", textContent: "14:50" });
  const textWithNative = makeDomNode({ tagName: "TEXTAREA", className: "answerTextInput" });
  textWithNative.value = "解答本文";
  const nativeCounter = makeDomNode({ tagName: "SPAN", className: "answerTextLength", textContent: "4" });
  const cellWithNative = makeDomNode({ tagName: "TD", className: "col_que", children: [textWithNative, nativeCounter] });

  const textNoNative = makeDomNode({
    tagName: "TEXTAREA",
    className: "answerTextInput",
    attrs: { minlength: "10", maxlength: "100" }
  });
  textNoNative.value = "短い";
  const cellNoNative = makeDomNode({ tagName: "TD", className: "col_que", children: [textNoNative] });

  const funcContent = makeDomNode({ tagName: "DIV", id: "funcContent", children: [timerNode, cellWithNative, cellNoNative] });
  const body = makeDomNode({ tagName: "BODY", children: [funcContent] });

  // insertAdjacentElement を makeDomNode に補う
  let insertedNodes = [];
  const attachInsert = (node) => {
    node.insertAdjacentElement = (_pos, el) => {
      insertedNodes.push({ after: node, el });
      const idx = node.parentElement?.children?.indexOf?.(node) ?? -1;
      if (idx >= 0) {
        el.parentElement = node.parentElement;
        node.parentElement.children.splice(idx + 1, 0, el);
      }
    };
    (node.children || []).forEach(attachInsert);
  };
  attachInsert(body);

  loadEnv({ route: "unknown", docRoot: body });
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  const origCreate = globalThis.document.createElement;
  globalThis.document.createElement = (tag) => {
    const n = origCreate(tag);
    attachInsert(n);
    return n;
  };
  new Function(fs.readFileSync(path.join(root, "..", "src", "content", "questionnaire_counter.js"), "utf8"))();
  globalThis.UnipaExt.questionnaireCounter.start();

  const attachedCount = globalThis.document.querySelectorAll(".unipa-questionnaire-counter").length;
  assert.equal(attachedCount, 1, "公式 .answerTextLength が既にあり制限なし欄には重複カウンターを付けず、制限付き欄のみ付くこと");
  assert.equal(insertedNodes[0]?.after, textNoNative);
});

test("injectImportantExtras: portalConsolidationEnabled=false時や再描画時も拡張タブ(#unipa-ext-tab-hidden)の行を削除しないこと", async () => {
  const impUl = makeDomNode({ tagName: "UL", className: "ui-datalist-data" });
  const impPanel = makeDomNode({ tagName: "DIV", id: "imp-tab", className: "ui-tabs-panel", children: [impUl] });
  const impAnchor = makeDomNode({ tagName: "A", href: "#imp-tab", textContent: "重要" });
  const impLi = makeDomNode({ tagName: "LI", className: "ui-tabs-selected ui-state-active", children: [impAnchor] });
  const nav = makeDomNode({ tagName: "UL", className: "ui-tabs-nav", children: [impLi] });
  const panelsWrap = makeDomNode({ tagName: "DIV", className: "ui-tabs-panels", children: [impPanel] });
  const uiTabs = makeDomNode({ tagName: "DIV", className: "ui-tabs", children: [nav, panelsWrap] });
  const portalSupport = makeDomNode({ tagName: "DIV", id: "portalSupport", children: [uiTabs] });
  const bottom = makeDomNode({ tagName: "DIV", id: "mainWrapBottomPortal" });

  const env = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, bottom] }),
    store: {
      "unipa.settings": { portalConsolidationEnabled: false, dashboardEnabled: false },
      "unipa.hidden.portal-items": {
        "hid:notice:hidden-1|教務課": {
          key: "hid:notice:hidden-1|教務課",
          type: "掲示",
          title: "非表示テスト掲示",
          lessonName: "教務課",
          date: "2026/11/01"
        }
      },
      "unipa.test.entries": {
        entries: [{ id: "t-vis", type: "テスト", title: "確認小テスト", lessonName: "線形代数", date: "2099/12/20 23:59", status: "unsubmitted", statusText: "受付中", source: "profile-test" }]
      }
    }
  });
  globalThis.document.createElementNS = (_ns, tag) => makeDomNode({ tagName: tag });

  // 1回目と2回目（injectImportantExtras が先走り再描画が起きる本番経路）
  await env.ns.deadlineDashboard.rescan();
  await env.ns.deadlineDashboard.rescan();

  const hiddenPanel = globalThis.document.getElementById("unipa-ext-tab-hidden");
  const testPanel = globalThis.document.getElementById("unipa-ext-tab-tests");
  assert.equal(hiddenPanel?.querySelectorAll(".unipa-hidden-official-row").length, 1, "2回目の再描画後も非表示タブ内の行が維持されること");
  assert.equal(testPanel?.querySelectorAll(".unipa-hidden-official-row").length, 1, "2回目の再描画後も公式テストタブ内の行が維持されること");
});

test("injectImportantExtras: アンケート・課題・テストを重要タブ最上部(公式行より前)に追加し、授業把握済み項目クリックで直行遷移を起動する", async () => {
  const officialLink = makeDomNode({ tagName: "A", className: "portalLink", textContent: "教務課から重要なお知らせ" });
  const officialLi = makeDomNode({ tagName: "LI", className: "ui-datalist-item", children: [officialLink] });
  const impUl = makeDomNode({ tagName: "UL", className: "ui-datalist-data", children: [officialLi] });
  const impPanel = makeDomNode({ tagName: "DIV", id: "imp-tab", className: "ui-tabs-panel", children: [impUl] });
  const impAnchor = makeDomNode({ tagName: "A", href: "#imp-tab", textContent: "重要" });
  const impLi = makeDomNode({ tagName: "LI", className: "ui-tabs-selected ui-state-active", children: [impAnchor] });
  const nav = makeDomNode({ tagName: "UL", className: "ui-tabs-nav", children: [impLi] });
  const panelsWrap = makeDomNode({ tagName: "DIV", className: "ui-tabs-panels", children: [impPanel] });
  const uiTabs = makeDomNode({ tagName: "DIV", className: "ui-tabs", children: [nav, panelsWrap] });
  const portalSupport = makeDomNode({ tagName: "DIV", id: "portalSupport", children: [uiTabs] });
  const bottom = makeDomNode({ tagName: "DIV", id: "mainWrapBottomPortal" });

  const env = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, bottom] }),
    store: {
      "unipa.settings": { portalConsolidationEnabled: true, dashboardEnabled: true, dashboardShowTests: true },
      "unipa.questionnaire.entries": {
        entries: [{ id: "q-top-1", type: "アンケート", title: "第1回授業アンケート", lessonName: "教育学基礎", date: "2099/12/24 23:59", status: "unanswered" }]
      },
      "unipa.deadline.entries": [
        { id: "a-top-1", type: "課題", title: "期末エッセイ提出", lessonName: "日本文学史", date: "2099/12/25 23:59", status: "unsubmitted", source: "profile" }
      ],
      "unipa.test.entries": {
        entries: [{ id: "t-top-1", type: "テスト", title: "中間オンラインテスト", lessonName: "線形代数", date: "2099/12/23 23:59", status: "unsubmitted", source: "profile-test" }]
      }
    }
  });
  globalThis.document.createElementNS = (_ns, tag) => makeDomNode({ tagName: tag });

  const directCalls = [];
  env.ns.updateWizard = {
    openAnswerDirect: async (entry) => { directCalls.push(["questionnaire", entry?.lessonName, entry?.title]); return true; },
    openAssignmentDirect: async (entry) => { directCalls.push(["assignment", entry?.lessonName, entry?.title]); return true; },
    openTestDirect: async (entry) => { directCalls.push(["test", entry?.lessonName, entry?.title]); return true; }
  };

  await env.ns.deadlineDashboard.rescan();

  const items = impUl.children;
  const officialIdx = items.indexOf(officialLi);
  const extraIndices = items
    .map((el, idx) => (el.className?.includes("unipa-important-extra-row") ? idx : -1))
    .filter((idx) => idx >= 0);

  assert.equal(extraIndices.length, 3, "アンケート・課題・テストの3件が重要タブに追加されること");
  assert.ok(officialIdx > Math.max(...extraIndices), "追加行はすべて既存の公式行より上(先頭側)に配置されること");

  extraIndices.forEach((idx) => {
    const link = items[idx].querySelector("a");
    assert.ok(link, "追加行にクリック可能リンクがあること");
    link.click();
  });

  assert.equal(directCalls.some((c) => c[0] === "assignment" && c[1] === "日本文学史"), true, "授業把握済み課題クリックで openAssignmentDirect が呼ばれること");
  assert.equal(directCalls.some((c) => c[0] === "questionnaire" && c[1] === "教育学基礎"), true, "授業把握済みアンケートクリックで openAnswerDirect が呼ばれること");
  assert.equal(directCalls.some((c) => c[0] === "test" && c[1] === "線形代数"), true, "授業把握済みテストクリックで openTestDirect が呼ばれること");
});

test("受付開始前(.signStillAccept)課題は開始日時付きupcomingとして抽出し重要タブ・visibleTasksに含めない（開始到来で浮上）", async () => {
  const thGroup = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_kdiGrp", textContent: "課題グループ名" });
  const thName = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_kdiName", textContent: "課題名" });
  const thStart = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_tstStartDatetime", textContent: "課題提出開始日時" });
  const thEnd = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_tstEndDatetime", textContent: "課題提出終了日時" });
  const thSt = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_kdiStatus", textContent: "ステータス" });
  const thRe = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_saitstLimitDatetime", textContent: "再提出期限" });
  const thead = makeDomNode({ tagName: "THEAD", children: [makeDomNode({ tagName: "TR", children: [thGroup, thName, thStart, thEnd, thSt, thRe] })] });

  const makeRow = (ri, title, startTxt, endTxt, statusCls, statusTxt) => makeDomNode({
    tagName: "TR",
    attrs: { "data-ri": String(ri) },
    children: [
      makeDomNode({ tagName: "TD", className: "colSize8", textContent: "課題" }),
      makeDomNode({ tagName: "TD", className: "colSizeTitle", children: [makeDomNode({ tagName: "A", textContent: title })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "dateDisp", textContent: startTxt })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "dateDisp", textContent: endTxt })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: statusCls, textContent: statusTxt })] }),
      makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "dateDisp", textContent: "" })] })
    ],
    _matchOverride: (s) => s.includes("gakKdiTstList_data")
  });

  const preOpenRow = makeRow(0, "未来の質問感想", "2099/11/23(月) 12:50", "2099/11/26(木) 23:59", "sign signStillAccept", "受付開始前");
  const activeRow = makeRow(1, "受付中レポート", "2020/01/01(水) 09:00", "2099/12/31(金) 23:59", "sign", "受付中");
  const tbody = makeDomNode({ tagName: "TBODY", id: "funcForm:gakKdiTstList_data", children: [preOpenRow, activeRow], _matchOverride: (s) => s.includes("gakKdiTstList_data") });
  const tbl = makeDomNode({
    tagName: "DIV",
    id: "funcForm:gakKdiTstList",
    children: [makeDomNode({ tagName: "TABLE", children: [thead, tbody] })],
    _matchOverride: (s) => s.includes("gakKdiTstList") && !s.includes("_data") && !s.includes("tr")
  });
  const courseHead = makeDomNode({ tagName: "DIV", className: "cpTopArea", children: [makeDomNode({ tagName: "SPAN", className: "cpTgtName", textContent: "国際政治B" })] });

  const profEnv = loadEnv({
    route: "profile",
    docRoot: makeDomNode({ tagName: "BODY", children: [courseHead, tbl] })
  });
  const scanned = profEnv.ns.scanner.scanProfileAssignments();
  assert.equal(scanned.length, 2);
  const upcomingItem = scanned.find((e) => e.title === "未来の質問感想");
  const activeItem = scanned.find((e) => e.title === "受付中レポート");
  assert.equal(upcomingItem?.status, "upcoming");
  assert.equal(upcomingItem?.startDate, "2099/11/23(月) 12:50");
  assert.equal(upcomingItem?.date, "2099/11/26(木) 23:59", "末尾の空.dateDispに潰されず課題提出終了日時が取得されること");
  assert.equal(activeItem?.status, "unsubmitted");

  // 古いキャッシュのまま status:"unsubmitted", statusText:"受付開始前" で残っていても重要タブ・visibleTasksに出ず、開始時刻到来済みは浮上すること
  const impUl = makeDomNode({ tagName: "UL", className: "ui-datalist-data" });
  const impPanel = makeDomNode({ tagName: "DIV", id: "imp-tab", className: "ui-tabs-panel", children: [impUl] });
  const portalSupport = makeDomNode({
    tagName: "DIV",
    id: "portalSupport",
    children: [makeDomNode({
      tagName: "DIV",
      className: "ui-tabs",
      children: [
        makeDomNode({ tagName: "UL", className: "ui-tabs-nav", children: [makeDomNode({ tagName: "LI", className: "ui-tabs-selected ui-state-active", children: [makeDomNode({ tagName: "A", href: "#imp-tab", textContent: "重要" })] })] }),
        makeDomNode({ tagName: "DIV", className: "ui-tabs-panels", children: [impPanel] })
      ]
    })]
  });
  const serialize = ({ sourceElement: _se, ...rest }) => rest;
  const portalEnv = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, makeDomNode({ tagName: "DIV", id: "mainWrapBottomPortal" })] }),
    store: {
      "unipa.settings": { portalConsolidationEnabled: true, dashboardEnabled: true },
      "unipa.deadline.entries": [
        serialize(upcomingItem),
        { id: "old-preopen", type: "課題", title: "旧キャッシュ受付前課題", lessonName: "国際政治B", date: "", status: "unsubmitted", statusText: "受付開始前", source: "profile" },
        { id: "past-start-released", type: "課題", title: "開始到来済み課題", lessonName: "国際政治B", date: "2099/12/31 23:59", startDate: "2020/01/01 09:00", status: "unsubmitted", statusText: "受付開始前", source: "profile" },
        serialize(activeItem)
      ]
    }
  });
  globalThis.document.createElementNS = (_ns, tag) => makeDomNode({ tagName: tag });

  await portalEnv.ns.deadlineDashboard.rescan();
  const impText = impUl.textContent || "";
  assert.equal(impText.includes("未来の質問感想"), false, "受付開始前の課題は重要タブに表示されないこと");
  assert.equal(impText.includes("旧キャッシュ受付前課題"), false, "旧キャッシュの受付開始前課題も重要タブから除外されること");
  assert.equal(impText.includes("開始到来済み課題"), true, "開始日時が到来した課題は重要タブへ浮上すること");
  assert.equal(impText.includes("受付中レポート"), true, "受付中の課題は重要タブに表示されること");
});

test("scanner.scanAssignmentDetailPage: 添付ファイル有無・ファイル一覧名・文字数制限を抽出する", () => {
  const row = (label, cells) => makeDomNode({
    tagName: "TR",
    children: [
      makeDomNode({ tagName: "TH", className: "ui-widget-header", children: [makeDomNode({ tagName: "LABEL", textContent: label })] }),
      makeDomNode({ tagName: "TD", children: Array.isArray(cells) ? cells : [makeDomNode({ tagName: "SPAN", textContent: String(cells || "") })] })
    ]
  });
  const attachBtn = makeDomNode({ tagName: "BUTTON", textContent: "添付資料を確認" });
  const table = makeDomNode({
    tagName: "TABLE",
    className: "singleTable",
    children: [makeDomNode({
      tagName: "TBODY",
      children: [
        row("課題グループ", "レポート"),
        row("課題名", "中間レポート1"),
        row("課題提出期間", "2099/11/01(水) 00:00 ～ 2099/11/30(月) 23:59"),
        row("課題内容", "添付のPDFを読んで論述すること。"),
        row("添付ファイル", [attachBtn]),
        row("課題提出方法", "ウェブ提出 最小入力文字数：50文字 最大入力文字数：1000文字"),
        row("コース", "国際政治B")
      ]
    })]
  });
  const acc = makeDomNode({ tagName: "DIV", id: "funcForm:kdiTstAccordion", children: [table], _matchOverride: (s) => s.includes("kdiTstAccordion") });
  const fileDialog = makeDomNode({
    tagName: "DIV",
    className: "ui-dialog",
    children: [makeDomNode({
      tagName: "DIV",
      className: "fileListArea",
      children: [makeDomNode({
        tagName: "DIV",
        className: "tableDownloadRow",
        children: [
          makeDomNode({ tagName: "SPAN", textContent: "kadai_sheet.pdf" }),
          makeDomNode({ tagName: "BUTTON", textContent: "ダウンロード" })
        ]
      })]
    })]
  });
  const env = loadEnv({ route: "assignment", docRoot: makeDomNode({ tagName: "BODY", children: [acc, fileDialog] }) });
  const detail = env.ns.scanner.scanAssignmentDetailPage();
  assert.equal(detail.title, "中間レポート1");
  assert.equal(detail.hasAttachment, true);
  assert.deepEqual(detail.attachmentNames, ["kadai_sheet.pdf"]);
  assert.equal(detail.minChars, 50);
  assert.equal(detail.maxChars, 1000);
});

test("questionnaire_counter: min/max文字数に対し is-warning / is-ok / is-error と割合が付く", () => {
  const field = makeDomNode({
    tagName: "TEXTAREA",
    className: "answerTextInput",
    attrs: { minlength: "10", maxlength: "100" }
  });
  field.value = "短い";
  const td = makeDomNode({ tagName: "TD", className: "col_que", children: [field] });
  const funcContent = makeDomNode({ tagName: "DIV", id: "funcContent", children: [td] });
  const body = makeDomNode({ tagName: "BODY", children: [funcContent] });

  const listeners = new WeakMap();
  const attachHelpers = (node) => {
    node.addEventListener = (type, fn) => {
      const map = listeners.get(node) || {};
      (map[type] = map[type] || []).push(fn);
      listeners.set(node, map);
    };
    node.insertAdjacentElement = (_pos, el) => {
      const idx = node.parentElement?.children?.indexOf?.(node) ?? -1;
      if (idx >= 0) {
        el.parentElement = node.parentElement;
        node.parentElement.children.splice(idx + 1, 0, el);
      }
    };
    (node.children || []).forEach(attachHelpers);
  };
  attachHelpers(body);

  loadEnv({ route: "questionnaires", docRoot: body });
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  const origCreate = globalThis.document.createElement;
  globalThis.document.createElement = (tag) => {
    const n = origCreate(tag);
    attachHelpers(n);
    return n;
  };
  new Function(fs.readFileSync(path.join(root, "..", "src", "content", "questionnaire_counter.js"), "utf8"))();
  globalThis.UnipaExt.questionnaireCounter.start();

  const counter = globalThis.document.querySelector(".unipa-questionnaire-counter");
  assert.ok(counter);
  assert.equal(counter.classList.contains("is-warning"), true, "最小未満時は is-warning");

  field.value = "これは十分に長いテスト回答文です"; // 16文字 (10〜100内)
  (listeners.get(field)?.input || []).forEach((fn) => fn());
  assert.equal(counter.classList.contains("is-ok"), true, "範囲内は is-ok が付くこと");
  assert.equal(counter.classList.contains("is-warning"), false);
  assert.ok(counter.textContent.includes("16%"), "最大文字数に対する割合が表示されること");

  field.value = "あ".repeat(105);
  (listeners.get(field)?.input || []).forEach((fn) => fn());
  assert.equal(counter.classList.contains("is-error"), true, "超過時は is-error が付くこと");
  assert.equal(counter.classList.contains("is-ok"), false);
});

test("scanner.scanProfileAssignments / dataProcessor.isSubmitted: 提出終了と提出日時ありを完了扱いし全角半角科目名差を吸収する", () => {
  const thTitle = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_kdiName", textContent: "課題名" });
  const thEnd = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_tstEndDatetime", textContent: "課題提出終了日時" });
  const thStatus = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_kdiStatus", textContent: "ステータス" });
  const thUnsub = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_miTeiShutsu", textContent: "未提出" });
  const thSubAt = makeDomNode({ tagName: "TH", id: "funcForm:gakKdiTstList:col_tstDatetime", textContent: "提出日時" });
  const thead = makeDomNode({ tagName: "THEAD", children: [makeDomNode({ tagName: "TR", children: [thTitle, thEnd, thStatus, thUnsub, thSubAt] })] });

  const makeRow = (ri, { title, endDate, status, signCls = "sign", unsub = "", subAt = "" }) => {
    const titleCell = makeDomNode({ tagName: "TD", className: "colSizeTitle", children: [makeDomNode({ tagName: "A", textContent: title })] });
    const endCell = makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: "dateDisp", textContent: endDate })] });
    const statusCell = makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: signCls, textContent: status })] });
    const unsubCell = makeDomNode({ tagName: "TD", textContent: unsub });
    const subAtCell = makeDomNode({ tagName: "TD", textContent: subAt });
    return makeDomNode({ tagName: "TR", attrs: { "data-ri": String(ri) }, children: [titleCell, endCell, statusCell, unsubCell, subAtCell] });
  };

  const rowDoneEndSubmit = makeRow(0, {
    title: "11/16の質問・意見・感想",
    endDate: "2099/11/19(木) 23:59",
    status: "提出終了",
    signCls: "sign signEndSubmit",
    unsub: "",
    subAt: "2026/11/18(水) 21:14"
  });
  const rowExpiredWithSubmit = makeRow(1, {
    title: "11/9の質問・意見・感想",
    endDate: "2099/11/12(木) 23:59",
    status: "受付終了",
    signCls: "sign signEndAccept",
    unsub: "",
    subAt: "2026/11/09(月) 13:23"
  });
  const rowExpiredUnsub = makeRow(2, {
    title: "10/19の質問・意見・感想",
    endDate: "2099/10/22(木) 23:59",
    status: "受付終了",
    signCls: "sign signEndAccept",
    unsub: "○",
    subAt: ""
  });
  const rowActive = makeRow(3, {
    title: "11/23の未提出課題",
    endDate: "2099/11/26(木) 23:59",
    status: "提出受付中",
    signCls: "sign signAccepting",
    unsub: "○",
    subAt: ""
  });

  const tbody = makeDomNode({ tagName: "TBODY", id: "funcForm:gakKdiTstList_data", children: [rowDoneEndSubmit, rowExpiredWithSubmit, rowExpiredUnsub, rowActive] });
  const table = makeDomNode({ tagName: "TABLE", id: "funcForm:gakKdiTstList", children: [thead, tbody] });
  const courseHeader = makeDomNode({ tagName: "DIV", className: "cpTopArea", children: [makeDomNode({ tagName: "DIV", className: "cpTgtName", textContent: "国際政治Ｂ" })] });
  const env = loadEnv({ route: "profile", docRoot: makeDomNode({ tagName: "BODY", children: [courseHeader, table] }) });

  const unsubmitted = env.ns.scanner.scanProfileAssignments();
  const completed = env.ns.scanner.scanCompletedProfileAssignments();

  assert.deepEqual(unsubmitted.map((x) => x.title), ["11/23の未提出課題"], "提出終了は未提出リストに含めないこと");
  assert.deepEqual(completed.map((x) => x.title).sort(), ["11/16の質問・意見・感想", "11/9の質問・意見・感想"].sort(), "提出終了および提出日時入りの終了課題は完了扱いになること");

  // 全角 Ｂ vs 半角 B でも submittedCache 突合が成立すること
  const isMatched = env.ns.dataProcessor.isSubmitted(
    { id: "課題:portal", title: "11/16の質問・意見・感想", lessonName: "国際政治B", date: "2099/11/19(木) 23:59" },
    { done: { id: "課題:profile", title: "11/16の質問・意見・感想", lessonName: "国際政治Ｂ", date: "2099/11/19(木) 23:59" } }
  );
  assert.equal(isMatched, true, "全角・半角の違いがあっても提出済みキャッシュに一致すること");
});

test("dashboard.processPortal: 公式ポータル行から消えた課題と残り0件確定のプロファイル課題を消去する", async () => {
  const portalUl = makeDomNode({ tagName: "UL", className: "ui-datalist-data", children: [] });
  const tabImp = makeDomNode({ tagName: "DIV", id: "tab-imp", className: "ui-tabs-panel", children: [portalUl] });
  const portalSupport = makeDomNode({ tagName: "DIV", id: "portalSupport", children: [tabImp] });
  const portalLessonList = makeDomNode({ tagName: "DIV", id: "portalLessonList", children: [makeDomNode({ tagName: "DIV", className: "lessonMain" })] });
  const bottom = makeDomNode({ tagName: "DIV", id: "mainWrapBottomPortal" });

  const env = loadEnv({
    route: "portal",
    docRoot: makeDomNode({ tagName: "BODY", children: [portalSupport, portalLessonList, bottom] }),
    store: {
      "unipa.deadline.entries": [
        { id: "portal-gone", type: "課題", title: "提出して公式から消えた課題", lessonName: "国際政治B", date: "2099/11/19 23:59", status: "unsubmitted", sourceRoute: "portal" },
        { id: "profile-cleared", type: "課題", title: "残り0件になったプロファイル課題", lessonName: "国際政治Ｂ", date: "2099/11/20 23:59", status: "unsubmitted", source: "profile", sourceRoute: "profile", lastSeenAt: "2026-11-18T10:00:00.000Z" },
        { id: "profile-keep", type: "課題", title: "まだ受付中の別科目課題", lessonName: "憲法学", date: "2099/11/25 23:59", status: "unsubmitted", source: "profile", sourceRoute: "profile", lastSeenAt: "2026-11-18T10:00:00.000Z" }
      ],
      "unipa.course.server-counts": {
        "国際政治Ｂ": { course: "国際政治Ｂ", fetchedAt: "2026-11-18T12:00:00.000Z", buttons: { 課題提出: { remaining: 0, total: 1, hasBadge: true } } }
      },
      submittedCache: {},
      revertedTasks: {}
    }
  });

  await env.ns.deadlineDashboard.rescan();
  const entries = env.ns.utils.normalizeStoredList(env.getStore()["unipa.deadline.entries"]);
  assert.deepEqual(entries.map((e) => e.id), ["profile-keep"], "ポータル消滅分と残り0件確定のプロファイル分のみ除外されること");
});

test("questionnaire: クラスプロファイル収集アンケートを同題名一覧由来より優先し別科目同名アンケートは維持する", () => {
  const enqTable = (title, kigen, statusText, signCls, categoryTitle = "授業利用アンケート") => makeDomNode({
    tagName: "DIV",
    className: "ui-panel",
    children: [
      makeDomNode({ tagName: "DIV", className: "ui-panel-title", textContent: categoryTitle }),
      makeDomNode({
        tagName: "TABLE",
        className: "enqHeaderGrid",
        children: [makeDomNode({
          tagName: "TBODY",
          children: [makeDomNode({
            tagName: "TR",
            children: [
              makeDomNode({ tagName: "TD", className: "enqName", children: [makeDomNode({ tagName: "A", textContent: title })] }),
              makeDomNode({ tagName: "TD", className: "kigen", textContent: kigen }),
              makeDomNode({ tagName: "TD", children: [makeDomNode({ tagName: "SPAN", className: `sign ${signCls}`, textContent: statusText })] })
            ]
          })]
        })]
      })
    ]
  });

  const cpHeader = makeDomNode({ tagName: "DIV", className: "cpTopArea", children: [makeDomNode({ tagName: "DIV", className: "cpTgtName", textContent: "国際政治B" })] });
  const envProfile = loadEnv({
    route: "profile",
    docRoot: makeDomNode({ tagName: "BODY", children: [cpHeader, enqTable("第7回授業 リアクションペーパー", "2099/11/23(月) 17:00", "未回答", "signStillAns")] })
  });
  const scannedProfile = envProfile.ns.scanner.scanQuestionnaireListPage();
  assert.equal(scannedProfile[0]?.sourceRoute, "profile", "クラスプロファイル上のアンケートは sourceRoute='profile' になること");
  assert.equal(scannedProfile[0]?.lessonName, "国際政治B");

  // 同じ題名・表記揺れ/未特定一覧とプロファイル側、さらに別科目の同名アンケートが混在してもプロファイル優先＋別科目維持
  const deduped = envProfile.ns.dataProcessor.deduplicateQuestionnaires([
    { id: "q:list-unscoped", title: "第7回授業 リアクションペーパー", lessonName: "", category: "授業利用アンケート", date: "2099/11/23(月) 17:00", status: "unanswered", sourceRoute: "questionnaires" },
    { id: "q:list-scoped", title: "第7回授業 リアクションペーパー", lessonName: "国際政治Ｂ (月3)", category: "授業利用アンケート", date: "2099/11/23(月) 17:00", status: "unanswered", sourceRoute: "questionnaires" },
    scannedProfile[0],
    { id: "q:other-profile", title: "第7回授業 リアクションペーパー", lessonName: "憲法学", category: "授業利用アンケート", date: "2099/11/23(月) 17:00", status: "unanswered", sourceRoute: "profile" }
  ], {});

  assert.equal(deduped.length, 2, "同科目重複は統合し別科目同名アンケートは維持すること");
  const intl = deduped.find((e) => /国際政治/.test(e.lessonName || ""));
  assert.equal(intl?.id, scannedProfile[0].id, "同題名重複ではクラスプロファイル収集側が優先されること");
  assert.equal(intl?.sourceRoute, "profile");
  assert.equal(deduped.some((e) => e.lessonName === "憲法学"), true, "別科目の同名アンケートも消えないこと");
});
