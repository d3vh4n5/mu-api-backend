# Beneficios para jugadores — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el admin configure desde el panel el VIP y los puntos que reciben los jugadores nuevos (config fija + promos de bienvenida) y el VIP extra por entrar al juego durante una promo de actividad.

**Architecture:** Tablas nuevas `NewPlayerBenefits`, `Promotion` y `PlayerBenefitLog`. La API otorga el VIP de bienvenida al registrar la cuenta. Dos triggers SQL otorgan los puntos (insert en `Character`) y el VIP de actividad (conexión en `MEMB_STAT`). La hora oficial es `GETDATE()` del SQL Server, intercambiada con el panel como texto sin zona.

**Tech Stack:** NestJS 11, Prisma 7 + `@prisma/adapter-mssql`, SQL Server, Jest, Astro (panel `front/src/pages/admin.astro`).

**Spec:** `api/docs/superpowers/specs/2026-12-03-beneficios-cuentas-nuevas-design.md`

## Global Constraints

- VIP: siempre `VIP_LEVEL` de `api/src/modules/vip/vip-plans.ts` (hoy 2). En SQL es una constante con un comentario cruzado.
- Hora: "ahora" = `SELECT GETDATE()`. Las fechas se guardan como hora de pared del servidor en los campos UTC del `Date` de JS. API ⇄ panel: texto `YYYY-MM-DDTHH:mm`, sin zona.
- Acumulación: `base = (AccountLevel > 0 && AccountExpireDate > now) ? AccountExpireDate : now`; `AccountExpireDate = base + días`. Nunca baja un vencimiento.
- Promos: `StartsAt` inclusivo, `EndsAt` exclusivo; sin superposición dentro del mismo `Type`.
- `activity`: VIP obligatorio, modo `days`, `BonusPoints = 0`. `welcome` debe dar VIP o puntos.
- `VipDays` 1..365; `BonusPoints` 0..65535; `Name` 1..80.
- Promo empezada: solo se editan `Name` y `EndsAt` (`EndsAt` > ahora). Terminada o cancelada: solo lectura. Borrar: solo si no empezó.
- Seed: `sp_set_session_context 'skip_player_benefits', 1` antes de insertar.
- No se modifican procedimientos originales del servidor ni columnas de tablas del juego.
- Textos de UI y errores en español rioplatense, como el resto del panel.

## Review Focus

- **Reconexión en la misma promo de actividad:** se otorga una sola vez. Lo garantizan el índice único filtrado y `WHERE NOT EXISTS`; se verifica con el script SQL (Task 2).
- **`UPDATE` de `MEMB_STAT` sin conexión nueva** (por ejemplo, la desconexión o un update con `ConnectStat` ya en 1): no otorga nada (script SQL, Task 2).
- **Fechas en el borde:** registro justo en `EndsAt` → no rige la promo (test en Task 3).
- **VIP vencido con `AccountLevel` todavía en 2** (el juego no lo bajó porque la cuenta no entró): los días se cuentan desde ahora, no desde el vencimiento viejo (test en Task 3).
- **Texto de fecha inválido o con zona desde el panel** (`"2026-01-01T10:00Z"`): la API lo rechaza con 400 (test en Task 4).

---

### Task 1: Hora del servidor y reglas puras

**Files:**
- Create: `api/src/modules/benefits/server-clock.ts`
- Create: `api/src/modules/benefits/benefit-rules.ts`
- Test: `api/src/modules/benefits/benefit-rules.spec.ts`

**Interfaces:**
- Produces:
  - `serverNow(prisma: { $queryRaw: PrismaService['$queryRaw'] }): Promise<Date>`: `SELECT GETDATE() AS now`.
  - `toServerText(d: Date | null): string | null`: `d.toISOString().slice(0, 16)`.
  - `fromServerText(s: string): Date`: `new Date(s + ':00Z')`.
  - `SERVER_TEXT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/`.
  - `type BenefitSource = { vipEnabled: boolean; vipMode: 'days' | 'until'; vipDays: number | null; vipUntil: Date | null; bonusPoints: number }`.
  - `type PromotionLike = BenefitSource & { id: number; type: 'welcome' | 'activity'; startsAt: Date; endsAt: Date; cancelled: boolean }`.
  - `activePromotion(promos: PromotionLike[], type, now: Date): PromotionLike | null`.
  - `resolveWelcome(now, config: BenefitSource, promos): { source: BenefitSource; promotionId: number | null }`.
  - `welcomeVip(now, source): { level: number; expiresAt: Date; days: number } | null`: `days` es el redondeo hacia arriba en modo `until`.
  - `extendVip(now, currentLevel: number, currentExpire: Date | null, days: number): { before: Date | null; after: Date }`.
  - `promotionStatus(p, now): 'programada' | 'vigente' | 'terminada' | 'cancelada'`.
  - `findOverlap(candidate: {type; startsAt; endsAt; id?}, promos): PromotionLike | null`.

