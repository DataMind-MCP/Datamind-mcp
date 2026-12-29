# Shared settings and helpers for the local development databases (P3-01).
# Dot-source this file from the other scripts; it does nothing on its own.
#
# Binaries, data, logs and generated passwords all live in the devtools folder,
# outside the repository. Default: the .devtools folder next to the repository
# (for example E:\MCP-FYP\.devtools). Override with $env:DATAMIND_DEVTOOLS.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if ($env:DATAMIND_DEVTOOLS) {
    $DevTools = [IO.Path]::GetFullPath($env:DATAMIND_DEVTOOLS)
} else {
    $DevTools = [IO.Path]::GetFullPath((Join-Path (Split-Path $RepoRoot -Parent) '.devtools'))
}
if ($DevTools.TrimEnd('\').StartsWith($RepoRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "The devtools folder ($DevTools) is inside the repository. Choose a folder outside it."
}

$PgBin        = Join-Path $DevTools 'pgsql\bin'
$MongoBin     = Join-Path $DevTools 'mongodb\bin'
$PgData       = Join-Path $DevTools 'data\pg16'
$MongoData    = Join-Path $DevTools 'data\mongodb'
$MongoConf    = Join-Path $DevTools 'data\mongod.conf'
$LogDir       = Join-Path $DevTools 'logs'
$SecretDir    = Join-Path $DevTools 'secrets'
$SecretFile   = Join-Path $SecretDir 'dev-db.env'
$PgLog        = Join-Path $LogDir 'postgresql.log'
$MongoLog     = Join-Path $LogDir 'mongod.log'
$PgPort       = 5432
$MongoPort    = 27017
$Python       = Join-Path $RepoRoot 'server\.venv\Scripts\python.exe'
$Provision    = Join-Path $PSScriptRoot 'provision.py'

$PgCtl  = Join-Path $PgBin 'pg_ctl.exe'
$InitDb = Join-Path $PgBin 'initdb.exe'
$PgReady = Join-Path $PgBin 'pg_isready.exe'
$Mongod = Join-Path $MongoBin 'mongod.exe'

function Assert-Tools {
    foreach ($tool in @($PgCtl, $InitDb, $PgReady, $Mongod)) {
        if (-not (Test-Path $tool)) { throw "Missing $tool. See docs/data/local-setup.md (Install)." }
    }
    if (-not (Test-Path $Python)) {
        throw "Missing $Python. Create the server virtual environment first (server/README.md)."
    }
}

function Assert-Initialised {
    Assert-Tools
    if (-not (Test-Path (Join-Path $PgData 'PG_VERSION')) -or -not (Test-Path $MongoConf)) {
        throw 'The databases are not initialised. Run scripts/dev-db/init.ps1 once.'
    }
}

function Test-Port([int]$Port) {
    $client = New-Object Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync('127.0.0.1', $Port)
        return ($task.Wait(500) -and $client.Connected)
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Wait-Port([int]$Port, [bool]$Open, [int]$Seconds = 30) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if ((Test-Port $Port) -eq $Open) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Test-PgRunning {
    # Windows PowerShell 5.1 turns redirected stderr into errors; keep them non-fatal here.
    $ErrorActionPreference = 'Continue'
    & $PgCtl status -D $PgData *> $null
    return ($LASTEXITCODE -eq 0)
}

function Invoke-Provision([string]$Command) {
    $env:DM_DEVTOOLS = $DevTools
    $env:DM_PG_PORT = "$PgPort"
    $env:DM_MONGO_PORT = "$MongoPort"
    & $Python $Provision $Command
    if ($LASTEXITCODE -ne 0) { throw "provision.py $Command failed (exit $LASTEXITCODE)." }
}

function Read-DevSecret([string]$Key) {
    foreach ($line in Get-Content -LiteralPath $SecretFile -Encoding utf8) {
        if ($line.StartsWith("$Key=")) { return $line.Substring($Key.Length + 1) }
    }
    throw "Key $Key is missing from the secrets file."
}
