# Show the state of the local application: databases, Python MCP server, Node Host, Vite client.
#
#   powershell -ExecutionPolicy Bypass -File scripts\dev\status.ps1
#
# Exit code 0 when every service is ready, 1 otherwise. Prints no secret.
. (Join-Path $PSScriptRoot 'app-common.ps1')
$ok = $true
foreach ($db in @(@('postgresql', $PgPort), @('mongodb', $MongoPort))) {
    $open = Test-Port $db[1]
    if (-not $open) { $ok = $false }
    Write-Host ('{0,-10} port {1,-6} {2}' -f $db[0], $db[1], $(if ($open) { 'listening' } else { 'NOT LISTENING' }))
}
foreach ($s in Get-AppServices) {
    $owner = Get-PortOwner $s.Port
    $status = if ($owner) { Get-HttpStatus $s.Ready } else { 0 }
    $state = if (-not $owner) { 'NOT RUNNING' } elseif ($status -eq 200) { 'ready' } else { "NOT READY (HTTP $status)" }
    if ($state -ne 'ready') { $ok = $false }
    $who = if ($owner) { "pid $($owner.ProcessId) $($owner.Name)$(if (-not (Test-RepoProcess $owner)) { ' (not from this repository)' })" } else { '' }
    Write-Host ('{0,-10} port {1,-6} {2,-22} {3}' -f $s.Name, $s.Port, $state, $who)
}
Write-Host "logs: $AppLogDir"
if ($ok) { exit 0 } else { exit 1 }
