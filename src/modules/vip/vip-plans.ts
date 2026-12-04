import { AccountLevel, rulesFor } from '../account/game-rules';

/**
 * Planes VIP a la venta. Fuente única para la web y para el bot de cobro.
 *
 * Se vende un solo VIP, que se acredita como AccountLevel VIP_LEVEL en
 * MEMB_INFO (los beneficios del servidor son los _AL2 de la config del MU).
 * Las reglas de reset y PK salen de game-rules.ts. Para cambiar precios o
 * duraciones, editá solo PLANS.
 */

export const VIP_CURRENCY = 'ARS';

/**
 * Nivel de cuenta que se acredita al comprar el VIP (y en promos).
 * Si lo cambiás, actualizá @VIP_LEVEL en el trigger TR_MembStat_ActivityPromo
 * (migración prisma/migrations/4_player_benefits) con una migración nueva.
 */
export const VIP_LEVEL = 2;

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
    level: VIP_LEVEL,
    name: 'VIP',
    summary:
      'Experiencia x200, más drop, mejores tasas de joyas y Chaos Mix, reset desde nivel 370 con 800 puntos.',
    experience: 'x200',
    drop: '60%',
    options: [
      { days: 7, price: 2_500 },
      { days: 15, price: 4_500 },
      { days: 30, price: 7_500 },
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
