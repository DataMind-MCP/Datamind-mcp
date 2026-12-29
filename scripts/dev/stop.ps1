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
    if ($record) {
        $recorded = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$record.pid)" -ErrorAction SilentlyContinue
        # A recorded pid can be reused by an unrelated program after a reboot: stop it only if it is still
        # the recorded launcher (same command line) or another process started from this repository.
        $recordedLine = if ($record.PSObject.Properties['commandLine']) { [string]$record.commandLine } else { '' }
        $sameLauncher = $recorded -and $recordedLine -and ($recorded.CommandLine -eq $recordedLine)
        if ($recorded -and ($sameLauncher -or (Test-RepoProcess $recorded))) {
            Stop-Tree $record.pid
            Write-Host "$($s.Name): stopped recorded process tree (pid $($record.pid))"
        } elseif ($recorded) {
            Write-Warning "$($s.Name): recorded pid $($record.pid) now belongs to $($recorded.Name), not to this repository; left running."
        }
    }
    Remove-Item (Get-PidFile $s.Name) -ErrorAction SilentlyContinue
    $owner = Get-PortOwner $s.Port
    if ($owner) {
        if (Test-RepoProcess $owner) {
            $top = Get-ServiceLauncher $owner
            Stop-Tree $top.ProcessId
            Write-Host "$($s.Name): stopped pid $($top.ProcessId) and its children (port $($s.Port) was held by pid $($owner.ProcessId))"
        } else {
            Write-Warning "$($s.Name): port $($s.Port) is held by pid $($owner.ProcessId) ($($owner.Name)), which is not part of this repository; left running."
        }
    }
    if (-not (Wait-Port $s.Port $false 15)) { Write-Warning "$($s.Name): port $($s.Port) is still open." }
    else { Write-Host "$($s.Name): port $($s.Port) closed" }
}
if ($IncludeDatabases) { & (Join-Path $PSScriptRoot '..\dev-db\stop.ps1') }
