import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { createServer } from "node:http";
import net from "node:net";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import Database from "better-sqlite3";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot =
  path.basename(path.dirname(currentDir)) === "dist"
    ? path.resolve(currentDir, "..", "..")
    : path.resolve(currentDir, "..");

// True when the suite runs against PostgreSQL (TEST_DB_CLIENT / DB_CLIENT).
// Tests that read or edit the server's SQLite file directly skip themselves then.
export const isPostgresTestMode = String(
  process.env.TEST_DB_CLIENT || process.env.DB_CLIENT || "",
).trim().toLowerCase() === "postgres";

export function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sqliteDbFileHasContent(filePath: string): Promise<boolean> {
  try {
    const stats = await fs.stat(filePath);
    return stats.isFile() && stats.size > 0;
  } catch {
    return false;
  }
}

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (!address || typeof address !== "object") {
          reject(new Error("Could not resolve free port"));
          return;
        }
        resolve(address.port);
      });
    });
    server.on("error", reject);
  });
}

async function waitForServer(baseUrl: string, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(`${baseUrl}/health`, {
        headers: {
          Connection: "close",
        },
      });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      await response.body?.cancel();
    } catch (_error) {
      // Server may still be starting up.
    }
    await wait(100);
  }

  throw new Error("Server failed to become healthy within timeout");
}

// Test files run in parallel. findFreePort releases its port before the child binds
// it, so another file's server can take the port first; /health would then answer
// from the wrong server. startServerOnce detects that (its own child never logs
// server.started on the port) and startServer retries on a fresh port.
class PortRaceError extends Error {}

export async function startServer(options: { envOverrides?: any } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await startServerOnce(options);
    } catch (error) {
      if (!(error instanceof PortRaceError) || attempt >= 4) throw error;
    }
  }
}

