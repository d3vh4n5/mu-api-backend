-- Noticias: votaciones (categoría 'votacion'), reacciones y comentarios.
-- Reacciones y comentarios se activan por noticia (apagados por defecto).
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[News] ADD
    [AllowReactions] BIT NOT NULL CONSTRAINT [DF_News_AllowReactions] DEFAULT 0,
    [AllowComments] BIT NOT NULL CONSTRAINT [DF_News_AllowComments] DEFAULT 0;

-- Una fila por noticia de votación
CREATE TABLE [dbo].[NewsPoll] (
    [NewsId] INT NOT NULL,
    -- NULL = abierta hasta que el staff la cierre
    [ClosesAt] DATETIME,
    [MinAccountAgeDays] INT NOT NULL CONSTRAINT [DF_NewsPoll_MinAccountAgeDays] DEFAULT 7,
    [MinResets] INT NOT NULL CONSTRAINT [DF_NewsPoll_MinResets] DEFAULT 0,
    [MinOnlineHours] INT NOT NULL CONSTRAINT [DF_NewsPoll_MinOnlineHours] DEFAULT 0,
    CONSTRAINT [PK_NewsPoll] PRIMARY KEY CLUSTERED ([NewsId]),
    CONSTRAINT [FK_NewsPoll_News] FOREIGN KEY ([NewsId]) REFERENCES [dbo].[News]([Id]) ON DELETE CASCADE
);

CREATE TABLE [dbo].[NewsPollOption] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [NewsId] INT NOT NULL,
    [Position] TINYINT NOT NULL,
    [Label] NVARCHAR(80) NOT NULL,
    CONSTRAINT [PK_NewsPollOption] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [FK_NewsPollOption_Poll] FOREIGN KEY ([NewsId]) REFERENCES [dbo].[NewsPoll]([NewsId]) ON DELETE CASCADE
);

CREATE NONCLUSTERED INDEX [IX_NewsPollOption_NewsId] ON [dbo].[NewsPollOption]([NewsId], [Position]);

-- Un voto por cuenta (UX_). Las IPs solo se muestran en el admin.
CREATE TABLE [dbo].[NewsPollVote] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [NewsId] INT NOT NULL,
    [OptionId] INT NOT NULL,
    [Account] VARCHAR(10) NOT NULL,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_NewsPollVote_CreatedAt] DEFAULT GETDATE(),
    -- IP de la web al votar
    [WebIp] VARCHAR(45),
    -- MEMB_STAT.IP al votar; NULL si era la IP del puente del cliente web
    [GameIp] VARCHAR(15),
    [Annulled] BIT NOT NULL CONSTRAINT [DF_NewsPollVote_Annulled] DEFAULT 0,
    [AnnulledBy] VARCHAR(10),
    [AnnulledAt] DATETIME,
    CONSTRAINT [PK_NewsPollVote] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [FK_NewsPollVote_Poll] FOREIGN KEY ([NewsId]) REFERENCES [dbo].[NewsPoll]([NewsId]) ON DELETE CASCADE,
    CONSTRAINT [FK_NewsPollVote_Option] FOREIGN KEY ([OptionId]) REFERENCES [dbo].[NewsPollOption]([Id])
);

CREATE UNIQUE NONCLUSTERED INDEX [UX_NewsPollVote_NewsId_Account] ON [dbo].[NewsPollVote]([NewsId], [Account]);
CREATE NONCLUSTERED INDEX [IX_NewsPollVote_OptionId] ON [dbo].[NewsPollVote]([OptionId]);

-- Una reacción por cuenta y noticia
CREATE TABLE [dbo].[NewsReaction] (
    [NewsId] INT NOT NULL,
    [Account] VARCHAR(10) NOT NULL,
    -- like | dislike | love | haha | wow | sad | angry | fire | party | think
    [Reaction] VARCHAR(10) NOT NULL,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_NewsReaction_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_NewsReaction] PRIMARY KEY CLUSTERED ([NewsId], [Account]),
    CONSTRAINT [FK_NewsReaction_News] FOREIGN KEY ([NewsId]) REFERENCES [dbo].[News]([Id]) ON DELETE CASCADE
);

-- Firmados con un personaje de la cuenta; borrado lógico
CREATE TABLE [dbo].[NewsComment] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [NewsId] INT NOT NULL,
    [Account] VARCHAR(10) NOT NULL,
    [CharacterName] VARCHAR(10) NOT NULL,
    [Body] NVARCHAR(500) NOT NULL,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_NewsComment_CreatedAt] DEFAULT GETDATE(),
    [DeletedAt] DATETIME,
    [DeletedBy] VARCHAR(10),
    CONSTRAINT [PK_NewsComment] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [FK_NewsComment_News] FOREIGN KEY ([NewsId]) REFERENCES [dbo].[News]([Id]) ON DELETE CASCADE
);

CREATE NONCLUSTERED INDEX [IX_NewsComment_NewsId_Id] ON [dbo].[NewsComment]([NewsId], [Id]);
CREATE NONCLUSTERED INDEX [IX_NewsComment_Account_CreatedAt] ON [dbo].[NewsComment]([Account], [CreatedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
