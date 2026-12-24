# Cobro del VIP en USDT (NOWPayments) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vender el VIP de 15 y 30 días en USDT, con acreditación automática.

**Architecture:** La tabla `Payment` se reutiliza con una columna `Provider`. La lógica de NOWPayments vive en archivos nuevos (`nowpayments.client.ts`, `nowpayments-rules.ts`, `usdt-payments.service.ts`) y reutiliza `deliver`/`revoke` de `PaymentsService`. El código de Mercado Pago solo cambia para ignorar órdenes ajenas.

**Tech Stack:** NestJS, Prisma + SQL Server, Jest; Astro (`mu-front`, tests con `node --test`).

**Spec:** `mu-api-backend/docs/superpowers/specs/2026-12-24-cobro-usdt-nowpayments-design.md`

## Global Constraints

- Precios: 15 días = 3 USDT, 30 días = 5 USDT. 7 días sin USDT.
- `pay_currency = usdtbsc`, `is_fee_paid_by_user = false`.
- En base `Currency = 'USD'`; en pantalla y mails `"3,00 USDT"`.
- SQL compatible con SQL Server anterior a 2016. Fechas con `GETDATE()`.
- Sin dependencias nuevas. Textos en español (voseo).
- Nunca imprimir ni commitear claves de `.env`.
- Rama `feat/cobro-usdt` en `mu-api-backend` y `mu-front`. Commits por ruta (hay cambios ajenos sin commitear en `ops/` y `docs/BACKUP.md`). Sin push.

## Review Focus

1. Jugador paga un poco de menos: no se acredita, ve que está incompleto, el admin puede aceptarlo (Task 3, 4).
2. Pago que llega con la orden ya vencida: se acredita (Task 3).
3. Segundo depósito a la misma dirección: no acredita dos veces, queda registrado (Task 3).
4. La conciliación de Mercado Pago consulta o vence órdenes USDT: no debe tocarlas (Task 4).
5. Total del mes sumando pesos con dólares: separados (Task 4).

Rutas relativas a `mu-api-backend/` salvo que empiecen con `mu-front/`.

---

### Task 1: Datos y catálogo

**Files:**
- Create: `prisma/migrations/23_payment_nowpayments/migration.sql`
- Modify: `prisma/schema.prisma` (model `Payment`), `src/modules/vip/vip-plans.ts`, `src/modules/vip/vip.controller.ts`
- Test: `src/modules/vip/vip-plans.spec.ts`

**Interfaces:**
- Produces: columnas `Provider VARCHAR(12) NOT NULL DEFAULT 'mercadopago'`, `NpPaymentId VARCHAR(30) NULL`, `PayAddress VARCHAR(64) NULL`, `PayAmount DECIMAL(18,8) NULL`, índice `IX_Payment_NpPaymentId`.
- Produces: `VipPriceOption.usdt?: number`; `buildVipCatalog(whatsappRaw, checkout = false, usdtCheckout = false)` devuelve además `usdtCheckout: boolean`.

- [ ] **Step 1: Crear ramas** `git switch -c feat/cobro-usdt` en ambos repos.
- [ ] **Step 2: Test que falla**

```ts
it('vende USDT solo en 15 y 30 días', () => {
  const catalog = buildVipCatalog('', false, true);
  expect(catalog.usdtCheckout).toBe(true);
  expect(catalog.plans[0].options.map((o) => [o.days, o.usdt])).toEqual([
    [7, undefined], [15, 3], [30, 5],
  ]);
});
```

- [ ] **Step 3:** `npx jest vip-plans` → FAIL.
- [ ] **Step 4:** Implementar. El controller pasa `NOWPAYMENTS_ENABLED === 'true' && !!NOWPAYMENTS_API_KEY`; con ventas pausadas, `usdtCheckout: false`. Migración con el mismo envoltorio `TRY/TRAN` de `22_payment_refunds`.
- [ ] **Step 5:** `npx prisma generate && npx jest vip-plans` → PASS. `npm run prisma:migrate` contra la base local → `23_payment_nowpayments` aplicada (si la base de `.env` no es local, frenar y avisar).
- [ ] **Step 6:** Commit `feat: datos y precios para cobrar el VIP en USDT`.

### Task 2: Cliente y reglas de NOWPayments

**Files:**
- Create: `src/modules/payments/nowpayments.client.ts`, `src/modules/payments/nowpayments-rules.ts`
- Test: `src/modules/payments/nowpayments-rules.spec.ts`

