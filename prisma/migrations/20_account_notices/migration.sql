-- Avisos del staff a una cuenta: el jugador los ve en un cartel al abrir
-- "Mi cuenta" y no puede responderlos. ReadAt (cuándo tocó "Entendido") solo
-- lo ve el panel admin.
-- Fechas con GETDATE(): hora oficial del SQL Server.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[AccountNotice] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [AccountId] VARCHAR(10) NOT NULL,
    [Subject] NVARCHAR(120) NOT NULL,
    [Message] NVARCHAR(2000) NOT NULL,
    -- Cuenta admin que lo mandó (el jugador ve el personaje GM)
    [SentBy] VARCHAR(10) NOT NULL,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_AccountNotice_CreatedAt] DEFAULT GETDATE(),
    -- NULL = todavía no lo leyó
    [ReadAt] DATETIME,
    -- IP de la web al marcarlo leído
    [ReadIp] VARCHAR(45),
    CONSTRAINT [PK_AccountNotice] PRIMARY KEY CLUSTERED ([Id])
);

CREATE NONCLUSTERED INDEX [IX_AccountNotice_Account_Read] ON [dbo].[AccountNotice]([AccountId], [ReadAt]);
CREATE NONCLUSTERED INDEX [IX_AccountNotice_CreatedAt] ON [dbo].[AccountNotice]([CreatedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
