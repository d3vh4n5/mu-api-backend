BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[OnlineSnapshot] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [CapturedAt] DATETIME NOT NULL CONSTRAINT [DF_OnlineSnapshot_CapturedAt] DEFAULT CURRENT_TIMESTAMP,
    [Accounts] INT NOT NULL,
    CONSTRAINT [PK_OnlineSnapshot] PRIMARY KEY CLUSTERED ([Id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [IX_OnlineSnapshot_CapturedAt] ON [dbo].[OnlineSnapshot]([CapturedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

