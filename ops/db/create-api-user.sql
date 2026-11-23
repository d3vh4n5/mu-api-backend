-- Crea (o actualiza la clave de) el usuario de SQL que usa la API, con permisos
-- SOLO sobre la base MuOnline99b: dueño de esa base (db_owner) para poder correr
-- las migraciones de Prisma, pero sin ningún permiso sobre el resto del servidor.
-- Ver docs/DB_USER.md.
--
-- Ejecutar como sysadmin (sa o un administrador de Windows):
--   sqlcmd -S localhost -E -i create-api-user.sql -v ApiLogin="mu_api" ApiPassword="<clave>"
-- La clave no puede tener comillas simples (') ni punto y coma (;).
-- Si la base tiene otro nombre, cambiar MuOnline99b abajo.

:on error exit

USE [master];
GO
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'$(ApiLogin)')
    CREATE LOGIN [$(ApiLogin)] WITH PASSWORD = N'$(ApiPassword)',
        DEFAULT_DATABASE = [MuOnline99b], CHECK_POLICY = ON, CHECK_EXPIRATION = OFF;
ELSE
    ALTER LOGIN [$(ApiLogin)] WITH PASSWORD = N'$(ApiPassword)';
GO

USE [MuOnline99b];
GO
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'$(ApiLogin)')
    CREATE USER [$(ApiLogin)] FOR LOGIN [$(ApiLogin)];
GO
ALTER ROLE [db_owner] ADD MEMBER [$(ApiLogin)];
GO

-- Comprobación: es_sysadmin tiene que dar 0 y es_db_owner 1
SELECT
    IS_SRVROLEMEMBER('sysadmin', N'$(ApiLogin)') AS es_sysadmin,
    IS_ROLEMEMBER('db_owner', N'$(ApiLogin)')    AS es_db_owner;
GO
