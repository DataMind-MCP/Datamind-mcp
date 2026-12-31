# Supervisor demo on AWS: step-by-step guide

For a first-time user. Every step says where to click or what to type. **Nothing in this
repository has been deployed yet.** The code and scripts are prepared; you run them when you
decide to. Allow about 1 hour the first time (about 15 minutes of that is waiting).

What you will end up with: one temporary server in Stockholm (`eu-north-1`) running the whole
application, reachable at `https://<its public IP address>/` with a real, browser-trusted
certificate, your demo logins, and an automatic shutdown 48 hours after it starts.

| | |
|---|---|
| Server | `m7i-flex.large`: 2 vCPU, 8 GB RAM, Amazon Linux 2023, 30 GB disk |
| Runs | Nginx, the React app, the Node.js Host, the Python MCP server, PostgreSQL 16, MongoDB 8 (Docker Compose) |
| Data | Synthetic only: dataset `ds-6f4f387c9517` (2,000 customers, 395,311 events) |
| Cost | about USD 0.11 per hour while it exists; at most about USD 5.30 for the 48-hour limit (see `COST_AND_TEARDOWN.md`) |
| Address | the public IP AWS assigns at launch (it is new every time; there is no fixed IP and no domain) |

Words used below: **AWS Console** is the website <https://console.aws.amazon.com/>. **Region**
is the location of the AWS data centre; always pick **Europe (Stockholm) eu-north-1** in the
top-right corner. **PowerShell** is the blue terminal on Windows. **Session Manager** is the
AWS feature that gives you a terminal on the server from your browser, so no password-based
login or open SSH port is needed.

---

## 1. Before you start (10 minutes)

1. **Open PowerShell** in the project folder:
   ```powershell
   cd E:\MCP-FYP\Datamind-mcp
   ```
2. **Check the AWS tool works.** If `aws` is not recognised, close and reopen PowerShell
   (the installer changes the search path), or use the full path shown here:
   ```powershell
   & "$env:LOCALAPPDATA\Programs\Amazon\AWSCLIV2\aws.exe" --version
   ```
3. **Check you are signed in to the right account.**
   ```powershell
   aws sts get-caller-identity --profile datamind-demo
   ```
   The `Account` must be the one you expect. If it says the session expired, sign in again with
   `aws login --profile datamind-demo` and approve it in the browser.
4. **Check your credit and budget in the Console** (this cannot be done from the command line):
   1. Sign in at <https://console.aws.amazon.com/billing/>.
   2. Left menu **Credits**: read the remaining balance and the expiry date. At the time of
      writing the notes said 44.80 USD general credit plus 20 USD EC2 credit, expiring
      16 January 2027. Credits may not cover every kind of charge.
   3. Left menu **Budgets**: the existing `datamind-demo-guardrail` budget (10 USD per month)
      sends e-mails, but **a budget is an alert, not a spending limit**. The real protection is
      the 48-hour automatic shutdown plus you checking that nothing is left running.
5. **Check nothing is already running**: Console, top-right region **eu-north-1**, service
   **EC2**, **Instances**. The list should be empty.

## 2. About the sign-in you use (read once)

The `datamind-demo` profile currently signs in as the **account root user**. That works, but
root is meant for account administration only. The scripts do not need root; they need the
permissions in `infra/aws/iam/deployer-policy.json`. Recommended, when you have time:

1. Console, search **IAM Identity Center**, **Enable** it (free), create a user for yourself and
   a **permission set** from the JSON in `deployer-policy.json` (replace `<ACCOUNT_ID>`).
2. Run `aws configure sso --profile datamind-deployer` and use that profile for the scripts
   (`-AwsProfile datamind-deployer`).

Never create access keys for root, and never create access keys for an IAM user for this demo.
The temporary credentials from `aws login` / SSO are enough. For a one-off demo you may decide to
keep using root; that is your decision, not something the scripts require.

## 3. Get the code that will be deployed (5 minutes)

The demo deploys the **`develop`** branch (never `main`).

1. The deployment files live on the branch `feat/phase8-supervisor-demo`. They are deployed from
   `develop` only after that branch has been merged (pull request on GitHub). Until then you can
   test with the branch itself (step 4 shows the option).
2. Make sure the working copy is clean and up to date:
   ```powershell
   git fetch origin --prune
   git status --short
   ```
   Untracked `.vscode/` and `tasks.meta.json` are fine; they are never packaged.

