# Stop the local PostgreSQL and MongoDB servers cleanly (P3-01).
#
#   powershell -ExecutionPolicy Bypass -File scripts\dev-db\stop.ps1

. "$PSScriptRoot\common.ps1"
Assert-Initialised
$failed = $false

if (Test-Port $MongoPort) {
    # The shutdown command lets MongoDB flush and close its files (no process kill).
    Invoke-Provision 'mongo-shutdown'
    if (Wait-Port $MongoPort $false 60) {
        Write-Host 'mongodb: stopped'
    } else {
        Write-Warning "mongodb: still running after 60 seconds. See $MongoLog."
        $failed = $true
    }
} else {
    Write-Host 'mongodb: not running'
}

if (Test-PgRunning) {
    & $PgCtl stop -D $PgData -m fast -w -t 60 -s
    if ($LASTEXITCODE -eq 0) {
        Write-Host 'postgresql: stopped'
    } else {
        Write-Warning "postgresql: pg_ctl stop failed. See $PgLog."
        $failed = $true
    }
} else {
    Write-Host 'postgresql: not running'
}

if ($failed) { exit 1 }
