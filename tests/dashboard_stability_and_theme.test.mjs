import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(root, "..");

function createFakeElement(tagName = "div", ownerDocument = null) {
  const classes = new Set();
  const attrs = new Map();
  const children = [];
  let text = "";
  const element = {
    nodeType: 1,
    tagName: String(tagName).toUpperCase(),
    ownerDocument,
    parentElement: null,
    children,
    style: {},
    dataset: {},
    classList: {
      add: (...names) => names.filter(Boolean).forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) { classes.delete(name); return false; }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      }
    },
    get className() {
      return Array.from(classes).join(" ");
    },
    set className(value) {
      classes.clear();
      String(value || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
    },
    get id() {
      return attrs.get("id") || "";
    },
    set id(value) {
      if (value) attrs.set("id", String(value));
      else attrs.delete("id");
    },
    get textContent() {
      if (children.length === 0) return text;
      return text + children.map((child) => child.textContent).join(" ");
    },
    set textContent(value) {
      children.length = 0;
      text = String(value ?? "");
    },
    setAttribute(name, value) {
      const normalized = String(value);
      attrs.set(name, normalized);
      if (name === "class") element.className = normalized;
    },
    getAttribute(name) {
      if (name === "class") return element.className;
      return attrs.has(name) ? attrs.get(name) : null;
    },
    appendChild(child) {
      child.parentElement = element;
      children.push(child);
      return child;
    },
    append(...nodes) {
      nodes.forEach((node) => {
        if (typeof node === "string") {
          text += node;
        } else if (node) {
          element.appendChild(node);
        }
      });
    },
    remove() {
      if (!element.parentElement) return;
      const list = element.parentElement.children;
      const idx = list.indexOf(element);
      if (idx >= 0) list.splice(idx, 1);
      element.parentElement = null;
    },
    cloneNode(deep = false) {
      const copy = createFakeElement(tagName, ownerDocument);
      copy.className = element.className;
      attrs.forEach((v, k) => copy.setAttribute(k, v));
      copy.textContent = text;
      if (deep) {
        children.forEach((child) => copy.appendChild(child.cloneNode(true)));
      }
      return copy;
    },
    closest(selector) {
      let cur = element;
      while (cur) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      return element.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const results = [];
      const selectors = splitSelectors(selector);
      const visit = (node) => {
        for (const child of node.children) {
          if (selectors.some((part) => matchesComplexSelector(child, part, element))) {
            results.push(child);
          }
          visit(child);
        }
      };
      visit(element);
      return results;
    }
  };
  return element;
}

function splitSelectors(selector) {
  return String(selector || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function matchesSingleCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  let rest = compound.trim();
  if (!rest) return false;

  if (rest.includes(":not(")) {
    const notMatch = rest.match(/:not\(([^)]+)\)/);
    if (notMatch) {
      if (matchesSingleCompound(el, notMatch[1])) return false;
      rest = rest.replace(notMatch[0], "");
    }
  }

  const attrMatches = [...rest.matchAll(/\[([^\]=*^$]+)(?:(\*|\^|\$)?=['"]?([^'"\]]+)['"]?)?\]/g)];
  for (const [, attrName, op, expected] of attrMatches) {
    const actual = el.getAttribute(attrName);
    if (expected === undefined) {
      if (actual === null) return false;
    } else if (op === "*") {
      if (!String(actual || "").includes(expected)) return false;
    } else if (op === "^") {
      if (!String(actual || "").startsWith(expected)) return false;
    } else if (op === "$") {
      if (!String(actual || "").endsWith(expected)) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  rest = rest.replace(/\[[^\]]+\]/g, "");

  const idMatch = rest.match(/#([A-Za-z0-9_:-]+)/);
  if (idMatch) {
    if (el.id !== idMatch[1]) return false;
    rest = rest.replace(idMatch[0], "");
  }

  const classMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)];
  for (const [, cls] of classMatches) {
    if (!el.classList.contains(cls)) return false;
  }
  rest = rest.replace(/\.[A-Za-z0-9_-]+/g, "");

  if (rest && el.tagName !== rest.toUpperCase()) return false;
  return true;
}

function matchesSimpleSelector(el, selector) {
  return splitSelectors(selector).some((part) => matchesComplexSelector(el, part, null));
}

