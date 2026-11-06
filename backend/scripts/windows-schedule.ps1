# Registers two daily Windows scheduled tasks for the ERP (run once, as the Windows user that runs the ERP):
#   PanelingERP-Backup      23:00  → npm run db:backup   (backend/backups/*.sql.gz, keeps 30)
#   PanelingERP-StockCheck  23:30  → npm run stock:check (writes backend/logs/stock-check.log)
# Usage (PowerShell, from the backend folder):  .\scripts\windows-schedule.ps1
# Remove later with: Unregister-ScheduledTask -TaskName PanelingERP-Backup, PanelingERP-StockCheck

$backend = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd).Source
New-Item -ItemType Directory -Force (Join-Path $backend 'logs') | Out-Null

$backup = New-ScheduledTaskAction -Execute $npm -Argument 'run db:backup' -WorkingDirectory $backend
$check  = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$npm`" run stock:check >> logs\stock-check.log 2>&1" -WorkingDirectory $backend

Register-ScheduledTask -TaskName 'PanelingERP-Backup' -Action $backup -Trigger (New-ScheduledTaskTrigger -Daily -At 23:00) -Description 'Daily ERP database backup' -Force | Out-Null
Register-ScheduledTask -TaskName 'PanelingERP-StockCheck' -Action $check -Trigger (New-ScheduledTaskTrigger -Daily -At 23:30) -Description 'Daily ERP stock/ledger consistency check' -Force | Out-Null
Write-Host 'Registered: PanelingERP-Backup (23:00) and PanelingERP-StockCheck (23:30). Check Task Scheduler > Task Scheduler Library.'
