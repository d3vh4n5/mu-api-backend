# Beneficios para jugadores: config fija + promos de bienvenida y de actividad

Fecha: 2026-12-03
Alcance: `api` (NestJS + Prisma + SQL Server) y `front` (Astro, panel `/admin`).

## Intención

El dueño del servidor quiere decidir desde el panel admin qué beneficios reciben los jugadores, sin tocar código ni SQL, para el lanzamiento y para promos futuras:

- **Bienvenida (cuentas y personajes nuevos):** VIP por X días desde el registro, o hasta una fecha fija, y X puntos extra para repartir en cada personaje nuevo.
- **Actividad (cuentas que ya existen):** VIP por X días para quien **entre al juego** durante el período de la promo. La idea es motivar a los jugadores a jugar en esas fechas.

Las promos se cargan con anticipación y se activan y desactivan solas. Cuando no hay promo de bienvenida vigente rige una **configuración fija**, que también se edita desde el admin.

**Regla del VIP pago:** un jugador con VIP pago nunca pierde días por una promo. Los días de la promo **se suman** a su vencimiento.

## Objetivos

1. **Configuración fija de bienvenida** (siempre presente): VIP sí/no con duración, y puntos extra por personaje nuevo. Cada cosa desactivable.
2. **Promos programadas** de dos tipos: `welcome` (bienvenida) y `activity` (actividad). Con nombre, inicio, fin y beneficios. Se crean, editan, cancelan y listan desde el admin.
3. **Bienvenida:** mientras hay una promo `welcome` vigente, **reemplaza por completo** a la configuración fija (VIP y puntos).
   - El VIP se aplica al **registrarse** la cuenta (cuenta la fecha de registro).
   - Los puntos se aplican al **crearse el personaje** en el juego (cuenta la fecha de creación).
4. **Actividad:** la cuenta recibe los días de VIP la **primera vez que entra al juego** durante la promo. Una sola vez por cuenta y por promo. **Solo VIP, sin puntos.**
5. **VIP de un solo nivel:** siempre se otorga `VIP_LEVEL` (`api/src/modules/vip/vip-plans.ts`, hoy 2). El admin no elige nivel.
6. **Acumulación:** si la cuenta tiene VIP vigente, los días se suman a su `AccountExpireDate`. Si no, se cuentan desde ahora.
7. Pantallas en el panel admin. Todo cambio de configuración queda en la auditoría (`AdminAuditLog`).
8. Se puede ver qué beneficios recibió cada cuenta.

## No objetivos

- Varios niveles de VIP o elegir nivel por promo.
- Puntos en promos de actividad, o puntos para personajes que ya existen.
- Otros tipos de beneficio (items, zen, créditos).
- Dar beneficios a quien entró al juego **antes** de que se creara la promo, o a quien estaba conectado desde antes del inicio y no vuelve a entrar.

## Anti-objetivos (sería un fracaso aunque "funcione")

- Que un jugador con VIP pago **pierda días**, o que una promo le **baje** el VIP.
- Que los puntos se **acumulen** al borrar y recrear un personaje. Cada personaje nuevo los recibe una sola vez, al insertarse.
- Que una cuenta reciba **la misma promo de actividad más de una vez** (relogueando, cambiando de servidor, etc.).
- Que un jugador pueda repartir puntos **antes** de que lleguen.
- Modificar procedimientos originales del servidor (`WZ_CreateCharacter`, `WZ_CONNECT_MEMB`), porque se pierden si se vuelve a correr `MuOnline.sql`.
- Que el seed de datos de desarrollo reciba beneficios.
- Que una promo empiece o termine a una hora distinta de la cargada por un problema de zona horaria.

## Restricciones y contexto actual

