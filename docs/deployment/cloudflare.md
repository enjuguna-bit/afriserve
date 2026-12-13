# Cloudflare deployment

This repository runs the existing Express API and its bundled dashboard in a Cloudflare Container. A small Worker forwards browser requests to one Durable Object managed container. The container listens on port `3000` and can scale to zero after ten minutes without requests.

Cloudflare Containers require a Workers Paid plan and a Docker compatible engine when deploying from a machine. The GitHub Actions workflow uses the hosted Ubuntu Docker engine.

## Required services

Provision these before the first production deploy:

- PostgreSQL with TLS and a database URL reachable from Cloudflare Containers.
- Redis with TLS for refresh token state, rate limiting, and session cache.
- A private R2 bucket and S3 API credentials scoped to that bucket. Enable R2 in the Cloudflare dashboard first; local container disk is ephemeral, so uploads must use R2.
- A Cloudflare Workers Paid plan with Containers enabled for the account.

The Worker returns `503` until PostgreSQL, Redis, JWT, and R2 settings are all configured. It does not start the API with SQLite or local file storage.

## Authenticate and deploy the Worker

Install dependencies and authenticate Wrangler with an account scoped token that can edit Workers Scripts and Containers:

```bash
npm ci
npx wrangler login
npx wrangler whoami
npm run deploy:cloudflare
```

The first deploy creates the Worker and Container application. Until the production secrets below are set, requests receive `503` and the API container does not start.

## Configure secrets

After the first deploy, add these Worker secrets. Wrangler prompts for each value; do not put them in `wrangler.jsonc`, source control, or a command argument.

```bash
npx wrangler secret put JWT_SECRET
npx wrangler secret put DATABASE_URL
npx wrangler secret put REDIS_URL
npx wrangler secret put UPLOAD_S3_ENDPOINT
npx wrangler secret put UPLOAD_S3_BUCKET
npx wrangler secret put UPLOAD_S3_ACCESS_KEY_ID
npx wrangler secret put UPLOAD_S3_SECRET_ACCESS_KEY
```

Use a random `JWT_SECRET` of at least 32 characters. `DATABASE_URL` must use the `postgresql://` or `postgres://` scheme. `REDIS_URL` must use `rediss://` where the provider supports TLS. For R2, use the account endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, region `auto`, and the private bucket's exact name.

Optional integration credentials belong in Worker secrets too, for example Daraja keys, webhook tokens, password reset webhook tokens, or `JWT_SECRETS` during key rotation. Non-secret runtime options can be added under `vars` in `wrangler.jsonc`. The Worker forwards configured string variables and secrets to the container at startup.

## Update the deployment

Run a full deployment from the repository root after changing code or `wrangler.jsonc`:

```bash
npm run deploy:cloudflare
```

The first container image build and provisioning can take several minutes. The app runs its normal production migrations at startup. Back up the PostgreSQL database before the first production deployment and review the migration output in Cloudflare Container logs.

The service is published at `https://afriserve-backend-api.<your-workers-subdomain>.workers.dev` unless a custom domain is attached in Cloudflare. The bundled dashboard is served from the same origin.

## GitHub Actions deploy

The manual workflow at `.github/workflows/deploy-cloudflare.yml` needs two GitHub repository secrets:

- `CLOUDFLARE_API_TOKEN`: account-scoped token with Workers Scripts edit and Containers edit permissions.
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID.

After adding them, run **Deploy Cloudflare** from the repository's Actions tab. To deploy automatically on a branch, connect the repository in Workers Builds and use `npx wrangler deploy` as the production deploy command.

## Runtime behavior

- The container uses Cloudflare's `basic` instance size and a single Durable Object instance. Increase the size or introduce an explicit pool only after reviewing measured load and ensuring shared state is in PostgreSQL, Redis, and R2.
- Cloudflare Containers do not guarantee an instance will remain running. Background intervals pause after the container sleeps or is stopped; the API re-runs its startup reconciliation when it starts again. Work that requires strict schedules or uninterrupted consumers should run on an always-on worker service or be moved to a managed queue/cron design.
- The 10-minute inactivity timeout avoids keeping an instance warm around the clock. Container memory and disk are billed while the instance is active, in addition to Workers and Durable Objects usage.
- The API instance is created with the Durable Object location hint `weur` (Western Europe), next to a database in AWS eu-central-1. Set `CONTAINER_LOCATION_HINT` (for example `enam`, `apac`, `afr`) to match where your database lives. The hint applies only when the instance is first created; it cannot move an existing one.
- Interactive database transactions allow 15 s (`PRISMA_TRANSACTION_TIMEOUT_MS`) and wait up to 5 s for a connection (`PRISMA_TRANSACTION_MAX_WAIT_MS`). Keep the app and database close: every statement is a network round trip, and repayments run many in one transaction.
- If `CORS_ORIGINS` is unset, the Worker uses the first requested hostname as the allowed same-origin host for the bundled dashboard. Set it in `wrangler.jsonc` to a comma-separated list of exact HTTPS origins when the app uses a custom domain or more than one hostname.

## References

- [Cloudflare Containers deployment](https://developers.cloudflare.com/containers/guides/deploy/)
- [Cloudflare Containers configuration](https://developers.cloudflare.com/containers/configuration/wrangler/)
- [Cloudflare Containers pricing](https://developers.cloudflare.com/containers/platform/pricing/)
- [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)