function matchesComplexSelector(el, complex, scopeRoot) {
  const tokens = complex.trim().split(/\s+/);
  if (!matchesSingleCompound(el, tokens[tokens.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i -= 1) {
    const part = tokens[i];
    if (part === ">") continue;
    const direct = tokens[i + 1] === ">";
    if (direct) {
      if (!cur || cur === scopeRoot || !matchesSingleCompound(cur, part)) return false;
      cur = cur.parentElement;
      continue;
    }
    while (cur && cur !== scopeRoot && !matchesSingleCompound(cur, part)) {
      cur = cur.parentElement;
    }
    if (!cur || cur === scopeRoot) return false;
    cur = cur.parentElement;
  }
  return true;
}

function createFakeDocument() {
  const doc = {
    title: "K-SMAPY test",
    documentElement: null,
    body: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    getElementById(id) {
      return doc.body.querySelector(`#${id}`);
    },
    querySelector(selector) {
      return doc.body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.body.querySelectorAll(selector);
    }
  };
  doc.documentElement = createFakeElement("html", doc);
  doc.body = createFakeElement("body", doc);
  return doc;
}

function setupEnvironment(memoryStore = {}) {
  const doc = createFakeDocument();
  globalThis.document = doc;
  globalThis.location = { protocol: "https:", hostname: "ksmapy.kokugakuin.ac.jp", pathname: "/uprx/" };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          list.forEach((k) => {
            if (k in memoryStore) out[k] = structuredClone(memoryStore[k]);
          });
          return out;
        },
        set: async (obj) => {
          Object.entries(obj).forEach(([k, v]) => {
            memoryStore[k] = structuredClone(v);
          });
        },
        remove: async (keys) => {
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete memoryStore[k]);
        }
      },
      onChanged: { addListener() {} }
    },
    runtime: {
      getManifest: () => ({ version: "2.3" }),
      sendMessage: async () => ({})
    }
  };
  globalThis.UnipaExt = {};

  const files = [
    "src/shared/constants.js",
    "src/shared/utils.js",
    "src/shared/storage.js",
    "src/shared/selectors.js",
    "src/content/dashboard/constants.js",
    "src/content/dashboard/classification_utils.js",
    "src/content/dashboard/date_utils.js",
    "src/content/dashboard/deadline_harvest.js",
    "src/content/dashboard/data_processor.js",
    "src/content/dashboard/scanner.js",
    "src/content/dashboard/dashboard.js"
  ];
  files.forEach((rel) => {
    const src = readFileSync(path.join(repoRoot, rel), "utf8");
    new Function(src)();
  });
  return doc;
}

function addQuestionnaireDom(doc, { courseName = "", title, date, statusText, statusClass = "" }) {
  if (courseName) {
    const area = doc.createElement("div");
    area.className = "cpTopArea";
    const span = doc.createElement("span");
    span.className = "cpTgtName";
    span.textContent = courseName;
    area.appendChild(span);
    doc.body.appendChild(area);
  }
  const panel = doc.createElement("div");
  panel.className = "ui-panel";
  const panelTitle = doc.createElement("span");
  panelTitle.className = "ui-panel-title";
  panelTitle.textContent = "授業利用アンケート";
  panel.appendChild(panelTitle);

  const table = doc.createElement("table");
  table.className = "enqHeaderGrid";
  const nameCell = doc.createElement("td");
  nameCell.className = "enqName";
  const link = doc.createElement("a");
  link.className = "ui-commandlink";
  link.textContent = title;
  nameCell.appendChild(link);

  const kigenCell = doc.createElement("td");
  kigenCell.className = "kigen";
  kigenCell.textContent = `期限：${date}`;

  const statusSpan = doc.createElement("span");
  statusSpan.className = statusClass ? `sign ${statusClass}` : "sign";
  statusSpan.textContent = statusText;

  table.append(nameCell, kigenCell, statusSpan);
  panel.appendChild(table);
  doc.body.appendChild(panel);
}

test("parseEnqStatus はクラス名なしでも文言ベースで回答状態を正確に判定する", () => {
  const doc = setupEnvironment();
  const scanner = globalThis.UnipaExt.scanner;
  assert.equal(typeof scanner.parseEnqStatus, "function", "scanner.parseEnqStatus が公開されていること");

  const span = doc.createElement("span");
  span.className = "sign";
  assert.equal(scanner.parseEnqStatus(span, "回答済"), "answered");
  assert.equal(scanner.parseEnqStatus(span, "回答中"), "in_progress");
  assert.equal(scanner.parseEnqStatus(span, "未回答"), "unanswered");
  assert.equal(scanner.parseEnqStatus(span, "受付終了"), "closed");
  assert.equal(scanner.parseEnqStatus(span, "締切"), "closed");
  assert.equal(scanner.parseEnqStatus(span, "回答期間外"), "closed");
  // 文言がクラス名と食い違う場合は文言を優先する
  const misleading = doc.createElement("span");
  misleading.className = "sign ansTotal";
  assert.equal(scanner.parseEnqStatus(misleading, "回答済"), "answered");
});

test("scanQuestionnaireListPage は同名別科目アンケートに別IDを割り当て科目名を保持する", () => {
  const doc1 = setupEnvironment();
  addQuestionnaireDom(doc1, {
    courseName: "法と社会参加 【火曜2限】(1001)",
    title: "講義内で課題を確認してください。",
    date: "2026/10/20(火) 23:59",
    statusText: "未回答"
  });
  const listA = globalThis.UnipaExt.scanner.scanQuestionnaireListPage();

  const doc2 = setupEnvironment();
  addQuestionnaireDom(doc2, {
    courseName: "英米地域文化論II 【水曜3限】(2002)",
    title: "講義内で課題を確認してください。",
    date: "2026/10/20(火) 23:59",
    statusText: "未回答"
  });
  const listB = globalThis.UnipaExt.scanner.scanQuestionnaireListPage();

  assert.equal(listA.length, 1);
  assert.equal(listB.length, 1);
  assert.equal(listA[0].lessonName, "法と社会参加");
  assert.equal(listB[0].lessonName, "英米地域文化論II");
  assert.notEqual(listA[0].id, listB[0].id, "同名別科目のアンケートIDが衝突してはいけない");
});