**Interfaces:**
- Produces:
  - `interface NpPayment { payment_id: number | string; payment_status: string; order_id?: string; pay_address: string; pay_amount: number; actually_paid?: number; price_amount: number; price_currency: string; pay_currency: string; parent_payment_id?: number | string | null }`
  - `NowPaymentsClient`: `get enabled(): boolean`; `createPayment(input: { orderId: string; priceAmount: number; description: string; ipnUrl?: string }): Promise<NpPayment>`; `getPayment(id: string): Promise<NpPayment>`
  - `mapNpStatus(s: string): { status: PaymentStatus; detail: string | null } | null`
  - `verifyNpSignature(secret: string, body: unknown, signature: string | undefined): boolean`

- [ ] **Step 1: Tests que fallan**

```ts
it.each([
  ['waiting', 'created', null], ['confirming', 'pending', null],
  ['confirmed', 'pending', null], ['sending', 'pending', null],
  ['partially_paid', 'pending', 'partially_paid'], ['finished', 'approved', null],
  ['failed', 'rejected', null], ['expired', 'expired', null],
  ['refunded', 'refunded', null],
])('%s → %s', (np, status, detail) => {
  expect(mapNpStatus(np)).toEqual({ status, detail });
});

it('un estado desconocido no se aplica', () => {
  expect(mapNpStatus('otro')).toBeNull();
});

it('valida la firma con las claves ordenadas en todos los niveles', () => {
  const signed = '{"a":1,"b":{"c":2,"d":3}}';
  const sig = createHmac('sha512', 's').update(signed).digest('hex');
  const body = { b: { d: 3, c: 2 }, a: 1 };
  expect(verifyNpSignature('s', body, sig)).toBe(true);
  expect(verifyNpSignature('otro', body, sig)).toBe(false);
  expect(verifyNpSignature('s', body, undefined)).toBe(false);
});
```

- [ ] **Step 2:** `npx jest nowpayments-rules` → FAIL.
- [ ] **Step 3:** Implementar. Cliente con `fetch`, base `https://api.nowpayments.io/v1`, header `x-api-key`, timeout 15 s, errores como `BadGatewayException`; `enabled` = `NOWPAYMENTS_ENABLED === 'true'` y hay API key.
- [ ] **Step 4:** `npx jest nowpayments-rules` → PASS.
- [ ] **Step 5: Verificar la moneda del precio.** Crear un cobro real (queda pendiente, no mueve plata) con `price_amount: 3, price_currency: 'usdtbsc'`. Si `pay_amount` es 3, el cliente usa `usdtbsc`; si la API lo rechaza, usa `usd` y se le informa al usuario el monto que pide.
- [ ] **Step 6:** Commit `feat: cliente y reglas de NOWPayments`.

### Task 3: Servicio de órdenes USDT

**Files:**
- Create: `src/modules/payments/usdt-payments.service.ts`
- Modify: `src/modules/payments/payments.service.ts` (`event` pasa a público)
- Test: `src/modules/payments/usdt-payments.service.spec.ts` (Prisma falso como el `setup()` de `payments.service.spec.ts`)

**Interfaces:**
- Consumes: Task 1 y 2; `PaymentsService.deliver(payment, source)`, `.revoke(payment, source)`, `.event(...)`; `canTransition`, `salesEnabled`.
- Produces `UsdtPaymentsService`:
  - `createCheckout(buyer: Buyer, level: number, days: number): Promise<{ id: string }>`
  - `statusForAccount(username: string, publicId: string): Promise<UsdtOrder>` con `UsdtOrder = { id; days; amount; payAmount; payAddress; network: 'BEP20'; status; statusDetail; delivered }`
  - `sync(npPaymentId: string, source: 'webhook' | 'reconcile' | 'player' | 'admin'): Promise<Payment | null>`
  - `reconcile(): Promise<void>`

- [ ] **Step 1: Tests que fallan** (cada uno con estas aserciones):
  - `crea la orden con el precio en USDT del catálogo`: `createCheckout(buyer, 2, 15)` → `create` con `Provider: 'nowpayments', Amount: 3, Currency: 'USD', Days: 15`; guarda `NpPaymentId`, `PayAddress`, `PayAmount`.
  - `no vende 7 días`: rechaza con `BadRequestException`.
  - `deshabilitado o ventas pausadas`: `ServiceUnavailableException`.
  - `limita a 5 órdenes abiertas por hora`: `HttpException` 429.
  - `si NOWPayments falla, la orden queda cancelled`.
  - `finished acredita una vez`: `deliver` llamado 1 vez; repetir con `Delivered: true` → 0.
  - `no acredita si price_amount no coincide`: `StatusDetail: 'amount_mismatch'`.
  - `partially_paid no acredita`: `Status: 'pending'`, detalle `partially_paid`.
  - `finished sobre una orden expired acredita`.
  - `depósito repetido (parent_payment_id) no acredita`: `deliver` no llamado, evento con nota que contiene `revisar`.
  - `refunded de un pago acreditado quita el VIP`.
  - `otra cuenta no ve la orden`: `NotFoundException`.
