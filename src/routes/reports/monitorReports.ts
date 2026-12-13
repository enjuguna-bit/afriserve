import { createSqlWhereBuilder } from "../../utils/sqlBuilder.js";
import { notReversedRepaymentSql } from "../../domain/repaymentReversal.js";
import { getCurrentTenantId } from "../../utils/tenantStore.js";
import type { RouteRegistrar } from "../../types/routeDeps.js";
import type { ClientHierarchyServiceLike } from "../../types/routeDeps.js";

type ReportFormat = "json" | "csv" | "pdf" | "xlsx";
type MonitorPeriod = "daily" | "monthly";
type MonitorGroupBy = "branch" | "officer";
type MonitorTransactionType = "b2c" | "c2b";

interface MonitorContext {
  get: (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;
  all: (sql: string, params?: unknown[]) => Promise<Array<Record<string, any>>>;
  authenticate: any;
  authorize: (...roles: string[]) => any;
  reportRoles: string[];
  applyScopeAndBranchFilter: (options: {
    whereBuilder: ReturnType<typeof createSqlWhereBuilder>;
    scope: any;
    branchColumnRef: string;
    branchFilter: number | null;
    tenantColumnRef?: string | null;
    res: any;
  }) => boolean;
  parseId: (value: unknown) => number | null;
  parseDateParam: (value: unknown, fieldName: string, res: any) => string | null | undefined;
  resolveFormat: (rawFormat: unknown, res: any) => ReportFormat | null;
  sendTabularExport: (res: any, options: {
    format: ReportFormat;
    filenameBase: string;
    title: string;
    headers: string[];
    rows: Array<Record<string, unknown>>;
    csvQuoteAllFields?: boolean;
  }) => boolean;
  hierarchyService: ClientHierarchyServiceLike;
}

interface MonitorWindow {
  period: MonitorPeriod;
  dateFrom: string | null;
  dateTo: string | null;
}

interface DimensionRow {
  id: number;
  label: string;
  branch_id?: number | null;
  branch_name?: string | null;
  branch_code?: string | null;
  officer_id?: number | null;
  officer_name?: string | null;
  region_name?: string | null;
}

const BUSINESS_TIME_ZONE_OFFSET_HOURS = 3;
const MONITOR_DEFAULT_LIMIT = 500;
const MONITOR_MAX_LIMIT = 2000;
const requiredBranchStructureFields = ["name", "code", "county", "town", "location_address"] as const;

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value: unknown): number {
  return Number(toNumber(value).toFixed(2));
}

function roundPercent(value: unknown): number {
  return Number(toNumber(value).toFixed(2));
}

function normalizePeriod(value: unknown): MonitorPeriod {
  return String(value || "").trim().toLowerCase() === "monthly" ? "monthly" : "daily";
}

function normalizeGroupBy(value: unknown): MonitorGroupBy {
  return String(value || "").trim().toLowerCase() === "officer" ? "officer" : "branch";
}

function normalizeTransactionType(value: unknown): MonitorTransactionType {
  return String(value || "").trim().toLowerCase() === "c2b" ? "c2b" : "b2c";
}

function shiftDateToBusinessTimezone(date: Date): Date {
  return new Date(date.getTime() + (BUSINESS_TIME_ZONE_OFFSET_HOURS * 60 * 60 * 1000));
}

function shiftDateFromBusinessTimezone(date: Date): Date {
  return new Date(date.getTime() - (BUSINESS_TIME_ZONE_OFFSET_HOURS * 60 * 60 * 1000));
}

function defaultWindowForPeriod(period: MonitorPeriod): { dateFrom: string; dateTo: string } {
  const businessDate = shiftDateToBusinessTimezone(new Date());
  const start = new Date(businessDate);
  const end = new Date(businessDate);

  if (period === "monthly") {
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    end.setUTCHours(23, 59, 59, 999);
  } else {
    start.setUTCHours(0, 0, 0, 0);
    end.setUTCHours(23, 59, 59, 999);
  }

  return {
    dateFrom: shiftDateFromBusinessTimezone(start).toISOString(),
    dateTo: shiftDateFromBusinessTimezone(end).toISOString(),
  };
}

function resolveMonitorWindow(req: any, res: any, parseDateParam: MonitorContext["parseDateParam"]): MonitorWindow | null {
  const period = normalizePeriod(req.query.period);
  const defaults = defaultWindowForPeriod(period);
  const dateFrom = parseDateParam(req.query.dateFrom || defaults.dateFrom, "dateFrom", res);
  if (dateFrom === undefined) {
    return null;
  }
  const dateTo = parseDateParam(req.query.dateTo || defaults.dateTo, "dateTo", res);
  if (dateTo === undefined) {
    return null;
  }

  if (dateFrom && dateTo && new Date(dateFrom) > new Date(dateTo)) {
    res.status(400).json({ message: "dateFrom must be before or equal to dateTo." });
    return null;
  }

  return { period, dateFrom, dateTo };
}

function resolveLimit(rawLimit: unknown): number {
  const parsed = Number(rawLimit);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return MONITOR_DEFAULT_LIMIT;
  }
  return Math.min(MONITOR_MAX_LIMIT, Math.floor(parsed));
}