test("processQuestionnaires (rescan) は別科目の同名アンケートを誤って刈り取らない", async () => {
  const store = {};
  const doc = setupEnvironment(store);
  globalThis.UnipaExt.pageContext = {
    detectPageType: () => "profile",
    markDocument: () => ({ route: "profile" })
  };

  addQuestionnaireDom(doc, {
    courseName: "法と社会参加",
    title: "リアクションペーパー",
    date: "2026/10/21(水) 23:59",
    statusText: "未回答"
  });
  await globalThis.UnipaExt.deadlineDashboard.rescan();

  // 別科目画面に遷移して同名別日のアンケートを走査
  doc.body.children.length = 0;
  addQuestionnaireDom(doc, {
    courseName: "英米地域文化論II",
    title: "リアクションペーパー",
    date: "2026/10/22(木) 23:59",
    statusText: "未回答"
  });
  await globalThis.UnipaExt.deadlineDashboard.rescan();

  const saved = store[globalThis.UnipaExt.constants.storageKeys.questionnaireEntries]?.entries || [];
  assert.equal(saved.length, 2, "同名別科目の2件とも保持されること");
  assert.deepEqual(
    saved.map((e) => e.lessonName).sort(),
    ["法と社会参加", "英米地域文化論II"]
  );
});

test("scanProfileAssignments はクラスプロファイルの課題一覧テーブル(#funcForm:gakKdiTstList)から未提出・提出受付中課題を抽出する", () => {
  const doc = setupEnvironment();
  const scanner = globalThis.UnipaExt.scanner;
  assert.equal(typeof scanner.scanProfileAssignments, "function", "scanner.scanProfileAssignments が存在すること");

  const top = doc.createElement("div");
  top.className = "cpTopArea";
  const courseSpan = doc.createElement("span");
  courseSpan.className = "cpTgtName";
  courseSpan.textContent = "比較政治入門 【水曜2限】(3310)";
  top.appendChild(courseSpan);
  doc.body.appendChild(top);

  const tableWrap = doc.createElement("div");
  tableWrap.id = "funcForm:gakKdiTstList";
  const tbody = doc.createElement("tbody");
  tbody.id = "funcForm:gakKdiTstList_data";

  const makeRow = (ri, title, deadline, status) => {
    const tr = doc.createElement("tr");
    tr.setAttribute("data-ri", String(ri));
    const tdKind = doc.createElement("td");
    tdKind.className = "colSize8";
    tdKind.textContent = "課題";
    const tdTitle = doc.createElement("td");
    tdTitle.className = "colSizeTitle";
    const link = doc.createElement("a");
    link.className = "ui-commandlink";
    link.textContent = title;
    tdTitle.appendChild(link);
    const tdStart = doc.createElement("td");
    const sDate = doc.createElement("span");
    sDate.className = "dateDisp";
    sDate.textContent = "2026/10/07(水) 09:00";
    tdStart.appendChild(sDate);
    const tdEnd = doc.createElement("td");
    const eDate = doc.createElement("span");
    eDate.className = "dateDisp";
    eDate.textContent = deadline;
    tdEnd.appendChild(eDate);
    const tdStatus = doc.createElement("td");
    const sign = doc.createElement("span");
    sign.className = "sign";
    sign.textContent = status;
    tdStatus.appendChild(sign);
    tr.append(tdKind, tdTitle, tdStart, tdEnd, tdStatus);
    return tr;
  };

  tbody.append(
    makeRow(0, "小リポート（1）", "2026/10/26(月) 23:59", "提出受付中"),
    makeRow(1, "第1回課題", "2026/10/10(土) 23:59", "提出済")
  );
  tableWrap.appendChild(tbody);
  doc.body.appendChild(tableWrap);

  const items = scanner.scanProfileAssignments();
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "小リポート（1）");
  assert.equal(items[0].lessonName, "比較政治入門");
  assert.equal(items[0].date, "2026/10/26(月) 23:59");
  assert.equal(items[0].status, "unsubmitted");
});

test("selectors.js は課題テーブル・アンケート・コース領域の正規セレクタを集約定義する", () => {
  setupEnvironment();
  const dom = globalThis.UnipaExt.selectors.DOM;
  assert.ok(dom.assignmentTable, "assignmentTable セレクタが定義されていること");
  assert.ok(dom.enqHeaderGrid, "enqHeaderGrid セレクタが定義されていること");
  assert.ok(dom.courseTopArea, "courseTopArea セレクタが定義されていること");
  assert.ok(dom.portalDeadlineTab, "portalDeadlineTab セレクタが定義されていること");
});

