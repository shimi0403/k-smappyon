import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

const attributes = new Map();
const dispatched = [];
const fakeDocument = {
  documentElement: {
    setAttribute: (name, value) => attributes.set(name, value),
    getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null)
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: (event) => dispatched.push(event.type),
  querySelector: () => null,
  querySelectorAll: () => []
};

globalThis.document = fakeDocument;
globalThis.location = { hostname: "ksmapy.kokugakuin.ac.jp" };
globalThis.UnipaExt = {
  utils: {
    normalizeText: (value) => String(value || "").replace(/\s+/g, " ").trim(),
    debugLog: () => {}
  },
  constants: { storageKeys: { menuMap: "unipa.menu.map" } },
  storage: {
    read: async () => ({}),
    write: async () => {}
  }
};

const code = fs.readFileSync(path.join(root, "..", "src", "content", "page_context.js"), "utf8");
new Function(code)();

test("bridge送信後は500msで孤立クリックせず、応答待ちのtimeoutを返す", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 10, 15, 0, 0, 0) });
  let settled = false;
  const pending = globalThis.UnipaExt.pageContext.activateRoute("questionnaires").then((result) => {
    settled = true;
    return result;
  });

  // resolveMenuid の microtask と REQUEST_EVENT 送信を進める
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(attributes.get("data-unipa-navigation-request"), "bridge へ遷移要求が送られていない");
  assert.ok(dispatched.includes("unipa-ui-helper:navigate-request"), "遷移要求イベントが発火していない");

  t.mock.timers.tick(500);
  await Promise.resolve();
  assert.equal(settled, false, "bridge 送信後に 500ms で孤立クリックしてしまった");

  t.mock.timers.tick(2000);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.reason, "bridge-timeout", "bridge 無応答時に二重POSTを避ける timeout になっていない");
});