- [ ] **Step 1: Write failing tests** in `benefit-rules.spec.ts`:
  - `resolveWelcome` sin promos → `{source: config, promotionId: null}`.
  - Promo welcome vigente → su fuente e id. En `now == startsAt` aplica; en `now == endsAt` no aplica. Cancelada → config. Una de tipo activity no cuenta.
  - `welcomeVip`: VIP apagado → null; `days: 7` → `expiresAt = now + 7d`, `level = VIP_LEVEL`; `until` futuro → `expiresAt = vipUntil`; `until` pasado → null.
  - `extendVip`: sin VIP (`level 0`) → `before: null, after: now+3d`; vigente (`level 2`, vence `now+10d`) → `after: now+13d`; vencido con `level 2` (vence `now-5d`) → `before: null, after: now+3d`.
  - `promotionStatus` para los 4 estados.
  - `findOverlap`: mismo tipo superpuesto → devuelve la promo; tipo distinto → null; contiguas (`a.endsAt == b.startsAt`) → null; excluye su propio `id`; ignora canceladas.
  - `fromServerText('2026-01-15T23:59').toISOString() === '2026-01-15T23:59:00.000Z'` y la ida y vuelta con `toServerText`.
- [ ] **Step 2:** `npx jest src/modules/benefits/benefit-rules.spec.ts` → FAIL (módulo inexistente).
- [ ] **Step 3:** Implementar las dos files. Funciones puras salvo `serverNow`.
- [ ] **Step 4:** el mismo comando → PASS.

### Task 2: Migración, schema y triggers

**Files:**
- Create: `api/prisma/migrations/4_player_benefits/migration.sql`
- Modify: `api/prisma/schema.prisma` (agregar 3 modelos al final)
- Create: `api/docs/sql/verify-player-benefits.sql` (script de verificación manual)

**Interfaces:**
- Produces: modelos Prisma `NewPlayerBenefits` (`Id, VipEnabled, VipMode, VipDays, VipUntil, BonusPoints, UpdatedAt, UpdatedBy`), `Promotion` (`Id, Type, Name, StartsAt, EndsAt, VipEnabled, VipMode, VipDays, VipUntil, BonusPoints, Cancelled, CreatedAt, CreatedBy, UpdatedAt, UpdatedBy`), `PlayerBenefitLog` (`Id, Kind, AccountId, CharacterName, PromotionId, VipDays, VipExpiresBefore, VipExpiresAfter, BonusPoints, CreatedAt`). Accessors: `prisma.newPlayerBenefits`, `prisma.promotion`, `prisma.playerBenefitLog`. Fechas `@db.DateTime`. Los defaults de fecha en SQL usan `GETDATE()`.

- [ ] **Step 1:** Migración con el mismo envoltorio `BEGIN TRY/TRAN` que la `3_news`: tablas (columnas e índices del spec, CHECK `Id = 1`, índice único filtrado `UX_PlayerBenefitLog_Activity ON (PromotionId, AccountId) WHERE Kind = 'activity'`), `INSERT` de la fila 1 desactivada y los dos triggers con `EXEC(N'…')`:
  - `TR_Character_WelcomeBonus` (AFTER INSERT ON Character): skip por session context; `@now = GETDATE()`; promo welcome vigente (`TOP 1 … ORDER BY StartsAt DESC`), si no la config; si `@points > 0`, `UPDATE` con join a `inserted` + insert al log por fila.
  - `TR_MembStat_ActivityPromo` (AFTER INSERT, UPDATE ON MEMB_STAT): skip; filas de `inserted` con `ConnectStat = 1` y (`deleted` ausente o `deleted.ConnectStat <> 1`); promo activity vigente con `VipEnabled = 1`; `INSERT INTO PlayerBenefitLog … OUTPUT inserted.AccountId INTO @granted … WHERE NOT EXISTS (log de esa promo y cuenta)`; después `UPDATE MEMB_INFO` con la regla de acumulación para `@granted`, y `UPDATE` del log con `VipExpiresBefore/After`. `DECLARE @VIP_LEVEL INT = 2; -- = VIP_LEVEL en api/src/modules/vip/vip-plans.ts`.
  - Los dos con `SET NOCOUNT ON`.
