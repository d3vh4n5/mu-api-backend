-- Devoluciones pedidas desde el panel: una por pago (UQ_PaymentRefund_Payment),
-- para que dos clics o dos admins no devuelvan dos veces. La fila se crea ANTES
-- de llamar a Mercado Pago y queda como respaldo ante un reclamo.
-- Fechas con GETDATE(): hora oficial del SQL Server.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

CREATE TABLE [dbo].[PaymentRefund] (
    [Id] INT NOT NULL IDENTITY(1,1),
    [PaymentId] INT NOT NULL,
    [MpPaymentId] VARCHAR(30) NOT NULL,
    [MpRefundId] VARCHAR(30),
    -- Misma clave al reintentar un resultado incierto: MP no devuelve dos veces
    [IdempotencyKey] VARCHAR(36) NOT NULL,
    [Amount] DECIMAL(12, 2) NOT NULL,
    [Currency] CHAR(3) NOT NULL,
    -- processing | in_process | approved | rejected | uncertain
    [Status] VARCHAR(12) NOT NULL CONSTRAINT [DF_PaymentRefund_Status] DEFAULT 'processing',
    [Reason] NVARCHAR(255) NOT NULL,
    [RequestedBy] VARCHAR(10) NOT NULL,
    [RequestedAt] DATETIME NOT NULL CONSTRAINT [DF_PaymentRefund_RequestedAt] DEFAULT GETDATE(),
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_PaymentRefund_UpdatedAt] DEFAULT GETDATE(),
    [CompletedAt] DATETIME,
    [Error] NVARCHAR(300),
    -- Respuesta de MP tal cual (JSON)
    [Response] NVARCHAR(MAX),
    CONSTRAINT [PK_PaymentRefund] PRIMARY KEY CLUSTERED ([Id]),
    CONSTRAINT [UQ_PaymentRefund_Payment] UNIQUE NONCLUSTERED ([PaymentId]),
    CONSTRAINT [FK_PaymentRefund_Payment] FOREIGN KEY ([PaymentId]) REFERENCES [dbo].[Payment]([Id]),
    CONSTRAINT [CK_PaymentRefund_Status] CHECK ([Status] IN
        ('processing', 'in_process', 'approved', 'rejected', 'uncertain'))
);

CREATE NONCLUSTERED INDEX [IX_PaymentRefund_Status] ON [dbo].[PaymentRefund]([Status], [UpdatedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
