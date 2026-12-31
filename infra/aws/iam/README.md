# IAM policy drafts for the supervisor demo

**These are drafts. Nothing in this repository creates a user, role, policy or access key.**
The AWS CLI profile used so far (`datamind-demo`) signs in as the account root user through
browser login. The root user can do everything, so the drafts below describe what a narrower
identity needs; creating that identity is a manual step that needs the Project Owner's approval
(see `docs/deployment/SUPERVISOR_DEMO_GUIDE.md`, section 2).

| File | Attach to | Purpose |
|---|---|---|
| `deployer-policy.json` | The person or role that runs the launch scripts from this PC (an IAM Identity Center permission set or an IAM role assumed with temporary credentials; **never an IAM user with access keys**) | Create and remove the demo resources and nothing else |
| `instance-trust-policy.json` | Trust policy of the instance role `datamind-demo-instance-role` | Lets EC2 assume the role |
| `instance-role-policy.json` | Inline policy of `datamind-demo-instance-role` | Read the release bundle and the model file from one bucket |

The instance role also gets the AWS managed policy `AmazonSSMManagedInstanceCore`, which is
what makes Session Manager and Run Command work. It is the only managed policy the deployer
policy allows to be attached.

Placeholders: `<ACCOUNT_ID>` (12 digits) and `<DEMO_BUCKET>` are filled in by
`infra/aws/new-demo-environment.ps1` at run time; the files in Git never contain an account id.

## Deployer policy: what each statement is for

| Statement | Needed because |
|---|---|
| ReadOnlyDiscovery | The scripts look up the default VPC, subnets, the AMI and any running demo instance, and read command results |
| LookUpThePublicAmazonLinuxImageParameter | The Amazon Linux 2023 AMI id comes from the public SSM parameter, so no id is hard-coded |
| LaunchOnlyTheApprovedInstanceShapeInStockholm | `RunInstances` only for `m7i-flex.large`, only in `eu-north-1`, only when the instance is tagged `Project=DataMind-Demo`. A typo cannot start a larger, dearer machine |
| LaunchSupportingResources | `RunInstances` also touches the image, network interface, subnet, volume and security group |
| TagResourcesOnlyWhileTheyAreBeingCreated | Tags can be set only as part of creating the instance or the group, so existing resources cannot be re-tagged to widen the permissions |
| TerminateOnlyTaggedDemoInstances | The teardown step cannot terminate anything that is not a tagged demo instance |
| ManageTheDemoSecurityGroupOnly | One security group with two inbound rules (80 and 443) |
| CreateTheInstanceRoleAndProfileForTheDemoOnly | Roles and profiles named `datamind-demo-*` only |
| OnlyTheSsmCoreManagedPolicyMayBeAttached | An explicit deny stops anyone attaching `AdministratorAccess` to the instance role through this identity |
| PassTheDemoRoleOnlyToEc2 | `iam:PassRole` is limited to the demo role and to the EC2 service |
| TheDemoBucketAndNothingElseInS3 and TheDemoBucketObjects | One private bucket, `datamind-demo-<ACCOUNT_ID>-eu-north-1`, holds the release bundle and the model file for the duration of the demo |
| RunScriptsAndOpenSessionsOnTaggedDemoInstancesOnly and SendCommandDocument | Run the deployment commands and read demo logins over Session Manager, only on tagged instances and only with the `AWS-RunShellScript` document |
| NeverMintLongLivedCredentialsOrTouchBillingOrOtherRegions | Explicit denies: no IAM users or access keys, no Elastic IPs, NAT gateways, load balancers, RDS, Route 53, ElastiCache; no billing or account-plan changes |

## Instance role: what it needs

Only `s3:GetObject` on `releases/*` and `model/*` of the demo bucket (to download the bundle and
the model file once at first boot) plus `AmazonSSMManagedInstanceCore`. It has no write access
to S3, no access to other buckets, no secrets service, no EC2 or IAM permissions. The
application containers cannot reach the instance metadata service at all (hop limit 1), so a
compromised container cannot obtain the role's credentials.

## What these drafts deliberately do not cover

- **Billing and credits.** Reading credits or changing the account plan needs the console
  with the root or billing identity; the deployer policy denies billing and plan APIs.
- **Teardown of the bucket.** `s3:DeleteBucket` is allowed on the demo bucket; deleting objects
  first is part of `terminate-demo.ps1`.
- **Least privilege is relative to the services used.** The deployer can still start the
  approved instance type repeatedly; the automatic termination timer and the written
  teardown procedure, not IAM, limit the running time.
