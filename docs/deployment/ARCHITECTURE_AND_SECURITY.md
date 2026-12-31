# Supervisor demo: architecture and security decisions

Status: **prepared, not deployed, not built.** Docker and the AWS API were not used while
writing this. What was run is listed in section 6; nothing else is claimed.

## 1. Architecture

```mermaid
flowchart LR
  U[Supervisor browser] -- "HTTPS 443 (HTTP 80 redirects)" --> N
  subgraph EC2["One EC2 m7i-flex.large, eu-north-1, Amazon Linux 2023"]
    subgraph edge["network: edge"]
      N["web: Nginx + React build"]
      C["certbot: renewal loop"]
    end
    H["host: Node.js 24"]
    subgraph backend["network: backend (internal, no internet route)"]
      P["python: FastAPI + FastMCP (3.11)"]
      PG[("postgres 16: datamind_host, datamind_business")]
      MG[("mongo 8: datamind_activity")]
    end
    N -- "/api/*" --> H
    H -- "MCP over HTTP, service token" --> P
    H --> PG
    P -- "read-only logins" --> PG
    P --> MG
    C -. "HUP after renewal" .-> N
  end
  H -. "outbound HTTPS, only if an ADMIN adds a hosted AI provider" .-> L[(AI provider)]
  N -. "ACME http-01 on port 80" .- LE[(Let's Encrypt)]
```

| Container | Image (built here unless noted) | Memory cap | Published ports |
|---|---|---|---|
| `web` | `infra/docker/web.Dockerfile`: Nginx 1.28 serving the Vite build | 192 MB | **80, 443** |
| `host` | `infra/docker/host.Dockerfile` (target `runtime`): Node 24, compiled TypeScript, production dependencies only | 768 MB | none |
| `python` | `infra/docker/python.Dockerfile`: Python 3.11, pinned `requirements.txt` | 1.5 GB | none |
| `postgres` | `postgres:16-bookworm` by digest | 1 GB | none |
| `mongo` | `mongo:8.0` by digest, WiredTiger cache 0.5 GB | 1.5 GB | none |
| `certbot` | `certbot/certbot:v5.12.1` by digest | 128 MB | none |

Caps total about 5 GB of the 8 GB; the instance also has a 2 GB swap file. Images are built one at
a time (`COMPOSE_PARALLEL_LIMIT=1` and a sequential loop in `deploy.sh`), so the build peak is
one build, not three. Redis is not part of the stack: the Host's schema requires a `REDIS_URL`,
nothing listens there, and the Host uses its documented per-instance rate-limit fallback (as in
local development).

Public routes: `/` (the React app), `/api/*` to the Host (REST and Server-Sent Events). The Python
server is **not** proxied: only the Host calls it, over the private network, with an HMAC service
token. "Proxy required Python endpoints through the Host" is satisfied by the Host's existing
tool calls; no Python URL is reachable from the internet.

## 2. HTTPS without a domain

Let's Encrypt issues short-lived (about six days) certificates for IP addresses.
`infra/scripts/issue-certificate.sh` runs, inside the pinned Certbot 5.12.1 container (the feature
needs 5.4 or later):

```
certbot certonly --webroot -w /var/www/certbot --ip-address <PUBLIC-IP> --cert-name <PUBLIC-IP> \
        --preferred-profile shortlived --deploy-hook /opt/datamind/certbot/renew-hook.sh ...
```

- The IP is read from the instance metadata at deploy time (IMDSv2); it is never in a file in Git.
- Files land in `/etc/letsencrypt/live/<PUBLIC-IP>/` (a Docker volume shared read-only with Nginx).
- Nginx starts in a **http-only** mode (only the ACME path and `/healthz`; the app answers 503)
  when no certificate exists, so the first certificate can be requested before HTTPS exists, and
  switches to the **https** mode once the files are present (`datamind-select-config --reload`,
  which also falls back safely if a configuration does not validate).
- `/.well-known/acme-challenge/` stays reachable on port 80 in both modes.
- Renewal: the `certbot` service runs `certbot renew` every 12 hours; the deploy hook sends Nginx
  `HUP` (the two containers share a PID namespace) after each successful renewal only.
- No self-signed certificate, no domain, no DuckDNS.

## 3. Security decisions

