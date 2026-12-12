// Cloudflare Workers リファレンス実装: BOOTH シリアルキー検証・自動発行エンドポイント
// KV バインディング: LICENSES
//   - キー "KSMP-XXXX-XXXX-XXXX": { "plan": "Pro", "active": true, "maxInstances": 3, "instances": [], "expiresAt": "" }
//   - 注文 "ORDER:<注文番号>":     { "orderId": "...", "status": "pending"|"claimed", "plan": "Pro", "maxInstances": 3, "key": "", ... }
// 環境変数 (Secret):
//   - ADMIN_TOKEN: 管理者用エンドポイント (/admin/issue, /admin/register-order) の Bearer トークン
//   - CLAIM_PASSCODE: 購入者向け受け取りページ (/claim) 用の確認コード（必須。未設定時はフェイルクローズで発行不可）
//   - CLAIM_SECRET: 注文ごとの決定論的キー導出用シークレット（任意。未設定時は ADMIN_TOKEN → CLAIM_PASSCODE の順で代替）

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

      const record = parseRecord(raw);
      if (!record) {
        return json({ valid: false, message: "ライセンス情報が破損しています。" }, 500, cors);
      }
      if (!record.active) {
        return json({ valid: false, message: "このライセンスキーは無効化されています。" }, 403, cors);
      }
      if (record.expiresAt && Date.now() > Date.parse(record.expiresAt)) {
        return json({ valid: false, message: "ライセンスの有効期限が切れています。" }, 403, cors);
      }

      const instances = Array.isArray(record.instances) ? record.instances : [];
      const maxInstances = clampMaxInstances(record.maxInstances);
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

    // 2. 端末側の認証解除（POST /deactivate — 機種変更時の枠返却）
    if (request.method === "POST" && url.pathname === "/deactivate") {
      const body = await request.json().catch(() => null);
      const key = String(body?.key || "").trim().toUpperCase();
      const instanceId = String(body?.instanceId || "").trim();
      if (!key || !instanceId) {
        return json({ ok: false, message: "キーまたは端末識別子が不足しています。" }, 400, cors);
      }
      const raw = await env.LICENSES.get(key);
      if (!raw) {
        return json({ ok: true, removed: false }, 200, cors);
      }
      const record = parseRecord(raw);
      if (!record) {
        return json({ ok: false, message: "ライセンス情報が破損しています。" }, 500, cors);
      }
      const prev = Array.isArray(record.instances) ? record.instances : [];
      const next = prev.filter((item) => item?.id !== instanceId);
      if (next.length !== prev.length) {
        record.instances = next;
        await env.LICENSES.put(key, JSON.stringify(record));
      }
      return json({ ok: true, removed: next.length !== prev.length, remainingSlots: Math.max(0, clampMaxInstances(record.maxInstances) - next.length) }, 200, cors);
    }

    // 3. 管理者用キー直接発行（POST /admin/issue, count で一括生成対応）
    if (request.method === "POST" && url.pathname === "/admin/issue") {
      if (!isAdminAuthorized(request, env)) {
        return json({ ok: false, message: "Unauthorized" }, 401, cors);
      }
      const body = await request.json().catch(() => ({}));
      const count = body.key ? 1 : Math.min(50, Math.max(1, Number(body.count || 1)));
      const issued = [];
      let lastRecord = null;
      for (let i = 0; i < count; i += 1) {
        const key = String(count === 1 && body.key ? body.key : generateSerialKey()).trim().toUpperCase();
        const record = {
          plan: String(body.plan || "Pro"),
          active: true,
          maxInstances: clampMaxInstances(body.maxInstances),
          instances: [],
          expiresAt: String(body.expiresAt || ""),
          createdAt: new Date().toISOString()
        };
        await env.LICENSES.put(key, JSON.stringify(record));
        issued.push(key);
        lastRecord = record;
      }
      return json({ ok: true, count: issued.length, keys: issued, key: issued[0], record: lastRecord }, 200, cors);
    }

    // 4. 管理者用 BOOTH 注文登録（POST /admin/register-order — GAS 連携から呼ばれるべき等 API）
    if (request.method === "POST" && url.pathname === "/admin/register-order") {
      if (!isAdminAuthorized(request, env)) {
        return json({ ok: false, message: "Unauthorized" }, 401, cors);
      }
      const body = await request.json().catch(() => ({}));
      const orderId = normalizeOrderId(body?.orderId);
      if (!isValidOrderId(orderId)) {
        return json({ ok: false, message: "注文番号の形式が正しくありません。" }, 400, cors);
      }
      const kvKey = `ORDER:${orderId}`;
      const existingRaw = await env.LICENSES.get(kvKey);
      if (existingRaw) {
        const existing = parseRecord(existingRaw);
        if (!existing) {
          return json({ ok: false, message: "登録情報が破損しています。" }, 500, cors);
        }
        return json({
          ok: true,
          alreadyRegistered: true,
          orderId,
          status: String(existing.status || "pending")
        }, 200, cors);
      }
      const orderRecord = {
        orderId,
        status: "pending",
        plan: String(body?.plan || "Pro"),
        maxInstances: clampMaxInstances(body?.maxInstances),
        buyerEmail: normalizeEmail(body?.buyerEmail),
        expiresAt: String(body?.expiresAt || ""),
        itemName: String(body?.itemName || "").slice(0, 120),
        key: "",
        registeredAt: new Date().toISOString(),
        claimedAt: ""
      };
      await env.LICENSES.put(kvKey, JSON.stringify(orderRecord));
      return json({
        ok: true,
        alreadyRegistered: false,
        orderId,
        status: "pending"
      }, 200, cors);
    }

    // 5. 購入者向けシリアルキー受け取りページ（GET /claim）
    if (request.method === "GET" && url.pathname === "/claim") {
      const requirePasscode = Boolean(normalizePasscode(env.CLAIM_PASSCODE));
      return new Response(renderClaimHtml(requirePasscode), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "no-referrer"
        }
      });
    }

    // 6. 購入者向けシリアルキー自動発行 API（POST /claim）
    if (request.method === "POST" && url.pathname === "/claim") {
      const noStoreCors = { ...cors, "Cache-Control": "no-store" };
      if (isClaimRateLimited(request)) {
        return json({
          ok: false,
          message: "試行回数が多すぎます。しばらく待ってから再度お試しください。"
        }, 429, noStoreCors);
      }
      const body = await request.json().catch(() => null);
      const expectedPasscode = normalizePasscode(env.CLAIM_PASSCODE);
      if (!expectedPasscode) {
        return json({
          ok: false,
          message: "受け取り機能が設定されていません。BOOTH取引メッセージへご連絡ください。"
        }, 500, noStoreCors);
      }
      const givenPasscode = normalizePasscode(body?.passcode);
      if (!safeEqual(givenPasscode, expectedPasscode)) {
        return json({
          ok: false,
          message: "確認コードが違います。案内ファイルをご確認ください。"
        }, 403, noStoreCors);
      }

      const orderId = normalizeOrderId(body?.orderId);
      if (!isValidOrderId(orderId)) {
        return json({
          ok: false,
          message: "注文番号（半角数字）を正しく入力してください。"
        }, 400, noStoreCors);
      }

      const kvKey = `ORDER:${orderId}`;
      const rawOrder = await env.LICENSES.get(kvKey);
      if (!rawOrder) {
        return json({
          ok: false,
          message: "注文がまだ反映されていません。購入直後は 1〜5 分待ってから再度お試しください。"
        }, 404, noStoreCors);
      }

      const order = parseRecord(rawOrder);
      if (!order) {
        return json({
          ok: false,
          message: "注文情報が破損しています。BOOTH取引メッセージへご連絡ください。"
        }, 500, noStoreCors);
      }
      if (order.status === "claimed") {
        return json({
          ok: false,
          alreadyClaimed: true,
          keyMasked: maskKey(order.key),
          message: "この注文番号は受取済みです。再発行が必要な場合は BOOTH 取引メッセージへご連絡ください。"
        }, 409, noStoreCors);
      }

      const orderEmail = normalizeEmail(order.buyerEmail);
      if (orderEmail && !safeEqual(normalizeEmail(body?.buyerEmail), orderEmail)) {
        return json({
          ok: false,
          message: "購入者メールアドレスが一致しません。"
        }, 403, noStoreCors);
      }

      // 注文番号から決定論的に導出する。同時請求・失敗後の再試行でも同じキーに収束する。
      const key = await deriveOrderSerialKey(orderId, env);
      if (!key) {
        return json({
          ok: false,
          message: "シリアルキーの生成に失敗しました。時間をおいて再度お試しください。"
        }, 500, noStoreCors);
      }

      const nowIso = new Date().toISOString();
      const plan = String(order.plan || "Pro");
      const maxInstances = clampMaxInstances(order.maxInstances);
      const licenseRecord = {
        plan,
        active: true,
        maxInstances,
        instances: [],
        expiresAt: String(order.expiresAt || ""),
        orderId,
        createdAt: nowIso
      };
      await env.LICENSES.put(key, JSON.stringify(licenseRecord));

      const updatedOrder = {
        ...order,
        status: "claimed",
        key,
        claimedAt: nowIso
      };
      await env.LICENSES.put(kvKey, JSON.stringify(updatedOrder));

      return json({
        ok: true,
        key,
        plan,
        maxInstances
      }, 200, noStoreCors);
    }

    return json({ ok: false, message: "Not Found" }, 404, cors);
  }
};

