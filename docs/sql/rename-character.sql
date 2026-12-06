-- =====================================================================
-- Cambiar el nombre de un PERSONAJE
-- Compatible con SQL Server 2008+ (sin THROW / STRING_AGG).
--
-- Requisitos:
--   * La cuenta dueña del personaje tiene que estar DESCONECTADA
--     (si no, el GameServer pisa los datos al guardar con el nombre viejo).
--   * El nombre nuevo no puede existir en Character.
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

DECLARE @Old VARCHAR(10) = 'NombreViejo';
DECLARE @New VARCHAR(10) = 'NombreNuevo';

DECLARE @Account VARCHAR(10);

BEGIN TRY
    -- ---------- Validaciones ----------
    IF OBJECT_ID('dbo.MEMB_INFO', 'U') IS NULL OR OBJECT_ID('dbo.Character', 'U') IS NULL
        RAISERROR('Esta no es la base del juego (falta MEMB_INFO/Character). Revisar el USE del principio.', 16, 1);

    IF @New IS NULL OR LEN(@New) < 3 OR LEN(@New) > 10 OR @New LIKE '%[^a-zA-Z0-9]%'
        RAISERROR('El nombre nuevo debe tener entre 3 y 10 caracteres alfanumericos.', 16, 1);

    SELECT @Account = [AccountID] FROM [dbo].[Character] WHERE [Name] = @Old;
    IF @Account IS NULL
        RAISERROR('No existe el personaje "%s".', 16, 1, @Old);

    -- "Name <> @Old" permite cambiar solo mayusculas/minusculas (Eva -> EVA)
    IF EXISTS (SELECT 1 FROM [dbo].[Character] WHERE [Name] = @New AND [Name] <> @Old COLLATE Latin1_General_BIN)
        RAISERROR('Ya existe un personaje llamado "%s".', 16, 1, @New);

    IF EXISTS (SELECT 1 FROM [dbo].[MEMB_STAT] WHERE [memb___id] = @Account AND [ConnectStat] = 1)
        RAISERROR('La cuenta "%s" esta conectada. Desconectala antes de renombrar.', 16, 1, @Account);

    BEGIN TRAN;

    -- Restos huerfanos con el nombre nuevo (de un personaje borrado) chocarian con las PK
    IF NOT EXISTS (SELECT 1 FROM [dbo].[Character] WHERE [Name] = @New)
    BEGIN
        DELETE FROM [dbo].[OptionData]         WHERE [Name] = @New;
        DELETE FROM [dbo].[CustomPick]         WHERE [Name] = @New;
        DELETE FROM [dbo].[RankingDuel]        WHERE [Name] = @New;
        DELETE FROM [dbo].[RankingDevilSquare] WHERE [Name] = @New;
        DELETE FROM [dbo].[RankingChaosCastle] WHERE [Name] = @New;
        DELETE FROM [dbo].[RankingBloodCastle] WHERE [Name] = @New;
        DELETE FROM [dbo].[GuildMember]        WHERE [Name] = @New;
    END

    -- ---------- Personaje ----------
    UPDATE [dbo].[Character] SET [Name] = @New WHERE [Name] = @Old;

    -- ---------- Slots de la cuenta ----------
    UPDATE [dbo].[AccountCharacter] SET
        [GameID1] = CASE WHEN [GameID1] = @Old THEN @New ELSE [GameID1] END,
        [GameID2] = CASE WHEN [GameID2] = @Old THEN @New ELSE [GameID2] END,
        [GameID3] = CASE WHEN [GameID3] = @Old THEN @New ELSE [GameID3] END,
        [GameID4] = CASE WHEN [GameID4] = @Old THEN @New ELSE [GameID4] END,
        [GameID5] = CASE WHEN [GameID5] = @Old THEN @New ELSE [GameID5] END,
        [GameIDC] = CASE WHEN [GameIDC] = @Old THEN @New ELSE [GameIDC] END
    WHERE [Id] = @Account;

    -- ---------- Guild ----------
    UPDATE [dbo].[GuildMember] SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[Guild]       SET [G_Master] = @New WHERE [G_Master] = @Old;

    -- ---------- Amigos / mensajes ----------
    UPDATE [dbo].[T_CGuid]      SET [Name] = @New       WHERE [Name] = @Old;
    UPDATE [dbo].[T_FriendMain] SET [Name] = @New       WHERE [Name] = @Old;
    UPDATE [dbo].[T_FriendList] SET [FriendName] = @New WHERE [FriendName] = @Old;
    UPDATE [dbo].[T_WaitFriend] SET [FriendName] = @New WHERE [FriendName] = @Old;
    UPDATE [dbo].[T_FriendMail] SET [FriendName] = @New WHERE [FriendName] = @Old;

    -- ---------- Opciones, rankings, eventos ----------
    UPDATE [dbo].[OptionData]         SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[CustomPick]         SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[RankingDuel]        SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[RankingDevilSquare] SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[RankingChaosCastle] SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[RankingBloodCastle] SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[ResetData]          SET [Name] = @New WHERE [Name] = @Old;
    UPDATE [dbo].[EventEntryCount]    SET [Name] = @New WHERE [Name] = @Old;

    -- ---------- Tablas de la web/API ----------
    IF OBJECT_ID('dbo.PlayerBenefitLog', 'U') IS NOT NULL
        UPDATE [dbo].[PlayerBenefitLog] SET [CharacterName] = @New WHERE [CharacterName] = @Old;

    COMMIT;
    PRINT 'OK: "' + @Old + '" ahora se llama "' + @New + '" (cuenta ' + @Account + ').';
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    DECLARE @msg NVARCHAR(2048) = ERROR_MESSAGE();
    RAISERROR(@msg, 16, 1);
END CATCH;