## 4. Build the release bundle (2 minutes, nothing is sent to AWS)

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\package-release.ps1
```

To test the unmerged branch instead of `develop`:

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\package-release.ps1 -Ref origin/feat/phase8-supervisor-demo
```

What it does: writes `git archive` of that exact commit (tracked files only, so no `.env`, no
dataset, no model file, no editor folders) to a `.tar.gz` in `%TEMP%\datamind-release`, checks the
bundle contains nothing secret-looking, and verifies your local churn model file
(`server\.artifacts\churn\churn-rf-ds-6f4f387c9517-v1\model.joblib`) against the checksum that is
committed in Git. It refuses to continue if the checksum differs. If the model file is missing it
only warns: the demo then runs without the churn model (the rule engine answers churn questions).

## 5. See the plan (nothing is created)

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\new-demo-environment.ps1
```

Without `-Execute` the script calls **no** AWS API. It prints the eight steps and the exact `aws`
command for each. Read it. In particular check:

- Region `eu-north-1` and instance type `m7i-flex.large`.
- Security group: inbound TCP 80 and 443 only. **No SSH.**
- No Elastic IP, NAT gateway, load balancer, database service or DNS record appears anywhere.
- The cost line: about USD 0.11 per hour, about 5.29 USD for the 48-hour limit.

**Who may open the website?** HTTPS (port 443) is open to everyone by default, which is safe
because every page except the login screen requires a password. To limit it to your supervisor's
network add `-HttpsCidr 203.0.113.7/32` (their public IP; they can read it at
<https://checkip.amazonaws.com>). Port 80 must stay open to everyone: Let's Encrypt checks the
certificate request from several places and the browser redirect needs it.

## 6. Create the environment (the only step that creates anything)

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\new-demo-environment.ps1 -Execute
```

(add `-HttpsCidr <supervisor-ip>/32` if you decided to restrict it). The script shows the account
it is about to use and waits for you to type `YES`. Then it creates, in this order: a private
bucket (about 1 MB: the bundle and the model), a role for the server, a security group, and the
server. It prints the instance id, the **public IP address** and the time the server will shut
itself down. **From this moment the meter runs** (about 0.11 USD per hour).

If anything fails halfway, run the teardown (section 11) before trying again; the launch script
refuses to start a second demo while one exists.

## 7. Wait and watch it build itself (10 to 15 minutes)

The server installs Docker, downloads the bundle, builds the three images **one at a time** (to
keep memory low), creates the databases, applies the existing migrations, generates the synthetic
dataset, loads it, scores the churn predictions, creates the demo accounts, starts everything and
requests the HTTPS certificate.

To follow it:

1. Console, **EC2 > Instances**, tick `datamind-demo`, button **Connect**, tab **Session Manager**,
   **Connect**. A black terminal opens in your browser. (If **Connect** is greyed out, wait two
   minutes: the server registers itself first.)
2. Type:
   ```bash
   sudo tail -f /var/log/datamind-bootstrap.log
   ```
   Press `Ctrl+C` to stop watching. It ends with `== bootstrap finished`. You can also check
   `sudo cat /opt/datamind/state/bootstrap-status`: `running`, `ready` or `failed`.

No password, key, or token is ever printed in this log.

## 8. Find the public IP address and the link

The launch script printed it. To look it up again, either:

- Console: **EC2 > Instances**, click `datamind-demo`, **Public IPv4 address**; or
- PowerShell:
  ```powershell
  aws ec2 describe-instances --profile datamind-demo --region eu-north-1 `
    --filters "Name=tag:Project,Values=DataMind-Demo" "Name=instance-state-name,Values=running" `
    --query "Reservations[].Instances[].{Ip:PublicIpAddress,Id:InstanceId,Stops:Tags[?Key=='TerminateAfterUtc']|[0].Value}" `
    --output table
  ```

The link to share is **`https://<that IP>/`** (for example `https://203.0.113.10/`), with
`https://`, a slash at the end, and no port. The browser shows a normal padlock because the
certificate is a real Let's Encrypt certificate for the IP address (valid about 6 days and
renewed automatically; the server lives for 2 days).

## 9. Check it works, then get the logins

In the same Session Manager terminal:

```bash
sudo bash /opt/datamind/app/infra/scripts/verify-deployment.sh
```

It prints `PASS` or `FAIL` for: containers healthy, only Nginx reachable from outside, PostgreSQL,
MongoDB, Host and Python not reachable from outside, HTTPS and security headers, the Host and
Python readiness checks, the churn model checksum, free memory and disk. **Do not send the link to
anyone until it ends with `all checks passed`.**

