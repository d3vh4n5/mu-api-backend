# Usuario de SQL para la API (dejar de usar `sa`)

La API no tiene que conectarse con `sa`: si se filtra el `.env` o alguien encuentra un
fallo en la API, con `sa` controla todo el SQL Server y puede ejecutar comandos de
Windows en el VPS. Con `mu_api` solo puede tocar la base `MuOnline99b`.

`mu_api` es dueño (`db_owner`) solo de `MuOnline99b`: puede leer, escribir y correr las
migraciones de Prisma (`update_api.bat`), pero no puede crear bases, crear usuarios,
cambiar la configuración del servidor ni usar `xp_cmdshell`.

Esto es solo para la API. El GameServer/DataServer/JoinServer usan su propia conexión
(ODBC `MuOnline99b` de Windows) y no cambian.

## Pasos en el VPS

En PowerShell **como Administrador**:

```powershell
cd C:\API\ops\db

# 1) Generar una clave fuerte (anotarla en un gestor de contraseñas)
$b = New-Object byte[] 24
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
$clave = 'Mu-' + (($b | ForEach-Object { $_.ToString('x2') }) -join '')
$clave

# 2) Crear el usuario (como sysadmin; ajustar -S si la instancia es .\SQLEXPRESS)
sqlcmd -S localhost -E -i create-api-user.sql -v ApiLogin="mu_api" ApiPassword="$clave"
```

El resultado final tiene que mostrar `es_sysadmin = 0` y `es_db_owner = 1`.
Si `-E` no tiene permiso, usar `-U sa -P <clave de sa>` en lugar de `-E` (solo esta vez).

### 3) Cambiar el `.env` de la API

En `C:\API\.env`, en `DATABASE_URL`, reemplazar solo usuario y clave:

```
DATABASE_URL="sqlserver://localhost:1433;database=MuOnline99b;user=mu_api;password=<clave>;encrypt=true;trustServerCertificate=true;"
```

### 4) Reiniciar y probar

```bat
net stop api-mu
net start api-mu
curl -H "x-api-key: <SECRET_API_KEY>" http://localhost:<PORT>/api/v2/health/readiness
curl -H "x-api-key: <SECRET_API_KEY>" http://localhost:<PORT>/api/v2/ranking
cd /d C:\API && npx prisma migrate status
```

Tiene que responder el ranking y `migrate status` tiene que decir
`Database schema is up to date!`. Probar también login en la web y una acción del panel.

Si algo falla: volver a poner `sa` en el `.env`, reiniciar el servicio y mirar
`C:\API\daemon\api-mu.err.log`.

### 5) Después de que ande

- Cambiar la clave de `sa` por una nueva y guardarla fuera del VPS (gestor de contraseñas).
  Ojo: si el ODBC de Windows de los servidores del MU usa `sa`, actualizarla también ahí
  (`odbcad32` → DSN de sistema `MuOnline99b`) o el juego deja de conectar.
- Confirmar que el puerto 1433 no está abierto a internet (firewall de Windows y del proveedor).

Para cambiar la clave de `mu_api` más adelante, correr el mismo script con la clave nueva
y actualizar el `.env`.
