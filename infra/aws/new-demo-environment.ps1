<#
.SYNOPSIS
  Create the temporary AWS environment for the supervisor demo (one EC2 instance and the small
  set of resources it needs), or show exactly what would be created.

.DESCRIPTION
  DEFAULT = PLAN ONLY. Without -Execute this script calls NO AWS API; it prints every step and the
  AWS CLI command that would run. Nothing is created until you add -Execute and confirm.

  What -Execute creates, all in eu-north-1 and all tagged Project=DataMind-Demo:
    1. one private S3 bucket (block public access, SSE-S3, objects expire after 7 days)
       holding the release bundle and the churn model file
    2. IAM role datamind-demo-instance-role (+ instance profile): Session Manager and read-only
       access to the two prefixes above
    3. security group datamind-demo-sg: inbound TCP 80 and 443 only (no SSH)
    4. one m7i-flex.large instance, Amazon Linux 2023, 30 GB encrypted gp3 that is deleted with
       the instance, IMDSv2 required, auto-assigned public IPv4, stop = terminate, and a
       self-termination timer set by the user data

  It never allocates an Elastic IP, NAT gateway, load balancer, database service or DNS record,
  never creates an IAM user or access key, and never changes billing or the account plan.

.PARAMETER HttpsCidr
  Who may open the website (TCP 443). Port 80 must stay open to the internet because
  Let's Encrypt validates the certificate from several networks. Restrict 443 to the supervisor's
  address (for example 203.0.113.7/32) if it is known.

.EXAMPLE
  # 1) see the plan, 2) review it, 3) run for real
  powershell -File infra\aws\package-release.ps1
  powershell -File infra\aws\new-demo-environment.ps1
  powershell -File infra\aws\new-demo-environment.ps1 -Execute