async function startServerOnce({ envOverrides = {} as any } = {}) {
  const port = await findFreePort();
  const cwd = repoRoot;
  const defaultSqliteDbPath = path.join(cwd, "data", "microfinance.db");
  const useBaselineSqliteCopy = String(
    envOverrides.TEST_SQLITE_BOOTSTRAP_BASELINE
      || process.env.TEST_SQLITE_BOOTSTRAP_BASELINE
      || "false",
  ).toLowerCase() === "true";
  const requestedDbClient = String(
    envOverrides.DB_CLIENT || process.env.TEST_DB_CLIENT || process.env.DB_CLIENT || "sqlite",
  ).toLowerCase();
  const usePostgres = requestedDbClient === "postgres";

  let dbFilePath: string | null = null;
  let databaseUrl: string | undefined;
  let shouldCleanupDbFile = false;
  const shouldRunPrismaDbPush = usePostgres;
  let resetWebhookServer: ReturnType<typeof createServer> | null = null;
  let resetWebhookUrl = Object.prototype.hasOwnProperty.call(envOverrides, "PASSWORD_RESET_WEBHOOK_URL")
    ? String(envOverrides.PASSWORD_RESET_WEBHOOK_URL || "").trim()
    : String(process.env.PASSWORD_RESET_WEBHOOK_URL || "").trim();

  if (!resetWebhookUrl) {
    resetWebhookServer = createServer((request, response) => {
      request.resume();
      response.writeHead(204).end();
    });
    await new Promise<void>((resolve, reject) => {
      resetWebhookServer!.once("error", reject);
      resetWebhookServer!.listen(0, "127.0.0.1", () => resolve());
    });
    const address = resetWebhookServer.address();
    if (!address || typeof address !== "object") {
      await new Promise<void>((resolve) => resetWebhookServer!.close(() => resolve()));
      throw new Error("Could not start the integration password-reset webhook");
    }
    resetWebhookUrl = `http://127.0.0.1:${address.port}/password-reset`;
  }

  if (usePostgres) {
    databaseUrl = String(
      envOverrides.DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || "",
    ).trim();

    if (!databaseUrl) {
      throw new Error("PostgreSQL test mode requires DATABASE_URL or TEST_DATABASE_URL to be set.");
    }
  } else {
    const requestedDatabaseUrl = String(envOverrides.DATABASE_URL || "").trim();
    const requestedDbPath = String(envOverrides.DB_PATH || "").trim();

    if (requestedDatabaseUrl) {
      databaseUrl = requestedDatabaseUrl;
    } else if (requestedDbPath) {
      dbFilePath = path.resolve(cwd, requestedDbPath);
      await fs.mkdir(path.dirname(dbFilePath), { recursive: true });
      if (useBaselineSqliteCopy && !(await sqliteDbFileHasContent(dbFilePath))) {
        await fs.copyFile(defaultSqliteDbPath, dbFilePath);
      }
      databaseUrl = `file:${dbFilePath.replace(/\\/g, "/")}`;
    } else {
      const dbDir = path.join(cwd, ".runtime", "test-dbs");
      await fs.mkdir(dbDir, { recursive: true });
      dbFilePath = path.join(dbDir, `integration-${Date.now()}-${port}.sqlite`);
      if (useBaselineSqliteCopy) {
        await fs.copyFile(defaultSqliteDbPath, dbFilePath);
      }
      databaseUrl = `file:${dbFilePath.replace(/\\/g, "/")}`;
      shouldCleanupDbFile = true;
    }
  }

  const env: any = {
    ...process.env,
    PORT: String(port),
    JWT_SECRET: "integration-test-secret",
    NODE_ENV: "test",
    DB_CLIENT: usePostgres ? "postgres" : "sqlite",
    DB_PATH: dbFilePath || process.env.DB_PATH || "",
    DATABASE_URL: databaseUrl,
    CORS_ORIGINS: `http://localhost:${port},http://127.0.0.1:${port}`,
    PASSWORD_RESET_WEBHOOK_URL: resetWebhookUrl,
    // Production default is strict maker-checker (false). Most legacy suites use one
    // admin as both maker and checker, so the harness opts in explicitly here. Tests
    // of approval governance pass MAKER_CHECKER_ADMIN_OVERRIDE: "false" to run with
    // the production default (see tests/approval-roles-and-reversals.test.ts).
    MAKER_CHECKER_ADMIN_OVERRIDE: "true",
    ...envOverrides,
  };

  // Postgres: start every test server from an empty database rebuilt with the
  // real migration history (the same `migrate deploy` path production uses).
  // The schema must be named: the default prisma/schema.prisma is the SQLite one.
  // SQLite is bootstrapped by the app's own runtime migration path.
  if (shouldRunPrismaDbPush) {
    // The reset below destroys every row in DATABASE_URL. Never let it reach a
    // remote (e.g. production) database: only local throwaway servers qualify.
    const resetHost = (() => {
      try {
        return new URL(databaseUrl).hostname.replace(/^\[|\]$/g, "");
      } catch {
        return "";
      }
    })();
    if (!["localhost", "127.0.0.1", "::1"].includes(resetHost)) {
      throw new Error(
        `Refusing to reset a non-local PostgreSQL database for tests (host: ${resetHost || "unparseable"}). ` +
          "Point TEST_DATABASE_URL at a local, disposable database.",
      );
    }
    try {
      execSync("npx prisma migrate reset --force --skip-seed --skip-generate --schema prisma/postgres/schema.prisma", {
        env: {
          ...env,
          RUST_LOG: env.RUST_LOG || "trace",
        },
        stdio: "pipe",
        cwd,
      });
    } catch (err: any) {
      const output = [err?.stdout?.toString?.() || "", err?.stderr?.toString?.() || ""].join("\n").trim();
      throw new Error(`Prisma db push/reset failed during test setup — cannot start server.\n${output}`);
    }
  }

  const child = spawn(process.execPath, ["dist/src/server.js"], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let startupLogs = "";
  child.stdout.on("data", (chunk) => {
    process.stdout.write(chunk);
    startupLogs += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    console.error(chunk.toString());
    startupLogs += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForServer(baseUrl);
  } catch (error: any) {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
    }
    if (resetWebhookServer?.listening) {
      await new Promise<void>((resolve) => resetWebhookServer!.close(() => resolve()));
    }
    throw new Error(`${error.message}\nStartup logs:\n${startupLogs}`);
  }

  // Confirm the healthy server is our child, not another test file's server on a reused port.
  const ownStartMarker = new RegExp(`"message":"server\\.started","port":${port}\\b`);
  const ownStartDeadline = Date.now() + 5000;
  while (!ownStartMarker.test(startupLogs) && child.exitCode === null && Date.now() < ownStartDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  // Our child exiting without logging server.started means it lost the port.
  // (If info logs are switched off and the child is still running, carry on.)
  if (!ownStartMarker.test(startupLogs) && child.exitCode !== null) {
    if (resetWebhookServer?.listening) {
      await new Promise<void>((resolve) => resetWebhookServer!.close(() => resolve()));
    }
    if (shouldCleanupDbFile && dbFilePath) {
      await Promise.all([
        fs.rm(dbFilePath, { force: true }),
        fs.rm(`${dbFilePath}-wal`, { force: true }),
        fs.rm(`${dbFilePath}-shm`, { force: true }),
      ]);
    }
    throw new PortRaceError(`Port ${port} was answered by another server; retrying.\nStartup logs:\n${startupLogs}`);
  }

  if (!usePostgres && dbFilePath) {
    const fixtureDb = new Database(dbFilePath);
    try {
      fixtureDb.prepare(`
        INSERT INTO tenants (id, name, status, created_at, updated_at)
        VALUES ('tenant_b', 'Tenant B (integration fixture)', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT (id) DO NOTHING
      `).run();
    } finally {
      fixtureDb.close();
    }
  } else if (usePostgres) {
    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@afriserve.local", password: "Admin@123" }),
    });
    const loginBody = await loginResponse.json().catch(() => null) as { token?: string } | null;
    if (loginResponse.ok && loginBody?.token) {
      await fetch(`${baseUrl}/api/admin/tenants`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${loginBody.token}`,
        },
        body: JSON.stringify({ id: "tenant_b", name: "Tenant B (integration fixture)" }),
      });
    }
  }

  async function stop() {
    if (child.exitCode !== null) {
      return;
    }

    child.kill("SIGTERM");
    const exited = await new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(false), 5000);
      child.once("exit", () => {
        clearTimeout(timeout);
        resolve(true);
      });
    });

    if (!exited && child.exitCode === null) {
      child.kill("SIGKILL");
    }

    if (resetWebhookServer?.listening) {
      await new Promise<void>((resolve) => resetWebhookServer!.close(() => resolve()));
    }

    if (shouldCleanupDbFile && dbFilePath) {
      await Promise.all([
        fs.rm(dbFilePath, { force: true }),
        fs.rm(`${dbFilePath}-wal`, { force: true }),
        fs.rm(`${dbFilePath}-shm`, { force: true }),
      ]);
    }
  }

  return { baseUrl, stop, dbFilePath, databaseUrl, getLogs: () => startupLogs };
}

// Set up product-independent customer readiness and only create the security
// records required by the selected product. Test setup explicitly selects
// those records for the loan after application creation.
export async function ensureClientLoanOnboarding(
  baseUrl: string,
  clientId: number,
  token: string,
  requirements: { minimumGuarantors?: number; minimumCollaterals?: number; tenantId?: string; adminToken?: string } = {},
) {
  const suffix = `${clientId}-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const compactAssetSuffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1_000_000).toString(36)}`;
  const minimumGuarantors = Number.isInteger(requirements.minimumGuarantors)
    ? Math.max(0, Number(requirements.minimumGuarantors))
    : 1;
  const minimumCollaterals = Number.isInteger(requirements.minimumCollaterals)
    ? Math.max(0, Number(requirements.minimumCollaterals))
    : 2;
  // tenantId/adminToken let tests onboard clients inside a non-default tenant.
  const adminToken = requirements.adminToken || await loginAsAdmin(baseUrl);
  const tenantHeader: Record<string, string> = requirements.tenantId ? { "X-Tenant-ID": requirements.tenantId } : {};
  const headers: any = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    ...tenantHeader,
  };
  const adminHeaders: any = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${adminToken}`,
    ...tenantHeader,
  };

  // Step 1: seed the profile fields that onboarding now requires before KYC can be final.
  await fetch(`${baseUrl}/api/clients/${clientId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      photoUrl: `https://example.com/uploads/client-photo-${suffix}.jpg`,
      idDocumentUrl: `https://example.com/uploads/client-id-${suffix}.jpg`,
      latitude: -1.286389,
      longitude: 36.817223,
      locationAccuracyMeters: 8,
      locationCapturedAt: new Date().toISOString(),
    }),
  }).catch(() => {
    /* best-effort */
  });

  // Step 2: verify KYC once the profile prerequisites are in place.
  await fetch(`${baseUrl}/api/clients/${clientId}/kyc`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({
      status: "verified",
      note: "Integration test auto KYC verification",
    }),
  }).catch(() => {
    /* best-effort */
  });

  const guarantorIds: number[] = [];
  for (let index = 0; index < minimumGuarantors; index += 1) {
    const response = await fetch(`${baseUrl}/api/clients/${clientId}/guarantors`, {
      method: "POST",
      headers,
      body: JSON.stringify({
      fullName: `Integration Guarantor ${suffix}`,
      phone: `+2547${String(Math.floor(Math.random() * 100000000)).padStart(8, "0")}`,
      nationalId: `INTG-${suffix}-${index}`,
      monthlyIncome: 35000,
      guaranteeAmount: 25000,
      idDocumentUrl: `https://example.com/uploads/guarantor-id-${suffix}.jpg`,
      }),
    }).catch(() => null);
    if (!response?.ok) {
      const details = response ? await response.text().catch(() => "") : "request failed";
      throw new Error(`Could not create onboarding guarantor (${response?.status ?? "network"}): ${details}`);
    }
    if (response?.ok) {
      const created = await response.json().catch(() => null);
      const guarantorId = Number(created?.guarantor?.id || created?.id || 0);
      if (Number.isInteger(guarantorId) && guarantorId > 0) guarantorIds.push(guarantorId);
    }
  }

  const collateralAssetIds: number[] = [];
  for (let index = 0; index < minimumCollaterals; index += 1) {
    const assetSuffix = `${compactAssetSuffix}-${index}`;
    const response = await fetch(`${baseUrl}/api/clients/${clientId}/collaterals`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        assetType: index % 2 === 0 ? "vehicle" : "equipment",
        description: `Integration collateral ${assetSuffix}`,
        estimatedValue: index % 2 === 0 ? 250000 : 175000,
        registrationNumber: `INT-${clientId}-${assetSuffix}`,
        logbookNumber: `LOG-${clientId}-${assetSuffix}`,
        documentUrl: `https://example.com/uploads/collateral-${assetSuffix}.jpg`,
      }),
    }).catch(() => null);
    if (!response?.ok) {
      const details = response ? await response.text().catch(() => "") : "request failed";
      throw new Error(`Could not create onboarding collateral (${response?.status ?? "network"}): ${details}`);
    }
    if (response?.ok) {
      const created = await response.json().catch(() => null);
      const collateralAssetId = Number(created?.collateral?.id || created?.id || 0);
      if (Number.isInteger(collateralAssetId) && collateralAssetId > 0) collateralAssetIds.push(collateralAssetId);
    }
  }

  // Step 5: mark onboarding fees as paid.
  await fetch(`${baseUrl}/api/clients/${clientId}/fees`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      note: "Integration test auto fee payment",
    }),
  }).catch(() => {
    /* best-effort */
  });

  return { guarantorIds, collateralAssetIds };
}

