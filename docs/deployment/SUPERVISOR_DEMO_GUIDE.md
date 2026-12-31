# Supervisor demo on AWS: step-by-step guide

For a first-time user. Every step says where to click or what to type. Allow about 1 hour the
first time (about 15 minutes of that is waiting).

Result: one temporary server in Stockholm (`eu-north-1`) running the whole application at
`https://<its public IP address>/` with a browser-trusted Let's Encrypt certificate, login-protected
demo accounts, synthetic data only, and **automatic termination at 2027-01-10T19:00:00Z**
(11 January 2027, 00:00 in Pakistan).

| | |
|---|---|
| Server | `m7i-flex.large`: 2 vCPU, 8 GB RAM, Amazon Linux 2023, 30 GB encrypted gp3 |
| Runs | Nginx, the React app, the Node.js Host, the Python MCP server, PostgreSQL 16, MongoDB 8 (Docker Compose, built on the server) |
| Data | synthetic only: dataset `ds-6f4f387c9517` (2,000 customers, 395,311 events) and model `churn-rf-ds-6f4f387c9517-v1` |
| Cost | about USD 0.11 per hour; launched on 31 December, about USD 27 gross until the deadline (see `COST_AND_TEARDOWN.md`) |
| End | EventBridge Scheduler terminates the instance at the deadline; an on-instance timer is the fallback |

Words: **AWS Console** is <https://console.aws.amazon.com/>; always pick the region **Europe
(Stockholm) eu-north-1** at the top right. **Session Manager** gives you a terminal on the server
in the browser, so no SSH port is opened.

---

## 1. Check the account and the money (Console, 5 minutes)

1. **Billing > Credits**: note the remaining balance, the expiry date (16 January 2027) and which
   services each credit lists. Credits may not cover every charge; plan for the gross estimate.
2. **Billing > Budgets**: keep `datamind-demo-guardrail` (USD 10/month). It sends e-mails; it is
   **not** a spending limit.
3. **EC2 > Instances** (eu-north-1): should be empty.

## 2. One-time: a restricted deployment identity (15 minutes, owner only)

The CLI profile `datamind-demo` signs in as the **root user**, and AWS does not allow the root
user to assume a role. So the deployment runs as a role, `datamind-deployer`, that a normal IAM user
assumes.

1. Console > **IAM > Users > Create user**: name `datamind-operator`, tick **Provide user access to
   the AWS Management Console**, choose your own password. Attach **no** permissions. Create.
2. Open the user > **Security credentials > Assign MFA device** and set up MFA.
   Do **not** create access keys.
3. In PowerShell, sign the operator user in (browser approval, temporary credentials only):
   ```powershell
   aws login --profile datamind-operator
   ```
4. Create the deployer role with the owner profile. First the plan, then for real:
   ```powershell
   cd E:\MCP-FYP\Datamind-mcp
   $op = "arn:aws:iam::<ACCOUNT_ID>:user/datamind-operator"
   powershell -ExecutionPolicy Bypass -File infra\aws\bootstrap-deployer.ps1 -SourcePrincipalArn $op -SourceProfile datamind-operator
   powershell -ExecutionPolicy Bypass -File infra\aws\bootstrap-deployer.ps1 -SourcePrincipalArn $op -SourceProfile datamind-operator -Execute
   ```
   It creates the permissions boundary, the role, the operator's single `sts:AssumeRole` permission
   and the CLI profile, then checks:
   ```powershell
   aws sts get-caller-identity --profile datamind-deployer
   ```
   The `Arn` must contain `assumed-role/datamind-deployer/`. What the role may and may not do is
   listed in `infra/aws/iam/README.md`.

## 3. Build the release bundle (2 minutes, nothing is sent to AWS)

The demo deploys the merged **`develop`** branch (never `main`).

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\package-release.ps1
```

It writes `git archive` of `origin/develop` (tracked files only: no `.env`, dataset, model binary or
editor folders), checks the bundle for anything secret-looking, and verifies the local churn model
(`server\.artifacts\churn\churn-rf-ds-6f4f387c9517-v1\model.joblib`) against the SHA-256 committed in
Git. A missing or different model stops the launch; no other model is substituted.

## 4. See the plan (no AWS call)

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\new-demo-environment.ps1
```

Check: region `eu-north-1`, `m7i-flex.large`, inbound 80 and 443 only, no SSH, no Elastic IP, the
schedule `at(2027-01-10T19:00:00)` UTC, and the cost line. The script refuses to continue if the
gross estimate to the deadline is above USD 35.

