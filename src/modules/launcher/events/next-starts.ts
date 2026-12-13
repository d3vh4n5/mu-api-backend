import type { EventDefinition, EventId, EventSlot } from './event-files';

export interface LauncherEvent {
  id: EventId;
  name: string;
  label: string | null;
  durationMinutes: number;
  /** Inicios en ISO UTC, ascendentes: el en curso (si hay) y los próximos. */
  starts: string[];
}

const MINUTE_MS = 60_000;

/** ¿El minuto de pared `wall` (leído con getters UTC) coincide con el horario? */
function matches(slot: EventSlot, wall: Date): boolean {
  const checks: [number | null, number][] = [
    [slot.year, wall.getUTCFullYear()],
    [slot.month, wall.getUTCMonth() + 1],
    [slot.day, wall.getUTCDate()],
    [slot.dayOfWeek, wall.getUTCDay() + 1],
    [slot.hour, wall.getUTCHours()],
    [slot.minute, wall.getUTCMinutes()],
  ];
  return checks.every(([want, got]) => want === null || want === got);
}

/**
 * Próximos inicios de cada evento como instantes UTC.
 *
 * Los horarios son hora de pared del GameServer: se recorre minuto a minuto
 * la hora de pared (instante + offset) desde que podría haber empezado uno en
 * curso hasta `horizonMinutes` adelante. Se incluye el que esté en curso
 * (empezó hace menos que su duración). Los eventos sin inicios se omiten.
 */
export function computeEventStarts(
  defs: EventDefinition[],
  nowUtcMs: number,
  utcOffsetMinutes: number,
  horizonMinutes = 1440,
): LauncherEvent[] {
  const offsetMs = utcOffsetMinutes * MINUTE_MS;
  const maxDuration = Math.max(0, ...defs.map((d) => d.durationMinutes));
  const fromWall =
    Math.floor((nowUtcMs + offsetMs) / MINUTE_MS) * MINUTE_MS -
    Math.ceil(maxDuration) * MINUTE_MS;
  const toWall = nowUtcMs + offsetMs + horizonMinutes * MINUTE_MS;

  const result: LauncherEvent[] = [];
  for (const def of defs) {
    const durationMs = def.durationMinutes * MINUTE_MS;
    const starts = new Set<number>();
    for (let wallMs = fromWall; wallMs <= toWall; wallMs += MINUTE_MS) {
      const wall = new Date(wallMs);
      for (const slot of def.slots) {
        if (!matches(slot, wall)) continue;
        const startUtc = wallMs + (slot.second ?? 0) * 1000 - offsetMs;
        const inHorizon = startUtc <= nowUtcMs + horizonMinutes * MINUTE_MS;
        if (startUtc + durationMs > nowUtcMs && inHorizon) starts.add(startUtc);
      }
    }
    if (!starts.size) continue;
    result.push({
      id: def.id,
      name: def.name,
      label: def.label,
      durationMinutes: def.durationMinutes,
      starts: [...starts]
        .sort((a, b) => a - b)
        .map((ms) => new Date(ms).toISOString()),
    });
  }
  return result;
}
