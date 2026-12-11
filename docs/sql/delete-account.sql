-- =====================================================================
-- ELIMINAR una CUENTA y todos sus PERSONAJES (no se puede deshacer)
-- Compatible con SQL Server 2008+ (sin THROW / STRING_AGG).
--
-- Borra: la cuenta, su estado, sus personajes, el baúl, amigos y mensajes,
-- rankings, resets, eventos y la membresía de guild.
-- Si un personaje es MAESTRO de una guild, la guild se disuelve
-- (solo si @DisolverGuilds = 1; si no, el script se detiene).
--
-- NO borra (a propósito):
--   * Payment          -> historial de cobros, se necesita para facturar.
--   * PlayerBenefitLog -> si se borra, una cuenta nueva con el mismo
--                         nombre podría cobrar otra vez los bonos.
--   * AdminAuditLog / News / Promotion -> autoría de acciones de admin.
--   * WithdrawalRequest -> pedidos de arrepentimiento (constancia legal).
--
-- Requisitos: la cuenta tiene que estar DESCONECTADA del juego.
-- Recomendado: hacer un backup antes.
--
-- Uso: cambiar @Account (y @DisolverGuilds si hace falta) y ejecutar todo.
-- =====================================================================
-- Base del juego: si en el VPS se llama distinto, cambiar este USE.
USE [MuOnline99b];
GO
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;  -- lo exigen índices de la base (sqlcmd lo trae en OFF)
SET ANSI_NULLS ON;
SET XACT_ABORT ON;

DECLARE @Account        VARCHAR(10) = 'cuenta';
DECLARE @DisolverGuilds BIT         = 0;  -- 1 = si un personaje es maestro, borrar su guild

DECLARE @Chars TABLE ([Name] VARCHAR(10) PRIMARY KEY);
DECLARE @Guids TABLE ([GUID] INT PRIMARY KEY);
DECLARE @Guilds TABLE ([G_Name] VARCHAR(8) PRIMARY KEY);   -- guilds que se disuelven
DECLARE @Touched TABLE ([G_Name] VARCHAR(8) PRIMARY KEY);  -- guilds que pierden miembros
DECLARE @list VARCHAR(400);

