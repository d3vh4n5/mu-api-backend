-- Pagos en USDT: hash de la transacción del jugador y monto que llegó, para
-- validar el comprobante que manda (dirección + hash) desde el panel.
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[Payment] ADD
    [PayinHash] VARCHAR(100),
    [ActuallyPaid] DECIMAL(18, 8);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
