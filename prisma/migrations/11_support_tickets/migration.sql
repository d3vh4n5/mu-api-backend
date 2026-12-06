-- Tickets de soporte que los jugadores abren desde "Mi cuenta" (antes era un
-- mailto). Los admins los ven en /admin; al abrirse se manda aviso por mail
-- (no-reply) al jugador, a los admins y a SUPPORT_EMAIL.
-- Fechas con GETDATE(): hora oficial del SQL Server.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[SupportTicket] (
    [Id] INT NOT NULL IDENTITY(1,1),
    -- Código que se le da al jugador (TCK-XXXXXXXX)
    [Code] VARCHAR(16) NOT NULL,
    [AccountId] VARCHAR(10) NOT NULL,
    -- Correo de la cuenta al momento de abrirlo
    [Email] VARCHAR(100),
    [Subject] NVARCHAR(120) NOT NULL,
    [Message] NVARCHAR(2000) NOT NULL,
    -- open | closed
    [Status] VARCHAR(12) NOT NULL CONSTRAINT [DF_SupportTicket_Status] DEFAULT 'open',
    -- Respuesta del staff (la ve el jugador en "Mi cuenta")
    [Reply] NVARCHAR(2000),
    [RepliedBy] VARCHAR(10),
    [RepliedAt] DATETIME,
    [ClosedAt] DATETIME,
    [Ip] VARCHAR(45),
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_SupportTicket_CreatedAt] DEFAULT GETDATE(),
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_SupportTicket_UpdatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_SupportTicket] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [UQ_SupportTicket_Code] UNIQUE NONCLUSTERED ([Code])
);

CREATE NONCLUSTERED INDEX [IX_SupportTicket_Status_Created] ON [dbo].[SupportTicket]([Status], [CreatedAt]);
CREATE NONCLUSTERED INDEX [IX_SupportTicket_Account_Created] ON [dbo].[SupportTicket]([AccountId], [CreatedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
