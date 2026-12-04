-- Beneficios para jugadores: config fija de bienvenida, promos programadas
-- (bienvenida y actividad) y registro de lo otorgado.
-- Hora oficial: GETDATE() del SQL Server (misma que usa WZ_GetAccountLevel).
-- Los triggers no modifican procedimientos originales del servidor.
BEGIN TRY

BEGIN TRAN;

-- Config fija de bienvenida (una sola fila, Id = 1)
CREATE TABLE [dbo].[NewPlayerBenefits] (
    [Id] INT NOT NULL,
    [VipEnabled] BIT NOT NULL CONSTRAINT [DF_NewPlayerBenefits_VipEnabled] DEFAULT 0,
    [VipMode] VARCHAR(10) NOT NULL CONSTRAINT [DF_NewPlayerBenefits_VipMode] DEFAULT 'days',
    [VipDays] INT,
    [VipUntil] DATETIME,
    [BonusPoints] INT NOT NULL CONSTRAINT [DF_NewPlayerBenefits_BonusPoints] DEFAULT 0,
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_NewPlayerBenefits_UpdatedAt] DEFAULT GETDATE(),
    [UpdatedBy] VARCHAR(10),
    CONSTRAINT [PK_NewPlayerBenefits] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [CK_NewPlayerBenefits_Single] CHECK ([Id] = 1),
    CONSTRAINT [CK_NewPlayerBenefits_VipMode] CHECK ([VipMode] IN ('days', 'until'))
);

INSERT INTO [dbo].[NewPlayerBenefits] ([Id]) VALUES (1);

-- Promos programadas
CREATE TABLE [dbo].[Promotion] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [Type] VARCHAR(10) NOT NULL,
    [Name] NVARCHAR(80) NOT NULL,
    [StartsAt] DATETIME NOT NULL,
    [EndsAt] DATETIME NOT NULL,
    [VipEnabled] BIT NOT NULL CONSTRAINT [DF_Promotion_VipEnabled] DEFAULT 0,
    [VipMode] VARCHAR(10) NOT NULL CONSTRAINT [DF_Promotion_VipMode] DEFAULT 'days',
    [VipDays] INT,
    [VipUntil] DATETIME,
    [BonusPoints] INT NOT NULL CONSTRAINT [DF_Promotion_BonusPoints] DEFAULT 0,
    [Cancelled] BIT NOT NULL CONSTRAINT [DF_Promotion_Cancelled] DEFAULT 0,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_Promotion_CreatedAt] DEFAULT GETDATE(),
    [CreatedBy] VARCHAR(10) NOT NULL,
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_Promotion_UpdatedAt] DEFAULT GETDATE(),
    [UpdatedBy] VARCHAR(10),
    CONSTRAINT [PK_Promotion] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [CK_Promotion_Type] CHECK ([Type] IN ('welcome', 'activity')),
    CONSTRAINT [CK_Promotion_VipMode] CHECK ([VipMode] IN ('days', 'until')),
    CONSTRAINT [CK_Promotion_Dates] CHECK ([EndsAt] > [StartsAt])
);

CREATE NONCLUSTERED INDEX [IX_Promotion_Type_Dates] ON [dbo].[Promotion]([Type], [Cancelled], [StartsAt], [EndsAt]);

-- Registro de beneficios otorgados
CREATE TABLE [dbo].[PlayerBenefitLog] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [Kind] VARCHAR(10) NOT NULL,
    [AccountId] VARCHAR(10) NOT NULL,
    [CharacterName] VARCHAR(10),
    [PromotionId] INT,
    [VipDays] INT,
    [VipExpiresBefore] DATETIME,
    [VipExpiresAfter] DATETIME,
    [BonusPoints] INT,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_PlayerBenefitLog_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_PlayerBenefitLog] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [CK_PlayerBenefitLog_Kind] CHECK ([Kind] IN ('welcome', 'character', 'activity'))
);

CREATE NONCLUSTERED INDEX [IX_PlayerBenefitLog_Account] ON [dbo].[PlayerBenefitLog]([AccountId], [CreatedAt]);

-- Una promo de actividad se otorga una sola vez por cuenta
CREATE UNIQUE NONCLUSTERED INDEX [UX_PlayerBenefitLog_Activity] ON [dbo].[PlayerBenefitLog]([PromotionId], [AccountId]) WHERE [Kind] = 'activity';

