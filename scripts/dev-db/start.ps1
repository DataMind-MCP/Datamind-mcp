# Start the local PostgreSQL and MongoDB servers (P3-01). Both listen on
# 127.0.0.1 only and require a password.
#
#   powershell -ExecutionPolicy Bypass -File scripts\dev-db\start.ps1

. "$PSScriptRoot\common.ps1"
Assert-Initialised
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

if (Test-PgRunning) {
    Write-Host "postgresql: already running on port $PgPort"
} else {
    if (Test-Port $PgPort) { throw "Port $PgPort is used by another program. Stop it, then retry." }
    # Started through Start-Process so the server does not hold this console's handles.
    $p = Start-Process -FilePath $PgCtl -ArgumentList @('start', '-D', "`"$PgData`"", '-l', "`"$PgLog`"", '-w', '-t', '60', '-s') -WindowStyle Hidden -PassThru
    $null = $p.Handle  # keeps the exit code readable after exit
    $p.WaitForExit()  # waits for pg_ctl only, not for the server it starts
    if ($p.ExitCode -ne 0 -or -not (Wait-Port $PgPort $true 30)) { throw "PostgreSQL did not start. See $PgLog." }
    Write-Host "postgresql: started on port $PgPort (log: $PgLog)"
}

if (Test-Port $MongoPort) {
    Write-Host "mongodb: port $MongoPort is already open (assumed to be this server; check with status.ps1)"
} else {
    Start-Process -FilePath $Mongod -ArgumentList @('--config', "`"$MongoConf`"") -WindowStyle Hidden | Out-Null
    if (-not (Wait-Port $MongoPort $true 60)) { throw "MongoDB did not start. See $MongoLog." }
    Write-Host "mongodb: started on port $MongoPort (log: $MongoLog)"
}
