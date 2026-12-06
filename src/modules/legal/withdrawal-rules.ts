/**
 * Revisión automática de un pedido de arrepentimiento. Es solo informativa:
 * el pedido se guarda siempre (Res. 424/2020 no permite exigir trámites) y el
 * resultado se le muestra al staff para que decida. No bloquea compras.
 */

/** Plazo legal para arrepentirse (Ley 24.240, art. 34), en días corridos. */
export const WITHDRAWAL_DAYS = 10;

/** Ventana para contar pedidos previos de la misma cuenta o correo. */
export const REPEAT_WINDOW_DAYS = 90;

export type WithdrawalFlag =
  /** No se encontró ningún pago con los datos del pedido. */
  | 'no_payment'
  /** El pago no está aprobado (pendiente, rechazado, vencido...). */
  | 'not_paid'
  /** El pago ya fue devuelto, contracargado o se le quitó el VIP. */
  | 'already_refunded'
  /** Aprobado pero el VIP todavía no se acreditó. */
  | 'not_delivered'
  /** Pasaron más de WITHDRAWAL_DAYS días corridos. */
  | 'late'
  /** La cuenta escrita no es la del pago. */
  | 'account_mismatch'
  /** Ya hay otro pedido pendiente o resuelto para el mismo pago. */
  | 'duplicate'
  /** Con este pedido son 2 o más en REPEAT_WINDOW_DAYS días. */
  | 'repeat'
  /** Falló la revisión automática: revisar a mano. */
  | 'check_error';

export interface PaymentLike {
  AccountId: string;
  Status: string;
  Delivered: boolean;
  Revoked: boolean;
  PaidAt: Date | null;
  DeliveredAt: Date | null;
}

export interface WithdrawalCheckInput {
  payment: PaymentLike | null;
  /** Cuenta que escribió el jugador ('' si no la puso). */
  account: string;
  /** GETDATE() del SQL Server (ver serverNow). */
  now: Date;
  /** Otros pedidos pendientes/resueltos para el mismo pago. */
  samePaymentRequests: number;
  /** Pedidos anteriores de la cuenta o correo en REPEAT_WINDOW_DAYS días. */
  priorRequests: number;
}

export interface WithdrawalCheck {
  flags: WithdrawalFlag[];
  /** Días corridos desde la acreditación (o el pago); null sin pago. */
  daysSincePurchase: number | null;
}

const REFUNDED_STATUSES = new Set(['refunded', 'charged_back']);

/**
 * Días corridos entre dos fechas del reloj del servidor. El día de la compra
 * es el día 0; el plazo vence al terminar el día WITHDRAWAL_DAYS.
 * Las fechas traen la hora de pared del servidor en sus campos UTC.
 */
export function calendarDaysBetween(from: Date, to: Date): number {
  const day = (d: Date) =>
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((day(to) - day(from)) / 86_400_000);
}

export function checkWithdrawal(input: WithdrawalCheckInput): WithdrawalCheck {
  const flags: WithdrawalFlag[] = [];
  const { payment } = input;
  let daysSincePurchase: number | null = null;

  if (!payment) {
    flags.push('no_payment');
  } else {
    if (REFUNDED_STATUSES.has(payment.Status) || payment.Revoked) {
      flags.push('already_refunded');
    } else if (payment.Status !== 'approved') {
      flags.push('not_paid');
    } else if (!payment.Delivered) {
      flags.push('not_delivered');
    }

    const start = payment.DeliveredAt ?? payment.PaidAt;
    if (start) {
      daysSincePurchase = calendarDaysBetween(start, input.now);
      if (daysSincePurchase > WITHDRAWAL_DAYS) flags.push('late');
    }

    if (
      input.account &&
      input.account.toLowerCase() !== payment.AccountId.toLowerCase()
    ) {
      flags.push('account_mismatch');
    }

    if (input.samePaymentRequests > 0) flags.push('duplicate');
  }

  if (input.priorRequests >= 1) flags.push('repeat');

  return { flags, daysSincePurchase };
}

/** Texto para el staff de cada marca. */
export const FLAG_LABELS: Record<WithdrawalFlag, string> = {
  no_payment: 'No se encontró el pago: revisar a mano',
  not_paid: 'El pago no está aprobado: no hay nada que devolver',
  already_refunded: 'El pago ya fue devuelto o revocado',
  not_delivered: 'Pago aprobado pero el VIP no se acreditó',
  late: `Fuera de término (más de ${WITHDRAWAL_DAYS} días corridos)`,
  account_mismatch: 'La cuenta escrita no es la del pago',
  duplicate: 'Ya hay otro pedido para este pago',
  repeat: `Reincidente: 2 o más pedidos en ${REPEAT_WINDOW_DAYS} días`,
  check_error: 'Falló la revisión automática: revisar a mano',
};
