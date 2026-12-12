/**
 * Client identity corrections (maker-checker).
 *
 * Business decisions (user, 2026-12-12):
 *  - Loan officers, branch managers and admins may REQUEST a correction of a client's
 *    National ID, phone number (the M-Pesa "AccountNo" in reports) or KRA PIN.
 *  - Only an ADMIN who did not make the request may APPROVE or reject it.
 *  - KYC status is left as it is after an approved correction.
 *  - Loan account numbers (loans.external_reference, used for M-Pesa matching) are
 *    not editable through this flow.
 *
 * Every request keeps the old and new values (changes_json) and an audit-log entry
 * is written for each step, so the change history is never lost.
 */
import type { AuthSessionUser } from "../types/auth.js";
import { normalizeKenyanPhone } from "../utils/helpers.js";
import { getCurrentTenantId } from "../utils/tenantStore.js";
import { normalizeNationalId } from "./client/clientValidation.js";

type UserLike = AuthSessionUser & Record<string, unknown>;
type Row = Record<string, any>;
type DbGet = (sql: string, params?: unknown[]) => Promise<Row | null | undefined>;
type DbAll = (sql: string, params?: unknown[]) => Promise<Row[]>;
type DbRun = (sql: string, params?: unknown[]) => Promise<{ lastID?: number; changes?: number }>;
type Tx = { get: DbGet; all: DbAll; run: DbRun };
type Result = { status: number; body: Record<string, unknown> };

export type IdentityField = "nationalId" | "phone" | "kraPin";
export type IdentityChange = { field: IdentityField; from: string | null; to: string };

const FIELD_COLUMNS: Record<IdentityField, "national_id" | "phone" | "kra_pin"> = {
  nationalId: "national_id",
  phone: "phone",
  kraPin: "kra_pin",
};
const FIELD_LABELS: Record<IdentityField, string> = {
  nationalId: "National ID",
  phone: "Phone number",
  kraPin: "KRA PIN",
};
const KRA_PIN_PATTERN = /^[A-Z][0-9]{9}[A-Z]$/;
const REQUEST_STATUSES = new Set(["pending", "approved", "rejected", "cancelled"]);

class IdentityChangeConflict extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export interface ClientIdentityChangeServiceDeps {
  get: DbGet;
  all: DbAll;
  run: DbRun;
  executeTransaction: (callback: (tx: Tx) => Promise<unknown> | unknown) => Promise<unknown>;
  writeAuditLog: (payload: Record<string, any>) => Promise<void> | void;
  hierarchyService: {
    resolveHierarchyScope: (user: any) => Promise<any>;
    isBranchInScope: (scope: any, branchId: unknown) => boolean;
  };
  resolveClientScopeClient: (clientId: number, user: UserLike) => Promise<{ status: number; body?: any; client?: Row }>;
  invalidateReportCaches?: () => Promise<void>;
  onClientIdentityChanged?: (clientId: number) => Promise<void>;
}

function nowIso() {
  return new Date().toISOString();
}

function getUserRoles(user: UserLike | null | undefined): string[] {
  const roles = [String(user?.role || "")];
  if (Array.isArray(user?.roles)) {
    roles.push(...user.roles.map((role) => String(role || "")));
  }
  return roles.map((role) => role.trim().toLowerCase()).filter(Boolean);
}

function isAdmin(user: UserLike | null | undefined) {
  return getUserRoles(user).includes("admin");
}

function isLoanOfficerOnly(user: UserLike | null | undefined) {
  const roles = getUserRoles(user);
  return roles.includes("loan_officer") && !roles.some((role) => ["admin", "operations_manager", "branch_manager"].includes(role));
}

