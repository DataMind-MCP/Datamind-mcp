<#
.SYNOPSIS
  Create the temporary AWS environment for the supervisor demo, or show exactly what would be
  created. Run it with the restricted `datamind-deployer` profile (bootstrap-deployer.ps1).

.DESCRIPTION
  DEFAULT = PLAN ONLY. Without -Execute this script calls NO AWS API and creates nothing; it prints
  every AWS CLI command in a form that can be copied.

  What -Execute creates, all in eu-north-1 and tagged Project=DataMind-Demo:
    1. a private staging bucket: block public access, SSE-S3, TLS-only bucket policy limited to
       the deployer role, the instance role and the account owner, objects expire after 1 day.
       It holds the release bundle and the churn model file, nothing else.
    2. role datamind-demo-instance-role + instance profile (inside the permissions boundary):
       Session Manager, read exactly the two staged objects, terminate exactly this instance
    3. security group datamind-demo-sg: inbound TCP 80 and 443 from anywhere; no SSH
    4. one m7i-flex.large, Amazon Linux 2023, 30 GB encrypted gp3 deleted with the instance,
       IMDSv2 required with hop limit 1, auto-assigned public IPv4, shutdown behaviour terminate
    5. role datamind-demo-scheduler-role (may terminate exactly this instance) and a one-time
       EventBridge Scheduler schedule that terminates the instance at -TerminateAtUtc (UTC,
       flexible time window OFF, deleted after completion), read back and verified
  The first-boot script adds an independent systemd fallback for the same deadline.

  Refusals (before anything is created): a region other than eu-north-1, an instance type other
  than m7i-flex.large, a deadline that is not an explicit UTC time, a gross list-price estimate
  above -MaxCostUsd (default 35), a release that is not origin/develop at its current commit,
  a missing or mismatched churn model checksum, and (with -Execute) any identity other than the
  assumed datamind-deployer role, in particular the root user.

  If a step fails after something was created, the script stops, lists what exists and prints
  the cleanup command. It never continues past a failed schedule creation or verification.
#>
[CmdletBinding()]
param(
  [string]$AwsProfile = 'datamind-deployer',
  [string]$Region = 'eu-north-1',
  [string]$ManifestPath = (Join-Path ([IO.Path]::GetTempPath()) 'datamind-release/release-manifest.json'),
  [string]$TerminateAtUtc = '2027-01-10T19:00:00Z',
  [double]$MaxCostUsd = 35,
  [string]$HttpsCidr = '0.0.0.0/0',
  [string]$InstanceType = 'm7i-flex.large',
  [ValidateRange(20, 30)][int]$VolumeGiB = 30,
  [switch]$Execute,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Import-Module (Join-Path $here 'DemoPlan.psm1') -Force
$repo = Split-Path -Parent (Split-Path -Parent $here)

# ------------------------------------------------------------------ refusals that need no AWS call
Assert-DemoRegion $Region
Assert-DemoInstanceType $InstanceType
if ($HttpsCidr -notmatch '^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$') { throw 'Refused: HttpsCidr must look like 203.0.113.7/32 or 0.0.0.0/0.' }
$deadline = ConvertTo-UtcDeadline $TerminateAtUtc
$cost = Assert-DemoCost -Deadline $deadline -MaxCostUsd $MaxCostUsd -VolumeGiB $VolumeGiB
$deadlineText = $deadline.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)

$iamDir = Join-Path $here 'iam'
$roleName = 'datamind-demo-instance-role'
$profileName = 'datamind-demo-instance-profile'
$schedulerRole = 'datamind-demo-scheduler-role'
$scheduleName = 'datamind-demo-terminate'
$sgName = 'datamind-demo-sg'
$modelMetadata = Join-Path $repo 'server/models/churn/churn-rf-ds-6f4f387c9517-v1.json'
$mode = if ($Execute) { 'EXECUTE' } else { 'PLAN ONLY (no AWS call is made, nothing is created)' }
Write-Host "== DataMind demo environment: $mode" -ForegroundColor Cyan
Write-Host ("deadline: {0} ({1:N1} hours from now)" -f $deadlineText, $cost.Hours)
Write-Host ("gross list-price estimate: USD {0:N4}/h x {1:N1} h = USD {2:N2} (ceiling USD {3})" -f $cost.PerHour, $cost.Hours, $cost.Estimate, $MaxCostUsd)

