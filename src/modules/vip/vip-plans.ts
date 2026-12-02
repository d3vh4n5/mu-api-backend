import { AccountLevel, rulesFor } from '../account/game-rules';

/**
 * Planes VIP a la venta. Fuente única para la web y para el bot de cobro.
 *
 * Los niveles (1..3) son los AccountLevel de MEMB_INFO; las reglas de reset y
 * PK salen de game-rules.ts. Para cambiar precios, editá solo PLANS.
 */

export const VIP_CURRENCY = 'ARS';

export interface VipPriceOption {
  /** Días que se suman (o fijan) al vencimiento del VIP. */
  days: number;
  /** Precio final en VIP_CURRENCY, sin decimales. */
  price: number;
}

interface VipPlanDefinition {
  level: Exclude<AccountLevel, 0>;
  name: string;
  /** Resumen corto para la web y el bot. */
  summary: string;
  experience: string;
  drop: string;
  options: VipPriceOption[];
}

const PLANS: VipPlanDefinition[] = [
  {
    level: 1,
    name: 'VIP 1',
    summary: 'Más experiencia y drop, resets más baratos.',
    experience: 'x120',
    drop: '50%',
    options: [
      { days: 30, price: 4_500 },
      { days: 90, price: 12_000 },
    ],
  },
  {
    level: 2,
    name: 'VIP 2',
    summary: 'Mejor tasa de joyas y Chaos Mix, reset desde nivel 370.',
    experience: 'x130',
    drop: '60%',
    options: [
      { days: 30, price: 7_500 },
      { days: 90, price: 20_000 },
    ],
  },
  {
    level: 3,
    name: 'VIP 3',
    summary:
      'Máximos beneficios: x150, reset desde nivel 350 y 800 puntos por reset.',
    experience: 'x150',
    drop: '70%',
    options: [
      { days: 30, price: 12_000 },
      { days: 90, price: 32_000 },
    ],
  },
];

/** Deja solo dígitos (formato que usa wa.me). Vacío si no hay número. */
export function normalizeWhatsapp(raw: string | undefined | null): string {
  return (raw ?? '').replace(/\D/g, '');
}

export function buildVipCatalog(whatsappRaw: string | undefined | null) {
  const whatsapp = normalizeWhatsapp(whatsappRaw);
  return {
    currency: VIP_CURRENCY,
    paymentMethods: ['mercadopago'],
    contact: whatsapp
      ? { whatsapp, whatsappUrl: `https://wa.me/${whatsapp}` }
      : null,
    plans: PLANS.map((plan) => {
      const rules = rulesFor(plan.level);
      return {
        level: plan.level,
        name: plan.name,
        summary: plan.summary,
        options: plan.options.map((o) => ({ ...o })),
        benefits: {
          experience: plan.experience,
          drop: plan.drop,
          resetLevel: rules.resetLevel,
          resetPoint: rules.resetPoint,
          resetMoney: rules.resetMoney,
          pkClearMoney: rules.pkClearMoney,
        },
      };
    }),
  };
}

export type VipCatalog = ReturnType<typeof buildVipCatalog>;
