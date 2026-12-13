import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import type {
  Prisma as PostgresPrismaNamespace,
  PrismaClient as PostgresPrismaClient,
} from "../../generated/prisma/postgres-client/index.js";
import type {
  Prisma as SqlitePrismaNamespace,
  PrismaClient as SqlitePrismaClient,
} from "../../generated/prisma/sqlite-client/index.js";
import { resolveDefaultSqliteDbPath, resolveRepoRoot } from "../utils/projectPaths.js";
import { getConfiguredDbClient } from "../utils/env.js";
import { getCurrentTenantId } from "../utils/tenantStore.js";

const configuredDbClient = getConfiguredDbClient();
const configuredDatabaseUrl = String(process.env.DATABASE_URL || "").trim();
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = resolveRepoRoot(currentDir);

if (!configuredDatabaseUrl && configuredDbClient === "sqlite") {
  const defaultDbPath = resolveDefaultSqliteDbPath(currentDir);
  const configuredDbPath = String(process.env.DB_PATH || "").trim();
  const resolvedDbPath = configuredDbPath || defaultDbPath;
  process.env.DATABASE_URL = resolvedDbPath.startsWith("file:")
    ? resolvedDbPath
    : `file:${resolvedDbPath.replace(/\\/g, "/")}`;
}

const sqliteClientModule = await import(
  pathToFileURL(path.join(repoRoot, "generated", "prisma", "sqlite-client", "index.js")).href
);
const postgresClientModule = await import(
  pathToFileURL(path.join(repoRoot, "generated", "prisma", "postgres-client", "index.js")).href
);

const activePrismaModule = configuredDbClient === "postgres" ? postgresClientModule : sqliteClientModule;
const PrismaClientCtor = activePrismaModule.PrismaClient;
const Prisma = activePrismaModule.Prisma;

function resolveSqliteAdapterUrl(): ":memory:" | string {
  const configuredDbPath = String(process.env.DB_PATH || "").trim();
  if (configuredDbPath === ":memory:") {
    return ":memory:";
  }
  if (configuredDbPath) {
    return configuredDbPath.startsWith("file:")
      ? configuredDbPath.slice(5)
      : path.resolve(repoRoot, configuredDbPath);
  }

  const normalizedDatabaseUrl = String(process.env.DATABASE_URL || "").trim();
  if (normalizedDatabaseUrl.startsWith("file:")) {
    const resolvedFromUrl = normalizedDatabaseUrl.slice(5);
    return path.isAbsolute(resolvedFromUrl)
      ? resolvedFromUrl
      : path.resolve(repoRoot, resolvedFromUrl);
  }

  return resolveDefaultSqliteDbPath(currentDir);
}

const decimalFieldNames = new Set<string>();
const dateTimeFieldNames = new Set<string>();
const models = Prisma?.dmmf?.datamodel?.models || [];
for (const model of models) {
  for (const field of model.fields) {
    if (field.kind !== "scalar") {
      continue;
    }
    if (field.type === "Decimal") {
      decimalFieldNames.add(field.name);
    }
    if (field.type === "DateTime") {
      dateTimeFieldNames.add(field.name);
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") {
    return false;
  }
  return Object.getPrototypeOf(value) === Object.prototype;
}

function isDecimalLike(value: unknown): value is { toString: () => string } {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as { constructor?: { name?: string }; toString?: () => string; toFixed?: () => string };
  return candidate.constructor?.name === "Decimal"
    || (typeof candidate.toString === "function" && typeof candidate.toFixed === "function");
}

function normalizeDecimalInput(value: unknown): unknown {
  if (value == null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeDecimalInput(entry));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entryValue]) => [key, normalizeDecimalInput(entryValue)]),
    );
  }
  if (isDecimalLike(value)) {
    return new Prisma.Decimal(value.toString());
  }
  if (typeof value === "number" || typeof value === "string" || typeof value === "bigint") {
    const normalized = String(value).trim();
    if (!normalized) {
      return value;
    }
    return new Prisma.Decimal(normalized);
  }

  return value;
}

function normalizeDateTimeInput(value: unknown): unknown {
  if (value == null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => normalizeDateTimeInput(entry));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entryValue]) => [key, normalizeDateTimeInput(entryValue)]),
    );
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number" || typeof value === "bigint") {
    const raw = String(value).trim();
    if (/^\d{10,17}$/.test(raw)) {
      const normalizedMs = raw.length <= 10
        ? Number(raw) * 1000
        : Number(raw.slice(0, 13));
      const normalizedDate = new Date(normalizedMs);
      if (Number.isFinite(normalizedMs) && !Number.isNaN(normalizedDate.getTime())) {
        return normalizedDate.toISOString();
      }
    }
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim();
    if (/^\d{10,17}$/.test(normalized)) {
      const normalizedMs = normalized.length <= 10
        ? Number(normalized) * 1000
        : Number(normalized.slice(0, 13));
      const normalizedDate = new Date(normalizedMs);
      if (Number.isFinite(normalizedMs) && !Number.isNaN(normalizedDate.getTime())) {
        return normalizedDate.toISOString();
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      return `${normalized}T00:00:00.000Z`;
    }
    return normalized;
  }

  return value;
}

