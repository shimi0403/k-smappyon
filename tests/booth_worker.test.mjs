import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workerPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../docs/monetization/cloudflare-worker-booth.js"
);
const workerCode = fs.readFileSync(workerPath, "utf8");
const { default: worker } = await import(
  `data:text/javascript;base64,${Buffer.from(workerCode, "utf8").toString("base64")}`
);

function createMockKv() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function makeEnv(kv, extra = {}) {
  return {
    LICENSES: kv,
    ADMIN_TOKEN: "test-admin-secret",
    CLAIM_PASSCODE: "KSMP-TEST-PASS",
    ...extra
  };
}

function jsonReq(path, body, headers = {}) {
  return new Request(`https://example.workers.dev${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
}

test("Cloudflare Worker: 既存の issue / verify / 上限 / deactivate が互換動作する", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);

  const issueRes = await worker.fetch(
    jsonReq("/admin/issue", { count: 1, maxInstances: 2 }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  assert.equal(issueRes.status, 200);
  const issueJson = await issueRes.json();
  assert.equal(issueJson.ok, true);
  assert.match(issueJson.key, /^KSMP-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const v1 = await worker.fetch(jsonReq("/verify", { key: issueJson.key, instanceName: "pc-1" }), env);
  assert.equal(v1.status, 200);
  const v1Json = await v1.json();
  assert.equal(v1Json.valid, true);
  assert.ok(v1Json.instanceId);

  const v2 = await worker.fetch(jsonReq("/verify", { key: issueJson.key, instanceName: "pc-2" }), env);
  assert.equal(v2.status, 200);

  const v3 = await worker.fetch(jsonReq("/verify", { key: issueJson.key, instanceName: "pc-3" }), env);
  assert.equal(v3.status, 403);

  const deact = await worker.fetch(jsonReq("/deactivate", { key: issueJson.key, instanceId: v1Json.instanceId }), env);
  assert.equal(deact.status, 200);
  const deactJson = await deact.json();
  assert.equal(deactJson.removed, true);
  assert.equal(deactJson.remainingSlots, 1);

  const v3Retry = await worker.fetch(jsonReq("/verify", { key: issueJson.key, instanceName: "pc-3" }), env);
  assert.equal(v3Retry.status, 200);
});

test("Cloudflare Worker: /admin/register-order の認証・バリデーション・べき等性", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);

  const unauth = await worker.fetch(jsonReq("/admin/register-order", { orderId: "12345678" }), env);
  assert.equal(unauth.status, 401);

  const badId = await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "ab" }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  assert.equal(badId.status, 400);

  const first = await worker.fetch(
    jsonReq("/admin/register-order", { orderId: " #１２３４５６７８ ", itemName: "k-smappyon Pro" }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  assert.equal(first.status, 200);
  const firstJson = await first.json();
  assert.equal(firstJson.ok, true);
  assert.equal(firstJson.alreadyRegistered, false);
  assert.equal(firstJson.orderId, "12345678");
  assert.equal(firstJson.status, "pending");

  const second = await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "12345678" }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  assert.equal(second.status, 200);
  const secondJson = await second.json();
  assert.equal(secondJson.alreadyRegistered, true);
  assert.equal(secondJson.status, "pending");
});

test("Cloudflare Worker: GET /claim の HTML とセキュリティヘッダ・確認コード有無", async () => {
  const kv = createMockKv();

  const withPass = await worker.fetch(new Request("https://example.workers.dev/claim"), makeEnv(kv));
  assert.equal(withPass.status, 200);
  assert.equal(withPass.headers.get("Cache-Control"), "no-store");
  assert.equal(withPass.headers.get("X-Frame-Options"), "DENY");
  assert.equal(withPass.headers.get("Referrer-Policy"), "no-referrer");
  const htmlWith = await withPass.text();
  assert.match(htmlWith, /id="orderId"/);
  assert.match(htmlWith, /id="passcode"/);
  assert.match(htmlWith, /id="buyerEmail"/);
  assert.match(htmlWith, /location\.hash/, "確認コードはURLフラグメントから読むこと");
  assert.doesNotMatch(htmlWith, /placeholder="KSMP-XXXX-XXXX"/, "任意形式の確認コードに固定形式のplaceholderを出さないこと");

  const withoutPass = await worker.fetch(
    new Request("https://example.workers.dev/claim"),
    makeEnv(kv, { CLAIM_PASSCODE: "" })
  );
  assert.equal(withoutPass.status, 200);
  const htmlWithout = await withoutPass.text();
  assert.match(htmlWithout, /id="orderId"/);
  assert.doesNotMatch(htmlWithout, /id="passcode"/);
});

test("Cloudflare Worker: POST /claim の検証・1回限りランダム発行・verify連携", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);

  await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "87654321", maxInstances: 3 }, { Authorization: "Bearer test-admin-secret" }),
    env
  );

  // 誤確認コード → 403
  const wrongPass = await worker.fetch(jsonReq("/claim", { orderId: "87654321", passcode: "WRONG" }), env);
  assert.equal(wrongPass.status, 403);

  // 未登録注文 → 404
  const missingOrder = await worker.fetch(jsonReq("/claim", { orderId: "99999999", passcode: "ksmp-test-pass" }), env);
  assert.equal(missingOrder.status, 404);

  // 正常発行 → 200（全角英字・全角空白混じりの確認コードも許容）
  const claimedOk = await worker.fetch(
    jsonReq("/claim", { orderId: "87654321", passcode: "　ｋｓｍｐ-ｔｅｓｔ-ｐａｓｓ　" }),
    env
  );
  assert.equal(claimedOk.status, 200);
  assert.equal(claimedOk.headers.get("Cache-Control"), "no-store");
  const claimedJson = await claimedOk.json();
  assert.equal(claimedJson.ok, true);
  assert.match(claimedJson.key, /^KSMP-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // 発行されたキーで /verify が通る
  const verifyRes = await worker.fetch(jsonReq("/verify", { key: claimedJson.key, instanceName: "buyer-pc" }), env);
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.valid, true);
  assert.equal(verifyJson.plan, "Pro");

  // 2回目要求 → 409 で生キーを含まずマスクのみ返す
  const secondClaim = await worker.fetch(
    jsonReq("/claim", { orderId: "87654321", passcode: "KSMP-TEST-PASS" }),
    env
  );
  assert.equal(secondClaim.status, 409);
  const secondJson = await secondClaim.json();
  assert.equal(secondJson.ok, false);
  assert.equal(secondJson.alreadyClaimed, true);
  assert.equal(secondJson.key, undefined);
  assert.equal(secondJson.keyMasked.endsWith(claimedJson.key.slice(-4)), true);
  assert.doesNotMatch(JSON.stringify(secondJson), new RegExp(claimedJson.key));
});

test("Cloudflare Worker: CLAIM_PASSCODE 未設定時は /claim をフェイルクローズする", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv, { CLAIM_PASSCODE: "" });
  await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "33445566" }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  const res = await worker.fetch(jsonReq("/claim", { orderId: "33445566" }), env);
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.key, undefined);
  assert.equal(kv.store.get("ORDER:33445566")?.includes('"status":"pending"'), true, "未設定時は注文を消費しないこと");
});

test("Cloudflare Worker: 購入者メール一致と maxInstances クランプ", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);
  const ip = { "CF-Connecting-IP": "203.0.113.31" };
  await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "11223344", buyerEmail: " Buyer@Example.com ", maxInstances: 999 }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  const wrongEmail = await worker.fetch(
    jsonReq("/claim", { orderId: "11223344", passcode: "KSMP-TEST-PASS", buyerEmail: "other@example.com" }, ip),
    env
  );
  assert.equal(wrongEmail.status, 403);

  const ok = await worker.fetch(
    jsonReq("/claim", { orderId: "11223344", passcode: "KSMP-TEST-PASS", buyerEmail: "buyer@example.com" }, ip),
    env
  );
  assert.equal(ok.status, 200);
  const okJson = await ok.json();
  assert.equal(okJson.maxInstances, 10, "maxInstances は 10 にクランプされること");
});

test("Cloudflare Worker: 同一注文への同時 /claim でもキーは1種類に収束する", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);
  const ip = { "CF-Connecting-IP": "203.0.113.32" };
  await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "55556666" }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  const payload = { orderId: "55556666", passcode: "KSMP-TEST-PASS" };
  const [r1, r2] = await Promise.all([
    worker.fetch(jsonReq("/claim", payload, ip), env),
    worker.fetch(jsonReq("/claim", payload, ip), env)
  ]);
  const keys = new Set();
  for (const res of [r1, r2]) {
    const body = await res.json();
    if (body.ok) keys.add(body.key);
  }
  assert.equal(keys.size, 1, "同時請求でも発行キーは1種類だけであること");
  const [onlyKey] = [...keys];
  const order = JSON.parse(kv.store.get("ORDER:55556666"));
  assert.equal(order.status, "claimed");
  assert.equal(order.key, onlyKey);
  assert.equal(Boolean(kv.store.get(onlyKey)), true, "発行キーに対応するライセンスレコードがあること");
});

test("Cloudflare Worker: 破損した KV レコードで例外500ではなくJSONを返す", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);
  kv.store.set("ORDER:77778888", "{broken-json");
  const claimRes = await worker.fetch(
    jsonReq("/claim", { orderId: "77778888", passcode: "KSMP-TEST-PASS" }, { "CF-Connecting-IP": "203.0.113.33" }),
    env
  );
  assert.equal(claimRes.status, 500);
  assert.equal((await claimRes.json()).ok, false);

  const regRes = await worker.fetch(
    jsonReq("/admin/register-order", { orderId: "77778888" }, { Authorization: "Bearer test-admin-secret" }),
    env
  );
  assert.equal(regRes.status, 500);
  assert.equal((await regRes.json()).ok, false);
});

test("Cloudflare Worker: /claim の連続試行はレート制限で429になる", async () => {
  const kv = createMockKv();
  const env = makeEnv(kv);
  const ip = { "CF-Connecting-IP": "198.51.100.20" };
  const statuses = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await worker.fetch(jsonReq("/claim", { orderId: "99999999", passcode: "WRONG" }, ip), env);
    statuses.push(res.status);
    await res.json().catch(() => null);
  }
  assert.equal(statuses[statuses.length - 1], 429);
  assert.equal(statuses.slice(0, 10).every((s) => s === 403), true);
});