- **Registro:** `api/src/modules/user/user.repository.ts` crea `MEMB_INFO` con `AccountLevel: 0` y `AccountExpireDate: new Date()` en duro.
- **VIP:** `effectiveAccountLevel` (`game-rules.ts`) calcula nivel y vencimiento. El juego lo lee con `WZ_GetAccountLevel`, que compara `AccountExpireDate` con `getdate()` y pone `AccountLevel = 0` al vencer (deja la fecha). "Extender" en el admin (`AdminService.setVip`, `mode: 'extend'`) ya suma días al vencimiento si el VIP está vigente. Esa es la misma regla de acumulación.
- **Personajes:** los crea el GameServer/DataServer con `WZ_CreateCharacter` (`mu-server-config/DB/MuOnline.sql`). Es el **único** `INSERT INTO Character` del servidor. `WZ_RenameCharacter` y los resets son `UPDATE`.
- **Conexión al juego:** `WZ_CONNECT_MEMB` hace `INSERT` (primera vez) o `UPDATE` de `MEMB_STAT` con `ConnectStat = 1` y `ConnectTM = getdate()`. La desconexión pone `ConnectStat = 0`.
- **Fechas:** Prisma guarda los `DateTime` en **UTC** en columnas `DATETIME`. Los procedimientos del juego usan `getdate()` (hora local del VPS). Es un desfase que ya existe hoy y no lo resuelve este trabajo. Lo nuevo usa siempre la hora del SQL Server (ver "Hora oficial").
- **Migraciones:** carpetas numeradas en `api/prisma/migrations/N_nombre/migration.sql`, con `BEGIN TRY / BEGIN TRAN ... COMMIT / CATCH ROLLBACK THROW`. La siguiente es la `4_`.
- **Admin:** `AdminController` usa `ApiKeyGuard + JwtAuthGuard + AdminGuard`. Las escrituras se auditan con `this.log(actor, {action, targetType, target, reason, details})`.
- **Front:** `front/src/pages/admin.astro`, con pestañas `data-tab` / `data-panel` y un proxy a la API en `front/src/pages/api/admin/[...path].ts`.
- **Seed:** `seed.service.ts` borra e inserta `MEMB_INFO`, `AccountCharacter` y `Character` dentro de `prisma.$transaction(async tx => …)`.

## Enfoques considerados

| Enfoque | Qué hace | Ventajas / desventajas |
|---|---|---|
| **A. Triggers SQL** (elegido) | `AFTER INSERT` en `Character` para los puntos y `AFTER INSERT, UPDATE` en `MEMB_STAT` para la actividad | Funciona aunque la API esté caída. Aplica en el instante exacto. No toca código original. Contra: la regla "qué promo rige" queda en TS y en SQL, y se cubre con tests |
| B. Modificar `WZ_CreateCharacter` / `WZ_CONNECT_MEMB` | La misma lógica, dentro de los procedimientos originales | El cambio se pierde si se vuelve a correr `MuOnline.sql` o se actualiza el servidor |
| C. Job de la API cada N segundos | Busca personajes nuevos y conexiones nuevas | Descartado: se pierden reparticiones de puntos y conexiones cortas, y depende de que la API esté corriendo |

**Elegido: A** (decisión del usuario para los puntos). El trigger de actividad sigue el mismo criterio (decisión de Claude, ver al final). El VIP de bienvenida lo aplica la API en el registro.

## Diseño

### Hora oficial: el reloj del SQL Server (pedido del usuario)

"Ahora" es siempre `GETDATE()` del SQL Server: la misma hora con la que `WZ_GetAccountLevel` decide si un VIP venció. Ni el reloj de la API ni el del navegador del admin.

- **API:** `serverNow(prisma)` ejecuta `SELECT GETDATE() AS now`. Prisma (adaptador mssql, `useUTC`) lee los `DATETIME` como si fueran UTC, así que la fecha que devuelve tiene en sus campos UTC la **hora de pared del servidor**. Todas las fechas nuevas (`StartsAt`, `EndsAt`, `VipUntil`, `PlayerBenefitLog.*`) y el `AccountExpireDate` que otorga esta función se guardan en esa misma hora de pared. Así se comparan directamente con `GETDATE()` en los triggers y en el juego.
- **Intercambio con el panel:** la API envía y recibe estas fechas como texto **sin zona** (`"2026-01-15T23:59"`), que significa "hora del servidor". El panel no las convierte. Las muestra tal cual, junto a "Hora del servidor ahora: …" (de `GET /admin/benefits`), para que el admin sepa en qué hora está cargando.
- **Triggers:** usan `GETDATE()`.

### Modelo de datos (migración `4_player_benefits`)

**`NewPlayerBenefits`**: configuración fija de bienvenida. Una sola fila con `Id = 1`, que crea la migración con todo desactivado.

| Columna | Tipo | Notas |
|---|---|---|
| Id | INT PK | CHECK `Id = 1` |
| VipEnabled | BIT NOT NULL default 0 | |
| VipMode | VARCHAR(10) NOT NULL default 'days' | `'days'` o `'until'` |
| VipDays | INT NULL | requerido si `VipEnabled` y `VipMode = 'days'` |
| VipUntil | DATETIME NULL | hora del servidor; requerido si `VipEnabled` y `VipMode = 'until'` |
| BonusPoints | INT NOT NULL default 0 | 0 = sin puntos extra |
| UpdatedAt | DATETIME NOT NULL | |
| UpdatedBy | VARCHAR(10) NULL | |

