import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PaymentStatus } from './payment-rules';

const STATUS: Record<string, PaymentStatus> = {
  waiting: 'created',
  confirming: 'pending',
  confirmed: 'pending',
  sending: 'pending',
  partially_paid: 'pending',
  finished: 'approved',
  failed: 'rejected',
  expired: 'expired',
  refunded: 'refunded',
};

/** status_detail de un pago que llegó por menos de lo pedido. */
export const PARTIALLY_PAID = 'partially_paid';

/** Estado de NOWPayments → estado propio (null = desconocido, no se aplica). */
export function mapNpStatus(
  npStatus: string,
): { status: PaymentStatus; detail: string | null } | null {
  if (!Object.hasOwn(STATUS, npStatus)) return null;
  return {
    status: STATUS[npStatus],
    detail: npStatus === PARTIALLY_PAID ? PARTIALLY_PAID : null,
  };
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(source)
      .sort()
      .map((key) => [key, sortKeys(source[key])]),
  );
}

/**
 * Valida el header x-nowpayments-sig: HMAC-SHA512 (hex) del JSON del aviso con
 * las claves ordenadas, firmado con la IPN secret key.
 */
export function verifyNpSignature(
  secret: string,
  body: unknown,
  signature: string | undefined,
): boolean {
  if (!signature) return false;
  const expected = createHmac('sha512', secret)
    .update(JSON.stringify(sortKeys(body)))
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.toLowerCase(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
