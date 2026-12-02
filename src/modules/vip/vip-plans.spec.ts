import { LEVEL_RULES } from '../account/game-rules';
import { buildVipCatalog, normalizeWhatsapp } from './vip-plans';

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

  it('sin número configurado no expone contacto', () => {
    expect(buildVipCatalog('').contact).toBeNull();
  });

  it('incluye los niveles 1 a 3 con precios positivos y reglas del juego', () => {
    const { plans } = buildVipCatalog('1');
    expect(plans.map((p) => p.level)).toEqual([1, 2, 3]);
    for (const plan of plans) {
      expect(plan.options.length).toBeGreaterThan(0);
      for (const o of plan.options) {
        expect(Number.isInteger(o.price)).toBe(true);
        expect(o.price).toBeGreaterThan(0);
        expect(o.days).toBeGreaterThan(0);
      }
      expect(plan.benefits.resetLevel).toBe(LEVEL_RULES.resetLevel[plan.level]);
      expect(plan.benefits.resetPoint).toBe(LEVEL_RULES.resetPoint[plan.level]);
    }
  });

  it('un nivel más alto nunca cuesta menos por la misma duración', () => {
    const { plans } = buildVipCatalog('1');
    const price = (level: number, days: number) =>
      plans.find((p) => p.level === level)?.options.find((o) => o.days === days)
        ?.price ?? 0;
    for (const days of [30, 90]) {
      expect(price(2, days)).toBeGreaterThan(price(1, days));
      expect(price(3, days)).toBeGreaterThan(price(2, days));
    }
  });
});