- [ ] **Step 2:** Modelos en `schema.prisma`; `npx prisma generate` → sin errores.
- [ ] **Step 3:** `verify-player-benefits.sql` con casos marcados `-- ESPERADO:`: personaje con y sin promo; insert de 2 filas; skip; conexión nueva; reconexión en la misma promo; VIP pago vigente (suma); `UPDATE` sin cambio de `ConnectStat`. Todo dentro de `BEGIN TRAN … ROLLBACK`.
- [ ] **Step 4:** Agregar en `VIP_LEVEL` (`vip-plans.ts`) el comentario "si lo cambiás, actualizá el trigger `TR_MembStat_ActivityPromo`".

### Task 3: Servicio de beneficios (admin + registro)

**Files:**
- Create: `api/src/modules/benefits/benefits.service.ts`
- Create: `api/src/modules/benefits/dto/benefits.dto.ts`
- Modify: `api/src/common/audit/admin-audit.ts` (`targetType` suma `'benefits' | 'promotion'`)
- Test: `api/src/modules/benefits/benefits.service.spec.ts`

**Interfaces:**
- Consumes: Task 1 y los modelos de Task 2.
- Produces (`BenefitsService`):
  - `overview(): Promise<{ serverNow: string; current: { welcome: PromoView | null; activity: PromoView | null }; defaults: BenefitView; promotions: PromoView[] }>`. `PromoView` incluye `status` y `grantedAccounts` (cantidad de logs de la promo).
  - `updateDefaults(actor, dto: BenefitDto)`.
  - `createPromotion(actor, dto: CreatePromotionDto)`, `updatePromotion(actor, id, dto: UpdatePromotionDto)`, `cancelPromotion(actor, id)`, `deletePromotion(actor, id)`.
  - `welcomeForRegistration(): Promise<{ accountLevel: number; expiresAt: Date; grant: { promotionId: number | null; days: number } | null }>`: sin VIP → `{0, now, null}`.
  - `logWelcome(username: string, grant, expiresAt: Date): Promise<void>`.
  - `logsFor(username: string): Promise<BenefitLogView[]>` (fechas como texto del servidor).
- DTOs: `BenefitDto { vipEnabled: boolean; vipMode: 'days'|'until'; vipDays?: number|null; vipUntil?: string|null; bonusPoints: number }`; `CreatePromotionDto extends BenefitDto { type: 'welcome'|'activity'; name: string; startsAt: string; endsAt: string }`; `UpdatePromotionDto = CreatePromotionDto`. Las fechas se validan con `@Matches(SERVER_TEXT_PATTERN)`.

- [ ] **Step 1: Write failing tests** (mock de Prisma, como `news.service.spec.ts`; `$queryRaw` devuelve `[{ now }]`):
  - crear `welcome` válida → `promotion.create` con fechas `fromServerText` y auditoría `promotion.create`.
  - crear superpuesta del mismo tipo → `BadRequestException` con "superpone".
  - `activity` con `bonusPoints > 0` o `vipEnabled false` o `vipMode 'until'` → BadRequest.
  - `welcome` sin VIP ni puntos → BadRequest.
  - `endsAt <= startsAt` → BadRequest; `endsAt` pasado al crear → BadRequest.
  - editar promo vigente cambiando `bonusPoints` → BadRequest; cambiando solo `name`/`endsAt` → OK.
  - editar terminada o cancelada → BadRequest.
  - borrar vigente → BadRequest; borrar programada → `delete` + auditoría.
  - `welcomeForRegistration` con promo welcome vigente (VIP 7 días) → `accountLevel 2`, `expiresAt = now + 7d`, `grant.promotionId = id`.
  - `updateDefaults` con `vipMode 'days'` sin `vipDays` → BadRequest; válido → `upsert` de Id 1 + auditoría `benefits.default.update` con from/to.
- [ ] **Step 2:** `npx jest src/modules/benefits/benefits.service.spec.ts` → FAIL.
- [ ] **Step 3:** Implementar. La validación cruzada (reglas por tipo, fechas, superposición) va en el servicio. El DTO valida forma y rangos.
- [ ] **Step 4:** el mismo comando → PASS.

### Task 4: Controlador, módulo, registro, seed, reset y detalle de cuenta

