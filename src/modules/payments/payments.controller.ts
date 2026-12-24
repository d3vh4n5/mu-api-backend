import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import type { AdminActor } from '../../common/audit/admin-audit';
import { OptionalReasonDto, ReasonDto } from '../admin/dto/admin.dto';
import { PaymentsService } from './payments.service';
import { UsdtPaymentsService } from './usdt-payments.service';
import { verifyMpSignature } from './payment-rules';
import {
  AdminPaymentListQueryDto,
  CheckoutDto,
  PaymentListQueryDto,
} from './dto/payments.dto';

type AuthRequest = {
  user?: { username?: unknown; name?: unknown; email?: unknown };
  headers: Record<string, string | string[] | undefined>;
};

function username(req: AuthRequest): string {
  const value = req.user?.username;
  if (typeof value !== 'string' || !value) {
    throw new UnauthorizedException('Token sin usuario');
  }
  return value;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Webhook de Mercado Pago. Público (MP no manda API key ni JWT) y sin rate
 * limit. Nunca se confía en el contenido: solo se toma el id del pago y se lo
 * consulta a la API de MP. Si hay MP_WEBHOOK_SECRET, además se valida la firma.
 */
@Controller('payments/webhook')
@SkipThrottle()
export class PaymentsWebhookController {
  private readonly logger = new Logger('MercadoPagoWebhook');

  constructor(private readonly payments: PaymentsService) {}

  @Post('mercadopago')
  @HttpCode(200)
  async mercadopago(
    // Sin DTO a propósito: el ValidationPipe global rechazaría los campos
    // extra que manda MP.
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
    @Headers('x-signature') signature?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    const payload = (body && typeof body === 'object' ? body : {}) as {
      type?: unknown;
      topic?: unknown;
      action?: unknown;
      data?: { id?: unknown };
    };
    const type = text(query.type) ?? text(payload.type) ?? text(query.topic);
    const dataId =
      text(query['data.id']) ??
      (payload.data?.id !== undefined ? String(payload.data.id) : undefined) ??
      text(query.id);
    const action = text(payload.action);

    const secret = process.env.MP_WEBHOOK_SECRET;
    if (secret) {
      const ok = verifyMpSignature({
        secret,
        signature,
        requestId,
        dataId: text(query['data.id']) ?? dataId,
      });
      if (!ok) {
        this.logger.warn(`Firma inválida (data.id=${dataId ?? '-'})`);
        throw new UnauthorizedException('Firma inválida');
      }
    }

    if (!dataId) return { ok: true, ignored: true };

    // Contracargos (tópico "chargebacks" en el panel de webhooks de MP)
    if (type === 'chargebacks' || type === 'topic_chargebacks_wh') {
      await this.payments.logWebhook(
        null,
        type,
        action,
        `Contracargo ${dataId}`,
      );
      await this.payments.syncChargeback(dataId);
      return { ok: true };
    }

    if (type !== 'payment') {
      // merchant_order, plan, etc.: no se usan
      return { ok: true, ignored: true };
    }

    await this.payments.logWebhook(dataId, type, action);
    // Si falla (MP caído, base caída) responde 5xx y MP reintenta
    await this.payments.syncMpPayment(dataId, 'webhook');
    return { ok: true };
  }
}

/** Compras y pagos de la cuenta logueada (siempre la del token). */
@Controller('account/payments')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
export class AccountPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('checkout')
  @HttpCode(200)
  checkout(@Req() req: AuthRequest, @Body() dto: CheckoutDto) {
    return this.payments.createCheckout(
      {
        username: username(req),
        name: text(req.user?.name),
        email: text(req.user?.email),
      },
      dto.level,
      dto.days,
    );
  }

  @Get()
  list(@Req() req: AuthRequest, @Query() query: PaymentListQueryDto) {
    return this.payments.listForAccount(username(req), query);
  }

  @Get(':id')
  detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.payments.detailForAccount(username(req), id);
  }
}

/** Pagos de todas las cuentas. Toda acción queda en la auditoría. */
@Controller('admin/payments')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminPaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly usdt: UsdtPaymentsService,
  ) {}

  @Get()
  @RequirePermission('payments.view')
  list(@Query() query: AdminPaymentListQueryDto) {
    return this.payments.listForAdmin(query);
  }

  @Get(':id')
  @RequirePermission('payments.view')
  detail(@Param('id') id: string) {
    return this.payments.detailForAdmin(id);
  }

  @Post(':id/recheck')
  @RequirePermission('payments.manage')
  @HttpCode(200)
  async recheck(@Req() req: AuthRequest, @Param('id') id: string) {
    const actor = this.actor(req);
    return (
      (await this.usdt.adminRecheck(actor, id)) ??
      this.payments.adminRecheck(actor, id)
    );
  }

  @Post(':id/deliver')
  @RequirePermission('payments.manage')
  @HttpCode(200)
  deliver(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.payments.adminDeliver(this.actor(req), id, dto.reason);
  }

  @Post(':id/revoke')
  @RequirePermission('payments.manage')
  @HttpCode(200)
  revoke(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.payments.adminRevoke(this.actor(req), id, dto.reason);
  }

  @Post(':id/resend-mail')
  @RequirePermission('payments.manage')
  @HttpCode(200)
  resendMail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.payments.adminResendMail(this.actor(req), id);
  }

  private actor(req: AuthRequest): AdminActor {
    // La web (proxy de Astro, autenticado con API key) informa la IP real
    const ip = req.headers['x-client-ip'];
    return { username: username(req), ip: Array.isArray(ip) ? ip[0] : ip };
  }
}
