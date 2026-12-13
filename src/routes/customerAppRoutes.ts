/**
 * Customer app API.
 *
 * Business decisions (user, 2026-12-14):
 *  - Sign-in: staff issue a one-time 6-digit activation code (valid 24 hours) from
 *    the client's record; the customer enters phone + code and sets a PIN. Only
 *    bcrypt hashes of the code and PIN are stored. Five wrong PINs lock the account
 *    for 15 minutes.
 *  - Repeat loans: a customer may request one when a previous loan is closed (fully
 *    repaid), no loan is running, overdue, written off or awaiting approval, no other
 *    request is waiting, KYC is verified and the client is active. The amount is
 *    capped at 1.5x the last repaid principal and at the product maximum.
 *  - Approval chain: the officer in charge recommends (this creates the loan through
 *    the normal staff loan workflow, so pricing, KYC, branch and concurrency rules
 *    all apply) or declines; the branch manager then approves and disburses the
 *    loan in the existing approval queue.
 *
 * Customer tokens are signed with a key derived from the JWT secret, so they can
 * never be accepted by staff endpoints (and staff tokens are never accepted here).
 */
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import { getCurrentTenantId } from "../utils/tenantStore.js";
import { normalizeKenyanPhone } from "../utils/helpers.js";
import { resolveJwtSecretConfig } from "../utils/jwtSecrets.js";
import { getDomainErrorHttpStatus } from "../domain/errors.js";

type Row = Record<string, unknown>;
type Run = (sql: string, params?: unknown[]) => Promise<{ lastID?: number; changes?: number } | unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Row | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Row[]>;
type Middleware = (req: Request, res: Response, next: NextFunction) => unknown;

type CustomerAppRouteDeps = {
  run: Run;
  get: Get;
  all: All;
  authenticate: Middleware;
  authorize: (...roles: string[]) => Middleware;
  authLimiter: Middleware;
  writeAuditLog: (payload: {
    userId?: number | null;
    action: string;
    targetType?: string | null;
    targetId?: number | null;
    details?: string | null;
    ipAddress?: string | null;
  }) => Promise<void>;
  hierarchyService: {
    resolveHierarchyScope: (user: unknown) => Promise<unknown>;
    isBranchInScope: (scope: unknown, branchId: unknown) => boolean;
    buildScopeCondition: (scope: unknown, branchColumnRef: string) => { sql: string; params: unknown[] };
  };
  bcrypt: {
    hash: (value: string, rounds: number) => Promise<string>;
    compare: (value: string, hash: string) => Promise<boolean>;
  };
  serviceRegistry?: {
    loan?: {
      loanService?: {
        createLoan: (args: {
          payload: Record<string, unknown>;
          user: Record<string, unknown>;
          ipAddress: string | null | undefined;
        }) => Promise<Row | null | undefined>;
      };
    };
  } | null;
};

type RouteRegistrar = {
  get: (path: string, ...handlers: Middleware[]) => unknown;
  post: (path: string, ...handlers: Middleware[]) => unknown;
};

type CustomerContext = { accountId: number; clientId: number };
type CustomerRequest = Request & { customer?: CustomerContext; user?: Record<string, unknown> };

const ACTIVATION_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const TOKEN_TTL_SECONDS = 2 * 60 * 60;
const HASH_ROUNDS = 10;
const REPEAT_LOAN_MULTIPLIER = 1.5;
const OPEN_LOAN_STATUSES = ["active", "overdue", "restructured", "approved", "pending_approval"];
const INVITE_ROLES = ["admin", "operations_manager", "loan_officer"];
const REVIEW_LIST_ROLES = ["admin", "operations_manager", "area_manager", "loan_officer"];
const RECOMMEND_ROLES = ["admin", "loan_officer"];
const DECLINE_ROLES = ["admin", "operations_manager", "loan_officer"];

const pinSchema = z.string().regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits");
const activateSchema = z.object({
  phone: z.string().trim().min(9).max(20),
  code: z.string().trim().regex(/^\d{6}$/, "Activation code must be 6 digits"),
  pin: pinSchema,
});
const loginSchema = z.object({
  phone: z.string().trim().min(9).max(20),
  pin: pinSchema,
});
const changePinSchema = z.object({ currentPin: pinSchema, newPin: pinSchema });
const loanRequestSchema = z.object({
  productId: z.number().int().positive(),
  principal: z.number().positive().max(100_000_000),
  termWeeks: z.number().int().positive().max(520),
  purpose: z.string().trim().min(3).max(200),
});
const recommendSchema = z.object({
  principal: z.number().positive().max(100_000_000).optional(),
  termWeeks: z.number().int().positive().max(520).optional(),
  note: z.string().trim().max(500).optional(),
});
const declineSchema = z.object({ note: z.string().trim().min(3).max(500) });

const WEAK_PINS = new Set(["0000", "1111", "1234", "4321", "000000", "111111", "123456", "654321", "121212"]);

