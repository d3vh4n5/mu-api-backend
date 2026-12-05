import { Controller, Get, Header } from '@nestjs/common';
import { buildVipCatalog } from './vip-plans';

/**
 * Catálogo VIP público (precios, beneficios y contacto de pago).
 * Lo consumen la web y el bot de cobro; no expone datos de cuentas.
 */
@Controller('vip')
export class VipController {
  @Get('plans')
  @Header('Cache-Control', 'public, max-age=60')
  getPlans() {
    return buildVipCatalog(
      process.env.VIP_WHATSAPP_NUMBER,
      process.env.MP_ENABLED === 'true' && !!process.env.MP_ACCESS_TOKEN,
    );
  }
}