| Topic | Decision |
|---|---|
| Network exposure | Security group: inbound 80 and 443 only. No SSH. PostgreSQL, MongoDB, Host and Python have no published port; `verify-deployment.sh` checks this from the host. |
| Container network | `backend` is a Docker `internal` network: databases and Python have no route to the internet. Only `host` (for hosted AI providers) and `web` are on `edge`. |
| Administration | AWS Systems Manager Session Manager (browser terminal). No key pair, no password login. Provisioning runs as the restricted role `datamind-deployer` (the root user cannot assume roles, so an MFA-protected operator user without access keys assumes it; `infra/aws/iam/README.md`). |
| Instance metadata | IMDSv2 required, hop limit 1: containers cannot read the instance role's credentials. |
| Instance role | `AmazonSSMManagedInstanceCore`, `s3:GetObject` on exactly the two staged objects, and `ec2:TerminateInstances` on its own ARN only (deadline fallback); capped by the permissions boundary `datamind-demo-roles-boundary`. |
| Secrets | Generated on the server by `generate-secrets.sh` into `/opt/datamind/secrets/compose.env` (root, mode 600). Not in Git, images, build arguments, user data, logs or the S3 bundle. 18 values: 6 PostgreSQL and 4 MongoDB passwords, 3 independent HMAC/JWT secrets, 2 AES-256 keyrings (AI provider keys; external-source credentials), 3 account passwords. |
| Accounts | `prisma db seed` creates `admin@datamind.com`, `analyst@datamind.com` (the supervisor) and `viewer@datamind.com` with the generated passwords. In production the seed refuses to run without all three. Passwords are shown by `show-demo-credentials.sh` on the operator's Session Manager screen only. |
| Database logins | Same identities as development (`datamind_host`, `datamind_owner`, `datamind_loader`, `datamind_scoring`, `datamind_analytics_ro`; `activity_owner`, `activity_loader`, `activity_reader`), same privileges, same role settings. The Python server runs as `datamind_analytics_ro` (read-only, 5 s statement timeout) and `activity_reader`. |
| AI providers | No provider key is copied. `LLM_PROVIDER=local-rule` (offline) until an ADMIN enters a key in Settings; the Host seals it with AES-256-GCM. |
| External data sources | None are copied or configured. `DATA_SOURCE_MASTER_KEYS` exists so an ADMIN could register one; the Python container has no internet route, so connecting to an external database would first need `python` to be attached to `edge`. This is deliberate. |
| Data | Synthetic only (`ds-6f4f387c9517`, seed 20261223, as-of 2026-12-23), generated on the server with the existing generator. `deploy.sh` compares the generated manifest with the dataset section of the committed model metadata (version, checksum, seed, as-of date) and stops on any difference. |
| Model file | Not in Git. Uploaded by `package-release.ps1` after verifying its SHA-256 against the committed `artifact_sha256`, checked again on the server (`check-model-artifact.sh`) and by the Python loader, and mounted read-only. |
| Browser security | Nginx sends the production CSP and headers documented in `docs/frontend/SECURITY_HEADERS.md`; a test compares the deployed CSP with the documented one. Same-origin only; `CORS_ORIGIN` is exactly `https://<public IP>`. |
| Rate limits | Per-IP limit in Nginx (20 requests/s, burst 60) in front of the Host's login, refresh and per-user limits. |
| Logging | Nginx access log omits query strings, cookies and headers; container logs rotate (10 MB x 3). The Host and Python redact secrets and mask personal data as in development. |
| Container hardening | `cap_drop: ALL` and `no-new-privileges` on Host and Python; non-root users (`node`, `datamind`, Nginx workers); no `read_only` root filesystem because that could not be tested without Docker (see section 5). |
| Lifetime | Fixed deadline 2027-01-10T19:00:00Z: a one-time EventBridge Scheduler schedule terminates exactly this instance (its role may terminate only that ARN); an on-instance systemd timer at the same instant is the fallback (self-terminate call, then power-off with shutdown behaviour *terminate*). Disk deleted with the instance, public IPv4 released. |

## 4. Why these choices (alternatives considered)

- **Not Elastic IP:** an IP address of an instance that exists for two days needs no fixed address,
  and an Elastic IP is an extra billable resource that outlives the instance if forgotten. The
  auto-assigned address is free of a separate allocation; its hourly charge is the same.
- **Not an Application Load Balancer / ACM certificate:** an ALB costs more per day than the whole
  demo and ACM does not issue certificates for bare IP addresses.
- **Not RDS or DocumentDB:** two small local databases hold 2,000 customers and 395,311 events.
- **Not ECR or CloudWatch Logs:** images are built on the instance from the bundle, so no
  registry is needed; logs stay on the instance for the two days it lives.
- **S3 bucket for the bundle:** the repository may be private, and the model file is not in Git.
  The bucket is private, SSE-S3 encrypted, TLS-only, limited by its policy to the deployer role, the instance role and the account owner, holds about 5 MB and expires its objects after 1 day; it is deleted after the first boot.

## 5. What was verified before the deployment, and how

| Check | Result |
|---|---|
| Database path on throwaway PostgreSQL 16 and MongoDB clusters (temporary ports, never the development databases), with freshly generated secrets, in deploy order | bootstrap (twice, idempotent), `prisma migrate deploy` (6 migrations), business migrations 0001 and 0002 (re-run: up to date), `mongo_setup` (4 indexes), `reset_dataset` seed 20261223 (2,000 customers, 395,311 events, checksum `6f4f387c9517...`), dataset identity check against the model metadata, `score_batch` (1,671 scored), `check_consistency` (all 0), seed (three accounts; re-run unchanged) |
| Defect found by that run | migration 0002 revokes from the `datamind_test_*` role names, which a production server would not have: fixed by creating them as NOLOGIN placeholders without password or CONNECT |
| Python server from a directory other than `server/`, only `PYTHONPATH` set (as in the image), production settings | started, churn model loaded with checksum verification, `/health` and `/health/ready` 200 |
| Compiled Host with production dependencies only, production settings, against those databases and that Python server | `infra/smoke/public-smoke.mjs` 19 of 19: health, 401 for anonymous data access, wrong password refused, ANALYST login and role, 403 on admin endpoints, live dashboard, 2,000 customers with masked e-mails, MongoDB activity, model `churn-rf-ds-6f4f387c9517-v1` scoring, five SSE questions (greeting, PostgreSQL, MongoDB, multi-tool, churn), history, admin login |
| Login rate limit | five attempts per 15 minutes returned 429 as designed |
| Static and regression tests | `server/tests/test_deployment_static.py` and `test_deployment_runtime.py` |

Not verifiable on the development PC (no Docker): the image builds, `nginx -t`, Certbot and SSE
through Nginx. These are verified on the server by `deploy.sh`, `issue-certificate.sh`,
`verify-deployment.sh` and the public smoke test, and reported only from their real output.