function nowIso(): string {
  return new Date().toISOString();
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIso(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function parsePositiveId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isWeakPin(pin: string): boolean {
  if (WEAK_PINS.has(pin)) return true;
  return /^(\d)\1+$/.test(pin);
}

function maskPhone(phone: string): string {
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 6)}${"*".repeat(Math.max(0, phone.length - 9))}${phone.slice(-3)}`;
}

function sendValidationError(res: Response, error: z.ZodError): void {
  res.status(400).json({
    message: error.issues[0]?.message || "Invalid request",
    issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  });
}

function roleOf(user: Record<string, unknown> | undefined): string {
  return String(user?.["role"] || "").trim().toLowerCase();
}

function customerTokenKey(secret: string): string {
  return crypto.createHmac("sha256", secret).update("afriserve-customer-app-token:v1").digest("hex");
}

function registerCustomerAppRoutes(app: RouteRegistrar, deps: CustomerAppRouteDeps): void {
  const { run, get, all, authenticate, authorize, authLimiter, writeAuditLog, hierarchyService, bcrypt } = deps;

  const configuredSecrets = String(process.env.JWT_SECRETS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const secretConfig = resolveJwtSecretConfig(process.env.JWT_SECRET, configuredSecrets);
  const activeKey = customerTokenKey(secretConfig.activeSecret);
  const validKeys = secretConfig.validSecrets.map(customerTokenKey);

  function issueToken(account: Row): string {
    return jwt.sign(
      {
        sub: Number(account["id"]),
        cid: Number(account["client_id"]),
        typ: "customer",
        tv: Number(account["token_version"] || 0),
        tenantId: getCurrentTenantId(),
        jti: crypto.randomUUID(),
      },
      activeKey,
      { algorithm: "HS256", expiresIn: TOKEN_TTL_SECONDS },
    );
  }

  function verifyCustomerToken(token: string): jwt.JwtPayload | null {
    for (const key of validKeys) {
      try {
        const decoded = jwt.verify(token, key, { algorithms: ["HS256"] });
        if (decoded && typeof decoded === "object") return decoded as jwt.JwtPayload;
      } catch {
        // try the next key
      }
    }
    return null;
  }

  const customerAuthenticate: Middleware = async (req, res, next) => {
    try {
      const header = String(req.headers.authorization || "");
      if (!header.startsWith("Bearer ")) {
        res.status(401).json({ message: "Please sign in" });
        return;
      }
      const decoded = verifyCustomerToken(header.slice(7));
      const tenantId = getCurrentTenantId();
      if (!decoded || decoded["typ"] !== "customer" || String(decoded["tenantId"] || "") !== tenantId) {
        res.status(401).json({ message: "Your session has expired. Please sign in again." });
        return;
      }
      const account = await get(
        "SELECT id, client_id, status, token_version FROM client_app_accounts WHERE id = ? AND tenant_id = ?",
        [Number(decoded.sub), tenantId],
      );
      if (
        !account
        || String(account["status"]) !== "active"
        || Number(account["token_version"] || 0) !== Number(decoded["tv"] || 0)
        || Number(account["client_id"]) !== Number(decoded["cid"])
      ) {
        res.status(401).json({ message: "Your session has expired. Please sign in again." });
        return;
      }
      (req as CustomerRequest).customer = {
        accountId: Number(account["id"]),
        clientId: Number(account["client_id"]),
      };
      next();
    } catch (error) {
      next(error);
    }
  };

  function customerOf(req: Request): CustomerContext {
    const customer = (req as CustomerRequest).customer;
    if (!customer) throw new Error("Customer context missing");
    return customer;
  }

  async function registerFailedAttempt(account: Row): Promise<void> {
    const failed = Number(account["failed_attempts"] || 0) + 1;
    const lockedUntil = failed >= MAX_FAILED_ATTEMPTS
      ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString()
      : null;
    await run(
      "UPDATE client_app_accounts SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
      [lockedUntil ? 0 : failed, lockedUntil, nowIso(), Number(account["id"]), getCurrentTenantId()],
    );
  }

  function isLocked(account: Row): boolean {
    const lockedUntil = toIso(account["locked_until"]);
    return Boolean(lockedUntil && Date.parse(lockedUntil) > Date.now());
  }

  // ── Eligibility ────────────────────────────────────────────────────────────

  async function computeEligibility(clientId: number) {
    const tenantId = getCurrentTenantId();
    const client = await get(
      "SELECT id, is_active, kyc_status, branch_id, officer_id FROM clients WHERE id = ? AND tenant_id = ?",
      [clientId, tenantId],
    );
    const loans = await all(
      "SELECT id, status, principal FROM loans WHERE client_id = ? AND tenant_id = ? ORDER BY id DESC",
      [clientId, tenantId],
    );
    const pending = await get(
      "SELECT id FROM customer_loan_requests WHERE client_id = ? AND tenant_id = ? AND status = 'submitted' ORDER BY id DESC LIMIT 1",
      [clientId, tenantId],
    );

    const reasons: string[] = [];
    if (!client || Number(client["is_active"] || 0) !== 1) {
      reasons.push("Your account is not active. Please contact your branch.");
    }
    if (client && String(client["kyc_status"] || "").toLowerCase() !== "verified") {
      reasons.push("Your identity check (KYC) is not complete yet. Your loan officer can help.");
    }
    if (loans.some((loan) => String(loan["status"]) === "written_off")) {
      reasons.push("Please visit your branch to discuss your account.");
    }
    if (loans.some((loan) => OPEN_LOAN_STATUSES.includes(String(loan["status"])))) {
      reasons.push("You have a loan that is still running or waiting for approval.");
    }
    const closedLoans = loans.filter((loan) => String(loan["status"]) === "closed");
    if (closedLoans.length === 0) {
      reasons.push("Repeat loans are for customers who have fully repaid a previous loan.");
    }
    if (pending) {
      reasons.push("You already have a request waiting for review.");
    }

    const lastPrincipal = closedLoans.length > 0 ? toNumber(closedLoans[0]!["principal"]) : 0;
    const cap = Math.floor((lastPrincipal * REPEAT_LOAN_MULTIPLIER) / 100) * 100;

    const productRows = await all(
      `SELECT id, name, interest_rate, registration_fee, processing_fee, min_principal, max_principal, min_term_weeks, max_term_weeks
       FROM loan_products WHERE tenant_id = ? AND is_active = 1 ORDER BY name`,
      [tenantId],
    );
    const products = productRows
      .map((product) => {
        const maxAllowed = Math.min(cap, toNumber(product["max_principal"]));
        return {
          id: Number(product["id"]),
          name: String(product["name"] || ""),
          interestRate: toNumber(product["interest_rate"]),
          registrationFee: toNumber(product["registration_fee"]),
          processingFee: toNumber(product["processing_fee"]),
          minPrincipal: toNumber(product["min_principal"]),
          maxPrincipal: maxAllowed,
          minTermWeeks: Number(product["min_term_weeks"] || 1),
          maxTermWeeks: Number(product["max_term_weeks"] || 1),
        };
      })
      .filter((product) => product.maxPrincipal >= product.minPrincipal && product.maxPrincipal > 0);

    if (reasons.length === 0 && products.length === 0) {
      reasons.push("No loan product currently fits your limit. Please contact your loan officer.");
    }

    return {
      client,
      eligible: reasons.length === 0,
      reasons,
      lastPrincipal,
      maxPrincipal: cap,
      products,
      pendingRequestId: pending ? Number(pending["id"]) : null,
    };
  }

  function requestStage(status: string, loanStatus: string | null): string {
    if (status === "submitted") return "officer_review";
    if (status === "declined") return "declined";
    if (status === "cancelled") return "cancelled";
    switch (loanStatus) {
      case "pending_approval":
        return "manager_approval";
      case "approved":
        return "awaiting_disbursement";
      case "active":
      case "overdue":
      case "restructured":
      case "closed":
        return "disbursed";
      case "rejected":
        return "rejected";
      default:
        return "manager_approval";
    }
  }

  function mapRequest(row: Row) {
    const status = String(row["status"] || "");
    const loanStatus = row["loan_status"] == null ? null : String(row["loan_status"]);
    return {
      id: Number(row["id"]),
      clientId: Number(row["client_id"]),
      clientName: row["client_name"] == null ? null : String(row["client_name"]),
      clientPhone: row["client_phone"] == null ? null : String(row["client_phone"]),
      productId: row["product_id"] == null ? null : Number(row["product_id"]),
      productName: row["product_name"] == null ? null : String(row["product_name"]),
      requestedPrincipal: toNumber(row["requested_principal"]),
      requestedTermWeeks: Number(row["requested_term_weeks"] || 0),
      maxEligiblePrincipal: toNumber(row["max_eligible_principal"]),
      purpose: row["purpose"] == null ? null : String(row["purpose"]),
      status,
      stage: requestStage(status, loanStatus),
      reviewNote: row["review_note"] == null ? null : String(row["review_note"]),
      reviewedAt: toIso(row["reviewed_at"]),
      loanId: row["loan_id"] == null ? null : Number(row["loan_id"]),
      loanStatus,
      loanPrincipal: row["loan_principal"] == null ? null : toNumber(row["loan_principal"]),
      rejectionReason: row["rejection_reason"] == null ? null : String(row["rejection_reason"]),
      officerName: row["officer_name"] == null ? null : String(row["officer_name"]),
      createdAt: toIso(row["created_at"]),
    };
  }

  const REQUEST_SELECT = `
    SELECT r.*, c.full_name AS client_name, c.phone AS client_phone, p.name AS product_name,
           l.status AS loan_status, l.principal AS loan_principal, l.rejection_reason AS rejection_reason,
           u.full_name AS officer_name
    FROM customer_loan_requests r
    LEFT JOIN clients c ON c.id = r.client_id AND c.tenant_id = r.tenant_id
    LEFT JOIN loan_products p ON p.id = r.product_id AND p.tenant_id = r.tenant_id
    LEFT JOIN loans l ON l.id = r.loan_id AND l.tenant_id = r.tenant_id
    LEFT JOIN users u ON u.id = r.officer_id AND u.tenant_id = r.tenant_id`;

  // ── Staff: invite a client to the app ─────────────────────────────────────

  async function assertClientInStaffScope(user: Record<string, unknown>, client: Row): Promise<string | null> {
    const role = roleOf(user);
    if (role === "loan_officer") {
      const me = Number(user["sub"]);
      if (Number(client["officer_id"] || 0) !== me && Number(client["created_by_user_id"] || 0) !== me) {
        return "This client is not assigned to you";
      }
      return null;
    }
    const scope = await hierarchyService.resolveHierarchyScope(user);
    if (!hierarchyService.isBranchInScope(scope, client["branch_id"])) {
      return "This client is outside your branch scope";
    }
    return null;
  }

  app.post("/api/clients/:id/app-invite", authenticate, authorize(...INVITE_ROLES), async (req, res, next) => {
    try {
      const clientId = parsePositiveId(req.params["id"]);
      if (!clientId) {
        res.status(400).json({ message: "Invalid client id" });
        return;
      }
      const tenantId = getCurrentTenantId();
      const user = (req as CustomerRequest).user || {};
      const client = await get(
        "SELECT id, full_name, phone, is_active, branch_id, officer_id, created_by_user_id FROM clients WHERE id = ? AND tenant_id = ?",
        [clientId, tenantId],
      );
      if (!client) {
        res.status(404).json({ message: "Client not found" });
        return;
      }
      const scopeProblem = await assertClientInStaffScope(user, client);
      if (scopeProblem) {
        res.status(403).json({ message: scopeProblem });
        return;
      }
      if (Number(client["is_active"] || 0) !== 1) {
        res.status(409).json({ message: "Client is inactive" });
        return;
      }
      const phone = normalizeKenyanPhone(client["phone"]);
      if (!/^254\d{9}$/.test(phone)) {
        res.status(409).json({ message: "Client needs a valid Kenyan phone number before they can use the app" });
        return;
      }
      const phoneOwner = await get(
        "SELECT client_id FROM client_app_accounts WHERE tenant_id = ? AND phone = ?",
        [tenantId, phone],
      );
      if (phoneOwner && Number(phoneOwner["client_id"]) !== clientId) {
        res.status(409).json({ message: "This phone number is already linked to another client's app account" });
        return;
      }

      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
      const codeHash = await bcrypt.hash(code, HASH_ROUNDS);
      const expiresAt = new Date(Date.now() + ACTIVATION_CODE_TTL_MS).toISOString();
      const now = nowIso();
      const existing = await get(
        "SELECT id FROM client_app_accounts WHERE tenant_id = ? AND client_id = ?",
        [tenantId, clientId],
      );
      if (existing) {
        await run(
          `UPDATE client_app_accounts
           SET phone = ?, activation_code_hash = ?, activation_expires_at = ?, failed_attempts = 0, locked_until = NULL,
               invited_by_user_id = ?, updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
          [phone, codeHash, expiresAt, Number(user["sub"]), now, Number(existing["id"]), tenantId],
        );
      } else {
        await run(
          `INSERT INTO client_app_accounts
             (tenant_id, client_id, phone, status, activation_code_hash, activation_expires_at, failed_attempts,
              token_version, invited_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, 'invited', ?, ?, 0, 0, ?, ?, ?)`,
          [tenantId, clientId, phone, codeHash, expiresAt, Number(user["sub"]), now, now],
        );
      }
      await writeAuditLog({
        userId: Number(user["sub"]),
        action: "client.app_invite.issued",
        targetType: "client",
        targetId: clientId,
        details: JSON.stringify({ expiresAt }),
        ipAddress: req.ip ?? null,
      });
      res.status(201).json({
        code,
        expiresAt,
        phone: maskPhone(phone),
        message: "Give this code to the client. It works once and expires in 24 hours.",
      });
    } catch (error) {
      next(error);
    }
  });

  // ── Customer: sign-in ──────────────────────────────────────────────────────

  app.post("/api/customer/auth/activate", authLimiter, async (req, res, next) => {
    try {
      const parsed = activateSchema.safeParse(req.body || {});
      if (!parsed.success) {
        sendValidationError(res, parsed.error);
        return;
      }
      const { code, pin } = parsed.data;
      if (isWeakPin(pin)) {
        res.status(400).json({ message: "Choose a PIN that is harder to guess" });
        return;
      }
      const tenantId = getCurrentTenantId();
      const phone = normalizeKenyanPhone(parsed.data.phone);
      const account = await get(
        "SELECT * FROM client_app_accounts WHERE tenant_id = ? AND phone = ?",
        [tenantId, phone],
      );
      const genericFailure = "That phone number and code do not match. Ask your loan officer for a new code.";
      if (!account || !account["activation_code_hash"]) {
        res.status(400).json({ message: genericFailure });
        return;
      }
      if (isLocked(account)) {
        res.status(423).json({ message: `Too many attempts. Try again in ${LOCK_MINUTES} minutes.` });
        return;
      }
      const expiresAt = toIso(account["activation_expires_at"]);
      if (!expiresAt || Date.parse(expiresAt) < Date.now()) {
        res.status(400).json({ message: "This code has expired. Ask your loan officer for a new one." });
        return;
      }
      const matches = await bcrypt.compare(code, String(account["activation_code_hash"]));
      if (!matches) {
        await registerFailedAttempt(account);
        res.status(400).json({ message: genericFailure });
        return;
      }
      const client = await get(
        "SELECT is_active FROM clients WHERE id = ? AND tenant_id = ?",
        [Number(account["client_id"]), tenantId],
      );
      if (!client || Number(client["is_active"] || 0) !== 1) {
        res.status(403).json({ message: "Your account is not active. Please contact your branch." });
        return;
      }
      const pinHash = await bcrypt.hash(pin, HASH_ROUNDS);
      const now = nowIso();
      const tokenVersion = Number(account["token_version"] || 0) + 1;
      await run(
        `UPDATE client_app_accounts
         SET pin_hash = ?, status = 'active', activation_code_hash = NULL, activation_expires_at = NULL,
             failed_attempts = 0, locked_until = NULL, token_version = ?, activated_at = ?, last_login_at = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [pinHash, tokenVersion, now, now, now, Number(account["id"]), tenantId],
      );
      await writeAuditLog({
        userId: null,
        action: "customer.app.activated",
        targetType: "client",
        targetId: Number(account["client_id"]),
        details: null,
        ipAddress: req.ip ?? null,
      });
      res.status(200).json({
        token: issueToken({ ...account, token_version: tokenVersion }),
        expiresInSeconds: TOKEN_TTL_SECONDS,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer/auth/login", authLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body || {});
      if (!parsed.success) {
        sendValidationError(res, parsed.error);
        return;
      }
      const tenantId = getCurrentTenantId();
      const phone = normalizeKenyanPhone(parsed.data.phone);
      const account = await get(
        "SELECT * FROM client_app_accounts WHERE tenant_id = ? AND phone = ?",
        [tenantId, phone],
      );
      const genericFailure = "Wrong phone number or PIN";
      if (!account || String(account["status"]) !== "active" || !account["pin_hash"]) {
        res.status(401).json({ message: genericFailure });
        return;
      }
      if (isLocked(account)) {
        res.status(423).json({ message: `Too many attempts. Try again in ${LOCK_MINUTES} minutes.` });
        return;
      }
      const matches = await bcrypt.compare(parsed.data.pin, String(account["pin_hash"]));
      if (!matches) {
        await registerFailedAttempt(account);
        res.status(401).json({ message: genericFailure });
        return;
      }
      const client = await get(
        "SELECT is_active FROM clients WHERE id = ? AND tenant_id = ?",
        [Number(account["client_id"]), tenantId],
      );
      if (!client || Number(client["is_active"] || 0) !== 1) {
        res.status(403).json({ message: "Your account is not active. Please contact your branch." });
        return;
      }
      await run(
        "UPDATE client_app_accounts SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
        [nowIso(), nowIso(), Number(account["id"]), tenantId],
      );
      res.status(200).json({ token: issueToken(account), expiresInSeconds: TOKEN_TTL_SECONDS });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer/auth/logout", customerAuthenticate, async (req, res, next) => {
    try {
      const { accountId } = customerOf(req);
      await run(
        "UPDATE client_app_accounts SET token_version = token_version + 1, updated_at = ? WHERE id = ? AND tenant_id = ?",
        [nowIso(), accountId, getCurrentTenantId()],
      );
      res.status(200).json({ message: "Signed out" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer/auth/change-pin", authLimiter, customerAuthenticate, async (req, res, next) => {
    try {
      const parsed = changePinSchema.safeParse(req.body || {});
      if (!parsed.success) {
        sendValidationError(res, parsed.error);
        return;
      }
      if (isWeakPin(parsed.data.newPin)) {
        res.status(400).json({ message: "Choose a PIN that is harder to guess" });
        return;
      }
      const { accountId } = customerOf(req);
      const tenantId = getCurrentTenantId();
      const account = await get("SELECT * FROM client_app_accounts WHERE id = ? AND tenant_id = ?", [accountId, tenantId]);
      if (!account || !account["pin_hash"]) {
        res.status(401).json({ message: "Please sign in again" });
        return;
      }
      if (!(await bcrypt.compare(parsed.data.currentPin, String(account["pin_hash"])))) {
        await registerFailedAttempt(account);
        res.status(400).json({ message: "Your current PIN is wrong" });
        return;
      }
      const tokenVersion = Number(account["token_version"] || 0) + 1;
      await run(
        "UPDATE client_app_accounts SET pin_hash = ?, token_version = ?, failed_attempts = 0, updated_at = ? WHERE id = ? AND tenant_id = ?",
        [await bcrypt.hash(parsed.data.newPin, HASH_ROUNDS), tokenVersion, nowIso(), accountId, tenantId],
      );
      await writeAuditLog({
        userId: null,
        action: "customer.app.pin_changed",
        targetType: "client",
        targetId: Number(account["client_id"]),
        details: null,
        ipAddress: req.ip ?? null,
      });
      res.status(200).json({
        message: "PIN changed",
        token: issueToken({ ...account, token_version: tokenVersion }),
        expiresInSeconds: TOKEN_TTL_SECONDS,
      });
    } catch (error) {
      next(error);
    }
  });

  // ── Customer: profile and loans ────────────────────────────────────────────

  app.get("/api/customer/me", customerAuthenticate, async (req, res, next) => {
    try {
      const { clientId } = customerOf(req);
      const tenantId = getCurrentTenantId();
      const row = await get(
        `SELECT c.id, c.full_name, c.phone, c.national_id, c.kyc_status, c.created_at,
                b.name AS branch_name, b.contact_phone AS branch_phone, u.full_name AS officer_name
         FROM clients c
         LEFT JOIN branches b ON b.id = c.branch_id AND b.tenant_id = c.tenant_id
         LEFT JOIN users u ON u.id = c.officer_id AND u.tenant_id = c.tenant_id
         WHERE c.id = ? AND c.tenant_id = ?`,
        [clientId, tenantId],
      );
      if (!row) {
        res.status(404).json({ message: "Profile not found" });
        return;
      }
      const nationalId = row["national_id"] == null ? null : String(row["national_id"]);
      res.status(200).json({
        id: Number(row["id"]),
        fullName: String(row["full_name"] || ""),
        phone: row["phone"] == null ? null : normalizeKenyanPhone(row["phone"]),
        nationalIdMasked: nationalId && nationalId.length > 3 ? `${"*".repeat(nationalId.length - 3)}${nationalId.slice(-3)}` : nationalId,
        kycStatus: String(row["kyc_status"] || "pending"),
        branchName: row["branch_name"] == null ? null : String(row["branch_name"]),
        branchPhone: row["branch_phone"] == null ? null : String(row["branch_phone"]),
        officerName: row["officer_name"] == null ? null : String(row["officer_name"]),
        memberSince: toIso(row["created_at"]),
      });
    } catch (error) {
      next(error);
    }
  });

  async function loadInstallmentSummary(loanIds: number[]) {
    const byLoan = new Map<number, { nextDueDate: string | null; nextDueAmount: number; overdueAmount: number; paid: number; total: number }>();
    if (loanIds.length === 0) return byLoan;
    const rows = await all(
      `SELECT loan_id, due_date, amount_due, amount_paid, status
       FROM loan_installments WHERE tenant_id = ? AND loan_id IN (${loanIds.map(() => "?").join(", ")})
       ORDER BY loan_id, installment_number`,
      [getCurrentTenantId(), ...loanIds],
    );
    for (const row of rows) {
      const loanId = Number(row["loan_id"]);
      const entry = byLoan.get(loanId) || { nextDueDate: null, nextDueAmount: 0, overdueAmount: 0, paid: 0, total: 0 };
      const status = String(row["status"] || "");
      const remaining = Math.max(0, toNumber(row["amount_due"]) - toNumber(row["amount_paid"]));
      entry.total += 1;
      if (status === "paid") entry.paid += 1;
      if (status === "overdue") entry.overdueAmount += remaining;
      if (status !== "paid" && !entry.nextDueDate) {
        entry.nextDueDate = toIso(row["due_date"]);
        entry.nextDueAmount = remaining;
      }
      byLoan.set(loanId, entry);
    }
    return byLoan;
  }

  function mapLoan(row: Row, summary?: { nextDueDate: string | null; nextDueAmount: number; overdueAmount: number; paid: number; total: number }) {
    return {
      id: Number(row["id"]),
      status: String(row["status"] || ""),
      productName: row["product_name"] == null ? null : String(row["product_name"]),
      principal: toNumber(row["principal"]),
      expectedTotal: toNumber(row["expected_total"]),
      repaidTotal: toNumber(row["repaid_total"]),
      balance: toNumber(row["balance"]),
      termWeeks: row["term_weeks"] == null ? null : Number(row["term_weeks"]),
      interestRate: toNumber(row["interest_rate"]),
      purpose: row["purpose"] == null ? null : String(row["purpose"]),
      disbursedAt: toIso(row["disbursed_at"]),
      createdAt: toIso(row["created_at"]),
      nextDueDate: summary?.nextDueDate ?? null,
      nextDueAmount: summary?.nextDueAmount ?? 0,
      overdueAmount: summary?.overdueAmount ?? 0,
      paidInstallments: summary?.paid ?? 0,
      totalInstallments: summary?.total ?? 0,
    };
  }

  const LOAN_SELECT = `
    SELECT l.id, l.status, l.principal, l.expected_total, l.repaid_total, l.balance, l.term_weeks, l.interest_rate,
           l.purpose, l.disbursed_at, l.created_at, p.name AS product_name
    FROM loans l
    LEFT JOIN loan_products p ON p.id = l.product_id AND p.tenant_id = l.tenant_id`;

  app.get("/api/customer/loans", customerAuthenticate, async (req, res, next) => {
    try {
      const { clientId } = customerOf(req);
      const rows = await all(
        `${LOAN_SELECT} WHERE l.client_id = ? AND l.tenant_id = ? ORDER BY l.id DESC LIMIT 100`,
        [clientId, getCurrentTenantId()],
      );
      const summaries = await loadInstallmentSummary(rows.map((row) => Number(row["id"])));
      res.status(200).json({ data: rows.map((row) => mapLoan(row, summaries.get(Number(row["id"])))) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/customer/loans/:id", customerAuthenticate, async (req, res, next) => {
    try {
      const { clientId } = customerOf(req);
      const loanId = parsePositiveId(req.params["id"]);
      const tenantId = getCurrentTenantId();
      const row = loanId
        ? await get(`${LOAN_SELECT} WHERE l.id = ? AND l.client_id = ? AND l.tenant_id = ?`, [loanId, clientId, tenantId])
        : null;
      if (!row || !loanId) {
        res.status(404).json({ message: "Loan not found" });
        return;
      }
      const [summaries, installments, repayments] = await Promise.all([
        loadInstallmentSummary([loanId]),
        all(
          `SELECT installment_number, due_date, amount_due, amount_paid, penalty_amount_accrued, status, paid_at
           FROM loan_installments WHERE loan_id = ? AND tenant_id = ? ORDER BY installment_number`,
          [loanId, tenantId],
        ),
        all(
          `SELECT id, amount, paid_at, payment_channel, external_receipt
           FROM repayments WHERE loan_id = ? AND tenant_id = ? ORDER BY paid_at DESC, id DESC LIMIT 200`,
          [loanId, tenantId],
        ),
      ]);
      res.status(200).json({
        loan: mapLoan(row, summaries.get(loanId)),
        installments: installments.map((item) => ({
          number: Number(item["installment_number"]),
          dueDate: toIso(item["due_date"]),
          amountDue: toNumber(item["amount_due"]),
          amountPaid: toNumber(item["amount_paid"]),
          penalty: toNumber(item["penalty_amount_accrued"]),
          status: String(item["status"] || ""),
          paidAt: toIso(item["paid_at"]),
        })),
        repayments: repayments.map((item) => ({
          id: Number(item["id"]),
          amount: toNumber(item["amount"]),
          paidAt: toIso(item["paid_at"]),
          channel: item["payment_channel"] == null ? null : String(item["payment_channel"]),
          receipt: item["external_receipt"] == null ? null : String(item["external_receipt"]),
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  // ── Customer: repeat-loan requests ─────────────────────────────────────────

  app.get("/api/customer/eligibility", customerAuthenticate, async (req, res, next) => {
    try {
      const { clientId } = customerOf(req);
      const result = await computeEligibility(clientId);
      res.status(200).json({
        eligible: result.eligible,
        reasons: result.reasons,
        lastPrincipal: result.lastPrincipal,
        maxPrincipal: result.maxPrincipal,
        products: result.eligible ? result.products : [],
        pendingRequestId: result.pendingRequestId,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/customer/loan-requests", customerAuthenticate, async (req, res, next) => {
    try {
      const { clientId } = customerOf(req);
      const rows = await all(
        `${REQUEST_SELECT} WHERE r.client_id = ? AND r.tenant_id = ? ORDER BY r.id DESC LIMIT 50`,
        [clientId, getCurrentTenantId()],
      );
      res.status(200).json({ data: rows.map(mapRequest) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer/loan-requests", customerAuthenticate, async (req, res, next) => {
    try {
      const parsed = loanRequestSchema.safeParse(req.body || {});
      if (!parsed.success) {
        sendValidationError(res, parsed.error);
        return;
      }
      const { clientId } = customerOf(req);
      const tenantId = getCurrentTenantId();
      const eligibility = await computeEligibility(clientId);
      if (!eligibility.eligible) {
        res.status(409).json({ message: eligibility.reasons[0] || "You cannot request a loan right now", reasons: eligibility.reasons });
        return;
      }
      const product = eligibility.products.find((item) => item.id === parsed.data.productId);
      if (!product) {
        res.status(400).json({ message: "Choose one of the loan products shown in the app" });
        return;
      }
      const { principal, termWeeks, purpose } = parsed.data;
      if (principal < product.minPrincipal || principal > product.maxPrincipal) {
        res.status(400).json({
          message: `Amount must be between KES ${product.minPrincipal.toLocaleString("en-KE")} and KES ${product.maxPrincipal.toLocaleString("en-KE")}`,
        });
        return;
      }
      if (termWeeks < product.minTermWeeks || termWeeks > product.maxTermWeeks) {
        res.status(400).json({ message: `Term must be between ${product.minTermWeeks} and ${product.maxTermWeeks} weeks` });
        return;
      }
      const now = nowIso();
      const client = eligibility.client!;
      const result = await run(
        `INSERT INTO customer_loan_requests
           (tenant_id, client_id, branch_id, officer_id, product_id, requested_principal, requested_term_weeks,
            max_eligible_principal, purpose, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?)`,
        [
          tenantId, clientId, client["branch_id"] ?? null, client["officer_id"] ?? null, product.id,
          principal, termWeeks, product.maxPrincipal, purpose, now, now,
        ],
      ) as { lastID?: number };
      const requestId = Number(result?.lastID || 0);
      await writeAuditLog({
        userId: null,
        action: "customer.loan_request.submitted",
        targetType: "customer_loan_request",
        targetId: requestId || null,
        details: JSON.stringify({ clientId, productId: product.id, principal, termWeeks }),
        ipAddress: req.ip ?? null,
      });
      const row = requestId
        ? await get(`${REQUEST_SELECT} WHERE r.id = ? AND r.tenant_id = ?`, [requestId, tenantId])
        : null;
      res.status(201).json(row ? mapRequest(row) : { id: requestId, status: "submitted", stage: "officer_review" });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer/loan-requests/:id/cancel", customerAuthenticate, async (req, res, next) => {
    try {
      const { clientId } = customerOf(req);
      const requestId = parsePositiveId(req.params["id"]);
      const tenantId = getCurrentTenantId();
      const row = requestId
        ? await get("SELECT id, status FROM customer_loan_requests WHERE id = ? AND client_id = ? AND tenant_id = ?", [requestId, clientId, tenantId])
        : null;
      if (!row) {
        res.status(404).json({ message: "Request not found" });
        return;
      }
      if (String(row["status"]) !== "submitted") {
        res.status(409).json({ message: "This request has already been reviewed and can no longer be cancelled" });
        return;
      }
      await run(
        "UPDATE customer_loan_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND tenant_id = ? AND status = 'submitted'",
        [nowIso(), requestId, tenantId],
      );
      await writeAuditLog({
        userId: null,
        action: "customer.loan_request.cancelled",
        targetType: "customer_loan_request",
        targetId: requestId,
        details: JSON.stringify({ clientId }),
        ipAddress: req.ip ?? null,
      });
      res.status(200).json({ message: "Request cancelled" });
    } catch (error) {
      next(error);
    }
  });

  // ── Staff: review customer requests ────────────────────────────────────────

  async function loadRequestForStaff(req: Request, res: Response): Promise<Row | null> {
    const requestId = parsePositiveId(req.params["id"]);
    if (!requestId) {
      res.status(400).json({ message: "Invalid request id" });
      return null;
    }
    const row = await get(`${REQUEST_SELECT} WHERE r.id = ? AND r.tenant_id = ?`, [requestId, getCurrentTenantId()]);
    if (!row) {
      res.status(404).json({ message: "Request not found" });
      return null;
    }
    const user = (req as CustomerRequest).user || {};
    const role = roleOf(user);
    if (role === "loan_officer") {
      const client = await get("SELECT officer_id FROM clients WHERE id = ? AND tenant_id = ?", [Number(row["client_id"]), getCurrentTenantId()]);
      if (!client || Number(client["officer_id"] || 0) !== Number(user["sub"])) {
        res.status(403).json({ message: "Only the officer in charge of this client can review this request" });
        return null;
      }
    } else if (role !== "admin") {
      const scope = await hierarchyService.resolveHierarchyScope(user);
      if (!hierarchyService.isBranchInScope(scope, row["branch_id"])) {
        res.status(403).json({ message: "This request is outside your branch scope" });
        return null;
      }
    }
    if (String(row["status"]) !== "submitted") {
      res.status(409).json({ message: `This request is already ${String(row["status"])}` });
      return null;
    }
    return row;
  }

  app.get("/api/customer-loan-requests", authenticate, authorize(...REVIEW_LIST_ROLES), async (req, res, next) => {
    try {
      const user = (req as CustomerRequest).user || {};
      const status = String(req.query["status"] || "submitted").trim().toLowerCase();
      const allowedStatuses = ["submitted", "recommended", "declined", "cancelled", "all"];
      if (!allowedStatuses.includes(status)) {
        res.status(400).json({ message: "Invalid status filter" });
        return;
      }
      const conditions = ["r.tenant_id = ?"];
      const params: unknown[] = [getCurrentTenantId()];
      if (status !== "all") {
        conditions.push("r.status = ?");
        params.push(status);
      }
      if (roleOf(user) === "loan_officer") {
        conditions.push("c.officer_id = ?");
        params.push(Number(user["sub"]));
      } else {
        const scope = await hierarchyService.resolveHierarchyScope(user);
        const scopeCondition = hierarchyService.buildScopeCondition(scope, "r.branch_id");
        if (scopeCondition.sql) {
          conditions.push(scopeCondition.sql);
          params.push(...scopeCondition.params);
        }
      }
      const rows = await all(
        `${REQUEST_SELECT} WHERE ${conditions.join(" AND ")} ORDER BY r.id DESC LIMIT 200`,
        params,
      );
      res.status(200).json({ data: rows.map(mapRequest) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer-loan-requests/:id/recommend", authenticate, authorize(...RECOMMEND_ROLES), async (req, res, next) => {
    try {
      const parsed = recommendSchema.safeParse(req.body || {});
      if (!parsed.success) {
        sendValidationError(res, parsed.error);
        return;
      }
      const row = await loadRequestForStaff(req, res);
      if (!row) return;
      const loanService = deps.serviceRegistry?.loan?.loanService;
      if (!loanService) {
        res.status(503).json({ message: "Loan service unavailable" });
        return;
      }
      const principal = parsed.data.principal ?? toNumber(row["requested_principal"]);
      const termWeeks = parsed.data.termWeeks ?? Number(row["requested_term_weeks"]);
      if (principal > toNumber(row["max_eligible_principal"])) {
        res.status(400).json({ message: "The amount cannot exceed the customer's repeat-loan limit" });
        return;
      }
      const user = (req as CustomerRequest).user || {};
      let createdLoan: Row | null | undefined;
      try {
        createdLoan = await loanService.createLoan({
          payload: {
            clientId: Number(row["client_id"]),
            principal,
            termWeeks,
            productId: row["product_id"] == null ? undefined : Number(row["product_id"]),
            purpose: row["purpose"] == null ? null : String(row["purpose"]),
          },
          user,
          ipAddress: req.ip ?? null,
        });
      } catch (error) {
        const status = getDomainErrorHttpStatus(error);
        if (status) {
          res.status(status).json({ message: error instanceof Error ? error.message : "Loan could not be created" });
          return;
        }
        throw error;
      }
      const loanId = Number(createdLoan?.["id"] || 0);
      const now = nowIso();
      const tenantId = getCurrentTenantId();
      await run(
        `UPDATE customer_loan_requests
         SET status = 'recommended', loan_id = ?, reviewed_by_user_id = ?, review_note = ?, reviewed_at = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
        [loanId || null, Number(user["sub"]), parsed.data.note ?? null, now, now, Number(row["id"]), tenantId],
      );
      await writeAuditLog({
        userId: Number(user["sub"]),
        action: "customer.loan_request.recommended",
        targetType: "customer_loan_request",
        targetId: Number(row["id"]),
        details: JSON.stringify({ loanId, principal, termWeeks }),
        ipAddress: req.ip ?? null,
      });
      const updated = await get(`${REQUEST_SELECT} WHERE r.id = ? AND r.tenant_id = ?`, [Number(row["id"]), tenantId]);
      res.status(200).json({
        message: "Recommended. The loan is now waiting for branch manager approval.",
        request: updated ? mapRequest(updated) : null,
        loanId,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/customer-loan-requests/:id/decline", authenticate, authorize(...DECLINE_ROLES), async (req, res, next) => {
    try {
      const parsed = declineSchema.safeParse(req.body || {});
      if (!parsed.success) {
        sendValidationError(res, parsed.error);
        return;
      }
      const row = await loadRequestForStaff(req, res);
      if (!row) return;
      const user = (req as CustomerRequest).user || {};
      const now = nowIso();
      await run(
        `UPDATE customer_loan_requests
         SET status = 'declined', reviewed_by_user_id = ?, review_note = ?, reviewed_at = ?, updated_at = ?
         WHERE id = ? AND tenant_id = ? AND status = 'submitted'`,
        [Number(user["sub"]), parsed.data.note, now, now, Number(row["id"]), getCurrentTenantId()],
      );
      await writeAuditLog({
        userId: Number(user["sub"]),
        action: "customer.loan_request.declined",
        targetType: "customer_loan_request",
        targetId: Number(row["id"]),
        details: JSON.stringify({ note: parsed.data.note }),
        ipAddress: req.ip ?? null,
      });
      res.status(200).json({ message: "Request declined" });
    } catch (error) {
      next(error);
    }
  });
}

export { registerCustomerAppRoutes };
export type { CustomerAppRouteDeps };
