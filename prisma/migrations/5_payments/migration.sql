-- Cobros con Mercado Pago (Checkout Pro): órdenes de compra y log de webhooks.
-- Hora oficial: GETDATE() del SQL Server (misma que usa WZ_GetAccountLevel).
-- Compatible con SQL Server anterior a 2016 (el del VPS): sin JSON ni STRING_AGG.
BEGIN TRY

BEGIN TRAN;

-- Una fila por intento de compra. PublicId viaja a MP como external_reference.
CREATE TABLE [dbo].[Payment] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [PublicId] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [DF_Payment_PublicId] DEFAULT NEWID(),
    [AccountId] VARCHAR(10) NOT NULL,
    [Product] VARCHAR(30) NOT NULL,
    [PlanLevel] INT NOT NULL,
    [Days] INT NOT NULL,
    [Amount] DECIMAL(12, 2) NOT NULL,
    [Currency] CHAR(3) NOT NULL,
    -- created | pending | approved | rejected | cancelled | refunded | charged_back | expired
    [Status] VARCHAR(20) NOT NULL CONSTRAINT [DF_Payment_Status] DEFAULT 'created',
    [StatusDetail] VARCHAR(60),
    [MpPreferenceId] VARCHAR(64),
    [MpPaymentId] VARCHAR(30),
    [PaymentMethod] VARCHAR(30),
    [PayerEmail] VARCHAR(100),
    [Delivered] BIT NOT NULL CONSTRAINT [DF_Payment_Delivered] DEFAULT 0,
    [DeliveredAt] DATETIME,
    [VipLevelBefore] INT,
    [VipExpiresBefore] DATETIME,
    [VipExpiresAfter] DATETIME,
    [Revoked] BIT NOT NULL CONSTRAINT [DF_Payment_Revoked] DEFAULT 0,
    [RevokedAt] DATETIME,
    [PaidAt] DATETIME,
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_Payment_CreatedAt] DEFAULT GETDATE(),
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_Payment_UpdatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_Payment] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [UQ_Payment_PublicId] UNIQUE NONCLUSTERED ([PublicId]),
    CONSTRAINT [CK_Payment_Status] CHECK ([Status] IN
        ('created', 'pending', 'approved', 'rejected', 'cancelled', 'refunded', 'charged_back', 'expired')),
    CONSTRAINT [CK_Payment_Days] CHECK ([Days] > 0),
    CONSTRAINT [CK_Payment_Amount] CHECK ([Amount] > 0)
);

CREATE NONCLUSTERED INDEX [IX_Payment_Account_Created] ON [dbo].[Payment]([AccountId], [CreatedAt]);
CREATE NONCLUSTERED INDEX [IX_Payment_Status_Created] ON [dbo].[Payment]([Status], [CreatedAt]);

-- Un pago de MP se asocia a una sola orden (evita acreditar dos veces)
CREATE UNIQUE NONCLUSTERED INDEX [UX_Payment_MpPaymentId] ON [dbo].[Payment]([MpPaymentId]) WHERE [MpPaymentId] IS NOT NULL;

-- Notificaciones recibidas y cambios de estado (para depurar y para el admin)
CREATE TABLE [dbo].[PaymentEvent] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [PaymentId] INT,
    [MpPaymentId] VARCHAR(30),
    -- webhook | reconcile | checkout | admin
    [Source] VARCHAR(20) NOT NULL,
    [Topic] VARCHAR(40),
    [Action] VARCHAR(60),
    [Status] VARCHAR(20),
    [StatusDetail] VARCHAR(60),
    [Note] VARCHAR(400),
    [CreatedAt] DATETIME NOT NULL CONSTRAINT [DF_PaymentEvent_CreatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_PaymentEvent] PRIMARY KEY CLUSTERED ([Id])
);

CREATE NONCLUSTERED INDEX [IX_PaymentEvent_Payment] ON [dbo].[PaymentEvent]([PaymentId], [CreatedAt]);
CREATE NONCLUSTERED INDEX [IX_PaymentEvent_MpPayment] ON [dbo].[PaymentEvent]([MpPaymentId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
