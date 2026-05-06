import React, {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type AuthUser = {
  id: number;
  full_name: string;
  email: string;
  role: string;
};

type MonitorRow = Record<string, any>;

type MonitorPeriod = "daily" | "monthly";
type MonitorSection = "Performance" | "Collections" | "Channel" | "Risk" | "Income";
type MonitorCardTone = "accent" | "navy" | "gold" | "danger";

type MonitorResponse = {
  period?: {
    period: MonitorPeriod;
    dateFrom: string | null;
    dateTo: string | null;
  };
  snapshotAt?: string;
  type?: string;
  groupBy?: string;
  summary?: Record<string, any>;
  rows?: MonitorRow[];
};

type DirectoryResponse = {
  tenantId: string;
  branches: Array<{
    id: number;
    label: string;
    branch_id: number;
    branch_name: string;
    branch_code?: string | null;
  }>;
  officers: Array<{
    id: number;
    label: string;
    officer_id: number;
    officer_name: string;
    branch_id?: number | null;
    branch_name?: string | null;
  }>;
};

type MonitorPage = {
  key: string;
  section: MonitorSection;
  label: string;
  description: string;
  endpoint: string;
  period: MonitorPeriod;
  groupBy?: "branch" | "officer";
  type?: "b2c" | "c2b";
  chartMetric: string;
  chartLabel: string;
  tableColumns: Array<{ key: string; label: string; kind?: "money" | "percent" | "date" | "text" }>;
};

type SummaryCard = {
  label: string;
  value: string;
  detail: string;
  tone: MonitorCardTone;
};

const API_BASE = String(import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/$/, "");
const TOKEN_KEY = "afriserve_monitor_token";
const REFRESH_TOKEN_KEY = "afriserve_monitor_refresh_token";
const USER_KEY = "afriserve_monitor_user";
const TENANT_KEY = "afriserve_tenant_id";
const DEFAULT_TENANT_ID = String(import.meta.env.VITE_DEFAULT_TENANT_ID || "default");
const BUSINESS_TIMEZONE_OFFSET_MINUTES = 180;
const BUSINESS_TIMEZONE_LABEL = "EAT";
const monthFormatter = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dateFormatter = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const timestampFormatter = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

const pages: MonitorPage[] = [
  {
    key: "daily-branch-disbursements",
    section: "Performance",
    label: "Daily Branch Disbursements",
    description: "Today by branch, with active borrower volume and ticket health.",
    endpoint: "/reports/monitor/disbursements",
    period: "daily",
    groupBy: "branch",
    chartMetric: "loan_count",
    chartLabel: "Borrowers",
    tableColumns: [
      { key: "label", label: "Branch Name", kind: "text" },
      { key: "total_disbursed", label: "Disbursement", kind: "money" },
      { key: "loan_count", label: "Loan Count" },
      { key: "borrower_count", label: "Borrowers" },
    ],
  },
  {
    key: "monthly-branch-disbursements",
    section: "Performance",
    label: "Monthly Branch Disbursements",
    description: "Current month by branch, focused on volume and average ticket size.",
    endpoint: "/reports/monitor/disbursements",
    period: "monthly",
    groupBy: "branch",
    chartMetric: "loan_count",
    chartLabel: "Borrowers",
    tableColumns: [
      { key: "label", label: "Branch Name", kind: "text" },
      { key: "total_disbursed", label: "Disbursement", kind: "money" },
      { key: "loan_count", label: "Loan Count" },
      { key: "average_ticket", label: "Avg Ticket", kind: "money" },
    ],
  },
  {
    key: "daily-ro-disbursements",
    section: "Performance",
    label: "Daily RO Disbursements",
    description: "Today by relationship officer, tied back to branch execution.",
    endpoint: "/reports/monitor/disbursements",
    period: "daily",
    groupBy: "officer",
    chartMetric: "loan_count",
    chartLabel: "Borrowers",
    tableColumns: [
      { key: "label", label: "RO Name", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "total_disbursed", label: "Disbursement", kind: "money" },
      { key: "loan_count", label: "Loan Count" },
    ],
  },
  {
    key: "monthly-ro-disbursements",
    section: "Performance",
    label: "Monthly RO Disbursements",
    description: "Current month RO performance, with branch context and current pace.",
    endpoint: "/reports/monitor/disbursements",
    period: "monthly",
    groupBy: "officer",
    chartMetric: "loan_count",
    chartLabel: "Borrowers",
    tableColumns: [
      { key: "label", label: "RO Name", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "total_disbursed", label: "Disbursement", kind: "money" },
      { key: "loan_count", label: "Loan Count" },
    ],
  },
  {
    key: "daily-collection-rate",
    section: "Collections",
    label: "Daily Collection Rate",
    description: "Same-day collections versus expected dues across active branches.",
    endpoint: "/reports/monitor/collection-rate",
    period: "daily",
    groupBy: "branch",
    chartMetric: "collection_rate",
    chartLabel: "CR %",
    tableColumns: [
      { key: "label", label: "Branch Name", kind: "text" },
      { key: "total_due", label: "Expected", kind: "money" },
      { key: "total_collected", label: "Collected", kind: "money" },
      { key: "collection_rate", label: "CR", kind: "percent" },
    ],
  },
  {
    key: "monthly-collection-rate",
    section: "Collections",
    label: "Monthly Collection Rate",
    description: "Month-to-date collections against due exposure across the network.",
    endpoint: "/reports/monitor/collection-rate",
    period: "monthly",
    groupBy: "branch",
    chartMetric: "collection_rate",
    chartLabel: "CR %",
    tableColumns: [
      { key: "label", label: "Branch Name", kind: "text" },
      { key: "total_due", label: "Expected", kind: "money" },
      { key: "total_collected", label: "Collected", kind: "money" },
      { key: "collection_rate", label: "CR", kind: "percent" },
    ],
  },
  {
    key: "daily-ro-cr",
    section: "Collections",
    label: "Daily RO Collection Rate",
    description: "Same-day officer collection performance with branch linkage.",
    endpoint: "/reports/monitor/collection-rate",
    period: "daily",
    groupBy: "officer",
    chartMetric: "collection_rate",
    chartLabel: "CR %",
    tableColumns: [
      { key: "label", label: "RO Name", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "total_due", label: "Expected", kind: "money" },
      { key: "total_collected", label: "Collected", kind: "money" },
      { key: "collection_rate", label: "CR", kind: "percent" },
    ],
  },
  {
    key: "monthly-ro-cr",
    section: "Collections",
    label: "Monthly RO Collection Rate",
    description: "Month-to-date officer collection performance and pace.",
    endpoint: "/reports/monitor/collection-rate",
    period: "monthly",
    groupBy: "officer",
    chartMetric: "collection_rate",
    chartLabel: "CR %",
    tableColumns: [
      { key: "label", label: "RO Name", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "total_due", label: "Expected", kind: "money" },
      { key: "total_collected", label: "Collected", kind: "money" },
      { key: "collection_rate", label: "CR", kind: "percent" },
    ],
  },
  {
    key: "disbursement",
    section: "Channel",
    label: "Disbursement Transactions",
    description: "Live B2C disbursement stream for the current business day.",
    endpoint: "/reports/monitor/transactions",
    period: "daily",
    type: "b2c",
    chartMetric: "amount",
    chartLabel: "Amount",
    tableColumns: [
      { key: "occurred_at", label: "Date", kind: "date" },
      { key: "client_name", label: "Client", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "amount", label: "Amount", kind: "money" },
      { key: "status", label: "Status", kind: "text" },
      { key: "request_id", label: "Request ID", kind: "text" },
    ],
  },
  {
    key: "repayment",
    section: "Channel",
    label: "Repayment Transactions",
    description: "Live C2B repayment stream for the current business day.",
    endpoint: "/reports/monitor/transactions",
    period: "daily",
    type: "c2b",
    chartMetric: "amount",
    chartLabel: "Amount",
    tableColumns: [
      { key: "occurred_at", label: "Date", kind: "date" },
      { key: "client_name", label: "Client", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "amount", label: "Amount", kind: "money" },
      { key: "provider", label: "Provider", kind: "text" },
      { key: "request_id", label: "Receipt", kind: "text" },
    ],
  },
  {
    key: "crb-status",
    section: "Risk",
    label: "CRB Status",
    description: "Exposure and watchlist posture for borrowers approaching CRB action.",
    endpoint: "/reports/monitor/crb-status",
    period: "daily",
    chartMetric: "days_overdue",
    chartLabel: "Days",
    tableColumns: [
      { key: "client_name", label: "Client", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "officer_name", label: "RO", kind: "text" },
      { key: "balance", label: "Balance", kind: "money" },
      { key: "days_overdue", label: "Days" },
      { key: "crb_status", label: "Status", kind: "text" },
    ],
  },
  {
    key: "ros-monthly-income",
    section: "Income",
    label: "ROs Monthly Income",
    description: "Current month earned income by RO across interest and fee streams.",
    endpoint: "/reports/monitor/income",
    period: "monthly",
    groupBy: "officer",
    chartMetric: "total_income",
    chartLabel: "Income",
    tableColumns: [
      { key: "label", label: "RO Name", kind: "text" },
      { key: "branch_name", label: "Branch", kind: "text" },
      { key: "total_income", label: "Income", kind: "money" },
      { key: "interest_income", label: "Interest", kind: "money" },
      { key: "fee_income", label: "Fees", kind: "money" },
    ],
  },
  {
    key: "monthly-income",
    section: "Income",
    label: "Monthly Income",
    description: "Current month earned income by branch, including fee and penalty mix.",
    endpoint: "/reports/monitor/income",
    period: "monthly",
    groupBy: "branch",
    chartMetric: "total_income",
    chartLabel: "Income",
    tableColumns: [
      { key: "label", label: "Branch Name", kind: "text" },
      { key: "total_income", label: "Income", kind: "money" },
      { key: "interest_income", label: "Interest", kind: "money" },
      { key: "fee_income", label: "Fees", kind: "money" },
      { key: "penalty_income", label: "Penalties", kind: "money" },
    ],
  },
  {
    key: "daily-income",
    section: "Income",
    label: "Daily Income",
    description: "Same-day income signals by branch across interest, fees, and penalties.",
    endpoint: "/reports/monitor/income",
    period: "daily",
    groupBy: "branch",
    chartMetric: "total_income",
    chartLabel: "Income",
    tableColumns: [
      { key: "label", label: "Branch Name", kind: "text" },
      { key: "total_income", label: "Income", kind: "money" },
      { key: "interest_income", label: "Interest", kind: "money" },
      { key: "fee_income", label: "Fees", kind: "money" },
      { key: "penalty_income", label: "Penalties", kind: "money" },
    ],
  },
];

function loadStoredUser(): AuthUser | null {
  try {
    const value = localStorage.getItem(USER_KEY);
    return value ? JSON.parse(value) as AuthUser : null;
  } catch {
    return null;
  }
}

function getTenantId(): string {
  const stored = localStorage.getItem(TENANT_KEY);
  return stored && /^[a-zA-Z0-9_-]{1,64}$/.test(stored) ? stored : DEFAULT_TENANT_ID;
}

function setTenantId(value: string): void {
  const normalized = value.trim() || DEFAULT_TENANT_ID;
  if (/^[a-zA-Z0-9_-]{1,64}$/.test(normalized)) {
    localStorage.setItem(TENANT_KEY, normalized);
  }
}

function shiftDateToBusinessTimezone(date: Date): Date {
  return new Date(date.getTime() + (BUSINESS_TIMEZONE_OFFSET_MINUTES * 60 * 1000));
}

function shiftDateFromBusinessTimezone(date: Date): Date {
  return new Date(date.getTime() - (BUSINESS_TIMEZONE_OFFSET_MINUTES * 60 * 1000));
}

function formatUtcDateInput(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateInput(value: string): Date {
  return new Date(`${value}T12:00:00.000Z`);
}

function defaultRange(period: MonitorPeriod, reference: Date = new Date()) {
  const businessDate = shiftDateToBusinessTimezone(reference);
  const start = new Date(businessDate);
  const end = new Date(businessDate);

  if (period === "monthly") {
    start.setUTCDate(1);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
  }

  return {
    from: formatUtcDateInput(start),
    to: formatUtcDateInput(end),
  };
}

function nextBusinessBoundary(period: MonitorPeriod, reference: Date = new Date()): Date {
  const businessDate = shiftDateToBusinessTimezone(reference);
  const nextBoundary = new Date(businessDate);
  nextBoundary.setUTCHours(0, 0, 0, 0);

  if (period === "monthly") {
    nextBoundary.setUTCMonth(nextBoundary.getUTCMonth() + 1, 1);
  } else {
    nextBoundary.setUTCDate(nextBoundary.getUTCDate() + 1);
  }

  return shiftDateFromBusinessTimezone(nextBoundary);
}

function isCurrentWindowRange(period: MonitorPeriod, from: string, to: string): boolean {
  const current = defaultRange(period);
  return current.from === from && current.to === to;
}

function dateBoundaryIso(value: string, boundary: "start" | "end"): string {
  const suffix = boundary === "start" ? "T00:00:00.000+03:00" : "T23:59:59.999+03:00";
  return new Date(`${value}${suffix}`).toISOString();
}

function money(value: unknown): string {
  const numeric = Number(value || 0);
  return numeric.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatCell(value: unknown, kind: MonitorPage["tableColumns"][number]["kind"]): string {
  if (kind === "money") return money(value);
  if (kind === "percent") return `${Number(value || 0).toFixed(2)}%`;
  if (kind === "date") {
    if (!value) return "-";
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? String(value) : timestampFormatter.format(date);
  }
  if (value === null || typeof value === "undefined" || value === "") return "-";
  return String(value).replace(/_/g, " ");
}

function formatDateInputLabel(value: string): string {
  return dateFormatter.format(parseDateInput(value));
}

function formatWindowLabel(period: MonitorPeriod, from: string, to: string): string {
  if (period === "daily" && from === to) {
    return formatDateInputLabel(from);
  }

  if (period === "monthly") {
    const start = parseDateInput(from);
    const end = parseDateInput(to);
    const sameMonth = start.getUTCFullYear() === end.getUTCFullYear() && start.getUTCMonth() === end.getUTCMonth();
    const expectedEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    if (sameMonth && start.getUTCDate() === 1 && end.getUTCDate() === expectedEnd) {
      return monthFormatter.format(start);
    }
  }

  return `${formatDateInputLabel(from)} - ${formatDateInputLabel(to)}`;
}

function resetCadenceLabel(period: MonitorPeriod): string {
  return period === "daily" ? `Daily at 00:00 ${BUSINESS_TIMEZONE_LABEL}` : `Monthly on day 1 at 00:00 ${BUSINESS_TIMEZONE_LABEL}`;
}

function rowLabel(row: MonitorRow): string {
  return String(
    row.label
    || row.branch_name
    || row.officer_name
    || row.client_name
    || row.request_id
    || row.transaction_id
    || "Item",
  );
}

function rowSubLabel(row: MonitorRow, page: MonitorPage): string {
  if (page.groupBy === "officer") {
    return row.branch_name ? `Branch ${row.branch_name}` : "Relationship officer";
  }
  if (page.groupBy === "branch") {
    return row.branch_code ? String(row.branch_code) : page.description;
  }
  if (page.key === "crb-status") {
    return [row.branch_name, row.officer_name].filter(Boolean).join(" | ") || "Client risk posture";
  }
  if (page.type) {
    return [row.branch_name, formatCell(row.occurred_at, "date")].filter(Boolean).join(" | ");
  }
  return page.description;
}

function csvValue(value: unknown): string {
  const raw = value === null || typeof value === "undefined" ? "" : String(value);
  return `"${raw.replace(/"/g, '""')}"`;
}

function toCsv(rows: MonitorRow[], columns: MonitorPage["tableColumns"]): string {
  const header = ["#ID", ...columns.map((column) => column.label)].map(csvValue).join(",");
  const body = rows.map((row, index) => [
    index + 1,
    ...columns.map((column) => formatCell(row[column.key], column.kind)),
  ].map(csvValue).join(","));
  return [header, ...body].join("\n");
}

function cardToneForMetric(value: number, label: string): MonitorCardTone {
  if (label.toLowerCase().includes("watch") || label.toLowerCase().includes("crb")) return "danger";
  if (value >= 90) return "accent";
  if (value >= 60) return "gold";
  return "navy";
}

function buildSummaryCards(page: MonitorPage, summary: Record<string, any>, rows: MonitorRow[]): SummaryCard[] {
  const totalIncome = rows.reduce((sum, row) => sum + Number(row.total_income || 0), 0);
  const totalInterest = rows.reduce((sum, row) => sum + Number(row.interest_income || 0), 0);
  const totalFees = rows.reduce((sum, row) => sum + Number(row.fee_income || 0), 0);
  const highestMetric = rows.reduce((max, row) => Math.max(max, Number(row[page.chartMetric] || 0)), 0);
  const currentCount = Number(summary.total_count ?? summary.repayment_count ?? summary.crb_eligible ?? rows.length);

  if (page.endpoint.includes("collection-rate")) {
    const rate = Number(summary.collection_rate || 0);
    return [
      {
        label: "Collected",
        value: money(summary.total_collected ?? 0),
        detail: `${currentCount} repayment events in window`,
        tone: "accent",
      },
      {
        label: "Expected",
        value: money(summary.total_due ?? 0),
        detail: `Across ${Number(summary.rows ?? rows.length)} visible rows`,
        tone: "navy",
      },
      {
        label: "Collection Rate",
        value: `${rate.toFixed(2)}%`,
        detail: rate >= 90 ? "On pace for the day" : "Needs intervention before close",
        tone: cardToneForMetric(rate, page.label),
      },
      {
        label: "Active Rows",
        value: String(summary.active_rows ?? rows.filter((row) => Number(row.total_collected || 0) > 0).length),
        detail: "Rows with actual collection movement",
        tone: "gold",
      },
    ];
  }

  if (page.endpoint.includes("income")) {
    return [
      {
        label: "Total Income",
        value: money(summary.total_amount ?? totalIncome),
        detail: page.period === "daily" ? "Same-day booked income" : "Month-to-date booked income",
        tone: "accent",
      },
      {
        label: "Interest",
        value: money(totalInterest),
        detail: "Interest earnings in the active window",
        tone: "navy",
      },
      {
        label: "Fees",
        value: money(totalFees),
        detail: "Registration and processing fee contribution",
        tone: "gold",
      },
      {
        label: "Active Rows",
        value: String(summary.active_rows ?? rows.filter((row) => Number(row.total_income || 0) > 0).length),
        detail: "Income lines with recorded activity",
        tone: "navy",
      },
    ];
  }

  if (page.endpoint.includes("transactions")) {
    const successCount = rows.filter((row) => {
      const status = String(row.status || "").trim().toLowerCase();
      return status === "success" || status === "received";
    }).length;
    return [
      {
        label: "Total Amount",
        value: money(summary.total_amount ?? 0),
        detail: `${Number(summary.transactions ?? rows.length)} transactions in scope`,
        tone: "accent",
      },
      {
        label: "Successful",
        value: String(successCount),
        detail: page.type === "b2c" ? "Completed payouts" : "Received repayments",
        tone: "gold",
      },
      {
        label: "Largest Ticket",
        value: money(highestMetric),
        detail: "Highest single transaction value in view",
        tone: "navy",
      },
      {
        label: "Window",
        value: page.period === "daily" ? "Daily" : "Monthly",
        detail: "Always tied to the current business date selection",
        tone: "navy",
      },
    ];
  }

  if (page.key === "crb-status") {
    return [
      {
        label: "Total Balance",
        value: money(summary.total_balance ?? 0),
        detail: `${Number(summary.total_loans ?? rows.length)} monitored loans`,
        tone: "navy",
      },
      {
        label: "CRB Eligible",
        value: String(summary.crb_eligible ?? 0),
        detail: "Loans already beyond the tolerance line",
        tone: "danger",
      },
      {
        label: "Watchlist",
        value: String(Number(summary.watchlist ?? 0) + Number(summary.default_watch ?? 0)),
        detail: "Borrowers needing immediate follow-up",
        tone: "gold",
      },
      {
        label: "Performing",
        value: String(summary.performing ?? 0),
        detail: "Still current within the monitored cohort",
        tone: "accent",
      },
    ];
  }

  return [
    {
      label: "Total Amount",
      value: money(summary.total_amount ?? 0),
      detail: page.period === "daily" ? "Current business day volume" : "Current month volume",
      tone: "accent",
    },
    {
      label: "Loan Count",
      value: String(summary.total_count ?? rows.reduce((sum, row) => sum + Number(row.loan_count || 0), 0)),
      detail: "Total loan records in the visible set",
      tone: "navy",
    },
    {
      label: "Borrowers",
      value: String(rows.reduce((sum, row) => sum + Number(row.borrower_count || 0), 0)),
      detail: "Distinct borrower volume in the active window",
      tone: "gold",
    },
    {
      label: "Active Rows",
      value: String(summary.active_rows ?? rows.filter((row) => Number(row.total_disbursed || 0) > 0).length),
      detail: "Visible branches or officers with real movement",
      tone: "navy",
    },
  ];
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = new Headers(options.headers || {});
  headers.set("Content-Type", "application/json");
  headers.set("X-Tenant-ID", getTenantId());
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(String(payload?.message || `Request failed with ${response.status}`));
  }
  return response.json() as Promise<T>;
}

async function apiDownload(path: string): Promise<void> {
  const token = localStorage.getItem(TOKEN_KEY);
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      Authorization: token ? `Bearer ${token}` : "",
      "X-Tenant-ID": getTenantId(),
    },
  });
  if (!response.ok) {
    throw new Error(`Download failed with ${response.status}`);
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "monitor-report";
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(href);
}

