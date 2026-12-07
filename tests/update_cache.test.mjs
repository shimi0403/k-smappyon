import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("UPDATE_CACHE_KEYS にユーザーデータ (questionnaireCourseMap 等) が含まれていないこと", () => {
  const swPath = path.join(root, "src", "background", "service_worker.js");
  const swContent = fs.readFileSync(swPath, "utf8");

  const match = swContent.match(/const\s+UPDATE_CACHE_KEYS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, "UPDATE_CACHE_KEYS 配列が service_worker.js に定義されている");

  const arrayContent = match[1];

  // 不変条件9: 更新時の user-data (autosaveEntries, submittedCache, questionnaireCourseMap 等) は消さない。
  assert.equal(
    arrayContent.includes("questionnaireCourseMap"),
    false,
    "UPDATE_CACHE_KEYS に questionnaireCourseMap (学習した科目対応表) を含めてはいけません (更新時に消去されるバグ防止)"
  );
  assert.equal(
    arrayContent.includes("autosaveEntries"),
    false,
    "UPDATE_CACHE_KEYS に autosaveEntries を含めてはいけません"
  );
  assert.equal(
    arrayContent.includes("submittedCache"),
    false,
    "UPDATE_CACHE_KEYS に submittedCache を含めてはいけません"
  );
  assert.equal(
    arrayContent.includes("licenseState"),
    false,
    "UPDATE_CACHE_KEYS に licenseState を含めてはいけません"
  );
  assert.equal(
    arrayContent.includes("licenseDeviceId"),
    false,
    "UPDATE_CACHE_KEYS に licenseDeviceId を含めてはいけません"
  );
  assert.equal(
    arrayContent.includes("installMeta"),
    false,
    "UPDATE_CACHE_KEYS に installMeta を含めてはいけません"
  );
});
