-- Banco de joyas del juego (/pack y /unpack): saldo por cuenta.
-- Lo usa el GameServer desde Data/Script/JewelBank.lua (repo mu-server-config).
BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[JewelBank] (
    [Account] VARCHAR(10) NOT NULL,
    [Jewel] VARCHAR(10) NOT NULL,
    [Amount] INT NOT NULL CONSTRAINT [DF_JewelBank_Amount] DEFAULT 0,
    [UpdatedAt] DATETIME NOT NULL CONSTRAINT [DF_JewelBank_UpdatedAt] DEFAULT GETDATE(),
    CONSTRAINT [PK_JewelBank] PRIMARY KEY CLUSTERED ([Account], [Jewel]),
    CONSTRAINT [CK_JewelBank_Amount] CHECK ([Amount] >= 0),
    CONSTRAINT [CK_JewelBank_Jewel] CHECK ([Jewel] IN ('bless', 'soul', 'life', 'chaos', 'creation'))
);

-- Suma (@Delta > 0) o resta (@Delta < 0) joyas. Nunca deja el saldo en negativo.
-- Devuelve una fila: Token (el mismo que recibe), Ok (1/0) y Balance.
EXEC(N'
CREATE PROCEDURE [dbo].[JewelBank_Move]
    @Account VARCHAR(10),
    @Jewel VARCHAR(10),
    @Delta INT,
    @Token INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @balance INT = NULL;

    BEGIN TRY
        BEGIN TRAN;

        UPDATE [dbo].[JewelBank] WITH (UPDLOCK, HOLDLOCK)
        SET @balance = [Amount] = [Amount] + @Delta, [UpdatedAt] = GETDATE()
        WHERE [Account] = @Account AND [Jewel] = @Jewel AND [Amount] + @Delta >= 0;

        IF @@ROWCOUNT = 0 AND @Delta > 0
        BEGIN
            INSERT INTO [dbo].[JewelBank] ([Account], [Jewel], [Amount])
            VALUES (@Account, @Jewel, @Delta);

            SET @balance = @Delta;
        END

        COMMIT TRAN;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRAN;
        SET @balance = NULL;
    END CATCH

    SELECT @Token AS [Token],
        CASE WHEN @balance IS NULL THEN 0 ELSE 1 END AS [Ok],
        ISNULL(@balance, 0) AS [Balance];
END
');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