function isAdminAuthorized(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const expected = env.ADMIN_TOKEN ? `Bearer ${env.ADMIN_TOKEN}` : "";
  return Boolean(expected) && safeEqual(auth, expected);
}

function normalizeOrderId(raw) {
  return String(raw || "")
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, "")
    .replace(/^#+/, "")
    .toUpperCase();
}

function isValidOrderId(orderId) {
  return /^[A-Z0-9][A-Z0-9-]{3,31}$/.test(orderId);
}

function normalizePasscode(raw) {
  return String(raw || "")
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, "")
    .toUpperCase();
}

function maskKey(raw) {
  const key = String(raw || "").trim().toUpperCase();
  if (!key) return "";
  if (key.length <= 4) return "****";
  return `${"*".repeat(Math.min(12, key.length - 4))}-${key.slice(-4)}`;
}

// 注文ごとに決定論的なキーを導出する。KV には CAS が無いため、同時請求でも
// 同じキーが返る設計にして競合を無害化する (再試行でも同じキーに収束する)。
async function deriveOrderSerialKey(orderId, env) {
  const secret = String(env.CLAIM_SECRET || env.ADMIN_TOKEN || env.CLAIM_PASSCODE || "");
  if (!secret) return "";
  try {
    const enc = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(`ORDER:${orderId}`)));
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const seg = (start) => Array.from(sig.slice(start, start + 4), (b) => chars[b % chars.length]).join("");
    return `KSMP-${seg(0)}-${seg(4)}-${seg(8)}`;
  } catch (_e) {
    return "";
  }
}

