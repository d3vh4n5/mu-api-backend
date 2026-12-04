import { VIP_LEVEL } from '../vip/vip-plans';
import {
  BenefitSource,
  PromotionLike,
  activePromotion,
  extendVip,
  findOverlap,
  fromServerText,
  promotionStatus,
  resolveWelcome,
  toServerText,
  welcomeVip,
} from './benefit-rules';

const DAY = 24 * 60 * 60 * 1000;
const now = fromServerText('2026-01-10T12:00');
const at = (text: string) => fromServerText(text);
const plus = (days: number) => new Date(now.getTime() + days * DAY);

const config: BenefitSource = {
  vipEnabled: false,
  vipMode: 'days',
  vipDays: null,
  vipUntil: null,
  bonusPoints: 5,
};

function promo(overrides: Partial<PromotionLike> = {}): PromotionLike {
  return {
    id: 1,
    type: 'welcome',
    startsAt: at('2026-01-01T00:00'),
    endsAt: at('2026-01-15T00:00'),
    cancelled: false,
    vipEnabled: true,
    vipMode: 'days',
    vipDays: 7,
    vipUntil: null,
    bonusPoints: 50,
    ...overrides,
  };
}

describe('server text', () => {
  it('interpreta el texto como hora de pared del servidor', () => {
    expect(fromServerText('2026-01-15T23:59').toISOString()).toBe(
      '2026-01-15T23:59:00.000Z',
    );
  });

  it('ida y vuelta sin cambios', () => {
    expect(toServerText(fromServerText('2026-02-01T08:30'))).toBe(
      '2026-02-01T08:30',
    );
    expect(toServerText(null)).toBeNull();
  });
});

describe('resolveWelcome', () => {
  it('sin promos rige la config fija', () => {
    expect(resolveWelcome(now, config, [])).toEqual({
      source: config,
      promotionId: null,
    });
  });

  it('una promo de bienvenida vigente reemplaza a la config', () => {
    const p = promo({ id: 9 });
    const result = resolveWelcome(now, config, [p]);
    expect(result.promotionId).toBe(9);
    expect(result.source.bonusPoints).toBe(50);
  });

  it('el inicio es inclusivo y el fin exclusivo', () => {
    const p = promo({ startsAt: now, endsAt: plus(1) });
    expect(resolveWelcome(now, config, [p]).promotionId).toBe(1);
    const ended = promo({ startsAt: plus(-1), endsAt: now });
    expect(resolveWelcome(now, config, [ended]).promotionId).toBeNull();
  });

  it('ignora promos canceladas y de actividad', () => {
    const promos = [
      promo({ cancelled: true }),
      promo({ id: 2, type: 'activity' }),
    ];
    expect(resolveWelcome(now, config, promos).promotionId).toBeNull();
  });
});

describe('activePromotion', () => {
  it('devuelve la vigente del tipo pedido', () => {
    const a = promo({ id: 3, type: 'activity' });
    expect(activePromotion([promo(), a], 'activity', now)?.id).toBe(3);
  });
});

describe('welcomeVip', () => {
  it('VIP apagado → sin VIP', () => {
    expect(welcomeVip(now, config)).toBeNull();
  });

  it('modo días: vence en now + días, con VIP_LEVEL', () => {
    expect(welcomeVip(now, promo())).toEqual({
      level: VIP_LEVEL,
      expiresAt: plus(7),
      days: 7,
    });
  });

  it('modo hasta: vence en la fecha y calcula los días hacia arriba', () => {
    const until = new Date(plus(3).getTime() + 60 * 60 * 1000);
    expect(
      welcomeVip(
        now,
        promo({ vipMode: 'until', vipDays: null, vipUntil: until }),
      ),
    ).toEqual({ level: VIP_LEVEL, expiresAt: until, days: 4 });
  });

  it('modo hasta con fecha pasada → sin VIP', () => {
    expect(
      welcomeVip(now, promo({ vipMode: 'until', vipUntil: plus(-1) })),
    ).toBeNull();
  });
});

describe('extendVip', () => {
  it('sin VIP cuenta desde ahora', () => {
    expect(extendVip(now, 0, plus(10), 3)).toEqual({
      before: null,
      after: plus(3),
    });
  });

  it('VIP vigente: suma al vencimiento', () => {
    expect(extendVip(now, 2, plus(10), 3)).toEqual({
      before: plus(10),
      after: plus(13),
    });
  });

  it('VIP vencido con nivel todavía cargado: cuenta desde ahora', () => {
    expect(extendVip(now, 2, plus(-5), 3)).toEqual({
      before: null,
      after: plus(3),
    });
  });
});

describe('promotionStatus', () => {
  it('cubre los cuatro estados', () => {
    expect(
      promotionStatus(promo({ startsAt: plus(1), endsAt: plus(2) }), now),
    ).toBe('programada');
    expect(promotionStatus(promo(), now)).toBe('vigente');
    expect(
      promotionStatus(promo({ startsAt: plus(-3), endsAt: plus(-1) }), now),
    ).toBe('terminada');
    expect(promotionStatus(promo({ cancelled: true }), now)).toBe('cancelada');
  });
});

describe('findOverlap', () => {
  const existing = promo({ id: 1 });

  it('detecta superposición del mismo tipo', () => {
    const c = { type: 'welcome' as const, startsAt: plus(1), endsAt: plus(20) };
    expect(findOverlap(c, [existing])?.id).toBe(1);
  });

  it('tipos distintos pueden coincidir', () => {
    const c = {
      type: 'activity' as const,
      startsAt: plus(1),
      endsAt: plus(20),
    };
    expect(findOverlap(c, [existing])).toBeNull();
  });

  it('promos contiguas no se superponen', () => {
    const c = {
      type: 'welcome' as const,
      startsAt: existing.endsAt,
      endsAt: plus(30),
    };
    expect(findOverlap(c, [existing])).toBeNull();
  });

  it('excluye la propia promo y las canceladas', () => {
    const c = {
      id: 1,
      type: 'welcome' as const,
      startsAt: plus(1),
      endsAt: plus(2),
    };
    expect(findOverlap(c, [existing])).toBeNull();
    const cancelled = promo({ id: 2, cancelled: true });
    expect(
      findOverlap({ type: 'welcome', startsAt: plus(1), endsAt: plus(2) }, [
        cancelled,
      ]),
    ).toBeNull();
  });
});
