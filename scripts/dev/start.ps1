# Start the complete local application in dependency order and wait for each part to be ready:
#   PostgreSQL and MongoDB (scripts\dev-db\start.ps1) -> Python MCP server -> Node Host -> Vite client.
#
#   powershell -ExecutionPolicy Bypass -File scripts\dev\start.ps1
#
# Each service is started as an independent background process (it keeps running when this console
# or the IDE terminal closes), writes to .devtools\logs\app\<service>.log and is recorded in
# .devtools\run\<service>.json. A service that already answers on its port is left running; a port
# held by another program stops the script. Stop everything with scripts\dev\stop.ps1.
#
# -AcceptanceLimits raises the login, refresh and per-user request limits for this Host process only
# (RATE_LIMIT_AUTH_MAX=200, RATE_LIMIT_REFRESH_MAX=300, RATE_LIMIT_USER_ADMIN_MAX=60,
# RATE_LIMIT_USER_ANALYST_MAX=60), for automated multi-role browser runs from one IP, where every full
# page load refreshes the in-memory access token. host\.env is not changed.
param([switch]$AcceptanceLimits)
. (Join-Path $PSScriptRoot 'app-common.ps1')
New-Item -ItemType Directory -Force -Path $AppLogDir, $RunDir | Out-Null

# 1. Databases.
& (Join-Path $PSScriptRoot '..\dev-db\start.ps1')

$services = Get-AppServices

# 2. Configuration consistency: each service must point at the port its dependency listens on.
foreach ($s in $services) {
    if (-not $s.Points) { continue }
    $target = $services | Where-Object Name -eq $s.Points.Target
    if ($s.Points.Port -ne $target.Port) {
        throw "$($s.Name): $($s.Points.Setting) uses port $($s.Points.Port), but $($target.Name) listens on $($target.Port). Fix the setting, then retry."
    }
}
if (-not (Get-DotEnvValue (Join-Path $RepoRoot 'server\.env') 'CHURN_MODEL_VERSION' '')) {
    Write-Warning 'server\.env has no CHURN_MODEL_VERSION: predict_churn is not offered and the churn model shows as not trained (see README section 15).'
}

# 3. Python, Host and client, each only after the previous one is ready.
foreach ($s in $services) {
    $owner = Get-PortOwner $s.Port
    if ($owner) {
        if ((Test-RepoProcess $owner) -and ((Get-HttpStatus $s.Ready) -eq 200)) {
            Write-Host "$($s.Name): already running on port $($s.Port) (pid $($owner.ProcessId))"
            continue
        }
        throw "$($s.Name): port $($s.Port) is held by pid $($owner.ProcessId) ($($owner.Name)) that is not a ready DataMind $($s.Name). Run scripts\dev\stop.ps1 or free the port, then retry."
    }
    $log = Join-Path $AppLogDir "$($s.Name).log"
    Add-Content -Path $log -Value "===== $(Get-Date -Format s) start: $($s.Command) (in $($s.Dir))"
    $command = $s.Command
    if ($AcceptanceLimits -and $s.Name -eq 'host') {
        # Process environment wins over host\.env (dotenv does not override existing variables).
        $command = "set RATE_LIMIT_AUTH_MAX=200&& set RATE_LIMIT_REFRESH_MAX=300&& set RATE_LIMIT_USER_ADMIN_MAX=60&& set RATE_LIMIT_USER_ANALYST_MAX=60&& $command"
        Write-Host 'host: acceptance rate limits for this process only'
    }
    # cd /d names the service folder in the command line, so stop.ps1 and status.ps1 can tell it is ours.
    $commandLine = "cmd.exe /d /c `"cd /d `"$($s.Dir)`" && $command 1>>`"$log`" 2>&1`""
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = $commandLine; CurrentDirectory = $s.Dir; ProcessStartupInformation = $startup
    }
    if ($created.ReturnValue -ne 0) { throw "$($s.Name): could not start (Win32_Process.Create returned $($created.ReturnValue))." }
    [pscustomobject]@{ pid = [int]$created.ProcessId; port = $s.Port; log = $log; started = (Get-Date -Format s); commandLine = $commandLine } |
        ConvertTo-Json | Set-Content -Path (Get-PidFile $s.Name) -Encoding ascii
    Write-Host "$($s.Name): starting (pid $($created.ProcessId), log $log)"
    $deadline = (Get-Date).AddSeconds($s.TimeoutSeconds)
    $status = 0
    while ((Get-Date) -lt $deadline) {
        $status = Get-HttpStatus $s.Ready
        if ($status -eq 200) { break }
        if (-not (Get-Process -Id $created.ProcessId -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Seconds 2
    }
    if ($status -ne 200) {
        Write-Host "---- last lines of $log"
        Get-Content $log -Tail 15 | ForEach-Object { Write-Host $_ }
        throw "$($s.Name): not ready at $($s.Ready) (last status $status). See $log."
    }
    Write-Host "$($s.Name): ready on port $($s.Port)"
}
Write-Host ''
Write-Host 'DataMind is running: open http://localhost:5173  (stop with scripts\dev\stop.ps1, check with scripts\dev\status.ps1)'
