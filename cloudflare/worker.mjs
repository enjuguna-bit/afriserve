import { DurableObject } from "cloudflare:workers";

const API_PORT = 3000;
const API_INSTANCE_NAME = "afriserve-api-20261213-restart";
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;

// Names (never values) of required settings that are missing or malformed.
function runtimeConfigurationProblems(env) {
  const problems = [];
  const text = (key) => String(env[key] || "").trim();
  const hasProtocol = (key, protocols) => {
    try {
      return protocols.includes(new URL(text(key)).protocol);
    } catch {
      return false;
    }
  };

  if (text("DB_CLIENT").toLowerCase() !== "postgres") problems.push("DB_CLIENT");
  if (text("JWT_SECRET").length < 32) problems.push("JWT_SECRET");
  if (!hasProtocol("DATABASE_URL", ["postgres:", "postgresql:"])) problems.push("DATABASE_URL");
  if (!hasProtocol("REDIS_URL", ["redis:", "rediss:"])) problems.push("REDIS_URL");
  if (text("UPLOAD_STORAGE_DRIVER").toLowerCase() !== "s3") problems.push("UPLOAD_STORAGE_DRIVER");
  for (const key of ["UPLOAD_S3_BUCKET", "UPLOAD_S3_ACCESS_KEY_ID", "UPLOAD_S3_SECRET_ACCESS_KEY"]) {
    if (!text(key)) problems.push(key);
  }
  if (!hasProtocol("UPLOAD_S3_ENDPOINT", ["https:"])) problems.push("UPLOAD_S3_ENDPOINT");
  return problems;
}

function buildContainerEnvironment(env, publicOrigin) {
  const containerEnv = {};

  // Worker vars and secrets are passed to the container without writing them
  // into the image or Wrangler's checked-in configuration.
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      containerEnv[key] = value;
    }
  }

  containerEnv.NODE_ENV = "production";
  containerEnv.PORT = String(API_PORT);
  containerEnv.DB_CLIENT = "postgres";
  containerEnv.UPLOAD_STORAGE_DRIVER = "s3";
  containerEnv.UPLOAD_S3_REGION ||= "auto";
  containerEnv.UPLOAD_S3_FORCE_PATH_STYLE ||= "true";
  containerEnv.CORS_ORIGINS ||= publicOrigin;
  containerEnv.TRUST_PROXY = "true";
  containerEnv.HTTPS_ENFORCE_IN_PRODUCTION = "true";
  containerEnv.HTTPS_TRUST_FORWARDED_PROTO = "true";
  containerEnv.AUTH_TOKEN_STORE_REDIS_URL ||= containerEnv.REDIS_URL;
  containerEnv.AUTH_SESSION_CACHE_REDIS_URL ||= containerEnv.REDIS_URL;
  containerEnv.RATE_LIMIT_REDIS_URL ||= containerEnv.REDIS_URL;

  return containerEnv;
}

export class AfriserveApi extends DurableObject {
  starting;
  monitoring;

  constructor(ctx, env) {
    super(ctx, env);

    const container = ctx.container;
    if (container?.running) {
      void ctx.blockConcurrencyWhile(async () => {
        await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
        this.observeContainerExit();
      });
    }
  }

  async fetch(request) {
    const configurationProblems = runtimeConfigurationProblems(this.env);
    if (configurationProblems.length > 0) {
      console.warn(`runtime configuration incomplete: ${configurationProblems.join(", ")}`);
      return new Response("Cloudflare runtime configuration is incomplete.", {
        status: 503,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const publicUrl = new URL(request.url);
    this.starting ??= this.startAndWaitForPort(publicUrl.origin).finally(() => {
      this.starting = undefined;
    });
    await this.starting;

    const containerUrl = new URL(request.url);
    containerUrl.protocol = "http:";
    containerUrl.hostname = "container";
    containerUrl.port = "";

    const forwarded = new Request(containerUrl, request);
    forwarded.headers.delete("host");
    forwarded.headers.set("x-forwarded-proto", publicUrl.protocol.slice(0, -1));
    forwarded.headers.set("x-forwarded-host", publicUrl.host);
    if (!forwarded.headers.has("origin")) {
      // Same-origin navigations and native clients commonly omit Origin.
      // Attribute these to the requested Worker host; keep explicit origins
      // untouched so the app's allowlist can reject cross-origin browser calls.
      forwarded.headers.set("origin", publicUrl.origin);
    }

    // Do not trust a caller-supplied X-Forwarded-For value. Cloudflare sets
    // CF-Connecting-IP on the incoming request.
    const clientIp = request.headers.get("cf-connecting-ip");
    if (clientIp) {
      forwarded.headers.set("x-forwarded-for", clientIp);
    } else {
      forwarded.headers.delete("x-forwarded-for");
    }

    return this.ctx.container.getTcpPort(API_PORT).fetch(forwarded);
  }

  async startAndWaitForPort(publicOrigin) {
    const container = this.ctx.container;
    if (!container) {
      throw new Error("Afriserve API container binding is missing.");
    }

    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: "basic",
        enableInternet: true,
        env: buildContainerEnvironment(this.env, publicOrigin),
      });
    }

    this.observeContainerExit();
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);

    const port = container.getTcpPort(API_PORT);
    let lastError;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const response = await port.fetch("http://container/health", {
          signal: AbortSignal.timeout(1000),
        });
        await response.body?.cancel();
        if (response.ok) {
          return;
        }
      } catch (error) {
        lastError = error;
      }

      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error("Afriserve API container did not become ready on port 3000.", {
      cause: lastError,
    });
  }

  observeContainerExit() {
    if (this.monitoring || !this.ctx.container?.running) {
      return;
    }

    this.monitoring = this.ctx.container
      .monitor()
      .then(() => console.log("Afriserve API container exited."))
      .catch((error) => console.error("Afriserve API container stopped with an error:", error))
      .finally(() => {
        this.monitoring = undefined;
      });

    this.ctx.waitUntil(this.monitoring);
  }
}

// Where the single API instance (and so its container) is created. The hint
// only applies when the Durable Object is first created; it keeps the app next
// to its database (Neon, AWS eu-central-1) instead of wherever the first
// request happened to come from. Override with CONTAINER_LOCATION_HINT.
const DEFAULT_LOCATION_HINT = "weur";

export default {
  async fetch(request, env) {
    const namespace = env.API_CONTAINER;
    const locationHint = String(env.CONTAINER_LOCATION_HINT || DEFAULT_LOCATION_HINT).trim();
    // Durable Object containers keep their startup environment while running.
    // Hash string bindings into the name so a secret/config rotation routes to
    // a fresh instance with the current environment. The digest reveals no raw
    // configuration values and is not persisted separately.
    const entries = Object.entries(env)
      .filter(([, value]) => typeof value === "string")
      .sort(([left], [right]) => left.localeCompare(right));
    const encoded = new TextEncoder().encode(JSON.stringify(entries));
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    const configId = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const stub = namespace.get(
      namespace.idFromName(`${API_INSTANCE_NAME}-${configId.slice(0, 24)}`),
      locationHint ? { locationHint } : undefined,
    );
    return stub.fetch(request);
  },
};
