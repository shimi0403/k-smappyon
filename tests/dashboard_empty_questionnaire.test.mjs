import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

const keys = {
  questionnaireEntries: "unipa.questionnaire.entries",
  submittedCache: "submittedCache",
  courseServerCounts: "unipa.course.server-counts"
};

let route = "profile";
let store = {};

const normalizeStoredList = (value) => {
  if (Array.isArray(value)) return value;
  return Array.isArray(value?.entries) ? value.entries : [];
};

const storage = {
  read: async (requested) => {
    if (Array.isArray(requested)) {
      return Object.fromEntries(requested.map((key) => [key, store[key]]));
    }
    return { [requested]: store[requested] };
  },
  write: async (value) => {
    store = { ...store, ...JSON.parse(JSON.stringify(value)) };
  }
};

globalThis.window = {};
globalThis.window.top = globalThis.window;
globalThis.document = {
  documentElement: null,
  getElementById: () => null
};

globalThis.UnipaExt = {
  constants: { storageKeys: keys },
  storage,
  utils: {
    normalizeStoredList,
    normalizeKey: (value) => String(value || "").trim(),
    debugLog: () => {}
  },
  scanner: {
    scanQuestionnaireListPage: () => [],
    scanQuestionnaireAnswerPage: () => null,
    scanCourseTopCounts: () => [],
    stripTransient: (item) => item
  },
  pageContext: { markDocument: () => ({ route }) }
};

const code = fs.readFileSync(path.join(root, "..", "src", "content", "dashboard", "dashboard.js"), "utf8");
new Function(code)();

const dashboard = globalThis.UnipaExt.deadlineDashboard;

test("クラスプロファイルの空走査は未回答アンケートを消さない", async () => {
  route = "profile";
  store = {
    [keys.questionnaireEntries]: {
      entries: [
        { id: "q1", title: "授業評価アンケート", status: "unanswered", date: "2099/12/31" }
      ],
      fetchedAt: "2026-11-01T00:00:00.000Z"
    }
  };

  await dashboard.start();

  const entries = normalizeStoredList(store[keys.questionnaireEntries]);
  assert.deepEqual(entries.map((entry) => entry.id), ["q1"]);
});

test("アンケート一覧の空走査は未回答・回答中だけを刈り取る", async () => {
  route = "questionnaires";
  store = {
    [keys.questionnaireEntries]: {
      entries: [
        { id: "q1", title: "授業評価アンケート", status: "unanswered" },
        { id: "q2", title: "回答中のアンケート", status: "in_progress" },
        { id: "q3", title: "回答済みアンケート", status: "answered" }
      ],
      fetchedAt: "2026-11-01T00:00:00.000Z"
    }
  };

  await dashboard.rescan();

  const entries = normalizeStoredList(store[keys.questionnaireEntries]);
  assert.deepEqual(entries.map((entry) => entry.id), ["q3"]);
});
