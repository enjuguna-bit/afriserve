import crypto from "node:crypto";
import { getCurrentTenantId } from "./tenantStore.js";

const DOCUMENT_URL_PATH = "/api/uploads/client-document";
const SIGNED_URL_TTL_SECONDS = 15 * 60;
const DOCUMENT_KEY_PATTERN = /^(?:tenants\/([a-f0-9]{24})\/)?clients\/([1-9]\d*)\/(photo|id_document|guarantor_id_document|collateral_document)\/(\d{17}-[a-f0-9]{16}\.(?:jpg|jpeg|png|webp|heic|pdf|bin))$/;

function tenantDocumentPrefix(tenantId: string): string {
  return crypto.createHash("sha256").update(tenantId).digest("hex").slice(0, 24);
}

function isValidClientDocumentKey(objectKey: string, tenantId?: string): boolean {
  const match = DOCUMENT_KEY_PATTERN.exec(objectKey);
  if (!match) {
    return false;
  }

  const keyTenantPrefix = match[1];
  return !keyTenantPrefix || !tenantId || keyTenantPrefix === tenantDocumentPrefix(tenantId);
}

function getDocumentUrlSecrets(): string[] {
  const configuredSecrets = String(process.env.JWT_SECRETS || "")
    .split(/[\r\n,;]+/)
    .map((secret) => secret.trim())
    .filter(Boolean);
  const secrets = [...new Set([String(process.env.JWT_SECRET || "").trim(), ...configuredSecrets].filter(Boolean))];
  if (secrets.length === 0) {
    throw new Error("JWT secret configuration is required to sign client document URLs");
  }
  return secrets;
}

function signatureFor(objectKey: string, tenantId: string, expiresAt: number, secret: string): string {
  const derivedKey = crypto.createHmac("sha256", secret)
    .update("afriserve:private-client-document-url:v1", "utf8")
    .digest();
  const message = `v1\n${tenantId}\n${objectKey}\n${expiresAt}`;
  return crypto.createHmac("sha256", derivedKey).update(message, "utf8").digest("hex");
}

function createStoredClientDocumentUrl(objectKey: string): string {
  return `${DOCUMENT_URL_PATH}?key=${encodeURIComponent(objectKey)}`;
}

function createSignedClientDocumentUrl(
  objectKey: string,
  tenantId = getCurrentTenantId(),
  ttlSeconds = SIGNED_URL_TTL_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  if (!isValidClientDocumentKey(objectKey, tenantId)) {
    throw new Error("Invalid client document key for tenant");
  }

  const expiresAt = nowSeconds + ttlSeconds;
  const signature = signatureFor(objectKey, tenantId, expiresAt, getDocumentUrlSecrets()[0]!);
  const query = new URLSearchParams({
    key: objectKey,
    tenant: tenantId,
    expires: String(expiresAt),
    signature,
  });
  return `${DOCUMENT_URL_PATH}?${query.toString()}`;
}

function verifySignedClientDocumentUrl(params: {
  objectKey: string;
  tenantId: string;
  expiresAt: string;
  signature: string;
  nowSeconds?: number;
}): boolean {
  const { objectKey, tenantId, expiresAt, signature } = params;
  if (!tenantId || !/^\d+$/.test(expiresAt) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }
  if (!isValidClientDocumentKey(objectKey, tenantId)) {
    return false;
  }

  const expiry = Number(expiresAt);
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expiry) || expiry <= nowSeconds) {
    return false;
  }

  const suppliedSignature = Buffer.from(signature, "hex");
  return getDocumentUrlSecrets().some((secret) => {
    const expectedSignature = Buffer.from(signatureFor(objectKey, tenantId, expiry, secret), "hex");
    return suppliedSignature.length === expectedSignature.length
      && crypto.timingSafeEqual(suppliedSignature, expectedSignature);
  });
}

type DocumentUrlBase = { origin: string; pathname: string };

function normalizeBaseUrl(value: string, baseOrigin = "http://local.invalid"): DocumentUrlBase | null {
  try {
    const url = new URL(value, baseOrigin);
    return { origin: url.origin, pathname: url.pathname.replace(/\/$/, "") };
  } catch (_error) {
    return null;
  }
}

function getKnownDocumentUrlBases(): DocumentUrlBase[] {
  const values: string[] = [];
  const localPath = String(process.env.UPLOAD_PUBLIC_BASE_PATH || "/uploads").trim();
  values.push(localPath.startsWith("/") ? localPath : `/${localPath}`);
  values.push(String(process.env.UPLOAD_PUBLIC_BASE_URL || "").trim());
  values.push(String(process.env.UPLOAD_S3_PUBLIC_BASE_URL || "").trim());

  const endpointValue = String(process.env.UPLOAD_S3_ENDPOINT || "").trim();
  const bucket = String(process.env.UPLOAD_S3_BUCKET || "").trim();
  if (endpointValue && bucket) {
    try {
      const endpoint = new URL(endpointValue);
      const basePath = endpoint.pathname.replace(/\/$/, "");
      const forcePathStyle = !/^(?:false|0|no)$/i.test(String(process.env.UPLOAD_S3_FORCE_PATH_STYLE || "true"));
      if (forcePathStyle) {
        values.push(`${endpoint.origin}${basePath}/${encodeURIComponent(bucket)}`);
      } else {
        endpoint.hostname = `${bucket}.${endpoint.hostname}`;
        values.push(`${endpoint.origin}${basePath}`);
      }
    } catch (_error) {
      // Invalid optional S3 configuration is rejected by environment validation.
    }
  }

  return values
    .filter(Boolean)
    .map((value) => normalizeBaseUrl(value))
    .filter((value): value is DocumentUrlBase => Boolean(value));
}

function decodeAndValidateObjectKey(encodedPath: string): string | null {
  try {
    const objectKey = encodedPath.split("/").map((segment) => decodeURIComponent(segment)).join("/");
    return isValidClientDocumentKey(objectKey) ? objectKey : null;
  } catch (_error) {
    return null;
  }
}

function extractClientDocumentObjectKey(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(value, "http://local.invalid");
  } catch (_error) {
    return null;
  }

  if (url.pathname === DOCUMENT_URL_PATH) {
    const key = url.searchParams.get("key");
    return key && isValidClientDocumentKey(key) ? key : null;
  }

  for (const base of getKnownDocumentUrlBases()) {
    if (url.origin !== base.origin) {
      continue;
    }
    const prefix = base.pathname;
    const remainder = url.pathname.startsWith(`${prefix}/`)
      ? url.pathname.slice(prefix.length + 1)
      : null;
    if (remainder) {
      const objectKey = decodeAndValidateObjectKey(remainder);
      if (objectKey) {
        return objectKey;
      }
    }
  }

  return null;
}

export {
  createSignedClientDocumentUrl,
  createStoredClientDocumentUrl,
  extractClientDocumentObjectKey,
  isValidClientDocumentKey,
  tenantDocumentPrefix,
  verifySignedClientDocumentUrl,
};