**`Promotion`**

| Columna | Tipo | Notas |
|---|---|---|
| Id | INT IDENTITY PK | |
| Type | VARCHAR(10) NOT NULL | `'welcome'` o `'activity'` |
| Name | NVARCHAR(80) NOT NULL | ej. "Lanzamiento" |
| StartsAt | DATETIME NOT NULL | hora del servidor, inclusive |
| EndsAt | DATETIME NOT NULL | hora del servidor, exclusivo; `EndsAt > StartsAt` |
| VipEnabled | BIT NOT NULL default 0 | `activity`: debe ser 1 |
| VipMode | VARCHAR(10) NOT NULL default 'days' | `activity`: siempre `'days'` |
| VipDays | INT NULL | |
| VipUntil | DATETIME NULL | solo `welcome` |
| BonusPoints | INT NOT NULL default 0 | solo `welcome`; en `activity` siempre 0 |
| Cancelled | BIT NOT NULL default 0 | |
| CreatedAt, CreatedBy, UpdatedAt, UpdatedBy | | |

Índice: `(Type, Cancelled, StartsAt, EndsAt)`.

**`PlayerBenefitLog`**: lo que recibió cada cuenta y cada personaje. Además impide recibir dos veces la misma promo de actividad.

| Columna | Tipo | Notas |
|---|---|---|
| Id | INT IDENTITY PK | |
| Kind | VARCHAR(10) NOT NULL | `'welcome'` (VIP al registrarse), `'character'` (puntos), `'activity'` (VIP por entrar) |
| AccountId | VARCHAR(10) NOT NULL | `memb___id` |
| CharacterName | VARCHAR(10) NULL | solo `'character'` |
| PromotionId | INT NULL | NULL = config fija |
| VipDays | INT NULL | días otorgados (en modo `until`, los calculados) |
| VipExpiresBefore | DATETIME NULL | vencimiento antes de otorgar (NULL si no tenía VIP vigente) |
| VipExpiresAfter | DATETIME NULL | vencimiento después de otorgar |
| BonusPoints | INT NULL | solo `'character'` |
| CreatedAt | DATETIME NOT NULL default `GETDATE()` | |

Índices: `(AccountId, CreatedAt)` e índice **único filtrado** `(PromotionId, AccountId) WHERE Kind = 'activity'`. Este último es la garantía de "una sola vez por promo", aun con conexiones simultáneas.

No se agregan columnas a `MEMB_INFO`, `MEMB_STAT` ni `Character`, que son tablas del juego.

### Regla de acumulación del VIP (igual en TS y SQL)

```
ahora = GETDATE() del SQL Server
vigente = AccountLevel > 0 AND AccountExpireDate > ahora
base = vigente ? AccountExpireDate : ahora
AccountLevel = VIP_LEVEL
AccountExpireDate = base + días
```

Nunca baja un vencimiento. Si la cuenta tuviera un nivel distinto de `VIP_LEVEL` (por ejemplo, uno asignado a mano), queda en `VIP_LEVEL`. Con un solo nivel a la venta, ese caso no debería darse.

### Bienvenida

**Qué rige en el instante T:** la `Promotion` con `Type = 'welcome'`, `Cancelled = 0` y `StartsAt <= T < EndsAt`. Si no hay ninguna, rige `NewPlayerBenefits`.

**VIP al registrarse (API):** en el flujo de registro, antes de insertar `MEMB_INFO`:
1. `benefit = resolveWelcome(now, config, promos)`. Es una función pura, con tests.
2. Si `VipEnabled`:
   - `days`: `AccountExpireDate = now + VipDays`.
   - `until`: si `VipUntil > now`, `AccountExpireDate = VipUntil`; si no, sin VIP.
   - `AccountLevel = VIP_LEVEL`.

   Es una cuenta nueva, así que no hay nada que acumular.
3. Se inserta `MEMB_INFO` y, si se otorgó VIP, la fila `PlayerBenefitLog (Kind='welcome')`, todo en la misma transacción.

**Puntos al crear el personaje:** trigger `TR_Character_WelcomeBonus`, `AFTER INSERT ON dbo.Character`:
- Si `SESSION_CONTEXT(N'skip_player_benefits') = 1`, no hace nada. Lo usa el seed.
- `@now = GETDATE()`; `@points` y `@promoId` salen de la regla de bienvenida.
- Si `@points > 0`: `UPDATE c SET LevelUpPoint = ISNULL(c.LevelUpPoint,0) + @points FROM dbo.Character c JOIN inserted i ON c.Name = i.Name` (funciona para varias filas), e `INSERT PlayerBenefitLog (Kind='character', …)` por cada fila de `inserted`.
- `SET NOCOUNT ON` al principio, para no alterar lo que espera el DataServer.

