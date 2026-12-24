import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { EmailService } from 'src/common/email/email.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { serverNow } from '../benefits/server-clock';
import { WithdrawalDto } from './dto/withdrawal.dto';
import {
  FLAG_LABELS,
  REPEAT_WINDOW_DAYS,
  WITHDRAWAL_DAYS,
  WithdrawalCheck,
  checkWithdrawal,
} from './withdrawal-rules';

/** Sin 0/O/1/I para que se pueda dictar sin confusiones. */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Botón de arrepentimiento (Res. 424/2020): cualquiera puede pedirlo sin
 * iniciar sesión. Se guarda, se le manda al jugador un código que identifica
 * el pedido y se avisa al staff (SUPPORT_EMAIL) para que lo resuelva.
 * Antes se cruza con Payment (withdrawal-rules.ts); esa revisión es solo
 * informativa y nunca impide guardar el pedido.
 */
@Injectable()
export class LegalService {
  private readonly logger = new Logger(LegalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
  ) {}

  async requestWithdrawal(dto: WithdrawalDto, ip: string | null) {
    const code = this.newCode();
    const email = dto.email.trim();
    const account = dto.account?.trim() ?? '';
    const operation = dto.operation?.trim() ?? '';
    const message = dto.message?.trim() ?? '';

    const review = await this.review(email, account, operation);

    await this.prisma.withdrawalRequest.create({
      data: {
        Code: code,
        Email: email,
        AccountId: account || null,
        Operation: operation || null,
        Message: message || null,
        Ip: ip,
        PaymentId: review.payment?.Id ?? null,
        CheckFlags: review.check.flags.join(','),
        DaysSincePurchase: review.check.daysSincePurchase,
        PriorRequests: review.priorRequests,
      },
    });

    // El pedido ya quedó guardado: si falla un mail, igual se devuelve el código
    try {
      await this.emailService.sendWithdrawalReceipt(
        { email, name: account || email },
        { code, account, operation },
      );
    } catch (error) {
      this.logger.error(`No se pudo mandar el comprobante ${code}`, error);
    }

    const staff = process.env.SUPPORT_EMAIL;
    if (staff) {
      try {
        await this.emailService.sendWithdrawalNotice(
          { email: staff, name: 'Staff Mu Campana' },
          {
            code,
            email,
            account,
            operation,
            message,
            review: this.describe(review),
          },
        );
      } catch (error) {
        this.logger.error(
          `No se pudo avisar al staff del pedido ${code}`,
          error,
        );
      }
    } else {
      this.logger.warn(
        `Pedido de arrepentimiento ${code} sin aviso: falta SUPPORT_EMAIL`,
      );
    }

    return {
      code,
      message: `Recibimos tu solicitud. Tu código es ${code}; también te lo mandamos por correo.`,
    };
  }

  /**
   * Busca el pago del pedido y lo revisa. Nunca tira: si algo falla, el
   * pedido se guarda igual con la marca check_error.
   */
  async review(email: string, account: string, operation: string) {
    try {
      const now = await serverNow(this.prisma);
      const payment = await this.findPayment(email, account, operation);

      const samePaymentRequests = payment
        ? await this.prisma.withdrawalRequest.count({
            where: {
              PaymentId: payment.Id,
              Status: { in: ['pending', 'done'] },
            },
          })
        : 0;

      // Pedidos previos de la cuenta (la escrita o la del pago) o del correo
      const since = new Date(now.getTime() - REPEAT_WINDOW_DAYS * 86_400_000);
      const accounts = [
        ...new Set([account, payment?.AccountId ?? ''].filter(Boolean)),
      ];
      const priorRequests = await this.prisma.withdrawalRequest.count({
        where: {
          CreatedAt: { gte: since },
          OR: [
            { Email: email },
            ...(accounts.length ? [{ AccountId: { in: accounts } }] : []),
          ],
        },
      });

      const check = checkWithdrawal({
        payment,
        account,
        now,
        samePaymentRequests,
        priorRequests,
      });
      return { payment, check, priorRequests };
    } catch (error) {
      this.logger.error(
        'Falló la revisión del pedido de arrepentimiento',
        error,
      );
      const check: WithdrawalCheck = {
        flags: ['check_error'],
        daysSincePurchase: null,
      };
      return { payment: null, check, priorRequests: 0 };
    }
  }

  /**
   * El pago del pedido: por N.º de operación (MP o NOWPayments); si no, el último pago
   * cobrado de la cuenta; si no, el último cobrado con ese correo.
   */
  private async findPayment(email: string, account: string, operation: string) {
    const select = {
      Id: true,
      AccountId: true,
      PlanLevel: true,
      Days: true,
      Amount: true,
      Currency: true,
      Status: true,
      Delivered: true,
      Revoked: true,
      PaidAt: true,
      DeliveredAt: true,
      MpPaymentId: true,
      NpPaymentId: true,
    } as const;
    const latestPaid = { PaidAt: { not: null } };
    const newest = { PaidAt: 'desc' } as const;

    if (operation) {
      const byOperation = await this.prisma.payment.findFirst({
        where: {
          OR: [{ MpPaymentId: operation }, { NpPaymentId: operation }],
        },
        select,
        orderBy: { Id: 'desc' },
      });
      if (byOperation) return byOperation;
    }
    if (account) {
      const byAccount = await this.prisma.payment.findFirst({
        where: { AccountId: account, ...latestPaid },
        select,
        orderBy: newest,
      });
      if (byAccount) return byAccount;
    }
    return this.prisma.payment.findFirst({
      where: { PayerEmail: email, ...latestPaid },
      select,
      orderBy: newest,
    });
  }

  /** Resumen de la revisión para el mail del staff. */
  private describe(review: Awaited<ReturnType<LegalService['review']>>) {
    const { payment, check, priorRequests } = review;
    const rows: [string, string][] = [];
    if (payment) {
      rows.push([
        'Pago',
        `#${payment.Id} · VIP nivel ${payment.PlanLevel} · ${payment.Days} días · ${
          // Los pagos en USDT se guardan como 'USD'
          payment.Currency === 'USD'
            ? `${payment.Amount.toFixed(2).replace('.', ',')} USDT`
            : `${payment.Currency} ${payment.Amount.toFixed(2)}`
        }`,
      ]);
      rows.push(['Cuenta del pago', payment.AccountId]);
      rows.push([
        'N.º de operación',
        payment.MpPaymentId || payment.NpPaymentId || '-',
      ]);
      rows.push([
        'Estado',
        payment.Status + (payment.Revoked ? ' (revocado)' : ''),
      ]);
    }
    if (check.daysSincePurchase !== null) {
      rows.push([
        'Plazo',
        `día ${check.daysSincePurchase} de ${WITHDRAWAL_DAYS}`,
      ]);
    }
    rows.push([
      `Pedidos previos (${REPEAT_WINDOW_DAYS} días)`,
      String(priorRequests),
    ]);
    return { rows, alerts: check.flags.map((flag) => FLAG_LABELS[flag]) };
  }

  private newCode(): string {
    const bytes = randomBytes(8);
    let out = '';
    for (const byte of bytes) out += CODE_CHARS[byte % CODE_CHARS.length];
    return `ARR-${out}`;
  }
}
