import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Payment } from '../../../generated/prisma/client.js';
import { AdminActor, writeAdminAudit } from '../../common/audit/admin-audit';
import { PrismaService } from '../../prisma/prisma.service';
import { findVipOption } from '../vip/vip-plans';
import {
  NP_PAY_CURRENCY,
  NowPaymentsClient,
  NpPayment,
} from './nowpayments.client';
import { PARTIALLY_PAID, mapNpStatus } from './nowpayments-rules';
import { PaymentStatus, REVOKE_STATUSES, canTransition } from './payment-rules';
import { Buyer, PaymentsService } from './payments.service';
import { salesEnabled } from './refund-rules';

export const NOWPAYMENTS = 'nowpayments';
/** En la base (CHAR(3)); en pantalla se muestra como USDT. */
export const USDT_DB_CURRENCY = 'USD';

/** Lo que ve el jugador para pagar su orden. */
export interface UsdtOrder {
  id: string;
  days: number;
  amount: number;
  payAmount: number | null;
  payAddress: string | null;
  network: 'BEP20';
  status: string;
  statusDetail: string | null;
  delivered: boolean;
}

type Source = 'webhook' | 'reconcile' | 'player' | 'admin';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Mismo límite que en Mercado Pago (cuenta las órdenes de los dos). */
const MAX_OPEN_PER_HOUR = 5;
const RECONCILE_EVERY_MS = 5 * 60 * 1000;
/** NOWPayments acepta el pago hasta 7 días (valid_until). */
const OPEN_DAYS = 8;
const PLAYER_REFRESH_MS = 10_000;

function priceMatches(expected: number, np: NpPayment): boolean {
  return (
    np.pay_currency === NP_PAY_CURRENCY &&
    [NP_PAY_CURRENCY, 'usd'].includes(np.price_currency) &&
    Math.abs(Number(np.price_amount) - expected) < 0.000001
  );
}