$created = New-Object System.Collections.Generic.List[string]
function Step([string]$text) { Write-Host "`n-- $text" -ForegroundColor Yellow }
function Invoke-DmAws {
  param([Parameter(ValueFromRemainingArguments)][string[]]$CliArgs)
  $display = Format-AwsCommand -CliArgs $CliArgs -AwsProfile $AwsProfile -Region $Region
  if (-not $Execute) { Write-Host "   $display"; return $null }
  $exe = Get-Command aws.exe -ErrorAction SilentlyContinue
  $path = if ($exe) { $exe.Source } else { Join-Path $env:LOCALAPPDATA 'Programs\Amazon\AWSCLIV2\aws.exe' }
  $out = & $path @CliArgs --profile $AwsProfile --region $Region --output json --no-cli-pager 2>&1
  if ($LASTEXITCODE -ne 0) { throw "AWS call failed: $display`n$($out | Out-String)" }
  if ($out) { return ($out | Out-String) }
}
function Invoke-DmAwsJson { param([Parameter(ValueFromRemainingArguments)][string[]]$CliArgs) $r = Invoke-DmAws @CliArgs; if ($r) { $r | ConvertFrom-Json } }
$tmp = Join-Path ([IO.Path]::GetTempPath()) 'datamind-demo-aws'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
function Write-Doc([string]$name, [string]$text) {
  if ($Execute -and $text -match '<[A-Z_]+>') { throw "unreplaced placeholder $($Matches[0]) in $name" }
  $null = $text | ConvertFrom-Json
  $p = Join-Path $tmp $name
  [IO.File]::WriteAllText($p, $text)
  return "file://$p"
}
function Render([string]$name, [hashtable]$map) {
  $text = Get-Content (Join-Path $iamDir $name) -Raw
  foreach ($k in $map.Keys) { $text = $text.Replace($k, [string]$map[$k]) }
  return $text
}
function Track([string]$what) { if ($Execute) { $created.Add($what) } }

# ------------------------------------------------------------------ release and model (local)
if (-not (Test-Path $ManifestPath)) {
  if ($Execute) { throw "Refused: run infra/aws/package-release.ps1 first (manifest not found: $ManifestPath)." }
  Write-Warning 'Release manifest not found; the plan uses placeholders. Run package-release.ps1 first.'
  $manifest = $null
} else {
  $manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
  # A shallow CI checkout has no origin/develop; git then prints nothing (not even an empty string).
  # Windows PowerShell turns native stderr into a terminating error under 'Stop', so relax it here.
  $ErrorActionPreference = 'Continue'
  try { $originDevelop = "$(& git -C $repo rev-parse --verify 'origin/develop^{commit}' 2>$null)".Trim() } catch { $originDevelop = '' } finally { $ErrorActionPreference = 'Stop' }
  if ($Execute -and -not $originDevelop) { throw 'Refused: cannot resolve origin/develop to check the release commit (run git fetch).' }
  Assert-ReleaseManifest -Manifest $manifest -ModelMetadataPath $modelMetadata -ExpectedCommit $originDevelop -VerifyFile
  Write-Host "release : $($manifest.commit.Substring(0,7)) from $($manifest.ref); model checksum verified"
}

