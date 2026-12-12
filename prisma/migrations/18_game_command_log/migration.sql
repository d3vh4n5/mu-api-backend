-- Hasta dónde leyó la API cada carpeta LOG\COMMAND_LOG de los GameServers.
-- Los comandos de GM que encuentra los guarda en AdminAuditLog (Action 'game.*').
BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[GameCommandLogCursor] (
    [Server] VARCHAR(20) NOT NULL,
    [FileDate] CHAR(10) NOT NULL,
    [Offset] BIGINT NOT NULL CONSTRAINT [DF_GameCommandLogCursor_Offset] DEFAULT 0,
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_GameCommandLogCursor_UpdatedAt] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [PK_GameCommandLogCursor] PRIMARY KEY CLUSTERED ([Server])
);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
