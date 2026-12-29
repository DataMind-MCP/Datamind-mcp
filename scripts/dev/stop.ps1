# Stop the local application started by scripts\dev\start.ps1 (client, Host, Python server, in that order).
#
#   powershell -ExecutionPolicy Bypass -File scripts\dev\stop.ps1 [-IncludeDatabases]
#
# Stops the recorded process trees, then any process still listening on a service port that was
# started from this repository (for example one started by hand). Processes of other programs are
# never stopped. -IncludeDatabases also runs scripts\dev-db\stop.ps1.
param([switch]$IncludeDatabases)
. (Join-Path $PSScriptRoot 'app-common.ps1')

$services = Get-AppServices
[array]::Reverse($services)
foreach ($s in $services) {
    $record = Read-PidRecord $s.Name
    if ($record -and (Get-Process -Id $record.pid -ErrorAction SilentlyContinue)) {
        Stop-Tree $record.pid
        Write-Host "$($s.Name): stopped recorded process tree (pid $($record.pid))"
    }
    Remove-Item (Get-PidFile $s.Name) -ErrorAction SilentlyContinue
    $owner = Get-PortOwner $s.Port
    if ($owner) {
        if (Test-RepoProcess $owner) {
            Stop-Tree $owner.ProcessId
            Write-Host "$($s.Name): stopped pid $($owner.ProcessId) listening on port $($s.Port)"
        } else {
            Write-Warning "$($s.Name): port $($s.Port) is held by pid $($owner.ProcessId) ($($owner.Name)), which is not part of this repository; left running."
        }
    }
    if (-not (Wait-Port $s.Port $false 15)) { Write-Warning "$($s.Name): port $($s.Port) is still open." }
    else { Write-Host "$($s.Name): port $($s.Port) closed" }
}
if ($IncludeDatabases) { & (Join-Path $PSScriptRoot '..\dev-db\stop.ps1') }