export async function api(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    token?: string;
    body?: any;
    headers?: Record<string, string>;
    skipLoanOnboardingAutomation?: boolean;
    skipLoanSecuritySelectionAutomation?: boolean;
    skipRepaymentIdempotencyAutomation?: boolean;
  } = {},
) {
  const {
    method = "GET",
    token,
    body,
    headers: customHeaders = {},
    skipLoanOnboardingAutomation = false,
    skipLoanSecuritySelectionAutomation = false,
    skipRepaymentIdempotencyAutomation = false,
  } = options;
  const normalizedMethod = String(method || "GET").toUpperCase();
  const normalizedRoute = String(route || "").split("?")[0];
  let onboardingSecurity: { guarantorIds: number[]; collateralAssetIds: number[] } | null = null;

  if (
    !skipLoanOnboardingAutomation &&
    normalizedMethod === "POST" &&
    normalizedRoute === "/api/loans" &&
    token &&
    body &&
    typeof body === "object"
  ) {
    const clientIdCandidate = Number(body.clientId || body.client_id || 0);
    if (Number.isInteger(clientIdCandidate) && clientIdCandidate > 0) {
      // Keep automation inside the caller's tenant (non-default tenants need the header).
      const tenantHeaderEntry = Object.entries(customHeaders).find(([name]) => name.toLowerCase() === "x-tenant-id");
      const automationTenantId = tenantHeaderEntry ? String(tenantHeaderEntry[1] || "").trim() : "";
      const productResponse = await fetch(`${baseUrl}/api/loan-products`, {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(automationTenantId ? { "X-Tenant-ID": automationTenantId } : {}),
        },
      }).catch(() => null);
      const products = productResponse?.ok
        ? await productResponse.json().catch(() => [])
        : [];
      const selectedProduct = Array.isArray(products)
        ? products.find((product: Record<string, unknown>) => Number(product.id) === Number(body.productId || 0))
          || (!body.productId ? products[0] : null)
        : null;
      onboardingSecurity = await ensureClientLoanOnboarding(
        baseUrl,
        clientIdCandidate,
        token,
        {
          minimumGuarantors: Number(selectedProduct?.minimum_guarantors ?? 1),
          minimumCollaterals: Number(selectedProduct?.minimum_collaterals ?? 2),
          ...(automationTenantId ? { tenantId: automationTenantId, adminToken: token } : {}),
        },
      );
    }
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...customHeaders,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let requestBody = body;
  const isRepaymentRequest = /^\/api\/loans\/\d+\/repayments?$/.test(normalizedRoute);
  if (normalizedMethod === "POST" && isRepaymentRequest && !skipRepaymentIdempotencyAutomation) {
    const headerKeyEntry = Object.entries(headers).find(([name]) => name.toLowerCase() === "idempotency-key");
    const bodyKey = String(body?.clientIdempotencyKey || "").trim();
    const idempotencyKey = bodyKey || String(headerKeyEntry?.[1] || "").trim() || crypto.randomUUID();
    headers["Idempotency-Key"] = idempotencyKey;
    requestBody = body && typeof body === "object"
      ? { ...body, clientIdempotencyKey: idempotencyKey }
      : body;
  }

  const response = await fetch(`${baseUrl}${route}`, {
    method: normalizedMethod,
    headers,
    body: requestBody ? JSON.stringify(requestBody) : undefined,
  });

  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;

  if (
    response.ok
    && normalizedMethod === "POST"
    && normalizedRoute === "/api/loans"
    && token
    && onboardingSecurity
    && !skipLoanSecuritySelectionAutomation
  ) {
    const loanId = Number(data?.id || 0);
    if (Number.isInteger(loanId) && loanId > 0) {
      for (const guarantorId of onboardingSecurity.guarantorIds) {
        const linked = await fetch(`${baseUrl}/api/loans/${loanId}/guarantors`, {
          method: "POST",
          headers,
          body: JSON.stringify({ guarantorId }),
        });
        if (!linked.ok) {
          const details = await linked.text().catch(() => "");
          throw new Error(`Could not explicitly link onboarding guarantor (${linked.status}): ${details}`);
        }
      }
      for (const collateralAssetId of onboardingSecurity.collateralAssetIds) {
        const linked = await fetch(`${baseUrl}/api/loans/${loanId}/collaterals`, {
          method: "POST",
          headers,
          body: JSON.stringify({ collateralAssetId }),
        });
        if (!linked.ok) {
          const details = await linked.text().catch(() => "");
          throw new Error(`Could not explicitly link onboarding collateral (${linked.status}): ${details}`);
        }
      }
    }
  }

  return {
    status: response.status,
    data,
  };
}

