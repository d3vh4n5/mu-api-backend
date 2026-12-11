-- =====================================================================
-- Cambiar el nombre (login / memb___id) de una CUENTA
-- Compatible con SQL Server 2008+ (sin THROW / STRING_AGG).
--
-- Requisitos:
--   * La cuenta tiene que estar DESCONECTADA del juego.
--   * El nombre nuevo no puede existir en MEMB_INFO.
--   * Despues el jugador tiene que volver a loguearse en la web
--     (su token tiene el nombre viejo) y usar el nuevo en el launcher.
--   * Contraseña: el hash MD5 (migración 7_md5_passwords) depende del nombre
--     de la cuenta, así que al renombrar la contraseña vieja deja de servir.
--     Hay que poner una nueva en @NewPassword y avisarle al jugador.
--
-- Uso: cambiar @Old y @New y ejecutar todo el script.
-- =====================================================================
-- Base del juego: si en el VPS se llama distinto, cambiar este USE.
USE [MuOnline99b];
GO
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;  -- lo exigen índices de la base (sqlcmd lo trae en OFF)
SET ANSI_NULLS ON;
SET XACT_ABORT ON;

DECLARE @Old VARCHAR(10) = 'cuentavieja';
DECLARE @New VARCHAR(10) = 'cuentanueva';
DECLARE @NewPassword VARCHAR(10) = 'nuevaclave';  -- obligatoria con contraseñas MD5

-- ¿La base ya tiene las contraseñas en MD5 (memb__pwd varbinary)?
DECLARE @Md5 BIT = CASE WHEN EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('dbo.MEMB_INFO') AND name = 'memb__pwd'
      AND system_type_id = TYPE_ID('varbinary')) THEN 1 ELSE 0 END;

