# Backups de la base (VPS Windows)

Scripts en `ops/backup/`. Llegan al VPS con el `git pull` de `update_api.bat`
(quedan en `C:\API\ops\backup\`).

| Archivo | Qué hace |
|---|---|
| `backup-db.ps1` | Backup completo de `MuOnline99b`, lo verifica, lo sube a Backblaze B2 y borra los locales viejos |
| `install-backup-task.ps1` | Crea la tarea diaria en el Programador de tareas de Windows (corre como SYSTEM) |
| `backup-permissions.sql` | Permisos mínimos en SQL Server para que SYSTEM pueda hacer el backup |

## Qué hace cada backup

1. `BACKUP DATABASE ... WITH CHECKSUM` (y `COMPRESSION` salvo en Express/Web).
2. `RESTORE VERIFYONLY`: confirma que el archivo se puede restaurar.
3. Lo deja en `C:\Backups\MuOnline` como `MuOnline99b_AAAAMMDD_HHMMSS.bak` (o `.zip`
   si SQL no pudo comprimir) con su `.sha256` al lado.
4. Lo sube a **Backblaze B2** con rclone y comprueba que el tamaño en la nube coincida.
5. Borra los backups locales de más de 14 días (`-RetentionDays`). Nunca deja la carpeta vacía.
   En B2 los borra el propio bucket (reglas de ciclo de vida), no el script.
6. Todo queda en `C:\Backups\MuOnline\backup.log`. Si algo falla, sale con código 1 y
   avisa por `-WebhookUrl` (webhook de un canal de Discord).

La base incluye también las tablas de la API (noticias, auditoría): un solo backup alcanza.

### ¿Por qué B2 con Object Lock?

Con **Object Lock**, cada archivo subido queda bloqueado 30 días: no se puede borrar
ni con la clave que tiene el VPS. Si alguien entra al VPS (o un ransomware cifra el
disco), puede borrar todo lo local, pero no los backups de la nube.

## Instalación (una vez)

### 1. Cuenta y bucket en Backblaze

1. Crear una cuenta en <https://www.backblaze.com/sign-up/cloud-storage> con un mail
   **del server**, no el personal. Activar la verificación en dos pasos.
2. **Buckets → Create a Bucket**:
   - Nombre: único en todo B2, ej. `mucampana-db-backups-7k2x`.
   - Files in Bucket: **Private**.
   - Default Encryption: **Enable**.
   - Object Lock: **Enable** (solo se puede activar al crearlo).
3. En el bucket → **Object Lock** → retención por defecto: modo **Governance**, **30 días**.
4. En el bucket → **Lifecycle Settings** → *Use custom lifecycle rules*:
   - File path: `db/`
   - Days till hide: `31`
   - Days till delete: `1`

   Así cada backup se guarda 31 días y después se borra solo (cuando ya se venció el bloqueo).
5. **Application Keys → Add a New Application Key**:
   - Nombre: `vps-backup`
   - Allow access to Bucket: **solo** el bucket del paso 2
   - Type of Access: Read and Write

   Copiar `keyID` y `applicationKey`: **la clave se muestra una sola vez**.

### 2. rclone en el VPS

En PowerShell **como Administrador**:

```powershell
# Descargar rclone (sitio oficial) a C:\rclone
Invoke-WebRequest https://downloads.rclone.org/rclone-current-windows-amd64.zip -OutFile $env:TEMP\rclone.zip
Expand-Archive $env:TEMP\rclone.zip $env:TEMP\rclone -Force
New-Item -ItemType Directory C:\rclone -Force | Out-Null
Copy-Item $env:TEMP\rclone\rclone-*-windows-amd64\rclone.exe C:\rclone\
C:\rclone\rclone.exe version

# Config con la clave de B2, en una carpeta que solo pueden leer SYSTEM y los administradores
New-Item -ItemType Directory C:\Backups\rclone -Force | Out-Null
C:\rclone\rclone.exe config create b2mu b2 account <keyID> key <applicationKey> --config C:\Backups\rclone\rclone.conf
icacls C:\Backups\rclone /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F"

# Probar: tiene que listar el bucket
C:\rclone\rclone.exe lsd b2mu: --config C:\Backups\rclone\rclone.conf
```

(`*S-1-5-18` es SYSTEM y `*S-1-5-32-544` es el grupo Administradores; con el código
funciona igual en Windows en español o en inglés.)

### 3. Permisos en SQL Server y tarea diaria

```powershell
cd C:\API\ops\backup

# Permisos para SYSTEM (ajustar -S si la instancia es .\SQLEXPRESS)
sqlcmd -S localhost -E -i backup-permissions.sql

# Tarea diaria a las 5 AM
.\install-backup-task.ps1 -Time 05:00 `
  -RcloneRemote 'b2mu:mucampana-db-backups-7k2x/db' `
  -WebhookUrl 'https://discord.com/api/webhooks/...'
```

Si `sqlcmd` usa ODBC 18 y falla por el certificado, agregá `-C` al `sqlcmd` y
`-TrustServerCertificate` al instalador.

### 4. Probarlo ya mismo

```powershell
Start-ScheduledTask -TaskName 'MU - Backup base de datos'
# esperar uno o dos minutos
Get-Content C:\Backups\MuOnline\backup.log -Tail 20
C:\rclone\rclone.exe ls b2mu:mucampana-db-backups-7k2x/db --config C:\Backups\rclone\rclone.conf
```

El log tiene que terminar en `=== Backup terminado ===` y el último comando tiene que
listar el `.bak`/`.zip` y su `.sha256`. También se ve en la web de Backblaze → Browse Files.

## La tarea programada

Es el equivalente de Windows a un cron de Linux. Se ve con `Win + R` → `taskschd.msc` →
**MU - Backup base de datos**.

- Corre como SYSTEM: no necesita que haya una sesión iniciada.
- Si a las 5 AM el VPS estaba apagado, corre apenas vuelve.
- Si falla, reintenta 2 veces cada 15 minutos (y avisa por el webhook).
- Para cambiar el horario u otro parámetro, volver a correr `install-backup-task.ps1`
  con los valores nuevos: reemplaza la tarea.

## Restaurar

### Bajar el backup de la nube

Desde la web de Backblaze (Browse Files → descargar) o en el VPS:

```powershell
C:\rclone\rclone.exe copy b2mu:mucampana-db-backups-7k2x/db/MuOnline99b_20261201_050000.zip C:\Backups\restore --config C:\Backups\rclone\rclone.conf
```

Si es un `.zip`, descomprimirlo. Para verificarlo: `Get-FileHash <archivo>` contra el `.sha256`.
Si se perdió el VPS entero, en el servidor nuevo alcanza con instalar rclone y crear la
config con una clave de B2 (se puede generar otra desde la web).

### Probar una restauración (recomendado una vez por mes, sin tocar la base real)

```sql
-- Ver los nombres lógicos de los archivos del backup
RESTORE FILELISTONLY FROM DISK = N'C:\Backups\restore\MuOnline99b_20261201_050000.bak';

RESTORE DATABASE [MuOnline99b_prueba]
  FROM DISK = N'C:\Backups\restore\MuOnline99b_20261201_050000.bak'
  WITH MOVE N'<nombre lógico datos>' TO N'C:\Backups\restore\MuOnline99b_prueba.mdf',
       MOVE N'<nombre lógico log>'   TO N'C:\Backups\restore\MuOnline99b_prueba_log.ldf',
       RECOVERY, STATS = 10;

SELECT COUNT(*) FROM [MuOnline99b_prueba].dbo.MEMB_INFO;   -- ¿están las cuentas?
DROP DATABASE [MuOnline99b_prueba];
```

### Recuperar la base real (se pierde lo jugado desde el último backup)

1. Cerrar GameServer, DataServer, JoinServer, ConnectServer y detener la API (`net stop api-mu`).
2. Restaurar:
   ```sql
   ALTER DATABASE [MuOnline99b] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
   RESTORE DATABASE [MuOnline99b] FROM DISK = N'C:\Backups\restore\<archivo>.bak' WITH REPLACE, RECOVERY;
   ALTER DATABASE [MuOnline99b] SET MULTI_USER;
   ```
3. Levantar los servidores y la API (`net start api-mu`). Avisar a los jugadores desde qué
   hora se perdió progreso.

## Alternativa sin nube

`-OffsiteDir` copia el backup a otra carpeta (unidad de red, NAS) y verifica el hash. Se puede
usar junto con B2 o en lugar de él, pero una carpeta sincronizada (Drive, OneDrive) no protege
si borran los archivos del VPS: la sincronización también los borra en la nube.
