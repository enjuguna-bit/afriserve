import type { NextFunction, Request, Response } from "express";
import { getCurrentTenantId } from "../utils/tenantStore.js";
import {
  createSignedClientDocumentUrl,
  extractClientDocumentObjectKey,
} from "../utils/privateDocumentUrls.js";

const sensitiveKeys = new Set([
  "password_hash",
  "token_version",
  "locked_until",
  "failed_login_attempts",
  "password",
  "secret",
  "client_secret",
  "private_key",
  "reset_token",
  "reset_token_hash",
  "reset_token_expires_at",
  "mfa_secret",
  "totp_secret",
  "pin_hash",
  "activation_code_hash",
]);

const documentUrlKeys = new Set(["photo_url", "id_document_url", "photoUrl", "idDocumentUrl"]);

function isDecimalLike(value: unknown): value is { toString: () => string } {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as { constructor?: { name?: string }; toString?: () => string; toFixed?: () => string };
  return candidate.constructor?.name === "Decimal"
    || (typeof candidate.toString === "function" && typeof candidate.toFixed === "function");
}

function sanitizeResponsePayload(payload: unknown): unknown {
  if (Array.isArray(payload)) {
    return payload.map((item) => sanitizeResponsePayload(item));
  }

  if (payload instanceof Date) {
    return payload.toISOString();
  }

  if (isDecimalLike(payload)) {
    return payload.toString();
  }

  if (!payload || typeof payload !== "object") {
    return payload;
  }

  const source = payload as Record<string, unknown>;
  const result: Record<string, unknown> = {};

  Object.entries(source).forEach(([key, value]) => {
    if (!sensitiveKeys.has(key)) {
      if (documentUrlKeys.has(key) && typeof value === "string") {
        const objectKey = extractClientDocumentObjectKey(value);
        result[key] = objectKey
          ? createSignedClientDocumentUrl(objectKey, getCurrentTenantId())
          : sanitizeResponsePayload(value);
      } else {
        result[key] = sanitizeResponsePayload(value);
      }
    }
  });

  return result;
}

function sanitizeResponseMiddleware(_req: Request, res: Response, next: NextFunction) {
  const originalJson = res.json.bind(res);
  res.json = (payload: unknown) => originalJson(sanitizeResponsePayload(payload));
  next();
}

export {
  sanitizeResponsePayload,
  sanitizeResponseMiddleware,
};
