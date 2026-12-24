import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CheckoutDto } from './dto/payments.dto';
import { verifyNpSignature } from './nowpayments-rules';
import { UsdtPaymentsService } from './usdt-payments.service';

type AuthRequest = { user?: { username?: unknown } };

function username(req: AuthRequest): string {
  const value = req.user?.username;
  if (typeof value !== 'string' || !value) {
    throw new UnauthorizedException('Token sin usuario');
  }
  return value;
}

/**
 * Aviso de pago (IPN) de NOWPayments. Público y sin rate limit: se exige la
 * firma y, además, el estado se consulta a la API.
 */
@Controller('payments/webhook')
@SkipThrottle()
export class NowPaymentsWebhookController {
  private readonly logger = new Logger('NowPaymentsWebhook');

  constructor(private readonly usdt: UsdtPaymentsService) {}

  @Post('nowpayments')
  @HttpCode(200)
  async nowpayments(
    // Sin DTO: la firma cubre todos los campos que mande NOWPayments
    @Body() body: unknown,
    @Headers('x-nowpayments-sig') signature?: string,
  ) {
    const secret = process.env.NOWPAYMENTS_IPN_SECRET;
    if (!secret || !verifyNpSignature(secret, body, signature)) {
      this.logger.warn('Aviso con firma inválida o sin clave configurada');
      throw new UnauthorizedException('Firma inválida');
    }
    const { payment_id: id, parent_payment_id: parent } = (body ?? {}) as {
      payment_id?: string | number;
      parent_payment_id?: string | number | null;
    };
    if (id === undefined) return { ok: true, ignored: true };
    // Si falla responde 5xx y NOWPayments reintenta
    await this.usdt.sync(
      String(id),
      'webhook',
      parent ? String(parent) : undefined,
    );
    return { ok: true };
  }
}

/** Órdenes en USDT de la cuenta logueada. */
@Controller('account/payments/usdt')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
export class AccountUsdtPaymentsController {
  constructor(private readonly usdt: UsdtPaymentsService) {}

  @Post('checkout')
  @HttpCode(200)
  checkout(@Req() req: AuthRequest, @Body() dto: CheckoutDto) {
    return this.usdt.createCheckout(
      { username: username(req) },
      dto.level,
      dto.days,
    );
  }

  @Get(':id')
  status(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.usdt.statusForAccount(username(req), id);
  }
}