try {
  # ---------------------------------------------------------------- 1. identity and guards
  Step '1. Identity (read-only)'
  $account = '<ACCOUNT_ID>'
  if ($Execute) {
    $id = Invoke-DmAwsJson sts get-caller-identity
    Assert-NotRoot $id.Arn
    $account = $id.Account
    Write-Host "account : $account  as $($id.Arn)"
    if (-not $Yes) {
      Write-Host ("This creates billable resources (about USD {0:N2} gross until {1} UTC)." -f $cost.Estimate, $deadlineText)
      if ((Read-Host 'Type YES to continue') -cne 'YES') { throw 'Cancelled by the operator.' }
    }
  } else { Invoke-DmAws sts get-caller-identity | Out-Null }
  $bucket = "datamind-demo-$account-eu-north-1"

  Step '2. Refuse to start a second demo (read-only)'
  $existing = Invoke-DmAwsJson ec2 describe-instances --filters 'Name=tag:Project,Values=DataMind-Demo' 'Name=instance-state-name,Values=pending,running,stopping,stopped' --query 'Reservations[].Instances[].InstanceId'
  if ($existing -and @($existing).Count -gt 0) { throw "Refused: a demo instance already exists: $($existing -join ', ')." }

  Step '3. Default network and the Amazon Linux 2023 image (read-only)'
  $vpcId = Invoke-DmAwsJson ec2 describe-vpcs --filters 'Name=isDefault,Values=true' --query 'Vpcs[0].VpcId'
  if (-not $vpcId) { $vpcId = '<default-vpc-id>' }
  $subnetId = Invoke-DmAwsJson ec2 describe-subnets --filters "Name=vpc-id,Values=$vpcId" 'Name=availability-zone,Values=eu-north-1a' 'Name=default-for-az,Values=true' --query 'Subnets[0].SubnetId'
  if (-not $subnetId) { $subnetId = '<default-subnet-in-eu-north-1a>' }
  $amiId = Invoke-DmAwsJson ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 --query 'Parameter.Value'
  if (-not $amiId) { $amiId = '<al2023-x86_64-ami>' }
  Write-Host "   vpc=$vpcId subnet=$subnetId image=$amiId"

  # ---------------------------------------------------------------- 4. staging bucket
  $bundleKey = if ($manifest) { $manifest.bundle.key } else { 'releases/datamind-release-<sha>.tar.gz' }
  $modelVersion = if ($manifest -and $manifest.model) { $manifest.model.version } else { 'churn-rf-ds-6f4f387c9517-v1' }
  $modelKey = "model/$modelVersion/model.joblib"
  Step "4. Private staging bucket $bucket (release bundle and model file only, 1-day expiry, TLS only)"
  Invoke-DmAws s3api create-bucket --bucket $bucket --create-bucket-configuration "LocationConstraint=$Region" | Out-Null
  Track "S3 bucket $bucket"
  Invoke-DmAws s3api put-public-access-block --bucket $bucket --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true' | Out-Null
  Invoke-DmAws s3api put-bucket-encryption --bucket $bucket --server-side-encryption-configuration (Write-Doc 'encryption.json' '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}') | Out-Null
  Invoke-DmAws s3api put-bucket-lifecycle-configuration --bucket $bucket --lifecycle-configuration (Write-Doc 'lifecycle.json' '{"Rules":[{"ID":"expire-staging-objects","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":1},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}') | Out-Null
  $bucketPolicy = Render 'staging-bucket-policy.json' @{ '<DEMO_BUCKET>' = $bucket; '<ACCOUNT_ID>' = $account }
  Invoke-DmAws s3api put-bucket-policy --bucket $bucket --policy (Write-Doc 'bucket-policy.json' $bucketPolicy) | Out-Null
  Invoke-DmAws s3api put-bucket-tagging --bucket $bucket --tagging 'TagSet=[{Key=Project,Value=DataMind-Demo}]' | Out-Null
  $bundlePath = if ($manifest) { $manifest.bundle.path } else { '<bundle.tar.gz>' }
  Invoke-DmAws s3 cp $bundlePath "s3://$bucket/$bundleKey" --sse AES256 --only-show-errors | Out-Null
  $modelPath = if ($manifest -and $manifest.model) { $manifest.model.path } else { '<model.joblib>' }
  Invoke-DmAws s3 cp $modelPath "s3://$bucket/$modelKey" --sse AES256 --only-show-errors | Out-Null
  Track "S3 objects $bundleKey and $modelKey"

  # ---------------------------------------------------------------- 5. instance role
  Step "5. Instance role $roleName (inside the permissions boundary)"
  $boundary = "arn:aws:iam::${account}:policy/datamind-demo-roles-boundary"
  $trust = Write-Doc 'instance-trust.json' (Get-Content (Join-Path $iamDir 'instance-trust-policy.json') -Raw)
  Invoke-DmAws iam create-role --role-name $roleName --assume-role-policy-document $trust --permissions-boundary $boundary --tags 'Key=Project,Value=DataMind-Demo' | Out-Null
  Track "IAM role $roleName"
  Invoke-DmAws iam attach-role-policy --role-name $roleName --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore | Out-Null
  $read = Render 'instance-role-policy.json' @{ '<DEMO_BUCKET>' = $bucket; '<RELEASE_KEY>' = $bundleKey; '<MODEL_KEY>' = $modelKey }
  Invoke-DmAws iam put-role-policy --role-name $roleName --policy-name datamind-demo-read-staging --policy-document (Write-Doc 'instance-read.json' $read) | Out-Null
  Invoke-DmAws iam create-instance-profile --instance-profile-name $profileName --tags 'Key=Project,Value=DataMind-Demo' | Out-Null
  Track "IAM instance profile $profileName"
  Invoke-DmAws iam add-role-to-instance-profile --instance-profile-name $profileName --role-name $roleName | Out-Null
  if ($Execute) { Write-Host '   waiting 15 s for IAM to propagate'; Start-Sleep -Seconds 15 }

  # ---------------------------------------------------------------- 6. security group
  Step "6. Security group $sgName (inbound 80 and 443 only; no SSH)"
  $sg = Invoke-DmAwsJson ec2 create-security-group --group-name $sgName --description 'DataMind supervisor demo: HTTP and HTTPS only' --vpc-id $vpcId --tag-specifications 'ResourceType=security-group,Tags=[{Key=Project,Value=DataMind-Demo}]'
  $sgId = if ($sg) { $sg.GroupId } else { '<sg-id>' }
  Track "security group $sgName ($sgId)"
  Invoke-DmAws ec2 authorize-security-group-ingress --group-id $sgId --ip-permissions (Write-Doc 'rule-80.json' '[{"IpProtocol":"tcp","FromPort":80,"ToPort":80,"IpRanges":[{"CidrIp":"0.0.0.0/0","Description":"HTTP: certificate validation and redirect"}]}]') | Out-Null
  Invoke-DmAws ec2 authorize-security-group-ingress --group-id $sgId --ip-permissions (Write-Doc 'rule-443.json' ('[{"IpProtocol":"tcp","FromPort":443,"ToPort":443,"IpRanges":[{"CidrIp":"' + $HttpsCidr + '","Description":"HTTPS: the application"}]}]')) | Out-Null

  # ---------------------------------------------------------------- 7. instance
  Step "7. First-boot script (no secrets) and the $InstanceType instance"
  $userData = (Get-Content (Join-Path $here 'user-data.sh.tpl') -Raw)
  $map = @{
    '__BUCKET__' = $bucket; '__RELEASE_KEY__' = $bundleKey
    '__RELEASE_SHA256__' = $(if ($manifest) { $manifest.bundle.sha256 } else { '<bundle-sha256>' })
    '__MODEL_KEY__' = $modelKey; '__MODEL_SHA256__' = $(if ($manifest -and $manifest.model) { $manifest.model.sha256 } else { '<model-sha256>' })
    '__MODEL_VERSION__' = $modelVersion; '__TERMINATE_AT_UTC__' = $deadlineText
  }
  foreach ($k in $map.Keys) { $userData = $userData.Replace($k, [string]$map[$k]) }
  $userData = $userData -replace "`r`n", "`n"
  if ($userData -match '__[A-Z_]+__') { throw "Unreplaced placeholder in the user data: $($Matches[0])" }
  if ([Text.Encoding]::UTF8.GetByteCount($userData) -gt 14000) { throw 'User data is larger than the 16 KB EC2 limit.' }
  $userDataPath = Join-Path $tmp 'user-data.sh'
  [IO.File]::WriteAllText($userDataPath, $userData, (New-Object Text.UTF8Encoding($false)))
  $bdm = Write-Doc 'block-devices.json' (ConvertTo-Json -Depth 5 -Compress @(@{ DeviceName = '/dev/xvda'; Ebs = [ordered]@{ VolumeSize = $VolumeGiB; VolumeType = 'gp3'; DeleteOnTermination = $true; Encrypted = $true } }))
  $tagSpec = Write-Doc 'tag-spec.json' (ConvertTo-Json -Depth 6 -Compress @(
      [ordered]@{ ResourceType = 'instance'; Tags = @(@{ Key = 'Name'; Value = 'datamind-demo' }, @{ Key = 'Project'; Value = 'DataMind-Demo' }, @{ Key = 'TerminateAtUtc'; Value = $deadlineText }) },
      [ordered]@{ ResourceType = 'volume'; Tags = @(@{ Key = 'Project'; Value = 'DataMind-Demo' }) }))
  $run = Invoke-DmAwsJson ec2 run-instances --image-id $amiId --instance-type $InstanceType --count 1 --subnet-id $subnetId --security-group-ids $sgId --associate-public-ip-address --iam-instance-profile "Name=$profileName" --metadata-options 'HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=1' --block-device-mappings $bdm --instance-initiated-shutdown-behavior terminate --user-data "file://$userDataPath" --tag-specifications $tagSpec
  $instanceId = if ($run) { $run.Instances[0].InstanceId } else { 'i-0123456789abcdef0' }
  $instanceArn = "arn:aws:ec2:eu-north-1:${account}:instance/$instanceId"
  Track "EC2 instance $instanceId (running; its on-instance timer terminates it at $deadlineText)"
  Write-Host "   instance: $instanceId$(if (-not $Execute) { '   (example id: the real one comes from run-instances)' })"

  # ---------------------------------------------------------------- 8. termination at the fixed deadline
  Step "8. Terminate exactly $instanceId at $deadlineText (EventBridge Scheduler + on-instance fallback)"
  $terminateDoc = Render 'terminate-this-instance-policy.json' @{ '<INSTANCE_ARN>' = $instanceArn }
  Invoke-DmAws iam put-role-policy --role-name $roleName --policy-name datamind-demo-terminate-self --policy-document (Write-Doc 'terminate-self.json' $terminateDoc) | Out-Null
  $schedTrust = Render 'scheduler-trust-policy.json' @{ '<ACCOUNT_ID>' = $account }
  Invoke-DmAws iam create-role --role-name $schedulerRole --assume-role-policy-document (Write-Doc 'scheduler-trust.json' $schedTrust) --permissions-boundary $boundary --tags 'Key=Project,Value=DataMind-Demo' | Out-Null
  Track "IAM role $schedulerRole"
  Invoke-DmAws iam put-role-policy --role-name $schedulerRole --policy-name datamind-demo-terminate-instance --policy-document (Write-Doc 'scheduler-terminate.json' $terminateDoc) | Out-Null
  if ($Execute) { Write-Host '   waiting 15 s for IAM to propagate'; Start-Sleep -Seconds 15 }
  $roleArnForSchedule = if ($Execute) { "arn:aws:iam::${account}:role/$schedulerRole" } else { "arn:aws:iam::123456789012:role/$schedulerRole" }
  $request = New-ScheduleRequest -Name $scheduleName -Deadline $deadline -InstanceId $instanceId -RoleArn $roleArnForSchedule
  $targetFile = Write-Doc 'schedule-target.json' $request.Target
  if (-not $Execute) { Write-Host "   (target document, rendered with example ids: $($request.Target))" }
  Invoke-DmAws scheduler create-schedule --name $request.Name --schedule-expression $request.ScheduleExpression --schedule-expression-timezone $request.ScheduleExpressionTimezone --flexible-time-window $request.FlexibleTimeWindow --action-after-completion $request.ActionAfterCompletion --state $request.State --description "Terminate the DataMind demo instance $instanceId" --target $targetFile | Out-Null
  Track "EventBridge Scheduler schedule $scheduleName"
  if ($Execute) {
    $s = Invoke-DmAwsJson scheduler get-schedule --name $scheduleName
    $problems = Test-ScheduleMatches -Actual $s -Request $request -InstanceId $instanceId
    if ($problems.Count -gt 0) { throw "The termination schedule does not match the request: $($problems -join '; ')" }
    Write-Host "   schedule $scheduleName verified: $($request.ScheduleExpression) UTC -> terminate $instanceId (flexible window OFF, delete after completion)"
  }

  # ---------------------------------------------------------------- 9. result
  Step '9. Result'
  if ($Execute) {
    Invoke-DmAws ec2 wait instance-running --instance-ids $instanceId | Out-Null
    $info = Invoke-DmAwsJson ec2 describe-instances --instance-ids $instanceId --query 'Reservations[0].Instances[0].{Ip:PublicIpAddress,State:State.Name,Az:Placement.AvailabilityZone}'
    Write-Host "   public IP: $($info.Ip)  zone: $($info.Az)  (first boot needs about 15 more minutes)"
    Write-Host "   URL when ready: https://$($info.Ip)/"
    Write-Host "   terminates at: $deadlineText (schedule $scheduleName and the on-instance fallback)"
    @{ instanceId = $instanceId; publicIp = $info.Ip; bucket = $bucket; schedule = $scheduleName; terminateAtUtc = $deadlineText; securityGroup = $sgId } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $tmp 'deployment.json')
  } else {
    Write-Host "`nPLAN ONLY: nothing was created. Review the commands above, then add -Execute to run them." -ForegroundColor Cyan
  }
} catch {
  if ($Execute -and $created.Count -gt 0) {
    Write-Host "`nFAILED after creating AWS resources." -ForegroundColor Red
    Write-Host (Get-PartialCleanupText -Created $created.ToArray()) -ForegroundColor Red
    if ($created -match '^EC2 instance' -and -not ($created -match '^EventBridge Scheduler')) {
      Write-Host 'The instance has NO termination schedule. Its on-instance timer still terminates it at the deadline, but end it now with the cleanup command above unless you fix and re-create the schedule.' -ForegroundColor Red
    }
  }
  throw
}
