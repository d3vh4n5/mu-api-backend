import { createHmac, timingSafeEqual } from 'node:crypto';

export const PAYMENT_STATUSES = [
  'created',
  'pending',
  'approved',
  'rejected',
  'cancelled',
  'refunded',
  'charged_back',
  'expired',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Estados en los que el VIP comprado se tiene que quitar. */
export const REVOKE_STATUSES: readonly PaymentStatus[] = [
  'refunded',
  'charged_back',
];

/**
 * Estado de MP → estado propio. `in_mediation` (el comprador abrió un
 * reclamo) sigue como aprobado: lo resuelve el admin si MP termina
 * devolviendo la plata (llega como refunded/charged_back).
 */
export function mapMpStatus(mpStatus: string): PaymentStatus | null {
  switch (mpStatus) {
    case 'approved':
    case 'in_mediation':
      return 'approved';
    case 'pending':
    case 'in_process':
    case 'authorized':
      return 'pending';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    case 'refunded':
      return 'refunded';
    case 'charged_back':
      return 'charged_back';
    default:
      return null;
  }
}

/**
 * Si un cambio de estado se aplica. Las notificaciones de MP pueden llegar
 * desordenadas: un "pending" viejo no pisa un "approved", y un reembolso o
 * contracargo es definitivo.
 */
export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  if (from === to) return false;
  if (from === 'refunded' || from === 'charged_back') {
    // Un contracargo puede llegar después de un reembolso parcial y viceversa
    return to === 'refunded' || to === 'charged_back';
  }
  if (from === 'approved') return REVOKE_STATUSES.includes(to);
  // created/pending/rejected/cancelled/expired: cualquier estado nuevo de MP
  // (un pago rechazado se puede reintentar sobre la misma preferencia)
  return to !== 'created' && to !== 'expired';
}

/**
 * Valida el header x-signature de un webhook de Mercado Pago.
 * Formato: "ts=1704908010,v1=<hmac hex>". El manifiesto firmado es
 * `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` (se omite cada parte
 * que no venga). data.id alfanumérico va en minúsculas.
 */
export function verifyMpSignature(params: {
  secret: string;
  signature: string | undefined;
  requestId: string | undefined;
  dataId: string | undefined;
}): boolean {
  const { secret, signature, requestId, dataId } = params;
  if (!signature) return false;

  let ts: string | undefined;
  let v1: string | undefined;
  for (const part of signature.split(',')) {
    const [key, value] = part.split('=').map((s) => s?.trim());
    if (key === 'ts') ts = value;
    if (key === 'v1') v1 = value;
  }
  if (!ts || !v1) return false;

  let manifest = '';
  if (dataId) manifest += `id:${dataId.toLowerCase()};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${ts};`;

  const expected = createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1.toLowerCase(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** El monto cobrado coincide con la orden (MP puede devolver decimales). */
export function amountMatches(
  expected: number,
  currency: string,
  mp: { transaction_amount?: number; currency_id?: string },
): boolean {
  if (mp.currency_id !== currency) return false;
  if (typeof mp.transaction_amount !== 'number') return false;
  return Math.abs(mp.transaction_amount - expected) < 0.01;
}

/** Estado del mail al jugador. */
export type MailStatus =
  | 'sending'
  | 'delivered'
  | 'soft_bounce'
  | 'failed'
  | 'error'
  | 'no_email';

/** Estados que todavía pueden cambiar (se siguen consultando a Brevo). */
export const MAIL_OPEN_STATUSES: MailStatus[] = ['sending', 'soft_bounce'];

/**
 * Resume los eventos de Brevo de un mail: entregado si hay cualquier señal de
 * entrega; fallido ante rebote definitivo, bloqueo o dirección inválida;
 * rebote temporal (Brevo reintenta) si solo hubo softBounces/deferred.
 */
export function mailStatusFromEvents(
  events: { event: string; reason?: string }[],
): { status: MailStatus; detail?: string } {
  const has = (...names: string[]) =>
    events.find((e) => names.includes(e.event));
  const delivered = has(
    'delivered',
    'opened',
    'uniqueOpened',
    'clicks',
    'loadedByProxy',
    'spam',
  );
  if (delivered) {
    return {
      status: 'delivered',
      detail: delivered.event === 'spam' ? 'Marcado como spam' : undefined,
    };
  }
  const failed = has('hardBounces', 'blocked', 'invalid', 'error');
  if (failed) {
    return { status: 'failed', detail: failed.reason ?? failed.event };
  }
  const soft = has('softBounces', 'deferred');
  if (soft) {
    // Brevo lo cuenta como temporal, pero un dominio sin servidor de correo
    // no se va a poder entregar nunca
    const noDomain = /unable to find mx|no mx|domain not found|host not found/i;
    return {
      status: noDomain.test(soft.reason ?? '') ? 'failed' : 'soft_bounce',
      detail: soft.reason ?? soft.event,
    };
  }
  return { status: 'sending' };
}
