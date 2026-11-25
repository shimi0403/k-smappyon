import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(root, "..");

function createStorageArea(initial = {}) {
  let bag = JSON.parse(JSON.stringify(initial));
  return {
    get: async (keys) => {
      if (keys == null) return { ...bag };
      if (Array.isArray(keys)) return Object.fromEntries(keys.map((k) => [k, bag[k]]));
      if (typeof keys === "string") return { [keys]: bag[keys] };
      return { ...bag };
    },
    set: async (patch) => {
      bag = { ...bag, ...JSON.parse(JSON.stringify(patch)) };
    },
    remove: async (keys) => {
      (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete bag[k]);
    },
    _dump: () => bag
  };
}

function loadServiceWorkerEnv({ initialLocal = {}, initialSession = {} } = {}) {
  const localArea = createStorageArea(initialLocal);
  const sessionArea = createStorageArea(initialSession);
  let onMessageHandler = null;
  let onDeterminingHandler = null;

  globalThis.self = globalThis;
  globalThis.importScripts = () => {};
  globalThis.UnipaExt = {};
  globalThis.chrome = {
    storage: {
      local: localArea,
      session: sessionArea,
      onChanged: { addListener: () => {} }
    },
    runtime: {
      getManifest: () => ({ version: "2.3.15" }),
      getURL: (p) => `chrome-extension://test-id/${p}`,
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: (fn) => { onMessageHandler = fn; } }
    },
    alarms: {
      create: async () => {},
      clear: async () => {},
      onAlarm: { addListener: () => {} }
    },
    action: {
      setIcon: async () => {},
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {}
    },
    tabs: {
      query: async () => [],
      sendMessage: async () => null
    },
    downloads: {
      onDeterminingFilename: {
        addListener: (fn) => { onDeterminingHandler = fn; }
      }
    }
  };

  for (const rel of [
    "src/shared/constants.js",
    "src/shared/storage.js",
    "src/shared/utils.js",
    "src/background/service_worker.js"
  ]) {
    new Function(fs.readFileSync(path.join(repoRoot, rel), "utf8"))();
  }

  return {
    ns: globalThis.UnipaExt,
    localArea,
    sessionArea,
    sendMessage: (msg) => new Promise((resolve) => {
      let settled = false;
      const keepOpen = onMessageHandler(msg, { tab: { id: 1 } }, (res) => {
        if (!settled) {
          settled = true;
          resolve(res);
        }
      });
      if (keepOpen !== true && !settled) {
        settled = true;
        resolve(undefined);
      }
    }),
    triggerDownload: (item) => new Promise((resolve) => {
      let suggested = null;
      let resolved = false;
      let asyncMode = false;
      const done = (mode) => {
        if (!resolved) {
          resolved = true;
          resolve({ asyncMode: mode, suggested });
        }
      };
      asyncMode = onDeterminingHandler(item, (payload) => {
        suggested = payload;
        queueMicrotask(() => done(asyncMode));
      });
      if (asyncMode !== true) {
        done(asyncMode);
      }
    })
  };
}

test("classProfileAutoExpandEnabled 旧既定値falseを1回だけONへ安全移行し、その後の手動OFFは上書きしない", async () => {
  const env = loadServiceWorkerEnv({
    initialLocal: {
      "unipa.settings": {
        modernUiEnabled: true,
        classProfileAutoExpandEnabled: false
      }
    }
  });

  const migrated = await env.ns.storage.getSettings();
  assert.equal(migrated.classProfileAutoExpandEnabled, true, "旧保存値の false が初回取得時に true へ移行されること");

  // ユーザーが意図的に再度 OFF へ変更した場合は二度と強制 ON に戻らないこと
  await env.ns.storage.setSettings({ classProfileAutoExpandEnabled: false });
  const afterManualOff = await env.ns.storage.getSettings();
  assert.equal(afterManualOff.classProfileAutoExpandEnabled, false, "手動でOFFにした設定は次回以降維持されること");
});

test("新規ユーザーの初回設定変更 (自動更新ON / 左パネル自動展開OFF) が直後の getSettings で巻き戻されない", async () => {
  const env = loadServiceWorkerEnv({ initialLocal: {} });
  const initial = await env.ns.storage.getSettings();
  assert.equal(initial.autoQuestionnaireRefreshMode, "off");
  assert.equal(initial.classProfileAutoExpandEnabled, true);

  await env.ns.storage.setSettings({
    autoQuestionnaireRefreshMode: "every-login",
    classProfileAutoExpandEnabled: false
  });
  const afterFirstSave = await env.ns.storage.getSettings();
  assert.equal(afterFirstSave.autoQuestionnaireRefreshMode, "every-login", "初回の自動更新ON設定が維持されること");
  assert.equal(afterFirstSave.classProfileAutoExpandEnabled, false, "初回の左パネル自動展開OFF設定が維持されること");
});

test("授業資料一括DLリネーム: 単一添付は資料名.拡張子、複数添付・拡張子不明は資料名フォルダに保存する", async () => {
  const env = loadServiceWorkerEnv();

  // 1. 単一添付 -> 「資料名.拡張子」（禁則文字 / や : も安全にサニタイズ）
  await env.sendMessage({
    type: "UNIPA_MATERIAL_DL_EXPECT",
    materialTitle: "第6回/課題:解説",
    courseName: "法学",
    totalFiles: 1
  });
  const singleRes = await env.triggerDownload({
    url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga023/Jga02302.xhtml",
    filename: "lecture_06_handout.pdf"
  });
  assert.equal(singleRes.suggested?.filename, "第6回_課題_解説.pdf");

  // 2. 複数添付 (totalFiles: 3) -> 「資料名/元ファイル名」フォルダにまとめる
  await env.sendMessage({
    type: "UNIPA_MATERIAL_DL_EXPECT",
    materialTitle: "初回授業資料",
    courseName: "法学",
    totalFiles: 3
  });
  const multiRes1 = await env.triggerDownload({
    url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga023/Jga02302.xhtml",
    filename: "法学（日本国憲法）授業概要.pdf"
  });
  const multiRes2 = await env.triggerDownload({
    url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga023/Jga02302.xhtml",
    filename: "参考文献リスト.pdf"
  });
  assert.equal(multiRes1.suggested?.filename, "初回授業資料/法学（日本国憲法）授業概要.pdf");
  assert.equal(multiRes2.suggested?.filename, "初回授業資料/参考文献リスト.pdf");

  // 3. 前資料の未完了残骸が残ったまま次資料へ移っても混入せず拡張子不明時はフォルダフォールバックすること
  await env.sendMessage({
    type: "UNIPA_MATERIAL_DL_EXPECT",
    materialTitle: "配布バイナリ",
    courseName: "法学",
    totalFiles: 1
  });
  const noExtRes = await env.triggerDownload({
    url: "https://ksmapy.kokugakuin.ac.jp/uprx/up/jg/jga023/Jga02302.xhtml",
    filename: "handout_no_ext"
  });
  assert.equal(noExtRes.suggested?.filename, "配布バイナリ/handout_no_ext");

  // 4. クリア後はリネーム介入せず、また UNIPA 以外のドメインは同期スルーする
  await env.sendMessage({ type: "UNIPA_MATERIAL_DL_CLEAR" });
  const nonUnipaRes = await env.triggerDownload({
    url: "https://example.com/other.pdf",
    filename: "other.pdf"
  });
  assert.equal(nonUnipaRes.asyncMode, false);
  assert.equal(nonUnipaRes.suggested, null);
});
