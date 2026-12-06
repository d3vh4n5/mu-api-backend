-- Adjuntos de tickets (comprobantes, capturas). El archivo se guarda en disco,
-- en UPLOADS_DIR (por defecto <api>/uploads, fuera de toda carpeta pública):
-- acá solo van los datos para mostrarlo y la ruta relativa para encontrarlo.
-- StoragePath la arma la API (tickets/<TicketId>/<uuid>.<ext>), nunca el usuario.
-- MessageId NULL = adjunto del mensaje con que se abrió el ticket.
-- Sin FK a SupportTicketMessage: SQL Server no admite dos caminos de
-- borrado en cascada (ticket -> mensaje -> adjunto y ticket -> adjunto).
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[SupportTicketAttachment] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [TicketId] INT NOT NULL,
    [MessageId] INT,
    -- Nombre original (limpio), solo para mostrar
    [FileName] NVARCHAR(120) NOT NULL,
    [ContentType] VARCHAR(60) NOT NULL,
    [Size] INT NOT NULL,
    -- Relativa a UPLOADS_DIR, con barras /
    [StoragePath] VARCHAR(200) NOT NULL,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_SupportTicketAttachment_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_SupportTicketAttachment] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [FK_SupportTicketAttachment_Ticket] FOREIGN KEY ([TicketId]) REFERENCES [dbo].[SupportTicket]([Id]) ON DELETE CASCADE
);

CREATE NONCLUSTERED INDEX [IX_SupportTicketAttachment_Ticket] ON [dbo].[SupportTicketAttachment]([TicketId], [MessageId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
