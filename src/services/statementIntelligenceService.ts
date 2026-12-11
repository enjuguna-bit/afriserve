import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { stripFormatting } from "../utils/sanitize.js";
import { resolveRepoDataDir } from "../utils/projectPaths.js";

type StatementCategory = "loan" | "healthcare" | "education" | "government" | "utilities" | "other";
type TransactionDirection = "inflow" | "outflow" | "neutral";
type TransactionKind = "repayment" | "disbursement" | "payment" | "fee" | "charge" | "transfer" | "deposit" | "refund" | "other";
type PdfTextMatrix = [number, number, number, number, number, number];

type PdfObjectRecord = {
  objectNumber: number;
  generationNumber: number;
  dictionary: string;
  stream: Buffer | null;
};

type PdfFontInfo = {
  objectNumber: number;
  subtype: string | null;
  baseFont: string | null;
  encoding: string | null;
  toUnicodeObjectNumber: number | null;
  decodeWidth: 1 | 2;
};

type PdfPageInfo = {
  objectNumber: number;
  contentObjectNumbers: number[];
  fontResourceMap: Map<string, number>;
};

type MerchantCacheEntry = {
  normalizedMerchant: string;
  canonicalName: string;
  category: StatementCategory;
  confidence: number;
  source: "dictionary" | "online" | "cache";
};

type MerchantCacheStore = Record<string, MerchantCacheEntry>;

export type StatementIntelligenceTransaction = {
  id: string;
  pageNumber: number;
  dateTimeIso: string | null;
  dateLabel: string;
  receiptNumber: string | null;
  reference: string | null;
  rawText: string;
  description: string;
  partyName: string;
  normalizedPartyName: string;
  category: StatementCategory;
  kind: TransactionKind;
  direction: TransactionDirection;
  amount: number;
  confidence: number;
  evidence: string[];
  statementSource: "mpesa" | "cemes";
  isDuringArrears: boolean;
  cemesLoanRef: string | null;
};

export type StatementCategorySummary = {
  category: StatementCategory;
  label: string;
  transactionCount: number;
  totalAmount: number;
  averageConfidence: number;
  uniqueParties: number;
};

export type StatementLenderSummary = {
  lender: string;
  normalizedLender: string;
  transactionCount: number;
  totalAmount: number;
  averageConfidence: number;
};

export type StatementArrearsWindow = {
  id: string;
  loanRef: string | null;
  loanId: string | null;
  product: string | null;
  startDateIso: string | null;
  endDateIso: string | null;
  borrowDateIso: string | null;
  clearDateIso: string | null;
  principal: number;
  interest: number;
  installmentAmount: number;
  loanBalance: number;
  arrears: number;
  status: string | null;
};

export type StatementMpesaSource = {
  fileName: string | null;
  customerName: string | null;
  mobileNumber: string | null;
  emailAddress: string | null;
  statementPeriod: {
    from: string | null;
    to: string | null;
  };
  requestDate: string | null;
  totalLines: number;
};

export type StatementCemesLoanSummary = {
  loanRef: string | null;
  product: string | null;
  borrowDateIso: string | null;
  clearDateIso: string | null;
  principal: number;
  interest: number;
  installmentAmount: number;
  loanBalance: number;
  arrears: number;
  status: string | null;
};

export type StatementCemesSource = {
  fileName: string | null;
  customerName: string | null;
  accountNumber: string | null;
  currentLoan: StatementCemesLoanSummary | null;
  loanSummaries: StatementCemesLoanSummary[];
  statementRows: number;
};

export type StatementIntelligenceAnalysis = {
  generatedAt: string;
  source: {
    mpesa: StatementMpesaSource;
    cemes: StatementCemesSource | null;
  };
  transactions: StatementIntelligenceTransaction[];
  categorySummaries: StatementCategorySummary[];
  lenderSummaries: StatementLenderSummary[];
  arrears: {
    available: boolean;
    grandTotal: number;
    transactionCount: number;
    windows: StatementArrearsWindow[];
    transactions: StatementIntelligenceTransaction[];
    lenderSummaries: StatementLenderSummary[];
  } | null;
  totals: {
    totalIncoming: number;
    totalOutgoing: number;
    classifiedAmount: number;
    averageConfidence: number;
  };
};

export type StatementIntelligenceExportSection = {
  sheetName: string;
  title: string;
  headers: string[];
  rows: Array<Record<string, unknown>>;
};

export type StatementIntelligenceExportPayload = {
  title: string;
  generatedAt: string;
  filters: Record<string, unknown>;
  sections: StatementIntelligenceExportSection[];
};

const CATEGORY_LABELS: Record<StatementCategory, string> = {
  loan: "Loans",
  healthcare: "Healthcare",
  education: "Education",
  government: "Government Services",
  utilities: "Utilities",
  other: "Other",
};

const FILE_PATH = fileURLToPath(import.meta.url);
const CACHE_FILE = path.join(resolveRepoDataDir(path.dirname(FILE_PATH)), "statement-intelligence-merchant-cache.json");

const MPESA_LOAN_ALIASES: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /FULIZA|M-?PESA OVERDRAW|OVERDRAFT OF CREDIT PARTY|OD LOAN REPAYMENT/i, canonical: "Fuliza" },
  { pattern: /KCB\s*M[- ]?PESA/i, canonical: "KCB M-Pesa" },
  { pattern: /M[- ]?KOPA/i, canonical: "M-KOPA" },
  { pattern: /SUN KING/i, canonical: "Sun King" },
  { pattern: /WATU/i, canonical: "Watu" },
  { pattern: /JUHUDI/i, canonical: "Juhudi" },
  { pattern: /NJB/i, canonical: "NJB" },
  { pattern: /BIASHARA FOCUS/i, canonical: "Biashara Focus" },
  { pattern: /FANUKA/i, canonical: "Fanuka" },
  { pattern: /CO[- ]?OPERATIVE BANK/i, canonical: "Co-operative Bank" },
  { pattern: /BRANCH/i, canonical: "Branch" },
  { pattern: /TALA/i, canonical: "Tala" },
  { pattern: /M[- ]?SHWARI/i, canonical: "M-Shwari" },
];

const CATEGORY_KEYWORDS: Record<StatementCategory, Array<{ pattern: RegExp; canonical: string; confidence: number }>> = {
  loan: [
    { pattern: /FULIZA|OVERDRAFT OF CREDIT PARTY|M-?PESA OVERDRAW|OD LOAN REPAYMENT/i, canonical: "Fuliza", confidence: 98 },
    { pattern: /TALA/i, canonical: "Tala", confidence: 97 },
    { pattern: /BRANCH/i, canonical: "Branch", confidence: 97 },
    { pattern: /M[- ]?SHWARI/i, canonical: "M-Shwari", confidence: 97 },
    { pattern: /KCB\s*M[- ]?PESA/i, canonical: "KCB M-Pesa", confidence: 97 },
    { pattern: /M[- ]?KOPA/i, canonical: "M-KOPA", confidence: 96 },
    { pattern: /WATU/i, canonical: "Watu", confidence: 95 },
    { pattern: /JUHUDI/i, canonical: "Juhudi", confidence: 95 },
    { pattern: /NJB/i, canonical: "NJB", confidence: 92 },
    { pattern: /BIASHARA FOCUS/i, canonical: "Biashara Focus", confidence: 92 },
    { pattern: /FANUKA/i, canonical: "Fanuka", confidence: 92 },
    { pattern: /CO[- ]?OPERATIVE BANK/i, canonical: "Co-operative Bank", confidence: 90 },
    { pattern: /SUN KING/i, canonical: "Sun King", confidence: 90 },
  ],
  healthcare: [
    { pattern: /\bHOSPITAL\b/i, canonical: "Hospital", confidence: 96 },
    { pattern: /\bCLINIC\b/i, canonical: "Clinic", confidence: 96 },
    { pattern: /\bPHARMACY\b/i, canonical: "Pharmacy", confidence: 96 },
    { pattern: /\bLAB(ORATORY)?\b/i, canonical: "Laboratory", confidence: 94 },
    { pattern: /\bMEDICAL\s+CENTER\b/i, canonical: "Medical Center", confidence: 95 },
    { pattern: /\bDISPENSARY\b/i, canonical: "Dispensary", confidence: 95 },
  ],
  education: [
    { pattern: /SCHOOL FEES?/i, canonical: "School Fees", confidence: 97 },
    { pattern: /\bUNIVERSITY\b/i, canonical: "University", confidence: 96 },
    { pattern: /\bCOLLEGE\b/i, canonical: "College", confidence: 96 },
    { pattern: /\bTVET\b/i, canonical: "TVET", confidence: 96 },
    { pattern: /\bACADEMY\b/i, canonical: "Academy", confidence: 95 },
    { pattern: /EXAM(INATION)? FEES?/i, canonical: "Examination Fees", confidence: 95 },
    { pattern: /\bTUITION\b/i, canonical: "Tuition", confidence: 94 },
    { pattern: /\bSCHOOL\b/i, canonical: "School", confidence: 84 },
  ],
  government: [
    { pattern: /ECITIZEN|E-?CITIZEN/i, canonical: "eCitizen", confidence: 98 },
    { pattern: /\bPASSPORT\b/i, canonical: "Passport Services", confidence: 97 },
    { pattern: /\bIMMIGRATION\b/i, canonical: "Immigration", confidence: 97 },
    { pattern: /\bNTSA\b/i, canonical: "NTSA", confidence: 97 },
    { pattern: /\bKRA\b/i, canonical: "KRA", confidence: 97 },
    { pattern: /\bCOUNTY\b/i, canonical: "County Government", confidence: 92 },
    { pattern: /BUSINESS PERMIT/i, canonical: "Business Permit", confidence: 96 },
    { pattern: /POLICE CLEARANCE/i, canonical: "Police Clearance", confidence: 96 },
    { pattern: /HUDUMA/i, canonical: "Huduma", confidence: 92 },
    { pattern: /DIGITAL SERVICE/i, canonical: "Government Digital Service", confidence: 88 },
  ],
  utilities: [
    { pattern: /KENYA POWER|KPLC|ELECTRICITY/i, canonical: "Kenya Power", confidence: 97 },
    { pattern: /\bWATER\b/i, canonical: "Water Utility", confidence: 95 },
    { pattern: /\bINTERNET\b|\bWIFI\b|\bDATA\b/i, canonical: "Internet", confidence: 92 },
    { pattern: /\bAIRTIME\b/i, canonical: "Airtime", confidence: 92 },
    { pattern: /SUBSCRIPTION/i, canonical: "Subscription", confidence: 88 },
    { pattern: /SAFARICOM/i, canonical: "Safaricom", confidence: 80 },
  ],
  other: [],
};