test("CSS 配色統一と M3・アクセシビリティ基準を満たす", () => {
  const themeCss = readFileSync(path.join(repoRoot, "src", "content", "css", "theme.css"), "utf8");
  const darkSiteCss = readFileSync(path.join(repoRoot, "src", "content", "css", "dark_site.css"), "utf8");
  const appCss = readFileSync(path.join(repoRoot, "src", "content", "css", "app.css"), "utf8");
  const popupCss = readFileSync(path.join(repoRoot, "src", "popup", "popup.css"), "utf8");
  const welcomeCss = readFileSync(path.join(repoRoot, "src", "welcome", "welcome.css"), "utf8");

  [
    "--unipa-on-accent",
    "--unipa-on-success-soft",
    "--unipa-on-warning-soft",
    "--unipa-on-danger-soft"
  ].forEach((token) => {
    assert.ok(themeCss.includes(token), `theme.css に ${token} が定義されていること`);
  });

  assert.ok(!darkSiteCss.includes("color: #12141a"), "dark_site.css の直書き #12141a を変数化すること");
  assert.ok(darkSiteCss.includes("var(--unipa-on-accent)"), "dark_site.css は var(--unipa-on-accent) を使用すること");

  const forbiddenAppHexes = ["#ffffff", "#eaeaea", "#e17009", "#fffef9", "#f0f0f0", "#222222", "#cd0a0a", "#111111", "#cccccc", "#1565c0", "#c79a00"];
  forbiddenAppHexes.forEach((hex) => {
    assert.ok(!appCss.toLowerCase().includes(hex), `app.css にハードコード色 ${hex} が残っていないこと`);
  });
  assert.ok(appCss.includes("prefers-reduced-motion"), "app.css に reduced-motion 対応があること");

  const forbiddenPopupHexes = ["#005882", "#175cd3", "#067647", "#cd0a0a", "#6941c6", "#c11574", "#0f766e", "#f3f6fb", "#172033"];
  forbiddenPopupHexes.forEach((hex) => {
    assert.ok(!popupCss.toLowerCase().includes(hex), `popup.css にハードコード色 ${hex} が残っていないこと`);
  });
  assert.ok(popupCss.includes("#12141a") && popupCss.includes("#e4e2e9") && popupCss.includes("#5aa9ff"), "popup.css ダーク配色が theme.css と統一されていること");
  assert.ok(!welcomeCss.toLowerCase().includes("#f3f6fb") && !welcomeCss.toLowerCase().includes("#182033"), "welcome.css のライト基調も M3 トークン基準に統一されていること");
  assert.ok(welcomeCss.includes("#12141a") && welcomeCss.includes("#e4e2e9"), "welcome.css ダーク配色が theme.css と統一されていること");
});

test("DADSフォーカスリング・4段階階調とアイコン併用alt方針が維持されている", () => {
  const themeCss = readFileSync(path.join(repoRoot, "src/content/css/theme.css"), "utf8");
  const popupCss = readFileSync(path.join(repoRoot, "src/popup/popup.css"), "utf8");
  const welcomeCss = readFileSync(path.join(repoRoot, "src/welcome/welcome.css"), "utf8");
  const headerButtonJs = readFileSync(path.join(repoRoot, "src/content/header_button.js"), "utf8");

  assert.ok(themeCss.includes("--unipa-primary: #0017c1"), "theme.css ライトのDADSプライマリ色が欠如");
  assert.ok(themeCss.includes("--unipa-focus-ring: #000000"), "theme.css ライトのDADSフォーカス色が欠如");
  assert.ok(themeCss.includes("--unipa-focus-gap: #ffd43d"), "theme.css ライトのDADSフォーカスギャップ色が欠如");
  assert.ok(themeCss.includes("--unipa-focus-ring: #ffd43d"), "theme.css ダークのDADSフォーカス色が欠如");
  assert.ok(themeCss.includes("--unipa-surface-high: #282d38"), "theme.css ダーク4段階階調が欠如");
  assert.ok(themeCss.includes("--unipa-line-strong: #6d7382"), "theme.css DADS 3:1境界トークンが欠如");
  assert.ok(themeCss.includes("var(--unipa-focus-gap)"), "theme.css に2重フォーカスギャップが未設定");
  assert.ok(popupCss.includes("--focus-ring: #ffd43d"), "popup.css にDADSダークフォーカス色が欠如");
  assert.ok(popupCss.includes("--focus-ring: #000000") && popupCss.includes("--focus-gap: #ffd43d"), "popup.css にDADSライト2重フォーカス色が欠如");
  assert.ok(welcomeCss.includes("--focus-ring: #ffd43d"), "welcome.css にDADSダークフォーカス色が欠如");
  assert.ok(welcomeCss.includes("--focus-ring: #000000") && welcomeCss.includes("--focus-gap: #ffd43d"), "welcome.css にDADSライト2重フォーカス色が欠如");
  assert.ok(headerButtonJs.includes('image.alt = ""'), "pyonボタンのテキスト併用アイコンはDADS準拠でalt空文字にすべき");
});

