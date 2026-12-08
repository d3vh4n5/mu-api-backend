@echo off
setlocal enabledelayedexpansion

:: ---------------------------------------------------------------------------
:: Actualiza la API (NestJS) en el VPS. Ejecutar como Administrador.
::
:: Mientras la API sigue andando, baja el codigo nuevo a una copia aparte
:: (..\api-staging), instala dependencias, genera Prisma y compila ahi. Solo si
:: todo eso sale bien, detiene el servicio, aplica las migraciones, cambia
:: dist, node_modules y generated por los nuevos y lo vuelve a iniciar. Si algo
:: falla antes del cambio, la API vieja sigue (o vuelve a quedar) corriendo; si
:: falla el inicio de la nueva, vuelve a poner la version anterior.
::
:: `git merge` puede modificar ESTE archivo mientras se ejecuta, y cmd lee los
:: .bat de a pedazos. Para evitar que se rompa, primero se copia a %TEMP% y se
:: ejecuta la copia (sin `call`, asi el original no se vuelve a leer).
:: ---------------------------------------------------------------------------
if /i "%~1"=="--run" goto :main
copy /y "%~f0" "%TEMP%\update_api_run.bat" >nul
"%TEMP%\update_api_run.bat" --run "%~dp0"

:main
:: Al ejecutar "como administrador" el directorio actual es System32
cd /d "%~2"
set "API=%CD%"
for %%I in ("%API%\..\api-staging") do set "STAGE=%%~fI"
echo Carpeta de la API: %API%
echo Copia de preparacion: %STAGE%

set "SERVICE_NAME=api-mu"
set "LOGS_DIR=.\daemon"
set "BACKUP_BASE=.\daemon\logs_backup"
set "SWAPPED=0"

:: Restos de la actualizacion anterior (la version vieja que quedo de respaldo)
for %%D in (dist node_modules generated) do (
    if exist "%API%\%%D.old" rmdir /s /q "%API%\%%D.old"
)

echo.
echo === Preparacion (la API sigue funcionando) ===
echo.
echo [1/5] Bajando cambios...
git fetch || goto :error_prep
for /f %%H in ('git rev-parse HEAD') do set "PREV=%%H"
for /f %%H in ('git rev-parse @{u}') do set "TARGET=%%H"
if "%PREV%"=="%TARGET%" echo No hay commits nuevos: se recompila igual.

echo.
echo [2/5] Armando la copia en %STAGE%...
git worktree prune
if not exist "%STAGE%\.git" (
    git worktree add --detach "%STAGE%" %TARGET% || goto :error_prep
) else (
    git -C "%STAGE%" checkout --detach --force %TARGET% || goto :error_prep
    git -C "%STAGE%" clean -fdx -q || goto :error_prep
)
copy /y "%API%\.env" "%STAGE%\.env" >nul || goto :error_prep

cd /d "%STAGE%"
echo.
echo [3/5] Instalando dependencias (incluye dev: hacen falta para compilar)...
call npm ci --include=dev || goto :error_prep

echo.
echo [4/5] Generando cliente de Prisma...
call npx prisma generate || goto :error_prep

echo.
echo [5/5] Compilando...
call npm run build || goto :error_prep
if not exist "dist\src\main.js" (
    echo No se genero dist\src\main.js
    goto :error_prep
)

echo.
echo === Todo listo: cambio de version ===
cd /d "%API%"
echo.
echo Deteniendo servicio...
net stop "%SERVICE_NAME%"

:: --- TIMESTAMP YYYY-MM-DD_HH-MM (wmic esta deprecado en Windows recientes) ---
for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm"') do set "TIMESTAMP=%%I"

echo Respaldando archivos .log de %LOGS_DIR%...
set "DEST_DIR=%BACKUP_BASE%\%TIMESTAMP%"
if exist "%LOGS_DIR%" (
    dir /b "%LOGS_DIR%\*.log" >nul 2>&1
    if !errorlevel! equ 0 (
        mkdir "%DEST_DIR%"
        move "%LOGS_DIR%\*.log" "%DEST_DIR%\" >nul
        echo Logs movidos a %DEST_DIR%
    ) else (
        echo No se encontraron archivos .log en %LOGS_DIR%.
    )
) else (
    echo La carpeta %LOGS_DIR% no existe.
)

echo.
echo Aplicando migraciones pendientes...
cd /d "%STAGE%"
call npx prisma migrate deploy || goto :error_restart_old
cd /d "%API%"

echo.
echo Actualizando el codigo de la carpeta de la API...
git merge --ff-only %TARGET% || goto :error_restart_old

echo Cambiando dist, node_modules y generated...
set "SWAPPED=1"
for %%D in (dist node_modules generated) do (
    if exist "%API%\%%D" (
        move "%API%\%%D" "%API%\%%D.old" >nul || goto :rollback
    )
    move "%STAGE%\%%D" "%API%\%%D" >nul || goto :rollback
)

echo.
echo Iniciando servicio...
net start "%SERVICE_NAME%" || goto :rollback

echo.
echo === API actualizada correctamente ===
echo (La version anterior quedo en dist.old, node_modules.old y generated.old
echo  hasta la proxima actualizacion.)
pause
exit /b

:rollback
echo.
echo Fallo el cambio o el inicio de la version nueva: vuelvo a la anterior...
net stop "%SERVICE_NAME%" >nul 2>&1
cd /d "%API%"
for %%D in (dist node_modules generated) do (
    if exist "%API%\%%D.old" (
        if exist "%API%\%%D" rmdir /s /q "%API%\%%D"
        move "%API%\%%D.old" "%API%\%%D" >nul
    )
)
git reset --hard %PREV% >nul
net start "%SERVICE_NAME%"
echo.
echo ***************************************************************
echo  ERROR: la version nueva no arranco. Se restauro la anterior.
echo  Ojo: si habia migraciones nuevas, ya quedaron aplicadas.
echo  Revisar los logs en %LOGS_DIR%.
echo ***************************************************************
pause
exit /b

:error_restart_old
echo.
echo Reiniciando la version anterior...
cd /d "%API%"
net start "%SERVICE_NAME%"
echo.
echo ***************************************************************
echo  ERROR: fallo el paso anterior. Sigue corriendo la version
echo  anterior de la API. Revisar el error y volver a ejecutar.
echo ***************************************************************
pause
exit /b

:error_prep
echo.
echo ***************************************************************
echo  ERROR: fallo la preparacion. No se toco el servicio
echo  "%SERVICE_NAME%": sigue corriendo la version anterior.
echo  Revisar el error y volver a ejecutar.
echo ***************************************************************
pause
exit /b

REM Tambien se puede manejar desde services.msc (Win + R), servicio "api-mu".