const LOAN_PAYMENT_KEYWORDS = [
  /PAY BILL/i,
  /MERCHANT PAYMENT/i,
  /CUSTOMER TRANSFER/i,
  /LOAN REPAYMENT/i,
  /OD LOAN REPAYMENT/i,
  /FULIZA/i,
  /M-?PESA OVERDRAW/i,
  /OVERDRAFT OF CREDIT PARTY/i,
  /KCB\s*M[- ]?PESA/i,
  /SALARY PAYMENT/i,
  /BUSINESS PAYMENT/i,
];

const LOAN_DISBURSEMENT_KEYWORDS = [
  /KCB\s*M[- ]?PESA\s*WITHDRAW/i,
  /LOAN REQUEST/i,
  /LOAN DISBURS/i,
  /DEPOSIT FROM/i,
  /WITHDRAW/i,
];

let merchantCache: MerchantCacheStore | null = null;
let merchantCacheWriteQueue: Promise<void> = Promise.resolve();

function normalizeWhitespace(value: string): string {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeEntityKey(value: string): string {
  return normalizeWhitespace(String(value || ""))
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTrailingNoise(value: string): string {
  return normalizeWhitespace(String(value || ""))
    .replace(/\b(?:ACC|ACCOUNT|CONVERSATION ID|ORIGINAL CONVERSATION ID|VIA API|COMPLETED|PENDING|FAILED)\b.*$/i, "")
    .replace(/\s+-\s*$/, "")
    .trim();
}

function extractMoneyValues(input: string): number[] {
  const matches = String(input || "").match(/[+-]?\d[\d,]*(?:\.\d{1,2})?/g) || [];
  return matches
    .map((value) => Number(String(value).replace(/,/g, "")))
    .filter((value) => Number.isFinite(value));
}

function parseMoney(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const cleaned = String(value || "")
    .replace(/[^\d.,+-]/g, "")
    .replace(/,/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseDateTime(value: string): string | null {
  const raw = normalizeWhitespace(value);
  if (!raw) {
    return null;
  }

  const isoLike = raw.match(/\b(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\b/);
  if (isoLike) {
    const parsed = new Date(`${isoLike[1]}T${isoLike[2]}.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  const usLike = raw.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}:\d{2}:\d{2}\s+[AP]M)\b/i);
  if (usLike) {
    const parsed = new Date(`${usLike[1]} ${usLike[2]}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  const fallback = new Date(raw);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

function formatDateLabel(iso: string | null): string {
  if (!iso) {
    return "-";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "-";
  }
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function formatNumber(value: number): string {
  return Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ensureIsoLabel(value: string | null): string {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return `${date.toLocaleDateString("en-GB")} ${date.toLocaleTimeString("en-GB", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })}`;
}

function decodeHtmlEntities(value: string): string {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec) => String.fromCharCode(Number.parseInt(dec, 10)));
}

function stripHtmlTags(value: string): string {
  return decodeHtmlEntities(String(value || "").replace(/<[^>]+>/g, " "));
}

function isPdfLiteralStringBuffer(buffer: Buffer, startIndex: number): { value: Buffer; nextIndex: number } {
  let index = startIndex + 1;
  const output: number[] = [];
  let depth = 1;

  while (index < buffer.length && depth > 0) {
    const byte = buffer[index]!;
    if (byte === 0x5c) {
      index += 1;
      if (index >= buffer.length) {
        break;
      }
      const escaped = buffer[index]!;
      switch (escaped) {
        case 0x6e: output.push(0x0a); break;
        case 0x72: output.push(0x0d); break;
        case 0x74: output.push(0x09); break;
        case 0x62: output.push(0x08); break;
        case 0x66: output.push(0x0c); break;
        case 0x28: output.push(0x28); break;
        case 0x29: output.push(0x29); break;
        case 0x5c: output.push(0x5c); break;
        case 0x0d:
          if (buffer[index + 1] === 0x0a) {
            index += 1;
          }
          break;
        case 0x0a:
          break;
        default: {
          if (escaped >= 0x30 && escaped <= 0x37) {
            let octal = String.fromCharCode(escaped);
            let lookahead = 0;
            while (lookahead < 2 && index + 1 < buffer.length) {
              const next = buffer[index + 1]!;
              if (next >= 0x30 && next <= 0x37) {
                octal += String.fromCharCode(next);
                index += 1;
                lookahead += 1;
              } else {
                break;
              }
            }
            output.push(Number.parseInt(octal, 8) & 0xff);
            break;
          }
          output.push(escaped);
        }
      }
      index += 1;
      continue;
    }

    if (byte === 0x28) {
      depth += 1;
      output.push(byte);
      index += 1;
      continue;
    }

    if (byte === 0x29) {
      depth -= 1;
      if (depth > 0) {
        output.push(byte);
      }
      index += 1;
      continue;
    }

    output.push(byte);
    index += 1;
  }

  return { value: Buffer.from(output), nextIndex: index };
}

function parsePdfHexString(buffer: Buffer, startIndex: number): { value: Buffer; nextIndex: number } {
  let index = startIndex + 1;
  let hex = "";
  while (index < buffer.length) {
    const byte = buffer[index]!;
    if (byte === 0x3e) {
      index += 1;
      break;
    }
    const character = String.fromCharCode(byte);
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    hex += character;
    index += 1;
  }
  if (hex.length % 2 !== 0) {
    hex += "0";
  }
  return { value: Buffer.from(hex, "hex"), nextIndex: index };
}

function skipWhitespaceAndComments(buffer: Buffer, startIndex: number): number {
  let index = startIndex;
  while (index < buffer.length) {
    const byte = buffer[index]!;
    if (byte === 0x25) {
      while (index < buffer.length && buffer[index] !== 0x0a && buffer[index] !== 0x0d) {
        index += 1;
      }
      continue;
    }
    if (byte === 0x00 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20) {
      index += 1;
      continue;
    }
    break;
  }
  return index;
}

function readPdfToken(buffer: Buffer, startIndex: number): { token: unknown; nextIndex: number } {
  let index = skipWhitespaceAndComments(buffer, startIndex);
  if (index >= buffer.length) {
    return { token: null, nextIndex: index };
  }

  const byte = buffer[index]!;
  if (byte === 0x28) {
    const parsed = isPdfLiteralStringBuffer(buffer, index);
    return { token: parsed.value, nextIndex: parsed.nextIndex };
  }
  if (byte === 0x3c && buffer[index + 1] !== 0x3c) {
    const parsed = parsePdfHexString(buffer, index);
    return { token: parsed.value, nextIndex: parsed.nextIndex };
  }
  if (byte === 0x2f) {
    let next = index + 1;
    while (next < buffer.length) {
      const current = buffer[next]!;
      if (
        current === 0x00 ||
        current === 0x09 ||
        current === 0x0a ||
        current === 0x0c ||
        current === 0x0d ||
        current === 0x20 ||
        current === 0x28 ||
        current === 0x29 ||
        current === 0x3c ||
        current === 0x3e ||
        current === 0x5b ||
        current === 0x5d ||
        current === 0x2f ||
        current === 0x25
      ) {
        break;
      }
      next += 1;
    }
    return { token: `/${buffer.toString("latin1", index + 1, next)}`, nextIndex: next };
  }
  if (byte === 0x5b || byte === 0x5d) {
    return { token: String.fromCharCode(byte), nextIndex: index + 1 };
  }

  let next = index;
  while (next < buffer.length) {
    const current = buffer[next]!;
    if (
      current === 0x00 ||
      current === 0x09 ||
      current === 0x0a ||
      current === 0x0c ||
      current === 0x0d ||
      current === 0x20 ||
      current === 0x28 ||
      current === 0x29 ||
      current === 0x3c ||
      current === 0x3e ||
      current === 0x5b ||
      current === 0x5d ||
      current === 0x2f ||
      current === 0x25
    ) {
      break;
    }
    next += 1;
  }
  const raw = buffer.toString("latin1", index, next);
  const numeric = Number(raw);
  if (!Number.isNaN(numeric) && raw.trim() !== "") {
    return { token: numeric, nextIndex: next };
  }
  return { token: raw, nextIndex: next };
}

function parsePdfArray(buffer: Buffer, startIndex: number): { value: unknown[]; nextIndex: number } {
  let index = startIndex + 1;
  const values: unknown[] = [];
  while (index < buffer.length) {
    index = skipWhitespaceAndComments(buffer, index);
    if (buffer[index] === 0x5d) {
      return { value: values, nextIndex: index + 1 };
    }
    const token = readPdfToken(buffer, index);
    if (token.token === null) {
      return { value: values, nextIndex: token.nextIndex };
    }
    values.push(token.token);
    index = token.nextIndex;
  }
  return { value: values, nextIndex: index };
}

function decodePdfTextBytes(buffer: Buffer, font: PdfFontInfo | null, unicodeMap: Map<string, string> | null): string {
  if (!buffer.length) {
    return "";
  }

  if (font?.decodeWidth === 2) {
    const chunks: string[] = [];
    for (let index = 0; index < buffer.length; index += 2) {
      const code = buffer.subarray(index, Math.min(index + 2, buffer.length));
      const hex = code.toString("hex").toUpperCase();
      const mapped = unicodeMap?.get(hex);
      if (mapped) {
        chunks.push(mapped);
        continue;
      }
      chunks.push(Buffer.from(code).toString("latin1"));
    }
    return normalizeWhitespace(chunks.join(""));
  }

  const text = buffer.toString("latin1");
  return normalizeWhitespace(text);
}

function extractPdfDictionaryValue(dictionary: string, key: string): string | null {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = dictionary.match(new RegExp(`/${escapedKey}\\s+([^/<>\n\r]+|<[^>]+>|\\[[^\\]]*\\])`, "i"));
  if (!match?.[1]) {
    return null;
  }
  return normalizeWhitespace(match[1]);
}

function extractPdfNameValue(dictionary: string, key: string): string | null {
  const raw = extractPdfDictionaryValue(dictionary, key);
  if (!raw) {
    return null;
  }
  const value = raw.match(/^\/?([^\s<>\[\]]+)/)?.[1] || null;
  return value ? value.trim() : null;
}

function extractPdfRefObject(dictionary: string, key: string): number | null {
  const match = dictionary.match(new RegExp(`/${key}\\s+(\\d+)\\s+(\\d+)\\s+R`, "i"));
  if (!match?.[1]) {
    return null;
  }
  return Number(match[1]);
}

function extractPdfRefObjects(dictionary: string, key: string): number[] {
  const sectionMatch = dictionary.match(new RegExp(`/${key}\\s*\\[(.*?)\\]`, "is"));
  if (!sectionMatch?.[1]) {
    const single = extractPdfRefObject(dictionary, key);
    return single ? [single] : [];
  }

  const refs: number[] = [];
  const refRegex = /(\d+)\s+\d+\s+R/g;
  let match: RegExpExecArray | null;
  while ((match = refRegex.exec(sectionMatch[1])) !== null) {
    refs.push(Number(match[1]));
  }
  return refs;
}

function extractPdfFileId(trailerText: string): string | null {
  const match = trailerText.match(/\/ID\s*\[\s*<([0-9A-Fa-f]+)>/);
  return match?.[1] ? match[1].toLowerCase() : null;
}

function findPdfEncryptionObjectNumber(trailerText: string): number | null {
  const match = trailerText.match(/\/Encrypt\s+(\d+)\s+\d+\s+R/);
  return match?.[1] ? Number(match[1]) : null;
}

function derivePdfEncryptionKey(password: string, encryptionDict: string, fileId: string): Buffer | null {
  const vMatch = encryptionDict.match(/\/V\s+(\d+)/);
  const rMatch = encryptionDict.match(/\/R\s+(\d+)/);
  const lengthMatch = encryptionDict.match(/\/Length\s+(\d+)/);
  const oMatch = encryptionDict.match(/\/O\s*<([0-9A-Fa-f]+)>/);
  const pMatch = encryptionDict.match(/\/P\s+(-?\d+)/);

  const version = Number(vMatch?.[1] || 0);
  const revision = Number(rMatch?.[1] || 0);
  const keyLengthBytes = Math.max(5, Math.floor(Number(lengthMatch?.[1] || 40) / 8));
  if (version !== 2 || revision !== 3 || !oMatch?.[1] || !pMatch?.[1]) {
    return null;
  }

  const passwordBytes = Buffer.alloc(32, 0x28);
  const padded = Buffer.from([
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
    0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
    0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
    0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
  ]);
  Buffer.from(password, "latin1").copy(passwordBytes, 0, 0, Math.min(passwordBytes.length, Buffer.byteLength(password, "latin1")));
  for (let index = password.length; index < passwordBytes.length; index += 1) {
    passwordBytes[index] = padded[index] ?? 0;
  }

  const ownerBytes = Buffer.from(oMatch[1], "hex");
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(Number(pMatch[1]), 0);
  const fileIdBytes = Buffer.from(fileId, "hex");

  let hash = crypto.createHash("md5")
    .update(passwordBytes)
    .update(ownerBytes)
    .update(permissions)
    .update(fileIdBytes)
    .digest();

  for (let iteration = 0; iteration < 50; iteration += 1) {
    hash = crypto.createHash("md5").update(hash).digest();
  }

  return hash.subarray(0, keyLengthBytes);
}

function rc4(buffer: Buffer, key: Buffer): Buffer {
  const state = Buffer.alloc(256);
  for (let index = 0; index < 256; index += 1) {
    state[index] = index;
  }

  let j = 0;
  for (let index = 0; index < 256; index += 1) {
    j = (j + state[index]! + key[index % key.length]!) & 0xff;
    const temp = state[index]!;
    state[index] = state[j]!;
    state[j] = temp;
  }

  const output = Buffer.alloc(buffer.length);
  let i = 0;
  j = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    i = (i + 1) & 0xff;
    j = (j + state[i]!) & 0xff;
    const temp = state[i]!;
    state[i] = state[j]!;
    state[j] = temp;
    const k = state[(state[i]! + state[j]!) & 0xff]!;
    output[index] = buffer[index]! ^ k;
  }

  return output;
}

function deriveObjectKey(encryptionKey: Buffer, objectNumber: number, generationNumber: number): Buffer {
  const objBytes = Buffer.alloc(5);
  objBytes.writeUIntLE(objectNumber, 0, 3);
  objBytes.writeUInt16LE(generationNumber, 3);
  return crypto.createHash("md5").update(encryptionKey).update(objBytes).digest().subarray(0, Math.min(16, encryptionKey.length + 5));
}

function decryptPdfStream(stream: Buffer, encryptionKey: Buffer | null, objectNumber: number, generationNumber: number): Buffer {
  if (!encryptionKey) {
    return stream;
  }
  const objectKey = deriveObjectKey(encryptionKey, objectNumber, generationNumber);
  return rc4(stream, objectKey);
}

function extractPdfObjects(pdfBuffer: Buffer): PdfObjectRecord[] {
  const text = pdfBuffer.toString("latin1");
  const objectRegex = /(\d+)\s+(\d+)\s+obj\b/g;
  const objects: PdfObjectRecord[] = [];
  let match: RegExpExecArray | null;

  while ((match = objectRegex.exec(text)) !== null) {
    const objectNumber = Number(match[1]);
    const generationNumber = Number(match[2]);
    const startIndex = match.index + match[0].length;
    const endIndex = text.indexOf("endobj", startIndex);
    if (endIndex < 0) {
      continue;
    }
    const chunk = pdfBuffer.subarray(startIndex, endIndex);
    const chunkText = chunk.toString("latin1");
    const streamIndex = chunkText.indexOf("stream");
    if (streamIndex >= 0) {
      const header = chunkText.slice(0, streamIndex);
      const streamStartRaw = startIndex + streamIndex + "stream".length;
      let streamStart = streamStartRaw;
      while (streamStart < pdfBuffer.length) {
        const byte = pdfBuffer[streamStart]!;
        if (byte === 0x0d || byte === 0x0a || byte === 0x20 || byte === 0x09) {
          streamStart += 1;
          continue;
        }
        break;
      }
      const streamEnd = text.indexOf("endstream", streamStart);
      if (streamEnd < 0) {
        objects.push({ objectNumber, generationNumber, dictionary: header, stream: null });
        continue;
      }
      objects.push({
        objectNumber,
        generationNumber,
        dictionary: header,
        stream: pdfBuffer.subarray(streamStart, streamEnd),
      });
      continue;
    }

    objects.push({ objectNumber, generationNumber, dictionary: chunkText, stream: null });
  }

  return objects;
}

function buildPdfObjectMap(objects: PdfObjectRecord[]): Map<number, PdfObjectRecord> {
  return new Map(objects.map((entry) => [entry.objectNumber, entry]));
}

function parsePdfFonts(objects: PdfObjectRecord[]): Map<number, PdfFontInfo> {
  const fonts = new Map<number, PdfFontInfo>();
  for (const object of objects) {
    const dictionary = object.dictionary;
    if (!/\/Subtype\s+\/(?:Type0|Type1|TrueType)/i.test(dictionary)) {
      continue;
    }
    const subtype = extractPdfNameValue(dictionary, "Subtype");
    const baseFont = extractPdfNameValue(dictionary, "BaseFont");
    const encoding = extractPdfNameValue(dictionary, "Encoding");
    const toUnicodeObjectNumber = extractPdfRefObject(dictionary, "ToUnicode");
    const decodeWidth: 1 | 2 = subtype === "Type0" && /Identity-H/i.test(encoding || "") ? 2 : 1;
    fonts.set(object.objectNumber, {
      objectNumber: object.objectNumber,
      subtype,
      baseFont,
      encoding,
      toUnicodeObjectNumber,
      decodeWidth,
    });
  }
  return fonts;
}

function parseUnicodeMap(cmapText: string): Map<string, string> {
  const unicodeMap = new Map<string, string>();
  const lines = cmapText.split(/\r?\n/);
  let mode: "bfchar" | "bfrange" | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    if (/beginbfchar/i.test(trimmed)) {
      mode = "bfchar";
      continue;
    }
    if (/endbfchar/i.test(trimmed)) {
      mode = null;
      continue;
    }
    if (/beginbfrange/i.test(trimmed)) {
      mode = "bfrange";
      continue;
    }
    if (/endbfrange/i.test(trimmed)) {
      mode = null;
      continue;
    }

    if (mode === "bfchar") {
      const match = trimmed.match(/<([0-9A-Fa-f]+)>\s+<([0-9A-Fa-f]+)>/);
      if (match?.[1] && match[2]) {
        const unicode = Buffer.from(match[2], "hex").swap16().toString("utf16le");
        unicodeMap.set(match[1].toUpperCase(), unicode);
      }
      continue;
    }

    if (mode === "bfrange") {
      const rangeMatch = trimmed.match(/<([0-9A-Fa-f]+)>\s+<([0-9A-Fa-f]+)>\s+<([0-9A-Fa-f]+)>/);
      if (rangeMatch?.[1] && rangeMatch[2] && rangeMatch[3]) {
        const start = Number.parseInt(rangeMatch[1], 16);
        const end = Number.parseInt(rangeMatch[2], 16);
        let current = Number.parseInt(rangeMatch[3], 16);
        for (let code = start; code <= end; code += 1) {
          const charCode = current + (code - start);
          unicodeMap.set(code.toString(16).toUpperCase().padStart(rangeMatch[1]!.length, "0"), String.fromCharCode(charCode));
        }
      }
    }
  }
  return unicodeMap;
}

function loadUnicodeMapForFont(font: PdfFontInfo, objects: Map<number, PdfObjectRecord>, encryptionKey: Buffer | null): Map<string, string> | null {
  if (!font.toUnicodeObjectNumber) {
    return null;
  }
  const object = objects.get(font.toUnicodeObjectNumber);
  if (!object?.stream) {
    return null;
  }
  const decrypted = decryptPdfStream(object.stream, encryptionKey, object.objectNumber, object.generationNumber);
  let decompressed: Buffer;
  try {
    decompressed = zlib.inflateSync(decrypted);
  } catch {
    decompressed = decrypted;
  }
  return parseUnicodeMap(decompressed.toString("latin1"));
}

function parsePdfPages(objects: PdfObjectRecord[]): PdfPageInfo[] {
  const pages: PdfPageInfo[] = [];
  for (const object of objects) {
    const dictionary = object.dictionary;
    if (!/\/Type\s+\/Page\b/i.test(dictionary)) {
      continue;
    }
    const contentRefs = extractPdfRefObjects(dictionary, "Contents");
    const fontResourceMap = new Map<string, number>();
    const fontSectionMatch = dictionary.match(/\/Font\s*<<([\s\S]*?)>>/i);
    if (fontSectionMatch?.[1]) {
      const fontRegex = /\/([A-Za-z0-9]+)\s+(\d+)\s+\d+\s+R/g;
      let match: RegExpExecArray | null;
      while ((match = fontRegex.exec(fontSectionMatch[1])) !== null) {
        fontResourceMap.set(match[1]!, Number(match[2]));
      }
    }
    pages.push({
      objectNumber: object.objectNumber,
      contentObjectNumbers: contentRefs,
      fontResourceMap,
    });
  }
  return pages.sort((left, right) => left.objectNumber - right.objectNumber);
}

function decodeOperatorName(token: unknown): string | null {
  return typeof token === "string" ? token : null;
}

function isNumberToken(token: unknown): token is number {
  return typeof token === "number" && Number.isFinite(token);
}

function parseContentStreamFragments(
  content: Buffer,
  pageNumber: number,
  fontMap: Map<string, PdfFontInfo>,
  unicodeMaps: Map<number, Map<string, string> | null>,
): Array<{ pageNumber: number; x: number; y: number; text: string; sequence: number }> {
  const fragments: Array<{ pageNumber: number; x: number; y: number; text: string; sequence: number }> = [];
  const operands: unknown[] = [];
  const arrayStack: unknown[][] = [];
  let currentFont: PdfFontInfo | null = null;
  let currentUnicodeMap: Map<string, string> | null = null;
  let textMatrix: PdfTextMatrix = [1, 0, 0, 1, 0, 0];
  let leading = 12;
  let sequence = 0;
  let index = 0;

  function pushOperand(value: unknown) {
    if (arrayStack.length > 0) {
      arrayStack[arrayStack.length - 1]!.push(value);
      return;
    }
    operands.push(value);
  }

  while (index < content.length) {
    index = skipWhitespaceAndComments(content, index);
    if (index >= content.length) {
      break;
    }

    const byte = content[index]!;
    if (byte === 0x5b) {
      arrayStack.push([]);
      index += 1;
      continue;
    }
    if (byte === 0x5d) {
      const array = arrayStack.pop() || [];
      pushOperand(array);
      index += 1;
      continue;
    }

    const token = readPdfToken(content, index);
    index = token.nextIndex;
    if (token.token === null) {
      continue;
    }

    if (typeof token.token === "string" && token.token.length > 0 && !token.token.startsWith("/") && !["BT", "ET", "Tf", "Tm", "Td", "TD", "T*", "Tj", "TJ", "'", "\"", "cm", "q", "Q"].includes(token.token)) {
      pushOperand(token.token);
      continue;
    }

    if (token.token === "BT") {
      operands.length = 0;
      arrayStack.length = 0;
      currentFont = null;
      currentUnicodeMap = null;
      textMatrix = [1, 0, 0, 1, 0, 0];
      leading = 12;
      continue;
    }

    if (token.token === "ET") {
      operands.length = 0;
      arrayStack.length = 0;
      continue;
    }

    if (token.token === "Tf") {
      const size = operands.pop();
      const fontName = operands.pop();
      if (typeof fontName === "string" && fontName.startsWith("/")) {
        const resourceName = fontName.slice(1);
        currentFont = fontMap.get(resourceName) || null;
        currentUnicodeMap = currentFont ? unicodeMaps.get(currentFont.objectNumber) || null : null;
      }
      if (isNumberToken(size)) {
        leading = size * 1.2;
      }
      continue;
    }

    if (token.token === "Tm") {
      const f = operands.pop();
      const e = operands.pop();
      const d = operands.pop();
      const c = operands.pop();
      const b = operands.pop();
      const a = operands.pop();
      if (isNumberToken(a) && isNumberToken(b) && isNumberToken(c) && isNumberToken(d) && isNumberToken(e) && isNumberToken(f)) {
        textMatrix = [a, b, c, d, e, f];
      }
      continue;
    }

    if (token.token === "Td") {
      const ty = operands.pop();
      const tx = operands.pop();
      if (isNumberToken(tx) && isNumberToken(ty)) {
        textMatrix = [textMatrix[0], textMatrix[1], textMatrix[2], textMatrix[3], textMatrix[4] + tx, textMatrix[5] + ty];
      }
      continue;
    }

    if (token.token === "TD") {
      const ty = operands.pop();
      const tx = operands.pop();
      if (isNumberToken(tx) && isNumberToken(ty)) {
        leading = -ty;
        textMatrix = [textMatrix[0], textMatrix[1], textMatrix[2], textMatrix[3], textMatrix[4] + tx, textMatrix[5] + ty];
      }
      continue;
    }

    if (token.token === "T*") {
      textMatrix = [textMatrix[0], textMatrix[1], textMatrix[2], textMatrix[3], textMatrix[4], textMatrix[5] - leading];
      continue;
    }

    if (token.token === "Tj" || token.token === "'" || token.token === "\"") {
      if (token.token === "\"") {
        operands.pop();
        operands.pop();
      }
      const raw = operands.pop();
      const rawBuffer = Buffer.isBuffer(raw) ? raw : typeof raw === "string" ? Buffer.from(raw, "latin1") : null;
      if (!rawBuffer) {
        continue;
      }
      const text = stripFormatting(decodePdfTextBytes(rawBuffer, currentFont, currentUnicodeMap)).trim();
      if (!text) {
        continue;
      }
      fragments.push({
        pageNumber,
        x: textMatrix[4],
        y: textMatrix[5],
        text,
        sequence: sequence += 1,
      });
      continue;
    }

    if (token.token === "TJ") {
      const raw = operands.pop();
      const parts = Array.isArray(raw) ? raw : [];
      const combined: string[] = [];
      for (const part of parts) {
        if (Buffer.isBuffer(part)) {
          combined.push(decodePdfTextBytes(part, currentFont, currentUnicodeMap));
        } else if (typeof part === "string") {
          if (part.startsWith("/")) {
            combined.push(part.slice(1));
          } else {
            combined.push(part);
          }
        }
      }
      const text = stripFormatting(normalizeWhitespace(combined.join(""))).trim();
      if (!text) {
        continue;
      }
      fragments.push({
        pageNumber,
        x: textMatrix[4],
        y: textMatrix[5],
        text,
        sequence: sequence += 1,
      });
      continue;
    }

    if (typeof token.token === "string" && token.token.startsWith("/")) {
      pushOperand(token.token);
      continue;
    }

    if (Buffer.isBuffer(token.token)) {
      pushOperand(token.token);
      continue;
    }

    if (Array.isArray(token.token)) {
      pushOperand(token.token);
      continue;
    }

    if (typeof token.token === "number") {
      pushOperand(token.token);
    }
  }

  return fragments;
}

function groupFragmentsIntoLines(
  fragments: Array<{ pageNumber: number; x: number; y: number; text: string; sequence: number }>,
): string[] {
  const sorted = [...fragments]
    .filter((fragment) => fragment.text.trim().length > 0)
    .sort((left, right) => {
      if (left.pageNumber !== right.pageNumber) {
        return left.pageNumber - right.pageNumber;
      }
      if (Math.abs(right.y - left.y) > 0.75) {
        return right.y - left.y;
      }
      if (Math.abs(left.x - right.x) > 1) {
        return left.x - right.x;
      }
      return left.sequence - right.sequence;
    });

  const lines: string[] = [];
  let currentPage = -1;
  let currentY: number | null = null;
  let currentParts: Array<{ x: number; text: string; sequence: number }> = [];

  function flush() {
    if (!currentParts.length) {
      return;
    }
    const line = currentParts
      .sort((left, right) => (left.x - right.x) || (left.sequence - right.sequence))
      .map((part) => part.text)
      .join(" ");
    const cleaned = normalizeWhitespace(line);
    if (cleaned) {
      lines.push(cleaned);
    }
    currentParts = [];
  }

  for (const fragment of sorted) {
    if (fragment.pageNumber !== currentPage) {
      flush();
      currentPage = fragment.pageNumber;
      currentY = fragment.y;
      currentParts = [{ x: fragment.x, text: fragment.text, sequence: fragment.sequence }];
      continue;
    }

    if (currentY === null || Math.abs(fragment.y - currentY) > 0.85) {
      flush();
      currentY = fragment.y;
      currentParts = [{ x: fragment.x, text: fragment.text, sequence: fragment.sequence }];
      continue;
    }

    currentParts.push({ x: fragment.x, text: fragment.text, sequence: fragment.sequence });
  }

  flush();
  return lines;
}

function extractPageLinesFromPdf(buffer: Buffer, password: string): {
  lines: string[];
  source: StatementMpesaSource;
} {
  const objects = extractPdfObjects(buffer);
  const objectMap = buildPdfObjectMap(objects);
  const trailerText = buffer.toString("latin1").match(/trailer\s*<<([\s\S]*?)>>/i)?.[1] || buffer.toString("latin1");
  const encryptionObjectNumber = findPdfEncryptionObjectNumber(trailerText);
  const fileId = extractPdfFileId(buffer.toString("latin1")) || "";

  let encryptionKey: Buffer | null = null;
  if (encryptionObjectNumber) {
    const encryptionObject = objectMap.get(encryptionObjectNumber);
    if (encryptionObject) {
      encryptionKey = derivePdfEncryptionKey(password, encryptionObject.dictionary, fileId);
    }
  }

  const fonts = parsePdfFonts(objects);
  const pages = parsePdfPages(objects);
  const unicodeMaps = new Map<number, Map<string, string> | null>();
  for (const font of fonts.values()) {
    unicodeMaps.set(font.objectNumber, loadUnicodeMapForFont(font, objectMap, encryptionKey));
  }

  const textFragments: Array<{ pageNumber: number; x: number; y: number; text: string; sequence: number }> = [];
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex]!;
    const pageNumber = pageIndex + 1;
    const fontMap = new Map<string, PdfFontInfo>();
    for (const [resourceName, objectNumber] of page.fontResourceMap.entries()) {
      const fontInfo = fonts.get(objectNumber);
      if (fontInfo) {
        fontMap.set(resourceName, fontInfo);
      }
    }

    for (const contentObjectNumber of page.contentObjectNumbers) {
      const contentObject = objectMap.get(contentObjectNumber);
      if (!contentObject?.stream) {
        continue;
      }
      const decrypted = decryptPdfStream(contentObject.stream, encryptionKey, contentObject.objectNumber, contentObject.generationNumber);
      let decompressed: Buffer;
      try {
        decompressed = zlib.inflateSync(decrypted);
      } catch {
        decompressed = decrypted;
      }
      textFragments.push(...parseContentStreamFragments(decompressed, pageNumber, fontMap, unicodeMaps));
    }
  }

  const lines = groupFragmentsIntoLines(textFragments);
  const source: StatementMpesaSource = {
    fileName: null,
    customerName: null,
    mobileNumber: null,
    emailAddress: null,
    statementPeriod: { from: null, to: null },
    requestDate: null,
    totalLines: lines.length,
  };

  return { lines, source };
}

function parsePdfHeader(lines: string[], source: StatementMpesaSource) {
  const nameLine = lines.find((line) => /customer name/i.test(line) || /statement/i.test(line)) || null;
  if (nameLine) {
    const nameMatch = nameLine.match(/customer name[:\s]+(.+?)\s+(?:m-pesa statement|statement|mobile number|email address|statement period|request date)/i);
    if (nameMatch?.[1]) {
      source.customerName = normalizeWhitespace(nameMatch[1]);
    }
  }

  for (const line of lines.slice(0, 20)) {
    if (!source.customerName) {
      const match = line.match(/^([A-Z][A-Za-z'\-\s]{2,})\s+M-PESA STATEMENT/i);
      if (match?.[1]) {
        source.customerName = normalizeWhitespace(match[1]);
      }
    }
    if (!source.mobileNumber) {
      const mobile = line.match(/\b(0?7\d{8}|2547\d{8})\b/);
      if (mobile?.[1]) {
        source.mobileNumber = mobile[1].startsWith("254") ? mobile[1] : mobile[1].replace(/^0/, "254");
      }
    }
    if (!source.emailAddress) {
      const email = line.match(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/);
      if (email?.[0]) {
        source.emailAddress = email[0];
      }
    }
    if (!source.statementPeriod.from || !source.statementPeriod.to) {
      const period = line.match(/(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})\s*-\s*(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})/i);
      if (period?.[1] && period[2]) {
        const from = new Date(period[1]);
        const to = new Date(period[2]);
        source.statementPeriod = {
          from: Number.isNaN(from.getTime()) ? null : from.toISOString(),
          to: Number.isNaN(to.getTime()) ? null : to.toISOString(),
        };
      }
    }
    if (!source.requestDate) {
      const requestDate = line.match(/\b\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\b/);
      if (requestDate?.[0]) {
        const parsed = new Date(requestDate[0]);
        if (!Number.isNaN(parsed.getTime())) {
          source.requestDate = parsed.toISOString();
        }
      }
    }
  }
}

function splitMpesaTransactionRows(lines: string[]): Array<{ receiptNumber: string | null; rawText: string }> {
  const rows: Array<{ receiptNumber: string | null; rawText: string }> = [];
  let activeRow: { receiptNumber: string | null; rawText: string } | null = null;

  function startRow(receiptNumber: string | null, line: string) {
    if (activeRow) {
      rows.push(activeRow);
    }
    activeRow = { receiptNumber, rawText: normalizeWhitespace(line) };
  }

  const datePattern = /(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}|\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}:\d{2}\s+[AP]M)/i;
  const receiptPattern = /^[A-Z0-9]{6,}$/;

  for (const rawLine of lines) {
    const line = normalizeWhitespace(rawLine);
    if (!line) {
      continue;
    }
    if (/^(SUMMARY|DETAILED STATEMENT|RECEIPT NO\.?|COMPLETION TIME|TRANSACTION STATUS|PAID IN|WITHDRAWN|BALANCE|CUSTOMER NAME|STATEMENT PERIOD|REQUEST DATE|EMAIL ADDRESS|M-PESA STATEMENT)$/i.test(line)) {
      continue;
    }

    const dateMatch = line.match(datePattern);
    if (dateMatch?.[0]) {
      const prefix = line.slice(0, Math.max(0, dateMatch.index || 0)).trim();
      const receiptNumber = receiptPattern.test(prefix) ? prefix : activeRow?.receiptNumber || null;
      startRow(receiptNumber, line);
      continue;
    }

    if (receiptPattern.test(line) && !line.includes(" ")) {
      if (activeRow) {
        activeRow.receiptNumber = line;
      } else {
        activeRow = { receiptNumber: line, rawText: line };
      }
      continue;
    }

    if (!activeRow) {
      continue;
    }
    activeRow.rawText = normalizeWhitespace(`${activeRow.rawText} ${line}`);
  }

  if (activeRow) {
    rows.push(activeRow);
  }

  return rows;
}

function parseMpesaTransactionRow(row: { receiptNumber: string | null; rawText: string }, pageNumber: number): StatementIntelligenceTransaction | null {
  const dateTimeMatch = row.rawText.match(/(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}|\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}:\d{2}\s+[AP]M)/i);
  if (!dateTimeMatch?.[0]) {
    return null;
  }

  const dateTimeIso = parseDateTime(dateTimeMatch[0]);
  const prefix = row.rawText.slice(0, Math.max(0, dateTimeMatch.index || 0));
  const suffix = row.rawText.slice((dateTimeMatch.index || 0) + dateTimeMatch[0].length);
  const statusMatch = suffix.match(/\b(Completed|Pending|Failed|Cancelled|Reversed|Reversal)\b/i);
  const status = statusMatch?.[1] || null;
  const amountValues = extractMoneyValues(suffix);
  const direction = /received|deposit|loan request|cash in|salary payment from/i.test(row.rawText)
    ? "inflow"
    : /pay bill|merchant payment|customer transfer|loan repayment|fuliza|overdraw|withdraw|charge|business payment/i.test(row.rawText)
      ? "outflow"
      : amountValues.some((value) => value < 0)
        ? "outflow"
        : amountValues.some((value) => value > 0)
          ? "inflow"
          : "neutral";

  const amountCandidate = direction === "outflow"
    ? Math.abs(amountValues.find((value) => value < 0) ?? amountValues[0] ?? 0)
    : Math.abs(amountValues[0] ?? 0);

  const description = normalizeWhitespace(
    stripTrailingNoise(
      suffix
        .replace(statusMatch?.[0] || "", "")
        .replace(/[-–—]\s*$/, "")
        .trim(),
    ),
  );

  const receiptNumber = row.receiptNumber
    || prefix.match(/\b([A-Z0-9]{8,})\b/)?.[1]
    || null;

  return {
    id: crypto.createHash("sha1").update(`${dateTimeIso || ""}|${row.rawText}`).digest("hex").slice(0, 16),
    pageNumber,
    dateTimeIso,
    dateLabel: formatDateLabel(dateTimeIso),
    receiptNumber,
    reference: receiptNumber,
    rawText: row.rawText,
    description,
    partyName: "",
    normalizedPartyName: "",
    category: "other",
    kind: "other",
    direction,
    amount: Number(amountCandidate.toFixed(2)),
    confidence: 25,
    evidence: [],
    statementSource: "mpesa",
    isDuringArrears: false,
    cemesLoanRef: null,
  };
}

function parseMpesaStatement(buffer: Buffer, password: string, fileName: string | null): {
  lines: string[];
  source: StatementMpesaSource;
  transactions: StatementIntelligenceTransaction[];
} {
  const { lines, source } = extractPageLinesFromPdf(buffer, password);
  source.fileName = fileName;
  parsePdfHeader(lines, source);

  const transactionRows = splitMpesaTransactionRows(lines.filter((line) => /(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})/.test(line)));
  const transactions = transactionRows
    .map((row, index) => parseMpesaTransactionRow(row, index + 1))
    .filter((row): row is StatementIntelligenceTransaction => Boolean(row));

  return { lines, source, transactions };
}

function parseCemesHtml(fileBuffer: Buffer, fileName: string | null): {
  source: StatementCemesSource;
  transactions: StatementIntelligenceTransaction[];
  loanSummaries: StatementCemesLoanSummary[];
  arrearsWindows: StatementArrearsWindow[];
} {
  const html = fileBuffer.toString("utf8");
  const cleanHtml = html.replace(/\r\n?/g, "\n");
  const currentLoanTable = cleanHtml.match(/<table[^>]*id="current-loan"[^>]*>([\s\S]*?)<\/table>/i)?.[1] || "";
  const statementTable = cleanHtml.match(/<table[^>]*id="statement"[^>]*>([\s\S]*?)<\/table>/i)?.[1] || "";

  const tableRows = (htmlChunk: string): string[][] => {
    const rows: string[][] = [];
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRegex.exec(htmlChunk)) !== null) {
      const cells: string[] = [];
      const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRegex.exec(rowMatch[1] || "")) !== null) {
        cells.push(normalizeWhitespace(stripHtmlTags(cellMatch[1] || "")));
      }
      if (cells.some((cell) => cell.trim().length > 0)) {
        rows.push(cells);
      }
    }
    return rows;
  };

  const parseMoneyCell = (value: string) => parseMoney(value.replace(/^Ksh\s*/i, ""));
  const currentLoanRows = tableRows(currentLoanTable);
  const statementRows = tableRows(statementTable);

  const loanSummaries: StatementCemesLoanSummary[] = [];
  for (const cells of currentLoanRows) {
    if (cells.length < 11) {
      continue;
    }
    if (/loan ref/i.test(cells.join(" "))) {
      continue;
    }
    loanSummaries.push({
      loanRef: cells[0] || null,
      product: cells[1] || null,
      borrowDateIso: parseDateTime(cells[2] || ""),
      clearDateIso: parseDateTime(cells[8] || ""),
      principal: parseMoneyCell(cells[3] || ""),
      interest: parseMoneyCell(cells[4] || ""),
      installmentAmount: parseMoneyCell(cells[6] || ""),
      loanBalance: parseMoneyCell(cells[7] || ""),
      arrears: parseMoneyCell(cells[9] || ""),
      status: cells[10] || null,
    });
  }

  const parsedTransactions: StatementIntelligenceTransaction[] = [];
  for (const cells of statementRows) {
    if (cells.length < 4) {
      continue;
    }
    const combined = cells.join(" | ");
    if (/^date\b/i.test(cells[0] || "") || /^narration\b/i.test(cells[1] || "") || /loan balance/i.test(combined)) {
      continue;
    }
    const dateTimeIso = parseDateTime(cells[0] || "");
    if (!dateTimeIso) {
      continue;
    }
    const narration = cells[1] || "";
    const reference = cells[2] || null;
    const loanId = cells[3] || null;
    const moneyIn = parseMoneyCell(cells[4] || "");
    const moneyOut = parseMoneyCell(cells[5] || "");
    const loanBalance = parseMoneyCell(cells[6] || "");
    const accountBalance = parseMoneyCell(cells[7] || "");
    const rawText = normalizeWhitespace(cells.join(" "));
    const direction: TransactionDirection = moneyOut > 0
      ? "outflow"
      : moneyIn > 0
        ? "inflow"
        : "neutral";
    const amount = Number((direction === "outflow" ? moneyOut : moneyIn).toFixed(2));

    parsedTransactions.push({
      id: crypto.createHash("sha1").update(`${dateTimeIso}|${rawText}`).digest("hex").slice(0, 16),
      pageNumber: 0,
      dateTimeIso,
      dateLabel: formatDateLabel(dateTimeIso),
      receiptNumber: reference,
      reference,
      rawText,
      description: narration,
      partyName: loanId || "",
      normalizedPartyName: loanId || "",
      category: "loan",
      kind: /loan disburs/i.test(narration)
        ? "disbursement"
        : /loan repayment/i.test(narration)
          ? "repayment"
          : /savings/i.test(narration)
            ? "deposit"
            : "other",
      direction,
      amount,
      confidence: /loan repayment|loan disburs/i.test(narration) ? 98 : 65,
      evidence: [`loan_balance=${formatNumber(loanBalance)}`, `account_balance=${formatNumber(accountBalance)}`],
      statementSource: "cemes",
      isDuringArrears: false,
      cemesLoanRef: loanId,
    });
  }

  const source: StatementCemesSource = {
    fileName,
    customerName: cleanHtml.match(/<td>\s*([^<]+?)\s*<\/td>/i)?.[1] ? normalizeWhitespace(decodeHtmlEntities(cleanHtml.match(/<title>(.*?)<\/title>/i)?.[1] || "")) : null,
    accountNumber: cleanHtml.match(/Acc No:\s*([^<\s]+)/i)?.[1] || cleanHtml.match(/\b254\d{9,}\b/)?.[0] || null,
    currentLoan: loanSummaries[0] || null,
    loanSummaries,
    statementRows: parsedTransactions.length,
  };

  const arrearsWindows: StatementArrearsWindow[] = [];
  const byLoan = new Map<string, StatementIntelligenceTransaction[]>();
  for (const transaction of parsedTransactions) {
    const key = transaction.cemesLoanRef || "unknown";
    if (!byLoan.has(key)) {
      byLoan.set(key, []);
    }
    byLoan.get(key)!.push(transaction);
  }

  for (const [loanRef, items] of byLoan.entries()) {
    const sorted = [...items].sort((left, right) => String(left.dateTimeIso || "").localeCompare(String(right.dateTimeIso || "")));
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const currentSummary = loanSummaries.find((item) => item.loanRef === loanRef) || null;
    arrearsWindows.push({
      id: crypto.createHash("sha1").update(`${loanRef}|${first.dateTimeIso}|${last.dateTimeIso}`).digest("hex").slice(0, 16),
      loanRef: loanRef === "unknown" ? null : loanRef,
      loanId: loanRef === "unknown" ? null : loanRef,
      product: currentSummary?.product || null,
      startDateIso: first.dateTimeIso,
      endDateIso: currentSummary?.clearDateIso || last.dateTimeIso,
      borrowDateIso: currentSummary?.borrowDateIso || first.dateTimeIso,
      clearDateIso: currentSummary?.clearDateIso || last.dateTimeIso,
      principal: currentSummary?.principal || 0,
      interest: currentSummary?.interest || 0,
      installmentAmount: currentSummary?.installmentAmount || 0,
      loanBalance: currentSummary?.loanBalance || 0,
      arrears: currentSummary?.arrears || 0,
      status: currentSummary?.status || null,
    });
  }

  return { source, transactions: parsedTransactions, loanSummaries, arrearsWindows };
}

