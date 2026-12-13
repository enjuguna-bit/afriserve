# Afriserve Performance Monitor

The monitor app lives in `monitor/` as a standalone Vite/React SPA. It uses the existing Afriserve API for auth and read-only reports, so it can be deployed independently at a subdomain such as `https://monitor.afriserve.example`.

## Local Development

```powershell
npm run dev:monitor
```

Set `monitor/.env` from `monitor/.env.example` when the API is not on the same origin:

```env
VITE_API_BASE_URL=https://api.afriserve.example/api
VITE_DEFAULT_TENANT_ID=default
```

## Cloudflare (current)

Live at `https://afriserve-monitor.enjuguna794.workers.dev`, as a static-assets Worker
(`monitor/wrangler.jsonc`), calling the API at `https://afriserve-backend-api.enjuguna794.workers.dev/api`.

```bash
cd monitor
VITE_API_BASE_URL=https://afriserve-backend-api.enjuguna794.workers.dev/api \
VITE_APP_ENV=production VITE_DEFAULT_TENANT_ID=default npm run build
npx wrangler deploy
```

The monitor origin is listed in `CORS_ORIGINS` in the root `wrangler.jsonc`.

## Azure Container App

Build the monitor image from the monitor folder:

```powershell
docker build -f monitor/Dockerfile -t <acr>.azurecr.io/afriserve-monitor:<tag> monitor --build-arg MONITOR_API_BASE_URL=https://<api-host>/api
```

Deploy it as a separate Azure Container App in the same resource group/environment as the backend. Configure ingress on port `8080`, then map the custom domain `monitor.<domain>` to that Container App.

## AWS Docker Compose

The AWS single-host deployment in `infra/aws/docker-compose.aws.yml` builds this monitor image as the `monitor` service and serves it behind Caddy at `/monitor/`. Set `MONITOR_PUBLIC_BASE_PATH=/monitor/` in `.env.aws` so Vite emits asset URLs for that path.

## Current Deployment

Deployed on 2026-04-29 to the existing Azure Container Apps dev environment.

| Item | Value |
|------|-------|
| Monitor URL | `https://aca-afriserve-dev-monitor-4jf5ap.greenbeach-37755cdd.southafricanorth.azurecontainerapps.io` |
| Monitor Container App | `aca-afriserve-dev-monitor-4jf5ap` |
| Monitor image | `acrafriservedev4jf5ap.azurecr.io/afriserve-monitor:20260429192540` |
| API URL | `https://aca-afriserve-dev-web-4jf5ap.greenbeach-37755cdd.southafricanorth.azurecontainerapps.io/api` |
| API image with monitor routes | `acrafriservedev4jf5ap.azurecr.io/afriservebackend:20260429191812` |

The monitor uses the existing `/api/auth/login` endpoint and the existing report authorization middleware. No separate monitor-only users were created; users sign in with their normal Afriserve system credentials.

## Backend Configuration

Add the monitor origin to the backend API `CORS_ORIGINS`, for example:

```env
CORS_ORIGINS=https://app.<domain>,https://monitor.<domain>,http://localhost:5173,http://localhost:5175
```

The monitor sends the existing `Authorization` bearer token and `X-Tenant-ID` header. Branch visibility is controlled by the same Afriserve role and hierarchy scope rules as the main app.
