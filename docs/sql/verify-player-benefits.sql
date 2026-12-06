-- Verificación manual de los triggers de beneficios (migración 4_player_benefits).
-- Correr completo en SSMS / sqlcmd contra la base del MU. Todo va dentro de una
-- transacción con ROLLBACK: no deja datos. Comparar cada resultado con su
-- "-- ESPERADO:".

SET NOCOUNT ON;
BEGIN TRAN;

PRINT 'Hora del servidor (hora oficial de las promos): ' + CONVERT(VARCHAR(19), GETDATE(), 120);

-- Datos de prueba: dos cuentas
INSERT INTO dbo.MEMB_INFO (memb___id, memb__pwd, memb_name, sno__numb, bloc_code, ctl1_code, AccountLevel, AccountExpireDate)
VALUES ('zzpaga', dbo.fn_WzMd5Password('1', 'zzpaga'), 'zzpaga', '1', '0', '0', 2, DATEADD(DAY, 10, GETDATE())),
       ('zznueva', dbo.fn_WzMd5Password('1', 'zznueva'), 'zznueva', '1', '0', '0', 0, GETDATE());

-- 1) Personaje sin promo y con config fija en 0 puntos
UPDATE dbo.NewPlayerBenefits SET BonusPoints = 0 WHERE Id = 1;
INSERT INTO dbo.Character (AccountID, Name, LevelUpPoint) VALUES ('zznueva', 'zzpj1', 0);
SELECT 'caso 1' caso, LevelUpPoint FROM dbo.Character WHERE Name = 'zzpj1';
-- ESPERADO: 0

-- 2) Config fija con 20 puntos
UPDATE dbo.NewPlayerBenefits SET BonusPoints = 20 WHERE Id = 1;
INSERT INTO dbo.Character (AccountID, Name, LevelUpPoint) VALUES ('zznueva', 'zzpj2', 0);
SELECT 'caso 2' caso, LevelUpPoint FROM dbo.Character WHERE Name = 'zzpj2';
-- ESPERADO: 20

-- 3) Promo de bienvenida vigente con 50 puntos reemplaza a la config; insert de 2 filas
INSERT INTO dbo.Promotion (Type, Name, StartsAt, EndsAt, BonusPoints, CreatedBy)
VALUES ('welcome', 'zz bienvenida', DATEADD(HOUR, -1, GETDATE()), DATEADD(HOUR, 1, GETDATE()), 50, 'test');
INSERT INTO dbo.Character (AccountID, Name, LevelUpPoint) VALUES ('zznueva', 'zzpj3', 0), ('zznueva', 'zzpj4', 5);
SELECT 'caso 3' caso, Name, LevelUpPoint FROM dbo.Character WHERE Name IN ('zzpj3', 'zzpj4');
-- ESPERADO: zzpj3 = 50, zzpj4 = 55

-- 4) Seed: con la marca de sesión no se suma nada
DECLARE @c VARBINARY(128) = CAST('skip_player_benefits' AS VARBINARY(128)); SET CONTEXT_INFO @c;
INSERT INTO dbo.Character (AccountID, Name, LevelUpPoint) VALUES ('zznueva', 'zzpj5', 0);
SELECT 'caso 4' caso, LevelUpPoint FROM dbo.Character WHERE Name = 'zzpj5';
-- ESPERADO: 0
SET CONTEXT_INFO 0x;

-- 5) Promo de actividad: 3 días de VIP al conectarse
INSERT INTO dbo.Promotion (Type, Name, StartsAt, EndsAt, VipEnabled, VipMode, VipDays, CreatedBy)
VALUES ('activity', 'zz actividad', DATEADD(HOUR, -1, GETDATE()), DATEADD(HOUR, 1, GETDATE()), 1, 'days', 3, 'test');

-- 5a) Cuenta sin VIP, primera conexión (INSERT en MEMB_STAT)
INSERT INTO dbo.MEMB_STAT (memb___id, ConnectStat, ConnectTM) VALUES ('zznueva', 1, GETDATE());
SELECT 'caso 5a' caso, AccountLevel, DATEDIFF(HOUR, GETDATE(), AccountExpireDate) horas FROM dbo.MEMB_INFO WHERE memb___id = 'zznueva';
-- ESPERADO: AccountLevel = 2, horas ≈ 72

-- 5b) Cuenta con VIP pago (vence en 10 días): suma, no pisa
INSERT INTO dbo.MEMB_STAT (memb___id, ConnectStat, ConnectTM) VALUES ('zzpaga', 0, GETDATE());
UPDATE dbo.MEMB_STAT SET ConnectStat = 1 WHERE memb___id = 'zzpaga';
SELECT 'caso 5b' caso, AccountLevel, DATEDIFF(HOUR, GETDATE(), AccountExpireDate) horas FROM dbo.MEMB_INFO WHERE memb___id = 'zzpaga';
-- ESPERADO: AccountLevel = 2, horas ≈ 312 (13 días)

-- 5c) Update sin conexión nueva (ConnectStat ya era 1): no otorga
UPDATE dbo.MEMB_STAT SET ServerName = 'x' WHERE memb___id = 'zzpaga';
-- 5d) Desconexión y reconexión durante la misma promo: no otorga de nuevo
UPDATE dbo.MEMB_STAT SET ConnectStat = 0 WHERE memb___id = 'zzpaga';
UPDATE dbo.MEMB_STAT SET ConnectStat = 1 WHERE memb___id = 'zzpaga';
SELECT 'caso 5c/5d' caso, DATEDIFF(HOUR, GETDATE(), AccountExpireDate) horas FROM dbo.MEMB_INFO WHERE memb___id = 'zzpaga';
-- ESPERADO: horas ≈ 312 (sin cambios)

SELECT 'log' caso, Kind, AccountId, CharacterName, PromotionId, VipDays, VipExpiresBefore, VipExpiresAfter, BonusPoints
FROM dbo.PlayerBenefitLog WHERE AccountId IN ('zznueva', 'zzpaga') ORDER BY Id;
-- ESPERADO: 3 filas 'character' (zzpj2 = 20, zzpj3 = 50, zzpj4 = 50; ninguna para zzpj1/zzpj5) y
--           2 filas 'activity' (zznueva sin Before; zzpaga con Before = vencimiento pago)

ROLLBACK TRAN;
PRINT 'Listo (todo revertido).';
