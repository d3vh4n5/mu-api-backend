-- Pagos en USDT con NOWPayments: columnas en Payment para distinguir el
-- proveedor y guardar el cobro (id, dirección y monto a enviar).
-- Las órdenes existentes quedan como 'mercadopago'.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[Payment] ADD
    [Provider] VARCHAR(12) NOT NULL CONSTRAINT [DF_Payment_Provider] DEFAULT 'mercadopago',
    [NpPaymentId] VARCHAR(30),
    [PayAddress] VARCHAR(64),
    [PayAmount] DECIMAL(18, 8);

-- EXEC: la columna nueva no existe todavía cuando se compila este lote
EXEC('CREATE NONCLUSTERED INDEX [IX_Payment_NpPaymentId] ON [dbo].[Payment]([NpPaymentId])');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
