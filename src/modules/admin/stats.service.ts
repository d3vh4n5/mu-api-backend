import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { classNameOf, MAX_LEVEL } from '../account/game-rules';
import { UNVERIFIED_BLOCK_CODE } from '../user/user.repository';
import { serverNow } from '../benefits/server-clock';
import { webClientIps } from '../play/web-client';

/** Cada cuánto se guarda la cantidad de cuentas conectadas. */
export const SAMPLE_EVERY_MS = 5 * 60 * 1000;
/** Muestras más viejas que esto se borran. */
export const SNAPSHOT_RETENTION_DAYS = 180;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type OnlineRange = '24h' | '7d' | '30d' | '90d';

/** Período que cubre cada rango y tamaño de cada punto del gráfico. */
export const RANGES: Record<OnlineRange, { span: number; bucket: number }> = {
  '24h': { span: DAY, bucket: SAMPLE_EVERY_MS },
  '7d': { span: 7 * DAY, bucket: HOUR },
  '30d': { span: 30 * DAY, bucket: 4 * HOUR },
  '90d': { span: 90 * DAY, bucket: 12 * HOUR },
};

export type OnlinePoint = {
  t: string;
  avg: number;
  max: number;
  webAvg: number;
  webMax: number;
};

/**
 * Agrupa las muestras en tramos de `bucket` ms: promedio y máximo de cada
 * tramo. Los tramos sin muestras (API caída) no se devuelven, así el gráfico
 * muestra el hueco en vez de inventar un cero.
 */
export function bucketSnapshots(
  rows: { CapturedAt: Date; Accounts: number; WebAccounts?: number }[],
  bucket: number,
): OnlinePoint[] {
  const groups = new Map<number, { all: number[]; web: number[] }>();
  for (const row of rows) {
    const key = Math.floor(row.CapturedAt.getTime() / bucket) * bucket;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { all: [], web: [] }));
    g.all.push(row.Accounts);
    g.web.push(row.WebAccounts ?? 0);
  }
  const avg = (values: number[]) =>
    Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) /
    10;
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([key, { all, web }]) => ({
      t: new Date(key).toISOString(),
      avg: avg(all),
      max: Math.max(...all),
      webAvg: avg(web),
      webMax: Math.max(...web),
    }));
}

/** Cuentas creadas por día (hora del servidor), con ceros en los días sin altas. */
export function registrationsPerDay(
  dates: (Date | null)[],
  now: Date,
  days: number,
): { day: string; count: number }[] {
  const today = Math.floor(now.getTime() / DAY) * DAY;
  const counts = new Map<number, number>();
  for (let i = days - 1; i >= 0; i--) counts.set(today - i * DAY, 0);
  for (const date of dates) {
    if (!date) continue;
    const key = Math.floor(date.getTime() / DAY) * DAY;
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => ({
    day: new Date(key).toISOString().slice(0, 10),
    count,
  }));
}

/**
 * Estadísticas de la base para el panel /admin y muestreo periódico de las
 * cuentas conectadas (tabla OnlineSnapshot), que alimenta el gráfico.
 *
 * Las fechas son DATETIME del SQL Server leídas como UTC: sus campos UTC
 * tienen la hora de pared del servidor (ver server-clock.ts).
 */
