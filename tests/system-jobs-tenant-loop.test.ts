import test from "node:test";
import assert from "node:assert/strict";
import { getCurrentTenantId } from "../src/utils/tenantStore.js";
import { withActiveTenantContext } from "../src/runtime/systemJobs.js";

test("tenant-scoped background jobs run for every active tenant and isolate failures", async () => {
  const executed: string[] = [];
  const loggedFailures: Array<{ tenantId: string; jobName: string }> = [];
  const database = {
    all: async (sql: string) => {
      assert.match(sql, /FROM tenants/i);
      assert.match(sql, /status\s*=\s*'active'/i);
      return [{ id: "tenant_b" }, { id: "default" }, { id: "tenant_a" }];
    },
  };
  const logger = {
    error: (_message: string, context: { tenantId: string; jobName: string }) => loggedFailures.push(context),
  };

  const runOnce = withActiveTenantContext(
    database,
    "overdue-sync",
    async () => {
      const tenantId = getCurrentTenantId();
      executed.push(tenantId);
      if (tenantId === "tenant_b") throw new Error("isolated tenant failure");
    },
    logger,
  );

  await assert.rejects(runOnce(), AggregateError);
  assert.deepEqual(executed, ["tenant_b", "default", "tenant_a"]);
  assert.deepEqual(loggedFailures, [{ tenantId: "tenant_b", jobName: "overdue-sync", error: "isolated tenant failure" }]);
});
