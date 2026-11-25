// プロジェクト内の全 JavaScript ファイルの構文検査 (npm run check)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function collectJsFiles(dir) {
  const files = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
      files.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
      files.push(fullPath);
    }
  }
  return files;
}

const targets = [
  path.join(root, "src"),
  path.join(root, "scripts"),
  path.join(root, "tests")
];

let hasError = false;
let checkedCount = 0;

for (const targetDir of targets) {
  if (!fs.existsSync(targetDir)) continue;
  const files = collectJsFiles(targetDir);
  for (const file of files) {
    checkedCount += 1;
    try {
      execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    } catch (err) {
      hasError = true;
      console.error(`Syntax error in ${path.relative(root, file)}:`, err.stderr?.toString() || err.message);
    }
  }
}

for (const jsonRel of ["manifest.json", "package.json"]) {
  const jsonPath = path.join(root, jsonRel);
  if (!fs.existsSync(jsonPath)) continue;
  try {
    JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  } catch (err) {
    hasError = true;
    console.error(`JSON syntax error in ${jsonRel}:`, err.message);
  }
}

if (hasError) {
  console.error(`\nCheck failed: syntax errors detected.`);
  process.exit(1);
} else {
  console.log(`All ${checkedCount} JavaScript files and manifest/package JSON passed syntax check.`);
}
