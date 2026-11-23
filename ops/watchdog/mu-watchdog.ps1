<#
.SYNOPSIS
  Vigila los servidores del MU y vuelve a abrir los que se cerraron.

.DESCRIPTION
  Lo corre la tarea programada cada 1 minuto (ver install-watchdog-task.ps1).
  - Lee la lista de procesos de StartUp.xml (los Run="true"), en ese orden y
    con su Delay, igual que al arrancar el server.
  - Si un proceso no esta corriendo, lo abre y avisa por -WebhookUrl.
  - Proteccion contra bucles: si un proceso se cae -MaxRestarts veces en
    -WindowMinutes minutos, deja de reabrirlo y avisa. Vuelve a intentarlo
    cuando pasa la ventana.
  - Mantenimiento: si existe el archivo PAUSA en -StateDir, no hace nada.
    Crearlo ANTES de cerrar los servidores a proposito, borrarlo al terminar.

  No detecta servidores colgados (proceso abierto pero sin responder): eso lo
  avisa el monitoreo externo con /api/v2/health/status. Ver docs/MONITOREO.md.
#>
[CmdletBinding()]
param(
  [string]$StartUpXml = 'C:\MuServer99B\StartUp\StartUp.xml',
  [string]$StateDir = 'C:\MuServer99B\Watchdog',
  [int]$MaxRestarts = 3,
  [int]$WindowMinutes = 15,
  [string]$WebhookUrl = ''
)

$ErrorActionPreference = 'Stop'
$logFile = Join-Path $StateDir 'watchdog.log'
$stateFile = Join-Path $StateDir 'state.json'
$pauseFile = Join-Path $StateDir 'PAUSA'

function Write-Log([string]$Message) {
  $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
  Write-Host $line
  try { Add-Content -Path $logFile -Value $line -Encoding UTF8 } catch { }
}

function Send-Alert([string]$Message) {
  if (-not $WebhookUrl) { return }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $body = @{ content = $Message } | ConvertTo-Json -Compress
    Invoke-RestMethod -Uri $WebhookUrl -Method Post -ContentType 'application/json; charset=utf-8' `
      -Body ([Text.Encoding]::UTF8.GetBytes($body)) | Out-Null
  } catch {
    Write-Log "No se pudo enviar el aviso al webhook: $($_.Exception.Message)"
  }
}

function Get-ProcessName([string]$Path) {
  # "GameServer2\GameServer.exe" es mas claro que "GameServer.exe" (hay dos)
  return '{0}\{1}' -f (Split-Path (Split-Path $Path -Parent) -Leaf), (Split-Path $Path -Leaf)
}

function Read-State {
  $state = @{ restarts = @{}; gaveUpAlert = @{} }
  if (Test-Path $stateFile) {
    try {
      $json = Get-Content -Raw -Path $stateFile | ConvertFrom-Json
      foreach ($p in $json.restarts.PSObject.Properties) { $state.restarts[$p.Name] = @($p.Value) }
      foreach ($p in $json.gaveUpAlert.PSObject.Properties) { $state.gaveUpAlert[$p.Name] = $p.Value }
    } catch {
      Write-Log "state.json ilegible, se empieza de cero: $($_.Exception.Message)"
    }
  }
  return $state
}

try {
  if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }
  if (Test-Path $pauseFile) { exit 0 }
  if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 5MB) {
    Move-Item -LiteralPath $logFile -Destination "$logFile.old" -Force
  }

  [xml]$xml = Get-Content -Raw -Encoding UTF8 -Path $StartUpXml
  $processes = @($xml.StartUp.Process | Where-Object { $_.Run -eq 'true' })
  if ($processes.Count -eq 0) { throw "StartUp.xml no tiene procesos con Run=""true"": $StartUpXml" }

  # Rutas de los procesos abiertos (dos GameServer.exe se distinguen por carpeta)
  $running = @{}
  foreach ($proc in Get-Process -ErrorAction SilentlyContinue) {
    $procPath = $null
    try { $procPath = $proc.Path } catch { }
    if ($procPath) { $running[$procPath.ToLowerInvariant()] = $true }
  }

  $state = Read-State
  $now = Get-Date
  $windowStart = $now.AddMinutes(-$WindowMinutes)
  $changed = $false

  foreach ($entry in $processes) {
    $path = [string]$entry.Path
    $key = $path.ToLowerInvariant()
    if ($running.ContainsKey($key)) { continue }

    $name = Get-ProcessName $path
    if (-not (Test-Path -LiteralPath $path)) {
      Write-Log "$name no existe en $path (revisar StartUp.xml)"
      continue
    }

    $recent = @($state.restarts[$key] | Where-Object { $_ -and ([datetime]$_) -gt $windowStart })
    if ($recent.Count -ge $MaxRestarts) {
      $lastAlert = $state.gaveUpAlert[$key]
      if (-not $lastAlert -or ([datetime]$lastAlert) -lt $windowStart) {
        $msg = "$name se cerro $($recent.Count) veces en $WindowMinutes min. No lo reabro hasta que pase ese tiempo: revisalo."
        Write-Log $msg
        Send-Alert ":red_circle: [MU] $msg"
        $state.gaveUpAlert[$key] = $now.ToString('o')
        $changed = $true
      }
      continue
    }

    $style = switch ([string]$entry.WindowStyle) {
      'Hidden' { 'Hidden' }
      'Minimized' { 'Minimized' }
      'Maximized' { 'Maximized' }
      default { 'Normal' }
    }
    $startArgs = @{
      FilePath = $path
      WorkingDirectory = (Split-Path $path -Parent)
      WindowStyle = $style
    }
    if ([string]$entry.Parameters) { $startArgs.ArgumentList = [string]$entry.Parameters }
    Start-Process @startArgs

    $state.restarts[$key] = @($recent) + $now.ToString('o')
    $changed = $true
    $msg = "$name estaba cerrado: lo volvi a abrir (intento $($recent.Count + 1) de $MaxRestarts en $WindowMinutes min)."
    Write-Log $msg
    Send-Alert ":warning: [MU] $msg"

    $delay = 0
    if ([int]::TryParse([string]$entry.Delay, [ref]$delay) -and $delay -gt 0) { Start-Sleep -Milliseconds $delay }
  }

  if ($changed) {
    @{ restarts = $state.restarts; gaveUpAlert = $state.gaveUpAlert } |
      ConvertTo-Json -Depth 4 | Set-Content -Path $stateFile -Encoding UTF8
  }
  exit 0
} catch {
  $msg = "Watchdog FALLO: $($_.Exception.Message)"
  Write-Log $msg
  Send-Alert ":red_circle: [MU] $msg (equipo: $env:COMPUTERNAME)"
  exit 1
}
