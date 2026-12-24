import { Controller, Get, Header } from '@nestjs/common';
import { salesEnabled } from '../payments/refund-rules';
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
    const catalog = buildVipCatalog(
      process.env.VIP_WHATSAPP_NUMBER,
      process.env.MP_ENABLED === 'true' && !!process.env.MP_ACCESS_TOKEN,
      process.env.NOWPAYMENTS_ENABLED === 'true' &&
        !!process.env.NOWPAYMENTS_API_KEY,
    );
    // Ventas pausadas: ni checkout ni WhatsApp, solo los planes
    return salesEnabled()
      ? { ...catalog, salesPaused: false }
      : {
          ...catalog,
          checkout: false,
          usdtCheckout: false,
          contact: null,
          salesPaused: true,
        };
  }
}