BEGIN TRY
    -- ---------- Validaciones ----------
    IF OBJECT_ID('dbo.MEMB_INFO', 'U') IS NULL OR OBJECT_ID('dbo.Character', 'U') IS NULL
        RAISERROR('Esta no es la base del juego (falta MEMB_INFO/Character). Revisar el USE del principio.', 16, 1);

    IF @New IS NULL OR LEN(@New) < 4 OR LEN(@New) > 10 OR @New LIKE '%[^a-zA-Z0-9]%'
        RAISERROR('El nombre nuevo debe tener entre 4 y 10 caracteres alfanumericos.', 16, 1);

    IF @Md5 = 1 AND (@NewPassword IS NULL OR LEN(@NewPassword) < 1 OR LEN(@NewPassword) > 10)
        RAISERROR('Con contraseñas MD5 hay que poner @NewPassword (1 a 10 caracteres): la vieja deja de servir al cambiar el nombre.', 16, 1);

    IF NOT EXISTS (SELECT 1 FROM [dbo].[MEMB_INFO] WHERE [memb___id] = @Old)
        RAISERROR('No existe la cuenta "%s".', 16, 1, @Old);

    -- "<> @Old" permite cambiar solo mayusculas/minusculas
    IF EXISTS (SELECT 1 FROM [dbo].[MEMB_INFO] WHERE [memb___id] = @New AND [memb___id] <> @Old COLLATE Latin1_General_BIN)
        RAISERROR('Ya existe una cuenta llamada "%s".', 16, 1, @New);

    IF EXISTS (SELECT 1 FROM [dbo].[MEMB_STAT] WHERE [memb___id] = @Old AND [ConnectStat] = 1)
        RAISERROR('La cuenta "%s" esta conectada. Desconectala antes de renombrar.', 16, 1, @Old);

    -- Que el trigger de promo de actividad no reaccione al UPDATE de MEMB_STAT
    DECLARE @ctx VARBINARY(128) = CAST('skip_player_benefits' AS VARBINARY(128));
    SET CONTEXT_INFO @ctx;

    BEGIN TRAN;

    -- Restos huerfanos con el nombre nuevo chocarian con las PK
    IF NOT EXISTS (SELECT 1 FROM [dbo].[MEMB_INFO] WHERE [memb___id] = @New)
    BEGIN
        DELETE FROM [dbo].[MEMB_STAT]        WHERE [memb___id] = @New;
        DELETE FROM [dbo].[AccountCharacter] WHERE [Id] = @New;
        DELETE FROM [dbo].[warehouse]        WHERE [AccountID] = @New;
        DELETE FROM [dbo].[ExtWarehouse]     WHERE [AccountID] = @New;
        IF OBJECT_ID('dbo.JewelBank', 'U') IS NOT NULL
            DELETE FROM [dbo].[JewelBank] WHERE [Account] = @New;
    END

    -- ---------- Cuenta ----------
    UPDATE [dbo].[MEMB_INFO]        SET [memb___id] = @New WHERE [memb___id] = @Old;
    -- EXEC: en una base sin la migración 7 la función no existe
    IF @Md5 = 1
        EXEC sp_executesql
            N'UPDATE [dbo].[MEMB_INFO] SET [memb__pwd] = [dbo].[fn_WzMd5Password](@pwd, @acc) WHERE [memb___id] = @acc',
            N'@pwd VARCHAR(10), @acc VARCHAR(10)', @pwd = @NewPassword, @acc = @New;
    UPDATE [dbo].[MEMB_STAT]        SET [memb___id] = @New WHERE [memb___id] = @Old;
    UPDATE [dbo].[AccountCharacter] SET [Id] = @New        WHERE [Id] = @Old;

    -- ---------- Personajes y baul ----------
    UPDATE [dbo].[Character]    SET [AccountID] = @New WHERE [AccountID] = @Old;
    UPDATE [dbo].[warehouse]    SET [AccountID] = @New WHERE [AccountID] = @Old;
    UPDATE [dbo].[ExtWarehouse] SET [AccountID] = @New WHERE [AccountID] = @Old;

    -- Banco de joyas (migración 17)
    IF OBJECT_ID('dbo.JewelBank', 'U') IS NOT NULL
        UPDATE [dbo].[JewelBank] SET [Account] = @New WHERE [Account] = @Old;

    -- ---------- Eventos / resets ----------
    UPDATE [dbo].[ResetData]         SET [Account] = @New WHERE [Account] = @Old;
    UPDATE [dbo].[EventEntryCount]   SET [Account] = @New WHERE [Account] = @Old;
    UPDATE [dbo].[EventGoldenArcher] SET [Account] = @New WHERE [Account] = @Old;

    -- ---------- Tablas de la web/API ----------
    -- PlayerBenefitLog: si no se actualiza, la cuenta podria cobrar de nuevo
    -- el bono de bienvenida / promo que ya recibio.
    IF OBJECT_ID('dbo.PlayerBenefitLog', 'U') IS NOT NULL
        UPDATE [dbo].[PlayerBenefitLog] SET [AccountId] = @New WHERE [AccountId] = @Old;
    IF OBJECT_ID('dbo.Payment', 'U') IS NOT NULL
        UPDATE [dbo].[Payment] SET [AccountId] = @New WHERE [AccountId] = @Old;
    IF OBJECT_ID('dbo.WithdrawalRequest', 'U') IS NOT NULL
        UPDATE [dbo].[WithdrawalRequest] SET [AccountId] = @New WHERE [AccountId] = @Old;
    -- AccountProfile y MarketingConsentLog usan memb_guid: no cambian.

    -- Autoria de acciones de admin (solo si la cuenta es admin)
    IF OBJECT_ID('dbo.AdminAuditLog', 'U') IS NOT NULL
        UPDATE [dbo].[AdminAuditLog] SET [AdminUser] = @New WHERE [AdminUser] = @Old;
    IF OBJECT_ID('dbo.News', 'U') IS NOT NULL
    BEGIN
        UPDATE [dbo].[News] SET [CreatedBy] = @New WHERE [CreatedBy] = @Old;
        UPDATE [dbo].[News] SET [UpdatedBy] = @New WHERE [UpdatedBy] = @Old;
    END
    IF OBJECT_ID('dbo.Promotion', 'U') IS NOT NULL
    BEGIN
        UPDATE [dbo].[Promotion] SET [CreatedBy] = @New WHERE [CreatedBy] = @Old;
        UPDATE [dbo].[Promotion] SET [UpdatedBy] = @New WHERE [UpdatedBy] = @Old;
    END
    IF OBJECT_ID('dbo.NewPlayerBenefits', 'U') IS NOT NULL
        UPDATE [dbo].[NewPlayerBenefits] SET [UpdatedBy] = @New WHERE [UpdatedBy] = @Old;

    COMMIT;
    SET CONTEXT_INFO 0x;
    PRINT 'OK: la cuenta "' + @Old + '" ahora se llama "' + @New + '".'
        + CASE WHEN @Md5 = 1 THEN ' Contraseña nueva: ' + @NewPassword ELSE '' END;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    SET CONTEXT_INFO 0x;
    DECLARE @msg NVARCHAR(2048) = ERROR_MESSAGE();
    RAISERROR(@msg, 16, 1);
END CATCH;
