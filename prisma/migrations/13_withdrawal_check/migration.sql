-- Revisión automática de los pedidos de arrepentimiento (solo informativa:
-- no bloquea nada). Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[WithdrawalRequest] ADD
    [PaymentId] INT,
    -- Marcas separadas por coma; '' = en regla, NULL = sin revisar
    [CheckFlags] VARCHAR(200),
    [DaysSincePurchase] INT,
    [PriorRequests] INT NOT NULL CONSTRAINT [DF_WithdrawalRequest_PriorRequests] DEFAULT 0;

CREATE NONCLUSTERED INDEX [IX_WithdrawalRequest_Account] ON [dbo].[WithdrawalRequest]([AccountId], [CreatedAt]);
CREATE NONCLUSTERED INDEX [IX_WithdrawalRequest_Email] ON [dbo].[WithdrawalRequest]([Email], [CreatedAt]);
CREATE NONCLUSTERED INDEX [IX_WithdrawalRequest_Payment] ON [dbo].[WithdrawalRequest]([PaymentId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