function resolveTarget(rawTarget: unknown): number | null {
  if (rawTarget === null || typeof rawTarget === "undefined" || String(rawTarget).trim() === "") {
    return null;
  }
  const parsed = Number(rawTarget);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function resolveOfficerFilter(rawOfficerIds: unknown, rawOfficerId: unknown, parseId: (value: unknown) => number | null, res: any): number[] | null | undefined {
  const tokens = [rawOfficerIds, rawOfficerId]
    .flatMap((value) => Array.isArray(value) ? value : [value])
    .flatMap((value) => String(value || "").split(","))
    .map((value) => value.trim())
    .filter((value) => value.length > 0 && value.toLowerCase() !== "all");

  if (tokens.length === 0) {
    return null;
  }

  const officerIds = [...new Set(tokens.map((value) => parseId(value)))].filter(
    (value): value is number => Number.isInteger(value) && Number(value) > 0,
  );
  if (officerIds.length !== tokens.length) {
    res.status(400).json({ message: "Invalid officerId or officerIds filter." });
    return undefined;
  }

  return officerIds.sort((left, right) => left - right);
}

function addIdListClause(whereBuilder: ReturnType<typeof createSqlWhereBuilder>, expression: string, ids: number[] | null | undefined): void {
  if (!ids || ids.length === 0) {
    return;
  }
  whereBuilder.addClause(`${expression} IN (${ids.map(() => "?").join(", ")})`, ids);
}

function addStructuredBranchClauses(whereBuilder: ReturnType<typeof createSqlWhereBuilder>, branchAlias: string, regionAlias: string): void {
  whereBuilder.addClause(`${branchAlias}.is_active = 1`);
  whereBuilder.addClause(`${regionAlias}.is_active = 1`);
  for (const field of requiredBranchStructureFields) {
    whereBuilder.addClause(`TRIM(COALESCE(${branchAlias}.${field}, '')) <> ''`);
  }
  whereBuilder.addClause(`${branchAlias}.region_id IS NOT NULL`);
}

function addOperationalBranchClause(whereBuilder: ReturnType<typeof createSqlWhereBuilder>, branchAlias: string, tenantColumnRef: string): void {
  whereBuilder.addClause(
    `
      (
        EXISTS (
          SELECT 1
          FROM users monitor_user
          WHERE monitor_user.branch_id = ${branchAlias}.id
            AND monitor_user.tenant_id = ${tenantColumnRef}
            AND monitor_user.is_active = 1
        )
        OR EXISTS (
          SELECT 1
          FROM clients monitor_client
          WHERE monitor_client.branch_id = ${branchAlias}.id
            AND monitor_client.tenant_id = ${tenantColumnRef}
            AND monitor_client.is_active = 1
        )
        OR EXISTS (
          SELECT 1
          FROM loans monitor_loan
          WHERE monitor_loan.branch_id = ${branchAlias}.id
            AND monitor_loan.tenant_id = ${tenantColumnRef}
        )
      )
    `,
  );
}

function addLoanStructuredBranchClause(whereBuilder: ReturnType<typeof createSqlWhereBuilder>, branchIdExpression: string): void {
  whereBuilder.addClause(
    `
      EXISTS (
        SELECT 1
        FROM branches monitor_branch
        INNER JOIN regions monitor_region ON monitor_region.id = monitor_branch.region_id
        WHERE monitor_branch.id = ${branchIdExpression}
          AND monitor_branch.tenant_id = ?
          AND monitor_branch.is_active = 1
          AND monitor_region.is_active = 1
          AND monitor_branch.region_id IS NOT NULL
          AND TRIM(COALESCE(monitor_branch.name, '')) <> ''
          AND TRIM(COALESCE(monitor_branch.code, '')) <> ''
          AND TRIM(COALESCE(monitor_branch.county, '')) <> ''
          AND TRIM(COALESCE(monitor_branch.town, '')) <> ''
          AND TRIM(COALESCE(monitor_branch.location_address, '')) <> ''
      )
    `,
    [getCurrentTenantId()],
  );
}

function performanceStatus(value: number, target: number | null, maxValue: number, mode: "amount" | "rate" = "amount"): "target_met" | "average" | "low" {
  if (mode === "rate") {
    if (value >= 90) return "target_met";
    if (value >= 60) return "average";
    return "low";
  }

  const denominator = target && target > 0 ? target : maxValue;
  if (!denominator || denominator <= 0) {
    return "low";
  }

  const ratio = value / denominator;
  if (ratio >= 0.8) return "target_met";
  if (ratio >= 0.4) return "average";
  return "low";
}

function buildSummary(rows: Array<Record<string, any>>, amountKey: string, countKey?: string): Record<string, unknown> {
  const totalAmount = rows.reduce((sum, row) => sum + toNumber(row[amountKey]), 0);
  const totalCount = countKey ? rows.reduce((sum, row) => sum + toNumber(row[countKey]), 0) : rows.length;
  const nonZeroRows = rows.filter((row) => toNumber(row[amountKey]) > 0).length;

  return {
    rows: rows.length,
    active_rows: nonZeroRows,
    total_amount: roundMoney(totalAmount),
    total_count: totalCount,
    average_amount: rows.length > 0 ? roundMoney(totalAmount / rows.length) : 0,
  };
}

async function loadBranchDimensions(context: MonitorContext, scope: any, branchFilter: number | null, res: any): Promise<DimensionRow[] | null> {
  const whereBuilder = createSqlWhereBuilder();
  addStructuredBranchClauses(whereBuilder, "b", "r");
  addOperationalBranchClause(whereBuilder, "b", "b.tenant_id");
  if (!context.applyScopeAndBranchFilter({
    whereBuilder,
    scope,
    branchColumnRef: "b.id",
    branchFilter,
    tenantColumnRef: "b.tenant_id",
    res,
  })) {
    return null;
  }

  const rows = await context.all(
    `
      SELECT
        b.id AS id,
        b.name AS label,
        b.id AS branch_id,
        b.name AS branch_name,
        b.code AS branch_code,
        r.name AS region_name
      FROM branches b
      INNER JOIN regions r ON r.id = b.region_id
      ${whereBuilder.buildWhere()}
      ORDER BY b.name ASC
    `,
    whereBuilder.getParams(),
  );

  return rows.map((row) => ({
    id: Number(row.id || 0),
    label: String(row.label || `Branch ${row.id}`),
    branch_id: Number(row.branch_id || 0) || null,
    branch_name: row.branch_name ? String(row.branch_name) : null,
    branch_code: row.branch_code ? String(row.branch_code) : null,
    region_name: row.region_name ? String(row.region_name) : null,
  }));
}

async function loadOfficerDimensions(
  context: MonitorContext,
  scope: any,
  branchFilter: number | null,
  officerIds: number[] | null,
  res: any,
): Promise<DimensionRow[] | null> {
  const whereBuilder = createSqlWhereBuilder();
  whereBuilder.addClause("u.is_active = 1");
  whereBuilder.addClause("LOWER(TRIM(u.role)) = 'loan_officer'");
  addStructuredBranchClauses(whereBuilder, "b", "r");
  addOperationalBranchClause(whereBuilder, "b", "u.tenant_id");
  if (!context.applyScopeAndBranchFilter({
    whereBuilder,
    scope,
    branchColumnRef: "u.branch_id",
    branchFilter,
    tenantColumnRef: "u.tenant_id",
    res,
  })) {
    return null;
  }
  addIdListClause(whereBuilder, "u.id", officerIds);

  const rows = await context.all(
    `
      SELECT
        u.id AS id,
        u.full_name AS label,
        u.id AS officer_id,
        u.full_name AS officer_name,
        b.id AS branch_id,
        b.name AS branch_name,
        b.code AS branch_code,
        r.name AS region_name
      FROM users u
      INNER JOIN branches b ON b.id = u.branch_id AND b.tenant_id = u.tenant_id
      INNER JOIN regions r ON r.id = b.region_id
      ${whereBuilder.buildWhere()}
      ORDER BY u.full_name ASC, u.id ASC
    `,
    whereBuilder.getParams(),
  );

  return rows.map((row) => ({
    id: Number(row.id || 0),
    label: String(row.label || `Officer ${row.id}`),
    officer_id: Number(row.officer_id || 0) || null,
    officer_name: row.officer_name ? String(row.officer_name) : null,
    branch_id: Number(row.branch_id || 0) || null,
    branch_name: row.branch_name ? String(row.branch_name) : null,
    branch_code: row.branch_code ? String(row.branch_code) : null,
    region_name: row.region_name ? String(row.region_name) : null,
  }));
}

async function loadDimensions(
  context: MonitorContext,
  groupBy: MonitorGroupBy,
  scope: any,
  branchFilter: number | null,
  officerIds: number[] | null,
  res: any,
): Promise<DimensionRow[] | null> {
  return groupBy === "branch"
    ? loadBranchDimensions(context, scope, branchFilter, res)
    : loadOfficerDimensions(context, scope, branchFilter, officerIds, res);
}

function mergeDimensionRows(
  dimensions: DimensionRow[],
  aggregateRows: Array<Record<string, any>>,
  groupBy: MonitorGroupBy,
  metricDefaults: Record<string, unknown>,
): Array<Record<string, any>> {
  const aggregateById = new Map<number, Record<string, any>>(
    aggregateRows.map((row) => [Number(row.group_id || 0), row]),
  );

  const rows: Array<Record<string, any>> = dimensions.map((dimension) => {
    const aggregate = aggregateById.get(dimension.id) || {};
    return {
      ...dimension,
      group_by: groupBy,
      ...metricDefaults,
      ...aggregate,
      id: dimension.id,
      label: dimension.label,
      group_id: dimension.id,
    };
  });

  return rows;
}

function addCommonLoanFilters(
  context: MonitorContext,
  whereBuilder: ReturnType<typeof createSqlWhereBuilder>,
  scope: any,
  branchFilter: number | null,
  officerIds: number[] | null,
  res: any,
): boolean {
  addIdListClause(whereBuilder, "COALESCE(l.officer_id, l.created_by_user_id)", officerIds);
  addLoanStructuredBranchClause(whereBuilder, "l.branch_id");
  return context.applyScopeAndBranchFilter({
    whereBuilder,
    scope,
    branchColumnRef: "l.branch_id",
    branchFilter,
    tenantColumnRef: "l.tenant_id",
    res,
  });
}

function groupSql(groupBy: MonitorGroupBy): string {
  return groupBy === "branch"
    ? "COALESCE(l.branch_id, 0)"
    : "COALESCE(l.officer_id, l.created_by_user_id, 0)";
}

function groupLabelSql(groupBy: MonitorGroupBy): string {
  return groupBy === "branch"
    ? "COALESCE(b.name, 'Unassigned Branch')"
    : "COALESCE(u.full_name, 'Unassigned Officer')";
}

export function registerMonitorReports(app: RouteRegistrar, context: MonitorContext) {
  const {
    authenticate,
    authorize,
    reportRoles,
    hierarchyService,
    parseId,
    parseDateParam,
    resolveFormat,
    sendTabularExport,
  } = context;

  app.get("/api/reports/monitor/disbursements", authenticate, authorize(...reportRoles), async (req, res, next) => {
    try {
      const scope = await hierarchyService.resolveHierarchyScope(req.user);
      const format = resolveFormat(req.query.format, res);
      if (!format) return;

      const window = resolveMonitorWindow(req, res, parseDateParam);
      if (!window) return;
      const groupBy = normalizeGroupBy(req.query.groupBy);
      const branchFilter = parseId(req.query.branchId);
      if (req.query.branchId && branchFilter === null) {
        res.status(400).json({ message: "Invalid branchId filter." });
        return;
      }
      const officerIds = resolveOfficerFilter(req.query.officerIds, req.query.officerId, parseId, res);
      if (officerIds === undefined) return;

      const dimensions = await loadDimensions(context, groupBy, scope, branchFilter, officerIds, res);
      if (!dimensions) return;

      const whereBuilder = createSqlWhereBuilder();
      whereBuilder.addClause("l.disbursed_at IS NOT NULL");
      whereBuilder.addDateRange("l.disbursed_at", window.dateFrom, window.dateTo);
      if (!addCommonLoanFilters(context, whereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const groupedRows = await context.all(
        `
          SELECT
            ${groupSql(groupBy)} AS group_id,
            ${groupLabelSql(groupBy)} AS group_label,
            COUNT(l.id) AS loan_count,
            COUNT(DISTINCT l.client_id) AS borrower_count,
            COALESCE(SUM(l.principal), 0) AS total_disbursed,
            COALESCE(AVG(l.principal), 0) AS average_ticket,
            COALESCE(SUM(l.expected_total), 0) AS expected_total,
            COALESCE(SUM(l.balance), 0) AS outstanding_balance
          FROM loans l
          LEFT JOIN branches b ON b.id = l.branch_id
          LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
          ${whereBuilder.buildWhere()}
          GROUP BY ${groupSql(groupBy)}, ${groupLabelSql(groupBy)}
        `,
        whereBuilder.getParams(),
      );

      const rows: Array<Record<string, any>> = mergeDimensionRows(dimensions, groupedRows, groupBy, {
        loan_count: 0,
        borrower_count: 0,
        total_disbursed: 0,
        average_ticket: 0,
        expected_total: 0,
        outstanding_balance: 0,
      }).map((row) => ({
        ...row,
        loan_count: toNumber(row.loan_count),
        borrower_count: toNumber(row.borrower_count),
        total_disbursed: roundMoney(row.total_disbursed),
        average_ticket: roundMoney(row.average_ticket),
        expected_total: roundMoney(row.expected_total),
        outstanding_balance: roundMoney(row.outstanding_balance),
      }));
      const maxAmount = Math.max(0, ...rows.map((row) => toNumber(row.total_disbursed)));
      const target = resolveTarget(req.query.targetAmount);
      rows.forEach((row) => {
        row.performance_status = performanceStatus(toNumber(row.total_disbursed), target, maxAmount);
      });
      rows.sort((left, right) => String(left.label || "").localeCompare(String(right.label || "")));

      if (format !== "json") {
        sendTabularExport(res, {
          format,
          filenameBase: `monitor-${window.period}-${groupBy}-disbursements`,
          title: `Monitor ${window.period} ${groupBy} disbursements`,
          headers: ["label", "total_disbursed", "loan_count", "borrower_count", "average_ticket", "expected_total", "outstanding_balance", "performance_status"],
          rows,
        });
        return;
      }

      res.status(200).json({
        period: window,
        groupBy,
        summary: buildSummary(rows, "total_disbursed", "loan_count"),
        rows,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/reports/monitor/collection-rate", authenticate, authorize(...reportRoles), async (req, res, next) => {
    try {
      const scope = await hierarchyService.resolveHierarchyScope(req.user);
      const format = resolveFormat(req.query.format, res);
      if (!format) return;

      const window = resolveMonitorWindow(req, res, parseDateParam);
      if (!window) return;
      const groupBy = normalizeGroupBy(req.query.groupBy);
      const branchFilter = parseId(req.query.branchId);
      if (req.query.branchId && branchFilter === null) {
        res.status(400).json({ message: "Invalid branchId filter." });
        return;
      }
      const officerIds = resolveOfficerFilter(req.query.officerIds, req.query.officerId, parseId, res);
      if (officerIds === undefined) return;

      const dimensions = await loadDimensions(context, groupBy, scope, branchFilter, officerIds, res);
      if (!dimensions) return;

      const dueWhereBuilder = createSqlWhereBuilder();
      dueWhereBuilder.addDateRange("i.due_date", window.dateFrom, window.dateTo);
      if (!addCommonLoanFilters(context, dueWhereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const collectedWhereBuilder = createSqlWhereBuilder();
      collectedWhereBuilder.addDateRange("r.paid_at", window.dateFrom, window.dateTo);
      collectedWhereBuilder.addClause(notReversedRepaymentSql("r"));
      if (!addCommonLoanFilters(context, collectedWhereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const [dueRows, collectedRows] = await Promise.all([
        context.all(
          `
            SELECT
              ${groupSql(groupBy)} AS group_id,
              ${groupLabelSql(groupBy)} AS group_label,
              COUNT(i.id) AS due_installment_count,
              COUNT(DISTINCT i.loan_id) AS due_loan_count,
              COALESCE(SUM(i.amount_due), 0) AS total_due
            FROM loan_installments i
            INNER JOIN loans l ON l.id = i.loan_id
            LEFT JOIN branches b ON b.id = l.branch_id
            LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
            ${dueWhereBuilder.buildWhere()}
            GROUP BY ${groupSql(groupBy)}, ${groupLabelSql(groupBy)}
          `,
          dueWhereBuilder.getParams(),
        ),
        context.all(
          `
            SELECT
              ${groupSql(groupBy)} AS group_id,
              ${groupLabelSql(groupBy)} AS group_label,
              COUNT(r.id) AS repayment_count,
              COUNT(DISTINCT r.loan_id) AS collected_loan_count,
              COALESCE(SUM(r.amount), 0) AS total_collected
            FROM repayments r
            INNER JOIN loans l ON l.id = r.loan_id
            LEFT JOIN branches b ON b.id = l.branch_id
            LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
            ${collectedWhereBuilder.buildWhere()}
            GROUP BY ${groupSql(groupBy)}, ${groupLabelSql(groupBy)}
          `,
          collectedWhereBuilder.getParams(),
        ),
      ]);

      const collectedById = new Map<number, Record<string, any>>(
        collectedRows.map((row) => [Number(row.group_id || 0), row]),
      );
      const mergedAggregates = dueRows.map((dueRow) => ({
        ...dueRow,
        ...(collectedById.get(Number(dueRow.group_id || 0)) || {}),
      }));
      for (const collectedRow of collectedRows) {
        if (!mergedAggregates.some((row) => Number(row.group_id || 0) === Number(collectedRow.group_id || 0))) {
          mergedAggregates.push(collectedRow);
        }
      }

      const rows: Array<Record<string, any>> = mergeDimensionRows(dimensions, mergedAggregates, groupBy, {
        due_installment_count: 0,
        due_loan_count: 0,
        total_due: 0,
        repayment_count: 0,
        collected_loan_count: 0,
        total_collected: 0,
      }).map((row) => {
        const totalDue = toNumber(row.total_due);
        const totalCollected = toNumber(row.total_collected);
        return {
          ...row,
          due_installment_count: toNumber(row.due_installment_count),
          due_loan_count: toNumber(row.due_loan_count),
          total_due: roundMoney(totalDue),
          repayment_count: toNumber(row.repayment_count),
          collected_loan_count: toNumber(row.collected_loan_count),
          total_collected: roundMoney(totalCollected),
          collection_rate: totalDue > 0 ? roundPercent((totalCollected / totalDue) * 100) : 0,
        };
      });
      rows.forEach((row) => {
        row.performance_status = performanceStatus(toNumber(row.collection_rate), 100, 100, "rate");
      });
      rows.sort((left, right) => String(left.label || "").localeCompare(String(right.label || "")));

      const totalDue = rows.reduce((sum, row) => sum + toNumber(row.total_due), 0);
      const totalCollected = rows.reduce((sum, row) => sum + toNumber(row.total_collected), 0);
      const summary = {
        ...buildSummary(rows, "total_collected", "repayment_count"),
        total_due: roundMoney(totalDue),
        total_collected: roundMoney(totalCollected),
        collection_rate: totalDue > 0 ? roundPercent((totalCollected / totalDue) * 100) : 0,
      };

      if (format !== "json") {
        sendTabularExport(res, {
          format,
          filenameBase: `monitor-${window.period}-${groupBy}-collection-rate`,
          title: `Monitor ${window.period} ${groupBy} collection rate`,
          headers: ["label", "total_due", "total_collected", "collection_rate", "due_loan_count", "repayment_count", "performance_status"],
          rows,
        });
        return;
      }

      res.status(200).json({
        period: window,
        groupBy,
        summary,
        rows,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/reports/monitor/income", authenticate, authorize(...reportRoles), async (req, res, next) => {
    try {
      const scope = await hierarchyService.resolveHierarchyScope(req.user);
      const format = resolveFormat(req.query.format, res);
      if (!format) return;

      const window = resolveMonitorWindow(req, res, parseDateParam);
      if (!window) return;
      const groupBy = normalizeGroupBy(req.query.groupBy);
      const branchFilter = parseId(req.query.branchId);
      if (req.query.branchId && branchFilter === null) {
        res.status(400).json({ message: "Invalid branchId filter." });
        return;
      }
      const officerIds = resolveOfficerFilter(req.query.officerIds, req.query.officerId, parseId, res);
      if (officerIds === undefined) return;

      const dimensions = await loadDimensions(context, groupBy, scope, branchFilter, officerIds, res);
      if (!dimensions) return;

      const repaymentWhereBuilder = createSqlWhereBuilder();
      repaymentWhereBuilder.addDateRange("r.paid_at", window.dateFrom, window.dateTo);
      repaymentWhereBuilder.addClause(notReversedRepaymentSql("r"));
      if (!addCommonLoanFilters(context, repaymentWhereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const feeWhereBuilder = createSqlWhereBuilder();
      feeWhereBuilder.addClause("l.disbursed_at IS NOT NULL");
      feeWhereBuilder.addDateRange("l.disbursed_at", window.dateFrom, window.dateTo);
      if (!addCommonLoanFilters(context, feeWhereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const [repaymentIncomeRows, feeRows] = await Promise.all([
        context.all(
          `
            SELECT
              ${groupSql(groupBy)} AS group_id,
              ${groupLabelSql(groupBy)} AS group_label,
              COALESCE(SUM(r.interest_amount), 0) AS interest_income,
              COALESCE(SUM(r.penalty_amount), 0) AS penalty_income,
              COALESCE(SUM(r.amount), 0) AS repayment_cash_in
            FROM repayments r
            INNER JOIN loans l ON l.id = r.loan_id
            LEFT JOIN branches b ON b.id = l.branch_id
            LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
            ${repaymentWhereBuilder.buildWhere()}
            GROUP BY ${groupSql(groupBy)}, ${groupLabelSql(groupBy)}
          `,
          repaymentWhereBuilder.getParams(),
        ),
        context.all(
          `
            SELECT
              ${groupSql(groupBy)} AS group_id,
              ${groupLabelSql(groupBy)} AS group_label,
              COALESCE(SUM(l.registration_fee), 0) AS registration_fee_income,
              COALESCE(SUM(l.processing_fee), 0) AS processing_fee_income
            FROM loans l
            LEFT JOIN branches b ON b.id = l.branch_id
            LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
            ${feeWhereBuilder.buildWhere()}
            GROUP BY ${groupSql(groupBy)}, ${groupLabelSql(groupBy)}
          `,
          feeWhereBuilder.getParams(),
        ),
      ]);

      const feeById = new Map<number, Record<string, any>>(feeRows.map((row) => [Number(row.group_id || 0), row]));
      const mergedAggregates = repaymentIncomeRows.map((row) => ({
        ...row,
        ...(feeById.get(Number(row.group_id || 0)) || {}),
      }));
      for (const row of feeRows) {
        if (!mergedAggregates.some((entry) => Number(entry.group_id || 0) === Number(row.group_id || 0))) {
          mergedAggregates.push(row);
        }
      }

      const rows: Array<Record<string, any>> = mergeDimensionRows(dimensions, mergedAggregates, groupBy, {
        interest_income: 0,
        penalty_income: 0,
        registration_fee_income: 0,
        processing_fee_income: 0,
        repayment_cash_in: 0,
        total_income: 0,
      }).map((row) => {
        const feeIncome = toNumber(row.registration_fee_income) + toNumber(row.processing_fee_income);
        const totalIncome = toNumber(row.interest_income) + toNumber(row.penalty_income) + feeIncome;
        return {
          ...row,
          interest_income: roundMoney(row.interest_income),
          penalty_income: roundMoney(row.penalty_income),
          registration_fee_income: roundMoney(row.registration_fee_income),
          processing_fee_income: roundMoney(row.processing_fee_income),
          fee_income: roundMoney(feeIncome),
          repayment_cash_in: roundMoney(row.repayment_cash_in),
          total_income: roundMoney(totalIncome),
        };
      });
      const maxIncome = Math.max(0, ...rows.map((row) => toNumber(row.total_income)));
      const target = resolveTarget(req.query.targetAmount);
      rows.forEach((row) => {
        row.performance_status = performanceStatus(toNumber(row.total_income), target, maxIncome);
      });
      rows.sort((left, right) => String(left.label || "").localeCompare(String(right.label || "")));

      if (format !== "json") {
        sendTabularExport(res, {
          format,
          filenameBase: `monitor-${window.period}-${groupBy}-income`,
          title: `Monitor ${window.period} ${groupBy} income`,
          headers: ["label", "total_income", "interest_income", "fee_income", "penalty_income", "repayment_cash_in", "performance_status"],
          rows,
        });
        return;
      }

      res.status(200).json({
        period: window,
        groupBy,
        summary: buildSummary(rows, "total_income"),
        rows,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/reports/monitor/transactions", authenticate, authorize(...reportRoles), async (req, res, next) => {
    try {
      const scope = await hierarchyService.resolveHierarchyScope(req.user);
      const format = resolveFormat(req.query.format, res);
      if (!format) return;

      const type = normalizeTransactionType(req.query.type);
      const window = resolveMonitorWindow(req, res, parseDateParam);
      if (!window) return;
      const branchFilter = parseId(req.query.branchId);
      if (req.query.branchId && branchFilter === null) {
        res.status(400).json({ message: "Invalid branchId filter." });
        return;
      }
      const officerIds = resolveOfficerFilter(req.query.officerIds, req.query.officerId, parseId, res);
      if (officerIds === undefined) return;
      const limit = resolveLimit(req.query.limit);

      const whereBuilder = createSqlWhereBuilder();
      if (type === "b2c") {
        whereBuilder.addDateRange("d.created_at", window.dateFrom, window.dateTo);
      } else {
        whereBuilder.addDateRange("r.paid_at", window.dateFrom, window.dateTo);
      }
      if (!addCommonLoanFilters(context, whereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const rows = type === "b2c"
        ? await context.all(
          `
            SELECT
              d.id AS transaction_id,
              d.created_at AS occurred_at,
              d.loan_id,
              c.id AS client_id,
              c.full_name AS client_name,
              d.phone_number AS phone_number,
              d.amount,
              d.provider,
              d.status,
              d.request_id,
              d.provider_request_id,
              d.failure_reason,
              b.id AS branch_id,
              b.name AS branch_name,
              u.id AS officer_id,
              u.full_name AS officer_name
            FROM mobile_money_b2c_disbursements d
            INNER JOIN loans l ON l.id = d.loan_id
            INNER JOIN clients c ON c.id = l.client_id
            LEFT JOIN branches b ON b.id = l.branch_id
            LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
            ${whereBuilder.buildWhere()}
            ORDER BY d.created_at DESC, d.id DESC
            LIMIT ?
          `,
          [...whereBuilder.getParams(), limit],
        )
        : await context.all(
          `
            SELECT
              r.id AS transaction_id,
              r.paid_at AS occurred_at,
              r.loan_id,
              c.id AS client_id,
              c.full_name AS client_name,
              COALESCE(r.payer_phone, c.phone) AS phone_number,
              r.amount,
              COALESCE(r.payment_provider, r.payment_channel, 'manual') AS provider,
              -- Audit item 1 (2026-12-12): reversed repayments are flagged, not listed as received.
              CASE
                WHEN EXISTS (
                  SELECT 1 FROM repayment_reversals rr
                  WHERE rr.repayment_id = r.id AND rr.tenant_id = l.tenant_id
                ) THEN 'reversed'
                ELSE 'received'
              END AS status,
              r.external_receipt AS request_id,
              r.external_reference AS provider_request_id,
              NULL AS failure_reason,
              b.id AS branch_id,
              b.name AS branch_name,
              u.id AS officer_id,
              u.full_name AS officer_name
            FROM repayments r
            INNER JOIN loans l ON l.id = r.loan_id
            INNER JOIN clients c ON c.id = l.client_id
            LEFT JOIN branches b ON b.id = l.branch_id
            LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
            ${whereBuilder.buildWhere()}
            ORDER BY r.paid_at DESC, r.id DESC
            LIMIT ?
          `,
          [...whereBuilder.getParams(), limit],
        );

      const normalizedRows = rows.map((row) => ({
        ...row,
        amount: roundMoney(row.amount),
      }));
      // Reversed repayments stay in the list (flagged) but do not count towards the total.
      const totalAmount = normalizedRows
        .filter((row) => String((row as Record<string, unknown>).status || '') !== 'reversed')
        .reduce((sum, row) => sum + toNumber(row.amount), 0);

      if (format !== "json") {
        sendTabularExport(res, {
          format,
          filenameBase: `monitor-${type}-transactions`,
          title: type === "b2c" ? "Monitor B2C disbursement transactions" : "Monitor C2B repayment transactions",
          headers: ["transaction_id", "occurred_at", "loan_id", "client_name", "phone_number", "amount", "provider", "status", "request_id", "provider_request_id", "branch_name", "officer_name", "failure_reason"],
          rows: normalizedRows,
        });
        return;
      }

      res.status(200).json({
        period: window,
        type,
        summary: {
          transactions: normalizedRows.length,
          total_amount: roundMoney(totalAmount),
          limit,
        },
        rows: normalizedRows,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/reports/monitor/crb-status", authenticate, authorize(...reportRoles), async (req, res, next) => {
    try {
      const scope = await hierarchyService.resolveHierarchyScope(req.user);
      const format = resolveFormat(req.query.format, res);
      if (!format) return;
      const snapshotAt = parseDateParam(req.query.dateTo || new Date().toISOString(), "dateTo", res);
      if (snapshotAt === undefined) return;
      const branchFilter = parseId(req.query.branchId);
      if (req.query.branchId && branchFilter === null) {
        res.status(400).json({ message: "Invalid branchId filter." });
        return;
      }
      const officerIds = resolveOfficerFilter(req.query.officerIds, req.query.officerId, parseId, res);
      if (officerIds === undefined) return;
      const limit = resolveLimit(req.query.limit);

      const whereBuilder = createSqlWhereBuilder();
      whereBuilder.addClause("l.status IN ('active', 'restructured', 'written_off')");
      if (!addCommonLoanFilters(context, whereBuilder, scope, branchFilter, officerIds, res)) {
        return;
      }

      const loanRows = await context.all(
        `
          SELECT
            l.id AS loan_id,
            l.client_id,
            c.full_name AS client_name,
            c.phone AS phone_number,
            b.id AS branch_id,
            b.name AS branch_name,
            u.id AS officer_id,
            u.full_name AS officer_name,
            l.status AS loan_status,
            l.balance,
            COALESCE(SUM(
              CASE
                WHEN datetime(i.due_date) <= datetime(?)
                  AND (COALESCE(i.amount_due, 0) - COALESCE(i.amount_paid, 0)) > 0
                THEN (COALESCE(i.amount_due, 0) - COALESCE(i.amount_paid, 0))
                ELSE 0
              END
            ), 0) AS overdue_amount,
            COALESCE(MAX(
              CASE
                WHEN datetime(i.due_date) <= datetime(?)
                  AND (COALESCE(i.amount_due, 0) - COALESCE(i.amount_paid, 0)) > 0
                THEN CAST(julianday(?) - julianday(i.due_date) AS INTEGER)
                ELSE 0
              END
            ), 0) AS days_overdue
          FROM loans l
          INNER JOIN clients c ON c.id = l.client_id
          LEFT JOIN branches b ON b.id = l.branch_id
          LEFT JOIN users u ON u.id = COALESCE(l.officer_id, l.created_by_user_id)
          LEFT JOIN loan_installments i ON i.loan_id = l.id
          ${whereBuilder.buildWhere()}
          GROUP BY l.id, l.client_id, c.full_name, c.phone, b.id, b.name, u.id, u.full_name, l.status, l.balance
          ORDER BY days_overdue DESC, overdue_amount DESC, l.id DESC
          LIMIT ?
        `,
        [snapshotAt, snapshotAt, snapshotAt, ...whereBuilder.getParams(), limit],
      );

      const rows = loanRows.map((row) => {
        const daysOverdue = toNumber(row.days_overdue);
        let crbStatus = "performing";
        if (String(row.loan_status || "").toLowerCase() === "written_off" || daysOverdue >= 91) {
          crbStatus = "crb_eligible";
        } else if (daysOverdue >= 31) {
          crbStatus = "default_watch";
        } else if (daysOverdue >= 1) {
          crbStatus = "watchlist";
        }

        return {
          ...row,
          balance: roundMoney(row.balance),
          overdue_amount: roundMoney(row.overdue_amount),
          days_overdue: daysOverdue,
          crb_status: crbStatus,
        };
      });

      const summary = rows.reduce((acc, row) => {
        acc.total_loans += 1;
        acc.total_balance = roundMoney(acc.total_balance + toNumber(row.balance));
        acc.total_overdue = roundMoney(acc.total_overdue + toNumber(row.overdue_amount));
        if (row.crb_status === "crb_eligible") acc.crb_eligible += 1;
        if (row.crb_status === "default_watch") acc.default_watch += 1;
        if (row.crb_status === "watchlist") acc.watchlist += 1;
        if (row.crb_status === "performing") acc.performing += 1;
        return acc;
      }, {
        total_loans: 0,
        performing: 0,
        watchlist: 0,
        default_watch: 0,
        crb_eligible: 0,
        total_balance: 0,
        total_overdue: 0,
        derived_from: "loan_installments",
      } as Record<string, any>);

      if (format !== "json") {
        sendTabularExport(res, {
          format,
          filenameBase: "monitor-crb-status",
          title: "Monitor CRB status",
          headers: ["loan_id", "client_name", "phone_number", "branch_name", "officer_name", "loan_status", "balance", "overdue_amount", "days_overdue", "crb_status"],
          rows,
        });
        return;
      }

      res.status(200).json({
        snapshotAt,
        summary,
        rows,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/reports/monitor/branches", authenticate, authorize(...reportRoles), async (req, res, next) => {
    try {
      const scope = await hierarchyService.resolveHierarchyScope(req.user);
      const branchFilter = parseId(req.query.branchId);
      if (req.query.branchId && branchFilter === null) {
        res.status(400).json({ message: "Invalid branchId filter." });
        return;
      }
      const branches = await loadBranchDimensions(context, scope, branchFilter, res);
      if (!branches) return;
      const officers = await loadOfficerDimensions(context, scope, branchFilter, null, res);
      if (!officers) return;

      res.status(200).json({
        tenantId: getCurrentTenantId(),
        branches,
        officers,
      });
    } catch (error) {
      next(error);
    }
  });
}
