-- Permisos minimos para que la tarea programada (corre como SYSTEM) haga el backup.
-- Ejecutar UNA vez como sysadmin, por ejemplo:
--   sqlcmd -S localhost -E -i backup-permissions.sql
-- Si la base tiene otro nombre, cambiar MuOnline99b abajo.

USE [master];
GO
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'NT AUTHORITY\SYSTEM')
    CREATE LOGIN [NT AUTHORITY\SYSTEM] FROM WINDOWS;
GO
-- RESTORE VERIFYONLY (verificar el backup) requiere el permiso CREATE DATABASE
GRANT CREATE ANY DATABASE TO [NT AUTHORITY\SYSTEM];
GO

USE [MuOnline99b];
GO
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'NT AUTHORITY\SYSTEM')
    CREATE USER [NT AUTHORITY\SYSTEM] FOR LOGIN [NT AUTHORITY\SYSTEM];
GO
ALTER ROLE [db_backupoperator] ADD MEMBER [NT AUTHORITY\SYSTEM];
GO
