<#
.SYNOPSIS
  Tear the supervisor demo down: terminate the instance (which deletes its disk) and, with
  -RemoveSupport, delete the bucket, instance role, instance profile and security group.

.DESCRIPTION
  DEFAULT = PLAN ONLY: lists what would be removed and calls only read-only AWS APIs.
  Add -Execute to delete. Only resources tagged Project=DataMind-Demo or named datamind-demo-*
  are ever touched.

  The instance also terminates itself 48 hours after launch (a timer written by the first-boot
  script), so this script is for ending the demo EARLIER and for cleaning up the helper resources.
  The AWS budget alert is not a spending cap: always confirm in the console that no instance is
  left running (docs/deployment/COST_AND_TEARDOWN.md).

.EXAMPLE
  powershell -File infra\aws\terminate-demo.ps1                     # plan
  powershell -File infra\aws\terminate-demo.ps1 -Execute -RemoveSupport
#>
[CmdletBinding()]
param(
  [string]$AwsProfile = 'datamind-demo',
  [string]$Region = 'eu-north-1',
  [switch]$RemoveSupport,
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
if ($Region -ne 'eu-north-1') { throw 'The demo lives in eu-north-1 only.' }
$exe = Get-Command aws.exe -ErrorAction SilentlyContinue
$awsPath = if ($exe) { $exe.Source } else { Join-Path $env:LOCALAPPDATA 'Programs\Amazon\AWSCLIV2\aws.exe' }
function Invoke-DmAws([string[]]$CliArgs, [switch]$Mutating) {
  $line = 'aws ' + ($CliArgs -join ' ') + " --profile $AwsProfile --region $Region"
  if ($Mutating -and -not $Execute) { Write-Host "   would run: $line"; return $null }
  $out = & $awsPath @CliArgs --profile $AwsProfile --region $Region --output json --no-cli-pager 2>&1
  if ($LASTEXITCODE -ne 0) { throw "failed: $line`n$($out | Out-String)" }
  if ($out) { return ($out | Out-String | ConvertFrom-Json) }
}
Write-Host ('== DataMind demo teardown: ' + $(if ($Execute) { 'EXECUTE' } else { 'PLAN ONLY (read-only calls, nothing is deleted)' })) -ForegroundColor Cyan

$id = Invoke-DmAws @('sts', 'get-caller-identity')
$account = $id.Account
$bucket = "datamind-demo-$account-eu-north-1"
Write-Host "account: $account"

Write-Host "`n-- Instances tagged Project=DataMind-Demo" -ForegroundColor Yellow
$ids = Invoke-DmAws @('ec2', 'describe-instances', '--filters', 'Name=tag:Project,Values=DataMind-Demo', 'Name=instance-state-name,Values=pending,running,stopping,stopped', '--query', 'Reservations[].Instances[].InstanceId')
if (-not $ids -or @($ids).Count -eq 0) { Write-Host '   none running' } else {
  foreach ($i in @($ids)) { Write-Host "   $i" }
  Invoke-DmAws @(@('ec2', 'terminate-instances', '--instance-ids') + @($ids)) -Mutating | Out-Null
  if ($Execute) { Invoke-DmAws @(@('ec2', 'wait', 'instance-terminated', '--instance-ids') + @($ids)) | Out-Null; Write-Host '   terminated; the volume was deleted with it' }
}

if ($RemoveSupport) {
  Write-Host "`n-- Helper resources" -ForegroundColor Yellow
  $sg = Invoke-DmAws @('ec2', 'describe-security-groups', '--filters', 'Name=group-name,Values=datamind-demo-sg', '--query', 'SecurityGroups[].GroupId')
  foreach ($g in @($sg)) { if ($g) { Invoke-DmAws @('ec2', 'delete-security-group', '--group-id', $g) -Mutating | Out-Null } }
  Invoke-DmAws @('iam', 'remove-role-from-instance-profile', '--instance-profile-name', 'datamind-demo-instance-profile', '--role-name', 'datamind-demo-instance-role') -Mutating | Out-Null
  Invoke-DmAws @('iam', 'delete-instance-profile', '--instance-profile-name', 'datamind-demo-instance-profile') -Mutating | Out-Null
  Invoke-DmAws @('iam', 'delete-role-policy', '--role-name', 'datamind-demo-instance-role', '--policy-name', 'datamind-demo-read-release') -Mutating | Out-Null
  Invoke-DmAws @('iam', 'detach-role-policy', '--role-name', 'datamind-demo-instance-role', '--policy-arn', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore') -Mutating | Out-Null
  Invoke-DmAws @('iam', 'delete-role', '--role-name', 'datamind-demo-instance-role') -Mutating | Out-Null
  if ($Execute) {
    & $awsPath s3 rm "s3://$bucket" --recursive --profile $AwsProfile --region $Region --only-show-errors
  } else { Write-Host "   would run: aws s3 rm s3://$bucket --recursive" }
  Invoke-DmAws @('s3api', 'delete-bucket', '--bucket', $bucket) -Mutating | Out-Null
}

Write-Host "`nFinal check (read-only):" -ForegroundColor Yellow
$left = Invoke-DmAws @('ec2', 'describe-instances', '--filters', 'Name=tag:Project,Values=DataMind-Demo', 'Name=instance-state-name,Values=pending,running,stopping,stopped', '--query', 'Reservations[].Instances[].InstanceId')
Write-Host ("   demo instances still present: " + $(if ($left) { @($left).Count } else { 0 }))
if (-not $Execute) { Write-Host "`nPLAN ONLY: nothing was deleted. Add -Execute to apply." -ForegroundColor Cyan }
