BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[OnlineSnapshot] ADD [WebAccounts] INT NOT NULL CONSTRAINT [DF_OnlineSnapshot_WebAccounts] DEFAULT 0;

-- CreateTable
CREATE TABLE [dbo].[PlayAccessSetting] (
    [Id] INT NOT NULL,
    [Mode] VARCHAR(10) NOT NULL CONSTRAINT [DF_PlayAccessSetting_Mode] DEFAULT 'admins',
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_PlayAccessSetting_UpdatedAt] DEFAULT CURRENT_TIMESTAMP,
    [UpdatedBy] VARCHAR(10),
    CONSTRAINT [PK_PlayAccessSetting] PRIMARY KEY CLUSTERED ([Id])
);

-- CreateTable
CREATE TABLE [dbo].[PlayAccessAccount] (
    [Account] VARCHAR(10) NOT NULL,
    [AddedAt] DATETIME NOT NULL CONSTRAINT [DF_PlayAccessAccount_AddedAt] DEFAULT CURRENT_TIMESTAMP,
    [AddedBy] VARCHAR(10) NOT NULL,
    CONSTRAINT [PK_PlayAccessAccount] PRIMARY KEY CLUSTERED ([Account])
);

-- Hasta ahora entraban también los VIP 3 vigentes: quedan habilitados en la lista para no cortarles el acceso.
INSERT INTO [dbo].[PlayAccessSetting] ([Id], [Mode]) VALUES (1, 'list');
INSERT INTO [dbo].[PlayAccessAccount] ([Account], [AddedBy])
SELECT [memb___id], 'sistema' FROM [dbo].[MEMB_INFO]
WHERE [AccountLevel] >= 3 AND [AccountExpireDate] > GETDATE();

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
