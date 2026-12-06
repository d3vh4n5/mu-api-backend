BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[WebEvent] (
    [Id] BIGINT NOT NULL IDENTITY(1,1),
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_WebEvent_CreatedAt] DEFAULT CURRENT_TIMESTAMP,
    [Type] VARCHAR(12) NOT NULL,
    [Path] NVARCHAR(200) NOT NULL,
    [Label] NVARCHAR(100),
    [Target] NVARCHAR(300),
    [Area] VARCHAR(12),
    [Referrer] NVARCHAR(100),
    [Source] NVARCHAR(60),
    [Visitor] CHAR(16) NOT NULL,
    [Session] VARCHAR(16) NOT NULL,
    [Entry] BIT NOT NULL CONSTRAINT [DF_WebEvent_Entry] DEFAULT 0,
    [Device] VARCHAR(8) NOT NULL,
    [Browser] VARCHAR(16) NOT NULL,
    [Os] VARCHAR(16) NOT NULL,
    [Country] CHAR(2),
    [LoggedIn] BIT NOT NULL CONSTRAINT [DF_WebEvent_LoggedIn] DEFAULT 0,
    [DurationMs] INT,
    [Scroll] TINYINT,
    CONSTRAINT [PK_WebEvent] PRIMARY KEY CLUSTERED ([Id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [IX_WebEvent_CreatedAt] ON [dbo].[WebEvent]([CreatedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [IX_WebEvent_Type_CreatedAt] ON [dbo].[WebEvent]([Type], [CreatedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