#>
[CmdletBinding()]
param(
  [string]$AwsProfile = 'datamind-demo',
  [string]$Region = 'eu-north-1',
  [string]$ManifestPath = (Join-Path $env:TEMP 'datamind-release\release-manifest.json'),
  [string]$HttpsCidr = '0.0.0.0/0',
  [ValidateRange(1, 72)][int]$LifetimeHours = 48,
  [string]$InstanceType = 'm7i-flex.large',
  [ValidateRange(20, 60)][int]$VolumeGiB = 30,
  [switch]$Execute,
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
if ($Region -ne 'eu-north-1') { throw 'The demo is approved for eu-north-1 only.' }
if ($InstanceType -ne 'm7i-flex.large') { throw 'The demo is approved for m7i-flex.large only.' }
if ($HttpsCidr -notmatch '^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$') { throw 'HttpsCidr must look like 203.0.113.7/32 or 0.0.0.0/0.' }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$iamDir = Join-Path $here 'iam'
$tags = @{ Project = 'DataMind-Demo'; ManagedBy = 'infra/aws/new-demo-environment.ps1' }
$roleName = 'datamind-demo-instance-role'
$profileName = 'datamind-demo-instance-profile'
$sgName = 'datamind-demo-sg'
$mode = if ($Execute) { 'EXECUTE' } else { 'PLAN ONLY (no AWS call is made)' }
Write-Host "== DataMind demo environment: $mode" -ForegroundColor Cyan

function Step([string]$text) { Write-Host "`n-- $text" -ForegroundColor Yellow }

# Runs the AWS CLI with the demo profile and region. In plan mode it only prints the command.
function Invoke-DmAws {
  param([Parameter(ValueFromRemainingArguments)][string[]]$CliArgs)
  $display = 'aws ' + ($CliArgs -join ' ') + " --profile $AwsProfile --region $Region"
  if (-not $Execute) { Write-Host "   $display"; return $null }
  $exe = Get-Command aws -ErrorAction SilentlyContinue
  $path = if ($exe) { $exe.Source } else { Join-Path $env:LOCALAPPDATA 'Programs\Amazon\AWSCLIV2\aws.exe' }
  $out = & $path @CliArgs --profile $AwsProfile --region $Region --output json --no-cli-pager 2>&1
  if ($LASTEXITCODE -ne 0) { throw "aws $($CliArgs[0..1] -join ' ') failed:`n$($out | Out-String)" }
  if ($out) { return ($out | Out-String) }
}
function Invoke-DmAwsJson { param([Parameter(ValueFromRemainingArguments)][string[]]$CliArgs) $r = Invoke-DmAws @CliArgs; if ($r) { $r | ConvertFrom-Json } }

# ------------------------------------------------------------------ inputs
if (-not (Test-Path $ManifestPath)) {
  if ($Execute) { throw "Run infra\aws\package-release.ps1 first (manifest not found: $ManifestPath)." }
  Write-Warning "Release manifest not found ($ManifestPath); the plan uses placeholders. Run package-release.ps1 first."
  $manifest = $null
} else {
  $manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
  if ($manifest.ref -match '(^|/)main$') { throw 'The manifest points at main; the demo deploys develop.' }
  Write-Host "release : $($manifest.commit.Substring(0,7)) from $($manifest.ref)"
  Write-Host ("model   : " + $(if ($manifest.model) { "$($manifest.model.version) (checksum verified locally)" } else { 'NOT PROVIDED, the demo will run without the churn model' }))
}

# ------------------------------------------------------------------ 1. identity and guards
Step '1. Who am I? (read-only)'
$account = '<ACCOUNT_ID>'
if ($Execute) {
  $id = Invoke-DmAwsJson sts get-caller-identity
  $account = $id.Account
  Write-Host "account : $account"
  if (-not $Yes) {
    Write-Host "This will create billable resources in account $account (about USD 0.11 per hour while the instance exists)."
    $answer = Read-Host 'Type YES to continue'
    if ($answer -cne 'YES') { throw 'Cancelled: nothing was created.' }
  }
  if ($id.Arn -match ':root$') {
    Write-Warning 'You are signed in as the account ROOT user. It works, but root is not meant for daily use. See docs/deployment/SUPERVISOR_DEMO_GUIDE.md, section 2.'
  }
} else { Invoke-DmAws sts get-caller-identity | Out-Null }
$bucket = "datamind-demo-$account-eu-north-1"

Step '2. Refuse to start a second demo (read-only)'
$existing = Invoke-DmAwsJson ec2 describe-instances --filters 'Name=tag:Project,Values=DataMind-Demo' 'Name=instance-state-name,Values=pending,running,stopping,stopped' --query 'Reservations[].Instances[].InstanceId'
if ($existing -and @($existing).Count -gt 0) { throw "A demo instance already exists: $($existing -join ', '). Terminate it first (terminate-demo.ps1)." }

Step '3. Default network and the Amazon Linux 2023 image (read-only)'
$vpc = Invoke-DmAwsJson ec2 describe-vpcs --filters 'Name=isDefault,Values=true' --query 'Vpcs[0].VpcId'
$vpcId = if ($vpc) { $vpc } else { '<default-vpc-id>' }
$subnetResult = Invoke-DmAwsJson ec2 describe-subnets --filters "Name=vpc-id,Values=$vpcId" 'Name=availability-zone,Values=eu-north-1a' 'Name=default-for-az,Values=true' --query 'Subnets[0].SubnetId'
$subnetId = if ($subnetResult) { $subnetResult } else { '<default-subnet-in-eu-north-1a>' }
$ami = Invoke-DmAwsJson ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 --query 'Parameter.Value'
$amiId = if ($ami) { $ami } else { '<al2023-x86_64-ami>' }
Write-Host "   vpc=$vpcId subnet=$subnetId image=$amiId"

# ------------------------------------------------------------------ 2. bucket
Step "4. Private bucket $bucket for the release bundle and the model (about 1 MB)"
$tmp = Join-Path $env:TEMP 'datamind-demo-aws'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
Invoke-DmAws s3api create-bucket --bucket $bucket --create-bucket-configuration "LocationConstraint=$Region" | Out-Null
Invoke-DmAws s3api put-public-access-block --bucket $bucket --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true' | Out-Null
$encryption = Join-Path $tmp 'encryption.json'
'{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' | Set-Content -Encoding ASCII $encryption
Invoke-DmAws s3api put-bucket-encryption --bucket $bucket --server-side-encryption-configuration "file://$encryption" | Out-Null
$lifecycle = Join-Path $tmp 'lifecycle.json'
'{"Rules":[{"ID":"expire-demo-objects","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":7},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}' | Set-Content -Encoding ASCII $lifecycle
Invoke-DmAws s3api put-bucket-lifecycle-configuration --bucket $bucket --lifecycle-configuration "file://$lifecycle" | Out-Null
Invoke-DmAws s3api put-bucket-tagging --bucket $bucket --tagging 'TagSet=[{Key=Project,Value=DataMind-Demo}]' | Out-Null
$bundleKey = if ($manifest) { $manifest.bundle.key } else { 'releases/datamind-release-<sha>.tar.gz' }
$bundlePath = if ($manifest) { $manifest.bundle.path } else { '<bundle.tar.gz>' }
Invoke-DmAws s3 cp $bundlePath "s3://$bucket/$bundleKey" --sse AES256 --only-show-errors | Out-Null
$modelKey = ''
$modelSha = ''
$modelVersion = 'churn-rf-ds-6f4f387c9517-v1'
if ($manifest -and $manifest.model) {
  $modelKey = "model/$($manifest.model.version)/model.joblib"
  $modelSha = $manifest.model.sha256
  $modelVersion = $manifest.model.version
  Invoke-DmAws s3 cp $manifest.model.path "s3://$bucket/$modelKey" --sse AES256 --only-show-errors | Out-Null
}

# ------------------------------------------------------------------ 3. IAM
Step "5. Instance role $roleName (Session Manager + read two bucket prefixes)"
$trust = Join-Path $tmp 'trust.json'
Copy-Item (Join-Path $iamDir 'instance-trust-policy.json') $trust -Force
$inline = Join-Path $tmp 'instance-policy.json'
(Get-Content (Join-Path $iamDir 'instance-role-policy.json') -Raw).Replace('<DEMO_BUCKET>', $bucket) | Set-Content -Encoding ASCII $inline
Invoke-DmAws iam create-role --role-name $roleName --assume-role-policy-document "file://$trust" --tags 'Key=Project,Value=DataMind-Demo' | Out-Null
Invoke-DmAws iam attach-role-policy --role-name $roleName --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore | Out-Null
Invoke-DmAws iam put-role-policy --role-name $roleName --policy-name datamind-demo-read-release --policy-document "file://$inline" | Out-Null
Invoke-DmAws iam create-instance-profile --instance-profile-name $profileName --tags 'Key=Project,Value=DataMind-Demo' | Out-Null
Invoke-DmAws iam add-role-to-instance-profile --instance-profile-name $profileName --role-name $roleName | Out-Null
if ($Execute) { Write-Host '   waiting 15 s for IAM to propagate'; Start-Sleep -Seconds 15 }

# ------------------------------------------------------------------ 4. security group
Step "6. Security group $sgName (inbound 80 and 443 only; no SSH)"
$sg = Invoke-DmAwsJson ec2 create-security-group --group-name $sgName --description 'DataMind supervisor demo: HTTP and HTTPS only' --vpc-id $vpcId --tag-specifications 'ResourceType=security-group,Tags=[{Key=Project,Value=DataMind-Demo}]'
$sgId = if ($sg) { $sg.GroupId } else { '<sg-id>' }
$rule80 = Join-Path $tmp 'rule-80.json'
[IO.File]::WriteAllText($rule80, '[{"IpProtocol":"tcp","FromPort":80,"ToPort":80,"IpRanges":[{"CidrIp":"0.0.0.0/0","Description":"HTTP: certificate validation and redirect"}]}]')
Invoke-DmAws ec2 authorize-security-group-ingress --group-id $sgId --ip-permissions "file://$rule80" | Out-Null
$rule443 = Join-Path $tmp 'rule-443.json'
[IO.File]::WriteAllText($rule443, ('[{"IpProtocol":"tcp","FromPort":443,"ToPort":443,"IpRanges":[{"CidrIp":"' + $HttpsCidr + '","Description":"HTTPS: the application"}]}]'))
Invoke-DmAws ec2 authorize-security-group-ingress --group-id $sgId --ip-permissions "file://$rule443" | Out-Null

# ------------------------------------------------------------------ 5. user data and instance
Step "7. Render the first-boot script (no secrets in it) and launch $InstanceType"
$userData = (Get-Content (Join-Path $here 'user-data.sh.tpl') -Raw)
$map = @{
  '__BUCKET__' = $bucket; '__RELEASE_KEY__' = $bundleKey
  '__RELEASE_SHA256__' = $(if ($manifest) { $manifest.bundle.sha256 } else { '<bundle-sha256>' })
  '__MODEL_KEY__' = $modelKey; '__MODEL_SHA256__' = $modelSha; '__MODEL_VERSION__' = $modelVersion
  '__LIFETIME_HOURS__' = "$LifetimeHours"
}
foreach ($k in $map.Keys) { $userData = $userData.Replace($k, $map[$k]) }
$userData = $userData -replace "`r`n", "`n"
if ($userData -match '__[A-Z_]+__') { throw "Unreplaced placeholder in the user data: $($Matches[0])" }
if ($userData.Length -gt 14000) { throw 'User data is larger than the 16 KB EC2 limit.' }
$userDataPath = Join-Path $tmp 'user-data.sh'
[IO.File]::WriteAllText($userDataPath, $userData, (New-Object Text.UTF8Encoding($false)))

$deadline = (Get-Date).ToUniversalTime().AddHours($LifetimeHours).ToString('yyyy-MM-ddTHH:mm:ssZ')
$bdm = Join-Path $tmp 'block-devices.json'
"[{`"DeviceName`":`"/dev/xvda`",`"Ebs`":{`"VolumeSize`":$VolumeGiB,`"VolumeType`":`"gp3`",`"DeleteOnTermination`":true,`"Encrypted`":true}}]" | Set-Content -Encoding ASCII $bdm
$tagSpec = Join-Path $tmp 'tag-spec.json'
"[{`"ResourceType`":`"instance`",`"Tags`":[{`"Key`":`"Name`",`"Value`":`"datamind-demo`"},{`"Key`":`"Project`",`"Value`":`"DataMind-Demo`"},{`"Key`":`"TerminateAfterUtc`",`"Value`":`"$deadline`"}]},{`"ResourceType`":`"volume`",`"Tags`":[{`"Key`":`"Project`",`"Value`":`"DataMind-Demo`"}]}]" | Set-Content -Encoding ASCII $tagSpec

$run = Invoke-DmAwsJson ec2 run-instances --image-id $amiId --instance-type $InstanceType --count 1 --subnet-id $subnetId --security-group-ids $sgId --associate-public-ip-address --iam-instance-profile "Name=$profileName" --metadata-options 'HttpTokens=required,HttpEndpoint=enabled,HttpPutResponseHopLimit=1' --block-device-mappings "file://$bdm" --instance-initiated-shutdown-behavior terminate --user-data "file://$userDataPath" --tag-specifications "file://$tagSpec"

# ------------------------------------------------------------------ 6. result
Step '8. Result'
$perHour = 0.10175 + 0.005 + (0.0836 * $VolumeGiB / 730)
Write-Host ("   running cost while it exists: about USD {0:N4} per hour; at the {1}-hour limit about USD {2:N2} (list prices, eu-north-1)" -f $perHour, $LifetimeHours, ($perHour * $LifetimeHours))
if ($Execute) {
  $instanceId = $run.Instances[0].InstanceId
  Write-Host "   instance: $instanceId"
  Invoke-DmAws ec2 wait instance-running --instance-ids $instanceId | Out-Null
  $info = Invoke-DmAwsJson ec2 describe-instances --instance-ids $instanceId --query 'Reservations[0].Instances[0].{Ip:PublicIpAddress,State:State.Name}'
  Write-Host "   public IP: $($info.Ip)   (the first boot needs about 10 to 15 more minutes)"
  Write-Host "   URL when ready: https://$($info.Ip)/"
  Write-Host "   self-terminates at: $deadline"
  Write-Host "   follow progress: see docs/deployment/SUPERVISOR_DEMO_GUIDE.md, step 7"
} else {
  Write-Host "`nPLAN ONLY: nothing was created. Review the commands above, then add -Execute to run them." -ForegroundColor Cyan
}