### Actividad

**Trigger `TR_MembStat_ActivityPromo`**, `AFTER INSERT, UPDATE ON dbo.MEMB_STAT`:
- Si `SESSION_CONTEXT(N'skip_player_benefits') = 1`, no hace nada.
- Considera solo las filas de `inserted` con `ConnectStat = 1` que **antes no estaban conectadas**: `deleted.ConnectStat` era 0 o no existía la fila. Así un `UPDATE` que no es una conexión nueva no otorga nada.
- `@now = GETDATE()`; busca la promo `activity` vigente (`Cancelled = 0`, `StartsAt <= @now < EndsAt`). Si no hay, termina.
- Por cada cuenta que **no** tiene fila en `PlayerBenefitLog` para esa promo:
  - Aplica la regla de acumulación sobre `MEMB_INFO` (`AccountLevel = VIP_LEVEL`, `AccountExpireDate = base + VipDays`).
  - Inserta la fila `PlayerBenefitLog (Kind='activity', VipExpiresBefore, VipExpiresAfter, …)`. Si dos conexiones chocan, el índice único hace fallar la segunda. Para que eso **no tire abajo la conexión del jugador**, el insert al log va primero, con `WHERE NOT EXISTS`, y el `UPDATE` de `MEMB_INFO` se aplica solo a las cuentas que se insertaron en ese momento (por ejemplo, con `OUTPUT INTO @granted`).
- `SET NOCOUNT ON`. El trigger no debe lanzar errores hacia `WZ_CONNECT_MEMB` en casos normales.
- `VIP_LEVEL` está en TS (`vip-plans.ts`). El trigger necesita ese valor: se escribe como constante en la migración, con un comentario que apunta a `vip-plans.ts` y viceversa.

**Momento en que el jugador lo ve:** si el GameServer lee el VIP (`WZ_GetAccountLevel`) **antes** de que corra `WZ_CONNECT_MEMB`, en esa sesión el jugador no lo ve y lo recibe al volver a entrar. Hay que verificarlo en la prueba manual. Si pasa, el panel y la web lo explican ("se aplica al volver a ingresar", como ya hace `setVip`).

### Superposición

- No puede haber dos promos no canceladas **del mismo tipo** que se superpongan en fechas. La API lo valida al crear y al editar.
- Una `welcome` y una `activity` sí pueden coincidir. Una cuenta creada durante una `activity` recibe la bienvenida al registrarse y la actividad al entrar al juego.

### Seed

Dentro de la transacción del seed, antes de los `createMany`: `EXEC sp_set_session_context @key = N'skip_player_benefits', @value = 1` (misma conexión que la transacción interactiva de Prisma).

### Endpoints admin (todos bajo `AdminController`, auditados)

| Método | Ruta | Uso | Acción auditada |
|---|---|---|---|
| GET | `/admin/benefits` | config fija + promos (estado calculado: `programada` / `vigente` / `terminada` / `cancelada`) + qué rige ahora (bienvenida y actividad) + cantidad de cuentas que recibieron cada promo | — |
| PUT | `/admin/benefits/default` | guardar config fija | `benefits.default.update` (from/to) |
| POST | `/admin/promotions` | crear promo | `promotion.create` |
| PUT | `/admin/promotions/:id` | editar promo | `promotion.update` (from/to) |
| POST | `/admin/promotions/:id/cancel` | cancelar | `promotion.cancel` |
| DELETE | `/admin/promotions/:id` | borrar, solo si no empezó | `promotion.delete` |

`GET /admin/accounts/:username` suma `benefits`, con las filas de `PlayerBenefitLog` de esa cuenta.

**Validación** (DTOs con class-validator, como `SetVipDto`):
- `VipMode` ∈ {days, until}; `VipDays` 1..365 si mode=days; `VipUntil` en el futuro si mode=until.
- `BonusPoints` 0..65535.
- `activity`: `VipEnabled = true`, `VipMode = 'days'`, `BonusPoints = 0`. Si no, rechaza con un mensaje claro.
- `welcome`: tiene que dar algo (VIP o puntos).
- Promo: `Name` obligatorio; `EndsAt > StartsAt`; `EndsAt` en el futuro al crear; sin superposición con otra del mismo tipo (excluyendo la propia al editar).
- Promo que ya empezó: solo se puede cambiar `Name` y `EndsAt` (extender o cortar), o cancelarla. Así todos los que entraron reciben lo mismo.
- Terminada o cancelada: solo lectura.
- Cancelar o editar **no quita** lo ya otorgado.

