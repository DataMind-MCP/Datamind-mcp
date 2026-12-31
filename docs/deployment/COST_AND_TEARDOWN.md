# Supervisor demo: cost, fixed termination deadline and teardown

The demo must be available until the end of 10 January 2027 (Pakistan time) and must be
**terminated** (not stopped) at **11 January 2027 00:00 Asia/Karachi = 2027-01-10T19:00:00Z**.

Prices are AWS list prices for `eu-north-1` from the AWS Pricing API (read-only). The estimate
below is **gross**: it assumes no credit applies. AWS Billing, not this file, is the source of truth.

## 1. Unit prices

| Item | Price | Pricing API usage type |
|---|---|---|
| `m7i-flex.large` Linux On-Demand | USD 0.10175 per hour | `EUN1-BoxUsage:m7i-flex.large` |
| Public IPv4 address (in use) | USD 0.005 per hour | `EUN1-PublicIPv4:InUseAddress` |
| EBS gp3 | USD 0.0836 per GB-month (30 GB = USD 0.0034 per hour) | `EUN1-EBS:VolumeUsage.gp3` |
| Data transfer out to the internet | first 100 GB per month free, then USD 0.05 to 0.09 per GB | `EUN1-DataTransfer-Out-Bytes` |
| S3 staging (about 5 MB for at most 1 day, a few requests) | well under USD 0.01 | `AmazonS3` |
| EventBridge Scheduler (one invocation) | free tier of 14 million invocations per month | `AWSEvents` / Scheduler |
| IAM, security group, Systems Manager Session Manager | no charge | n/a |

## 2. Estimate to the fixed deadline

Hourly while the instance exists: 0.10175 + 0.005 + 0.0034 = **USD 0.1102**.

`new-demo-environment.ps1` computes the remaining hours at launch and refuses to create anything
if the gross estimate exceeds **USD 35** (`-MaxCostUsd`). Examples:

| Launched (UTC) | Hours to 2027-01-10T19:00Z | Gross estimate |
|---|---:|---:|
| 2026-12-31 10:00 | 249 | USD 27.4 |
| 2027-01-02 00:00 | 211 | USD 23.3 |
| 2027-01-05 00:00 | 139 | USD 15.3 |

A launch earlier than about 2026-12-28 would exceed USD 35 and is refused.

## 3. Credits (do not assume they cover everything)

The account reports plan type **PAID**, remaining credits about **USD 64.80** (about 44.80 general,
20.00 EC2), expiring **16 January 2027** (Billing console, Credits page). Which services a credit
covers is shown per credit in the console; the API does not expose eligibility. Plan for the gross
amount above; any credit reduces it. Credits expire after the demo ends, so they cannot be counted
on for anything left running afterwards.

## 4. How the end is enforced

| Control | Mechanism |
|---|---|
| EventBridge Scheduler (primary) | One-time schedule `datamind-demo-terminate`, expression `at(2027-01-10T19:00:00)`, timezone UTC, flexible window OFF, action after completion DELETE, target `ec2:TerminateInstances` for exactly the demo instance id. Its role may terminate only that instance ARN. Retries for up to 24 hours. |
| On-instance fallback | systemd timer with `OnCalendar=2027-01-10 19:00:00 UTC`, `Persistent=true` and a 5-minute repeat: calls `ec2:TerminateInstances` on itself (the instance role may terminate only its own ARN) and, if that fails, powers off; the instance was launched with shutdown behaviour **terminate**, so EC2 terminates it either way. |
| Disk and address | Root volume `DeleteOnTermination=true`; the auto-assigned public IPv4 address is released when the instance terminates (no Elastic IP is used). |
| Staging bucket | Objects expire after 1 day (lifecycle rule); `terminate-demo.ps1 -StagingOnly -Execute` deletes them and the bucket once the first boot has finished. |
| Budget alert | The existing `datamind-demo-guardrail` (USD 10 per month) only sends e-mails. **It is not a spending cap** and alerts arrive hours after the cost. |

## 5. Teardown checklist

1. After a successful deployment: `powershell -File infra\aws\terminate-demo.ps1 -StagingOnly -Execute`.
2. After the deadline (or to end early): `powershell -File infra\aws\terminate-demo.ps1 -Execute -RemoveSupport`.
3. Console, region eu-north-1: **EC2 > Instances** shows the demo as *terminated*; **EC2 > Volumes**
   and **EC2 > Elastic IPs** are empty; **EventBridge > Scheduler > Schedules** has no
   `datamind-demo-terminate`; **S3** has no `datamind-demo-*` bucket.
4. Owner-only leftovers (no cost; remove with the owner profile when the demo is over):
   ```powershell
   aws iam delete-role-policy --role-name datamind-deployer --policy-name datamind-deployer --profile datamind-demo
   aws iam delete-role --role-name datamind-deployer --profile datamind-demo
   aws iam delete-policy --policy-arn arn:aws:iam::<ACCOUNT_ID>:policy/datamind-demo-roles-boundary --profile datamind-demo
   aws iam delete-user-policy --user-name <operator-user> --policy-name assume-datamind-deployer --profile datamind-demo
   ```
   and delete the operator IAM user in the console if it was created only for this demo.
5. A day later: **Billing > Bills** should show EC2 and public IPv4 hours equal to the demo duration.