export async function loginAsAdmin(baseUrl: string) {
  const login = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: {
      email: "admin@afriserve.local",
      password: "Admin@123",
    },
  });
  if (login.status !== 200) {
    throw new Error(`Admin login failed with status ${login.status}`);
  }
  return login.data.token;
}

export async function createHighRiskReviewerToken(baseUrl: string, adminToken: string, options: any = {}) {
  // Default checker is a second admin: since the 2026-12-12 approval-role decision, loans are
  // approved by admins, branch managers and investors (not finance), and admins are also
  // high-risk checkers. Pass { role: "finance" } explicitly for finance-only checks.
  const role = String(options.role || "admin").trim() || "admin";
  const password = String(options.password || "Password@123");
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const email = String(options.email || `highrisk.${role}.${suffix}@example.com`);
  const fullName = String(options.fullName || `High Risk Reviewer ${suffix}`);
  const branchId = Number(options.branchId || 0) || null;

  const createUser = await api(baseUrl, "/api/users", {
    method: "POST",
    token: adminToken,
    body: {
      fullName,
      email,
      password,
      role,
      ...(branchId ? { branchId } : {}),
    },
  });

  if (createUser.status !== 201) {
    throw new Error(`Failed to create high-risk reviewer user. Status ${createUser.status}`);
  }

  const login = await api(baseUrl, "/api/auth/login", {
    method: "POST",
    body: {
      email,
      password,
    },
  });
  if (login.status !== 200) {
    throw new Error(`High-risk reviewer login failed with status ${login.status}`);
  }
  return login.data.token;
}

