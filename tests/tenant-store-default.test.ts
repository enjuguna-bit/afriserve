import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("tenant store uses the configured default tenant outside a request context", () => {
  const output = execFileSync(process.execPath, [
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    "import { DEFAULT_TENANT, getCurrentTenantId } from './src/utils/tenantStore.ts'; process.stdout.write(JSON.stringify({ constant: DEFAULT_TENANT, current: getCurrentTenantId() }));",
  ], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      DEFAULT_TENANT_ID: "tenant_primary",
    },
  });

  assert.deepEqual(JSON.parse(output), {
    constant: "tenant_primary",
    current: "tenant_primary",
  });
});
