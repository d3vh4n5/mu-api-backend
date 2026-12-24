import { LEVEL_RULES } from '../account/game-rules';
import {
  VIP_LEVEL,
  buildVipCatalog,
  findVipOption,
  normalizeWhatsapp,
} from './vip-plans';

describe('vip-plans', () => {
  it('normaliza el número de WhatsApp a solo dígitos', () => {
    expect(normalizeWhatsapp('+54 9 11 7825-2013')).toBe('5491178252013');
    expect(normalizeWhatsapp(undefined)).toBe('');
    expect(normalizeWhatsapp('  ')).toBe('');
  });

  it('arma el link de wa.me con el número configurado', () => {
    const catalog = buildVipCatalog('+54 9 11 7825-2013');
    expect(catalog.contact).toEqual({
      whatsapp: '5491178252013',
      whatsappUrl: 'https://wa.me/5491178252013',
    });
    expect(catalog.paymentMethods).toEqual(['mercadopago']);
  });

  it('checkout online solo si se indica', () => {
    expect(buildVipCatalog('1').checkout).toBe(false);
    expect(buildVipCatalog('1', true).checkout).toBe(true);
  });

  it('findVipOption devuelve el precio del catálogo o null', () => {
    const [plan] = buildVipCatalog('1').plans;
    const option = plan.options[0];
    expect(findVipOption(VIP_LEVEL, option.days)).toEqual({
      level: VIP_LEVEL,
      name: plan.name,
      days: option.days,
      price: option.price,
    });
    expect(findVipOption(VIP_LEVEL, 999)).toBeNull();
    expect(findVipOption(99, option.days)).toBeNull();
  });

  it('sin número configurado no expone contacto', () => {
    expect(buildVipCatalog('').contact).toBeNull();
  });

  it('vende un solo VIP, con el nivel de cuenta y las reglas del juego de ese nivel', () => {
    const { plans } = buildVipCatalog('1');
    expect(plans).toHaveLength(1);
    const [plan] = plans;
    expect(plan.level).toBe(VIP_LEVEL);
    expect(plan.benefits.resetLevel).toBe(LEVEL_RULES.resetLevel[VIP_LEVEL]);
    expect(plan.benefits.resetPoint).toBe(LEVEL_RULES.resetPoint[VIP_LEVEL]);
  });

  it('ofrece 7, 15 y 30 días con precios enteros y positivos', () => {
    const [plan] = buildVipCatalog('1').plans;
    expect(plan.options.map((o) => o.days)).toEqual([7, 15, 30]);
    for (const o of plan.options) {
      expect(Number.isInteger(o.price)).toBe(true);
      expect(o.price).toBeGreaterThan(0);
    }
  });

  it('más días cuestan más en total pero menos por día', () => {
    const [plan] = buildVipCatalog('1').plans;
    for (let i = 1; i < plan.options.length; i++) {
      const prev = plan.options[i - 1];
      const cur = plan.options[i];
      expect(cur.price).toBeGreaterThan(prev.price);
      expect(cur.price / cur.days).toBeLessThan(prev.price / prev.days);
    }
  });

  it('vende USDT solo en 15 y 30 días', () => {
    const catalog = buildVipCatalog('', false, true);
    expect(catalog.usdtCheckout).toBe(true);
    expect(catalog.plans[0].options.map((o) => [o.days, o.usdt])).toEqual([
      [7, undefined],
      [15, 3],
      [30, 5],
    ]);
  });
});
