# IAM for the supervisor demo

Nothing in this folder is applied automatically. `<ACCOUNT_ID>` and the other `<PLACEHOLDERS>`
are filled in at run time; no account id is committed.

## Why there is an operator user

AWS does not let the account root user assume an IAM role ("You cannot assume a role when you are
signed in as the AWS account root user", IAM User Guide, *Switch to an IAM role (AWS API)*). The
restricted `datamind-deployer` role therefore needs a non-root source identity. The design:

1. The account owner creates, **in the console**, one IAM user (for example `datamind-operator`)
   with a console password and **MFA**, and **no access keys** and no other permissions.
2. `aws login --profile datamind-operator` gives that user temporary CLI credentials.
3. `bootstrap-deployer.ps1` (run once with the owner profile) creates the boundary policy, the
   `datamind-deployer` role trusted only by that user, the user's single permission
   `sts:AssumeRole` on the role, and the CLI profile `datamind-deployer`
   (`role_arn` + `source_profile = datamind-operator`).
4. All provisioning runs as `datamind-deployer`. `new-demo-environment.ps1` refuses a root profile.

IAM Identity Center is not used: account access through Identity Center requires AWS Organizations.

## Files

| File | Applied to | Purpose |
|---|---|---|
| `deployer-trust-policy.json` | trust of `datamind-deployer` | only the named operator user may assume it |
| `deployer-policy.json` | inline policy of `datamind-deployer` | create and remove the demo resources and nothing else |
| `demo-roles-boundary.json` | managed policy `datamind-demo-roles-boundary` | permissions boundary that every role the deployer creates must carry |
| `instance-trust-policy.json` | trust of `datamind-demo-instance-role` | EC2 |
| `instance-role-policy.json` | inline on the instance role | `s3:GetObject` on exactly the two staged objects |
| `terminate-this-instance-policy.json` | inline on the instance role and on the scheduler role | `ec2:TerminateInstances` on exactly the demo instance ARN |
| `scheduler-trust-policy.json` | trust of `datamind-demo-scheduler-role` | EventBridge Scheduler in this account |
| `staging-bucket-policy.json` | the staging bucket | TLS only; only the deployer role, the instance role and the account owner |

The instance role also has `AmazonSSMManagedInstanceCore` (Session Manager). The boundary caps it.

## Deployer policy, statement by statement

| Statement | Why |
|---|---|
| ReadOnlyDiscovery | default VPC, subnets, AMI, existing demo instance, command results, schedules, prices |
| LookUpThePublicAmazonLinuxImageParameter | the AL2023 AMI id from the public SSM parameter |
| LaunchOnlyTheApprovedInstanceShapeInStockholm | `RunInstances` only for `m7i-flex.large`, tagged `Project=DataMind-Demo`, with IMDSv2 required and hop limit 1 |
| LaunchOnlyEncryptedTaggedVolumesOfAtMost30GiB | encrypted gp3 of at most 30 GiB, tagged |
| LaunchOnlyIntoTheDemoSecurityGroup | the instance can only use the tagged demo security group |
| LaunchSupportingResources | image, network interface and subnet |
| TagResourcesOnlyWhileTheyAreBeingCreated | tags only at creation, so existing resources cannot be re-tagged into scope |
| TerminateOnlyTaggedDemoInstances | teardown cannot touch any other instance |
| CreateTheDemoSecurityGroupOnlyWithItsTag, CreateSecurityGroupInTheDefaultVpc, ChangeOnlyTheTaggedDemoSecurityGroup | one tagged security group with two inbound rules |
| DemoRolesOnlyAndOnlyInsideTheBoundary | `datamind-demo-*` roles only, and only with the boundary attached, so the deployer cannot create a role more powerful than the boundary |
| ManageTheDemoRolesAndInstanceProfile | read and delete those roles and the instance profile |
| OnlyTheSsmCoreManagedPolicyMayBeAttached | no other managed policy can be attached |
| PassTheInstanceRoleOnlyToEc2, PassTheSchedulerRoleOnlyToEventBridgeScheduler | `iam:PassRole` for exactly two roles, each to exactly one service |
| TheOneTimeTerminationScheduleOnly | schedules named `datamind-demo-*` only |
| TheDemoBucketAndNothingElseInS3, TheDemoBucketObjects | the one staging bucket |
| RunScriptsAndOpenSessionsOnTaggedDemoInstancesOnly, TheShellDocumentsOnly, EndOwnSessions | Run Command and Session Manager on the tagged instance with the shell documents only |
| TheBoundaryAndTheDeployerItselfAreReadOnly | cannot edit the boundary, remove a boundary or change a trust policy |
| NeverMintLongLivedCredentialsOrTouchBillingOrOtherServices | no IAM users, access keys, login profiles or policies; no Elastic IP, NAT, VPC, RDS, DocumentDB, load balancer, CloudFront, Route 53, ElastiCache, Organizations, Identity Center, billing, payments, budgets, account plan, Savings Plans or Reserved Instances; no instance attribute changes |
| StockholmOnlyForRegionalServices | regional calls only in eu-north-1 (us-east-1 is allowed for the global Pricing API) |
