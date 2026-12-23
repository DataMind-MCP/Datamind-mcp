# Report whether the local databases are running and accept the configured
# credentials (P3-01). Add -Verify to re-run the security checks.
#
#   powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 [-Verify]

param([switch]$Verify)
. "$PSScriptRoot\common.ps1"
Assert-Initialised

& $PgReady -h 127.0.0.1 -p $PgPort -t 3
$pgUp = ($LASTEXITCODE -eq 0)
$mongoUp = Test-Port $MongoPort
Write-Host "mongodb: $(if ($mongoUp) { "port $MongoPort open" } else { 'not running' })"

if ($pgUp -and $mongoUp) {
    Invoke-Provision 'ping'
    if ($Verify) { Invoke-Provision 'verify' }
} else {
    Write-Host 'status: start the servers with scripts\dev-db\start.ps1'
    exit 1
}