function userId(user: UserLike | null | undefined): number {
  const id = Number(user?.sub);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/** Comparable form of a stored or requested value, per field. */
function comparable(field: IdentityField, value: unknown): string {
  if (value == null) return "";
  if (field === "nationalId") return normalizeNationalId(value);
  if (field === "phone") return normalizeKenyanPhone(String(value)).replace(/\D+/g, "");
  return String(value).trim().toUpperCase();
}

/** Value to store, per field. Returns an error message when the value is not valid. */
function canonical(field: IdentityField, value: unknown): { value?: string; error?: string } {
  const raw = String(value ?? "").trim();
  if (field === "nationalId") {
    if (raw.length < 4 || raw.length > 50) return { error: "National ID must be 4 to 50 characters" };
    return { value: raw };
  }
  if (field === "phone") {
    const normalized = normalizeKenyanPhone(raw);
    const digits = normalized.replace(/\D+/g, "");
    if (digits.length < 9 || digits.length > 15) return { error: "Phone number is not valid" };
    return { value: normalized };
  }
  const pin = raw.toUpperCase();
  if (!KRA_PIN_PATTERN.test(pin)) return { error: "KRA PIN must match format A123456789B" };
  return { value: pin };
}

function parseChanges(value: unknown): IdentityChange[] {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed as IdentityChange[] : [];
  } catch {
    return [];
  }
}

function serialize(row: Row | null | undefined) {
  if (!row) return null;
  return {
    id: Number(row.id),
    clientId: Number(row.client_id),
    clientName: row.client_name ?? null,
    branchId: row.branch_id == null ? null : Number(row.branch_id),
    branchName: row.branch_name ?? null,
    status: String(row.status || "pending"),
    changes: parseChanges(row.changes_json),
    reason: row.reason,
    evidenceUrl: row.evidence_url ?? null,
    requestedByUserId: Number(row.requested_by_user_id),
    requestedByName: row.requested_by_name ?? null,
    reviewedByUserId: row.reviewed_by_user_id == null ? null : Number(row.reviewed_by_user_id),
    reviewedByName: row.reviewed_by_name ?? null,
    reviewNote: row.review_note ?? null,
    requestedAt: row.requested_at,
    reviewedAt: row.reviewed_at ?? null,
    appliedAt: row.applied_at ?? null,
  };
}

const SELECT_REQUEST = `
  SELECT
    r.*,
    c.full_name AS client_name,
    c.officer_id AS client_officer_id,
    c.created_by_user_id AS client_created_by_user_id,
    b.name AS branch_name,
    requester.full_name AS requested_by_name,
    reviewer.full_name AS reviewed_by_name
  FROM client_identity_change_requests r
  INNER JOIN clients c ON c.id = r.client_id AND c.tenant_id = r.tenant_id
  LEFT JOIN branches b ON b.id = r.branch_id AND b.tenant_id = r.tenant_id
  LEFT JOIN users requester ON requester.id = r.requested_by_user_id AND requester.tenant_id = r.tenant_id
  LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by_user_id AND reviewer.tenant_id = r.tenant_id
`;

