-- Tickets como conversación: el jugador y el staff se responden por turnos.
-- SupportTicket.Message sigue siendo el primer mensaje; las respuestas van
-- en SupportTicketMessage. La respuesta única anterior (Reply) se pasa al
-- hilo y se borran sus columnas.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[SupportTicketMessage] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [TicketId] INT NOT NULL,
    -- player | staff
    [Author] VARCHAR(10) NOT NULL,
    -- Cuenta que escribió (jugador o admin)
    [AuthorName] VARCHAR(10) NOT NULL,
    [Body] NVARCHAR(2000) NOT NULL,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_SupportTicketMessage_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_SupportTicketMessage] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [FK_SupportTicketMessage_Ticket] FOREIGN KEY ([TicketId]) REFERENCES [dbo].[SupportTicket]([Id]) ON DELETE CASCADE
);

CREATE NONCLUSTERED INDEX [IX_SupportTicketMessage_Ticket] ON [dbo].[SupportTicketMessage]([TicketId], [CreatedAt]);

-- Quién escribió último: player = espera al staff, staff = respondido
ALTER TABLE [dbo].[SupportTicket] ADD [LastAuthor] VARCHAR(10) NOT NULL CONSTRAINT [DF_SupportTicket_LastAuthor] DEFAULT 'player';

EXEC('
INSERT INTO [dbo].[SupportTicketMessage] ([TicketId], [Author], [AuthorName], [Body], [CreatedAt])
SELECT [Id], ''staff'', ISNULL([RepliedBy], ''staff''), [Reply], ISNULL([RepliedAt], [UpdatedAt])
FROM [dbo].[SupportTicket]
WHERE [Reply] IS NOT NULL;

UPDATE [dbo].[SupportTicket] SET [LastAuthor] = ''staff'' WHERE [Reply] IS NOT NULL;
');

ALTER TABLE [dbo].[SupportTicket] DROP COLUMN [Reply], [RepliedBy], [RepliedAt];

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