Then show the demo logins (on that screen only):

```bash
sudo bash /opt/datamind/app/infra/scripts/show-demo-credentials.sh
```

| Account | Use |
|---|---|
| `admin@datamind.com` | You: administrator (provider settings, users) |
| `analyst@datamind.com` | **The supervisor**: Data Analyst role (all analysis screens, no administration) |
| `viewer@datamind.com` | Optional limited account to show roles |

The passwords are random and were created on the server. They are not in Git, not in the
bundle, not in the launch script and not in any log. **Send the supervisor's password in a private
message (not in a shared document or a public chat)**. They exist only until the server is
terminated.

## 10. Prepare and run the demonstration

1. Open `https://<IP>/` in a **private browser window**, sign in as `admin@datamind.com`, and click
   through Overview, AI Analytics, Customer Analytics, Churn Prediction, Query History, Execution
   Traces and Settings. Everything shows synthetic data.
2. **AI answers.** Until you add a provider, questions are answered by the built-in offline rule
   engine (labelled `local-rule`): fast, free and predictable. To show a hosted model, as admin
   open **Settings > AI providers**, add your own provider key there, test it and activate it. The
   key is encrypted by the server and is never shown again. No key from your PC was copied.
   Provider quotas apply (the free Groq tier allows 8,000 tokens per minute); keep questions short.
3. Suggested questions: "Hello", "Show our five largest enterprise customers by monthly
   spend", "Show recent activity for CUST-0001", "Which enterprise customers are likely to churn?",
   "What is our monthly recurring revenue?". After each, open **View execution trace**.
4. Question limits per minute: viewer 5, analyst 10, admin 30. If the supervisor sees "Too many
   requests", they wait a minute.

## 11. End the demo (do this, do not rely on the timer alone)

Preview (read-only):

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\terminate-demo.ps1
```

Delete the server, its disk, and the helper resources (bucket, role, security group):

```powershell
powershell -ExecutionPolicy Bypass -File infra\aws\terminate-demo.ps1 -Execute -RemoveSupport
```

Then confirm in the Console (**EC2 > Instances**, region eu-north-1) that nothing is running and
(**EC2 > Volumes**) that no volume is left. The server also shuts itself down and is deleted
48 hours after launch even if you forget.

---

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Browser shows "DataMind: the HTTPS certificate has not been issued yet." | The certificate request failed or is still running. In Session Manager run `sudo bash /opt/datamind/app/infra/scripts/issue-certificate.sh --dry-run`. If it says Let's Encrypt cannot connect, inbound port 80 is blocked: in the Console open **EC2 > Security Groups > datamind-demo-sg** and make sure TCP 80 allows `0.0.0.0/0`. Then run the same command without `--dry-run`. |
| Login screen appears but sign-in fails immediately | You opened `http://`. Use `https://<IP>/`. The session cookie only works over HTTPS. |
| `bootstrap-status` says `failed` | `sudo tail -n 80 /var/log/datamind-bootstrap.log`; fix the cause and run `sudo bash /opt/datamind/app/infra/scripts/deploy.sh` again (it is safe to repeat; the data is loaded only once). |
| "The churn model is missing or does not match the committed checksum" | The model file was not uploaded or differs from the one trained in Phase 5. The first-boot script then deploys without the model, and churn answers use the rule engine. Re-run `package-release.ps1` after restoring the file, or accept the rule engine for the demo. |
| A page is slow or fails | `sudo bash /opt/datamind/app/infra/scripts/compose.sh ps` shows the containers; `sudo bash /opt/datamind/app/infra/scripts/compose.sh logs --tail 100 host` shows the Host log; replace `host` with `python`, `web`, `postgres` or `mongo`. Logs contain no passwords, tokens or customer e-mails. |
| Out of memory | `free -m`. The server has 8 GB plus 2 GB swap; the stack uses about 3 to 4 GB. If a container restarts repeatedly, `compose.sh ps` shows it. |
| Session Manager "Connect" is greyed out | The server has not registered with Systems Manager yet; wait 2 to 3 minutes. If it persists, check that the instance has the `datamind-demo-instance-profile` role (EC2 > Instance > Security). |
| The link stopped working after a restart | The IP address changes if the server is stopped and started. The demo is designed to be terminated, not stopped. Do not stop it; create a new one. |
