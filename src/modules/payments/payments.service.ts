import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Payment } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminActor, writeAdminAudit } from '../../common/audit/admin-audit';
import { serverNow } from '../benefits/server-clock';
import { EmailService } from '../../common/email/email.service';
import { VIP_CURRENCY, findVipOption } from '../vip/vip-plans';
import { MercadoPagoClient, MpPayment } from './mercadopago.client';
import {
  PaymentStatus,
  REVOKE_STATUSES,
  amountMatches,
  canTransition,
  mapMpStatus,
} from './payment-rules';
import type {
  AdminPaymentListQueryDto,
  PaymentListQueryDto,
} from './dto/payments.dto';

/**
 * Fechas guardadas en hora del servidor del juego (el adaptador mssql las lee
 * como UTC): se formatean con timeZone UTC para no correrlas.
 */
function formatServerDate(value: Date | null): string {
  if (!value) return '-';
  return value.toLocaleString('es-AR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

/** Comprador, sale del JWT. */
export type Buyer = { username: string; name?: string; email?: string };

type EventSource = 'webhook' | 'reconcile' | 'checkout' | 'admin' | 'player';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Órdenes abiertas (created/pending) permitidas por cuenta en una hora. */
const MAX_OPEN_PER_HOUR = 5;
/** Vigencia del link de pago. */
const PREFERENCE_TTL_MS = 2 * 60 * 60 * 1000;
const RECONCILE_EVERY_MS = 10 * 60 * 1000;
/** Mínimo entre consultas a MP disparadas por el jugador (por cuenta). */
const PLAYER_REFRESH_MS = 10_000;
/**
 * Pendientes de más de 72 h: se siguen consultando una vez por día hasta
 * STALE_PENDING_DAYS (si MP los resuelve tarde y además se pierde el webhook).
 * Después quedan marcados para el admin.
 */
export const STALE_PENDING_DAYS = 15;
const DAILY_MS = 24 * 60 * 60 * 1000;
/**
 * Pagos acreditados: una vez por semana se vuelven a consultar los de los
 * últimos CHARGEBACK_WINDOW_DAYS, por si un reembolso o contracargo llegó y
 * se perdieron los webhooks (un contracargo puede llegar meses después).
 */
const CHARGEBACK_WINDOW_DAYS = 180;
const WEEKLY_MS = 7 * DAILY_MS;
/** status_detail propio para un pago con reclamo abierto en MP. */
export const IN_MEDIATION = 'in_mediation';

@Injectable()
export class PaymentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Payments');
  private timer?: NodeJS.Timeout;
  private reconciling = false;
  private readonly playerRefreshAt = new Map<string, number>();
  /** Última pasada por los pendientes viejos (0 = en el primer reconcile). */
  private lastStalePendingCheck = 0;
  /** Última revisión de pagos acreditados (reembolsos/contracargos perdidos). */
  private lastDeliveredCheck = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mp: MercadoPagoClient,
    @Optional() private readonly email?: EmailService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || !this.mp.enabled) return;
    this.timer = setInterval(() => void this.reconcile(), RECONCILE_EVERY_MS);
    this.timer.unref();
    // Al arrancar, por si se perdieron webhooks mientras la API estaba caída
    setTimeout(() => void this.reconcile(), 5_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------ checkout

  async createCheckout(buyer: Buyer, level: number, days: number) {
    if (!this.mp.enabled) {
      throw new ServiceUnavailableException(
        'Los pagos online no están disponibles por el momento',
      );
    }
    const option = findVipOption(level, days);
    if (!option) throw new BadRequestException('Plan o duración inválidos');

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
        Amount: option.price,
        Currency: VIP_CURRENCY,
      },
    });
    const publicId = payment.PublicId.toLowerCase();

    const front = (process.env.FRONTEND_URL ?? '').replace(/\/+$/, '');
    const returnUrl = `${front}/account/payment-result?id=${publicId}`;
    const notificationUrl = process.env.MP_NOTIFICATION_URL?.trim();

    try {
      const preference = await this.mp.createPreference({
        externalReference: publicId,
        title: `${option.name} ${option.days} días - cuenta ${buyer.username}`,
        description: `Mu Campana: ${option.name} por ${option.days} días`,
        unitPrice: option.price,
        currency: VIP_CURRENCY,
        // Con credenciales de prueba el pagador tiene que ser un usuario de
        // prueba: el mail real de la cuenta hace fallar el checkout ("una de
        // las partes es de prueba"), así que no se manda.
        payer:
          process.env.MP_TEST_MODE === 'true'
            ? {}
            : {
                name: buyer.name || undefined,
                email: buyer.email || undefined,
              },
        backUrls: front
          ? { success: returnUrl, pending: returnUrl, failure: returnUrl }
          : undefined,
        notificationUrl: notificationUrl
          ? `${notificationUrl}${notificationUrl.includes('?') ? '&' : '?'}source_news=webhooks`
          : undefined,
        statementDescriptor: process.env.MP_STATEMENT_DESCRIPTOR,
        expiresAt: new Date(Date.now() + PREFERENCE_TTL_MS),
      });

      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [MpPreferenceId] = ${preference.id}, [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id}`;
      await this.event(payment.Id, null, 'checkout', {
        status: 'created',
        note: `Preferencia ${preference.id}`,
      });
      return { id: publicId, url: preference.init_point };
    } catch (err) {
      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Status] = 'cancelled', [StatusDetail] = 'preference_error', [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id}`;
      await this.event(payment.Id, null, 'checkout', {
        status: 'cancelled',
        note: `No se pudo crear la preferencia: ${(err as Error).message}`,
      });
      throw err;
    }
  }

  // ------------------------------------------------------- notificaciones

  /**
   * Procesa un pago de MP: SIEMPRE se consulta a la API de MP, nunca se confía
   * en el contenido del webhook ni en los parámetros del back_url.
   */
  async syncMpPayment(mpPaymentId: string, source: EventSource) {
    if (!/^\d{1,30}$/.test(mpPaymentId)) {
      throw new BadRequestException('Id de pago inválido');
    }
    const mpPayment = await this.mp.getPayment(mpPaymentId);
    return this.applyMpPayment(mpPayment, source);
  }

  private async applyMpPayment(mp: MpPayment, source: EventSource) {
    const mpId = String(mp.id);
    const ref = (mp.external_reference ?? '').toLowerCase();
    const payment = GUID.test(ref)
      ? await this.prisma.payment.findUnique({ where: { PublicId: ref } })
      : null;

    if (!payment) {
      await this.event(null, mpId, source, {
        status: mp.status,
        statusDetail: mp.status_detail,
        note: `Pago sin orden asociada (external_reference: ${ref || 'vacío'})`,
      });
      return null;
    }

    const status = mapMpStatus(mp.status);
    if (!status) {
      await this.event(payment.Id, mpId, source, {
        status: mp.status,
        note: 'Estado de MP desconocido, no se aplica',
      });
      return payment;
    }

    // Otro pago de MP sobre la misma orden (p. ej. un reintento después de un
    // rechazo). Si la orden ya estaba cobrada, es un cobro doble: no se toca y
    // queda registrado para que el admin lo devuelva.
    if (payment.MpPaymentId && payment.MpPaymentId !== mpId) {
      const current = payment.Status as PaymentStatus;
      if (current === 'approved' || REVOKE_STATUSES.includes(current)) {
        await this.event(payment.Id, mpId, source, {
          status: mp.status,
          statusDetail: mp.status_detail,
          note: `Otro pago (${mpId}) para una orden ya cobrada con ${payment.MpPaymentId}: revisar y devolver si corresponde`,
        });
        return payment;
      }
    }

    const amountOk = amountMatches(
      Number(payment.Amount),
      payment.Currency,
      mp,
    );
    const statusDetail =
      mp.status === 'in_mediation'
        ? IN_MEDIATION
        : status === 'approved' && !amountOk
          ? 'amount_mismatch'
          : (mp.status_detail ?? null);
    const current = payment.Status as PaymentStatus;
    // Mismo estado pero otro detalle (p. ej. se abrió o cerró un reclamo):
    // también se guarda.
    const changed =
      canTransition(current, status) ||
      (current === status &&
        (payment.MpPaymentId !== mpId ||
          (payment.StatusDetail ?? null) !==
            (statusDetail?.slice(0, 60) ?? null)));

    if (changed) {
      const method =
        (mp.payment_method_id ?? mp.payment_type_id ?? '').slice(0, 30) || null;
      const email = mp.payer?.email?.slice(0, 100) || null;
      const isApproved = status === 'approved' ? 1 : 0;
      // Condicionado al estado leído: si otra notificación lo cambió en el
      // medio, esta no lo pisa.
      const updated = await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Status] = ${status},
            [StatusDetail] = ${statusDetail?.slice(0, 60) ?? null},
            [MpPaymentId] = ${mpId},
            [PaymentMethod] = ${method},
            [PayerEmail] = ${email},
            [PaidAt] = CASE WHEN ${isApproved} = 1 AND [PaidAt] IS NULL THEN GETDATE() ELSE [PaidAt] END,
            [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id} AND [Status] = ${current}`;
      await this.event(payment.Id, mpId, source, {
        status,
        statusDetail: statusDetail ?? undefined,
        note: updated
          ? `${current} -> ${status}`
          : 'Cambió en paralelo, se ignora esta notificación',
      });
    } else {
      await this.event(payment.Id, mpId, source, {
        status,
        statusDetail: statusDetail ?? undefined,
        note: 'Sin cambios',
      });
    }

    const fresh = await this.prisma.payment.findUniqueOrThrow({
      where: { Id: payment.Id },
    });
    if (fresh.Status === 'approved' && !fresh.Delivered && amountOk) {
      await this.deliver(fresh, source);
    } else if (
      REVOKE_STATUSES.includes(fresh.Status as PaymentStatus) &&
      fresh.Delivered &&
      !fresh.Revoked
    ) {
      await this.revoke(fresh, source);
    }
    return this.prisma.payment.findUniqueOrThrow({ where: { Id: payment.Id } });
  }

  // ---------------------------------------------------- entrega / revocación

  /**
   * Acredita el VIP en una transacción. Marcar Delivered con la condición
   * `Delivered = 0` hace que dos notificaciones simultáneas no acrediten dos
   * veces. Misma acumulación que el trigger de promos: si el VIP está vigente
   * se suma a su vencimiento, si no desde GETDATE(). Si la cuenta tiene un
   * nivel vigente más alto, lo conserva.
   */
  async deliver(payment: Payment, source: EventSource): Promise<boolean> {
    const delivered = await this.prisma.$transaction(async (tx) => {
      const marked = await tx.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Delivered] = 1, [DeliveredAt] = GETDATE(), [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id} AND [Delivered] = 0 AND [Revoked] = 0 AND [Status] = 'approved'`;
      if (!marked) return false;

      const snap = await tx.$executeRaw`
        UPDATE p SET
          [VipLevelBefore] = m.[AccountLevel],
          [VipExpiresBefore] = m.[AccountExpireDate],
          [VipExpiresAfter] = DATEADD(DAY, p.[Days],
            CASE WHEN m.[AccountLevel] > 0 AND m.[AccountExpireDate] > GETDATE()
                 THEN m.[AccountExpireDate] ELSE GETDATE() END)
        FROM [dbo].[Payment] p
        INNER JOIN [dbo].[MEMB_INFO] m WITH (UPDLOCK) ON m.[memb___id] = p.[AccountId]
        WHERE p.[Id] = ${payment.Id}`;
      if (snap !== 1)
        throw new Error(`La cuenta ${payment.AccountId} no existe`);

      await tx.$executeRaw`
        UPDATE m SET
          [AccountLevel] = CASE
            WHEN m.[AccountLevel] > p.[PlanLevel] AND m.[AccountExpireDate] > GETDATE()
            THEN m.[AccountLevel] ELSE p.[PlanLevel] END,
          [AccountExpireDate] = p.[VipExpiresAfter]
        FROM [dbo].[MEMB_INFO] m
        INNER JOIN [dbo].[Payment] p ON p.[AccountId] = m.[memb___id]
        WHERE p.[Id] = ${payment.Id}`;
      return true;
    });

    if (delivered) {
      await this.event(payment.Id, payment.MpPaymentId, source, {
        status: 'approved',
        note: `VIP acreditado: ${payment.Days} días a ${payment.AccountId}`,
      });
      this.logger.log(
        `VIP acreditado: ${payment.Days} días a ${payment.AccountId} (pago ${payment.MpPaymentId})`,
      );
      // Solo la llamada que acreditó manda el mail (no se duplica)
      void this.notifyDelivered(payment.Id);
    }
    return delivered;
  }

  /**
   * Quita los días entregados por un pago (reembolso o contracargo). El
   * vencimiento no queda antes de GETDATE(): si los días ya se consumieron,
   * el VIP simplemente queda vencido.
   */
  async revoke(payment: Payment, source: EventSource): Promise<boolean> {
    const revoked = await this.prisma.$transaction(async (tx) => {
      const marked = await tx.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Revoked] = 1, [RevokedAt] = GETDATE(), [UpdatedAt] = GETDATE()
        WHERE [Id] = ${payment.Id} AND [Delivered] = 1 AND [Revoked] = 0`;
      if (!marked) return false;

      await tx.$executeRaw`
        UPDATE [dbo].[MEMB_INFO]
        SET [AccountExpireDate] = CASE
          WHEN DATEADD(DAY, -${payment.Days}, [AccountExpireDate]) > GETDATE()
          THEN DATEADD(DAY, -${payment.Days}, [AccountExpireDate])
          ELSE GETDATE() END
        WHERE [memb___id] = ${payment.AccountId}`;
      return true;
    });

    if (revoked) {
      await this.event(payment.Id, payment.MpPaymentId, source, {
        status: payment.Status,
        note: `VIP revocado: se quitaron ${payment.Days} días a ${payment.AccountId}`,
      });
      this.logger.warn(
        `VIP revocado (${payment.Status}): ${payment.Days} días a ${payment.AccountId}`,
      );
      void this.notifyRevoked(payment);
    }
    return revoked;
  }

  /**
   * Webhook de contracargo: MP manda el id del contracargo; se consulta a qué
   * pagos corresponde y se sincronizan (pasan a charged_back y se revoca).
   */
  async syncChargeback(chargebackId: string) {
    if (!/^[\w-]{1,40}$/.test(chargebackId)) {
      throw new BadRequestException('Id de contracargo inválido');
    }
    const chargeback = await this.mp.getChargeback(chargebackId);
    const ids = (chargeback.payments ?? []).map((id) => String(id));
    await this.event(null, ids[0] ?? null, 'webhook', {
      topic: 'chargebacks',
      note: `Contracargo ${chargebackId} sobre pago(s) ${ids.join(', ') || '-'}`,
    });
    for (const id of ids) await this.syncMpPayment(id, 'webhook');
  }

  // ---------------------------------------------------------------- correos

  private emailsEnabled() {
    return !!this.email && process.env.PAYMENT_EMAILS !== 'false';
  }

  private async recipientFor(account: string) {
    const info = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: account },
      select: { mail_addr: true, memb_name: true },
    });
    const email = info?.mail_addr?.trim();
    if (!email || !email.includes('@')) return null;
    return { email, name: info?.memb_name?.trim() || account };
  }

  /** Mail de "VIP activo". Nunca lanza: un error solo queda registrado. */
  private async notifyDelivered(paymentId: number) {
    if (!this.emailsEnabled()) return;
    try {
      const p = await this.prisma.payment.findUniqueOrThrow({
        where: { Id: paymentId },
      });
      const to = await this.recipientFor(p.AccountId);
      if (!to) return;
      await this.email!.sendVipActivatedEmail(to, {
        account: p.AccountId,
        days: p.Days,
        amount: formatMoney(Number(p.Amount), p.Currency),
        operation: p.MpPaymentId ?? '-',
        expiresAt: formatServerDate(p.VipExpiresAfter),
      });
      await this.event(p.Id, p.MpPaymentId, 'admin', {
        note: `Mail de VIP activo enviado a ${to.email}`,
      });
    } catch (err) {
      this.logger.warn(`Mail de VIP activo: ${(err as Error).message}`);
      await this.event(paymentId, null, 'admin', {
        note: `No se pudo enviar el mail de VIP activo: ${(err as Error).message}`,
      });
    }
  }

  /** Mail de "se quitó el VIP". Nunca lanza. */
  private async notifyRevoked(payment: Payment) {
    if (!this.emailsEnabled()) return;
    try {
      const to = await this.recipientFor(payment.AccountId);
      if (!to) return;
      const reason =
        payment.Status === 'refunded' || payment.Status === 'charged_back'
          ? payment.Status
          : 'manual';
      await this.email!.sendVipRevokedEmail(to, {
        account: payment.AccountId,
        days: payment.Days,
        operation: payment.MpPaymentId ?? '-',
        reason,
      });
      await this.event(payment.Id, payment.MpPaymentId, 'admin', {
        note: `Mail de VIP quitado enviado a ${to.email}`,
      });
    } catch (err) {
      this.logger.warn(`Mail de VIP quitado: ${(err as Error).message}`);
      await this.event(payment.Id, null, 'admin', {
        note: `No se pudo enviar el mail de VIP quitado: ${(err as Error).message}`,
      });
    }
  }

  // ---------------------------------------------------------- conciliación

  /**
   * Por si se perdió un webhook: vuelve a consultar en MP las órdenes
   * abiertas recientes y vence las que quedaron sin pagar.
   */
  async reconcile() {
    if (this.reconciling || !this.mp.enabled) return;
    this.reconciling = true;
    try {
      const open = await this.prisma.$queryRaw<Payment[]>`
        SELECT TOP 30 * FROM [dbo].[Payment]
        WHERE ([Status] = 'created' AND [CreatedAt] > DATEADD(HOUR, -3, GETDATE()))
           OR ([Status] = 'pending' AND [CreatedAt] > DATEADD(HOUR, -72, GETDATE()))
           OR ([Status] = 'approved' AND [Delivered] = 0 AND ISNULL([StatusDetail], '') <> 'amount_mismatch')
        ORDER BY [CreatedAt] DESC`;
      // Una vez por día (y al arrancar): pendientes de 72 h a STALE_PENDING_DAYS
      if (Date.now() - this.lastStalePendingCheck >= DAILY_MS) {
        this.lastStalePendingCheck = Date.now();
        const stale = await this.prisma.$queryRaw<Payment[]>`
          SELECT TOP 50 * FROM [dbo].[Payment]
          WHERE [Status] = 'pending'
            AND [CreatedAt] <= DATEADD(HOUR, -72, GETDATE())
            AND [CreatedAt] > DATEADD(DAY, ${-STALE_PENDING_DAYS}, GETDATE())
          ORDER BY [CreatedAt] DESC`;
        open.push(...stale);
      }
      // Una vez por semana (y al arrancar): pagos acreditados recientes, por si
      // se perdió el aviso de un reembolso, reclamo o contracargo
      if (Date.now() - this.lastDeliveredCheck >= WEEKLY_MS) {
        this.lastDeliveredCheck = Date.now();
        const delivered = await this.prisma.$queryRaw<Payment[]>`
          SELECT TOP 500 * FROM [dbo].[Payment]
          WHERE [Status] = 'approved' AND [Delivered] = 1 AND [Revoked] = 0
            AND [MpPaymentId] IS NOT NULL
            AND [PaidAt] > DATEADD(DAY, ${-CHARGEBACK_WINDOW_DAYS}, GETDATE())
          ORDER BY [PaidAt] DESC`;
        open.push(...delivered);
      }
      for (const payment of open) {
        try {
          await this.recheckPayment(payment, 'reconcile');
        } catch (err) {
          this.logger.warn(
            `Conciliación de ${payment.PublicId}: ${(err as Error).message}`,
          );
        }
      }
      await this.prisma.$executeRaw`
        UPDATE [dbo].[Payment]
        SET [Status] = 'expired', [UpdatedAt] = GETDATE()
        WHERE [Status] = 'created' AND [CreatedAt] < DATEADD(HOUR, -24, GETDATE())`;
    } catch (err) {
      this.logger.error(`Conciliación: ${(err as Error).message}`);
    } finally {
      this.reconciling = false;
    }
  }

  private async recheckPayment(payment: Payment, source: EventSource) {
    if (payment.MpPaymentId) {
      return this.syncMpPayment(payment.MpPaymentId, source);
    }
    const results = await this.mp.searchByReference(
      payment.PublicId.toLowerCase(),
    );
    if (!results.length) return payment;
    // Primero un pago aprobado; si no hay, el más nuevo
    const best = results.find((r) => r.status === 'approved') ?? results[0];
    return this.applyMpPayment(best, source);
  }

  // ---------------------------------------------------------------- lectura

  /**
   * Cuando el jugador mira sus pagos, consulta a MP sus órdenes abiertas
   * recientes. Así el VIP se acredita al volver del checkout aunque el webhook
   * no haya llegado (o no pueda llegar, como en local). Limitado por cuenta.
   */
  private async refreshOpenForAccount(username: string) {
    if (!this.mp.enabled) return;
    const now = Date.now();
    if (now - (this.playerRefreshAt.get(username) ?? 0) < PLAYER_REFRESH_MS) {
      return;
    }
    this.playerRefreshAt.set(username, now);
    if (this.playerRefreshAt.size > 5_000) this.playerRefreshAt.clear();

    const open = await this.prisma.$queryRaw<Payment[]>`
      SELECT TOP 5 * FROM [dbo].[Payment]
      WHERE [AccountId] = ${username}
        AND (([Status] = 'created' AND [CreatedAt] > DATEADD(HOUR, -3, GETDATE()))
          OR ([Status] = 'pending' AND [CreatedAt] > DATEADD(DAY, ${-STALE_PENDING_DAYS}, GETDATE()))
          OR ([Status] = 'approved' AND [Delivered] = 0))
      ORDER BY [CreatedAt] DESC`;
    for (const payment of open) {
      try {
        await this.recheckPayment(payment, 'player');
      } catch (err) {
        this.logger.warn(
          `Consulta de ${payment.PublicId} (jugador): ${(err as Error).message}`,
        );
      }
    }
  }

  async listForAccount(username: string, query: PaymentListQueryDto) {
    if (!query.offset) await this.refreshOpenForAccount(username);
    const take = query.limit ?? 20;
    const skip = query.offset ?? 0;
    const where = { AccountId: username };
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { CreatedAt: 'desc' },
        take,
        skip,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return { items: items.map((p) => this.toPublic(p)), total };
  }

  async detailForAccount(username: string, publicId: string) {
    let payment = await this.findByPublicId(publicId);
    if (payment.AccountId !== username) {
      throw new NotFoundException('Pago no encontrado');
    }
    if (
      ['created', 'pending'].includes(payment.Status) ||
      (payment.Status === 'approved' && !payment.Delivered)
    ) {
      await this.refreshOpenForAccount(username);
      payment = await this.findByPublicId(publicId);
    }
    return this.toPublic(payment);
  }

  async listForAdmin(query: AdminPaymentListQueryDto) {
    const take = query.limit ?? 50;
    const skip = query.offset ?? 0;
    const createdAt: { gte?: Date; lt?: Date } = {};
    // Fechas en hora del servidor (el adaptador mssql trata DATETIME como UTC)
    if (query.from) createdAt.gte = new Date(`${query.from}T00:00:00Z`);
    if (query.to) {
      createdAt.lt = new Date(
        new Date(`${query.to}T00:00:00Z`).getTime() + 86_400_000,
      );
    }
    const where = {
      ...(query.account ? { AccountId: query.account } : {}),
      ...(query.status ? { Status: query.status } : {}),
      ...(query.from || query.to ? { CreatedAt: createdAt } : {}),
    };

    const now = await serverNow(this.prisma);
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );

    const staleBefore = new Date(now.getTime() - STALE_PENDING_DAYS * DAILY_MS);
    const [
      items,
      total,
      month,
      byStatus,
      undelivered,
      stalePending,
      inMediation,
    ] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { CreatedAt: 'desc' },
        take,
        skip,
      }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.aggregate({
        where: {
          Status: 'approved',
          Revoked: false,
          PaidAt: { gte: monthStart },
        },
        _sum: { Amount: true },
        _count: { _all: true },
      }),
      this.prisma.payment.groupBy({
        by: ['Status'],
        where: { CreatedAt: { gte: monthStart } },
        _count: { _all: true },
      }),
      this.prisma.payment.count({
        where: { Status: 'approved', Delivered: false },
      }),
      this.prisma.payment.count({
        where: { Status: 'pending', CreatedAt: { lte: staleBefore } },
      }),
      this.prisma.payment.count({
        where: { Status: 'approved', StatusDetail: IN_MEDIATION },
      }),
    ]);

    return {
      items: items.map((p) => ({
        ...this.toAdmin(p),
        stalePending:
          p.Status === 'pending' &&
          p.CreatedAt.getTime() <= staleBefore.getTime(),
      })),
      total,
      summary: {
        currency: VIP_CURRENCY,
        monthApprovedAmount: Number(month._sum.Amount ?? 0),
        monthApprovedCount: month._count._all,
        monthByStatus: Object.fromEntries(
          byStatus.map((s) => [s.Status, s._count._all]),
        ),
        approvedNotDelivered: undelivered,
        stalePending,
        stalePendingDays: STALE_PENDING_DAYS,
        inMediation,
      },
    };
  }

  async detailForAdmin(publicId: string) {
    const payment = await this.findByPublicId(publicId);
    const [events, account] = await Promise.all([
      this.prisma.paymentEvent.findMany({
        where: {
          OR: [
            { PaymentId: payment.Id },
            ...(payment.MpPaymentId
              ? [{ MpPaymentId: payment.MpPaymentId }]
              : []),
          ],
        },
        orderBy: { CreatedAt: 'asc' },
        take: 200,
      }),
      this.prisma.mEMB_INFO.findFirst({
        where: { memb___id: payment.AccountId },
        select: { AccountLevel: true, AccountExpireDate: true },
      }),
    ]);
    return {
      ...this.toAdmin(payment),
      account: account
        ? {
            accountLevel: account.AccountLevel,
            expiresAt: account.AccountExpireDate,
          }
        : null,
      events: events.map((e) => ({
        id: e.Id,
        source: e.Source,
        mpPaymentId: e.MpPaymentId,
        topic: e.Topic,
        action: e.Action,
        status: e.Status,
        statusDetail: e.StatusDetail,
        note: e.Note,
        createdAt: e.CreatedAt,
      })),
    };
  }

  // ------------------------------------------------------ acciones de admin

  async adminRecheck(actor: AdminActor, publicId: string) {
    const payment = await this.findByPublicId(publicId);
    if (!this.mp.enabled) {
      throw new ServiceUnavailableException('Mercado Pago no está configurado');
    }
    const result = await this.recheckPayment(payment, 'admin');
    await this.audit(actor, 'payment.recheck', payment);
    return {
      message: result
        ? `Estado actual: ${result.Status}${result.Delivered ? ' (acreditado)' : ''}`
        : 'Mercado Pago no tiene pagos para esta orden',
      payment: result ? this.toAdmin(result) : this.toAdmin(payment),
    };
  }

  async adminDeliver(actor: AdminActor, publicId: string, reason?: string) {
    const payment = await this.findByPublicId(publicId);
    if (payment.Status !== 'approved') {
      throw new BadRequestException('Solo se acreditan pagos aprobados');
    }
    if (payment.Delivered) {
      throw new BadRequestException('El pago ya fue acreditado');
    }
    await this.deliver(payment, 'admin');
    await this.audit(actor, 'payment.deliver', payment, reason);
    return {
      message: `VIP de ${payment.Days} días acreditado a ${payment.AccountId}`,
    };
  }

  async adminRevoke(actor: AdminActor, publicId: string, reason: string) {
    const payment = await this.findByPublicId(publicId);
    if (!payment.Delivered || payment.Revoked) {
      throw new BadRequestException(
        'El pago no tiene un VIP acreditado para quitar',
      );
    }
    await this.revoke(payment, 'admin');
    await this.audit(actor, 'payment.revoke', payment, reason);
    return {
      message: `Se quitaron ${payment.Days} días de VIP a ${payment.AccountId}`,
    };
  }

  // ---------------------------------------------------------------- helpers

  private async findByPublicId(publicId: string) {
    if (!GUID.test(publicId)) throw new NotFoundException('Pago no encontrado');
    const payment = await this.prisma.payment.findUnique({
      where: { PublicId: publicId.toLowerCase() },
    });
    if (!payment) throw new NotFoundException('Pago no encontrado');
    return payment;
  }

  /** Lo que ve el jugador. */
  private toPublic(p: Payment) {
    return {
      id: p.PublicId.toLowerCase(),
      product: p.Product,
      planLevel: p.PlanLevel,
      days: p.Days,
      amount: Number(p.Amount),
      currency: p.Currency,
      status: p.Status,
      statusDetail: p.StatusDetail,
      paymentMethod: p.PaymentMethod,
      mpPaymentId: p.MpPaymentId,
      delivered: p.Delivered,
      revoked: p.Revoked,
      vipExpiresAfter: p.VipExpiresAfter,
      createdAt: p.CreatedAt,
      paidAt: p.PaidAt,
      deliveredAt: p.DeliveredAt,
    };
  }

  /** Lo que ve el admin. */
  private toAdmin(p: Payment) {
    return {
      ...this.toPublic(p),
      account: p.AccountId,
      payerEmail: p.PayerEmail,
      mpPreferenceId: p.MpPreferenceId,
      vipLevelBefore: p.VipLevelBefore,
      vipExpiresBefore: p.VipExpiresBefore,
      revokedAt: p.RevokedAt,
      updatedAt: p.UpdatedAt,
    };
  }

  private event(
    paymentId: number | null,
    mpPaymentId: string | null,
    source: EventSource,
    data: {
      topic?: string;
      action?: string;
      status?: string;
      statusDetail?: string;
      note?: string;
    },
  ) {
    return this.prisma.paymentEvent
      .create({
        data: {
          PaymentId: paymentId,
          MpPaymentId: mpPaymentId,
          Source: source,
          Topic: data.topic?.slice(0, 40),
          Action: data.action?.slice(0, 60),
          Status: data.status?.slice(0, 20),
          StatusDetail: data.statusDetail?.slice(0, 60),
          Note: data.note?.slice(0, 400),
        },
      })
      .catch((err: Error) => {
        // El log nunca debe frenar el procesamiento de un pago
        this.logger.error(`No se pudo registrar el evento: ${err.message}`);
      });
  }

  /** Registra la recepción de un webhook (antes de consultar a MP). */
  logWebhook(
    mpPaymentId: string | null,
    topic?: string,
    action?: string,
    note?: string,
  ) {
    return this.event(null, mpPaymentId, 'webhook', { topic, action, note });
  }

  private audit(
    actor: AdminActor,
    action: string,
    payment: Payment,
    reason?: string,
  ) {
    return writeAdminAudit(this.prisma, actor, {
      action,
      targetType: 'payment',
      target: payment.PublicId.toLowerCase(),
      reason,
      details: {
        account: payment.AccountId,
        mpPaymentId: payment.MpPaymentId,
        days: payment.Days,
        status: payment.Status,
      },
    });
  }
}
