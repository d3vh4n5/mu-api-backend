-- Las cuentas creadas antes del registro nuevo pueden verificar su email desde
-- "Mis datos" sin haber cargado todavía país: AccountProfile.Country pasa a
-- aceptar NULL. Las altas nuevas lo siguen exigiendo (validación de la API).
BEGIN TRY

BEGIN TRAN;

ALTER TABLE [dbo].[AccountProfile] ALTER COLUMN [Country] CHAR(2) NULL;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
