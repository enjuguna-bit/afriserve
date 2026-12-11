import path from "node:path";
import multer from "multer";
import type { Request, Response, NextFunction } from "express";
import type { RouteRegistrar } from "../types/routeDeps.js";
import { analyzeStatementBundle } from "../services/statementIntelligenceService.js";
import { buildStatementIntelligenceExportDocument } from "../services/statementIntelligenceExportService.js";

type StatementIntelligenceRouteDeps = {
  authenticate: (...args: any[]) => any;
  authorize: (...roles: string[]) => (...args: any[]) => any;
  writeAuditLog?: (payload: Record<string, any>) => Promise<void> | void;
  logger?: {
    info?: (message: string, payload?: Record<string, any>) => void;
    warn?: (message: string, payload?: Record<string, any>) => void;
  } | null;
};

type StatementIntelligenceUploadRequest = Request & {
  user: Record<string, any>;
  files?: Record<string, Express.Multer.File[]>;
  body: Record<string, unknown>;
};

type StatementIntelligenceExportRequest = Request & {
  user: Record<string, any>;
  body: Record<string, any>;
};

function isPdfFile(file: Express.Multer.File): boolean {
  const mimeType = String(file.mimetype || "").toLowerCase();
  const extension = path.extname(String(file.originalname || "")).toLowerCase();
  return mimeType === "application/pdf" || extension === ".pdf";
}

function isLikelyCemesFile(file: Express.Multer.File): boolean {
  const mimeType = String(file.mimetype || "").toLowerCase();
  const extension = path.extname(String(file.originalname || "")).toLowerCase();
  return (
    mimeType.startsWith("text/html")
    || mimeType === "application/vnd.ms-excel"
    || mimeType === "application/octet-stream"
    || mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    || extension === ".xls"
    || extension === ".xlsx"
    || extension === ".html"
    || extension === ".htm"
  );
}

function normalizeString(value: unknown): string {
  return String(value || "").trim();
}

function getUploadedFile(files: Record<string, Express.Multer.File[]> | undefined, fieldName: string): Express.Multer.File | null {
  const file = files?.[fieldName]?.[0] || null;
  return file && Buffer.isBuffer(file.buffer) ? file : null;
}

function resolveExportFormat(value: unknown): "pdf" | "xlsx" | null {
  const normalized = normalizeString(value).toLowerCase();
  if (normalized === "pdf" || normalized === "xlsx") {
    return normalized;
  }
  return null;
}

function registerStatementIntelligenceRoutes(app: RouteRegistrar, deps: StatementIntelligenceRouteDeps) {
  const { authenticate, authorize, writeAuditLog, logger = null } = deps;

  const uploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: {
      files: 2,
      fileSize: 25 * 1024 * 1024,
    },
  }).fields([
    { name: "mpesaFile", maxCount: 1 },
    { name: "cemesFile", maxCount: 1 },
  ]);

  app.post(
    "/api/statement-intelligence/analyze",
    authenticate,
    authorize("admin", "finance", "operations_manager"),
    (req: Request, res: Response, next: NextFunction) => {
      uploadMiddleware(req, res, async (uploadError: unknown) => {
        if (uploadError) {
          if (uploadError instanceof multer.MulterError) {
            if (uploadError.code === "LIMIT_FILE_SIZE") {
              res.status(413).json({ message: "Uploaded statement exceeds the supported size limit." });
              return;
            }
            res.status(400).json({ message: uploadError.message || "Invalid multipart payload." });
            return;
          }
          next(uploadError);
          return;
        }

        try {
          const typedReq = req as StatementIntelligenceUploadRequest;
          const files = typedReq.files || {};
          const mpesaFile = getUploadedFile(files, "mpesaFile");
          if (!mpesaFile || !isPdfFile(mpesaFile)) {
            res.status(400).json({ message: "Upload a valid M-Pesa PDF statement in the mpesaFile field." });
            return;
          }

          const cemesFile = getUploadedFile(files, "cemesFile");
          if (cemesFile && !isLikelyCemesFile(cemesFile)) {
            res.status(400).json({ message: "The CEMES file must be an HTML-based Excel export or an .xls/.xlsx upload." });
            return;
          }

          const accessCode = normalizeString(typedReq.body?.accessCode || typedReq.body?.mpesaAccessCode || typedReq.body?.statementAccessCode);
          if (!accessCode) {
            res.status(400).json({ message: "The M-Pesa statement access code is required." });
            return;
          }

          const analysis = await analyzeStatementBundle({
            mpesaFile: mpesaFile.buffer,
            mpesaFileName: mpesaFile.originalname || null,
            mpesaAccessCode: accessCode,
            cemesFile: cemesFile?.buffer || null,
            cemesFileName: cemesFile?.originalname || null,
          });

          await writeAuditLog?.({
            userId: typedReq.user?.sub || null,
            action: "statement_intelligence.analyzed",
            targetType: "statement",
            targetId: null,
            details: JSON.stringify({
              mpesaFile: mpesaFile.originalname || null,
              cemesFile: cemesFile?.originalname || null,
              transactionCount: analysis.transactions.length,
              arrearsCount: analysis.arrears?.transactionCount || 0,
            }),
            ipAddress: typedReq.ip,
          });

          res.status(200).json(analysis);
        } catch (error: unknown) {
          logger?.warn?.("statement_intelligence.analyze_failed", {
            message: error instanceof Error ? error.message : String(error),
          });
          next(error);
        }
      });
    },
  );

  app.post(
    "/api/statement-intelligence/export",
    authenticate,
    authorize("admin", "finance", "operations_manager"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const typedReq = req as StatementIntelligenceExportRequest;
        const format = resolveExportFormat(typedReq.body?.format);
        if (!format) {
          res.status(400).json({ message: "Export format must be pdf or xlsx." });
          return;
        }

        const payload = typedReq.body?.payload;
        if (!payload || typeof payload !== "object") {
          res.status(400).json({ message: "Export payload is required." });
          return;
        }

        const exportDocument = buildStatementIntelligenceExportDocument(payload, format);
        res.setHeader("Content-Type", exportDocument.contentType);
        res.setHeader("Content-Disposition", `attachment; filename="${exportDocument.filename}"`);
        res.status(200).send(exportDocument.body);
      } catch (error: unknown) {
        next(error);
      }
    },
  );
}

export {
  registerStatementIntelligenceRoutes,
};

export type {
  StatementIntelligenceRouteDeps,
};

