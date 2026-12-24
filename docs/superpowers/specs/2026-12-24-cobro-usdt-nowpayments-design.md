# Cobro del VIP en USDT para jugadores de otros países

Fecha: 2026-12-24. Estado: aprobado.

## Intención

Hay jugadores de Colombia y Venezuela que quieren comprar el VIP y hoy solo se
puede pagar con Mercado Pago en pesos. El pago tiene que acreditarse solo, sin
que el jugador mande comprobantes ni IDs de transacción.

## Decisiones

- Pasarela: NOWPayments. Moneda del pago: USDT en BSC (`usdtbsc`, BEP20).
- Precios: **15 días = 3 USDT**, **30 días = 5 USDT**. 7 días no se vende por USDT.
- Mercado Pago no cambia.
- La comisión de la pasarela la absorbe el servidor (`is_fee_paid_by_user=false`;
  en `true` el mínimo sube a ~5,13 USDT).
- La plata queda en el saldo de NOWPayments y se retira a mano a Binance.
- Devoluciones: manuales, fuera del sistema.

## Alternativas consideradas

| Opción | A favor | En contra | Resultado |
|---|---|---|---|
| Binance, dirección única, monto distinto por orden | Sin comisión de pasarela | Si el jugador no respeta el monto, no se sabe quién pagó; los TxID son públicos y el jugador no siempre lo ve | Descartada |
| NOWPayments, dirección por orden | Se identifica al que pagó aunque repitan monto; avisa al servidor | Comisión (~2% total estimado en USD 5); saldo en custodia | **Elegida** |
| PayPal | Conocido, tarjeta | Comisiones, contracargos, riesgo de retención | Descartada por ahora |
| Payoneer | - | Prohíbe cobrar a consumidores y créditos de juegos | Descartada |

## Fuera de alcance

PayPal, otras criptos o redes, retiros automáticos, devolución de cripto,
conversión automática de precios ARS/USDT, código QR.

## Comportamiento

### Jugador
1. En `/vip`, los planes de 15 y 30 días suman el botón "Pagar desde otro país
   (USDT)" con el precio en USDT.
2. Se abre una página de la orden con: monto exacto, dirección propia de la
   orden, red BEP20 destacada, botones de copiar, aviso de que la comisión de
   envío de su app se paga aparte, y el estado, que se actualiza solo.
3. Con el pago completo se acredita el VIP y llega el mismo mail que hoy.
4. La orden aparece en "Mis pagos" y se puede volver a abrir.

### Estados

| NOWPayments | Estado propio |
|---|---|
| waiting | created |
| confirming, confirmed, sending | pending |
| partially_paid | pending, detalle `partially_paid` |
| finished | approved (acredita) |
| failed | rejected |
| expired | expired |
| refunded | refunded (quita el VIP) |

Solo `finished` acredita solo. Un pago que llega después de marcada la orden
como vencida se acredita igual.

### Admin
- Los pagos USDT se ven en el panel junto a los de Mercado Pago, identificados.
- Un pago incompleto (`partially_paid`) se puede aceptar y acreditar a mano,
  con motivo y auditoría.
- No se ofrece devolver desde el panel; el motivo que se muestra es
  "Pago en USDT: devolvelo a mano".
- El total cobrado del mes se muestra separado por moneda. No se suman ARS y USD.

## Partes

- **Datos:** la tabla `Payment` se reutiliza, con columnas nuevas para el
  proveedor (default Mercado Pago), id del cobro en NOWPayments, dirección y
  monto a pagar. `Currency` es `CHAR(3)`: se guarda `USD` y se muestra "USDT".
- **API:** cliente de NOWPayments, creación de la orden, webhook IPN y
  conciliación propia. La conciliación y las consultas de Mercado Pago no tocan
  órdenes USDT, y viceversa.
- **Webhook:** se valida la firma `x-nowpayments-sig` (HMAC-SHA512 del cuerpo con
  las claves ordenadas) y además el estado se consulta siempre a la API.
- **Entrega:** se reutilizan `deliver` y `revoke`.
- **Configuración:** `NOWPAYMENTS_ENABLED`, `NOWPAYMENTS_API_KEY`,
  `NOWPAYMENTS_IPN_SECRET`, `NOWPAYMENTS_IPN_URL` (URL pública del webhook; vacía
  en local, donde alcanza con la conciliación). `MP_SALES_ENABLED=false` pausa
  también las compras USDT.
- **Web y textos:** `/vip`, "Mis pagos", panel, montos con decimales en USD
  (web y mails), y la frase "Los precios están en pesos argentinos". Revisar si
  `/terms` necesita el mismo ajuste.

## Reglas de seguridad

- El precio sale del catálogo del servidor, nunca del front.
- Un jugador solo ve sus propias órdenes.
- Un cobro acredita como máximo una vez.
- Un segundo depósito a la misma dirección no acredita de nuevo: queda
  registrado para que lo revise un admin.
- Vale el mismo límite de órdenes abiertas por hora que en Mercado Pago.

## Queda a criterio del implementador

Nombres de columnas y archivos, diseño visual de la página de la orden y
frecuencia de actualización del estado.

## A verificar al programar

- Si `price_currency=usdtbsc` hace que el jugador pague exactamente 3 o 5
  (la prueba con `price_currency=usd` pidió 4,99 por USD 5).
- Cuánto llega al saldo en un pago real chico.