function queryPath(
  page: MonitorPage,
  dateFrom: string,
  dateTo: string,
  branchId: string,
  officerId: string,
  format?: string,
): string {
  const params = new URLSearchParams();
  params.set("period", page.period);
  params.set("dateFrom", dateBoundaryIso(dateFrom, "start"));
  params.set("dateTo", dateBoundaryIso(dateTo, "end"));
  if (page.groupBy) params.set("groupBy", page.groupBy);
  if (page.type) params.set("type", page.type);
  if (branchId !== "all") params.set("branchId", branchId);
  if (officerId !== "all") params.set("officerId", officerId);
  if (page.endpoint.includes("transactions") || page.endpoint.includes("crb-status")) params.set("limit", "500");
  if (format) params.set("format", format);
  return `${page.endpoint}?${params.toString()}`;
}

function metricTone(status: unknown): MonitorCardTone {
  if (status === "target_met") return "accent";
  if (status === "average") return "gold";
  if (status === "crb_eligible") return "danger";
  return "navy";
}

function SectionedNav({
  selectedKey,
  onChange,
}: {
  selectedKey: string;
  onChange: (nextKey: string) => void;
}) {
  const groupedPages = useMemo(() => {
    const sections = new Map<MonitorSection, MonitorPage[]>();
    for (const page of pages) {
      const current = sections.get(page.section) || [];
      current.push(page);
      sections.set(page.section, current);
    }
    return [...sections.entries()];
  }, []);

  return (
    <nav className="sidebar-nav" aria-label="Monitor sections">
      {groupedPages.map(([section, entries]) => (
        <section key={section} className="nav-section">
          <h2>{section}</h2>
          <div className="nav-buttons">
            {entries.map((page) => (
              <button
                key={page.key}
                type="button"
                className={page.key === selectedKey ? "active" : ""}
                onClick={() => {
                  startTransition(() => onChange(page.key));
                }}
              >
                <strong>{page.label}</strong>
                <span>{page.period === "daily" ? "Daily reset" : "Monthly reset"}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </nav>
  );
}

function LoginView({ onLogin }: { onLogin: (user: AuthUser, token: string, refreshToken?: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tenantId, setTenantIdInput] = useState(getTenantId());
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      setTenantId(tenantId);
      const response = await apiRequest<{ token: string; refreshToken?: string; user: AuthUser }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      onLogin(response.user, response.token, response.refreshToken);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Login failed.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-brand">
        <div className="brand-mark-wrap">
          <img src="/afriserve-mark.svg" alt="" />
        </div>
        <div className="login-brand-copy">
          <h1>Afriserve Monitor</h1>
          <p>Daily and monthly branch intelligence tuned to the Nairobi business day.</p>
          <ul className="login-points">
            <li>Branch, RO, collections, income, risk, and channel performance in one surface.</li>
            <li>Operational branch visibility only, with report windows anchored to business time.</li>
            <li>Designed to scan fast in morning standups and stay readable late in the day.</li>
          </ul>
        </div>
      </section>
      <form className="login-card" onSubmit={submit}>
        <div className="login-card-header">
          <p>Secure access</p>
          <h2>Sign in to the monitor</h2>
        </div>
        <label>
          Tenant
          <input
            value={tenantId}
            onChange={(event) => setTenantIdInput(event.target.value)}
            autoComplete="organization"
          />
        </label>
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button type="submit" disabled={isSubmitting} className="primary-button">
          {isSubmitting ? "Signing in..." : "Continue"}
        </button>
      </form>
    </main>
  );
}

function MonitorChart({ rows, page }: { rows: MonitorRow[]; page: MonitorPage }) {
  const rankedRows = useMemo(() => {
    return [...rows]
      .sort((left, right) => Number(right[page.chartMetric] || 0) - Number(left[page.chartMetric] || 0))
      .slice(0, 8);
  }, [page.chartMetric, rows]);
  const maxValue = Math.max(1, ...rankedRows.map((row) => Number(row[page.chartMetric] || 0)));
  const metricKind = page.tableColumns.find((column) => column.key === page.chartMetric)?.kind;

  return (
    <section className="chart-panel" aria-label={`${page.label} signal board`}>
      <div className="panel-header">
        <div>
          <h2>Signal Board</h2>
          <p>Top visible rows by {page.chartLabel.toLowerCase()} in the active window.</p>
        </div>
      </div>
      {rankedRows.length === 0 ? (
        <div className="empty-state">
          <strong>No activity in this window.</strong>
          <span>Change the dates or reset back to the current business period.</span>
        </div>
      ) : (
        <div className="signal-list">
          {rankedRows.map((row, index) => {
            const value = Number(row[page.chartMetric] || 0);
            const width = Math.max(6, Math.round((value / maxValue) * 100));
            const tone = metricTone(row.performance_status ?? row.crb_status);
            return (
              <article className="signal-row" key={`${rowLabel(row)}-${index}`}>
                <div className={`signal-rank tone-${tone}`}>{String(index + 1).padStart(2, "0")}</div>
                <div className="signal-copy">
                  <strong>{rowLabel(row)}</strong>
                  <span>{rowSubLabel(row, page)}</span>
                </div>
                <div className="signal-bar-track">
                  <div className={`signal-bar-fill tone-${tone}`} style={{ width: `${width}%` }} />
                </div>
                <div className="signal-value">{formatCell(value, metricKind)}</div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function MonitorInsights({
  page,
  rows,
  dateFrom,
  dateTo,
  branchLabel,
  officerLabel,
  loadedAt,
}: {
  page: MonitorPage;
  rows: MonitorRow[];
  dateFrom: string;
  dateTo: string;
  branchLabel: string;
  officerLabel: string;
  loadedAt: string | null;
}) {
  const topRow = useMemo(() => {
    return [...rows].sort((left, right) => Number(right[page.chartMetric] || 0) - Number(left[page.chartMetric] || 0))[0] || null;
  }, [page.chartMetric, rows]);
  const currentWindow = isCurrentWindowRange(page.period, dateFrom, dateTo);
  const nextReset = nextBusinessBoundary(page.period);

  return (
    <aside className="insight-panel">
      <div className="panel-header">
        <div>
          <h2>Monitor Logic</h2>
          <p>Window state, filters, and what will roll next.</p>
        </div>
      </div>
      <dl className="insight-list">
        <div>
          <dt>Window</dt>
          <dd>{formatWindowLabel(page.period, dateFrom, dateTo)}</dd>
        </div>
        <div>
          <dt>Reset cadence</dt>
          <dd>{page.period === "daily" ? `Daily at 00:00 ${BUSINESS_TIMEZONE_LABEL}` : "Monthly on day 1 at 00:00 EAT"}</dd>
        </div>
        <div>
          <dt>Current-period lock</dt>
          <dd>{currentWindow ? "Following live business time" : "Custom date range pinned"}</dd>
        </div>
        <div>
          <dt>Next boundary</dt>
          <dd>{timestampFormatter.format(nextReset)}</dd>
        </div>
        <div>
          <dt>Branch filter</dt>
          <dd>{branchLabel}</dd>
        </div>
        <div>
          <dt>RO filter</dt>
          <dd>{officerLabel}</dd>
        </div>
        <div>
          <dt>Last refresh</dt>
          <dd>{loadedAt ? timestampFormatter.format(new Date(loadedAt)) : "Waiting for first response"}</dd>
        </div>
      </dl>
      <div className="insight-highlight">
        <strong>{topRow ? rowLabel(topRow) : "No visible leader yet"}</strong>
        <span>
          {topRow
            ? `Strongest ${page.chartLabel.toLowerCase()} signal in the current view.`
            : "Once records land, the strongest visible signal appears here."}
        </span>
      </div>
    </aside>
  );
}

function MonitorTable({
  rows,
  page,
  search,
  setSearch,
}: {
  rows: MonitorRow[];
  page: MonitorPage;
  search: string;
  setSearch: (value: string) => void;
}) {
  const deferredSearch = useDeferredValue(search);
  const filteredRows = useMemo(() => {
    const needle = deferredSearch.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => JSON.stringify(row).toLowerCase().includes(needle));
  }, [rows, deferredSearch]);

  return (
    <section className="table-wrap">
      <div className="table-tools">
        <div className="table-meta">
          <strong>Rows in view</strong>
          <span>{filteredRows.length} of {rows.length}</span>
        </div>
        <label className="search-box">
          Search
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search visible rows"
          />
        </label>
      </div>
      <div className="data-table-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              {page.tableColumns.map((column) => <th key={column.key}>{column.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row, index) => (
              <tr key={`${rowLabel(row)}-${index}`}>
                <td>{index + 1}</td>
                {page.tableColumns.map((column) => (
                  <td key={column.key}>{formatCell(row[column.key], column.kind)}</td>
                ))}
              </tr>
            ))}
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={page.tableColumns.length + 1} className="empty-cell">
                  No records found for the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function App() {
  const [token, setToken] = useState(localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(loadStoredUser());
  const [selectedKey, setSelectedKey] = useState(pages[0].key);
  const selectedPage = pages.find((page) => page.key === selectedKey) || pages[0];
  const [dateFrom, setDateFrom] = useState(defaultRange(selectedPage.period).from);
  const [dateTo, setDateTo] = useState(defaultRange(selectedPage.period).to);
  const [branchId, setBranchId] = useState("all");
  const [officerId, setOfficerId] = useState("all");
  const [directory, setDirectory] = useState<DirectoryResponse | null>(null);
  const [report, setReport] = useState<MonitorResponse | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const dateFromRef = useRef(dateFrom);
  const dateToRef = useRef(dateTo);

  useEffect(() => {
    dateFromRef.current = dateFrom;
  }, [dateFrom]);

  useEffect(() => {
    dateToRef.current = dateTo;
  }, [dateTo]);

  useEffect(() => {
    const nextDefault = defaultRange(selectedPage.period);
    setDateFrom(nextDefault.from);
    setDateTo(nextDefault.to);
    setSearch("");
  }, [selectedPage.key, selectedPage.period]);

  useEffect(() => {
    let timerId = 0;
    let disposed = false;

    const scheduleReset = () => {
      const activeDefault = defaultRange(selectedPage.period);
      const nextBoundary = nextBusinessBoundary(selectedPage.period);
      const delay = Math.max(1_000, nextBoundary.getTime() - Date.now() + 1_000);

      timerId = window.setTimeout(() => {
        if (disposed) return;
        const nextDefault = defaultRange(selectedPage.period);
        if (dateFromRef.current === activeDefault.from && dateToRef.current === activeDefault.to) {
          setDateFrom(nextDefault.from);
          setDateTo(nextDefault.to);
        }
        scheduleReset();
      }, delay);
    };

    scheduleReset();

    return () => {
      disposed = true;
      window.clearTimeout(timerId);
    };
  }, [selectedPage.period]);

  useEffect(() => {
    if (!token) return;
    apiRequest<DirectoryResponse>("/reports/monitor/branches")
      .then(setDirectory)
      .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to load monitor directory."));
  }, [token]);

  const visibleOfficers = useMemo(() => {
    const officers = directory?.officers || [];
    if (branchId === "all") return officers;
    return officers.filter((officer) => String(officer.branch_id || "") === branchId);
  }, [branchId, directory?.officers]);

  useEffect(() => {
    if (officerId === "all") return;
    if (!visibleOfficers.some((officer) => String(officer.id) === officerId)) {
      setOfficerId("all");
    }
  }, [officerId, visibleOfficers]);

  useEffect(() => {
    if (!token) return;
    if (dateFrom > dateTo) return;
    const controller = new AbortController();
    setIsLoading(true);
    setError("");

    apiRequest<MonitorResponse>(
      queryPath(selectedPage, dateFrom, dateTo, branchId, officerId),
      { signal: controller.signal },
    )
      .then((payload) => {
        setReport(payload);
        setLoadedAt(new Date().toISOString());
      })
      .catch((requestError) => {
        if ((requestError as Error).name !== "AbortError") {
          setError(requestError instanceof Error ? requestError.message : "Unable to load report.");
        }
      })
      .finally(() => setIsLoading(false));

    return () => controller.abort();
  }, [token, selectedPage, dateFrom, dateTo, branchId, officerId, refreshNonce]);

  function handleLogin(nextUser: AuthUser, nextToken: string, refreshToken?: string) {
    localStorage.setItem(TOKEN_KEY, nextToken);
    localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    setToken(nextToken);
    setUser(nextUser);
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setUser(null);
  }

  function resetWindow() {
    const nextDefault = defaultRange(selectedPage.period);
    setDateFrom(nextDefault.from);
    setDateTo(nextDefault.to);
  }

  async function copyRows() {
    await navigator.clipboard.writeText(toCsv(report?.rows || [], selectedPage.tableColumns));
  }

  async function download(format: "csv" | "pdf" | "xlsx") {
    await apiDownload(queryPath(selectedPage, dateFrom, dateTo, branchId, officerId, format));
  }

  if (!token || !user) {
    return <LoginView onLogin={handleLogin} />;
  }

  const rows = report?.rows || [];
  const summary = report?.summary || {};
  const summaryCards = buildSummaryCards(selectedPage, summary, rows);
  const dateRangeError = dateFrom > dateTo ? "The start date must be on or before the end date." : "";
  const branchLabel = branchId === "all"
    ? `All ${directory?.branches.length || 0} visible branches`
    : (directory?.branches.find((branch) => String(branch.id) === branchId)?.branch_name || "Selected branch");
  const officerLabel = officerId === "all"
    ? `All ${visibleOfficers.length || 0} visible ROs`
    : (visibleOfficers.find((officer) => String(officer.id) === officerId)?.officer_name || "Selected RO");
  const currentWindow = isCurrentWindowRange(selectedPage.period, dateFrom, dateTo);
  const canRunActions = !dateRangeError;

  return (
    <main className="monitor-shell">
      <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-mark-wrap compact">
            <img src="/afriserve-mark.svg" alt="" />
          </div>
          <div>
            <strong>Afriserve</strong>
            <span>Performance Monitor</span>
          </div>
        </div>

        <div className="user-panel">
          <strong>{user.full_name}</strong>
          <span>{user.role}</span>
          <span>Tenant {getTenantId()}</span>
        </div>

        <SectionedNav selectedKey={selectedPage.key} onChange={setSelectedKey} />

        <button type="button" className="logout-nav" onClick={logout}>Log out</button>
      </aside>

      <section className="content">
        <header className="hero-panel">
          <div className="hero-copy">
            <span className="hero-kicker">{selectedPage.section} monitor</span>
            <h1>{selectedPage.label}</h1>
            <p>{selectedPage.description}</p>
            <div className="hero-chips">
              <span className={`hero-chip ${currentWindow ? "live" : "custom"}`}>
                {currentWindow ? "Live current window" : "Custom window"}
              </span>
              <span className="hero-chip">{formatWindowLabel(selectedPage.period, dateFrom, dateTo)}</span>
              <span className="hero-chip">Nairobi business time</span>
            </div>
            <div className="hero-metrics" aria-label="Current monitor scope">
              <div>
                <span>Reset cadence</span>
                <strong>{resetCadenceLabel(selectedPage.period)}</strong>
              </div>
              <div>
                <span>Visible branches</span>
                <strong>{directory?.branches.length || 0}</strong>
              </div>
              <div>
                <span>Visible ROs</span>
                <strong>{visibleOfficers.length || 0}</strong>
              </div>
            </div>
          </div>
          <div className="hero-actions">
            <button type="button" className="primary-button" onClick={resetWindow} disabled={!canRunActions && currentWindow}>
              {selectedPage.period === "daily" ? "Reset to today" : "Reset to this month"}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setRefreshNonce((value) => value + 1)}
              disabled={!canRunActions}
            >
              Refresh data
            </button>
          </div>
        </header>

        <section className="filters-panel">
          <div className="panel-header">
            <div>
              <h2>Active Window</h2>
              <p>
                {selectedPage.period === "daily"
                  ? `Daily reports roll at 00:00 ${BUSINESS_TIMEZONE_LABEL}.`
                  : "Monthly reports roll to the new month at Nairobi midnight on day one."}
              </p>
            </div>
          </div>

          <div className="filters">
            <label>
              From
              <input type="date" value={dateFrom} max={dateTo} onChange={(event) => setDateFrom(event.target.value)} />
            </label>
            <label>
              To
              <input type="date" value={dateTo} min={dateFrom} onChange={(event) => setDateTo(event.target.value)} />
            </label>
            <label>
              Branch
              <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                <option value="all">All branches</option>
                {(directory?.branches || []).map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.branch_name || branch.label}</option>
                ))}
              </select>
            </label>
            <label>
              RO
              <select value={officerId} onChange={(event) => setOfficerId(event.target.value)}>
                <option value="all">All ROs</option>
                {visibleOfficers.map((officer) => (
                  <option key={officer.id} value={officer.id}>{officer.officer_name || officer.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="filter-footer">
            <span>Operational branches and assigned officers only</span>
            <span>Branch scope: {branchLabel}</span>
            <span>RO scope: {officerLabel}</span>
            <span>Next reset: {timestampFormatter.format(nextBusinessBoundary(selectedPage.period))}</span>
          </div>
        </section>

        <section className="summary-strip">
          {summaryCards.map((card) => (
            <article key={card.label} className={`summary-card tone-${card.tone}`}>
              <span>{card.label}</span>
              <strong>{card.value}</strong>
              <small>{card.detail}</small>
            </article>
          ))}
        </section>

        {(dateRangeError || error) && <p className="banner-error">{dateRangeError || error}</p>}

        <section className="analysis-grid">
          {isLoading && canRunActions
            ? <div className="loading-panel">Loading live report...</div>
            : <MonitorChart rows={rows} page={selectedPage} />}
          <MonitorInsights
            page={selectedPage}
            rows={rows}
            dateFrom={dateFrom}
            dateTo={dateTo}
            branchLabel={branchLabel}
            officerLabel={officerLabel}
            loadedAt={loadedAt}
          />
        </section>

        <div className="action-row">
          <button type="button" className="secondary-button" onClick={copyRows} disabled={!canRunActions}>Copy CSV</button>
          <button type="button" className="secondary-button" onClick={() => download("csv")} disabled={!canRunActions}>Export CSV</button>
          <button type="button" className="secondary-button" onClick={() => download("xlsx")} disabled={!canRunActions}>Export Excel</button>
          <button type="button" className="secondary-button" onClick={() => download("pdf")} disabled={!canRunActions}>Export PDF</button>
          <button type="button" className="secondary-button" onClick={() => window.print()}>Print view</button>
        </div>

        <MonitorTable rows={rows} page={selectedPage} search={search} setSearch={setSearch} />
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
