-- Roles del panel web: cada miembro del equipo tiene un rol y cada rol sus
-- permisos (catálogo en src/common/permissions/permissions.ts).
-- Vale solo para la web: no cambia ctl1_code ni los poderes dentro del juego.
-- El rol Dueño (IsOwner) tiene todo y no guarda permisos; la primera cuenta
-- dueña la asigna la API al arrancar (ADMIN_OWNER).
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[AdminRole] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [Name] NVARCHAR(40) NOT NULL,
    [IsOwner] BIT NOT NULL CONSTRAINT [DF_AdminRole_IsOwner] DEFAULT 0,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_AdminRole_CreatedAt] DEFAULT GETDATE(),
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_AdminRole_UpdatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_AdminRole] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [UQ_AdminRole_Name] UNIQUE NONCLUSTERED ([Name])
);

CREATE TABLE [dbo].[AdminRolePermission] (
    [RoleId] INT NOT NULL,
    [Permission] VARCHAR(40) NOT NULL,
    CONSTRAINT [PK_AdminRolePermission] PRIMARY KEY CLUSTERED ([RoleId], [Permission]),
    CONSTRAINT [FK_AdminRolePermission_Role] FOREIGN KEY ([RoleId])
        REFERENCES [dbo].[AdminRole]([Id]) ON DELETE CASCADE
);

-- Sin cascada: no se puede borrar un rol que tenga personas
CREATE TABLE [dbo].[AdminMember] (
    [AccountId] VARCHAR(10) NOT NULL,
    [RoleId] INT NOT NULL,
    -- Cuenta que lo agregó, o 'sistema'
    [AddedBy] VARCHAR(10) NOT NULL,
    [AddedAt] DATETIME NOT NULL CONSTRAINT [DF_AdminMember_AddedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_AdminMember] PRIMARY KEY CLUSTERED ([AccountId]),
    CONSTRAINT [FK_AdminMember_Role] FOREIGN KEY ([RoleId]) REFERENCES [dbo].[AdminRole]([Id])
);

CREATE NONCLUSTERED INDEX [IX_AdminMember_Role] ON [dbo].[AdminMember]([RoleId]);

INSERT INTO [dbo].[AdminRole] ([Name], [IsOwner]) VALUES
    (N'Dueño', 1), (N'Administrador', 0), (N'Soporte', 0), (N'GM', 0), (N'Editor', 0);

INSERT INTO [dbo].[AdminRolePermission] ([RoleId], [Permission])
SELECT r.[Id], p.[Permission] FROM [dbo].[AdminRole] r
CROSS JOIN (VALUES
    ('search.view'),
    ('accounts.ban'),
    ('accounts.verify'),
    ('characters.ban'),
    ('characters.edit'),
    ('characters.gm'),
    ('tickets.view'),
    ('tickets.reply'),
    ('notices.view'),
    ('notices.manage'),
    ('online.view'),
    ('stats.view'),
    ('web.view'),
    ('audit.view'),
    ('gm.view'),
    ('vip.view'),
    ('vip.manage'),
    ('payments.view'),
    ('payments.manage'),
    ('benefits.view'),
    ('benefits.manage'),
    ('play.view'),
    ('play.manage'),
    ('news.view'),
    ('news.manage'),
    ('updates.view')
) p([Permission])
WHERE r.[Name] = N'Administrador';

INSERT INTO [dbo].[AdminRolePermission] ([RoleId], [Permission])
SELECT r.[Id], p.[Permission] FROM [dbo].[AdminRole] r
CROSS JOIN (VALUES
    ('search.view'),
    ('tickets.view'),
    ('tickets.reply'),
    ('notices.view'),
    ('notices.manage')
) p([Permission])
WHERE r.[Name] = N'Soporte';

INSERT INTO [dbo].[AdminRolePermission] ([RoleId], [Permission])
SELECT r.[Id], p.[Permission] FROM [dbo].[AdminRole] r
CROSS JOIN (VALUES
    ('search.view'),
    ('accounts.ban'),
    ('characters.ban'),
    ('online.view'),
    ('gm.view')
) p([Permission])
WHERE r.[Name] = N'GM';

INSERT INTO [dbo].[AdminRolePermission] ([RoleId], [Permission])
SELECT r.[Id], p.[Permission] FROM [dbo].[AdminRole] r
CROSS JOIN (VALUES
    ('news.view'),
    ('news.manage')
) p([Permission])
WHERE r.[Name] = N'Editor';

-- Los administradores actuales siguen entrando al panel
INSERT INTO [dbo].[AdminMember] ([AccountId], [RoleId], [AddedBy])
SELECT DISTINCT m.[memb___id], r.[Id], 'sistema'
FROM [dbo].[MEMB_INFO] m
CROSS JOIN [dbo].[AdminRole] r
WHERE m.[ctl1_code] IN ('8', '32') AND r.[Name] = N'Administrador';

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
