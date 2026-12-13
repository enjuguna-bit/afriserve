import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "..");

test("overdue sync binds date before tenant id in the tenant-scoped installment update", () => {
  const source = fs.readFileSync(
    path.join(repoRoot, "src", "jobs", "overdueSync.ts"),
    "utf8",
  );

  assert.match(
    source,
    // Audit item 8 (2026-12-12): the due date is compared on the Kenya business calendar.
    /\$\{businessDateSql\("due_date"\)\} < date\(\?\)[\s\S]*SELECT id FROM loans WHERE tenant_id = \?[\s\S]*\[today, getCurrentTenantId\(\)\]/,
    "overdue sync should bind the comparison date before the tenant id",
  );
});

test("overdue candidate selection and legacy promotion stay within the current tenant", () => {
  const source = fs.readFileSync(
    path.join(repoRoot, "src", "jobs", "overdueSync.ts"),
    "utf8",
  );

  assert.match(
    source,
    /WHERE l\.status IN \('active', 'restructured'\)[\s\S]*AND l\.tenant_id = \?[\s\S]*\[getCurrentTenantId\(\)\]/,
    "candidate selection should only load overdue loans for the active tenant",
  );
  assert.match(
    source,
    /UPDATE loans SET status = 'overdue' WHERE id IN \(\$\{placeholders\}\) AND tenant_id = \?[\s\S]*\[\.\.\.idList, getCurrentTenantId\(\)\]/,
    "legacy promotion should guard the update with the active tenant too",
  );
});