- [ ] **Step 2:** `npx jest usdt-payments` → FAIL.
- [ ] **Step 3:** Implementar.
  - `sync` siempre consulta `getPayment`; busca la orden por `NpPaymentId` (o por `parent_payment_id`); `UPDATE` condicionado al estado leído; guarda `PaymentMethod = 'usdtbsc'` y `PaidAt` al aprobar.
  - `canTransition` no permite pasar a `expired`: aplicarlo acá solo desde `created`/`pending` sin `partially_paid`.
  - `reconcile` cada 5 min y al arrancar: órdenes `nowpayments` en `created|pending|expired` creadas en los últimos 8 días (`valid_until` son 7), más `approved` sin entregar. Sin timer en `NODE_ENV=test`.
  - `statusForAccount` consulta la API como mucho cada 10 s por orden.
- [ ] **Step 4:** `npx jest usdt-payments` → PASS.
- [ ] **Step 5:** Commit `feat: órdenes de VIP en USDT`.

### Task 4: Endpoints y convivencia con Mercado Pago

**Files:**
- Create: `src/modules/payments/usdt-payments.controller.ts`
- Modify: `payments.module.ts`, `payments.service.ts`, `payments.controller.ts`, `refund-rules.ts`, `src/common/email/email.service.ts` (solo si arma montos), `.env.example`
- Test: `payments.service.spec.ts`, `refunds.service.spec.ts`, `payment-rules.spec.ts`

**Interfaces:**
- Consumes: Task 3.
- Produces:
  - `POST /api/v2/account/payments/usdt/checkout` (`CheckoutDto`), `GET /api/v2/account/payments/usdt/:id`, mismos guards que `AccountPaymentsController`.
  - `POST /api/v2/payments/webhook/nowpayments`: sin guards, `@SkipThrottle`; firma inválida o sin `NOWPAYMENTS_IPN_SECRET` → 401; si vale, `sync(payment_id, 'webhook')`.
  - `toPublic` suma `provider: 'mercadopago' | 'nowpayments'` y `operation: string | null` (`MpPaymentId ?? NpPaymentId`).
  - `summary.monthApprovedUsdt: number`; `monthApprovedAmount` queda solo en ARS.

- [ ] **Step 1: Tests que fallan**
  - `reconcile no consulta ni vence órdenes USDT`: cada consulta SQL de `reconcile` y `refreshOpenForAccount` contiene `[Provider] = 'mercadopago'`.
  - `el total del mes separa monedas`: `aggregate` se llama con `Currency: 'ARS'` y con `Currency: 'USD'`.
  - `admin acepta un pago incompleto con motivo`: orden `nowpayments/pending/partially_paid` → `adminDeliver(actor, id, 'faltó 0,01')` la pasa a `approved` y llama `deliver`; sin motivo → `BadRequestException`.
  - `refundBlocker({ Provider: 'nowpayments', Status: 'approved', ... })` es `'Pago en USDT: devolvelo a mano'`.
  - `el mail muestra "3,00 USDT" y el id de NOWPayments`.
- [ ] **Step 2:** `npx jest payments refunds payment-rules` → FAIL.
- [ ] **Step 3:** Implementar. `adminRecheck` de una orden `nowpayments` se deriva a `UsdtPaymentsService.sync` desde el controller. `.env.example`: `NOWPAYMENTS_ENABLED=false`, `NOWPAYMENTS_API_KEY=`, `NOWPAYMENTS_IPN_SECRET=`, `NOWPAYMENTS_IPN_URL=https://api.mucampana.com/api/v2/payments/webhook/nowpayments`.
- [ ] **Step 4:** `npm test && npm run build` → todo PASS.
- [ ] **Step 5:** Commit `feat: endpoints y panel para pagos en USDT`.

### Task 5: Web del jugador

**Files:**
- Modify: `mu-front/src/pages/vip.astro`, `mu-front/src/pages/api/account/[...path].ts`, `mu-front/src/lib/client/payments.ts`, `mu-front/src/pages/account.astro`
- Create: `mu-front/src/pages/account/pagar-usdt.astro`
- Test: `mu-front/test/` (seguir el patrón existente)