test("ダッシュボード・設定パネル・他箇所の左側色付けをすべて廃止し科目ごとの色分けは上辺/セルで維持している", () => {
  const appCss = readFileSync(path.join(repoRoot, "src/content/css/app.css"), "utf8");
  const themeCss = readFileSync(path.join(repoRoot, "src/content/css/theme.css"), "utf8");
  const popupCss = readFileSync(path.join(repoRoot, "src/popup/popup.css"), "utf8");
  const welcomeCss = readFileSync(path.join(repoRoot, "src/welcome/welcome.css"), "utf8");

  for (const [name, css] of [["app.css", appCss], ["theme.css", themeCss], ["popup.css", popupCss], ["welcome.css", welcomeCss]]) {
    assert.ok(!/border-left:\s*[2-9]px/.test(css), `${name} に左側の太線色付けが残っている`);
    assert.ok(!css.includes("border-left-color"), `${name} に border-left-color が残っている`);
    assert.ok(!/inset\s+[1-9]px\s+0/.test(css), `${name} に左側の inset 色帯が残っている`);
  }
  assert.ok(appCss.includes("background: var(--unipa-course-border)"), "科目ごとの上辺色分け (--unipa-course-border) は維持されていること");
  assert.ok(appCss.includes("border-top: 3px solid var(--unipa-course-border)"), "行クラスの科目色分けは上辺ラインとして維持されていること");
});

test("既定false設定が未指定時にtrue扱いにならない（!== false逆転バグ回帰ガード）", () => {
  const enhancerJs = readFileSync(path.join(repoRoot, "src/content/page_enhancer.js"), "utf8");
  const rendererJs = readFileSync(path.join(repoRoot, "src/content/dashboard/ui_renderer.js"), "utf8");
  const wizardJs = readFileSync(path.join(repoRoot, "src/content/update_wizard.js"), "utf8");
  const welcomeHtml = readFileSync(path.join(repoRoot, "src/welcome/welcome.html"), "utf8");
  const welcomeJs = readFileSync(path.join(repoRoot, "src/welcome/welcome.js"), "utf8");

  assert.ok(enhancerJs.includes("settings.hideFooterEnabled === true"), "hideFooterEnabled が !== false に戻っていないこと");
  assert.ok(enhancerJs.includes("settings.portalCleanupEnabled === true"), "portalCleanupEnabled が !== false に戻っていないこと");
  assert.ok(!enhancerJs.includes("hideFooterEnabled !== false") && !enhancerJs.includes("portalCleanupEnabled !== false"));
  assert.ok(wizardJs.includes("profileQuestionnaireCheckAll === true"), "profileQuestionnaireCheckAll が !== false に戻っていないこと");
  assert.ok(!rendererJs.includes("dashboardShowAttendance !== false"), "dashboardShowAttendance が !== false になっていないこと");
  assert.ok(rendererJs.includes("dashboardShowAttendance === true"), "dashboardShowAttendance が === true で判定されていること");
  assert.ok(!welcomeHtml.includes("setupPreview") && !welcomeJs.includes("renderPreview"), "welcome のプレビューは完全削除されていること");
});

test("削除済みUI機能・バックグラウンドセッション維持の回帰ガード", () => {
  const enhancerJs = readFileSync(path.join(repoRoot, "src/content/page_enhancer.js"), "utf8");
  const rendererJs = readFileSync(path.join(repoRoot, "src/content/dashboard/ui_renderer.js"), "utf8");
  const swJs = readFileSync(path.join(repoRoot, "src/background/service_worker.js"), "utf8");
  const mainJs = readFileSync(path.join(repoRoot, "src/content/main.js"), "utf8");
  const popupHtml = readFileSync(path.join(repoRoot, "src/popup/popup.html"), "utf8");
  const welcomeHtml = readFileSync(path.join(repoRoot, "src/welcome/welcome.html"), "utf8");
  const manifestJson = readFileSync(path.join(repoRoot, "manifest.json"), "utf8");

  assert.ok(!enhancerJs.includes('mode: "pre"'), "サービス停止前のヘッダー表示(pre)が削除されていること");
  assert.ok(!enhancerJs.includes("まもなく定期メンテナンス"), "停止前予告文言が削除されていること");
  assert.ok(!enhancerJs.includes("セッション維持"), "メンテ帯にセッション維持の文言がないこと");
  assert.ok(!rendererJs.includes("セッション維持"), "ダッシュボードにセッション維持の文言がないこと");
  assert.ok(!popupHtml.includes("セッション維持"), "設定画面にセッション維持の文言がないこと");
  assert.ok(!welcomeHtml.includes("セッション維持"), "初回設定画面にセッション維持の文言がないこと");
  assert.ok(!swJs.includes("keepaliveEnabled") && !mainJs.includes("keepaliveEnabled"), "セッション維持が設定トグル非依存でバックグラウンド稼働すること");
  assert.ok(!manifestJson.includes("submission_validator.js"), "課題提出条件表示スクリプトがmanifestから削除されていること");
  assert.ok(!popupHtml.includes("submissionValidationEnabled"), "提出前チェック設定がpopupから削除されていること");
  assert.ok(!rendererJs.includes("renderLearning") && !rendererJs.includes("exportFreePeriodCsv"), "時間割出力・成績機能がダッシュボードから削除されていること");
  assert.ok(!popupHtml.includes("dashboardShowLearning"), "時間割・成績タブ設定がpopupから削除されていること");
});

