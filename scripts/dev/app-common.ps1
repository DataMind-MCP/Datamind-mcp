# Shared settings and helpers for the local application scripts (start.ps1, stop.ps1, status.ps1).
# Builds on scripts\dev-db\common.ps1 (repository root, .devtools folder, port helpers).
# Reads only non-secret keys (ports, URLs) from the env files; never prints a value of a secret.
. (Join-Path $PSScriptRoot '..\dev-db\common.ps1')
$ProgressPreference = 'SilentlyContinue'

$AppLogDir = Join-Path $LogDir 'app'
$RunDir = Join-Path $DevTools 'run'

function Get-DotEnvValue([string]$File, [string]$Key, [string]$Default) {
    if (-not (Test-Path $File)) { return $Default }
    $line = Get-Content $File | Where-Object { $_ -match "^\s*$Key\s*=" } | Select-Object -Last 1
    if (-not $line) { return $Default }
    $value = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
    if ($value) { return $value } else { return $Default }
}

function Get-UrlPort([string]$Url) {
    try { return ([Uri]$Url).Port } catch { return $null }
}

function Get-AppServices {
    $serverEnv = Join-Path $RepoRoot 'server\.env'
    $hostEnv = Join-Path $RepoRoot 'host\.env'
    $clientEnv = Join-Path $RepoRoot 'client\.env.local'
    $pyPort = [int](Get-DotEnvValue $serverEnv 'PORT' '8000')
    $hostPort = [int](Get-DotEnvValue $hostEnv 'PORT' '4000')
    $prefix = Get-DotEnvValue $hostEnv 'API_PREFIX' '/api/v1'
    $mcpUrl = Get-DotEnvValue $hostEnv 'FAST_MCP_SERVER_URL' (Get-DotEnvValue $hostEnv 'MCP_SERVER_URL' 'http://localhost:8000/mcp')
    $proxy = Get-DotEnvValue $clientEnv 'HOST_PROXY_TARGET' 'http://localhost:4000'
    @(
        [pscustomobject]@{
            Name = 'python'; Port = $pyPort; Dir = Join-Path $RepoRoot 'server'
            Command = "`"$Python`" main.py"; Ready = "http://127.0.0.1:$pyPort/health/ready"; TimeoutSeconds = 120
            Points = $null
        },
        [pscustomobject]@{
            Name = 'host'; Port = $hostPort; Dir = Join-Path $RepoRoot 'host'
            Command = 'npm run dev'; Ready = "http://127.0.0.1:$hostPort$prefix/health/ready"; TimeoutSeconds = 180
            Points = [pscustomobject]@{ Setting = 'FAST_MCP_SERVER_URL (host\.env)'; Port = (Get-UrlPort $mcpUrl); Target = 'python' }
        },
        [pscustomobject]@{
            Name = 'client'; Port = 5173; Dir = Join-Path $RepoRoot 'client'
            Command = 'npm run dev'; Ready = 'http://localhost:5173/'; TimeoutSeconds = 120
            Points = [pscustomobject]@{ Setting = 'HOST_PROXY_TARGET (client\.env.local, default http://localhost:4000)'; Port = (Get-UrlPort $proxy); Target = 'host' }
        }
    )
}

function Get-HttpStatus([string]$Url) {
    try { return [int](Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5).StatusCode }
    catch [System.Net.WebException] { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode } return 0 }
    catch { return 0 }
}

function Get-PortOwner([int]$Port) {
    $line = netstat -ano | Select-String "^\s*TCP\s+\S+:$Port\s+\S+\s+LISTENING\s+(\d+)" | Select-Object -First 1
    if (-not $line) { return $null }
    $owner = [int]$line.Matches[0].Groups[1].Value
    return Get-CimInstance Win32_Process -Filter "ProcessId=$owner" -ErrorAction SilentlyContinue
}

# True when the process or one of its parents (up to 4 levels) was started from this repository
# (its command line names the repository or this application's log folder).
function Test-RepoProcess($Process) {
    $p = $Process
    for ($i = 0; $i -lt 5 -and $p; $i++) {
        foreach ($marker in @($RepoRoot, $AppLogDir)) {
            if ($p.CommandLine -and $p.CommandLine.IndexOf($marker, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
        }
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue
    }
    return $false
}

# The top-most launcher of a service process that still belongs to this repository (cmd, npm/node or
# python above the listening process), so stopping it also stops watchers such as `tsx watch` that
# would otherwise restart the server. Climbing stops at the first process that is not ours.
function Get-ServiceLauncher($Process) {
    $top = $Process
    for ($i = 0; $i -lt 6; $i++) {
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($top.ParentProcessId)" -ErrorAction SilentlyContinue
        if (-not $parent -or $parent.Name -notin @('cmd.exe', 'node.exe', 'python.exe')) { break }
        if (-not (Test-RepoProcess $parent) -or -not $parent.CommandLine) { break }
        $own = $false
        foreach ($marker in @($RepoRoot, $AppLogDir)) {
            if ($parent.CommandLine.IndexOf($marker, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $own = $true }
        }
        if (-not $own -and $parent.CommandLine -notmatch 'npm-cli\.js"?\s+run\s+dev') { break }
        $top = $parent
    }
    return $top
}

function Get-PidFile([string]$Name) { Join-Path $RunDir "$Name.json" }

function Read-PidRecord([string]$Name) {
    $f = Get-PidFile $Name
    if (Test-Path $f) { return Get-Content $f -Raw | ConvertFrom-Json }
    return $null
}

function Stop-Tree([int]$ProcessId) {
    $ErrorActionPreference = 'Continue'
    & taskkill.exe /PID $ProcessId /T /F *> $null
}
