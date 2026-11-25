// k-smappyon 安全フォールバック (ロールバック) 支援スクリプト (npm run fallback)
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function git(args, options = {}) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...options }).trim();
  } catch (error) {
    if (options.allowError) return null;
    throw error;
  }
}

const args = process.argv.slice(2);
const command = args[0] || "--help";

console.log("=== k-smappyon Git フォールバックマネージャー ===\n");

const currentBranch = git(["branch", "--show-current"]) || "(detached HEAD)";
const currentCommit = git(["rev-parse", "--short", "HEAD"]);
const statusShort = git(["status", "-s"]);
const tags = git(["tag", "-l"]).split("\n").filter(Boolean);

console.log(`現在のブランチ: ${currentBranch}`);
console.log(`現在のコミット: ${currentCommit}`);
console.log(`作業ツリー変更: ${statusShort ? "未コミットの変更があります" : "クリーン (コミット済み)"}\n`);

if (command === "--status" || command === "-s") {
  console.log("利用可能な安全タグ (フォールバック先):");
  tags.forEach((tag) => console.log(`  - ${tag}`));
  console.log("\n直近のコミット履歴 (最新3件):");
  console.log(git(["log", "-n", "3", "--oneline"]));
  process.exit(0);
}

if (command === "--baseline" || command === "-b") {
  // 引数なしは最新の *-baseline タグ。版が上がってもスクリプト更新不要にする。
  const sortedBaselines = git(["tag", "-l", "*-baseline", "--sort=creatordate"], { allowError: true })
    ?.split("\n").filter(Boolean) || [];
  const targetTag = args[1] || sortedBaselines.at(-1);
  if (!targetTag) {
    console.error("エラー: 基準タグ (*-baseline) が見つかりません。");
    console.log("例: git tag -a v2.4-baseline -m \"Release v2.4 baseline\"");
    process.exit(1);
  }
  if (targetTag.startsWith("-") || !tags.includes(targetTag)) {
    console.error(`エラー: 基準タグ '${targetTag}' が見つかりません。`);
    process.exit(1);
  }

  if (statusShort) {
    const stashMsg = `auto-backup-before-fallback-${Date.now()}`;
    console.log(`未コミットの変更を stash に退避します: ${stashMsg}`);
    git(["stash", "push", "-u", "-m", stashMsg]);
  }

  console.log(`基準タグ '${targetTag}' へチェックアウトします...`);
  git(["checkout", targetTag]);
  console.log(`\n完了: 基準タグ '${targetTag}' (HEAD: ${git(["rev-parse", "--short", "HEAD"])}) にフォールバックしました。`);
  console.log(`元の作業ブランチへ戻るには: git checkout ${currentBranch === "(detached HEAD)" ? "develop" : currentBranch}`);
  process.exit(0);
}

if (command === "--target" || command === "-t") {
  const target = args[1];
  if (!target || target.startsWith("-")) {
    console.error("エラー: 切り戻し先 (タグ名、ブランチ名、コミットハッシュ) を指定してください。");
    console.log("例: node scripts/fallback.mjs --target v2.3-baseline");
    process.exit(1);
  }
  const verified = git(["rev-parse", "--verify", "--quiet", `${target}^{commit}`], { allowError: true });
  if (!verified) {
    console.error(`エラー: 指定された切り戻し先 '${target}' が見つかりません。stash せずに中止します。`);
    process.exit(1);
  }

  if (statusShort) {
    const stashMsg = `auto-backup-before-fallback-${Date.now()}`;
    console.log(`未コミットの変更を stash に退避します: ${stashMsg}`);
    git(["stash", "push", "-u", "-m", stashMsg]);
  }

  console.log(`'${target}' へ切り戻します...`);
  git(["checkout", target]);
  console.log(`\n完了: '${target}' (HEAD: ${git(["rev-parse", "--short", "HEAD"])}) にフォールバックしました。`);
  process.exit(0);
}

console.log("使い方:");
console.log("  npm run fallback -- --status       : 現在の状態とフォールバック先一覧を表示");
console.log("  npm run fallback -- --baseline     : 最新の *-baseline タグ (任意で第2引数にタグ名) へ即座に切り戻し");
console.log("  npm run fallback -- --target <ref> : 任意のタグ・ブランチ・コミットへ切り戻し");
console.log("  git checkout develop               : 開発作業ブランチへ戻る\n");