test("dataProcessor.makeHiddenKey / isHiddenItem / isCompletedItem が非表示キーと完了状態を正確に判定する", () => {
  setupEnvironment();
  const dp = globalThis.UnipaExt.dataProcessor;
  assert.equal(typeof dp.makeHiddenKey, "function");
  assert.equal(typeof dp.isHiddenItem, "function");
  assert.equal(typeof dp.isCompletedItem, "function");

  const kEnqLong = dp.makeHiddenKey({ type: "アンケート", title: "授業満足度　アンケート", lessonName: "社会学概論" });
  const kEnqShort = dp.makeHiddenKey({ type: "アンケ", title: "授業満足度 アンケート", lessonName: "社会学概論" });
  const kTask = dp.makeHiddenKey({ type: "課題", title: "第1回レポート", lessonName: "経済学" });
  const kNotice = dp.makeHiddenKey({ type: "掲示", title: "休講のお知らせ", from: "教務課" });

  assert.equal(kEnqLong, kEnqShort, "種別「アンケート」と公式バッジ表記「アンケ」で同一の非表示キーを生成すること");
  assert.notEqual(kEnqLong, kTask);
  assert.notEqual(kTask, kNotice);

  const hiddenMap = { [kEnqLong]: { key: kEnqLong, title: "授業満足度アンケート" } };
  assert.equal(dp.isHiddenItem({ type: "アンケート", title: "授業満足度アンケート", lessonName: "社会学概論" }, hiddenMap), true);
  assert.equal(dp.isHiddenItem({ type: "アンケート", title: "別アンケート", lessonName: "社会学概論" }, hiddenMap), false);

  const cache = { c1: { id: "t1", title: "第1回レポート", lessonName: "経済学" } };
  const qs = [{ id: "q1", title: "授業満足度アンケート", lessonName: "社会学概論", status: "answered" }];
  assert.equal(dp.isCompletedItem({ type: "課題", title: "第1回レポート", lessonName: "経済学" }, cache, qs), true);
  assert.equal(dp.isCompletedItem({ type: "アンケート", title: "授業満足度アンケート", lessonName: "社会学概論", status: "unanswered" }, cache, qs), true);
  assert.equal(dp.isCompletedItem({ type: "課題", title: "未提出課題", lessonName: "経済学", status: "unsubmitted" }, cache, qs), false);
});

test("scanCompletedProfileAssignments は提出済課題のみを返し既存 scanProfileAssignments の動作を崩さない", () => {
  const doc = setupEnvironment();
  const scanner = globalThis.UnipaExt.scanner;
  assert.equal(typeof scanner.scanCompletedProfileAssignments, "function");

  const top = doc.createElement("div");
  top.className = "cpTopArea";
  const c = doc.createElement("span");
  c.className = "cpTgtName";
  c.textContent = "比較政治入門 【水曜2限】";
  top.appendChild(c);
  doc.body.appendChild(top);

  const tableWrap = doc.createElement("div");
  tableWrap.id = "funcForm:gakKdiTstList";
  const tbody = doc.createElement("tbody");
  tbody.id = "funcForm:gakKdiTstList_data";
  [
    ["未提出レポート", "2099/11/01(日) 23:59", "提出受付中"],
    ["第1回提出済課題", "2099/10/10(土) 23:59", "提出済"]
  ].forEach(([t, d, s], i) => {
    const tr = doc.createElement("tr");
    tr.setAttribute("data-ri", String(i));
    const td1 = doc.createElement("td"); td1.className = "colSize8"; td1.textContent = "課題";
    const td2 = doc.createElement("td"); td2.className = "colSizeTitle";
    const a = doc.createElement("a"); a.textContent = t; td2.appendChild(a);
    const td3 = doc.createElement("td");
    const dSpan = doc.createElement("span"); dSpan.className = "dateDisp"; dSpan.textContent = d; td3.appendChild(dSpan);
    const td4 = doc.createElement("td");
    const sSpan = doc.createElement("span"); sSpan.className = "sign"; sSpan.textContent = s; td4.appendChild(sSpan);
    tr.append(td1, td2, td3, td4);
    tbody.appendChild(tr);
  });
  tableWrap.appendChild(tbody);
  doc.body.appendChild(tableWrap);

  const pending = scanner.scanProfileAssignments();
  const completed = scanner.scanCompletedProfileAssignments();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].title, "未提出レポート");
  assert.equal(completed.length, 1);
  assert.equal(completed[0].title, "第1回提出済課題");
  assert.equal(completed[0].status, "submitted");

  const appCss = readFileSync(path.join(repoRoot, "src/content/css/app.css"), "utf8");
  const darkSiteCss = readFileSync(path.join(repoRoot, "src/content/css/dark_site.css"), "utf8");
  assert.ok(appCss.includes(".tone-success"), "app.css に .tone-success が定義されていること");
  assert.ok(appCss.includes(".unipa-item-completed"), "app.css に .unipa-item-completed が定義されていること");
  assert.ok(appCss.includes(".unipa-trash-btn"), "app.css に .unipa-trash-btn が定義されていること");
  assert.ok(appCss.includes(".unipa-portal-date-badges"), "app.css に .unipa-portal-date-badges が定義されていること");
  assert.ok(appCss.includes(".unipa-portal-date-badge"), "app.css に公式準拠 .unipa-portal-date-badge が定義されていること");
  assert.ok(appCss.includes(".unipa-completed-hidden"), "app.css に .unipa-completed-hidden が定義されていること");
  assert.ok(darkSiteCss.includes(".unipa-item-completed"), "dark_site.css にも完了行スタイルがあること");
});

