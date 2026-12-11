import { createMultiSheetXlsxWorkbook } from "./xlsxService.js";
import { createPagedPdfDocument } from "./pdfService.js";
import type {
  StatementIntelligenceExportPayload,
  StatementIntelligenceExportSection,
} from "./statementIntelligenceService.js";

type StatementIntelligenceExportFormat = "pdf" | "xlsx";

type StatementIntelligenceExportDocument = {
  contentType: string;
  filename: string;
  body: Buffer;
};

function normalizeCell(value: unknown): string {
  if (value === null || typeof value === "undefined") {
    return "";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  return String(value);
}

function sanitizeSheetName(value: string): string {
  return String(value || "")
    .replace(/[\\/*?:[\]]/g, "")
    .trim()
    .slice(0, 31) || "Report";
}

function sanitizeFileBase(value: string): string {
  return String(value || "")
    // Strip filesystem control characters before using user supplied titles in filenames.
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "statement-intelligence";
}

function sectionToRows(section: StatementIntelligenceExportSection): Array<Record<string, unknown>> {
  return Array.isArray(section.rows) ? section.rows : [];
}

function sectionToLines(section: StatementIntelligenceExportSection): string[] {
  const headers = Array.isArray(section.headers) ? section.headers : [];
  const rows = sectionToRows(section);
  const lines = [section.title];
  if (headers.length > 0) {
    lines.push(headers.join(" | "));
  }
  for (const row of rows) {
    lines.push(headers.map((header) => normalizeCell(row[header])).join(" | "));
  }
  return lines;
}

function buildPdfPages(payload: StatementIntelligenceExportPayload): string[][] {
  const pages: string[][] = [];
  const summaryLines = [
    payload.title,
    `Generated: ${payload.generatedAt}`,
    "",
  ];

  if (Object.keys(payload.filters || {}).length > 0) {
    summaryLines.push("Filters");
    for (const [key, value] of Object.entries(payload.filters || {})) {
      summaryLines.push(`${key}: ${normalizeCell(value)}`);
    }
    summaryLines.push("");
  }

  pages.push(summaryLines);

  for (const section of payload.sections) {
    const sectionLines = sectionToLines(section);
    const chunkSize = 36;
    for (let index = 0; index < sectionLines.length; index += chunkSize) {
      const chunk = sectionLines.slice(index, index + chunkSize);
      if (index > 0 && chunk.length > 0) {
        chunk[0] = `${chunk[0]} (continued)`;
      }
      pages.push(chunk);
    }
  }

  return pages;
}

export function buildStatementIntelligenceExportDocument(
  payload: StatementIntelligenceExportPayload,
  format: StatementIntelligenceExportFormat,
): StatementIntelligenceExportDocument {
  const safeTitle = sanitizeFileBase(payload.title);
  if (format === "xlsx") {
    return {
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeTitle}.xlsx`,
      body: createMultiSheetXlsxWorkbook({
        title: payload.title,
        sheets: payload.sections.map((section) => ({
          name: sanitizeSheetName(section.sheetName),
          headers: section.headers,
          rows: section.rows,
        })),
      }),
    };
  }

  return {
    contentType: "application/pdf",
    filename: `${safeTitle}.pdf`,
    body: createPagedPdfDocument({
      title: payload.title,
      pages: buildPdfPages(payload),
      generatedAtIso: payload.generatedAt,
    }),
  };
}

export {
  type StatementIntelligenceExportDocument,
  type StatementIntelligenceExportFormat,
};

