-- Pagos: quién acreditó/revocó (automático o un admin) y seguimiento del mail
-- que se le mandó al jugador (estado de entrega según Brevo).
-- Compatible con SQL Server anterior a 2016 (el del VPS).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[Payment] ADD
    -- 'auto' (webhook / conciliación / consulta del jugador) o 'admin:<cuenta>'
    [DeliveredBy] VARCHAR(20) NULL,
    [RevokedBy] VARCHAR(20) NULL,
    -- Último mail enviado por este pago
    -- MailKind: activated | revoked
    [MailKind] VARCHAR(12) NULL,
    [MailTo] VARCHAR(100) NULL,
    [MailMessageId] VARCHAR(120) NULL,
    -- sending | delivered | soft_bounce | failed | error | no_email
    [MailStatus] VARCHAR(12) NULL,
    [MailDetail] VARCHAR(200) NULL,
    [MailSentAt] DATETIME NULL,
    [MailCheckedAt] DATETIME NULL;

-- Columnas recién creadas: el UPDATE va en un lote aparte (EXEC) para que
-- SQL Server no lo compile antes de que existan.
EXEC(N'
UPDATE p SET [DeliveredBy] = CASE WHEN EXISTS (
        SELECT 1 FROM [dbo].[PaymentEvent] e
        WHERE e.[PaymentId] = p.[Id] AND e.[Source] = ''admin''
          AND e.[Note] LIKE ''VIP acreditado%'') THEN ''admin'' ELSE ''auto'' END
FROM [dbo].[Payment] p WHERE p.[Delivered] = 1;

UPDATE p SET [RevokedBy] = CASE WHEN EXISTS (
        SELECT 1 FROM [dbo].[PaymentEvent] e
        WHERE e.[PaymentId] = p.[Id] AND e.[Source] = ''admin''
          AND e.[Note] LIKE ''VIP revocado%'') THEN ''admin'' ELSE ''auto'' END
FROM [dbo].[Payment] p WHERE p.[Revoked] = 1;
');

CREATE NONCLUSTERED INDEX [IX_Payment_MailStatus] ON [dbo].[Payment]([MailStatus], [MailSentAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