### Panel admin (front)

Pestaña nueva **"Beneficios"** en `admin.astro`, con el mismo patrón de pestañas, diálogos y proxy.

```
[Buscar] [VIP] [Online] [Auditoría] [Actualizaciones] [Noticias] [Beneficios]

Ahora rige:
  Bienvenida: ● Promo "Lanzamiento" (hasta 15/01 23:59) — VIP 7 días · +50 puntos
  Actividad:  ● Promo "Finde x2" (hasta 12/01 23:59) — VIP +3 días · 87 cuentas

── Bienvenida fija (cuando no hay promo de bienvenida) ─────
  VIP:        [x] Dar VIP   (•) [ 3 ] días desde el registro   ( ) hasta [ fecha/hora ]
  Puntos extra por personaje nuevo: [ 0 ]
                                                     [Guardar]

── Promos ──────────────────────────────────── [+ Nueva promo]
  Estado      Tipo        Nombre       Desde        Hasta        Beneficio          Cuentas
  ● Vigente   Bienvenida  Lanzamiento  01/01 00:00  15/01 23:59  VIP 7 d · +50 pts     —    [Editar] [Cancelar]
  ● Vigente   Actividad   Finde x2     10/01 00:00  12/01 23:59  VIP +3 d              87   [Editar] [Cancelar]
  ○ Program.  Bienvenida  Verano       01/02 00:00  28/02 23:59  +20 pts               —    [Editar] [Borrar]
```

- **Diálogo de promo:** primero se elige el tipo, y el formulario se adapta. "Actividad" muestra solo los días de VIP y la explicación "se suma al VIP que tenga; se otorga al entrar al juego, una vez por cuenta".
- Las fechas se cargan con `datetime-local` (hora del navegador) y se interpretan como hora del servidor (sin conversión). El panel muestra la hora actual del servidor.
- **Detalle de cuenta** (pestaña Buscar): una sección "Beneficios recibidos" con tipo, promo, días, vencimiento antes y después, y puntos por personaje.
- Los errores de validación de la API se muestran en el diálogo.

### Docs

- `api/docs/admin.rest`: ejemplos de los endpoints nuevos.

## Tests

- **Unitarios (API):**
  - `resolveWelcome(now)`: sin promo; promo vigente; borde `StartsAt` (incluido) y `EndsAt` (excluido); cancelada; `until` vencido → sin VIP; VIP apagado.
  - Función de acumulación: sin VIP, VIP vigente (suma), VIP vencido (desde ahora).
- **Servicio admin:** superposición por tipo (crear y editar; tipos distintos sí pueden coincidir), reglas de `activity`, edición restringida de promo empezada, cancelar, borrar solo si no empezó, auditoría.
- **Registro:** cuenta creada con VIP según config o promo; log escrito; sin VIP → `AccountLevel 0`.
- **Triggers:** script SQL de verificación manual en el plan:
  - personaje con y sin promo; insert de varias filas; `skip_player_benefits`;
  - conexión nueva con y sin promo; reconexión durante la misma promo (no otorga de nuevo); VIP pago vigente (suma); `UPDATE` de `MEMB_STAT` sin cambiar `ConnectStat` (no otorga).

  Prueba en el juego real: entrar durante una promo de actividad y ver si el VIP aparece en esa sesión o en la siguiente.

## Lo que decide quien construya

- Nombres de servicios y archivos (puede ser un módulo `benefits` nuevo, cuyo controlador use los mismos guards).
- Estilos del formulario y la tabla, siguiendo `admin.astro`.
- Texto exacto de los mensajes.

## Decisiones tomadas por Claude (a revisar)

- La promo `welcome` vigente **reemplaza entera** a la configuración fija.
- Sin superposición **dentro del mismo tipo**; tipos distintos sí pueden coincidir.
- Las promos `activity` dan el VIP solo en "X días", que se suman al vencimiento.
- La actividad se detecta con un trigger en `MEMB_STAT`, con el mismo criterio que el trigger de personajes.
- Los puntos se suman a los que da la clase.
- Una promo que ya empezó solo permite cambiar el nombre y la fecha de fin, o cancelarla. Cancelar no quita lo ya otorgado.
- Log propio (`PlayerBenefitLog`) que además garantiza "una vez por cuenta y promo", sin tocar tablas del juego.
- Hora oficial = `GETDATE()` del SQL Server (pedido del usuario). El VIP manual de `setVip` sigue usando el reloj de la API (fuera de alcance).
