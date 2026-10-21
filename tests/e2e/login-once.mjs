// 初回ログイン用: Brave Origin を headed で起動し、K-SMAPY へ手動ログインしてもらう。
// 入力したセッションは .pw-profile/ に残り、以降の e2e テストはログイン済み状態で実行される。
// 使い方: npm run e2e:login
import readline from "node:readline/promises";
import { launchBrowser, PROFILE_DIR, SITE_URL } from "./browser.mjs";

const context = await launchBrowser();
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(SITE_URL, { waitUntil: "domcontentloaded" });

console.log(`Brave Origin を起動しました (テスト専用プロファイル: ${PROFILE_DIR})`);
console.log(`開いているブラウザ内でログインを済ませてください: ${SITE_URL}`);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
await rl.question("ログインが終わったらここで Enter を押してください...");
rl.close();

await context.close();
console.log("セッションを保存しました。以降は npm run test:e2e でログイン済みのままテストできます。");
