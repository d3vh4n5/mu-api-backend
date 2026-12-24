/** Plazo de Mercado Pago para devolver, desde la aprobación del pago. */
export const REFUND_MAX_DAYS = 180;

const DAY_MS = 86_400_000;

export type RefundablePayment = {
  Status: string;
  StatusDetail: string | null;
  MpPaymentId: string | null;
  PaidAt: Date | null;
  Provider?: string;
};

/**
 * Motivo por el que un pago no se devuelve desde el panel (null = se puede).
 * Los casos dudosos se resuelven a mano en Mercado Pago, para no devolver de
 * más ni pisar un reclamo.
 */
export function refundBlocker(
  p: RefundablePayment,
  now = Date.now(),
): string | null {
  if (p.Status === 'refunded') return 'Ya fue devuelto';
  if (p.Status === 'charged_back') return 'Tiene un contracargo';
  if (p.Status !== 'approved') return 'El pago no está aprobado';
  if (p.Provider === 'nowpayments') return 'Pago en USDT: devolvelo a mano';
  if (!p.MpPaymentId) return 'No tiene número de operación de Mercado Pago';
  if (p.StatusDetail === 'in_mediation') {
    return 'Tiene un reclamo abierto: resolvelo en Mercado Pago';
  }
  if (p.StatusDetail === 'amount_mismatch') {
    return 'El monto cobrado no coincide: revisalo en Mercado Pago';
  }
  if (p.StatusDetail === 'partially_refunded') {
    return 'Ya tiene una devolución parcial: completala en Mercado Pago';
  }
  if (p.PaidAt && now - p.PaidAt.getTime() > REFUND_MAX_DAYS * DAY_MS) {
    return `Pasaron más de ${REFUND_MAX_DAYS} días: Mercado Pago no lo permite`;
  }
  return null;
}

/**
 * MP_SALES_ENABLED=false pausa solo las compras nuevas. MP_ENABLED tiene que
 * seguir en true para recibir avisos, conciliar y devolver.
 */
export function salesEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.MP_SALES_ENABLED !== 'false';
}
