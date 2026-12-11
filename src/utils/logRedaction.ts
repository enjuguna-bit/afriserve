const SAFE_METADATA_SUFFIXES = ["set", "count", "enabled", "strategy", "active", "requested", "version", "configured"];

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function shouldRedactKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SAFE_METADATA_SUFFIXES.some((suffix) => normalized.endsWith(suffix))) {
    return false;
  }

  const sensitive = normalized.includes("password")
    || normalized.includes("secret")
    || normalized.includes("token")
    || normalized.includes("authorization")
    || normalized.includes("cookie")
    || normalized.includes("apikey")
    || normalized.includes("privatekey")
    || normalized.includes("signingkey")
    || normalized.includes("accesskey")
    || normalized.includes("refreshkey")
    || normalized.endsWith("otp")
    || normalized.includes("passcode")
    || normalized === "pin"
    || normalized.endsWith("pin")
    || normalized.includes("pincode")
    || normalized.endsWith("cvv");
  const personal = normalized.includes("email")
    || normalized.endsWith("phone")
    || normalized.endsWith("phonenumber")
    || normalized.endsWith("mobilephone")
    || normalized.includes("nationalid")
    || normalized.includes("idnumber")
    || normalized.includes("passport")
    || normalized.includes("krapin")
    || normalized.includes("taxid")
    || normalized.includes("dateofbirth")
    || normalized.endsWith("dob")
    || normalized.endsWith("address")
    || normalized.includes("fullname")
    || normalized.includes("firstname")
    || normalized.includes("lastname")
    || normalized.includes("nextofkin")
    || normalized.includes("accountreference")
    || normalized.includes("accountnumber")
    || normalized.includes("iddocumenturl")
    || normalized.includes("photourl");

  return sensitive || personal;
}

function redactFreeText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\b[0-9a-f]{64}\b/gi, "[REDACTED_TOKEN]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]");
}

function redactSensitiveLogData(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") {
    return redactFreeText(value);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  let output: unknown;
  if (Array.isArray(value)) {
    output = value.map((entry) => redactSensitiveLogData(entry, seen));
  } else {
    const record = value as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      sanitized[key] = shouldRedactKey(key)
        ? "[REDACTED]"
        : redactSensitiveLogData(entry, seen);
    }
    output = sanitized;
  }

  seen.delete(value);
  return output;
}

function getSafeErrorType(error: unknown): "Error" | "NonError" {
  return error instanceof Error ? "Error" : "NonError";
}

export { getSafeErrorType, redactSensitiveLogData };
