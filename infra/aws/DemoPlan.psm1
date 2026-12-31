# Pure helpers for the supervisor-demo scripts: no AWS call, no file outside $env:TEMP.
# Imported by new-demo-environment.ps1, terminate-demo.ps1 and bootstrap-deployer.ps1, and
# exercised directly by server/tests/test_demo_plan_powershell.py.
Set-StrictMode -Version 3.0

$script:ApprovedRegion = 'eu-north-1'
$script:ApprovedInstanceType = 'm7i-flex.large'
$script:ApprovedRef = 'origin/develop'
$script:TerminateTargetArn = 'arn:aws:scheduler:::aws-sdk:ec2:terminateInstances'
# List prices, eu-north-1 (AWS Pricing API): instance, public IPv4, gp3 per GB-month.
$script:Prices = @{ Ec2PerHour = 0.10175; Ipv4PerHour = 0.005; Gp3PerGbMonth = 0.0836 }

function Format-AwsCommand {
  <# Renders an AWS CLI call for display: one space between tokens, and any token with
     whitespace or shell-special characters single-quoted, so the line can be copied. #>
  param([string[]]$CliArgs, [string]$AwsProfile, [string]$Region)
  $tokens = @('aws') + @($CliArgs) + @('--profile', $AwsProfile)
  if ($Region) { $tokens += @('--region', $Region) }
  $rendered = foreach ($t in $tokens) {
    $s = [string]$t
    if ($s -eq '') { "''" }
    elseif ($s -match '[\s''"`$;&|<>(){}\[\],*]') { "'" + $s.Replace("'", "''") + "'" }
    else { $s }
  }
  return ($rendered -join ' ')
}

function Assert-DemoRegion([string]$Region) {
  if ($Region -cne $script:ApprovedRegion) { throw "Refused: region '$Region' is not the approved region $($script:ApprovedRegion)." }
}

function Assert-DemoInstanceType([string]$InstanceType) {
  if ($InstanceType -cne $script:ApprovedInstanceType) { throw "Refused: instance type '$InstanceType' is not the approved $($script:ApprovedInstanceType)." }
}

function Assert-NotRoot([string]$CallerArn) {
  if ($CallerArn -match '^arn:aws:iam::\d{12}:root$') { throw 'Refused: the caller is the AWS account root user. Use the datamind-deployer profile (bootstrap-deployer.ps1).' }
  if ($CallerArn -notmatch '^arn:aws:sts::\d{12}:assumed-role/datamind-deployer/') { throw "Refused: the caller is not the datamind-deployer role ($CallerArn)." }
}

function ConvertTo-UtcDeadline([string]$TerminateAtUtc) {
  if ($TerminateAtUtc -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$') { throw "Refused: the deadline must look like 2027-01-10T19:00:00Z (got '$TerminateAtUtc')." }
  return [DateTimeOffset]::ParseExact($TerminateAtUtc, "yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeUniversal).ToUniversalTime()
}

function Get-DemoCostEstimate {
  param([DateTimeOffset]$Deadline, [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow, [int]$VolumeGiB = 30)
  $hours = ($Deadline - $Now).TotalHours
  $perHour = $script:Prices.Ec2PerHour + $script:Prices.Ipv4PerHour + ($script:Prices.Gp3PerGbMonth * $VolumeGiB / 730)
  return [pscustomobject]@{ Hours = $hours; PerHour = $perHour; Estimate = [Math]::Max(0, $perHour * $hours) }
}

function Assert-DemoCost {
  param([DateTimeOffset]$Deadline, [double]$MaxCostUsd, [DateTimeOffset]$Now = [DateTimeOffset]::UtcNow, [int]$VolumeGiB = 30)
  $c = Get-DemoCostEstimate -Deadline $Deadline -Now $Now -VolumeGiB $VolumeGiB
  if ($c.Hours -le 1) { throw "Refused: the termination deadline $($Deadline.ToString('u')) is less than one hour away or in the past." }
  if ($c.Estimate -gt $MaxCostUsd) { throw ("Refused: estimated gross cost USD {0:N2} exceeds the approved ceiling of USD {1}." -f $c.Estimate, $MaxCostUsd) }
  return $c
}

function Assert-ReleaseManifest {
  <# The bundle must be origin/develop at the commit currently on origin (pass -ExpectedCommit),
     and the model entry must match the committed artifact_sha256 and, when -VerifyFile, the
     bytes of the file itself. #>
  param([Parameter(Mandatory)]$Manifest, [Parameter(Mandatory)][string]$ModelMetadataPath, [string]$ExpectedCommit, [switch]$VerifyFile)
  if ([string]$Manifest.ref -cne $script:ApprovedRef) { throw "Refused: the release ref is '$($Manifest.ref)'; the demo deploys $($script:ApprovedRef) only." }
  if ($ExpectedCommit -and [string]$Manifest.commit -cne $ExpectedCommit) { throw "Refused: the bundle was built from $($Manifest.commit), but $($script:ApprovedRef) is now $ExpectedCommit. Run package-release.ps1 again." }
  if (-not $Manifest.model) { throw 'Refused: the manifest has no verified churn model.' }
  $expected = [string](Get-Content $ModelMetadataPath -Raw | ConvertFrom-Json).artifact_sha256
  if ($expected -notmatch '^[0-9a-f]{64}$') { throw 'Refused: the committed model metadata has no valid artifact_sha256.' }
  if ([string]$Manifest.model.sha256 -cne $expected) { throw 'Refused: the manifest model checksum does not match the committed metadata.' }
  if ($VerifyFile) {
    if (-not (Test-Path -LiteralPath $Manifest.model.path)) { throw "Refused: the model file is missing: $($Manifest.model.path)" }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $Manifest.model.path).Hash.ToLowerInvariant()
    if ($actual -cne $expected) { throw 'Refused: the model file checksum does not match the committed metadata.' }
  }
}

function New-SchedulerTargetJson {
  <# The --target document for `aws scheduler create-schedule`. Input is itself a JSON string;
     both levels are produced by ConvertTo-Json, never by hand-escaping. #>
  param([Parameter(Mandatory)][string]$InstanceId, [Parameter(Mandatory)][string]$RoleArn)
  if ($InstanceId -notmatch '^i-[0-9a-f]{8,17}$') { throw "Refused: '$InstanceId' is not an EC2 instance id." }
  if ($RoleArn -notmatch '^arn:aws:iam::\d{12}:role/datamind-demo-scheduler-role$') { throw "Refused: '$RoleArn' is not the datamind-demo-scheduler-role ARN." }
  $inputJson = [ordered]@{ InstanceIds = @($InstanceId) } | ConvertTo-Json -Depth 10 -Compress
  $target = [ordered]@{
    Arn         = $script:TerminateTargetArn
    RoleArn     = $RoleArn
    Input       = $inputJson
    RetryPolicy = [ordered]@{ MaximumEventAgeInSeconds = 86400; MaximumRetryAttempts = 185 }
  }
  return ($target | ConvertTo-Json -Depth 10 -Compress)
}

function New-ScheduleRequest {
  <# Every create-schedule argument, as data, so the plan, the call and the tests agree. #>
  param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][DateTimeOffset]$Deadline, [Parameter(Mandatory)][string]$InstanceId, [Parameter(Mandatory)][string]$RoleArn)
  return [pscustomobject]@{
    Name                       = $Name
    ScheduleExpression         = 'at(' + $Deadline.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss", [Globalization.CultureInfo]::InvariantCulture) + ')'
    ScheduleExpressionTimezone = 'UTC'
    # CLI shorthand, not JSON: Windows PowerShell 5.1 strips embedded double quotes from native arguments.
    FlexibleTimeWindow         = 'Mode=OFF'
    ActionAfterCompletion      = 'DELETE'
    State                      = 'ENABLED'
    Target                     = (New-SchedulerTargetJson -InstanceId $InstanceId -RoleArn $RoleArn)
  }
}

