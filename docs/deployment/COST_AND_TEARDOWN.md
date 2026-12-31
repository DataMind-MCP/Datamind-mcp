# Supervisor demo: cost estimate, limits and teardown

Prices are the AWS list prices for `eu-north-1` read from the AWS Pricing API on 2026-12-31
(read-only calls; no resource was created). Credits and the Free Plan may reduce or cancel
charges, but **this document assumes none of the credits applies**, so the numbers are the
worst case. AWS's Billing page, not this file, is the source of truth.

## 1. Unit prices

| Item | Price | Source |
|---|---|---|
| `m7i-flex.large` Linux, On-Demand | USD 0.10175 per hour | Pricing API, `AmazonEC2` |
| Public IPv4 address (in use) | USD 0.005 per hour | Pricing API, `AmazonVPC` (`EUN1-PublicIPv4:InUseAddress`) |
| EBS gp3 | USD 0.0836 per GB-month, so 30 GB is about USD 0.0034 per hour | Pricing API, `EUN1-EBS:VolumeUsage.gp3` |
| Data transfer out to the internet | USD 0.05 to 0.09 per GB, the first 100 GB per month free | Pricing API, `AWSDataTransfer` |
| S3 (about 1 MB for at most 7 days), Systems Manager, IAM, security group | no meaningful charge | n/a |

A demo of this size sends well under 1 GB, so transfer is treated as USD 0.

## 2. Estimate

Hourly while the instance exists: 0.10175 + 0.005 + 0.0034 = **USD 0.1102**.

| Demo availability | Plus about 2 h to build and check | Estimated total |
|---|---|---|
| 4 hours | 6 billable hours | about USD 0.66 |
| 8 hours | 10 billable hours | about USD 1.10 |
| 24 hours | 26 billable hours | about USD 2.87 |
| 48 hours (the automatic limit, counted from first boot, so it includes the build) | 48 billable hours | about USD 5.29 |

Left running by mistake for a full month (730 hours) it would cost about USD 80, more than the
USD 64.80 of credit the account shows. That is why the shutdown is automatic.

## 3. Limits built in

| Control | How it works | What it does not do |
|---|---|---|
| 48-hour automatic termination | `user-data.sh.tpl` stores an absolute deadline in `/opt/datamind/state/terminate-at` and a systemd timer checks every 5 minutes; at the deadline the OS shuts down and EC2 **terminates** the instance (`--instance-initiated-shutdown-behavior terminate`); the disk is deleted (`DeleteOnTermination=true`) | It cannot fire if the OS is hung. Always confirm in the Console |
| One demo at a time | The launch script refuses when an instance tagged `Project=DataMind-Demo` exists | n/a |
| Fixed instance type | The script and the IAM draft allow only `m7i-flex.large` | n/a |
| No standing resources | No Elastic IP, NAT gateway, load balancer, RDS, Route 53, ECR, CloudWatch log groups | The S3 bucket and IAM role/profile/security group remain until `terminate-demo.ps1 -RemoveSupport`; they cost nothing but should be removed |
| Budget alert | The existing `datamind-demo-guardrail` budget (USD 10 per month) e-mails you | **It does not stop spending.** Alerts can arrive hours after the cost, and credits are applied later still |

## 4. Teardown checklist

1. `powershell -File infra\aws\terminate-demo.ps1 -Execute -RemoveSupport`
2. Console, region **eu-north-1**: **EC2 > Instances** empty; **EC2 > Volumes** empty;
   **EC2 > Elastic IPs** empty; **EC2 > Security Groups** only `default` and any group you had before;
   **S3** has no `datamind-demo-*` bucket; **IAM > Roles** has no `datamind-demo-*` role.
3. Next day: Console **Billing > Bills** (or **Cost Explorer**) for the month: the EC2 and public IPv4
   lines should show hours equal to the demo's duration. Charges are reported with a delay of up to a day.
4. When the demo is over, delete the supervisor's password message; the account no longer exists
   (it lived only on the terminated server).

## 5. Extending the demo

Do not stop and start the instance (the public IP changes and the certificate would be requested
for the old address). To keep a demo longer than 48 hours, terminate it and create a new one. If you
need a stable address for longer than a few days, that is a different design (Elastic IP and a
domain) and a decision for the Project Owner.
