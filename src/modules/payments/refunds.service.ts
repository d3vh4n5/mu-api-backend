import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { Payment, PaymentRefund } from '../../../generated/prisma/client';
import {
  writeAdminAudit,
  type AdminActor,
} from '../../common/audit/admin-audit';
import {
  MercadoPagoClient,
  MpRequestError,
  type MpPayment,
  type MpRefund,
} from './mercadopago.client';
import { PaymentsService } from './payments.service';
import { amountMatches } from './payment-rules';
import { refundBlocker } from './refund-rules';

export type RefundStatus =
  | 'processing'
  | 'in_process'
  | 'approved'
  | 'rejected'
  | 'uncertain';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SETTLE_EVERY_MS = 5 * 60 * 1000;
/** Un "processing" más viejo que esto quedó de una API que se cortó. */
const STALE_MINUTES = 2;

/**
 * Devoluciones totales por Mercado Pago. Regla central: ante la duda no se
 * vuelve a devolver. La fila se guarda antes de llamar a MP y un resultado
 * incierto se averigua consultando, con la misma clave de idempotencia.
 */
@Injectable()
export class RefundsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Refunds');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mp: MercadoPagoClient,
    private readonly payments: PaymentsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || !this.mp.enabled) return;
    this.timer = setInterval(() => void this.settle(), SETTLE_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async refund(actor: AdminActor, publicId: string, reason: string) {
    if (!this.mp.enabled) {
      throw new ServiceUnavailableException('Mercado Pago no está configurado');
    }
    const payment = await this.findPayment(publicId);
    const existing = await this.prisma.paymentRefund.findUnique({
      where: { PaymentId: payment.Id },
    });
    if (existing?.Status === 'approved') {
      throw new ConflictException('El pago ya fue devuelto');
    }
    if (existing?.Status === 'in_process') {
      throw new ConflictException(
        'Mercado Pago ya está procesando esta devolución',
      );
    }
    const blocker = refundBlocker(payment);
    if (blocker) throw new BadRequestException(blocker);

    // Estado real en MP antes de mover plata: la base puede estar atrasada
    const mp = await this.mp.getPayment(payment.MpPaymentId!);
    await this.assertRefundable(payment, mp);

    const row = await this.claim(actor, payment, existing, reason);
    await this.audit(actor, 'payment.refund.request', payment, reason, {
      refundId: row.Id,
    });
    return this.execute(actor, payment, mp, row);
  }

  private async assertRefundable(payment: Payment, mp: MpPayment) {
    if (mp.status !== 'approved') {
      await this.payments.syncMpPayment(String(mp.id), 'admin');
      throw new ConflictException(
        `En Mercado Pago el pago está "${mp.status}". Actualicé el estado: revisalo.`,
      );
    }
    if ((mp.transaction_amount_refunded ?? 0) > 0) {
      throw new ConflictException(
        'Ya tiene una devolución parcial: completala en Mercado Pago',
      );
    }
    if (!amountMatches(Number(payment.Amount), payment.Currency, mp)) {
      throw new ConflictException(
        'El monto cobrado no coincide: revisalo en Mercado Pago',
      );
    }
  }

  /** Reserva la devolución. Solo un pedido a la vez pasa de acá. */
  private async claim(
    actor: AdminActor,
    payment: Payment,
    existing: PaymentRefund | null,
    reason: string,
  ): Promise<PaymentRefund> {
    const by = actor.username.slice(0, 10);
    if (!existing) {
      try {
        return await this.prisma.paymentRefund.create({
          data: {
            PaymentId: payment.Id,
            MpPaymentId: payment.MpPaymentId!,
            IdempotencyKey: randomUUID(),
            Amount: payment.Amount,
            Currency: payment.Currency,
            Reason: reason,
            RequestedBy: by,
          },
        });
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw inProgress();
        throw err;
      }
    }
    // Rechazada: pedido nuevo. Incierta: misma clave, MP no la repite.
    const key =
      existing.Status === 'rejected' ? randomUUID() : existing.IdempotencyKey;
    const claimed = await this.prisma.$executeRaw`
      UPDATE [dbo].[PaymentRefund]
      SET [Status] = 'processing', [IdempotencyKey] = ${key},
          [Reason] = ${reason}, [RequestedBy] = ${by},
          [Error] = NULL, [UpdatedAt] = GETDATE()
      WHERE [Id] = ${existing.Id} AND [IdempotencyKey] = ${existing.IdempotencyKey}
        AND [Status] IN ('rejected', 'uncertain')`;
    if (!claimed) throw inProgress();
    return this.prisma.paymentRefund.findUniqueOrThrow({
      where: { Id: existing.Id },
    });
  }

  private async execute(
    actor: AdminActor,
    payment: Payment,
    mp: MpPayment,
    row: PaymentRefund,
  ) {
    let refund: MpRefund;
    try {
      refund = await this.mp.refundPayment(row.MpPaymentId, row.IdempotencyKey);
    } catch (err) {
      const definitive = err instanceof MpRequestError && err.definitive;
      const detail =
        (err instanceof MpRequestError && err.mpMessage) ||
        (err as Error).message;
      await this.save(row.Id, definitive ? 'rejected' : 'uncertain', {
        error: detail,
      });
      await this.audit(
        actor,
        definitive ? 'payment.refund.rejected' : 'payment.refund.uncertain',
        payment,
        detail,
      );
      throw new BadGatewayException(
        definitive
          ? `Mercado Pago rechazó la devolución: ${detail}. No se tocó el VIP.`
          : 'Mercado Pago no confirmó la devolución. Quedó como incierta y se vuelve a consultar sola: no la hagas por otro medio.',
      );
    }

    const status = await this.complete(payment, mp, row, refund);
    await this.audit(actor, `payment.refund.${status}`, payment, row.Reason, {
      mpRefundId: refund.id,
    });
    if (status === 'rejected') {
      throw new BadGatewayException(
        'Mercado Pago rechazó la devolución. No se tocó el VIP.',
      );
    }
    return {
      status,
      refundId: String(refund.id),
      message:
        status === 'approved'
          ? `Pago de ${payment.AccountId} devuelto (devolución ${refund.id})`
          : 'Mercado Pago está procesando la devolución: se confirma sola',
    };
  }

  /** Guarda el resultado y, si MP la aprobó, quita el VIP y avisa. */
  private async complete(
    payment: Payment,
    mp: MpPayment,
    row: PaymentRefund,
    refund: MpRefund,
  ): Promise<RefundStatus> {
    const status = refundStatus(refund);
    // Primero el registro: el mail lee de acá el número y el motivo
    await this.save(row.Id, status, { refund });
    if (status !== 'approved') return status;
    await this.payments.applyRefund(mp);
    // Sin VIP para quitar, revoke() no manda el mail
    if (!payment.Delivered || payment.Revoked) {
      await this.payments.sendRefundMail(payment.Id);
    }
    return status;
  }

  private save(
    id: number,
    status: RefundStatus,
    data: { refund?: MpRefund; error?: string },
  ) {
    const refundId = data.refund ? String(data.refund.id) : null;
    const response = data.refund ? JSON.stringify(data.refund) : null;
    const done = status === 'approved' ? 1 : 0;
    return this.prisma.$executeRaw`
      UPDATE [dbo].[PaymentRefund]
      SET [Status] = ${status}, [UpdatedAt] = GETDATE(),
          [MpRefundId] = COALESCE(${refundId}, [MpRefundId]),
          [Response] = COALESCE(${response}, [Response]),
          [Error] = ${data.error?.slice(0, 300) ?? null},
          [CompletedAt] = CASE WHEN ${done} = 1 THEN GETDATE() ELSE [CompletedAt] END
      WHERE [Id] = ${id} AND [Status] <> 'approved'`;
  }

  /** Averigua en MP cómo terminaron las devoluciones sin confirmar. */
  async settle() {
    try {
      await this.prisma.$executeRaw`
        UPDATE [dbo].[PaymentRefund]
        SET [Status] = 'uncertain', [Error] = N'La API se cortó durante la devolución'
        WHERE [Status] = 'processing'
          AND [UpdatedAt] < DATEADD(MINUTE, ${-STALE_MINUTES}, GETDATE())`;
      const open = await this.prisma.paymentRefund.findMany({
        where: { Status: { in: ['uncertain', 'in_process'] } },
        include: { Payment: true },
        take: 50,
      });
      for (const { Payment: payment, ...row } of open) {
        try {
          const refunds = await this.mp.listRefunds(row.MpPaymentId);
          const found =
            refunds.find((r) => refundStatus(r) === 'approved') ??
            refunds.find((r) => String(r.id) === row.MpRefundId);
          if (!found || refundStatus(found) === row.Status) continue;
          const mp = await this.mp.getPayment(row.MpPaymentId);
          await this.complete(payment, mp, row, found);
        } catch (err) {
          this.logger.warn(`Devolución ${row.Id}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      this.logger.error(`Devoluciones: ${(err as Error).message}`);
    }
  }

  // --------------------------------------------------------------- lectura

  async list() {
    const rows = await this.prisma.paymentRefund.findMany({
      include: { Payment: true },
      orderBy: { RequestedAt: 'desc' },
      take: 5000,
    });
    return { items: rows.map((r) => this.view(r)) };
  }

  async detail(publicId: string) {
    const payment = await this.findPayment(publicId);
    const row = await this.prisma.paymentRefund.findUnique({
      where: { PaymentId: payment.Id },
      include: { Payment: true },
    });
    if (!row) throw new NotFoundException('El pago no tiene una devolución');
    return this.view(row);
  }

  private view(r: PaymentRefund & { Payment: Payment }) {
    const p = r.Payment;
    const mailed = p.MailKind === 'revoked';
    return {
      id: r.Id,
      paymentId: p.PublicId.toLowerCase(),
      account: p.AccountId,
      payerEmail: p.PayerEmail,
      days: p.Days,
      paymentMethod: p.PaymentMethod,
      paidAt: p.PaidAt,
      mpPaymentId: r.MpPaymentId,
      mpRefundId: r.MpRefundId,
      amount: Number(r.Amount),
      currency: r.Currency,
      status: r.Status as RefundStatus,
      reason: r.Reason,
      requestedBy: r.RequestedBy,
      requestedAt: r.RequestedAt,
      completedAt: r.CompletedAt,
      error: r.Error,
      vipRevoked: p.Revoked,
      mailTo: mailed ? p.MailTo : null,
      mailStatus: mailed ? p.MailStatus : null,
      mailSentAt: mailed ? p.MailSentAt : null,
    };
  }

  private async findPayment(publicId: string) {
    const payment = GUID.test(publicId)
      ? await this.prisma.payment.findUnique({
          where: { PublicId: publicId.toLowerCase() },
        })
      : null;
    if (!payment) throw new NotFoundException('Pago no encontrado');
    return payment;
  }

  private audit(
    actor: AdminActor,
    action: string,
    payment: Payment,
    reason: string,
    details: Record<string, unknown> = {},
  ) {
    return writeAdminAudit(this.prisma, actor, {
      action,
      targetType: 'payment',
      target: payment.PublicId.toLowerCase(),
      reason,
      details: {
        account: payment.AccountId,
        mpPaymentId: payment.MpPaymentId,
        amount: Number(payment.Amount),
        ...details,
      },
    }).catch((err: Error) =>
      // La plata ya se movió (o no): no tapar el resultado por la auditoría
      this.logger.error(`Auditoría de devolución: ${err.message}`),
    );
  }
}

function refundStatus(refund: MpRefund): RefundStatus {
  switch (refund.status) {
    case 'approved':
      return 'approved';
    case 'rejected':
    case 'cancelled':
      return 'rejected';
    default:
      return 'in_process';
  }
}

function inProgress() {
  return new ConflictException('Ya hay una devolución en curso para este pago');
}