## 5. Create the environment (the step that costs money)

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\new-demo-environment.ps1 -Execute
```

Type `YES` when asked. It creates the private staging bucket (TLS only, 1-day expiry), the instance
role, the security group, the instance, the scheduler role and the termination schedule, verifies
that the schedule is enabled and targets this instance, and prints the instance id, the public IP
and the deadline. A summary is saved to `%TEMP%\datamind-demo-aws\deployment.json`.

## 6. Watch the first boot (10 to 15 minutes)

Console > **EC2 > Instances** > tick `datamind-demo` > **Connect** > **Session Manager** > **Connect**:

```bash
sudo tail -f /var/log/datamind-bootstrap.log        # Ctrl+C to stop
sudo cat /opt/datamind/state/bootstrap-status        # running | ready | failed
```

The server builds the images one at a time, creates the databases and logins, applies the existing
migrations, regenerates `ds-6f4f387c9517` and checks it against the model metadata, verifies the
model checksum, scores the churn predictions, seeds the three accounts, starts everything and
requests the certificate. No password, key or token is written to this log.

## 7. Verify, then get the logins

In the same Session Manager terminal:

```bash
sudo bash /opt/datamind/app/infra/scripts/verify-deployment.sh
sudo bash /opt/datamind/app/infra/scripts/show-demo-credentials.sh
```

The first must end with `all checks passed`. The second prints the URL and the three logins on
**your** screen only:

| Account | Who |
|---|---|
| `analyst@datamind.com` | **the supervisor** (Data Analyst: every analysis screen, no administration) |
| `admin@datamind.com` | you only |
| `viewer@datamind.com` | optional, to show a restricted role |

Then run the public smoke test from your PC (passwords only in this PowerShell session):

```powershell
$env:SMOKE_BASE_URL = 'https://<public-ip>'
$secure = Read-Host 'analyst password' -AsSecureString
$env:SMOKE_ANALYST_PASSWORD = [Net.NetworkCredential]::new('', $secure).Password
node infra\smoke\public-smoke.mjs
Remove-Item Env:\SMOKE_ANALYST_PASSWORD
```

Finally remove the staging copy (the server already has its files):

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\terminate-demo.ps1 -StagingOnly -Execute
```

## 8. Share the link

The link is **`https://<public IP>/`**. Send the supervisor the URL and the **analyst** password in
a private message, never the admin password. The browser shows a normal padlock: the certificate is a
real Let's Encrypt certificate for the IP address (valid about six days, renewed automatically every
few days until the server ends). The Overview, Customer Analytics, Churn Prediction and Data Sources screens carry a "Synthetic dataset" badge, and the churn model metrics are labelled as evaluated on synthetic data. Tell the supervisor that every record is generated, not real.

Optional, as admin: **Settings > AI providers** to add your own provider key in the application
(stored encrypted on the server). Until then answers come from the offline rule engine (`local-rule`).

## 9. The end

At 2027-01-10T19:00:00Z the schedule terminates the instance; the disk is deleted and the public IP
released. To end earlier, or to clean up the helper resources afterwards:

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\terminate-demo.ps1 -Execute -RemoveSupport
```

Then confirm in the Console as described in `COST_AND_TEARDOWN.md`, section 5.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "DataMind: the HTTPS certificate has not been issued yet." | In Session Manager: `sudo bash /opt/datamind/app/infra/scripts/issue-certificate.sh --dry-run`. If Let's Encrypt cannot connect, inbound TCP 80 is blocked (check `datamind-demo-sg`). Then run it without `--dry-run`. |
| Sign-in fails at once | You opened `http://`; use `https://`. The session cookie is HTTPS-only. |
| "Too many requests" at login | Five sign-ins per 15 minutes per address. Wait 15 minutes. |
| `bootstrap-status` is `failed` | `sudo tail -n 80 /var/log/datamind-bootstrap.log`; fix and run `sudo bash /opt/datamind/app/infra/scripts/deploy.sh` (safe to repeat). |
| A page fails | `sudo bash /opt/datamind/app/infra/scripts/compose.sh ps` and `... compose.sh logs --tail 100 host` (or `python`, `web`, `postgres`, `mongo`). |
| Session Manager "Connect" is greyed out | Wait 2 to 3 minutes after launch; the agent registers first. |
| The address changed | Never stop and start the instance: its public IP changes and the certificate no longer matches. |
