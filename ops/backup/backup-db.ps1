<#
.SYNOPSIS
  Backup completo de la base del MU con verificacion, rotacion y copia externa.

.DESCRIPTION
  1. BACKUP DATABASE (con CHECKSUM; COMPRESSION si la edicion lo permite).
  2. RESTORE VERIFYONLY para confirmar que el archivo se puede restaurar.
  3. Lo mueve a -Destination (comprimido en .zip si SQL no pudo comprimir) y
     guarda su sha256.
  4. Si se indica -RcloneRemote, lo sube a la nube (Backblaze B2) con rclone y
     verifica que el tamano subido coincida. La retencion en B2 la manejan las
     reglas del bucket (lifecycle + Object Lock), no este script: la clave de
     rclone no deberia poder borrar.
  5. Si se indica -OffsiteDir, lo copia ahi y verifica el hash.
  6. Borra los backups viejos locales (nunca deja la carpeta sin backups).
  Si algo falla: lo escribe en backup.log, avisa por -WebhookUrl (Discord u
  otro que acepte {"content": "..."}) y sale con codigo 1, asi el Programador
  de tareas lo marca como fallido.

  Ver docs/BACKUP.md.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File backup-db.ps1 -RcloneRemote "b2mu:mucampana-db-backups/db"
#>
[CmdletBinding()]
param(
  # Instancia de SQL Server (ej: localhost, .\SQLEXPRESS)
  [string]$Server = 'localhost',
  [string]$Database = 'MuOnline99b',
  [string]$Destination = 'C:\Backups\MuOnline',
  [int]$RetentionDays = 14,
  # Destino de rclone "remoto:bucket/carpeta" (ej: b2mu:mucampana-db-backups/db). Vacio = no sube.
  [string]$RcloneRemote = '',
  [string]$RcloneExe = 'C:\rclone\rclone.exe',
  # Config explicita: la tarea corre como SYSTEM y no ve la config del usuario
  [string]$RcloneConfig = 'C:\Backups\rclone\rclone.conf',
  # Carpeta fuera del disco del VPS: unidad de red, carpeta sincronizada (Google Drive, OneDrive) o montaje de rclone
  [string]$OffsiteDir = '',
  [int]$OffsiteRetentionDays = 30,
  # Vacio = autenticacion de Windows. Con usuario SQL, la clave va en la variable de entorno SQLCMDPASSWORD.
  [string]$SqlUser = '',
  # Necesario con sqlcmd que usa ODBC 18 (exige certificado valido)
  [switch]$TrustServerCertificate,
  [string]$WebhookUrl = ''
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date
$stamp = $startedAt.ToString('yyyyMMdd_HHmmss')
$baseName = "${Database}_$stamp"
$logFile = Join-Path $Destination 'backup.log'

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

function Invoke-Sql([string]$Query) {
  # -b: codigo de salida != 0 ante errores de SQL; -h -1 -W: sin encabezados ni relleno
  $sqlArgs = @('-S', $Server, '-b', '-h', '-1', '-W', '-s', '|', '-Q', "SET NOCOUNT ON; $Query")
  if ($SqlUser) { $sqlArgs += @('-U', $SqlUser) } else { $sqlArgs += '-E' }
  if ($TrustServerCertificate) { $sqlArgs += '-C' }
  $output = Invoke-Native 'sqlcmd' $sqlArgs
  return @($output | ForEach-Object { "$_".Trim() } | Where-Object { $_ -ne '' })
}

function Invoke-Native([string]$Exe, [string[]]$NativeArgs) {
  # En PowerShell 5, con ErrorActionPreference=Stop cualquier linea en stderr de un
  # programa externo corta el script aunque haya terminado bien: se decide por el codigo de salida.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $Exe @NativeArgs 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  if ($code -ne 0) {
    throw "$(Split-Path $Exe -Leaf) fallo (codigo $code): $(($output | Out-String).Trim())"
  }
  return $output
}

function Invoke-Rclone([string[]]$RcloneArgs) {
  return Invoke-Native $RcloneExe ($RcloneArgs + @('--config', $RcloneConfig, '--retries', '5', '--low-level-retries', '10'))
}

function SqlLiteral([string]$Value) { return "N'" + $Value.Replace("'", "''") + "'" }

