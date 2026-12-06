/** Rangos y serie temporal del informe de tráfico web (sin dependencias). */

export type WebRange = '24h' | '7d' | '30d' | '90d';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Minutos que cubre cada rango y tamaño de cada barra del gráfico. */
export const WEB_RANGES: Record<
  WebRange,
  { minutes: number; bucket: 'hour' | 'day'; points: number }
> = {
  '24h': { minutes: 24 * 60, bucket: 'hour', points: 24 },
  '7d': { minutes: 7 * 24 * 60, bucket: 'day', points: 7 },
  '30d': { minutes: 30 * 24 * 60, bucket: 'day', points: 30 },
  '90d': { minutes: 90 * 24 * 60, bucket: 'day', points: 90 },
};

export type SeriesPoint = {
  t: string;
  views: number;
  visitors: number;
  downloads: number;
};

/**
 * Completa la serie con ceros en las horas o días sin eventos, terminando en
 * el tramo actual (hora del servidor).
 */
export function fillSeries(
  rows: { t: Date; views: number; visitors: number; downloads: number }[],
  bucket: 'hour' | 'day',
  points: number,
  now: Date,
): SeriesPoint[] {
  const size = bucket === 'hour' ? HOUR : DAY;
  const last = Math.floor(now.getTime() / size) * size;
  const byKey = new Map(
    rows.map((r) => [Math.floor(new Date(r.t).getTime() / size) * size, r]),
  );
  const out: SeriesPoint[] = [];
  for (let i = points - 1; i >= 0; i--) {
    const key = last - i * size;
    const row = byKey.get(key);
    out.push({
      t: new Date(key).toISOString(),
      views: Number(row?.views ?? 0),
      visitors: Number(row?.visitors ?? 0),
      downloads: Number(row?.downloads ?? 0),
    });
  }
  return out;
}
