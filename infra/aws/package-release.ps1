<#
.SYNOPSIS
  Build the release bundle and locate the churn model file for the supervisor demo.
  Local and read-only: it calls no AWS API and changes nothing in the repository.

.DESCRIPTION
  1. Resolves the Git ref to deploy (default origin/develop) and writes
     `git archive` of exactly that commit to a .tar.gz. Only tracked files are included,
     so no .env file, no ignored dataset, no model binary and no editor metadata can be in it.
  2. Locates the churn model file in the ignored folder server\.artifacts and verifies its
     SHA-256 against the `artifact_sha256` committed in server\models\churn\<version>.json.
     The binary is never added to Git or to the bundle; it travels separately.
  3. Writes release-manifest.json (paths, checksums, commit) for new-demo-environment.ps1.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File infra\aws\package-release.ps1
#>
[CmdletBinding()]
param(
  [string]$Ref = 'origin/develop',
  [string]$ModelVersion = 'churn-rf-ds-6f4f387c9517-v1',
  [string]$OutDir = (Join-Path $env:TEMP 'datamind-release'),
  [switch]$SkipFetch
)

$ErrorActionPreference = 'Stop'
$repo = (git rev-parse --show-toplevel).Trim()
if (-not $repo) { throw 'Run this from inside the Datamind-mcp repository.' }
Set-Location $repo

if (-not $SkipFetch) { git fetch origin --prune | Out-Null }
$commit = (git rev-parse --verify "$Ref^{commit}").Trim()
if (-not $commit) { throw "Cannot resolve $Ref" }
if ($Ref -match '(^|/)main$') { throw 'Refusing to package main: the demo deploys develop.' }
$short = $commit.Substring(0, 7)

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$bundle = Join-Path $OutDir "datamind-release-$short.tar.gz"
git archive --format=tar.gz --output="$bundle" $commit
if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
$bundleSha = (Get-FileHash -Algorithm SHA256 -Path $bundle).Hash.ToLower()
Write-Host ("bundle   : {0} ({1:N1} MB)" -f $bundle, ((Get-Item $bundle).Length / 1MB))
Write-Host "commit   : $commit ($Ref)"
Write-Host "sha256   : $bundleSha"

# The bundle must not contain anything that looks like a secret or a local-only file.
$names = tar -tzf $bundle
$forbidden = $names | Where-Object { $_ -match '(^|/)\.env(\.|$)' -and $_ -notmatch '\.example$' -or $_ -match '\.joblib$' -or $_ -match '(^|/)\.vscode/' -or $_ -match '^server/data/generated/' -or $_ -match '\.pem$' }
if ($forbidden) { throw ("The bundle contains files that must not be deployed: " + ($forbidden -join ', ')) }
Write-Host 'contents : no .env, .joblib, .pem, .vscode or generated dataset files'

# Churn model: verify against the committed checksum.
$metadataPath = Join-Path $repo "server\models\churn\$ModelVersion.json"
$modelPath = Join-Path $repo "server\.artifacts\churn\$ModelVersion\model.joblib"
$model = $null
if (-not (Test-Path $metadataPath)) { throw "Model metadata not found: $metadataPath" }
$expected = (Get-Content $metadataPath -Raw | ConvertFrom-Json).artifact_sha256
if (Test-Path $modelPath) {
  $actual = (Get-FileHash -Algorithm SHA256 -Path $modelPath).Hash.ToLower()
  if ($actual -ne $expected) { throw "Model checksum mismatch: expected $($expected.Substring(0,12))..., found $($actual.Substring(0,12))..." }
  $model = [ordered]@{ path = $modelPath; sha256 = $actual; version = $ModelVersion }
  Write-Host "model    : $ModelVersion verified against the committed checksum ($($actual.Substring(0,12))...)"
} else {
  Write-Warning "Model file not found at $modelPath. The demo can run without it (churn then uses the rule engine) but the churn model will not be live."
}

$manifest = [ordered]@{
  createdUtc = (Get-Date).ToUniversalTime().ToString('o')
  ref        = $Ref
  commit     = $commit
  bundle     = [ordered]@{ path = $bundle; sha256 = $bundleSha; key = "releases/datamind-release-$short.tar.gz" }
  model      = $model
}
$manifestPath = Join-Path $OutDir 'release-manifest.json'
$manifest | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $manifestPath
Write-Host "manifest : $manifestPath"