function normalizePrismaArgs(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => normalizePrismaArgs(entry));
  }
  if (!isPlainObject(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entryValue]) => {
      if (dateTimeFieldNames.has(key)) {
        return [key, normalizeDateTimeInput(entryValue)];
      }
      if (decimalFieldNames.has(key)) {
        return [key, normalizeDecimalInput(entryValue)];
      }
      return [key, normalizePrismaArgs(entryValue)];
    }),
  );
}

function normalizePrismaResult(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => normalizePrismaResult(entry));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (!value || typeof value !== "object" || isDecimalLike(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entryValue]) => [key, normalizePrismaResult(entryValue)]),
  );
}

const globalForPrisma = globalThis as unknown as {
  sqlitePrisma?: SqlitePrismaClient;
  postgresPrisma?: PostgresPrismaClient;
};

const globalClientKey = configuredDbClient === "postgres" ? "postgresPrisma" : "sqlitePrisma";
const sqliteAdapter = configuredDbClient === "sqlite"
  ? new PrismaBetterSqlite3(
    { url: resolveSqliteAdapterUrl() },
    { timestampFormat: "iso8601" },
  )
  : null;
function readPositiveIntEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(String(process.env[name] || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Prisma's defaults (wait 2s for a connection, 5s per interactive transaction)
// are too tight when the database is a network hop away, e.g. a hosted
// PostgreSQL in another region: a repayment then fails with P2028 part-way.
const transactionOptions = {
  maxWait: readPositiveIntEnv("PRISMA_TRANSACTION_MAX_WAIT_MS", 5000),
  timeout: readPositiveIntEnv("PRISMA_TRANSACTION_TIMEOUT_MS", 15000),
};

const basePrisma = globalForPrisma[globalClientKey] || new PrismaClientCtor(
  sqliteAdapter
    ? { adapter: sqliteAdapter, transactionOptions }
    : { transactionOptions },
);

// Marks work already running inside an interactive transaction whose tenant
// setting has been installed. This prevents the query extension below from
// opening a second transaction for each operation in that work unit.
const tenantPrismaTransactionStorage = new AsyncLocalStorage<boolean>();

// ---------------------------------------------------------------------------
// Build the set of Prisma model names that have a tenant_id column.
// Used by the tenant-filter extension below to avoid injecting WHERE
// tenant_id = ? into models that don't have the column (branches, regions, etc.)
// ---------------------------------------------------------------------------
const tenantScopedPrismaModels = new Set<string>(
  (models as Array<{ name: string; fields: Array<{ name: string }> }>)
    .filter((m) => m.fields.some((f) => f.name === "tenant_id"))
    .map((m) => m.name),
);

function withTenantPredicate(where: Record<string, any> | undefined, tenantId: string): Record<string, any> {
  const existingAnd = where?.["AND"];
  const andClauses = existingAnd == null
    ? []
    : Array.isArray(existingAnd)
      ? existingAnd
      : [existingAnd];

  return {
    ...(where ?? {}),
    AND: [...andClauses, { tenant_id: tenantId }],
  };
}

// ---------------------------------------------------------------------------
// Step 1: Normalisation extension (decimal / datetime coercion).
// Step 2: Tenant-filter extension — auto-injects tenant_id into every read,
//         write, and bulk-mutation on tenant-scoped models.
//
// Why application-layer filtering in addition to Postgres RLS?
//   - SQLite has no RLS; dev/test environments rely entirely on app-layer
//     filtering to enforce tenant isolation.
//   - Read replicas and raw-SQL paths may not go through the $use hook.
//   - Defence-in-depth: two independent enforcement points.
//
// Operations covered:
//   findMany / findFirst / count / aggregate / groupBy — inject WHERE tenant_id
//   create / createMany                               — inject tenant_id in data
//   updateMany / deleteMany                           — inject WHERE tenant_id
//
// Single-record lookups and mutations retain their unique selector and append
// tenant_id as an AND predicate. This works with extendedWhereUnique while
// ensuring caller-supplied tenant filters cannot replace the active tenant.
// ---------------------------------------------------------------------------
const extendedPrisma = basePrisma
  .$extends({
    query: {
      $allModels: {
        async $allOperations({ args, query }: { args: any; query: (args: any) => Promise<any> }) {
          const result = await query(normalizePrismaArgs(args));
          return normalizePrismaResult(result);
        },
      },
    },
  })
  .$extends({
    query: {
      $allModels: {
        // ── Reads ──────────────────────────────────────────────────────────
        async findUnique({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            args = { ...args, where: withTenantPredicate(args.where, getCurrentTenantId()) };
          }
          return query(args);
        },
        async findUniqueOrThrow({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            args = { ...args, where: withTenantPredicate(args.where, getCurrentTenantId()) };
          }
          return query(args);
        },
        async findMany({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
        async findFirst({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
        async count({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
        async aggregate({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
        async groupBy({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
        // ── Writes ─────────────────────────────────────────────────────────
        async create({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, data: { ...args.data, tenant_id: tenantId } };
          }
          return query(args);
        },
        async createMany({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            const data = Array.isArray(args.data) ? args.data : [args.data];
            args = {
              ...args,
              data: data.map((item: any) => ({ ...item, tenant_id: tenantId })),
            };
          }
          return query(args);
        },
        // ── Bulk mutations ─────────────────────────────────────────────────
        async update({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = {
              ...args,
              where: withTenantPredicate(args.where, tenantId),
              data: { ...args.data, tenant_id: tenantId },
            };
          }
          return query(args);
        },
        async delete({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            args = { ...args, where: withTenantPredicate(args.where, getCurrentTenantId()) };
          }
          return query(args);
        },
        async upsert({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = {
              ...args,
              where: withTenantPredicate(args.where, tenantId),
              create: { ...args.create, tenant_id: tenantId },
              update: { ...args.update, tenant_id: tenantId },
            };
          }
          return query(args);
        },
        async updateMany({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
        async deleteMany({ model, args, query }: { model: string; args: any; query: (args: any) => Promise<any> }) {
          if (tenantScopedPrismaModels.has(model)) {
            const tenantId = getCurrentTenantId();
            args = { ...args, where: withTenantPredicate(args.where, tenantId) };
          }
          return query(args);
        },
      },
    },
  })
  .$extends(
    Prisma.defineExtension((client: typeof basePrisma) => client.$extends({
      name: "postgres-tenant-rls",
      query: {
        $allOperations({ args, query }: { args: any; query: (args: any) => Promise<any> }) {
          if (configuredDbClient !== "postgres" || tenantPrismaTransactionStorage.getStore()) {
            return query(args);
          }

          const tenantId = getCurrentTenantId();
          return client.$transaction([
            client.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`,
            query(args),
          ]).then((results: unknown[]) => results[1]);
        },
      },
    })),
  );

// Interactive transactions must install their tenant before any work and then
// reuse that same transaction for all operations in the callback. Query
// extensions are otherwise wrapped in a short batch transaction per call.
const prisma = new Proxy(extendedPrisma, {
  get(target, property, receiver) {
    if (property !== "$transaction" || configuredDbClient !== "postgres") {
      return Reflect.get(target, property, receiver);
    }

    const transactionMethod = Reflect.get(target, property, target) as (...args: unknown[]) => unknown;
    return (workOrQueries: unknown, options?: unknown) => {
      if (typeof workOrQueries !== "function") {
        return transactionMethod.call(target, workOrQueries, options);
      }

      return transactionMethod.call(target, async (tx: PrismaTransactionClient) => (
        tenantPrismaTransactionStorage.run(true, async () => {
          await tx.$executeRaw`SELECT set_config('app.tenant_id', ${getCurrentTenantId()}, true)`;
          return (workOrQueries as (transactionClient: PrismaTransactionClient) => unknown)(tx);
        })
      ), options);
    };
  },
});

if (process.env.NODE_ENV !== "production") {
  globalForPrisma[globalClientKey] = basePrisma;
}

type PrismaClientLike = typeof prisma;
type PrismaTransactionClient =
  SqlitePrismaNamespace.TransactionClient
  & PostgresPrismaNamespace.TransactionClient;

/**
 * A timestamp to bind into a `$executeRaw` / `$queryRaw` tagged template.
 *
 * Prisma binds a JS string as a `text` parameter, which PostgreSQL refuses to
 * store in a timestamptz column (42804), and binds a JS Date on SQLite as an
 * integer of milliseconds. The two columns therefore need different values:
 * a Date on PostgreSQL, the ISO-8601 string the SQLite data already uses.
 */
function sqlTimestamp(value: Date | string = new Date()): Date | string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`sqlTimestamp: invalid timestamp ${String(value)}`);
  }
  return configuredDbClient === "postgres" ? date : date.toISOString();
}

export type {
  PrismaClientLike,
  PrismaTransactionClient,
};

export {
  Prisma,
  prisma,
  sqlTimestamp,
};
