# Registers the "uxie" logon task and (re)starts the bot. Run it again after pulling changes.
# Pass -Remove to stop the bot and delete the task.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path

# Stopping the task leaves its bun process running, so end that too.
if (Get-ScheduledTask -TaskName 'uxie' -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName 'uxie' }
Get-CimInstance Win32_Process -Filter "Name = 'bun.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$repo\src\index.ts") } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($Remove) {
  Unregister-ScheduledTask -TaskName 'uxie' -Confirm:$false -ErrorAction SilentlyContinue
  return
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $repo `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\run.ps1`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'uxie' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName 'uxie'