function parseRecord(raw) {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch (_e) {
    return null;
  }
}

function clampMaxInstances(raw) {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n)) return 3;
  return Math.min(10, Math.max(1, n));
}

function normalizeEmail(raw) {
  return String(raw || "").trim().toLowerCase().slice(0, 254);
}

// isolate 内の簡易レート制限 (厳密な上限は Cloudflare 側 WAF ルールと併用する)
const CLAIM_MAX_ATTEMPTS_PER_MINUTE = 10;
const claimAttemptCounts = new Map();

function isClaimRateLimited(request) {
  const ip = String(request.headers.get("CF-Connecting-IP") || "unknown");
  const windowIndex = Math.floor(Date.now() / 60000);
  if (claimAttemptCounts.size > 1000) {
    for (const key of claimAttemptCounts.keys()) {
      if (!key.endsWith(`|${windowIndex}`)) claimAttemptCounts.delete(key);
    }
  }
  const key = `${ip}|${windowIndex}`;
  const next = (claimAttemptCounts.get(key) || 0) + 1;
  claimAttemptCounts.set(key, next);
  return next > CLAIM_MAX_ATTEMPTS_PER_MINUTE;
}

function safeEqual(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i += 1) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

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

function renderClaimHtml(requirePasscode) {
  const passcodeFieldHtml = requirePasscode
    ? `<div class="field">
        <label for="passcode">確認コード（案内ファイル記載）</label>
        <input id="passcode" name="passcode" type="text" autocomplete="off" spellcheck="false" placeholder="確認コードを入力" required>
      </div>`
    : `<div class="warn"><strong>受け取り機能が設定されていません。</strong>BOOTH取引メッセージへご連絡ください。</div>`;

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>k-smappyon Pro シリアルキー受け取り</title>
  <style>
    :root { color-scheme: light dark; --bg: #f4f6f4; --card: #ffffff; --text: #1c261d; --muted: #5a685c; --accent: #2f6f4e; --accent-hover: #25593e; --border: #d5ded6; --warn-bg: #fff8e6; --warn-border: #e6c677; --warn-text: #6b4e00; --err-bg: #fdecec; --err-text: #9b1c1c; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #121714; --card: #1b221e; --text: #ebf0ec; --muted: #9eb0a2; --accent: #4aa374; --accent-hover: #3b8a60; --border: #2f3b33; --warn-bg: #2b2412; --warn-border: #6f5820; --warn-text: #f5d88c; --err-bg: #32181a; --err-text: #f8b4b4; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; display: grid; place-items: center; padding: 20px; line-height: 1.6; }
    .card { width: 100%; max-width: 520px; background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 26px 24px; box-shadow: 0 8px 28px rgba(0, 0, 0, .08); }
    h1 { margin: 0 0 8px; font-size: 1.25rem; }
    .lead { margin: 0 0 18px; color: var(--muted); font-size: .92rem; }
    .field { margin-bottom: 14px; }
    label { display: block; font-weight: 600; font-size: .9rem; margin-bottom: 6px; }
    input { width: 100%; padding: 11px 12px; border: 1px solid var(--border); border-radius: 8px; font-size: 1rem; background: transparent; color: var(--text); }
    input:focus { outline: 2px solid var(--accent); border-color: var(--accent); }
    button { width: 100%; padding: 12px 16px; border: 0; border-radius: 8px; font-size: 1rem; font-weight: 600; background: var(--accent); color: #fff; cursor: pointer; }
    button:hover { background: var(--accent-hover); }
    button:disabled { opacity: .6; cursor: wait; }
    .note { margin-top: 12px; font-size: .84rem; color: var(--muted); }
    .alert { margin-top: 16px; padding: 12px 14px; border-radius: 8px; font-size: .9rem; display: none; }
    .alert.is-error { display: block; background: var(--err-bg); color: var(--err-text); }
    .result { margin-top: 18px; padding: 16px; border: 1px solid var(--accent); border-radius: 10px; display: none; }
    .result.is-visible { display: block; }
    .key-box { display: flex; gap: 8px; align-items: center; margin: 10px 0; }
    .key-code { flex: 1; padding: 12px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 1.15rem; font-weight: 700; letter-spacing: .04em; text-align: center; word-break: break-all; }
    .copy-btn { width: auto; padding: 11px 14px; white-space: nowrap; font-size: .9rem; }
    .warn { margin-top: 10px; padding: 10px 12px; border-radius: 8px; background: var(--warn-bg); border: 1px solid var(--warn-border); color: var(--warn-text); font-size: .86rem; }
    ol.steps { margin: 12px 0 0; padding-left: 20px; font-size: .88rem; color: var(--muted); }
    footer { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--border); font-size: .78rem; color: var(--muted); }
  </style>
</head>
<body>
  <main class="card">
    <h1>k-smappyon Pro シリアルキー受け取り</h1>
    <p class="lead">BOOTH の注文番号を入力すると、シリアルキーを発行します。</p>
    <form id="claimForm">
      <div class="field">
        <label for="orderId">BOOTH 注文番号（半角数字）</label>
        <input id="orderId" name="orderId" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="例: 12345678" required>
      </div>
      ${passcodeFieldHtml}
      <div class="field">
        <label for="buyerEmail">購入者メールアドレス</label>
        <input id="buyerEmail" name="buyerEmail" type="email" autocomplete="email" spellcheck="false" placeholder="購入時のメールアドレス">
      </div>
      <button id="submitBtn" type="submit">シリアルキーを受け取る</button>
    </form>
    <p class="note">※ 購入直後は反映まで 1〜5 分ほどかかります。登録された注文のみ購入者メールアドレスの確認が必要です。</p>
    <div id="errorBox" class="alert" role="alert"></div>
    <section id="resultBox" class="result" aria-live="polite">
      <strong>シリアルキーを発行しました</strong>
      <div class="key-box">
        <code id="issuedKey" class="key-code"></code>
        <button id="copyBtn" class="copy-btn" type="button">コピー</button>
      </div>
      <div class="warn"><strong>1回限り表示</strong>です。閉じる前に必ず控えてください。</div>
      <ol class="steps">
        <li>Chrome で k-smappyon の設定画面を開きます。</li>
        <li>上部の「Pro 認証」欄へキーを入力し、「認証」を押します。</li>
        <li>1 つのキーで最大 3 台まで認証できます。</li>
      </ol>
    </section>
    <footer>本ツールは國學院大學および K-SMAPYⅡ の公式・公認拡張機能ではありません。</footer>
  </main>
  <script>
    (function () {
      var passcodeInput = document.getElementById("passcode");
      var buyerEmailInput = document.getElementById("buyerEmail");
      try {
        // #code= フラグメントから読む (クエリはサーバーログ・履歴に残るため使わない)
        var params = new URLSearchParams((location.hash || "").replace(/^#/, ""));
        var code = params.get("code");
        if (code) {
          if (passcodeInput) passcodeInput.value = code.trim();
          history.replaceState(null, "", location.pathname + location.search);
        }
      } catch (_e) {}

      var form = document.getElementById("claimForm");
      var orderInput = document.getElementById("orderId");
      var submitBtn = document.getElementById("submitBtn");
      var errorBox = document.getElementById("errorBox");
      var resultBox = document.getElementById("resultBox");
      var issuedKeyEl = document.getElementById("issuedKey");
      var copyBtn = document.getElementById("copyBtn");

      form.addEventListener("submit", async function (e) {
        e.preventDefault();
        errorBox.className = "alert";
        errorBox.textContent = "";
        submitBtn.disabled = true;
        try {
          var payload = { orderId: orderInput.value };
          if (passcodeInput) payload.passcode = passcodeInput.value;
          if (buyerEmailInput && buyerEmailInput.value) payload.buyerEmail = buyerEmailInput.value;
          var res = await fetch("/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(payload)
          });
          var data = await res.json().catch(function () { return null; });
          if (!res.ok || !data || !data.ok) {
            var msg = (data && data.message) || "発行できませんでした。時間をおいて再度お試しください。";
            if (data && data.keyMasked) msg += "（発行済みキー末尾: " + data.keyMasked + "）";
            errorBox.textContent = msg;
            errorBox.className = "alert is-error";
            return;
          }
          issuedKeyEl.textContent = data.key;
          resultBox.className = "result is-visible";
          form.hidden = true;
        } catch (_err) {
          errorBox.textContent = "通信エラーが発生しました。通信環境をご確認ください。";
          errorBox.className = "alert is-error";
        } finally {
          submitBtn.disabled = false;
        }
      });

      copyBtn.addEventListener("click", async function () {
        var key = issuedKeyEl.textContent || "";
        if (!key) return;
        try {
          await navigator.clipboard.writeText(key);
          copyBtn.textContent = "コピー済み";
        } catch (_err) {
          var range = document.createRange();
          range.selectNodeContents(issuedKeyEl);
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          copyBtn.textContent = "選択しました";
        }
      });
    })();
  </script>
</body>
</html>`;
}