export function createClientIdentityChangeService(deps: ClientIdentityChangeServiceDeps) {
  const {
    get,
    all,
    executeTransaction,
    writeAuditLog,
    hierarchyService,
    resolveClientScopeClient,
    invalidateReportCaches = async () => {},
    onClientIdentityChanged,
  } = deps;

  async function loadRequest(requestId: number) {
    return get(`${SELECT_REQUEST} WHERE r.id = ? AND r.tenant_id = ? LIMIT 1`, [requestId, getCurrentTenantId()]);
  }

  async function findDuplicateNationalId(queryGet: DbGet, nationalId: string, excludeClientId: number) {
    return queryGet(
      `
        SELECT id, full_name FROM clients
        WHERE tenant_id = ? AND id != ? AND national_id IS NOT NULL
          AND LOWER(REPLACE(REPLACE(TRIM(national_id), ' ', ''), '-', '')) = ?
        LIMIT 1
      `,
      [getCurrentTenantId(), excludeClientId, normalizeNationalId(nationalId)],
    );
  }

  async function findPhoneMatches(phone: string, excludeClientId: number) {
    const digits = comparable("phone", phone);
    const suffix = digits.slice(-9);
    if (suffix.length < 9) return [];
    const rows = await all(
      `SELECT id, full_name, phone FROM clients WHERE tenant_id = ? AND id != ? AND phone IS NOT NULL AND phone LIKE ? LIMIT 20`,
      [getCurrentTenantId(), excludeClientId, `%${suffix}`],
    );
    return rows.filter((row) => comparable("phone", row.phone) === digits);
  }

  async function createRequest(clientId: number, payload: Row, user: UserLike, ipAddress: string): Promise<Result> {
    const resolved = await resolveClientScopeClient(clientId, user);
    if (resolved.status !== 200 || !resolved.client) {
      return { status: resolved.status, body: resolved.body };
    }
    const client = resolved.client;

    const changes: IdentityChange[] = [];
    for (const field of Object.keys(FIELD_COLUMNS) as IdentityField[]) {
      if (payload[field] === undefined || payload[field] === null || payload[field] === "") continue;
      const next = canonical(field, payload[field]);
      if (next.error || !next.value) {
        return { status: 400, body: { message: next.error || `${FIELD_LABELS[field]} is not valid`, field } };
      }
      const current = client[FIELD_COLUMNS[field]] ?? null;
      if (comparable(field, current) === comparable(field, next.value)) continue;
      changes.push({ field, from: current == null ? null : String(current), to: next.value });
    }
    if (changes.length === 0) {
      return { status: 400, body: { message: "The new values match the current client record; nothing to correct" } };
    }

    const nationalIdChange = changes.find((change) => change.field === "nationalId");
    if (nationalIdChange) {
      const duplicate = await findDuplicateNationalId(get, nationalIdChange.to, clientId);
      if (duplicate) {
        return { status: 409, body: { message: "Another client already has this national ID", duplicateClientId: Number(duplicate.id) } };
      }
    }

    const warnings: string[] = [];
    const phoneChange = changes.find((change) => change.field === "phone");
    if (phoneChange) {
      const matches = await findPhoneMatches(phoneChange.to, clientId);
      if (matches.length > 0) {
        warnings.push(`This phone number is also on ${matches.length} other client record(s): ${matches.map((row) => `#${row.id}`).join(", ")}`);
      }
    }

    const tenantId = getCurrentTenantId();
    const at = nowIso();
    let requestId = 0;
    try {
      await executeTransaction(async (tx) => {
        const open = await tx.get(
          "SELECT id FROM client_identity_change_requests WHERE tenant_id = ? AND client_id = ? AND status = 'pending' LIMIT 1",
          [tenantId, clientId],
        );
        if (open) {
          throw new IdentityChangeConflict(409, "This client already has a pending identity correction. Wait for it to be reviewed or cancel it first.", { pendingRequestId: Number(open.id) });
        }
        const inserted = await tx.run(
          `
            INSERT INTO client_identity_change_requests (
              tenant_id, client_id, branch_id, status, changes_json, reason, evidence_url,
              requested_by_user_id, requested_at, created_at, updated_at
            ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            tenantId,
            clientId,
            client.branch_id ?? null,
            JSON.stringify(changes),
            String(payload.reason).trim(),
            payload.evidenceUrl ? String(payload.evidenceUrl).trim() : null,
            userId(user),
            at,
            at,
            at,
          ],
        );
        requestId = Number(inserted.lastID || 0);
      });
    } catch (error) {
      if (error instanceof IdentityChangeConflict) {
        return { status: error.status, body: { message: error.message, ...error.extra } };
      }
      throw error;
    }

    await writeAuditLog({
      userId: userId(user),
      action: "client.identity_change.requested",
      targetType: "client",
      targetId: clientId,
      details: JSON.stringify({ requestId, changes, reason: String(payload.reason).trim(), evidenceUrl: payload.evidenceUrl || null }),
      ipAddress,
    });

    return {
      status: 201,
      body: {
        message: "Identity correction requested. An admin must approve it before the client record changes.",
        request: serialize(await loadRequest(requestId)),
        warnings,
      },
    };
  }

  async function canSeeRequest(row: Row, user: UserLike, scope: unknown) {
    if (!hierarchyService.isBranchInScope(scope, row.branch_id ?? null)) return false;
    if (isLoanOfficerOnly(user)) {
      const me = userId(user);
      const officerId = Number(row.client_officer_id || row.client_created_by_user_id || 0);
      return Number(row.requested_by_user_id) === me || officerId === me;
    }
    return true;
  }

  async function listRequests(query: Row, user: UserLike): Promise<Result> {
    const tenantId = getCurrentTenantId();
    const where = ["r.tenant_id = ?"];
    const params: unknown[] = [tenantId];
    const status = String(query.status || "").trim().toLowerCase();
    if (status && status !== "all") {
      if (!REQUEST_STATUSES.has(status)) {
        return { status: 400, body: { message: "status must be pending, approved, rejected, cancelled or all" } };
      }
      where.push("r.status = ?");
      params.push(status);
    }
    const clientId = Number(query.clientId || 0);
    if (Number.isInteger(clientId) && clientId > 0) {
      where.push("r.client_id = ?");
      params.push(clientId);
    }
    const rows = await all(`${SELECT_REQUEST} WHERE ${where.join(" AND ")} ORDER BY r.id DESC LIMIT 200`, params);
    const scope = await hierarchyService.resolveHierarchyScope(user);
    const visible: Row[] = [];
    for (const row of rows) {
      if (await canSeeRequest(row, user, scope)) visible.push(row);
    }
    return { status: 200, body: { data: visible.map(serialize) } };
  }

  async function loadForReview(requestId: number, user: UserLike): Promise<{ result?: Result; row?: Row }> {
    const row = await loadRequest(requestId);
    if (!row) return { result: { status: 404, body: { message: "Identity correction request not found" } } };
    const scope = await hierarchyService.resolveHierarchyScope(user);
    if (!(await canSeeRequest(row, user, scope))) {
      return { result: { status: 403, body: { message: "Forbidden: this request is outside your scope" } } };
    }
    if (String(row.status) !== "pending") {
      return { result: { status: 409, body: { message: `This request is already ${row.status}` } } };
    }
    return { row };
  }

  async function approveRequest(requestId: number, payload: Row, user: UserLike, ipAddress: string): Promise<Result> {
    if (!isAdmin(user)) {
      return { status: 403, body: { message: "Only an admin can approve identity corrections" } };
    }
    const loaded = await loadForReview(requestId, user);
    if (loaded.result || !loaded.row) return loaded.result as Result;
    const row = loaded.row;
    if (Number(row.requested_by_user_id) === userId(user)) {
      return { status: 403, body: { message: "Maker-checker: you cannot approve your own identity correction request" } };
    }

    const tenantId = getCurrentTenantId();
    const clientId = Number(row.client_id);
    const changes = parseChanges(row.changes_json);
    const at = nowIso();
    const note = payload.note ? String(payload.note).trim() : null;

    try {
      await executeTransaction(async (tx) => {
        // Claim the request first so two admins cannot apply it twice.
        const claimed = await tx.run(
          `
            UPDATE client_identity_change_requests
            SET status = 'approved', reviewed_by_user_id = ?, review_note = ?, reviewed_at = ?, applied_at = ?, updated_at = ?
            WHERE id = ? AND tenant_id = ? AND status = 'pending'
          `,
          [userId(user), note, at, at, at, requestId, tenantId],
        );
        if (Number(claimed.changes || 0) !== 1) {
          throw new IdentityChangeConflict(409, "This request was already reviewed by someone else");
        }

        const client = await tx.get(
          "SELECT id, national_id, phone, kra_pin FROM clients WHERE id = ? AND tenant_id = ? LIMIT 1",
          [clientId, tenantId],
        );
        if (!client) throw new IdentityChangeConflict(404, "Client not found");

        for (const change of changes) {
          const column = FIELD_COLUMNS[change.field];
          if (!column) throw new IdentityChangeConflict(409, "The request holds an unknown field and cannot be applied");
          if (comparable(change.field, client[column]) !== comparable(change.field, change.from)) {
            throw new IdentityChangeConflict(
              409,
              `${FIELD_LABELS[change.field]} changed after this request was made. Reject it and ask for a new request.`,
              { field: change.field },
            );
          }
          if (change.field === "nationalId") {
            const duplicate = await findDuplicateNationalId(tx.get, change.to, clientId);
            if (duplicate) {
              throw new IdentityChangeConflict(409, "Another client already has this national ID", { duplicateClientId: Number(duplicate.id) });
            }
          }
        }

        const setClauses = changes.map((change) => `${FIELD_COLUMNS[change.field]} = ?`);
        await tx.run(
          `UPDATE clients SET ${setClauses.join(", ")}, updated_at = ? WHERE id = ? AND tenant_id = ?`,
          [...changes.map((change) => change.to), at, clientId, tenantId],
        );
      });
    } catch (error) {
      if (error instanceof IdentityChangeConflict) {
        return { status: error.status, body: { message: error.message, ...error.extra } };
      }
      throw error;
    }

    await writeAuditLog({
      userId: userId(user),
      action: "client.identity_change.approved",
      targetType: "client",
      targetId: clientId,
      details: JSON.stringify({
        requestId,
        changes,
        reason: row.reason,
        requestedByUserId: Number(row.requested_by_user_id),
        approvedByUserId: userId(user),
        note,
      }),
      ipAddress,
    });
    if (onClientIdentityChanged) {
      try {
        await onClientIdentityChanged(clientId);
      } catch {
        // Derived onboarding status can be refreshed later; the correction itself is committed.
      }
    }
    await invalidateReportCaches();

    return { status: 200, body: { message: "Identity correction approved and applied", request: serialize(await loadRequest(requestId)) } };
  }

  async function rejectRequest(requestId: number, payload: Row, user: UserLike, ipAddress: string): Promise<Result> {
    if (!isAdmin(user)) {
      return { status: 403, body: { message: "Only an admin can reject identity corrections" } };
    }
    const loaded = await loadForReview(requestId, user);
    if (loaded.result || !loaded.row) return loaded.result as Result;
    const row = loaded.row;
    if (Number(row.requested_by_user_id) === userId(user)) {
      return { status: 403, body: { message: "Maker-checker: cancel your own request instead of rejecting it" } };
    }
    const at = nowIso();
    const note = String(payload.note || "").trim();
    const updated = await deps.run(
      `
        UPDATE client_identity_change_requests
        SET status = 'rejected', reviewed_by_user_id = ?, review_note = ?, reviewed_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ? AND status = 'pending'
      `,
      [userId(user), note, at, at, requestId, getCurrentTenantId()],
    );
    if (Number(updated.changes || 0) !== 1) {
      return { status: 409, body: { message: "This request was already reviewed by someone else" } };
    }
    await writeAuditLog({
      userId: userId(user),
      action: "client.identity_change.rejected",
      targetType: "client",
      targetId: Number(row.client_id),
      details: JSON.stringify({ requestId, changes: parseChanges(row.changes_json), note }),
      ipAddress,
    });
    return { status: 200, body: { message: "Identity correction rejected", request: serialize(await loadRequest(requestId)) } };
  }

  async function cancelRequest(requestId: number, user: UserLike, ipAddress: string): Promise<Result> {
    const loaded = await loadForReview(requestId, user);
    if (loaded.result || !loaded.row) return loaded.result as Result;
    const row = loaded.row;
    if (Number(row.requested_by_user_id) !== userId(user)) {
      return { status: 403, body: { message: "Only the person who made the request can cancel it" } };
    }
    const at = nowIso();
    const updated = await deps.run(
      `
        UPDATE client_identity_change_requests
        SET status = 'cancelled', reviewed_at = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ? AND status = 'pending'
      `,
      [at, at, requestId, getCurrentTenantId()],
    );
    if (Number(updated.changes || 0) !== 1) {
      return { status: 409, body: { message: "This request was already reviewed" } };
    }
    await writeAuditLog({
      userId: userId(user),
      action: "client.identity_change.cancelled",
      targetType: "client",
      targetId: Number(row.client_id),
      details: JSON.stringify({ requestId }),
      ipAddress,
    });
    return { status: 200, body: { message: "Identity correction cancelled", request: serialize(await loadRequest(requestId)) } };
  }

  return {
    createRequest,
    listRequests,
    approveRequest,
    rejectRequest,
    cancelRequest,
  };
}