test("processQuestionnaires(fullList) と processPortal は科目特定前の重複アンケートを必ず削除する", async () => {
  const store = {
    "unipa.questionnaire.entries": {
      entries: [
        {
          id: "q-before",
          type: "アンケート",
          title: "第5回リアクションペーパー",
          lessonName: "",
          category: "授業利用アンケート",
          date: "2099/11/23(月) 17:00",
          status: "unanswered"
        },
        {
          id: "q-after",
          type: "アンケート",
          title: "第5回リアクションペーパー",
          lessonName: "法と社会参加",
          category: "授業利用アンケート",
          date: "2099/11/23(月) 17:00",
          status: "unanswered"
        }
      ],
      fetchedAt: new Date().toISOString()
    }
  };
  const doc = setupEnvironment(store);
  globalThis.UnipaExt.pageContext = {
    detectPageType: () => "portal",
    markDocument: () => ({ route: "portal" })
  };
  const portal = doc.createElement("div");
  portal.id = "portalSupport";
  const tabs = doc.createElement("div");
  tabs.className = "ui-tabs";
  const nav = doc.createElement("ul");
  nav.className = "ui-tabs-nav";
  const panels = doc.createElement("div");
  panels.className = "ui-tabs-panels";
  tabs.append(nav, panels);
  portal.appendChild(tabs);
  const targetAnchor = doc.createElement("div");
  targetAnchor.id = "mainWrapBottomPortal";
  doc.body.append(portal, targetAnchor);

  await globalThis.UnipaExt.deadlineDashboard.rescan();
  const afterPortal = store[globalThis.UnipaExt.constants.storageKeys.questionnaireEntries]?.entries || [];
  assert.equal(afterPortal.length, 1, "ポータル解析時に科目特定前エントリが削除されて1件だけ残ること");
  assert.equal(afterPortal[0].lessonName, "法と社会参加");

  // 一覧(Xuk01201相当: lessonNameなし・categoryのみ)を再スキャンしても特定前の別IDを復活させない
  doc.body.children.length = 0;
  globalThis.UnipaExt.pageContext.detectPageType = () => "questionnaires";
  addQuestionnaireDom(doc, {
    courseName: "",
    category: "授業利用アンケート",
    title: "第5回リアクションペーパー",
    date: "2099/11/23(月) 17:00",
    statusText: "未回答"
  });
  await globalThis.UnipaExt.deadlineDashboard.rescan();
  const afterFullList = store[globalThis.UnipaExt.constants.storageKeys.questionnaireEntries]?.entries || [];
  assert.equal(afterFullList.length, 1, "一覧再スキャン時も科目特定前の重複エントリを残さないこと");
  assert.equal(afterFullList[0].lessonName, "法と社会参加");
});