-- Puntos extra para cada personaje nuevo (WZ_CreateCharacter es el único INSERT del juego)
EXEC(N'
CREATE TRIGGER [dbo].[TR_Character_WelcomeBonus] ON [dbo].[Character]
AFTER INSERT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT OFF;
    -- El seed de desarrollo marca la sesión para no recibir beneficios
    -- (con CONTEXT_INFO: el SQL Server del VPS es anterior a 2016)
    IF SUBSTRING(CONTEXT_INFO(), 1, 20) = CAST(''skip_player_benefits'' AS VARBINARY(20)) RETURN;

    BEGIN TRY
        DECLARE @now DATETIME = GETDATE();
        DECLARE @promoId INT = NULL;
        DECLARE @points INT = 0;

        SELECT TOP 1 @promoId = [Id], @points = [BonusPoints]
        FROM [dbo].[Promotion]
        WHERE [Type] = ''welcome'' AND [Cancelled] = 0
          AND [StartsAt] <= @now AND @now < [EndsAt]
        ORDER BY [StartsAt] DESC;

        IF @promoId IS NULL
            SELECT @points = [BonusPoints] FROM [dbo].[NewPlayerBenefits] WHERE [Id] = 1;

        IF ISNULL(@points, 0) <= 0 RETURN;

        UPDATE c SET [LevelUpPoint] = ISNULL(c.[LevelUpPoint], 0) + @points
        FROM [dbo].[Character] c
        INNER JOIN inserted i ON c.[Name] = i.[Name];

        INSERT INTO [dbo].[PlayerBenefitLog] ([Kind], [AccountId], [CharacterName], [PromotionId], [BonusPoints], [CreatedAt])
        SELECT ''character'', i.[AccountID], i.[Name], @promoId, @points, @now
        FROM inserted i;
    END TRY
    BEGIN CATCH
        -- Nunca impedir la creación del personaje por un beneficio
        RETURN;
    END CATCH
END
');

-- VIP de actividad: al conectarse (WZ_CONNECT_MEMB pone ConnectStat = 1) durante una promo
EXEC(N'
CREATE TRIGGER [dbo].[TR_MembStat_ActivityPromo] ON [dbo].[MEMB_STAT]
AFTER INSERT, UPDATE
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT OFF;
    IF SUBSTRING(CONTEXT_INFO(), 1, 20) = CAST(''skip_player_benefits'' AS VARBINARY(20)) RETURN;

    -- = VIP_LEVEL en api/src/modules/vip/vip-plans.ts (si cambia allá, cambiar acá)
    DECLARE @VIP_LEVEL INT = 2;

    BEGIN TRY
        DECLARE @now DATETIME = GETDATE();
        DECLARE @promoId INT = NULL;
        DECLARE @days INT = NULL;

        SELECT TOP 1 @promoId = [Id], @days = [VipDays]
        FROM [dbo].[Promotion]
        WHERE [Type] = ''activity'' AND [Cancelled] = 0 AND [VipEnabled] = 1
          AND [StartsAt] <= @now AND @now < [EndsAt]
        ORDER BY [StartsAt] DESC;

        IF @promoId IS NULL OR ISNULL(@days, 0) <= 0 RETURN;

        DECLARE @granted TABLE ([AccountId] VARCHAR(10) PRIMARY KEY);

        -- Solo conexiones nuevas (antes desconectado o sin fila) y una vez por promo
        INSERT INTO [dbo].[PlayerBenefitLog] ([Kind], [AccountId], [PromotionId], [VipDays], [CreatedAt])
        OUTPUT inserted.[AccountId] INTO @granted ([AccountId])
        SELECT DISTINCT ''activity'', i.[memb___id], @promoId, @days, @now
        FROM inserted i
        LEFT JOIN deleted d ON d.[memb___id] = i.[memb___id]
        WHERE i.[ConnectStat] = 1
          AND (d.[memb___id] IS NULL OR ISNULL(d.[ConnectStat], 0) <> 1)
          AND EXISTS (SELECT 1 FROM [dbo].[MEMB_INFO] m WHERE m.[memb___id] = i.[memb___id])
          AND NOT EXISTS (
              SELECT 1 FROM [dbo].[PlayerBenefitLog] l WITH (UPDLOCK, HOLDLOCK)
              WHERE l.[Kind] = ''activity'' AND l.[PromotionId] = @promoId AND l.[AccountId] = i.[memb___id]
          );

        IF NOT EXISTS (SELECT 1 FROM @granted) RETURN;

        -- Acumulación: si el VIP está vigente se suma a su vencimiento; si no, desde ahora
        UPDATE l SET
            [VipExpiresBefore] = CASE WHEN m.[AccountLevel] > 0 AND m.[AccountExpireDate] > @now THEN m.[AccountExpireDate] END,
            [VipExpiresAfter] = DATEADD(DAY, @days,
                CASE WHEN m.[AccountLevel] > 0 AND m.[AccountExpireDate] > @now THEN m.[AccountExpireDate] ELSE @now END)
        FROM [dbo].[PlayerBenefitLog] l
        INNER JOIN @granted g ON g.[AccountId] = l.[AccountId]
        INNER JOIN [dbo].[MEMB_INFO] m ON m.[memb___id] = l.[AccountId]
        WHERE l.[Kind] = ''activity'' AND l.[PromotionId] = @promoId;

        UPDATE m SET [AccountLevel] = @VIP_LEVEL, [AccountExpireDate] = l.[VipExpiresAfter]
        FROM [dbo].[MEMB_INFO] m
        INNER JOIN @granted g ON g.[AccountId] = m.[memb___id]
        INNER JOIN [dbo].[PlayerBenefitLog] l
            ON l.[AccountId] = m.[memb___id] AND l.[Kind] = ''activity'' AND l.[PromotionId] = @promoId;
    END TRY
    BEGIN CATCH
        -- Nunca impedir el ingreso al juego por un beneficio
        RETURN;
    END CATCH
END
');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