**Files:**
- Create: `api/src/modules/benefits/benefits.controller.ts` (`@Controller('admin')`, guards `ApiKeyGuard, JwtAuthGuard, AdminGuard`)
- Create: `api/src/modules/benefits/benefits.module.ts` (imports `AuthModule`, providers `BenefitsService, AdminGuard`, exports `BenefitsService`)
- Modify: `api/src/app.module.ts`, `api/src/modules/user/user.module.ts`, `user.service.ts`, `user.repository.ts`
- Modify: `api/src/modules/seed/seed.service.ts`, `api/src/modules/tools/server-reset/server-reset.service.ts`
- Modify: `api/src/modules/admin/admin.module.ts`, `admin.service.ts` (`accountDetail` suma `benefits: await benefitsService.logsFor(username)`)
- Modify: `api/docs/admin.rest`
- Test: `api/src/modules/benefits/benefits.dto.spec.ts`

**Interfaces:**
- Consumes: `BenefitsService` (Task 3).
- Produces (HTTP): `GET /admin/benefits`, `PUT /admin/benefits/default`, `POST /admin/promotions`, `PUT /admin/promotions/:id`, `POST /admin/promotions/:id/cancel` (200), `DELETE /admin/promotions/:id` (200). `GET /admin/accounts/:u` suma `benefits: BenefitLogView[]`.

- [ ] **Step 1: Failing DTO test** con `class-validator` `validate(plainToInstance(CreatePromotionDto, …))`: `startsAt: '2026-01-01T10:00Z'` → error; `'2026-01-01T10:00'` → OK; `vipDays: 0` → error; `bonusPoints: 70000` → error.
- [ ] **Step 2:** `npx jest src/modules/benefits/benefits.dto.spec.ts` → FAIL hasta ajustar los DTO, después PASS.
- [ ] **Step 3:** Controlador y módulo; registrar `BenefitsModule` en `AppModule`.
- [ ] **Step 4:** Registro: `UserService.create` llama a `welcomeForRegistration()` antes de `userRepository.create(dto, vip)`. El repositorio recibe `{ accountLevel, expiresAt }` y los usa en lugar de `0 / new Date()`. Después del email exitoso, `logWelcome(...)` si hay `grant`. Un error al registrar el log se reporta con `Logger.error`, pero no hace fallar el registro.
- [ ] **Step 5:** Seed: `await tx.$executeRawUnsafe("EXEC sp_set_session_context @key = N'skip_player_benefits', @value = 1")` como primera sentencia de la transacción. Reset: si `resetMembInfo`, `DELETE FROM [dbo].[PlayerBenefitLog]`; si no, pero hay `resetCharacters`, `DELETE … WHERE Kind = 'character'`.
- [ ] **Step 6:** `admin.rest` con ejemplos de los 6 endpoints.
- [ ] **Step 7:** `npx jest` (todo) → PASS; `npx tsc --noEmit -p tsconfig.json` → sin errores; `npx eslint src/modules/benefits` → sin errores.

### Task 5: Pestaña "Beneficios" en el panel

**Files:**
- Modify: `front/src/pages/admin.astro`

**Interfaces:**
- Consumes: endpoints de Task 4 vía el proxy existente (`/api/admin/...`).

- [ ] **Step 1:** Tab `data-tab="benefits"` y panel `data-panel="benefits"` con:
  - "Hora del servidor ahora: …" y "Ahora rige" (bienvenida / actividad).
  - Formulario de la bienvenida fija: checkbox VIP, modo días/hasta, días, `datetime-local`, puntos, Guardar.
  - Tabla de promos (estado, tipo, nombre, desde, hasta, beneficio, cuentas) con acciones según estado: Editar/Cancelar si está vigente, Editar/Borrar si está programada.
- [ ] **Step 2:** Diálogo de promo: el tipo adapta los campos. `activity` muestra solo los días y el texto "Se suma al VIP que tenga. Se otorga al entrar al juego, una vez por cuenta." En una promo vigente se deshabilitan los campos que no se pueden editar. Errores de la API dentro del diálogo.
- [ ] **Step 3:** Las fechas se muestran y envían como texto del servidor (`YYYY-MM-DDTHH:mm` ⇄ `DD/MM/YYYY HH:mm`), sin `new Date()` del navegador.
- [ ] **Step 4:** Detalle de cuenta: sección "Beneficios recibidos" con tipo, promo o "config fija", días, vencimiento antes → después, y puntos por personaje.
- [ ] **Step 5:** `npx astro check` (si está configurado) o `npm run build` en `front` → sin errores.