export async function approveLoan(baseUrl: string, loanId: number, token: string, { notes }: any = {}) {
  const body: any = {};
  if (typeof notes === "string" && notes.trim()) {
    body.notes = notes.trim();
  }

  const approval = await api(baseUrl, `/api/loans/${loanId}/approve`, {
    method: "POST",
    token,
    body,
  });
  if (approval.status !== 200) {
    return approval;
  }

  if (String(approval.data?.status || "").toLowerCase() === "active") {
    return approval;
  }

  const disbursement = await api(baseUrl, `/api/loans/${loanId}/disburse`, {
    method: "POST",
    token,
    body,
  });
  if (disbursement.status !== 200) {
    return disbursement;
  }

  return {
    status: disbursement.status,
    data: disbursement.data?.loan || disbursement.data,
  };
}

export async function submitAndReviewHighRiskRequest(
  baseUrl: string,
  { loanId, action, requestToken, reviewToken, requestBody = {}, decision = "approve", reviewNote = "" }: any,
) {
  const normalizedAction = String(action || "")
    .trim()
    .toLowerCase();
  const actionMap: Record<string, { path: string; requestType: string }> = {
    write_off: { path: "write-off", requestType: "loan_write_off" },
    "write-off": { path: "write-off", requestType: "loan_write_off" },
    top_up: { path: "top-up", requestType: "loan_top_up" },
    "top-up": { path: "top-up", requestType: "loan_top_up" },
    topup: { path: "top-up", requestType: "loan_top_up" },
    refinance: { path: "refinance", requestType: "loan_refinance" },
    term_extension: { path: "extend-term", requestType: "loan_term_extension" },
    "term-extension": { path: "extend-term", requestType: "loan_term_extension" },
    "extend-term": { path: "extend-term", requestType: "loan_term_extension" },
    extend_term: { path: "extend-term", requestType: "loan_term_extension" },
    restructure: { path: "restructure", requestType: "loan_restructure" },
  };
  const resolvedAction = actionMap[normalizedAction] || actionMap.restructure;
  const actionPath = resolvedAction.path;
  const expectedRequestType = resolvedAction.requestType;

  const request = await api(baseUrl, `/api/loans/${loanId}/${actionPath}`, {
    method: "POST",
    token: requestToken,
    body: requestBody,
  });

  const pendingToken = reviewToken || requestToken;
  let approvalRequest = request.data?.approvalRequest || null;
  if (!approvalRequest || !Number(approvalRequest.id)) {
    const pending = await api(baseUrl, `/api/approval-requests?status=pending&loanId=${loanId}`, {
      token: pendingToken,
    });
    if (pending.status === 200 && Array.isArray(pending.data?.rows)) {
      approvalRequest =
        pending.data.rows.find(
          (row: any) => String(row.request_type || "").toLowerCase() === expectedRequestType,
        ) || null;
    }
  }

  if (!approvalRequest || !Number(approvalRequest.id)) {
    return {
      request,
      approvalRequest: null,
      review: null,
    };
  }

  const reviewBody = {
    decision,
    ...(typeof reviewNote === "string" && reviewNote.trim() ? { note: reviewNote.trim() } : {}),
  };

  const review = await api(baseUrl, `/api/approval-requests/${Number(approvalRequest.id)}/review`, {
    method: "POST",
    token: pendingToken,
    body: reviewBody,
  });

  return {
    request,
    approvalRequest,
    review,
  };
}
