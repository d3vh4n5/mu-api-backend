/** Reglas puras de votaciones y reacciones (sin Nest ni Prisma). */

export const REACTIONS = [
  'like',
  'dislike',
  'love',
  'haha',
  'wow',
  'sad',
  'angry',
  'fire',
  'party',
  'think',
] as const;
export type ReactionCode = (typeof REACTIONS)[number];

export function isReaction(value: unknown): value is ReactionCode {
  return (
    typeof value === 'string' &&
    (REACTIONS as readonly string[]).includes(value)
  );
}

export type PollRequirements = {
  minAccountAgeDays: number;
  minResets: number;
  minOnlineHours: number;
};

export type VoterProfile = {
  createdAt: Date | null;
  onlineHours: number;
  bestResets: number;
  hasMasterReset: boolean;
};

export type Eligibility = { ok: true } | { ok: false; reason: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * La cuenta tiene que existir desde antes de esta fecha. Es fija (relativa a la
 * publicación), así una cuenta creada para votar nunca llega a cumplirla.
 */
export function accountCutoff(publishedAt: Date, minAccountAgeDays: number) {
  return new Date(publishedAt.getTime() - minAccountAgeDays * DAY_MS);
}

const formatDate = (date: Date) =>
  date.toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
  });

/** Devuelve el primer requisito que no cumple: antigüedad, resets, horas. */
export function checkEligibility(
  req: PollRequirements,
  publishedAt: Date,
  voter: VoterProfile,
): Eligibility {
  // Aun con 0 días, una cuenta creada después de publicar no vota
  if (!voter.createdAt) {
    if (req.minAccountAgeDays > 0) {
      return {
        ok: false,
        reason: 'No pudimos verificar la antigüedad de tu cuenta',
      };
    }
  } else {
    const cutoff = accountCutoff(publishedAt, req.minAccountAgeDays);
    if (voter.createdAt > cutoff) {
      return {
        ok: false,
        reason: `Tu cuenta tiene que haberse creado antes del ${formatDate(cutoff)}`,
      };
    }
  }
  if (
    req.minResets > 0 &&
    voter.bestResets < req.minResets &&
    !voter.hasMasterReset
  ) {
    return {
      ok: false,
      reason: `Necesitás un personaje con al menos ${req.minResets} resets`,
    };
  }
  if (req.minOnlineHours > 0 && voter.onlineHours < req.minOnlineHours) {
    return {
      ok: false,
      reason: `Necesitás al menos ${req.minOnlineHours} horas jugadas`,
    };
  }
  return { ok: true };
}

export function isPollClosed(closesAt: Date | null, now: Date): boolean {
  return closesAt !== null && closesAt <= now;
}

/** Votos que comparten IP web o IP de juego con otro voto de la misma votación. */
export function suspiciousVoteIds(
  votes: { id: number; webIp: string | null; gameIp: string | null }[],
): Set<number> {
  const result = new Set<number>();
  for (const key of ['webIp', 'gameIp'] as const) {
    const byIp = new Map<string, number[]>();
    for (const vote of votes) {
      const ip = vote[key];
      if (!ip) continue;
      byIp.set(ip, [...(byIp.get(ip) ?? []), vote.id]);
    }
    for (const ids of byIp.values()) {
      if (ids.length > 1) ids.forEach((id) => result.add(id));
    }
  }
  return result;
}

/** Conteo por opción (en el orden recibido), sin votos anulados. */
export function tally(
  optionIds: number[],
  votes: { optionId: number; annulled: boolean }[],
) {
  const valid = votes.filter((vote) => !vote.annulled);
  return {
    total: valid.length,
    counts: optionIds.map((optionId) => ({
      optionId,
      votes: valid.filter((vote) => vote.optionId === optionId).length,
    })),
  };
}
