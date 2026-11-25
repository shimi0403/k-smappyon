// Cloudflare Workers リファレンス実装: BOOTH シリアルキー検証エンドポイント
// KV バインディング: LICENSES (key = "KSMP-XXXX-XXXX-XXXX", value = JSON)
// 環境変数 (Secret): ADMIN_TOKEN (管理者によるキー登録用)
//
// KV 値フォーマット例:
// { "plan": "Pro", "active": true, "maxInstances": 3, "instances": [], "expiresAt": "" }

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    };
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    const url = new URL(request.url);

    // 1. ユーザー拡張機能からのライセンス検証 (POST /verify)
    if (request.method === "POST" && url.pathname === "/verify") {
      const body = await request.json().catch(() => null);
      const key = String(body?.key || "").trim().toUpperCase();
      const instanceName = String(body?.instanceName || "chrome").slice(0, 64);
      if (!key || key.length < 12 || key.length > 64) {
        return json({ valid: false, message: "キーの形式が正しくありません。" }, 400, cors);
      }

      const raw = await env.LICENSES.get(key);
      if (!raw) {
        return json({ valid: false, message: "登録されていないライセンスキーです。" }, 404, cors);
      }

      const record = JSON.parse(raw);
      if (!record.active) {
        return json({ valid: false, message: "このライセンスキーは無効化されています。" }, 403, cors);
      }
      if (record.expiresAt && Date.now() > Date.parse(record.expiresAt)) {
        return json({ valid: false, message: "ライセンスの有効期限が切れています。" }, 403, cors);
      }

      const instances = Array.isArray(record.instances) ? record.instances : [];
      const maxInstances = Number(record.maxInstances || 3);
      let instanceId = instances.find((item) => item.name === instanceName)?.id || "";
      if (!instanceId) {
        if (instances.length >= maxInstances) {
          return json({ valid: false, message: `認証端末数の上限（${maxInstances}台）に達しています。` }, 403, cors);
        }
        instanceId = crypto.randomUUID();
        instances.push({ id: instanceId, name: instanceName, at: new Date().toISOString() });
        record.instances = instances;
        await env.LICENSES.put(key, JSON.stringify(record));
      }

      return json({
        valid: true,
        plan: record.plan || "Pro",
        instanceId,
        expiresAt: record.expiresAt || ""
      }, 200, cors);
    }

    // 2. 管理者用キー登録 (POST /admin/issue, Authorization: Bearer <ADMIN_TOKEN>)
    if (request.method === "POST" && url.pathname === "/admin/issue") {
      const auth = request.headers.get("Authorization") || "";
      if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) {
        return json({ ok: false, message: "Unauthorized" }, 401, cors);
      }
      const body = await request.json().catch(() => ({}));
      const key = String(body.key || generateSerialKey()).trim().toUpperCase();
      const record = {
        plan: String(body.plan || "Pro"),
        active: true,
        maxInstances: Number(body.maxInstances || 3),
        instances: [],
        expiresAt: String(body.expiresAt || ""),
        createdAt: new Date().toISOString()
      };
      await env.LICENSES.put(key, JSON.stringify(record));
      return json({ ok: true, key, record }, 200, cors);
    }

    return json({ ok: false, message: "Not Found" }, 404, cors);
  }
};

function generateSerialKey() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const seg = (start) => Array.from(bytes.slice(start, start + 4), (b) => chars[b % chars.length]).join("");
  return `KSMP-${seg(0)}-${seg(4)}-${seg(8)}`;
}

function json(payload, status, headers) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
  });
}
