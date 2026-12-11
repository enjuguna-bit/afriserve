import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import express from "express";
import test from "node:test";
import { applySecurityMiddleware } from "../src/config/security.js";
import { getSafeErrorType } from "../src/utils/logRedaction.js";
import { api, startServer } from "./integration-helpers.js";

function setEnv(name: string, value: string): () => void {
  const previous = process.env[name];
  process.env[name] = value;
  return () => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  };
}

async function closeServer(server: ReturnType<ReturnType<typeof express>['listen']>): Promise<void> {
  if (!server.listening) return;
  const closed = new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  server.closeAllConnections();
  await closed;
}

test("HTTP request and response previews redact token variants and OTPs", async () => {
  const restoreBodies = setEnv("LOG_HTTP_BODIES", "true");
  const restoreSampleRate = setEnv("LOG_HTTP_SAMPLE_RATE", "1");
  const restoreNodeEnv = setEnv("NODE_ENV", "test");
  const entries: Array<{ message: string; metadata: Record<string, unknown> }> = [];
  const app = express();
  const server = (() => {
    applySecurityMiddleware(app, {
      logger: { info: (message: string, metadata: Record<string, unknown>) => entries.push({ message, metadata }) } as any,
      metrics: null,
    });
    app.post("/redaction", (req, res) => {
      (req as express.Request & { responseBodyPreview?: unknown }).responseBodyPreview = req.body;
      res.json({ ok: true });
    });
    return app.listen(0, "127.0.0.1");
  })();

  try {
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/redaction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password: "password-test-sentinel",
        accessToken: "access-test-sentinel",
        refreshToken: "refresh-test-sentinel",
        otp: "otp-test-sentinel",
        email: "customer-test@example.com",
        nationalId: "national-id-test-sentinel",
      }),
    });
    await response.body?.cancel();

    const requestLog = entries.find((entry) => entry.message === "http.request.completed");
    assert.ok(requestLog);
    const serialized = `${requestLog.metadata.requestBodyPreview}\n${requestLog.metadata.responseBodyPreview}`;
    for (const sentinel of [
      "password-test-sentinel",
      "access-test-sentinel",
      "refresh-test-sentinel",
      "otp-test-sentinel",
      "customer-test@example.com",
      "national-id-test-sentinel",
    ]) {
      assert.equal(serialized.includes(sentinel), false);
    }
  } finally {
    await closeServer(server);
    restoreBodies();
    restoreSampleRate();
    restoreNodeEnv();
  }
});

test("structured application logs redact credentials and customer identifiers", () => {
  const output = execFileSync(process.execPath, [
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    "import { createLogger } from './src/services/logger.ts'; const logger = createLogger({ level: 'info' }); const circular = {}; circular.self = circular; logger.info('security.redaction.test', { credentials: { accessToken: 'access-test-sentinel', refreshToken: 'refresh-test-sentinel', oneTimeOtp: 'otp-test-sentinel', apiKey: 'api-key-test-sentinel' }, customer: { email: 'customer-test@example.com', phoneNumber: '+254700000099', nationalId: 'national-id-test-sentinel' }, authTokenStrategy: 'redis', error: new Error('password-error-test-sentinel customer-error@example.com'), circular });",
  ], {
    cwd: process.cwd(),
    encoding: "utf8",
  });

  for (const sentinel of [
    "access-test-sentinel",
    "refresh-test-sentinel",
    "otp-test-sentinel",
    "api-key-test-sentinel",
    "customer-test@example.com",
    "+254700000099",
    "national-id-test-sentinel",
    "password-error-test-sentinel",
    "customer-error@example.com",
  ]) {
    assert.equal(output.includes(sentinel), false);
  }
  assert.match(output, /"authTokenStrategy":"redis"/);
  assert.match(output, /\[Circular\]/);
});

test("fallback infrastructure logs expose only error type, never exception details", () => {
  const error = new Error("redis://user:password-secret@host reset-token-secret");
  assert.equal(getSafeErrorType(error), "Error");
  assert.equal(getSafeErrorType("redis://user:password-secret@host"), "NonError");
});

test("password reset requests never write reset tokens or email addresses to logs", async () => {
  const { baseUrl, stop, getLogs } = await startServer();
  try {
    const result = await api(baseUrl, "/api/auth/reset-password/request", {
      method: "POST",
      body: { email: "admin@afriserve.local" },
    });
    assert.equal(result.status, 200);
  } finally {
    await stop();
  }

  const output = getLogs();
  assert.doesNotMatch(output, /"token":"[0-9a-f]{64}"/i);
  assert.equal(output.includes("admin@afriserve.local"), false);
});
