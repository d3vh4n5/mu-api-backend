import { VIP_LEVEL } from '../vip/vip-plans';

/**
 * Reglas puras de beneficios para jugadores (bienvenida y actividad).
 *
 * Hora: todas las fechas son "hora de pared del SQL Server" (GETDATE()),
 * guardadas en los campos UTC de un Date de JS, que es como Prisma
 * (adaptador mssql) lee y escribe columnas DATETIME. Ver server-clock.ts.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type PromotionType = 'welcome' | 'activity';
export type VipMode = 'days' | 'until';
export type PromotionStatus =
  | 'programada'
  | 'vigente'
  | 'terminada'
  | 'cancelada';

export type BenefitSource = {
  vipEnabled: boolean;
  vipMode: VipMode;
  vipDays: number | null;
  vipUntil: Date | null;
  bonusPoints: number;
};

export type PromotionLike = BenefitSource & {
  id: number;
  type: PromotionType;
  startsAt: Date;
  endsAt: Date;
  cancelled: boolean;
};

/** Formato de intercambio con el panel: hora del servidor, sin zona. */
export const SERVER_TEXT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export function toServerText(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 16) : null;
}

export function fromServerText(text: string): Date {
  return new Date(`${text}:00Z`);
}

function isActive(p: PromotionLike, now: Date) {
  return (
    !p.cancelled &&
    p.startsAt.getTime() <= now.getTime() &&
    now.getTime() < p.endsAt.getTime()
  );
}

/** Promo vigente de un tipo (la que empezó más tarde, por las dudas). */
export function activePromotion(
  promos: PromotionLike[],
  type: PromotionType,
  now: Date,
): PromotionLike | null {
  return (
    promos
      .filter((p) => p.type === type && isActive(p, now))
      .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0] ?? null
  );
}

/** Bienvenida: la promo welcome vigente reemplaza entera a la config fija. */
export function resolveWelcome(
  now: Date,
  config: BenefitSource,
  promos: PromotionLike[],
): { source: BenefitSource; promotionId: number | null } {
  const promo = activePromotion(promos, 'welcome', now);
  return promo
    ? { source: promo, promotionId: promo.id }
    : { source: config, promotionId: null };
}

/** VIP para una cuenta nueva, o null si no corresponde. */
export function welcomeVip(
  now: Date,
  source: BenefitSource,
): { level: number; expiresAt: Date; days: number } | null {
  if (!source.vipEnabled) return null;
  if (source.vipMode === 'days') {
    if (!source.vipDays || source.vipDays <= 0) return null;
    return {
      level: VIP_LEVEL,
      expiresAt: new Date(now.getTime() + source.vipDays * DAY_MS),
      days: source.vipDays,
    };
  }
  if (!source.vipUntil || source.vipUntil.getTime() <= now.getTime()) {
    return null;
  }
  return {
    level: VIP_LEVEL,
    expiresAt: source.vipUntil,
    days: Math.ceil((source.vipUntil.getTime() - now.getTime()) / DAY_MS),
  };
}

/** Suma días al VIP vigente, o los cuenta desde ahora si no hay VIP vigente. */
export function extendVip(
  now: Date,
  currentLevel: number,
  currentExpire: Date | null,
  days: number,
): { before: Date | null; after: Date } {
  const active =
    currentLevel > 0 &&
    !!currentExpire &&
    currentExpire.getTime() > now.getTime();
  const before = active ? currentExpire : null;
  const base = before ? before.getTime() : now.getTime();
  return { before, after: new Date(base + days * DAY_MS) };
}

export function promotionStatus(p: PromotionLike, now: Date): PromotionStatus {
  if (p.cancelled) return 'cancelada';
  if (now.getTime() < p.startsAt.getTime()) return 'programada';
  if (now.getTime() < p.endsAt.getTime()) return 'vigente';
  return 'terminada';
}

/** Otra promo no cancelada del mismo tipo cuyas fechas se pisan con la candidata. */
export function findOverlap(
  candidate: {
    id?: number;
    type: PromotionType;
    startsAt: Date;
    endsAt: Date;
  },
  promos: PromotionLike[],
): PromotionLike | null {
  return (
    promos.find(
      (p) =>
        p.id !== candidate.id &&
        !p.cancelled &&
        p.type === candidate.type &&
        p.startsAt.getTime() < candidate.endsAt.getTime() &&
        candidate.startsAt.getTime() < p.endsAt.getTime(),
    ) ?? null
  );
}