BEGIN TRY
    -- ---------- Validaciones ----------
    IF OBJECT_ID('dbo.MEMB_INFO', 'U') IS NULL OR OBJECT_ID('dbo.Character', 'U') IS NULL
        RAISERROR('Esta no es la base del juego (falta MEMB_INFO/Character). Revisar el USE del principio.', 16, 1);

    IF NOT EXISTS (SELECT 1 FROM [dbo].[MEMB_INFO] WHERE [memb___id] = @Account)
        RAISERROR('No existe la cuenta "%s".', 16, 1, @Account);

    IF EXISTS (SELECT 1 FROM [dbo].[MEMB_STAT] WHERE [memb___id] = @Account AND [ConnectStat] = 1)
        RAISERROR('La cuenta "%s" esta conectada. Desconectala antes de borrarla.', 16, 1, @Account);

    INSERT INTO @Chars ([Name])
    SELECT [Name] FROM [dbo].[Character] WHERE [AccountID] = @Account;

    INSERT INTO @Guids ([GUID])
    SELECT g.[GUID] FROM [dbo].[T_CGuid] g JOIN @Chars c ON c.[Name] = g.[Name];

    INSERT INTO @Guilds ([G_Name])
    SELECT g.[G_Name] FROM [dbo].[Guild] g JOIN @Chars c ON c.[Name] = g.[G_Master];

    IF EXISTS (SELECT 1 FROM @Guilds) AND @DisolverGuilds = 0
    BEGIN
        SET @list = '';
        SELECT @list = @list + CASE WHEN @list = '' THEN '' ELSE ', ' END + [G_Name] FROM @Guilds;
        RAISERROR('Un personaje es maestro de guild (%s). Poné @DisolverGuilds = 1 para disolverla, o pasale el liderazgo a otro antes.', 16, 1, @list);
    END

    INSERT INTO @Touched ([G_Name])
    SELECT DISTINCT gm.[G_Name] FROM [dbo].[GuildMember] gm JOIN @Chars c ON c.[Name] = gm.[Name]
    WHERE gm.[G_Name] NOT IN (SELECT [G_Name] FROM @Guilds);

    BEGIN TRAN;

    -- ---------- Guilds ----------
    DELETE gm FROM [dbo].[GuildMember] gm JOIN @Guilds g ON g.[G_Name] = gm.[G_Name];
    DELETE gu FROM [dbo].[Guild]       gu JOIN @Guilds g ON g.[G_Name] = gu.[G_Name];
    DELETE gm FROM [dbo].[GuildMember] gm JOIN @Chars c  ON c.[Name]   = gm.[Name];
    UPDATE gu SET [MemberCount] = (SELECT COUNT(*) FROM [dbo].[GuildMember] m WHERE m.[G_Name] = gu.[G_Name])
    FROM [dbo].[Guild] gu JOIN @Touched t ON t.[G_Name] = gu.[G_Name];

    -- ---------- Amigos / mensajes ----------
    -- Los suyos (por GUID) y los que otros jugadores tienen con estos personajes
    DELETE x FROM [dbo].[T_FriendMail] x JOIN @Guids g ON g.[GUID] = x.[GUID];
    DELETE x FROM [dbo].[T_FriendList] x JOIN @Guids g ON g.[GUID] = x.[GUID];
    DELETE x FROM [dbo].[T_WaitFriend] x JOIN @Guids g ON g.[GUID] = x.[GUID];
    DELETE x FROM [dbo].[T_FriendMain] x JOIN @Guids g ON g.[GUID] = x.[GUID];
    DELETE x FROM [dbo].[T_FriendList] x JOIN @Chars c ON c.[Name] = x.[FriendName];
    DELETE x FROM [dbo].[T_WaitFriend] x JOIN @Chars c ON c.[Name] = x.[FriendName];
    DELETE x FROM [dbo].[T_CGuid]      x JOIN @Chars c ON c.[Name] = x.[Name];

    -- ---------- Datos por personaje ----------
    DELETE x FROM [dbo].[OptionData]         x JOIN @Chars c ON c.[Name] = x.[Name];
    DELETE x FROM [dbo].[CustomPick]         x JOIN @Chars c ON c.[Name] = x.[Name];
    DELETE x FROM [dbo].[RankingDuel]        x JOIN @Chars c ON c.[Name] = x.[Name];
    DELETE x FROM [dbo].[RankingDevilSquare] x JOIN @Chars c ON c.[Name] = x.[Name];
    DELETE x FROM [dbo].[RankingChaosCastle] x JOIN @Chars c ON c.[Name] = x.[Name];
    DELETE x FROM [dbo].[RankingBloodCastle] x JOIN @Chars c ON c.[Name] = x.[Name];

    -- ---------- Datos por cuenta ----------
    DELETE FROM [dbo].[ResetData]         WHERE [Account] = @Account;
    DELETE FROM [dbo].[EventEntryCount]   WHERE [Account] = @Account;
    DELETE FROM [dbo].[EventGoldenArcher] WHERE [Account] = @Account;
    DELETE FROM [dbo].[warehouse]         WHERE [AccountID] = @Account;
    DELETE FROM [dbo].[ExtWarehouse]      WHERE [AccountID] = @Account;

    -- Banco de joyas (migración 17)
    IF OBJECT_ID('dbo.JewelBank', 'U') IS NOT NULL
        DELETE FROM [dbo].[JewelBank] WHERE [Account] = @Account;

    -- ---------- Perfil web (migración 8) ----------
    -- Se borran los datos personales (celular, país) y el historial de
    -- consentimiento: con la cuenta borrada ya no hay a quién escribirle.
    IF OBJECT_ID('dbo.AccountProfile', 'U') IS NOT NULL
        DELETE p FROM [dbo].[AccountProfile] p
        JOIN [dbo].[MEMB_INFO] m ON m.[memb_guid] = p.[MembGuid]
        WHERE m.[memb___id] = @Account;
    IF OBJECT_ID('dbo.MarketingConsentLog', 'U') IS NOT NULL
        DELETE l FROM [dbo].[MarketingConsentLog] l
        JOIN [dbo].[MEMB_INFO] m ON m.[memb_guid] = l.[MembGuid]
        WHERE m.[memb___id] = @Account;

    -- ---------- Personajes y cuenta ----------
    DELETE FROM [dbo].[Character]        WHERE [AccountID] = @Account;
    DELETE FROM [dbo].[AccountCharacter] WHERE [Id] = @Account;
    DELETE FROM [dbo].[MEMB_STAT]        WHERE [memb___id] = @Account;
    DELETE FROM [dbo].[MEMB_INFO]        WHERE [memb___id] = @Account;

    COMMIT;

    SET @list = '';
    SELECT @list = @list + CASE WHEN @list = '' THEN '' ELSE ', ' END + [Name] FROM @Chars;
    PRINT 'OK: cuenta "' + @Account + '" eliminada. Personajes borrados: '
        + CASE WHEN @list = '' THEN '(ninguno)' ELSE @list END + '.';
    SET @list = '';
    SELECT @list = @list + CASE WHEN @list = '' THEN '' ELSE ', ' END + [G_Name] FROM @Guilds;
    IF @list <> '' PRINT 'Guilds disueltas: ' + @list + '.';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    DECLARE @msg NVARCHAR(2048) = ERROR_MESSAGE();
    RAISERROR(@msg, 16, 1);
END CATCH;