/** Órdenes de VIP pagadas en USDT a través de NOWPayments. */
@Injectable()
export class UsdtPaymentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('UsdtPayments');
  private timer?: NodeJS.Timeout;
  private reconciling = false;
  private readonly playerRefreshAt = new Map<number, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly np: NowPaymentsClient,
    private readonly payments: PaymentsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || !this.np.enabled) return;
    this.timer = setInterval(() => void this.reconcile(), RECONCILE_EVERY_MS);
    this.timer.unref();
    setTimeout(() => void this.reconcile(), 8_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async createCheckout(
    buyer: Buyer,
    level: number,
    days: number,
  ): Promise<{ id: string }> {
    if (!this.np.enabled || !salesEnabled()) {
      throw new ServiceUnavailableException(
        'Los pagos en USDT no están disponibles por el momento',
      );
    }
    const option = findVipOption(level, days);
    if (!option?.usdt) {
      throw new BadRequestException('Ese plan no se puede pagar en USDT');
    }

    const [{ open }] = await this.prisma.$queryRaw<{ open: number }[]>`
      SELECT COUNT(*) AS [open] FROM [dbo].[Payment]
      WHERE [AccountId] = ${buyer.username}
        AND [Status] IN ('created', 'pending')
        AND [CreatedAt] > DATEADD(HOUR, -1, GETDATE())`;
    if (Number(open) >= MAX_OPEN_PER_HOUR) {
      throw new HttpException(
        'Tenés varios pagos sin completar. Esperá un rato o terminá alguno de ellos.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const payment = await this.prisma.payment.create({
      data: {
        AccountId: buyer.username,
        Product: 'vip',
        PlanLevel: option.level,
        Days: option.days,
        Amount: option.usdt,
        Currency: USDT_DB_CURRENCY,
        Provider: NOWPAYMENTS,
      },
    });
    const publicId = payment.PublicId.toLowerCase();

    try {
      const np = await this.np.createPayment({
        orderId: publicId,
        priceAmount: option.usdt,
        description: `Mu Campana: ${option.name} por ${option.days} días`,
        ipnUrl: process.env.NOWPAYMENTS_IPN_URL?.trim() || undefined,
      });
      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [NpPaymentId] = ${String(np.payment_id)}, [PayAddress] = ${np.pay_address},
            [PayAmount] = ${np.pay_amount}, [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id}`;
      await this.payments.event(payment.Id, null, 'checkout', {
        status: 'created',
        note: `Cobro NOWPayments ${np.payment_id}`,
      });
      return { id: publicId };
    } catch (err) {
      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Status] = 'cancelled', [StatusDetail] = 'provider_error', [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id}`;
      await this.payments.event(payment.Id, null, 'checkout', {
        status: 'cancelled',
        note: `No se pudo crear el cobro: ${(err as Error).message}`,
      });
      throw err;
    }
  }

  async statusForAccount(
    username: string,
    publicId: string,
  ): Promise<UsdtOrder> {
    let payment = GUID.test(publicId)
      ? await this.prisma.payment.findUnique({
          where: { PublicId: publicId.toLowerCase() },
        })
      : null;
    if (
      !payment ||
      payment.AccountId !== username ||
      payment.Provider !== NOWPAYMENTS
    ) {
      throw new NotFoundException('Pago no encontrado');
    }
    const open =
      ['created', 'pending', 'expired'].includes(payment.Status) ||
      (payment.Status === 'approved' && !payment.Delivered);
    const last = this.playerRefreshAt.get(payment.Id) ?? 0;
    if (
      open &&
      payment.NpPaymentId &&
      this.np.enabled &&
      Date.now() - last >= PLAYER_REFRESH_MS
    ) {
      if (this.playerRefreshAt.size > 5_000) this.playerRefreshAt.clear();
      this.playerRefreshAt.set(payment.Id, Date.now());
      try {
        payment = (await this.sync(payment.NpPaymentId, 'player')) ?? payment;
      } catch (err) {
        this.logger.warn(
          `Consulta de ${publicId} (jugador): ${(err as Error).message}`,
        );
      }
    }
    return {
      id: payment.PublicId.toLowerCase(),
      days: payment.Days,
      amount: Number(payment.Amount),
      payAmount: payment.PayAmount === null ? null : Number(payment.PayAmount),
      payAddress: payment.PayAddress,
      network: 'BEP20',
      status: payment.Status,
      statusDetail: payment.StatusDetail,
      delivered: payment.Delivered,
    };
  }

  /**
   * Reconsulta pedida desde el panel. null = no es una orden USDT (la atiende
   * Mercado Pago).
   */
  async adminRecheck(actor: AdminActor, publicId: string) {
    const payment = GUID.test(publicId)
      ? await this.prisma.payment.findUnique({
          where: { PublicId: publicId.toLowerCase() },
        })
      : null;
    if (payment?.Provider !== NOWPAYMENTS) return null;
    if (!this.np.enabled || !payment.NpPaymentId) {
      throw new ServiceUnavailableException(
        'No se puede consultar este cobro en NOWPayments',
      );
    }
    const result = (await this.sync(payment.NpPaymentId, 'admin')) ?? payment;
    await writeAdminAudit(this.prisma, actor, {
      action: 'payment.recheck',
      targetType: 'payment',
      target: publicId.toLowerCase(),
      details: { account: payment.AccountId, status: result.Status },
    });
    return {
      message: `Estado actual: ${result.Status}${result.Delivered ? ' (acreditado)' : ''}`,
    };
  }

  /** Consulta el cobro en NOWPayments (nunca se confía en el aviso) y lo aplica. */
  async sync(
    npPaymentId: string,
    source: Source,
    /** parent_payment_id del aviso firmado: la consulta puede no traerlo. */
    parentId?: string,
  ): Promise<Payment | null> {
    if (!/^\d{1,30}$/.test(npPaymentId)) {
      throw new BadRequestException('Id de pago inválido');
    }
    const np = await this.np.getPayment(npPaymentId);
    const parent = np.parent_payment_id ?? parentId;
    let repeated = !!parent;
    let payment = await this.prisma.payment.findFirst({
      where: {
        NpPaymentId: String(parent || np.payment_id),
        Provider: NOWPAYMENTS,
      },
    });
    // Un cobro que no es el de la orden pero la nombra: solo se registra en su
    // historial, nunca acredita
    if (!payment && np.order_id && GUID.test(np.order_id)) {
      const order = await this.prisma.payment.findUnique({
        where: { PublicId: np.order_id.toLowerCase() },
      });
      if (
        order?.Provider === NOWPAYMENTS &&
        order.NpPaymentId !== String(np.payment_id)
      ) {
        payment = order;
        repeated = true;
      }
    }
    const note = (text: string, statusDetail?: string) =>
      this.payments.event(payment?.Id ?? null, null, source, {
        status: np.payment_status,
        statusDetail,
        note: text,
      });

    if (!payment) {
      this.logger.warn(`Cobro ${np.payment_id} sin orden asociada: revisar`);
      await note(`Cobro ${np.payment_id} sin orden asociada`);
      return null;
    }
    if (repeated) {
      this.logger.warn(
        `Depósito repetido (cobro ${np.payment_id}) en ${payment.PublicId}: revisar`,
      );
      await note(
        `Depósito repetido (cobro ${np.payment_id}, ${np.actually_paid ?? '?'} USDT${np.payin_hash ? `, hash ${np.payin_hash}` : ''}): revisar, no se acredita solo`,
      );
      return payment;
    }
    // Datos del comprobante del jugador: se guardan en cada consulta (también
    // completa pagos viejos al reconsultar desde el panel)
    const payinHash = np.payin_hash?.slice(0, 100) || null;
    const paid =
      np.actually_paid === undefined || np.actually_paid === null
        ? null
        : Number(np.actually_paid);
    if (
      (payinHash && payinHash !== payment.PayinHash) ||
      (paid !== null &&
        (payment.ActuallyPaid === null ||
          payment.ActuallyPaid === undefined ||
          Number(payment.ActuallyPaid) !== paid))
    ) {
      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [PayinHash] = ISNULL(${payinHash}, [PayinHash]),
            [ActuallyPaid] = ISNULL(${paid}, [ActuallyPaid])
        WHERE [Id] = ${payment.Id}`;
    }
    const mapped = mapNpStatus(np.payment_status);
    if (!mapped) {
      await note('Estado de NOWPayments desconocido, no se aplica');
      return payment;
    }

    const amountOk = priceMatches(Number(payment.Amount), np);
    const status = mapped.status;
    const detail =
      status === 'approved' && !amountOk ? 'amount_mismatch' : mapped.detail;
    const current = payment.Status as PaymentStatus;
    // Vencer solo lo que no recibió nada de plata
    const applies =
      status === 'expired'
        ? (current === 'created' || current === 'pending') &&
          payment.StatusDetail !== PARTIALLY_PAID
        : canTransition(current, status) ||
          (current === status &&
            current !== 'approved' &&
            (payment.StatusDetail ?? null) !== detail);

    if (applies) {
      const isApproved = status === 'approved' ? 1 : 0;
      const updated = await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Status] = ${status},
            [StatusDetail] = ${detail},
            [PaymentMethod] = ${NP_PAY_CURRENCY},
            [PaidAt] = CASE WHEN ${isApproved} = 1 AND [PaidAt] IS NULL THEN GETDATE() ELSE [PaidAt] END,
            [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id} AND [Status] = ${current}`;
      const received =
        detail === PARTIALLY_PAID
          ? ` · llegaron ${np.actually_paid ?? '?'} de ${np.pay_amount} USDT`
          : '';
      await note(
        updated
          ? `${current} -> ${status}${received}`
          : 'Cambió en paralelo, se ignora este aviso',
        detail ?? undefined,
      );
    }

    const fresh = await this.prisma.payment.findUniqueOrThrow({
      where: { Id: payment.Id },
    });
    if (fresh.Status === 'approved' && !fresh.Delivered && amountOk) {
      await this.payments.deliver(fresh, source);
    } else if (
      REVOKE_STATUSES.includes(fresh.Status as PaymentStatus) &&
      fresh.Delivered &&
      !fresh.Revoked
    ) {
      await this.payments.revoke(fresh, source);
    }
    return this.prisma.payment.findUniqueOrThrow({ where: { Id: payment.Id } });
  }

  /** Por si se perdió un aviso (y en local, donde no llegan). */
  async reconcile(): Promise<void> {
    if (this.reconciling || !this.np.enabled) return;
    this.reconciling = true;
    try {
      const open = await this.prisma.$queryRaw<Payment[]>`
        SELECT TOP 100 * FROM [dbo].[Payment]
        WHERE [Provider] = 'nowpayments' AND [NpPaymentId] IS NOT NULL
          AND (([Status] IN ('created', 'pending', 'expired')
                AND [CreatedAt] > DATEADD(DAY, ${-OPEN_DAYS}, GETDATE()))
            OR ([Status] = 'approved' AND [Delivered] = 0 AND ISNULL([StatusDetail], '') <> 'amount_mismatch'))
        ORDER BY [CreatedAt] DESC`;
      for (const payment of open) {
        try {
          await this.sync(payment.NpPaymentId!, 'reconcile');
        } catch (err) {
          this.logger.warn(
            `Conciliación de ${payment.PublicId}: ${(err as Error).message}`,
          );
        }
      }
      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Status] = 'expired', [UpdatedAt] = GETDATE()
        WHERE [Provider] = 'nowpayments' AND [Status] = 'created'
          AND [CreatedAt] < DATEADD(DAY, ${-OPEN_DAYS}, GETDATE())`;
    } catch (err) {
      this.logger.error(`Conciliación: ${(err as Error).message}`);
    } finally {
      this.reconciling = false;
    }
  }
}