function Test-ScheduleMatches {
  <# Compares a get-schedule response with the request; returns a list of differences. #>
  param([Parameter(Mandatory)]$Actual, [Parameter(Mandatory)]$Request, [Parameter(Mandatory)][string]$InstanceId)
  $problems = @()
  $want = $Request.Target | ConvertFrom-Json
  if ($Actual.State -cne 'ENABLED') { $problems += "state is $($Actual.State)" }
  if ($Actual.ScheduleExpression -cne $Request.ScheduleExpression) { $problems += "expression is $($Actual.ScheduleExpression)" }
  if ($Actual.ScheduleExpressionTimezone -cne 'UTC') { $problems += "timezone is $($Actual.ScheduleExpressionTimezone)" }
  if ($Actual.FlexibleTimeWindow.Mode -cne 'OFF') { $problems += 'flexible time window is not OFF' }
  if ($Actual.ActionAfterCompletion -cne 'DELETE') { $problems += "action after completion is $($Actual.ActionAfterCompletion)" }
  if ($Actual.Target.Arn -cne $want.Arn) { $problems += "target is $($Actual.Target.Arn)" }
  if ($Actual.Target.RoleArn -cne $want.RoleArn) { $problems += "role is $($Actual.Target.RoleArn)" }
  try { $ids = @(($Actual.Target.Input | ConvertFrom-Json).InstanceIds) } catch { $ids = @() }
  if ($ids.Count -ne 1 -or $ids[0] -cne $InstanceId) { $problems += "input instance ids are [$($ids -join ',')]" }
  return , $problems
}

function Get-PartialCleanupText([string[]]$Created) {
  if (-not $Created -or $Created.Count -eq 0) { return 'Nothing was created.' }
  $lines = @('Created before the failure:') + ($Created | ForEach-Object { "  - $_" })
  $lines += 'Clean up (plan first, then -Execute):'
  $lines += '  powershell -ExecutionPolicy Bypass -File infra\aws\terminate-demo.ps1 -RemoveSupport'
  $lines += '  powershell -ExecutionPolicy Bypass -File infra\aws\terminate-demo.ps1 -RemoveSupport -Execute'
  return ($lines -join [Environment]::NewLine)
}

Export-ModuleMember -Function Format-AwsCommand, Assert-DemoRegion, Assert-DemoInstanceType, Assert-NotRoot, ConvertTo-UtcDeadline, Get-DemoCostEstimate, Assert-DemoCost, Assert-ReleaseManifest, New-SchedulerTargetJson, New-ScheduleRequest, Test-ScheduleMatches, Get-PartialCleanupText
