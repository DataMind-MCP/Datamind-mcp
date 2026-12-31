<#
.SYNOPSIS
  Clean up the supervisor demo.

    -StagingOnly    delete the staged objects and the staging bucket (safe once the instance has
                    finished its first boot; run it right after a successful deployment)
    (default)       terminate the demo instance now (its volume and public IP go with it)
    -RemoveSupport  also delete the schedule, roles, instance profile, security group and bucket

.DESCRIPTION
  DEFAULT = PLAN ONLY: read-only calls, prints what would be deleted. Add -Execute to apply.
  Only resources tagged Project=DataMind-Demo or named datamind-demo-* are touched.
  Without this script the instance is still terminated at the fixed deadline by the EventBridge
  Scheduler schedule `datamind-demo-terminate` and by the on-instance fallback timer.
#>
[CmdletBinding()]
param(
  [string]$AwsProfile = 'datamind-deployer',
  [string]$Region = 'eu-north-1',
  [switch]$StagingOnly,
  [switch]$RemoveSupport,
  [switch]$Execute
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'DemoPlan.psm1') -Force
if ($Region -ne 'eu-north-1') { throw 'The demo lives in eu-north-1 only.' }
$exe = Get-Command aws.exe -ErrorAction SilentlyContinue
$awsPath = if ($exe) { $exe.Source } else { Join-Path $env:LOCALAPPDATA 'Programs\Amazon\AWSCLIV2\aws.exe' }
function Invoke-DmAws([string[]]$CliArgs, [switch]$Mutating, [switch]$IgnoreMissing) {
  $line = Format-AwsCommand -CliArgs $CliArgs -AwsProfile $AwsProfile -Region $Region
  if ($Mutating -and -not $Execute) { Write-Host "   would run: $line"; return $null }
  $out = & $awsPath @CliArgs --profile $AwsProfile --region $Region --output json --no-cli-pager 2>&1
  if ($LASTEXITCODE -ne 0) {
    $text = $out | Out-String
    if ($IgnoreMissing -and $text -match 'NoSuch|NotFound|does not exist|ResourceNotFound|InvalidGroup.NotFound') { Write-Host "   (already gone) $($CliArgs[0..1] -join ' ')"; return $null }
    throw "failed: $line`n$text"
  }
  if ($out) { return ($out | Out-String | ConvertFrom-Json) }
}
Write-Host ('== DataMind demo cleanup: ' + $(if ($Execute) { 'EXECUTE' } else { 'PLAN ONLY (read-only calls, nothing is deleted)' })) -ForegroundColor Cyan
$account = (Invoke-DmAws @('sts', 'get-caller-identity')).Account
$bucket = "datamind-demo-$account-eu-north-1"

function Remove-Staging {
  Write-Host "`n-- Staging bucket $bucket" -ForegroundColor Yellow
  if ($Execute) {
    & $awsPath s3 rm "s3://$bucket" --recursive --profile $AwsProfile --region $Region --only-show-errors 2>&1 | Out-Null
  } else { Write-Host ("   would run: " + (Format-AwsCommand -CliArgs @('s3', 'rm', "s3://$bucket", '--recursive') -AwsProfile $AwsProfile -Region $Region)) }
  Invoke-DmAws @('s3api', 'delete-bucket', '--bucket', $bucket) -Mutating -IgnoreMissing | Out-Null
}

if ($StagingOnly) { Remove-Staging; if (-not $Execute) { Write-Host "`nPLAN ONLY." -ForegroundColor Cyan }; return }

Write-Host "`n-- Instances tagged Project=DataMind-Demo" -ForegroundColor Yellow
$ids = Invoke-DmAws @('ec2', 'describe-instances', '--filters', 'Name=tag:Project,Values=DataMind-Demo', 'Name=instance-state-name,Values=pending,running,stopping,stopped', '--query', 'Reservations[].Instances[].InstanceId')
if (-not $ids -or @($ids).Count -eq 0) { Write-Host '   none running' } else {
  foreach ($i in @($ids)) { Write-Host "   $i" }
  Invoke-DmAws (@('ec2', 'terminate-instances', '--instance-ids') + @($ids)) -Mutating | Out-Null
  if ($Execute) { Invoke-DmAws (@('ec2', 'wait', 'instance-terminated', '--instance-ids') + @($ids)) | Out-Null; Write-Host '   terminated; volume deleted and public IP released with it' }
}

if ($RemoveSupport) {
  Write-Host "`n-- Schedule, roles, profile, security group, bucket" -ForegroundColor Yellow
  Invoke-DmAws @('scheduler', 'delete-schedule', '--name', 'datamind-demo-terminate') -Mutating -IgnoreMissing | Out-Null
  Invoke-DmAws @('iam', 'delete-role-policy', '--role-name', 'datamind-demo-scheduler-role', '--policy-name', 'datamind-demo-terminate-instance') -Mutating -IgnoreMissing | Out-Null
  Invoke-DmAws @('iam', 'delete-role', '--role-name', 'datamind-demo-scheduler-role') -Mutating -IgnoreMissing | Out-Null
  Invoke-DmAws @('iam', 'remove-role-from-instance-profile', '--instance-profile-name', 'datamind-demo-instance-profile', '--role-name', 'datamind-demo-instance-role') -Mutating -IgnoreMissing | Out-Null
  Invoke-DmAws @('iam', 'delete-instance-profile', '--instance-profile-name', 'datamind-demo-instance-profile') -Mutating -IgnoreMissing | Out-Null
  foreach ($policy in 'datamind-demo-read-staging', 'datamind-demo-terminate-self') {
    Invoke-DmAws @('iam', 'delete-role-policy', '--role-name', 'datamind-demo-instance-role', '--policy-name', $policy) -Mutating -IgnoreMissing | Out-Null
  }
  Invoke-DmAws @('iam', 'detach-role-policy', '--role-name', 'datamind-demo-instance-role', '--policy-arn', 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore') -Mutating -IgnoreMissing | Out-Null
  Invoke-DmAws @('iam', 'delete-role', '--role-name', 'datamind-demo-instance-role') -Mutating -IgnoreMissing | Out-Null
  $sg = Invoke-DmAws @('ec2', 'describe-security-groups', '--filters', 'Name=group-name,Values=datamind-demo-sg', 'Name=tag:Project,Values=DataMind-Demo', '--query', 'SecurityGroups[].GroupId')
  foreach ($g in @($sg)) { if ($g) { Invoke-DmAws @('ec2', 'delete-security-group', '--group-id', $g) -Mutating -IgnoreMissing | Out-Null } }
  Remove-Staging
  Write-Host '   left in place on purpose (no cost): role datamind-deployer and policy datamind-demo-roles-boundary; the account owner removes them (see docs/deployment/COST_AND_TEARDOWN.md, section 4).'
}

Write-Host "`nFinal check (read-only):" -ForegroundColor Yellow
$left = Invoke-DmAws @('ec2', 'describe-instances', '--filters', 'Name=tag:Project,Values=DataMind-Demo', 'Name=instance-state-name,Values=pending,running,stopping,stopped', '--query', 'Reservations[].Instances[].InstanceId')
Write-Host ('   demo instances still present: ' + $(if ($left) { @($left).Count } else { 0 }))
if (-not $Execute) { Write-Host "`nPLAN ONLY: nothing was deleted. Add -Execute to apply." -ForegroundColor Cyan }
