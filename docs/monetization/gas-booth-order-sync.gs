/**
 * BOOTH 注文通知メール（Gmail）→ Cloudflare Workers 自動注文登録スクリプト (Google Apps Script)
 *
 * 事前設定（スクリプト プロパティ: プロジェクトの設定 > スクリプト プロパティ）:
 *   - WORKER_BASE_URL     : https://k-smappyon-license-worker.kaitokaitoshi.workers.dev
 *   - ADMIN_TOKEN         : Worker の ADMIN_TOKEN と同じシークレット値
 *   - TARGET_ITEM_KEYWORD : （必須）例: k-smappyon（件名/本文に含まれる注文のみ登録）
 *
 * 使い方:
 *   1. 上記プロパティを保存する。
 *   2. 初回のみ setupTrigger() を実行して Gmail 権限承認＆5分おきの自動実行を登録する。
 *   3. 単発テストや過去注文の手動登録には registerSingleOrder("12345678") を実行する。
 */

const SYNCED_LABEL_NAME = "ksmappyon-order-synced";
const GMAIL_QUERY = 'from:booth.pm ("注文" OR "購入") -label:' + SYNCED_LABEL_NAME + " newer_than:90d";

function syncBoothOrders() {
  const config = getConfig_();
  const threads = searchThreads_();
  if (!threads.length) return;

  const label = getOrCreateLabel_(SYNCED_LABEL_NAME);

  for (const thread of threads) {
    const messages = thread.getMessages();
    let allSucceeded = true;
    let foundOrderInThread = false;
    let sawTarget = false;

    for (const msg of messages) {
      const subject = msg.getSubject() || "";
      const body = msg.getPlainBody() || "";
      const haystack = subject + "\n" + body;

      if (!haystack.toLowerCase().includes(config.targetKeyword.toLowerCase())) {
        continue;
      }
      sawTarget = true;

      const orderIds = extractOrderIds_(haystack);
      if (!orderIds.length) continue;
      foundOrderInThread = true;

      const buyerEmail = extractBuyerEmail_(haystack);
      for (const orderId of orderIds) {
        const ok = postRegisterOrder_(config, orderId, subject, buyerEmail);
        if (!ok) {
          allSucceeded = false;
        }
      }
    }

    if (allSucceeded && foundOrderInThread) {
      thread.addLabel(label);
    } else if (allSucceeded && !sawTarget) {
      // 対象商品キーワードに一致しない別商品の通知は再走査しないよう同期済みラベルを付与
      thread.addLabel(label);
    } else {
      // 対象だが注文番号なし/登録失敗はラベルなしで次回再試行する
      console.warn("注文を登録できなかったスレッドを再試行対象として残します: " + thread.getFirstMessageSubject());
    }
  }
}

function searchThreads_() {
  const threads = [];
  const PAGE_SIZE = 30;
  const MAX_THREADS = 90;
  for (let start = 0; start < MAX_THREADS; start += PAGE_SIZE) {
    const page = GmailApp.search(GMAIL_QUERY, start, PAGE_SIZE);
    threads.push.apply(threads, page);
    if (page.length < PAGE_SIZE) break;
    if (start + PAGE_SIZE >= MAX_THREADS) {
      console.warn("BOOTH注文メールの未同期スレッドが上限 (" + MAX_THREADS + "件) に達しています。");
    }
  }
  return threads;
}

function extractBuyerEmail_(text) {
  const matches = String(text || "").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  for (const raw of matches) {
    const email = raw.toLowerCase();
    if (email.indexOf("booth") !== -1) continue;
    if (email.indexOf("noreply") !== -1 || email.indexOf("no-reply") !== -1) continue;
    return email;
  }
  return "";
}

function registerSingleOrder(orderId) {
  const config = getConfig_();
  const normalized = String(orderId || "").trim().replace(/^#+/, "");
  if (!normalized) {
    throw new Error("注文番号を指定してください。");
  }
  const ok = postRegisterOrder_(config, normalized, "manual-register", "");
  if (!ok) {
    throw new Error("注文登録に失敗しました: " + normalized);
  }
  console.log("注文を登録しました: " + normalized);
}

function setupTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  for (const trigger of triggers) {
    if (trigger.getHandlerFunction() === "syncBoothOrders") {
      ScriptApp.deleteTrigger(trigger);
    }
  }
  ScriptApp.newTrigger("syncBoothOrders")
    .timeBased()
    .everyMinutes(5)
    .create();
  console.log("syncBoothOrders の 5 分間隔トリガーを設定しました。");
}

function extractOrderIds_(text) {
  const found = new Set();
  const patterns = [
    /manage\.booth\.pm\/orders\/([0-9]{6,12})/gi,
    /注文番号[：:\s#]*([0-9]{6,12})/gi
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match[1]) found.add(match[1]);
    }
  }
  return Array.from(found);
}

function postRegisterOrder_(config, orderId, itemName, buyerEmail) {
  const endpoint = config.workerBaseUrl.replace(/\/+$/, "") + "/admin/register-order";
  let res;
  try {
    res = UrlFetchApp.fetch(endpoint, {
      method: "post",
      contentType: "application/json",
      headers: {
        Authorization: "Bearer " + config.adminToken
      },
      payload: JSON.stringify({
        orderId: orderId,
        plan: "Pro",
        maxInstances: 3,
        buyerEmail: String(buyerEmail || ""),
        itemName: String(itemName || "").slice(0, 120)
      }),
      muteHttpExceptions: true
    });
  } catch (e) {
    console.error("register-order 通信失敗 (" + orderId + "): " + e);
    return false;
  }
  const status = res.getResponseCode();
  const text = res.getContentText() || "";
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (_e) {}
  if (status !== 200 || !parsed || !parsed.ok) {
    console.error("register-order 失敗 (" + orderId + "): HTTP " + status + " " + text);
    return false;
  }
  console.log("register-order 成功 (" + orderId + "): status=" + parsed.status + ", already=" + Boolean(parsed.alreadyRegistered));
  return true;
}

function getConfig_() {
  const props = PropertiesService.getScriptProperties();
  const workerBaseUrl = String(props.getProperty("WORKER_BASE_URL") || "").trim();
  const adminToken = String(props.getProperty("ADMIN_TOKEN") || "").trim();
  const targetKeyword = String(props.getProperty("TARGET_ITEM_KEYWORD") || "").trim();
  if (!workerBaseUrl || !/^https:\/\/[^\s]+$/i.test(workerBaseUrl)) {
    throw new Error("スクリプト プロパティ WORKER_BASE_URL が未設定または不正です。");
  }
  if (!adminToken) {
    throw new Error("スクリプト プロパティ ADMIN_TOKEN が未設定です。");
  }
  if (!targetKeyword) {
    throw new Error("スクリプト プロパティ TARGET_ITEM_KEYWORD が未設定です。");
  }
  return { workerBaseUrl, adminToken, targetKeyword };
}

function getOrCreateLabel_(name) {
  let label = GmailApp.getUserLabelByName(name);
  if (!label) {
    label = GmailApp.createLabel(name);
  }
  return label;
}