function Get-FileSha256([string]$Path) { return (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Remove-OldBackups([string]$Dir, [int]$Days) {
  if ($Days -le 0 -or -not (Test-Path $Dir)) { return }
  $all = @(Get-ChildItem -Path $Dir -File | Where-Object { $_.Name -like "${Database}_*" -and $_.Extension -in '.bak', '.zip' })
  $cutoff = (Get-Date).AddDays(-$Days)
  $old = @($all | Where-Object { $_.LastWriteTime -lt $cutoff })
  # Nunca borrar todo: tiene que quedar al menos un backup reciente
  if ($old.Count -ge $all.Count) {
    Write-Log "Rotacion omitida en ${Dir}: no hay backups mas nuevos que $Days dias."
    return
  }
  foreach ($file in $old) {
    Remove-Item -LiteralPath $file.FullName -Force
    $hashFile = "$($file.FullName).sha256"
    if (Test-Path -LiteralPath $hashFile) { Remove-Item -LiteralPath $hashFile -Force }
    Write-Log "Borrado backup viejo: $($file.FullName)"
  }
}

try {
  if (-not (Test-Path $Destination)) { New-Item -ItemType Directory -Path $Destination -Force | Out-Null }
  if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 5MB) {
    Move-Item -LiteralPath $logFile -Destination "$logFile.old" -Force
  }
  if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) {
    throw 'No se encontro sqlcmd en el PATH (se instala con SQL Server o con "SQL Server Command Line Utilities").'
  }

  Write-Log "=== Backup de $Database en $Server ==="

  # Edicion (Express y Web no soportan COMPRESSION) y carpeta de backups de la instancia,
  # donde la cuenta del servicio de SQL Server seguro tiene permiso de escritura.
  $info = (Invoke-Sql "SELECT CAST(SERVERPROPERTY('Edition') AS nvarchar(200)), ISNULL(CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)), N'')")[0]
  $edition, $sqlBackupDir = $info -split '\|', 2
  $canCompress = -not ($edition -match 'Express|Web')
  if (-not $sqlBackupDir) {
    $sqlBackupDir = $Destination
    Write-Log "La instancia no informa carpeta de backups; se escribe directo en $Destination (la cuenta del servicio de SQL Server necesita permiso de escritura)."
  }
  Write-Log "Edicion: $edition | compresion nativa: $canCompress"

  $sqlFile = Join-Path $sqlBackupDir "$baseName.bak"
  $options = 'INIT, CHECKSUM'
  if ($canCompress) { $options += ', COMPRESSION' }
  Invoke-Sql "BACKUP DATABASE [$Database] TO DISK = $(SqlLiteral $sqlFile) WITH $options, NAME = $(SqlLiteral $baseName)" | Out-Null
  Write-Log "Backup creado: $sqlFile"

  Invoke-Sql "RESTORE VERIFYONLY FROM DISK = $(SqlLiteral $sqlFile) WITH CHECKSUM" | Out-Null
  Write-Log 'Verificacion OK (RESTORE VERIFYONLY).'

  $finalFile = Join-Path $Destination "$baseName.bak"
  if ($sqlFile -ne $finalFile) { Move-Item -LiteralPath $sqlFile -Destination $finalFile -Force }

  # Sin compresion nativa el .bak pesa varias veces mas; Compress-Archive de PowerShell 5 no soporta > 2 GB
  if (-not $canCompress -and (Get-Item $finalFile).Length -lt 2GB) {
    $zipFile = Join-Path $Destination "$baseName.zip"
    Compress-Archive -LiteralPath $finalFile -DestinationPath $zipFile -CompressionLevel Optimal -Force
    Remove-Item -LiteralPath $finalFile -Force
    $finalFile = $zipFile
  }

  $hash = Get-FileSha256 $finalFile
  $fileName = Split-Path $finalFile -Leaf
  Set-Content -LiteralPath "$finalFile.sha256" -Value "$hash  $fileName" -Encoding ASCII
  $sizeMb = [math]::Round((Get-Item $finalFile).Length / 1MB, 1)
  Write-Log "Guardado: $finalFile ($sizeMb MB, sha256 $hash)"

  if ($RcloneRemote) {
    if (-not (Test-Path $RcloneExe)) { throw "No se encontro rclone en $RcloneExe" }
    if (-not (Test-Path $RcloneConfig)) { throw "No se encontro la config de rclone en $RcloneConfig" }
    $remoteBase = $RcloneRemote.TrimEnd('/')
    # copyto verifica el checksum de cada archivo al subirlo (SHA1 en B2)
    Invoke-Rclone @('copyto', $finalFile, "$remoteBase/$fileName") | Out-Null
    Invoke-Rclone @('copyto', "$finalFile.sha256", "$remoteBase/$fileName.sha256") | Out-Null
    $remoteSize = (Invoke-Rclone @('lsf', '--format', 's', "$remoteBase/$fileName") | Select-Object -First 1)
    if ("$remoteSize".Trim() -ne "$((Get-Item $finalFile).Length)") {
      throw "El archivo en la nube no coincide en tamano: $remoteBase/$fileName (remoto: $remoteSize)"
    }
    Write-Log "Subido a la nube: $remoteBase/$fileName"
  }

  if ($OffsiteDir) {
    if (-not (Test-Path $OffsiteDir)) { New-Item -ItemType Directory -Path $OffsiteDir -Force | Out-Null }
    $offsiteFile = Join-Path $OffsiteDir $fileName
    Copy-Item -LiteralPath $finalFile -Destination $offsiteFile -Force
    Copy-Item -LiteralPath "$finalFile.sha256" -Destination "$offsiteFile.sha256" -Force
    if ((Get-FileSha256 $offsiteFile) -ne $hash) { throw "La copia externa no coincide con el original: $offsiteFile" }
    Write-Log "Copia externa OK: $offsiteFile"
  }

  Remove-OldBackups -Dir $Destination -Days $RetentionDays
  if ($OffsiteDir) { Remove-OldBackups -Dir $OffsiteDir -Days $OffsiteRetentionDays }

  $elapsed = [math]::Round(((Get-Date) - $startedAt).TotalSeconds)
  Write-Log "=== Backup terminado en $elapsed s ==="
  exit 0
} catch {
  $message = "Backup de $Database FALLO: $($_.Exception.Message)"
  Write-Log $message
  Send-Alert ":red_circle: [MU] $message (equipo: $env:COMPUTERNAME)"
  exit 1
}
