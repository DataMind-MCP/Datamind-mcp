# Full local stack smoke run (P7-01): databases, Python MCP server, Node Host, React client.
#
#   powershell -ExecutionPolicy Bypass -File scripts\smoke\full-stack.ps1 [-PythonUrl http://localhost:8000]
#       [-HostUrl http://localhost:4000] [-ClientUrl http://localhost:5173] [-Output docs\evaluation\<file>.md]
#
# Start the stack first (README section 15): scripts\dev-db\start.ps1, the Python server, the Host and
# `npm run dev` in client\. The seed password for smoke:dev comes from SMOKE_PASSWORD or from
# <DM_DEVTOOLS>\secrets\host-seed.env (default: the .devtools folder next to the repository). No password,
# token or connection string is printed or written. Exit code 1 when any step fails.
param(
  [string]$PythonUrl = 'http://localhost:8000',
  [string]$HostUrl = 'http://localhost:4000',
  [string]$ClientUrl = 'http://localhost:5173',
  [string]$Email = 'analyst@datamind.com',
  [string]$Output = ''
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$results = New-Object System.Collections.Generic.List[object]

function Add-Result([string]$Tier, [string]$Step, [bool]$Ok, [string]$Detail) {
  $results.Add([pscustomobject]@{ Tier = $Tier; Step = $Step; Ok = $Ok; Detail = $Detail })
  $mark = if ($Ok) { 'PASS' } else { 'FAIL' }
  Write-Output ('{0}  {1,-8} {2,-26} {3}' -f $mark, $Tier, $Step, $Detail)
}

function Test-Port([string]$HostName, [int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try { return $client.ConnectAsync($HostName, $Port).Wait(3000) -and $client.Connected } catch { return $false } finally { $client.Dispose() }
}

function Get-Http([string]$Url) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 15
    return [pscustomobject]@{ Status = [int]$r.StatusCode; Body = [string]$r.Content }
  } catch [System.Net.WebException] {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { return [pscustomobject]@{ Status = 0; Body = $_.Exception.Message } }
    $body = (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
    return [pscustomobject]@{ Status = [int]$resp.StatusCode; Body = $body }
  }
}

$started = Get-Date
$commit = (git -C $Repo rev-parse --short HEAD).Trim()
$branch = (git -C $Repo branch --show-current).Trim()
$dirty = @(git -C $Repo status --porcelain --untracked-files=no).Count
Add-Result 'repo' 'checkout' ($dirty -eq 0) ("$branch at $commit; tracked changes: $dirty")
$nodeVersion = (node -v).Trim()
$pythonExe = Join-Path $Repo 'server\.venv\Scripts\python.exe'
$pythonVersion = if (Test-Path $pythonExe) { (& $pythonExe -V).Trim() } else { 'server venv missing' }

# 1. Databases (local portable servers on loopback).
Add-Result 'database' 'postgresql :5432' (Test-Port '127.0.0.1' 5432) 'TCP connect'
Add-Result 'database' 'mongodb :27017' (Test-Port '127.0.0.1' 27017) 'TCP connect'

# 2. Python MCP server.
$h = Get-Http "$PythonUrl/health"
Add-Result 'python' 'GET /health' ($h.Status -eq 200) "HTTP $($h.Status)"
$ready = Get-Http "$PythonUrl/health/ready"
$readyDetail = "HTTP $($ready.Status)"
try {
  $doc = $ready.Body | ConvertFrom-Json
  $parts = @()
  foreach ($p in $doc.PSObject.Properties) {
    if ($p.Value -is [psobject] -and $p.Value.PSObject.Properties['status']) { $parts += "$($p.Name)=$($p.Value.status)" }
    elseif ($p.Value -is [psobject]) { foreach ($q in $p.Value.PSObject.Properties) { if ($q.Value -is [psobject] -and $q.Value.PSObject.Properties['status']) { $parts += "$($q.Name)=$($q.Value.status)" } } }
  }
  if ($parts.Count) { $readyDetail += '; ' + ($parts -join ', ') }
} catch { }
Add-Result 'python' 'GET /health/ready' ($ready.Status -eq 200) $readyDetail

Push-Location (Join-Path $Repo 'host')
try {
  $verify = cmd /c "npm run --silent contract:verify -- --url $PythonUrl/mcp 2>&1"
  $summary = ($verify | Select-String -Pattern '^Summary:' | Select-Object -Last 1)
  $summaryText = if ($summary) { $summary.Line } else { 'no summary line' }
  Add-Result 'python' 'MCP contract:verify' ($LASTEXITCODE -eq 0) $summaryText
} finally { Pop-Location }

# 3. Node Host.
$live = Get-Http "$HostUrl/api/v1/health/live"
Add-Result 'host' 'GET /health/live' ($live.Status -eq 200) "HTTP $($live.Status)"
$hostReady = Get-Http "$HostUrl/api/v1/health/ready"
Add-Result 'host' 'GET /health/ready' ($hostReady.Status -eq 200) "HTTP $($hostReady.Status)"

$password = $env:SMOKE_PASSWORD
if (-not $password) {
  $devtools = if ($env:DM_DEVTOOLS) { $env:DM_DEVTOOLS } else { Join-Path (Split-Path $Repo -Parent) '.devtools' }
  $seedFile = Join-Path $devtools 'secrets\host-seed.env'
  $key = switch ($Email) { 'admin@datamind.com' { 'SEED_ADMIN_PASSWORD' } 'viewer@datamind.com' { 'SEED_VIEWER_PASSWORD' } default { 'SEED_ANALYST_PASSWORD' } }
  if (Test-Path $seedFile) {
    $line = Get-Content $seedFile | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
    if ($line) { $password = $line.Substring($key.Length + 1).Trim() }
  }
}
if (-not $password) {
  Add-Result 'host' 'smoke:dev' $false 'no SMOKE_PASSWORD and no seed file'
} else {
  Push-Location (Join-Path $Repo 'host')
  try {
    $env:SMOKE_BASE_URL = "$HostUrl/api/v1"; $env:SMOKE_EMAIL = $Email; $env:SMOKE_PASSWORD = $password
    $smoke = cmd /c "npm run --silent smoke:dev 2>&1"
    $smokeExit = $LASTEXITCODE
  } finally {
    Remove-Item Env:SMOKE_PASSWORD -ErrorAction SilentlyContinue
    Pop-Location
  }
  $password = $null
  foreach ($s in ($smoke | Select-String -Pattern '^(PASS|FAIL)\s')) {
    $m = [regex]::Match($s.Line, '^(PASS|FAIL)\s+(\S+)\s*(.*)$')
    Add-Result 'host' ("smoke:dev " + $m.Groups[2].Value) ($m.Groups[1].Value -eq 'PASS') $m.Groups[3].Value.Trim()
  }
  Add-Result 'host' 'smoke:dev exit' ($smokeExit -eq 0) "exit $smokeExit"
}

# 4. React client (Vite dev server) and its same-origin /api proxy to the Host.
$page = Get-Http "$ClientUrl/"
Add-Result 'client' 'GET /' (($page.Status -eq 200) -and ($page.Body -match 'id="root"')) "HTTP $($page.Status)"
$proxied = Get-Http "$ClientUrl/api/v1/health/ready"
Add-Result 'client' 'GET /api/v1/health/ready' ($proxied.Status -eq 200) "HTTP $($proxied.Status) through the dev proxy"

$failed = @($results | Where-Object { -not $_.Ok }).Count
$elapsed = [int]((Get-Date) - $started).TotalSeconds
Write-Output ("Summary: {0} passed, {1} failed in {2} s" -f ($results.Count - $failed), $failed, $elapsed)

if ($Output) {
  $outPath = if ([IO.Path]::IsPathRooted($Output)) { $Output } else { Join-Path $Repo $Output }
  $md = New-Object System.Text.StringBuilder
  [void]$md.AppendLine('# Full local stack smoke run (P7-01)')
  [void]$md.AppendLine('')
  [void]$md.AppendLine("Generated by ``scripts/smoke/full-stack.ps1`` on $($started.ToString('yyyy-MM-dd HH:mm:ss zzz')).")
  [void]$md.AppendLine('')
  [void]$md.AppendLine("- Checkout: ``$branch`` at ``$commit`` (tracked changes: $dirty)")
  [void]$md.AppendLine("- Runtimes: Node $nodeVersion; $pythonVersion")
  [void]$md.AppendLine("- Endpoints: Python $PythonUrl, Host $HostUrl, client $ClientUrl; smoke account $Email")
  [void]$md.AppendLine("- Result: $($results.Count - $failed) passed, $failed failed in $elapsed s")
  [void]$md.AppendLine('')
  [void]$md.AppendLine('| Result | Tier | Step | Detail |')
  [void]$md.AppendLine('|---|---|---|---|')
  foreach ($r in $results) {
    $detail = ($r.Detail -replace '\|', '/')
    [void]$md.AppendLine("| $(if ($r.Ok) { 'PASS' } else { 'FAIL' }) | $($r.Tier) | $($r.Step) | $detail |")
  }
  New-Item -ItemType Directory -Force -Path (Split-Path $outPath -Parent) | Out-Null
  [IO.File]::WriteAllText($outPath, $md.ToString().Replace("`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "Wrote $Output"
}
if ($failed -gt 0) { exit 1 }
exit 0
