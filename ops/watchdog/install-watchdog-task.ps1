#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Registra la tarea que corre mu-watchdog.ps1 cada 1 minuto en la sesion del usuario actual.

.DESCRIPTION
  La tarea corre como el usuario que ejecuta este script y SOLO mientras tiene la
  sesion iniciada: asi los servidores reabiertos se ven en su escritorio, igual que
  al abrirlos con StartUp. Por RDP, cerrar la ventana (desconectar), NO "Cerrar sesion".

  Ademas desactiva el cartel "X dejo de funcionar" de Windows: con ese cartel abierto
  el proceso caido sigue existiendo y el watchdog no se entera de que se cayo.
  Ver docs/MONITOREO.md.

.EXAMPLE
  .\install-watchdog-task.ps1 -WebhookUrl "https://discord.com/api/webhooks/..."
#>
[CmdletBinding()]
param(
  [string]$StartUpXml = 'C:\MuServer99B\StartUp\StartUp.xml',
  [string]$StateDir = 'C:\MuServer99B\Watchdog',
  [int]$MaxRestarts = 3,
  [int]$WindowMinutes = 15,
  [string]$WebhookUrl = '',
  [string]$TaskName = 'MU - Watchdog servidores',
  # No tocar la configuracion de Reporte de errores de Windows
  [switch]$KeepErrorDialogs
)

$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'mu-watchdog.ps1'
if (-not (Test-Path $script)) { throw "No se encontro $script" }
if (-not (Test-Path $StartUpXml)) { throw "No se encontro $StartUpXml" }
if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }

# 1) Sin cartel de "dejo de funcionar": el proceso caido termina y el watchdog lo reabre
if (-not $KeepErrorDialogs) {
  $wer = 'HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting'
  if (-not (Test-Path $wer)) { New-Item -Path $wer -Force | Out-Null }
  Set-ItemProperty -Path $wer -Name 'DontShowUI' -Value 1 -Type DWord
  Write-Host 'Reporte de errores: cartel de "dejo de funcionar" desactivado (DontShowUI=1).'
}

# 2) Lanzador oculto: powershell.exe -WindowStyle Hidden igual muestra una ventana un
#    instante y le roba el foco a la consola del GameServer cada minuto.
$psArgs = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"`"$script`"`"",
  '-StartUpXml', "`"`"$StartUpXml`"`"",
  '-StateDir', "`"`"$StateDir`"`"",
  '-MaxRestarts', $MaxRestarts,
  '-WindowMinutes', $WindowMinutes
)
if ($WebhookUrl) { $psArgs += @('-WebhookUrl', "`"`"$WebhookUrl`"`"") }
$launcher = Join-Path $StateDir 'run-hidden.vbs'
$vbs = @(
  "' Generado por install-watchdog-task.ps1: corre el watchdog sin abrir ventanas",
  "CreateObject(""WScript.Shell"").Run ""powershell.exe $($psArgs -join ' ')"", 0, True"
)
Set-Content -Path $launcher -Value $vbs -Encoding ASCII

# 3) Tarea: al iniciar sesion y despues cada 1 minuto, mientras la sesion este abierta
$user = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$launcher`""
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $user
$everyMinute = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($atLogon, $everyMinute) `
  -Principal $principal -Settings $settings `
  -Description 'Reabre los servidores del MU que se cerraron (ops/watchdog/mu-watchdog.ps1)' -Force | Out-Null

Write-Host "Tarea '$TaskName' registrada para ${user}: cada 1 minuto mientras tengas la sesion iniciada."
Write-Host "Log:            $StateDir\watchdog.log"
Write-Host "Mantenimiento:  New-Item '$StateDir\PAUSA'   (y al terminar: Remove-Item '$StateDir\PAUSA')"