@Injectable()
export class StatsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Stats');
  private timer?: NodeJS.Timeout;
  private samples = 0;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sample(), SAMPLE_EVERY_MS);
    this.timer.unref();
    setTimeout(() => void this.sample(), 15_000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Guarda cuántas cuentas hay conectadas ahora (y purga lo viejo cada tanto). */
  async sample() {
    try {
      // WebAccounts: las conectadas por el puente del cliente web (ver play/web-client.ts).
      const [all, web] = await Promise.all([
        this.prisma.mEMB_STAT.count({ where: { ConnectStat: 1 } }),
        this.prisma.mEMB_STAT.count({
          where: { ConnectStat: 1, IP: { in: webClientIps() } },
        }),
      ]);
      await this.prisma.$executeRaw`
        INSERT INTO [dbo].[OnlineSnapshot] ([Accounts], [WebAccounts]) VALUES (${all}, ${web})`;
      // Una vez por hora alcanza para la limpieza
      if (this.samples++ % 12 === 0) {
        await this.prisma.$executeRaw`
          DELETE FROM [dbo].[OnlineSnapshot]
          WHERE [CapturedAt] < DATEADD(day, ${-SNAPSHOT_RETENTION_DAYS}, GETDATE())`;
      }
    } catch (error) {
      this.logger.warn(
        `No se pudo guardar la muestra de conectados: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async overview() {
    const now = await serverNow(this.prisma);
    const ago = (ms: number) => new Date(now.getTime() - ms);

    const [
      accounts,
      verified,
      bannedAccounts,
      vipActive,
      new24h,
      new7d,
      new30d,
      characters,
      bannedCharacters,
      maxLevel,
      byClass,
      resets,
      online,
      onlineWeb,
      guilds,
      recentAccounts,
      peak24h,
      firstSnapshot,
    ] = await Promise.all([
      this.prisma.mEMB_INFO.count(),
      this.prisma.mEMB_INFO.count({
        where: { bloc_code: { not: UNVERIFIED_BLOCK_CODE } },
      }),
      this.prisma.mEMB_INFO.count({ where: { ctl1_code: '1' } }),
      this.prisma.mEMB_INFO.count({
        where: { AccountLevel: { gt: 0 }, AccountExpireDate: { gt: now } },
      }),
      this.prisma.mEMB_INFO.count({ where: { appl_days: { gte: ago(DAY) } } }),
      this.prisma.mEMB_INFO.count({
        where: { appl_days: { gte: ago(7 * DAY) } },
      }),
      this.prisma.mEMB_INFO.count({
        where: { appl_days: { gte: ago(30 * DAY) } },
      }),
      this.prisma.character.count(),
      this.prisma.character.count({ where: { CtlCode: 1 } }),
      this.prisma.character.count({ where: { cLevel: { gte: MAX_LEVEL } } }),
      this.prisma.character.groupBy({ by: ['Class'], _count: { _all: true } }),
      this.prisma.character.aggregate({
        _sum: { ResetCount: true },
        _max: { ResetCount: true },
      }),
      this.prisma.mEMB_STAT.count({ where: { ConnectStat: 1 } }),
      this.prisma.mEMB_STAT.count({
        where: { ConnectStat: 1, IP: { in: webClientIps() } },
      }),
      this.prisma.guild.count(),
      this.prisma.mEMB_INFO.findMany({
        where: { appl_days: { gte: ago(30 * DAY) } },
        select: { appl_days: true },
      }),
      this.prisma.onlineSnapshot.aggregate({
        where: { CapturedAt: { gte: ago(DAY) } },
        _max: { Accounts: true },
      }),
      this.prisma.onlineSnapshot.findFirst({
        orderBy: { CapturedAt: 'asc' },
        select: { CapturedAt: true },
      }),
    ]);

    const classes = new Map<string, number>();
    for (const row of byClass) {
      const name = classNameOf(row.Class);
      classes.set(name, (classes.get(name) ?? 0) + row._count._all);
    }

    return {
      checkedAt: now,
      accounts: {
        total: accounts,
        verified,
        unverified: accounts - verified,
        banned: bannedAccounts,
        vipActive,
        new24h,
        new7d,
        new30d,
      },
      characters: {
        total: characters,
        banned: bannedCharacters,
        maxLevel,
        totalResets: resets._sum.ResetCount ?? 0,
        topResets: resets._max.ResetCount ?? 0,
        byClass: [...classes.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count),
      },
      online: {
        now: online,
        /** Conectadas con el cliente web (el resto, con el cliente normal). */
        web: onlineWeb,
        peak24h: peak24h._max.Accounts ?? null,
        trackingSince: firstSnapshot?.CapturedAt ?? null,
      },
      guilds,
      registrations: registrationsPerDay(
        recentAccounts.map((a) => a.appl_days),
        now,
        30,
      ),
    };
  }

  async onlineHistory(range: OnlineRange = '24h') {
    const { span, bucket } = RANGES[range];
    const now = await serverNow(this.prisma);
    const rows = await this.prisma.onlineSnapshot.findMany({
      where: { CapturedAt: { gte: new Date(now.getTime() - span) } },
      select: { CapturedAt: true, Accounts: true, WebAccounts: true },
      orderBy: { CapturedAt: 'asc' },
    });
    return {
      range,
      bucketMinutes: bucket / 60_000,
      from: new Date(now.getTime() - span),
      to: now,
      points: bucketSnapshots(rows, bucket),
    };
  }
}
