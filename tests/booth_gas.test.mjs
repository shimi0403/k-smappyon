import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gasCode = fs.readFileSync(path.join(root, "docs/monetization/gas-booth-order-sync.gs"), "utf8");

function makeHarness({ threads = [], props = {}, fetchImpl } = {}) {
  const captured = [];
  const sandbox = {
    console,
    Set,
    JSON,
    String,
    Array,
    Object,
    RegExp,
    Error,
    Math,
    GmailApp: {
      search: (_query, start = 0, max = 30) => threads.slice(start, start + max),
      getUserLabelByName: () => null,
      createLabel: (name) => ({ name })
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        captured.push({ url, opts });
        if (fetchImpl) return fetchImpl(url, opts);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, status: "pending", alreadyRegistered: false })
        };
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (key in props ? props[key] : null)
      })
    },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: () => {}, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => {} }) }) }) }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(gasCode, sandbox, { filename: "gas-booth-order-sync.gs" });
  return { sandbox, captured };
}

function makeThread(subject, body) {
  const thread = {
    labeled: false,
    getMessages: () => [{ getSubject: () => subject, getPlainBody: () => body }],
    addLabel: () => { thread.labeled = true; },
    getFirstMessageSubject: () => subject
  };
  return thread;
}

const BASE_PROPS = {
  WORKER_BASE_URL: "https://example.workers.dev",
  ADMIN_TOKEN: "test-admin",
  TARGET_ITEM_KEYWORD: "k-smappyon"
};

test("GAS: TARGET_ITEM_KEYWORD 未設定では設定エラーにする", () => {
  const { sandbox } = makeHarness({ props: { WORKER_BASE_URL: "https://example.workers.dev", ADMIN_TOKEN: "test-admin" } });
  assert.throws(() => sandbox.getConfig_(), /TARGET_ITEM_KEYWORD/);
});

test("GAS: 対象スレッドの注文のみ登録し、購入者メールを転送し、ラベルは成功時のみ付く", () => {
  const nonTarget = makeThread("BOOTH notification", "注文番号： 99998888");
  const targetNoOrder = makeThread("k-smappyon order", "thank you for your purchase");
  const targetOk = makeThread("k-smappyon order", "注文番号： 12345678\n購入者: buyer@example.com");
  const { sandbox, captured } = makeHarness({ threads: [nonTarget, targetNoOrder, targetOk], props: BASE_PROPS });

  sandbox.syncBoothOrders();

  assert.equal(nonTarget.labeled, true, "対象外スレッドは再走査しないようラベルが付くこと");
  assert.equal(targetNoOrder.labeled, false, "注文番号なしの対象スレッドはラベルが付かず再試行されること");
  assert.equal(targetOk.labeled, true);
  assert.equal(captured.length, 1, "登録は対象注文の1件だけであること");
  const payload = JSON.parse(captured[0].opts.payload);
  assert.equal(payload.orderId, "12345678");
  assert.equal(payload.buyerEmail, "buyer@example.com");
});

test("GAS: fetch 例外でも同期全体を止めず次スレッドを処理する", () => {
  const failing = makeThread("k-smappyon order", "注文番号： 11111111");
  const succeeding = makeThread("k-smappyon order", "注文番号： 22222222");
  const { sandbox } = makeHarness({
    threads: [failing, succeeding],
    props: BASE_PROPS,
    fetchImpl: (_url, opts) => {
      const payload = JSON.parse(opts.payload);
      if (payload.orderId === "11111111") throw new Error("network down");
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, status: "pending" }) };
    }
  });

  sandbox.syncBoothOrders();

  assert.equal(failing.labeled, false);
  assert.equal(succeeding.labeled, true);
});