function extractMerchantCandidate(transaction: StatementIntelligenceTransaction): string {
  const text = normalizeWhitespace(`${transaction.description} ${transaction.rawText}`);
  const patterns: Array<RegExp> = [
    /-\s*([A-Z0-9][A-Z0-9&.,'()\/ -]{2,}?)(?:\s+Acc\.?|\s+Account\b|\s+via API\b|$)/i,
    /to\s+\d+\s*-\s*([A-Z0-9][A-Z0-9&.,'()\/ -]{2,}?)(?:\s+Acc\.?|\s+via API\b|$)/i,
    /from\s+\d+\s*-\s*([A-Z0-9][A-Z0-9&.,'()\/ -]{2,}?)(?:\s+via API\b|$)/i,
    /Pay Bill(?:\s+Fuliza\s+M-Pesa)?\s+to\s+\d+\s*-\s*([A-Z0-9][A-Z0-9&.,'()\/ -]{2,}?)(?:\s+Acc\.?|\s+Account\b|$)/i,
    /Business Payment from\s+\d+\s*-\s*([A-Z0-9][A-Z0-9&.,'()\/ -]{2,}?)(?:\s+via API\b|$)/i,
    /Salary Payment from\s+\d+\s*-\s*([A-Z0-9][A-Z0-9&.,'()\/ -]{2,}?)(?:\s+via API\b|$)/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      return stripTrailingNoise(match[1]!).trim();
    }
  }

  if (/FULIZA/i.test(text)) {
    return "Fuliza";
  }
  if (/KCB\s*M[- ]?PESA/i.test(text)) {
    return "KCB M-Pesa";
  }
  return stripTrailingNoise(transaction.description || transaction.rawText).trim();
}

function determineCategory(candidate: string, transaction: StatementIntelligenceTransaction): { category: StatementCategory; canonicalName: string; confidence: number; evidence: string[] } {
  const normalizedCandidate = normalizeEntityKey(candidate);
  const haystack = normalizeEntityKey(`${transaction.description} ${transaction.rawText}`);
  const evidence: string[] = [];

  for (const category of Object.keys(CATEGORY_KEYWORDS) as StatementCategory[]) {
    for (const entry of CATEGORY_KEYWORDS[category]) {
      if (entry.pattern.test(haystack) || entry.pattern.test(normalizedCandidate)) {
        evidence.push(`${category}:${entry.canonical}`);
        return {
          category,
          canonicalName: entry.canonical,
          confidence: entry.confidence,
          evidence,
        };
      }
    }
  }

  if (/KCB\s*M[- ]?PESA|FULIZA|OVERDRAFT OF CREDIT PARTY|M-?PESA OVERDRAW/i.test(haystack)) {
    return { category: "loan", canonicalName: "Fuliza", confidence: 90, evidence: ["loan:default"] };
  }

  return {
    category: "other",
    canonicalName: normalizedCandidate || "Other",
    confidence: 35,
    evidence: ["fallback:other"],
  };
}

function detectTransactionKind(transaction: StatementIntelligenceTransaction): TransactionKind {
  const text = normalizeEntityKey(`${transaction.description} ${transaction.rawText}`);
  if (/LOAN DISBURS|WITHDRAW/i.test(text) && /KCB\s*M[- ]?PESA/i.test(text)) {
    return "disbursement";
  }
  if (/LOAN REPAYMENT|FULIZA|PAY BILL|MERCHANT PAYMENT|CUSTOMER TRANSFER|OVERDRAFT OF CREDIT PARTY/i.test(text)) {
    return "repayment";
  }
  if (/CHARGE|FEE/i.test(text)) {
    return "fee";
  }
  if (/DEPOSIT|SALARY PAYMENT|CASH IN|RECEIVED/i.test(text)) {
    return "deposit";
  }
  return "other";
}

function isLoanExpenseTransaction(transaction: StatementIntelligenceTransaction): boolean {
  if (transaction.category !== "loan") {
    return false;
  }
  return transaction.direction === "outflow" && transaction.kind !== "disbursement";
}

function loadMerchantCacheFile(): MerchantCacheStore {
  if (merchantCache) {
    return merchantCache;
  }

  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        merchantCache = parsed as MerchantCacheStore;
        return merchantCache;
      }
    }
  } catch {
    // Best effort cache load.
  }

  merchantCache = {};
  return merchantCache;
}

async function persistMerchantCache(): Promise<void> {
  const cache = loadMerchantCacheFile();
  await fsp.mkdir(path.dirname(CACHE_FILE), { recursive: true });
  await fsp.writeFile(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
}

function queueMerchantCacheWrite(): Promise<void> {
  merchantCacheWriteQueue = merchantCacheWriteQueue.then(() => persistMerchantCache()).catch(() => {
    // Ignore cache write failures; analysis should still succeed.
  });
  return merchantCacheWriteQueue;
}

async function resolveMerchantMetadataOnline(candidate: string): Promise<{ canonicalName: string; category: StatementCategory; confidence: number } | null> {
  const query = normalizeWhitespace(candidate).trim();
  if (!query) {
    return null;
  }

  const endpoint = `https://api.duckduckgo.com/?q=${encodeURIComponent(`${query} Kenya business`)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    if (!response.ok) {
      return null;
    }
    const payload = await response.json() as Record<string, any>;
    const fields = [
      payload.AbstractText,
      payload.Abstract,
      payload.Heading,
      payload.Answer,
      payload.Definition,
      ...(Array.isArray(payload.RelatedTopics) ? payload.RelatedTopics.flatMap((item: any) => [item?.Text, item?.Result, ...(Array.isArray(item?.Topics) ? item.Topics.map((topic: any) => topic?.Text) : [])]) : []),
    ]
      .filter((value): value is string => typeof value === "string")
      .map((value) => normalizeWhitespace(value))
      .filter(Boolean);

    const combined = normalizeEntityKey(fields.join(" "));
    if (!combined) {
      return null;
    }

    const onlineCategory = (Object.keys(CATEGORY_KEYWORDS) as StatementCategory[]).find((category) => {
      if (category === "other") {
        return false;
      }
      return CATEGORY_KEYWORDS[category].some((entry) => entry.pattern.test(combined));
    }) || null;

    if (onlineCategory) {
      return {
        canonicalName: fields[0]!.split(/[|,-]/)[0]!.trim(),
        category: onlineCategory,
        confidence: 72,
      };
    }

    if (/\bHOSPITAL\b|\bCLINIC\b|\bPHARMACY\b|\bMEDICAL\b/i.test(combined)) {
      return { canonicalName: fields[0]!, category: "healthcare", confidence: 68 };
    }
    if (/\bSCHOOL\b|\bUNIVERSITY\b|\bCOLLEGE\b|\bTVET\b|\bACADEMY\b/i.test(combined)) {
      return { canonicalName: fields[0]!, category: "education", confidence: 68 };
    }
    if (/\bECITIZEN\b|\bPASSPORT\b|\bKRA\b|\bNTSA\b|\bIMMIGRATION\b/i.test(combined)) {
      return { canonicalName: fields[0]!, category: "government", confidence: 68 };
    }

    return {
      canonicalName: fields[0]!,
      category: "other",
      confidence: 55,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function enrichUnknownMerchants(transactions: StatementIntelligenceTransaction[], onlineLookupEnabled: boolean): Promise<void> {
  const cache = loadMerchantCacheFile();
  const unknownCandidates = new Map<string, string>();

  for (const transaction of transactions) {
    if (transaction.category !== "other" || transaction.direction !== "outflow") {
      continue;
    }
    const candidate = normalizeEntityKey(extractMerchantCandidate(transaction));
    if (!candidate || candidate.length < 3) {
      continue;
    }
    const cacheEntry = cache[candidate];
    if (cacheEntry) {
      transaction.category = cacheEntry.category;
      transaction.partyName = cacheEntry.canonicalName;
      transaction.normalizedPartyName = cacheEntry.normalizedMerchant;
      transaction.confidence = Math.max(transaction.confidence, cacheEntry.confidence);
      transaction.evidence.push(`cache:${cacheEntry.source}`);
      continue;
    }
    unknownCandidates.set(candidate, candidate);
  }

  if (!onlineLookupEnabled || unknownCandidates.size === 0) {
    return;
  }

  const entries = Array.from(unknownCandidates.values()).slice(0, 12);
  const settled = await Promise.allSettled(entries.map((candidate) => resolveMerchantMetadataOnline(candidate)));
  for (let index = 0; index < settled.length; index += 1) {
    const candidate = entries[index]!;
    const result = settled[index];
    if (!result || result.status !== "fulfilled" || !result.value) {
      continue;
    }
    cache[candidate] = {
      normalizedMerchant: candidate,
      canonicalName: result.value.canonicalName,
      category: result.value.category,
      confidence: result.value.confidence,
      source: "online",
    };
    for (const transaction of transactions) {
      const transactionCandidate = normalizeEntityKey(extractMerchantCandidate(transaction));
      if (transactionCandidate === candidate && transaction.category === "other") {
        transaction.category = result.value.category;
        transaction.partyName = result.value.canonicalName;
        transaction.normalizedPartyName = candidate;
        transaction.confidence = Math.max(transaction.confidence, result.value.confidence);
        transaction.evidence.push("online:lookup");
      }
    }
  }

  await queueMerchantCacheWrite();
}

function buildCategorySummaries(transactions: StatementIntelligenceTransaction[]): StatementCategorySummary[] {
  const buckets = new Map<StatementCategory, { totalAmount: number; count: number; confidence: number; parties: Set<string> }>();
  for (const category of Object.keys(CATEGORY_LABELS) as StatementCategory[]) {
    buckets.set(category, { totalAmount: 0, count: 0, confidence: 0, parties: new Set() });
  }

  for (const transaction of transactions) {
    const bucket = buckets.get(transaction.category) || buckets.get("other")!;
    if (transaction.direction === "outflow") {
      bucket.totalAmount += transaction.amount;
      bucket.count += 1;
      bucket.confidence += transaction.confidence;
      if (transaction.partyName) {
        bucket.parties.add(transaction.partyName);
      }
    }
  }

  return (Object.keys(CATEGORY_LABELS) as StatementCategory[])
    .map((category) => {
      const bucket = buckets.get(category)!;
      return {
        category,
        label: CATEGORY_LABELS[category],
        transactionCount: bucket.count,
        totalAmount: Number(bucket.totalAmount.toFixed(2)),
        averageConfidence: bucket.count > 0 ? Number((bucket.confidence / bucket.count).toFixed(1)) : 0,
        uniqueParties: bucket.parties.size,
      };
    })
    .filter((summary) => summary.transactionCount > 0 || summary.category === "other");
}

function buildLenderSummaries(transactions: StatementIntelligenceTransaction[]): StatementLenderSummary[] {
  const buckets = new Map<string, { lender: string; normalizedLender: string; totalAmount: number; count: number; confidence: number }>();
  for (const transaction of transactions) {
    if (transaction.category !== "loan" || transaction.direction !== "outflow" || transaction.kind === "disbursement") {
      continue;
    }
    const normalized = normalizeEntityKey(transaction.partyName || transaction.normalizedPartyName || "Unknown lender");
    const entry = buckets.get(normalized) || {
      lender: transaction.partyName || transaction.normalizedPartyName || "Unknown lender",
      normalizedLender: normalized,
      totalAmount: 0,
      count: 0,
      confidence: 0,
    };
    entry.totalAmount += transaction.amount;
    entry.count += 1;
    entry.confidence += transaction.confidence;
    buckets.set(normalized, entry);
  }

  return Array.from(buckets.values())
    .map((entry) => ({
      lender: entry.lender,
      normalizedLender: entry.normalizedLender,
      transactionCount: entry.count,
      totalAmount: Number(entry.totalAmount.toFixed(2)),
      averageConfidence: entry.count > 0 ? Number((entry.confidence / entry.count).toFixed(1)) : 0,
    }))
    .sort((left, right) => right.totalAmount - left.totalAmount || right.transactionCount - left.transactionCount);
}

function applyArrearsFlags(
  transactions: StatementIntelligenceTransaction[],
  arrearsWindows: StatementArrearsWindow[],
): StatementIntelligenceTransaction[] {
  if (!arrearsWindows.length) {
    return transactions;
  }

  const windows = arrearsWindows
    .map((window) => ({
      ...window,
      start: window.startDateIso ? new Date(window.startDateIso).getTime() : Number.NaN,
      end: window.endDateIso ? new Date(window.endDateIso).getTime() : Number.NaN,
    }))
    .filter((window) => Number.isFinite(window.start) && Number.isFinite(window.end));

  return transactions.map((transaction) => {
    const timestamp = transaction.dateTimeIso ? new Date(transaction.dateTimeIso).getTime() : Number.NaN;
    if (!Number.isFinite(timestamp)) {
      return transaction;
    }
    const window = windows.find((candidate) => timestamp >= candidate.start && timestamp <= candidate.end);
    if (!window) {
      return transaction;
    }
    return {
      ...transaction,
      isDuringArrears: true,
      cemesLoanRef: window.loanRef,
    };
  });
}

function summarizeTotals(transactions: StatementIntelligenceTransaction[]): StatementIntelligenceAnalysis["totals"] {
  let incoming = 0;
  let outgoing = 0;
  let confidence = 0;
  let count = 0;
  for (const transaction of transactions) {
    if (transaction.direction === "outflow") {
      outgoing += transaction.amount;
      confidence += transaction.confidence;
      count += 1;
    }
    if (transaction.direction === "inflow") {
      incoming += transaction.amount;
    }
  }
  return {
    totalIncoming: Number(incoming.toFixed(2)),
    totalOutgoing: Number(outgoing.toFixed(2)),
    classifiedAmount: Number((incoming + outgoing).toFixed(2)),
    averageConfidence: count > 0 ? Number((confidence / count).toFixed(1)) : 0,
  };
}

export async function analyzeStatementBundle(options: {
  mpesaFile: Buffer;
  mpesaFileName?: string | null;
  mpesaAccessCode?: string | null;
  cemesFile?: Buffer | null;
  cemesFileName?: string | null;
  onlineLookupEnabled?: boolean;
}): Promise<StatementIntelligenceAnalysis> {
  const onlineLookupEnabled = options.onlineLookupEnabled !== false;
  const mpesaPassword = String(options.mpesaAccessCode || "").trim();
  if (!mpesaPassword) {
    throw new Error("M-Pesa statement access code is required");
  }

  const mpesa = parseMpesaStatement(options.mpesaFile, mpesaPassword, options.mpesaFileName || null);
  const transactions = [...mpesa.transactions];
  const cemes = options.cemesFile ? parseCemesHtml(options.cemesFile, options.cemesFileName || null) : null;

  const enrichedTransactions = transactions.map((transaction) => {
    const candidate = extractMerchantCandidate(transaction);
    const classification = determineCategory(candidate, transaction);
    const normalizedPartyName = normalizeEntityKey(classification.canonicalName || candidate || transaction.description);
    return {
      ...transaction,
      partyName: classification.canonicalName || transaction.partyName || candidate || "Unknown",
      normalizedPartyName,
      category: classification.category,
      kind: transaction.kind === "other" ? detectTransactionKind(transaction) : transaction.kind,
      confidence: Math.max(transaction.confidence, classification.confidence),
      evidence: [...transaction.evidence, ...classification.evidence],
    };
  });

  await enrichUnknownMerchants(enrichedTransactions, onlineLookupEnabled);

  if (cemes) {
    const cemesTransactions = cemes.transactions;
    const arrearsMap = new Map<string, StatementArrearsWindow>();
    for (const window of cemes.arrearsWindows) {
      arrearsMap.set(window.id, window);
    }

    for (const transaction of enrichedTransactions) {
      if (!isLoanExpenseTransaction(transaction) || !transaction.dateTimeIso) {
        continue;
      }
      const timestamp = new Date(transaction.dateTimeIso).getTime();
      for (const window of arrearsMap.values()) {
        const start = window.startDateIso ? new Date(window.startDateIso).getTime() : Number.NaN;
        const end = window.endDateIso ? new Date(window.endDateIso).getTime() : Number.NaN;
        if (!Number.isFinite(start) || !Number.isFinite(end)) {
          continue;
        }
        if (timestamp >= start && timestamp <= end) {
          transaction.isDuringArrears = true;
          transaction.cemesLoanRef = window.loanRef;
          break;
        }
      }
    }

    const crossAnalysisTransactions = enrichedTransactions.filter((transaction) => transaction.isDuringArrears && transaction.category === "loan" && transaction.direction === "outflow");
    const grandTotal = crossAnalysisTransactions.reduce((sum, transaction) => sum + transaction.amount, 0);
    const arrearsLenderSummaries = buildLenderSummaries(crossAnalysisTransactions);
    const cemesTransactionMap = new Map(cemesTransactions.map((transaction) => [transaction.id, transaction]));
    void cemesTransactionMap;

    return {
      generatedAt: new Date().toISOString(),
      source: {
        mpesa: mpesa.source,
        cemes: cemes.source,
      },
      transactions: applyArrearsFlags(enrichedTransactions, cemes.arrearsWindows),
      categorySummaries: buildCategorySummaries(enrichedTransactions),
      lenderSummaries: buildLenderSummaries(enrichedTransactions),
      arrears: {
        available: true,
        grandTotal: Number(grandTotal.toFixed(2)),
        transactionCount: crossAnalysisTransactions.length,
        windows: cemes.arrearsWindows,
        transactions: crossAnalysisTransactions,
        lenderSummaries: arrearsLenderSummaries,
      },
      totals: summarizeTotals(enrichedTransactions),
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    source: {
      mpesa: mpesa.source,
      cemes: null,
    },
    transactions: enrichedTransactions,
    categorySummaries: buildCategorySummaries(enrichedTransactions),
    lenderSummaries: buildLenderSummaries(enrichedTransactions),
    arrears: null,
    totals: summarizeTotals(enrichedTransactions),
  };
}

export async function buildStatementIntelligenceExportPayload(options: {
  analysis: StatementIntelligenceAnalysis;
  title?: string;
  filters?: Record<string, unknown>;
  transactions?: StatementIntelligenceTransaction[];
}): Promise<StatementIntelligenceExportPayload> {
  const analysis = options.analysis;
  const transactions = options.transactions || analysis.transactions;
  const title = options.title || "M-Pesa Transaction Intelligence";
  const filters = options.filters || {};
  const loanTransactions = transactions.filter((transaction) => transaction.category === "loan" && transaction.direction === "outflow" && transaction.kind !== "disbursement");
  const sections: StatementIntelligenceExportSection[] = [
    {
      sheetName: "Summary",
      title: "Summary",
      headers: ["Metric", "Value"],
      rows: [
        { Metric: "Generated at", Value: analysis.generatedAt },
        { Metric: "Customer name", Value: analysis.source.mpesa.customerName || "" },
        { Metric: "Statement period from", Value: analysis.source.mpesa.statementPeriod.from || "" },
        { Metric: "Statement period to", Value: analysis.source.mpesa.statementPeriod.to || "" },
        { Metric: "Total outgoing", Value: analysis.totals.totalOutgoing },
        { Metric: "Total incoming", Value: analysis.totals.totalIncoming },
        { Metric: "Average confidence", Value: `${analysis.totals.averageConfidence}%` },
      ],
    },
    {
      sheetName: "Category Summary",
      title: "Category Summary",
      headers: ["Category", "Transactions", "Total Amount", "Average Confidence", "Unique Parties"],
      rows: analysis.categorySummaries.map((summary) => ({
        Category: summary.label,
        Transactions: summary.transactionCount,
        "Total Amount": summary.totalAmount,
        "Average Confidence": `${summary.averageConfidence}%`,
        "Unique Parties": summary.uniqueParties,
      })),
    },
    {
      sheetName: "Transactions",
      title: "Transactions",
      headers: ["Date", "Category", "Party", "Kind", "Direction", "Amount", "Confidence", "Reference", "Description", "During Arrears"],
      rows: transactions.map((transaction) => ({
        Date: ensureIsoLabel(transaction.dateTimeIso),
        Category: CATEGORY_LABELS[transaction.category],
        Party: transaction.partyName,
        Kind: transaction.kind,
        Direction: transaction.direction,
        Amount: transaction.amount,
        Confidence: `${transaction.confidence}%`,
        Reference: transaction.reference || "",
        Description: transaction.description,
        "During Arrears": transaction.isDuringArrears ? "Yes" : "No",
      })),
    },
    {
      sheetName: "Loan Payments",
      title: "Loan Payments",
      headers: ["Date", "Lender", "Amount", "Reference", "Description", "Confidence", "During Arrears"],
      rows: loanTransactions.map((transaction) => ({
        Date: ensureIsoLabel(transaction.dateTimeIso),
        Lender: transaction.partyName,
        Amount: transaction.amount,
        Reference: transaction.reference || "",
        Description: transaction.description,
        Confidence: `${transaction.confidence}%`,
        "During Arrears": transaction.isDuringArrears ? "Yes" : "No",
      })),
    },
  ];

  if (analysis.arrears) {
    sections.push({
      sheetName: "Arrears",
      title: "Arrears Cross-Analysis",
      headers: ["Date", "Lender", "Amount", "Reference", "Description", "Confidence", "Loan Ref"],
      rows: analysis.arrears.transactions.map((transaction) => ({
        Date: ensureIsoLabel(transaction.dateTimeIso),
        Lender: transaction.partyName,
        Amount: transaction.amount,
        Reference: transaction.reference || "",
        Description: transaction.description,
        Confidence: `${transaction.confidence}%`,
        "Loan Ref": transaction.cemesLoanRef || "",
      })),
    });
  }

  if (filters && Object.keys(filters).length > 0) {
    sections.push({
      sheetName: "Filters",
      title: "Filters",
      headers: ["Filter", "Value"],
      rows: Object.entries(filters).map(([key, value]) => ({ Filter: key, Value: typeof value === "string" ? value : JSON.stringify(value) })),
    });
  }

  return {
    title,
    generatedAt: analysis.generatedAt,
    filters,
    sections,
  };
}

export {
  CATEGORY_LABELS,
  MPESA_LOAN_ALIASES,
  CATEGORY_KEYWORDS,
  isLoanExpenseTransaction,
  normalizeEntityKey,
  normalizeWhitespace,
  parseMoney,
  parseDateTime,
  extractMerchantCandidate,
  determineCategory,
  detectTransactionKind,
  buildLenderSummaries,
  buildCategorySummaries,
};