**Interfaces:**
- Consumes: endpoints y `UsdtOrder` de Task 3/4, `usdtCheckout` de Task 1.
- Produces: `formatMoney(3, 'USD') === '3,00 USDT'`; `formatMoney(2500, 'ARS')` sin cambios.

- [ ] **Step 1:** Test que falla de `formatMoney` con esas dos aserciones; `npm test` → FAIL. Implementar → PASS.
- [ ] **Step 2:** Proxy: permitir `POST ^payments\/usdt\/checkout$` y `GET ^payments\/usdt\/[0-9a-fA-F-]{36}$`.
- [ ] **Step 3:** `/vip`: en opciones con `usdt` y `usdtCheckout`, botón `Pagar desde otro país (3 USDT)` que crea la orden y va a `/account/pagar-usdt?id=…`. Sin sesión, sigue "Ingresá para comprar". La frase de precios pasa a `Los precios en pesos argentinos incluyen impuestos. Desde otros países se paga en USDT.`
- [ ] **Step 4:** `/account/pagar-usdt`: monto y dirección con botón copiar; `Enviá por la red BEP20 (BSC). Por otra red la plata se pierde.`; `La comisión de envío de tu app se paga aparte: tiene que llegar el monto completo.`; consulta el estado cada 10 s y corta al llegar a un estado final; `partially_paid` muestra `Llegó menos de lo pedido. Escribinos por un ticket.`
- [ ] **Step 5:** "Mis pagos": columna `N.º operación` con `operation`, método `USDT (BEP20)`, enlace `Ver datos de pago` en órdenes USDT `created|pending`.
- [ ] **Step 6:** `npm test && npm run build:site` → sin errores. Commit `feat: pago del VIP en USDT desde la web`.

### Task 6: Panel, despliegue y prueba real

**Files:**
- Modify: `mu-front/src/pages/admin.astro`, `mu-api-backend/docs/DEPLOY_VPS.md`

- [ ] **Step 1:** Panel: medio "USDT" distinguible, `N.º operación` con `operation`, botón `Reconsultar`, total del mes en ARS y USDT por separado, `Acreditar VIP` también en `partially_paid` (motivo obligatorio), textos de confirmación sin "Mercado Pago" en órdenes USDT. `npm run build:site` → sin errores. Commit.
- [ ] **Step 2:** `DEPLOY_VPS.md`: variables nuevas en el VPS, `npm run prisma:migrate`, webhook público. Commit.
- [ ] **Step 3: Prueba en el navegador local** con `NOWPAYMENTS_ENABLED=true`: crear orden de 15 días, ver dirección y monto, ver la orden en "Mis pagos" y en el panel.
- [ ] **Step 4: Prueba con plata real** (la hace el usuario): pagar una orden desde otra app y confirmar que el VIP se acredita solo y cuánto llegó al saldo. Deja verificado el segundo punto "A verificar" del spec. No marcar como terminado sin este paso.

---

## Estado al 2026-12-24

Tareas 1 a 6 programadas y revisadas, salvo el paso 4 de la tarea 6 (pago real).
Ramas `feat/cobro-usdt` en `mu-api-backend` y `mu-front`, sin unir a `main`.

### Pendiente
- [ ] NOWPayments: revisar "Payment covering" (tolerancia) y "Default payment status" (dejar en partially paid).
- [ ] VPS: variables nuevas (ver `docs/DEPLOY_VPS.md`) y unir las ramas a `main`.
- [ ] Pago real de 3 USDT: se acredita solo y aparece un evento `webhook` en el historial.
- [ ] Mirar en el navegador `/vip`, la página de pago y el panel.

### Menores sin resolver
- Una orden devuelta sigue mostrando "Pago acreditado" en su página.
- `amount_mismatch` muestra "confirmando" sin mandar a un ticket.
- Si falla la acreditación al aceptar un pago incompleto, no queda quién lo aceptó.
- La conciliación toma 100 órdenes; con más, las viejas no se revisan.
- "Comprobante" aparece en pagos USDT reembolsados y no funciona.
- El 401 del paso de verificación del VPS no detecta una clave mal cargada.
- Con MP apagado, `/vip` muestra además "Pagos no disponibles" o WhatsApp.
- Menciones a Mercado Pago en "Mi cuenta"; la auditoría no guarda el id de NOWPayments.
- Ya pasaba antes: las migraciones se ordenan alfabéticamente y una base nueva no se crea con `migrate deploy`.
