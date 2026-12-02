#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Registra (o actualiza) la tarea programada diaria que corre backup-db.ps1 como SYSTEM.

.DESCRIPTION
  Antes de instalarla, darle permisos a SYSTEM en SQL Server con backup-permissions.sql.
  Ver docs/BACKUP.md.

.EXAMPLE
  .\install-backup-task.ps1 -Time 05:00 -RcloneRemote "b2mu:mucampana-db-backups/db" -WebhookUrl "https://discord.com/api/webhooks/..."
#>
[CmdletBinding()]
param(
  [string]$Time = '05:00',
  [string]$Server = 'localhost',
  [string]$Database = 'MuOnline99b',
  [string]$Destination = 'C:\Backups\MuOnline',
  [int]$RetentionDays = 14,
  [string]$RcloneRemote = '',
  [string]$RcloneExe = 'C:\rclone\rclone.exe',
  [string]$RcloneConfig = 'C:\Backups\rclone\rclone.conf',
  [string]$OffsiteDir = '',
  [int]$OffsiteRetentionDays = 30,
  [string]$WebhookUrl = '',
  [switch]$TrustServerCertificate,
  [string]$TaskName = 'MU - Backup base de datos'
)

$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'backup-db.ps1'
if (-not (Test-Path $script)) { throw "No se encontro $script" }

$taskArgs = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$script`"",
  '-Server', "`"$Server`"",
  '-Database', "`"$Database`"",
  '-Destination', "`"$Destination`"",
  '-RetentionDays', $RetentionDays,
  '-OffsiteRetentionDays', $OffsiteRetentionDays
)
if ($RcloneRemote) {
  $taskArgs += @('-RcloneRemote', "`"$RcloneRemote`"", '-RcloneExe', "`"$RcloneExe`"", '-RcloneConfig', "`"$RcloneConfig`"")
}
if ($OffsiteDir) { $taskArgs += @('-OffsiteDir', "`"$OffsiteDir`"") }
if ($WebhookUrl) { $taskArgs += @('-WebhookUrl', "`"$WebhookUrl`"") }
if ($TrustServerCertificate) { $taskArgs += '-TrustServerCertificate' }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($taskArgs -join ' ')
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) `
  -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 15)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal `
  -Settings $settings -Description 'Backup diario de la base del MU (ops/backup/backup-db.ps1)' -Force | Out-Null

Write-Host "Tarea '$TaskName' registrada: todos los dias a las $Time."
Write-Host "Probala ahora con:  Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "Y revisa:           $Destination\backup.log"
