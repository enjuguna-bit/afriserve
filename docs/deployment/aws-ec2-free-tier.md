# AWS EC2 Free Tier Deployment

This runbook deploys Afriserve on one EC2 instance with Docker Compose:

- Caddy terminates HTTPS and proxies to the API.
- The API container runs the Node/TypeScript backend and built frontend.
- The monitor SPA runs as a separate container and is exposed at `/monitor/`.
- Postgres stores application data on an encrypted EBS volume.
- Redis supports production auth/session/rate-limit storage.

This is the lowest-friction AWS path for the current codebase because the app already has a production Dockerfile and needs Postgres plus Redis in production. It is suitable for a pilot or student/free-plan deployment. For heavy production traffic, move Postgres, Redis, and backups to managed AWS services.

## Cost guardrails

AWS changed Free Tier on July 15, 2025. New AWS customers can choose a Free account plan for up to 6 months or until credits are depleted, whichever happens first. Use Billing and Cost Management budgets before creating resources.

Recommended first deployment:

- Region: choose the closest region that supports your Free Plan services.
- Instance: `t3.small` for new Free Plan accounts when marked free-tier eligible; use `t3.micro` if your account is on the older legacy Free Tier.
- Disk: `30 GiB gp3`, encrypted.
- Avoid NAT Gateway, Application Load Balancer, Amazon MQ, and managed ElastiCache until you deliberately choose the paid/credit-backed route.
- Restrict SSH to your public IP, not `0.0.0.0/0`.
- Open only ports `80` and `443` to the internet.

## 1. Create the EC2 host

Option A: AWS Console

1. Create or choose an EC2 key pair.
2. Launch an Amazon Linux 2023 instance.
3. Select `t3.small` or `t3.micro` as described above.
4. Use a `30 GiB gp3` encrypted root volume.
5. Security group inbound rules:
   - SSH `22` from your IP only.
   - HTTP `80` from `0.0.0.0/0`.
   - HTTPS `443` from `0.0.0.0/0`.
6. Connect with SSH as `ec2-user`.

Option B: CloudFormation

Use `infra/aws/cloudformation/ec2-free-tier.yml`. In the console, create a stack and provide:

- `KeyName`
- `VpcId`
- `SubnetId`
- `SshAllowedCidr`, ideally your public IP with `/32`
- `InstanceType`

The template installs Docker, Git, and Docker Compose, and creates `/opt/afriserve`.

## 2. Point your domain

Create a DNS `A` record:

```text
api.example.com -> EC2 public IPv4 address
```

Caddy needs this DNS record before it can issue the TLS certificate. If you do not have a domain yet, use the app only for short internal testing and do not treat it as production.

For no-domain testing, set `AFRISERVE_HOSTNAME=:80`, use the EC2 public DNS in `API_BASE_URL`, and set `HTTPS_ENFORCE_IN_PRODUCTION=false`. The main frontend will be available at the EC2 public DNS root, and the monitor will be available at `/monitor/` on the same host.

## 3. Install Docker if you did not use CloudFormation

Run this on the EC2 instance:

```bash
sudo dnf update -y
sudo dnf install -y docker git curl
sudo systemctl enable --now docker
sudo usermod -aG docker ec2-user
sudo mkdir -p /usr/local/lib/docker/cli-plugins
ARCH="$(uname -m)"
if [ "$ARCH" = "x86_64" ]; then COMPOSE_ARCH="x86_64"; else COMPOSE_ARCH="aarch64"; fi
sudo curl -fsSL "https://github.com/docker/compose/releases/download/v2.29.7/docker-compose-linux-${COMPOSE_ARCH}" -o /usr/local/lib/docker/cli-plugins/docker-compose
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
docker compose version
```

Log out and back in after adding `ec2-user` to the Docker group.

## 4. Upload or clone the app

If the GitHub repo contains the version you want to deploy:

```bash
sudo mkdir -p /opt/afriserve
sudo chown -R ec2-user:ec2-user /opt/afriserve
git clone https://github.com/enjuguna-bit/afriserve.git /opt/afriserve
cd /opt/afriserve
```

If the repo is private or you need uncommitted local changes, upload the project from your machine instead, excluding `node_modules`, `dist`, `.env`, and large generated folders.

## 5. Configure production environment

On the EC2 instance:

```bash
cd /opt/afriserve
cp infra/aws/env.aws.example .env.aws
nano .env.aws
```

Minimum required edits:

- `AFRISERVE_HOSTNAME`
- `AFRISERVE_TLS_EMAIL`
- `POSTGRES_PASSWORD`
- `JWT_SECRET`
- `DEFAULT_ADMIN_EMAIL`
- `DEFAULT_ADMIN_PASSWORD`
- `API_BASE_URL`
- `CORS_ORIGINS`
- `MONITOR_PUBLIC_BASE_PATH`
- `UPLOAD_PUBLIC_BASE_URL`

Generate a strong JWT secret:

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

Use URL-safe characters for `POSTGRES_PASSWORD` because the compose file builds a Postgres connection URL from it. Letters, numbers, `.`, `_`, and `-` are safest.

For Android clients, M-Pesa callbacks, Postman, or other clients that do not send a browser `Origin` header, you may need `CORS_ALLOW_NO_ORIGIN=true`. Keep it `false` when only the bundled web frontend uses the API.

## 6. Start the stack

```bash
cd /opt/afriserve
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws up -d --build
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws ps
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws logs -f api
```

The API runs Prisma startup migration/sync for Postgres. The first boot can take a little longer while the image builds and the database initializes.

## 7. Verify

```bash
curl -fsS https://api.example.com/health
curl -fsS https://api.example.com/ready
```

Then open:

```text
https://api.example.com
https://api.example.com/monitor/
```

If Caddy cannot get a certificate, check:

- DNS points to the EC2 public IP.
- Security group allows inbound `80` and `443`.
- `AFRISERVE_HOSTNAME` has only the hostname, not `https://`.
- No other process is using ports `80` or `443`.

## 8. Backups and maintenance

Create database backups before upgrades:

```bash
cd /opt/afriserve
mkdir -p backups
set -a
. ./.env.aws
set +a
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws exec -T postgres \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > "backups/afriserve-$(date +%Y%m%d-%H%M%S).sql"
```

Update deployment:

```bash
cd /opt/afriserve
git pull
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws up -d --build
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws logs -f api
```

Stop to save spend during testing:

```bash
docker compose -f infra/aws/docker-compose.aws.yml --env-file .env.aws down
```

Do not delete volumes unless you have a verified backup:

```bash
docker volume ls | grep afriserve
```

## Managed AWS upgrade path

When you outgrow the single EC2 host:

- Move Postgres to Amazon RDS or Aurora PostgreSQL.
- Move Redis to ElastiCache.
- Move uploads to S3 by setting `UPLOAD_STORAGE_DRIVER=s3`.
- Add an Application Load Balancer or CloudFront only when the credit/cost impact is acceptable.
