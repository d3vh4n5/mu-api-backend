-- Registro con datos completos y verificación de email.
--  * memb_name pasa de 10 a 100 caracteres (nombre completo). Ni el
--    JoinServer ni el GameServer lo leen.
--  * AccountProfile: país, celular (E.164), consentimiento de promociones,
--    aceptación de términos y fecha de verificación del email.
--  * MarketingConsentLog: historial de altas/bajas de promociones (prueba
--    del consentimiento, Ley 25.326).
--  * WithdrawalRequest: pedidos del botón de arrepentimiento (Res. 424/2020).
-- La cuenta sin verificar queda con MEMB_INFO.bloc_code = '2': el JoinServer
-- no deja entrar si bloc_code <> 0. Los baneos usan ctl1_code, no se mezclan.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[MEMB_INFO] ALTER COLUMN [memb_name] VARCHAR(100) NOT NULL;

-- Una fila por cuenta registrada desde la web nueva (las viejas no tienen).
-- Clave memb_guid: no cambia si se renombra la cuenta.
CREATE TABLE [dbo].[AccountProfile] (
    [MembGuid] INT NOT NULL,
    [Country] CHAR(2) NOT NULL,
    [Phone] VARCHAR(16),
    [MarketingOptIn] BIT NOT NULL CONSTRAINT [DF_AccountProfile_MarketingOptIn] DEFAULT 0,
    [MarketingUpdatedAt] DATETIME,
    [TermsVersion] VARCHAR(20) NOT NULL,
    [TermsAcceptedAt] DATETIME NOT NULL CONSTRAINT [DF_AccountProfile_TermsAcceptedAt] DEFAULT GETDATE(),
    [EmailVerifiedAt] DATETIME,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_AccountProfile_CreatedAt] DEFAULT GETDATE(),
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_AccountProfile_UpdatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_AccountProfile] PRIMARY KEY CLUSTERED ([MembGuid])
);

CREATE NONCLUSTERED INDEX [IX_AccountProfile_Marketing] ON [dbo].[AccountProfile]([MarketingOptIn]);

CREATE TABLE [dbo].[MarketingConsentLog] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [MembGuid] INT NOT NULL,
    [OptIn] BIT NOT NULL,
    -- register | account | admin
    [Source] VARCHAR(20) NOT NULL,
    [Phone] VARCHAR(16),
    [Ip] VARCHAR(45),
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_MarketingConsentLog_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_MarketingConsentLog] PRIMARY KEY CLUSTERED ([Id])
);

CREATE NONCLUSTERED INDEX [IX_MarketingConsentLog_Account] ON [dbo].[MarketingConsentLog]([MembGuid], [CreatedAt]);

CREATE TABLE [dbo].[WithdrawalRequest] (
    [Id] INT NOT NULL IDENTITY(1,1),
    -- Código que se le da al jugador (ARR-XXXXXXXX)
    [Code] VARCHAR(16) NOT NULL,
    [Email] VARCHAR(100) NOT NULL,
    [AccountId] VARCHAR(10),
    [Operation] VARCHAR(30),
    [Message] VARCHAR(1000),
    [Ip] VARCHAR(45),
    -- pending | done | rejected
    [Status] VARCHAR(12) NOT NULL CONSTRAINT [DF_WithdrawalRequest_Status] DEFAULT 'pending',
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_WithdrawalRequest_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_WithdrawalRequest] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [UQ_WithdrawalRequest_Code] UNIQUE NONCLUSTERED ([Code])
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
