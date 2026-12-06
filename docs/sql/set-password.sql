-- =====================================================================
-- Cambiar la contraseña de una CUENTA (contraseñas MD5, migración 7_md5_passwords)
--
-- La contraseña ya no se guarda en texto: se guarda el hash que espera el
-- JoinServer (MD5Encryption = 1). Escribirla directo en memb__pwd NO funciona.
-- Sirve igual para el juego y para la web.
--
-- Uso: cambiar @Account y @Password y ejecutar todo el script.
-- =====================================================================
-- Base del juego: si en el VPS se llama distinto, cambiar este USE.
USE [MuOnline99b];
GO
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;  -- lo exigen índices de la base (sqlcmd lo trae en OFF)
SET ANSI_NULLS ON;

DECLARE @Account  VARCHAR(10) = 'cuenta';
DECLARE @Password VARCHAR(10) = 'nuevaclave';   -- 1 a 10 caracteres, distingue mayúsculas

IF OBJECT_ID('dbo.fn_WzMd5Password', 'FN') IS NULL
    RAISERROR('Falta dbo.fn_WzMd5Password: esta base no tiene la migración 7_md5_passwords.', 16, 1);
ELSE IF @Password IS NULL OR LEN(@Password) < 1
    RAISERROR('Poné una contraseña de 1 a 10 caracteres.', 16, 1);
ELSE
BEGIN
    -- La clave del hash sale del nombre guardado (con sus mayúsculas), no de @Account
    UPDATE [dbo].[MEMB_INFO]
    SET [memb__pwd] = [dbo].[fn_WzMd5Password](@Password, [memb___id])
    WHERE [memb___id] = @Account;

    IF @@ROWCOUNT = 0
        RAISERROR('No existe la cuenta "%s".', 16, 1, @Account);
    ELSE
        PRINT 'OK: contraseña de "' + @Account + '" actualizada.';
END
