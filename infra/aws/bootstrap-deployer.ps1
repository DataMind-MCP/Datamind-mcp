<#
.SYNOPSIS
  One-time bootstrap (run by the account owner) of the restricted `datamind-deployer` role.

.DESCRIPTION
  AWS does not allow the account root user to assume an IAM role ("You cannot assume a role when
  you are signed in as the AWS account root user", IAM User Guide). The deployer role therefore
  needs a non-root source identity: an IAM user that YOU create in the console, with a console
  password and MFA and NO access keys, which signs in to the CLI with `aws login` (temporary
  credentials only). This script never creates that user, a password or an access key.

  DEFAULT = PLAN ONLY (prints the commands, calls no AWS API). With -Execute, using the signed-in
  owner profile (default `datamind-demo`), it creates:
    1. the managed policy `datamind-demo-roles-boundary` (permissions boundary that every demo role
       the deployer creates must carry: Session Manager agent, read the staging bucket, terminate
       tagged demo instances; nothing else)
    2. the role `datamind-deployer`, trusted only by -SourcePrincipalArn, with the inline policy
       infra/aws/iam/deployer-policy.json
    3. on the source user, an inline policy allowing only sts:AssumeRole on that role
    4. the CLI profile `datamind-deployer` in ~/.aws/config (role_arn + source_profile)
  and verifies `aws sts get-caller-identity --profile datamind-deployer`.

.EXAMPLE
  powershell -File infra\aws\bootstrap-deployer.ps1 -SourcePrincipalArn arn:aws:iam::<ACCOUNT>:user/datamind-operator -SourceProfile datamind-operator
  powershell -File infra\aws\bootstrap-deployer.ps1 -SourcePrincipalArn ... -SourceProfile datamind-operator -Execute
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$SourcePrincipalArn,
  [Parameter(Mandatory)][string]$SourceProfile,
  [string]$OwnerProfile = 'datamind-demo',
  [string]$Region = 'eu-north-1',
  [switch]$Execute
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'DemoPlan.psm1') -Force
if ($SourcePrincipalArn -notmatch '^arn:aws:iam::\d{12}:user/[A-Za-z0-9+=,.@_-]+$') {
  throw 'SourcePrincipalArn must be an IAM user ARN (arn:aws:iam::<account>:user/<name>). The root user cannot assume roles.'
}
$account = ($SourcePrincipalArn -split ':')[4]
$userName = ($SourcePrincipalArn -split '/')[-1]
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$iam = Join-Path $here 'iam'
$tmp = Join-Path $env:TEMP 'datamind-deployer-bootstrap'
New-Item -ItemType Directory -Force $tmp | Out-Null
$exe = Get-Command aws.exe -ErrorAction SilentlyContinue
$awsPath = if ($exe) { $exe.Source } else { Join-Path $env:LOCALAPPDATA 'Programs\Amazon\AWSCLIV2\aws.exe' }

function Invoke-Owner([string[]]$CliArgs) {
  $line = Format-AwsCommand -CliArgs $CliArgs -AwsProfile $OwnerProfile
  if (-not $Execute) { Write-Host "   $line"; return $null }
  $out = & $awsPath @CliArgs --profile $OwnerProfile --output json --no-cli-pager 2>&1
  if ($LASTEXITCODE -ne 0) { throw "failed: $line`n$($out | Out-String)" }
  if ($out) { return ($out | Out-String | ConvertFrom-Json) }
}
function Render([string]$name, [hashtable]$map) {
  $text = Get-Content (Join-Path $iam $name) -Raw
  foreach ($k in $map.Keys) { $text = $text.Replace($k, $map[$k]) }
  if ($text -match '<[A-Z_]+>') { throw "unreplaced placeholder $($Matches[0]) in $name" }
  $null = $text | ConvertFrom-Json
  $path = Join-Path $tmp $name
  [IO.File]::WriteAllText($path, $text)
  return "file://$path"
}

Write-Host ('== datamind-deployer bootstrap: ' + $(if ($Execute) { 'EXECUTE' } else { 'PLAN ONLY (no AWS call)' })) -ForegroundColor Cyan
if ($Execute) {
  $id = Invoke-Owner @('sts', 'get-caller-identity')
  if ($id.Account -ne $account) { throw "The owner profile is account $($id.Account), the source user is in $account." }
}
$vars = @{ '<ACCOUNT_ID>' = $account; '<SOURCE_PRINCIPAL_ARN>' = $SourcePrincipalArn }
$boundaryArn = "arn:aws:iam::${account}:policy/datamind-demo-roles-boundary"
$roleArn = "arn:aws:iam::${account}:role/datamind-deployer"

Write-Host "`n-- 1. permissions boundary for every demo role" -ForegroundColor Yellow
Invoke-Owner @('iam', 'create-policy', '--policy-name', 'datamind-demo-roles-boundary', '--description', 'Upper limit for roles created by datamind-deployer', '--policy-document', (Render 'demo-roles-boundary.json' $vars), '--tags', 'Key=Project,Value=DataMind-Demo') | Out-Null

Write-Host "`n-- 2. deployer role (1-hour sessions)" -ForegroundColor Yellow
Invoke-Owner @('iam', 'create-role', '--role-name', 'datamind-deployer', '--max-session-duration', '3600', '--assume-role-policy-document', (Render 'deployer-trust-policy.json' $vars), '--tags', 'Key=Project,Value=DataMind-Demo') | Out-Null
Invoke-Owner @('iam', 'put-role-policy', '--role-name', 'datamind-deployer', '--policy-name', 'datamind-deployer', '--policy-document', (Render 'deployer-policy.json' $vars)) | Out-Null

Write-Host "`n-- 3. the source user may assume only this role" -ForegroundColor Yellow
$assume = Join-Path $tmp 'assume.json'
[IO.File]::WriteAllText($assume, "{`"Version`":`"2012-10-17`",`"Statement`":[{`"Effect`":`"Allow`",`"Action`":`"sts:AssumeRole`",`"Resource`":`"$roleArn`"}]}")
Invoke-Owner @('iam', 'put-user-policy', '--user-name', $userName, '--policy-name', 'assume-datamind-deployer', '--policy-document', "file://$assume") | Out-Null

Write-Host "`n-- 4. CLI profile datamind-deployer" -ForegroundColor Yellow
$profileText = "[profile datamind-deployer]`nrole_arn = $roleArn`nsource_profile = $SourceProfile`nrole_session_name = datamind-deployer`nregion = $Region`n"
if ($Execute) {
  $config = Join-Path $HOME '.aws\config'
  $existing = if (Test-Path $config) { Get-Content $config -Raw } else { '' }
  if ($existing -notmatch '\[profile datamind-deployer\]') { Add-Content -Path $config -Value "`n$profileText" }
  Write-Host "   written to $config (no secret: it names a role and a profile)"
  Start-Sleep -Seconds 10
  $who = & $awsPath sts get-caller-identity --profile datamind-deployer --output json --no-cli-pager 2>&1 | Out-String
  if ($who -notmatch 'assumed-role/datamind-deployer/') { throw "datamind-deployer did not assume the role:`n$who" }
  Write-Host "   verified: $((($who | ConvertFrom-Json).Arn))"
} else {
  Write-Host $profileText
  Write-Host "`nPLAN ONLY: nothing was created. Add -Execute to apply." -ForegroundColor Cyan
}