test("scanProfileTests は Jga00701(testList) と Jga02106(testStateList) からテストのみを抽出し課題には混ぜない", () => {
  const doc = setupEnvironment();
  const scanner = globalThis.UnipaExt.scanner;
  assert.equal(typeof scanner.scanProfileTests, "function", "scanner.scanProfileTests が存在すること");

  const top = doc.createElement("div");
  top.className = "cpTopArea";
  const c = doc.createElement("span");
  c.className = "cpTgtName";
  c.textContent = "憲法総論 【金曜2限】";
  top.appendChild(c);
  doc.body.appendChild(top);

  const buildTestTable = (tableId, tbodyId, rowsData) => {
    const wrap = doc.createElement("div");
    wrap.id = tableId;
    const thead = doc.createElement("thead");
    thead.id = `${tableId}_head`;
    const htr = doc.createElement("tr");
    [
      ["col_testGrpName", "テストグループ"],
      ["col_testName", "テスト名"],
      ["col_testjisStartDatetime", "テスト開始日時"],
      ["col_testjisEndDatetime", "テスト終了日時"],
      ["col_testStatus", "ステータス"],
      ["col_mjsCount", "未提出"],
      ["col_testjisDatetime", "テスト実施日時"]
    ].forEach(([id, label]) => {
      const th = doc.createElement("th");
      th.id = `${tableId}:${id}`;
      th.textContent = label;
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    const tbody = doc.createElement("tbody");
    tbody.id = tbodyId;
    rowsData.forEach(([grp, name, start, end, status, mjs, doneAt], idx) => {
      const tr = doc.createElement("tr");
      tr.setAttribute("data-ri", String(idx));
      [grp, name, start, end, status, mjs, doneAt].forEach((val, ci) => {
        const td = doc.createElement("td");
        if (ci === 1) {
          td.className = "colSizeTestName";
          const a = doc.createElement("a");
          a.textContent = val;
          td.appendChild(a);
        } else if (ci === 4) {
          const span = doc.createElement("span");
          span.className = "sign";
          span.textContent = val;
          td.appendChild(span);
        } else {
          td.textContent = val;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    wrap.append(thead, tbody);
    doc.body.appendChild(wrap);
  };

  buildTestTable("funcForm:stateAccordion:testStateList", "funcForm:stateAccordion:testStateList_data", [
    ["確認", "中間小テスト", "2099/10/01 09:00", "2099/11/25(水) 23:59", "受付中", "○", ""],
    ["確認", "第1回テスト", "2099/10/01 09:00", "2099/10/10(金) 23:59", "テスト完了", "", "2099/10/09 10:00"]
  ]);

  const tests = scanner.scanProfileTests();
  assert.equal(tests.length, 2);
  assert.equal(tests[0].type, "テスト");
  assert.equal(tests[0].title, "中間小テスト");
  assert.equal(tests[0].lessonName, "憲法総論");
  assert.equal(tests[0].status, "unsubmitted");
  assert.equal(tests[1].status, "submitted");
  assert.equal(scanner.scanProfileAssignments().length, 0, "課題収集にはテストを混ぜないこと");
});

test("品質・整理ガード: autosave innerHTML撤去・旧ID統一・不要収集とメンテナンス帯の削除", async () => {
  const { existsSync } = await import("node:fs");
  const read = (rel) => readFileSync(path.join(repoRoot, rel), "utf8");

  assert.equal(existsSync(path.join(repoRoot, "src/content/dashboard/schedule_tools.js")), false, "schedule_tools.js が削除されていること");
  assert.equal(read("manifest.json").includes("schedule_tools.js"), false, "manifest.json に schedule_tools.js が残らないこと");
  assert.equal(read("src/content/autosave.js").includes("innerHTML"), false, "autosave.js に innerHTML が残らないこと");
  assert.equal(read("src/content/dashboard/scanner.js").includes("scanTimetablePage"), false, "scanTimetablePage が削除されていること");
  assert.equal(read("src/content/dashboard/scanner.js").includes("scanGradePage"), false, "scanGradePage が削除されていること");
  assert.equal(read("src/content/page_enhancer.js").includes("unipa-maintenance-banner"), false, "メンテナンス帯生成が削除されていること");
  assert.equal(read("src/shared/selectors.js").includes("maintenanceBanner"), false, "selectors.js に maintenanceBanner が残らないこと");
  assert.equal(read("src/content/dashboard/constants.js").includes("unipa-learning-dashboard"), true, "PANEL_ID が unipa-learning-dashboard であること");
  assert.equal(read("src/shared/selectors.js").includes("#unipa-learning-dashboard"), true, "selectors.js の dashboardPanel が新IDであること");

  // formatAssignmentMarkdown の整形確認
  globalThis.UnipaExt = {
    scanner: { scanAssignmentDetailPage: () => null, makeId: (...a) => a.join(":") },
    constants: { storageKeys: { submittedCache: "submittedCache", revertedTasks: "revertedTasks", assignmentDetails: "unipa.assignment.details" } },
    utils: {}
  };
  new Function(read("src/content/dashboard/submission_handler.js"))();
  const md = globalThis.UnipaExt.submissionHandler.formatAssignmentMarkdown({
    title: "期末レポート",
    lessonName: "法学入門",
    date: "2026/12/20 23:59",
    method: "ファイル提出",
    detail: "講義内容を踏まえて2000字で論じなさい。",
    hasAttachment: true,
    attachmentNames: ["課題要項.pdf", "参考資料.docx"]
  });
  assert.ok(md.includes("# 期末レポート"));
  assert.ok(md.includes("- 科目: 法学入門"));
  assert.ok(md.includes("- 提出期間: 2026/12/20 23:59"));
  assert.ok(md.includes("- 添付ファイル: 課題要項.pdf / 参考資料.docx"));
  assert.ok(md.includes("## 課題内容\n講義内容を踏まえて2000字で論じなさい。"));

  // manifest.json の現行バージョンに対応するリリースノートが welcome.js に登録されていること
  const manifest = JSON.parse(read("manifest.json"));
  const welcomeSrc = read("src/welcome/welcome.js");
  assert.ok(welcomeSrc.includes(`"${manifest.version}": Object.freeze({`), `welcome.js に v${manifest.version} のリリースノートが未登録`);
  const popupSrc = read("src/popup/popup.js");
  assert.ok(popupSrc.includes("unipa.hidden.portal-items"), "バックアップ対象に非表示項目が含まれていること");
});
