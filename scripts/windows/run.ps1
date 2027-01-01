# Runs uxie and starts it again if it exits with an error (the boot path exits 1 on a crash or
# when Discord is unreachable, expecting its supervisor to restart it). A clean exit stops the loop.
# Started at logon by the task that install.ps1 registers.
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$logDir = Join-Path $env:LOCALAPPDATA 'uxie'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'uxie.log'
Set-Location $repo
$wait = 30
do {
  $started = Get-Date
  # cmd does the redirect: PowerShell 5.1 turns a program's stderr into error records.
  cmd /c "bun run `"$repo\src\index.ts`" >> `"$log`" 2>&1"
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    # Wait longer after each quick failure, up to 10 minutes: Discord resets the token of a bot
    # that logs in more than 1000 times a day.
    if (((Get-Date) - $started).TotalMinutes -gt 10) { $wait = 30 }
    Start-Sleep -Seconds $wait
    $wait = [Math]::Min($wait * 2, 600)
  }
} while ($code -ne 0)
