import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { serverNow } from '../benefits/server-clock';
import { fillSeries, WEB_RANGES, type WebRange } from './web-series';

export type { WebRange } from './web-series';

/** Duraciones válidas para promediar el tiempo en página (1 s a 30 min). */
const MIN_DURATION = 1000;
const MAX_DURATION = 30 * 60 * 1000;

type Count = { label: string | null; count: number };

/**
 * Informe de tráfico de la web para /admin (tabla WebEvent).
 *
 * Los límites de tiempo se calculan en SQL con GETDATE() (CreatedAt también
 * usa la hora del servidor). Compatible con SQL Server 2012+: nada de
 * STRING_AGG ni funciones JSON.
 */
@Injectable()
export class WebStatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Eventos entre hace `fromMin` y hace `toMin` minutos. */
  private window(fromMin: number, toMin = 0) {
    const from = Prisma.sql`[CreatedAt] >= DATEADD(minute, ${-fromMin}, GETDATE())`;
    return toMin
      ? Prisma.sql`${from} AND [CreatedAt] < DATEADD(minute, ${-toMin}, GETDATE())`
      : from;
  }

  private async totals(w: Prisma.Sql) {
    const [row] = await this.prisma.$queryRaw<
      {
        views: number | null;
        sessions: number | null;
        downloads: number | null;
        clicks: number | null;
        loggedViews: number | null;
      }[]
    >`
      SELECT
        CAST(SUM(CASE WHEN [Type] = 'view' THEN 1 ELSE 0 END) AS INT) AS views,
        CAST(COUNT(DISTINCT CASE WHEN [Type] = 'view' THEN [Session] END) AS INT) AS sessions,
        CAST(SUM(CASE WHEN [Type] = 'download' THEN 1 ELSE 0 END) AS INT) AS downloads,
        CAST(SUM(CASE WHEN [Type] IN ('click', 'download', 'outbound') THEN 1 ELSE 0 END) AS INT) AS clicks,
        CAST(SUM(CASE WHEN [Type] = 'view' AND [LoggedIn] = 1 THEN 1 ELSE 0 END) AS INT) AS loggedViews
      FROM [dbo].[WebEvent] WHERE ${w}`;
    return {
      views: Number(row?.views ?? 0),
      sessions: Number(row?.sessions ?? 0),
      downloads: Number(row?.downloads ?? 0),
      clicks: Number(row?.clicks ?? 0),
      loggedViews: Number(row?.loggedViews ?? 0),
    };
  }

  /**
   * Visitantes únicos por día, sumados en el período (el id del visitante
   * cambia cada día, así que no se puede seguir a alguien entre días).
   */
  private async visitors(w: Prisma.Sql, extra = Prisma.sql`[Type] = 'view'`) {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT CAST(COUNT(*) AS INT) AS n FROM (
        SELECT DISTINCT CONVERT(date, [CreatedAt]) AS d, [Visitor]
        FROM [dbo].[WebEvent] WHERE ${w} AND ${extra}
      ) x`;
    return Number(row?.n ?? 0);
  }

  private async engagement(w: Prisma.Sql) {
    const [bounce] = await this.prisma.$queryRaw<
      { sessions: number; bounced: number | null }[]
    >`
      SELECT CAST(COUNT(*) AS INT) AS sessions,
             CAST(SUM(CASE WHEN n = 1 THEN 1 ELSE 0 END) AS INT) AS bounced
      FROM (
        SELECT [Session], COUNT(*) AS n FROM [dbo].[WebEvent]
        WHERE ${w} AND [Type] = 'view' GROUP BY [Session]
      ) s`;
    const [time] = await this.prisma.$queryRaw<
      { ms: bigint | number | null; scroll: number | null }[]
    >`
      SELECT AVG(CAST([DurationMs] AS BIGINT)) AS ms, AVG(CAST([Scroll] AS INT)) AS scroll
      FROM [dbo].[WebEvent]
      WHERE ${w} AND [Type] = 'leave'
        AND [DurationMs] BETWEEN ${MIN_DURATION} AND ${MAX_DURATION}`;
    return {
      bounced: Number(bounce?.bounced ?? 0),
      avgDurationMs: time?.ms == null ? null : Number(time.ms),
      avgScroll: time?.scroll == null ? null : Number(time.scroll),
    };
  }

  private async series(minutes: number, bucket: 'hour' | 'day') {
    const t =
      bucket === 'hour'
        ? Prisma.sql`DATEADD(hour, DATEDIFF(hour, 0, [CreatedAt]), 0)`
        : Prisma.sql`CAST(CONVERT(date, [CreatedAt]) AS DATETIME)`;
    return this.prisma.$queryRaw<
      { t: Date; views: number; visitors: number; downloads: number }[]
    >`
      SELECT ${t} AS t,
        CAST(SUM(CASE WHEN [Type] = 'view' THEN 1 ELSE 0 END) AS INT) AS views,
        CAST(COUNT(DISTINCT CASE WHEN [Type] = 'view' THEN [Visitor] END) AS INT) AS visitors,
        CAST(SUM(CASE WHEN [Type] = 'download' THEN 1 ELSE 0 END) AS INT) AS downloads
      FROM [dbo].[WebEvent] WHERE ${this.window(minutes)}
      GROUP BY ${t}`;
  }

  private async pages(w: Prisma.Sql) {
    const views = await this.prisma.$queryRaw<
      { path: string; views: number; visitors: number }[]
    >`
      SELECT TOP 15 [Path] AS path, CAST(COUNT(*) AS INT) AS views,
             CAST(COUNT(DISTINCT [Visitor]) AS INT) AS visitors
      FROM [dbo].[WebEvent] WHERE ${w} AND [Type] = 'view'
      GROUP BY [Path] ORDER BY views DESC`;
    const time = await this.prisma.$queryRaw<
      { path: string; ms: bigint | number | null; scroll: number | null }[]
    >`
      SELECT [Path] AS path, AVG(CAST([DurationMs] AS BIGINT)) AS ms,
             AVG(CAST([Scroll] AS INT)) AS scroll
      FROM [dbo].[WebEvent]
      WHERE ${w} AND [Type] = 'leave'
        AND [DurationMs] BETWEEN ${MIN_DURATION} AND ${MAX_DURATION}
      GROUP BY [Path]`;
    const byPath = new Map(time.map((r) => [r.path, r]));
    return views.map((p) => {
      const t = byPath.get(p.path);
      return {
        path: p.path,
        views: Number(p.views),
        visitors: Number(p.visitors),
        avgDurationMs: t?.ms == null ? null : Number(t.ms),
        avgScroll: t?.scroll == null ? null : Number(t.scroll),
      };
    });
  }

  /** Conteo agrupado por una columna (lista cerrada, nunca texto del usuario). */
  private async countBy(
    w: Prisma.Sql,
    column:
      | 'Path'
      | 'Referrer'
      | 'Source'
      | 'Device'
      | 'Browser'
      | 'Os'
      | 'Country'
      | 'Label',
    filter: Prisma.Sql,
    distinctSessions: boolean,
    top = 10,
  ): Promise<{ label: string | null; count: number }[]> {
    const col = Prisma.raw(`[${column}]`);
    const measure = distinctSessions
      ? Prisma.sql`COUNT(DISTINCT [Session])`
      : Prisma.sql`COUNT(*)`;
    const rows = await this.prisma.$queryRaw<Count[]>`
      SELECT TOP (${top}) ${col} AS label, CAST(${measure} AS INT) AS [count]
      FROM [dbo].[WebEvent] WHERE ${w} AND ${filter}
      GROUP BY ${col} ORDER BY [count] DESC`;
    return rows.map((r) => ({
      label: r.label === null ? null : String(r.label).trim(),
      count: Number(r.count),
    }));
  }

  private async downloads(w: Prisma.Sql) {
    const rows = await this.prisma.$queryRaw<
      { label: string | null; clicks: number; visitors: number }[]
    >`
      SELECT [Label] AS label, CAST(COUNT(*) AS INT) AS clicks,
             CAST(COUNT(DISTINCT [Visitor]) AS INT) AS visitors
      FROM [dbo].[WebEvent] WHERE ${w} AND [Type] = 'download'
      GROUP BY [Label] ORDER BY clicks DESC`;
    return rows.map((r) => ({
      label: r.label,
      clicks: Number(r.clicks),
      visitors: Number(r.visitors),
    }));
  }

  private async clicks(w: Prisma.Sql) {
    const rows = await this.prisma.$queryRaw<
      {
        label: string | null;
        area: string | null;
        path: string;
        target: string | null;
        count: number;
      }[]
    >`
      SELECT TOP 25 [Label] AS label, [Area] AS area, [Path] AS path,
             [Target] AS target, CAST(COUNT(*) AS INT) AS [count]
      FROM [dbo].[WebEvent] WHERE ${w} AND [Type] = 'click'
      GROUP BY [Label], [Area], [Path], [Target] ORDER BY [count] DESC`;
    return rows.map((r) => ({ ...r, count: Number(r.count) }));
  }

  private async newAccounts(minutes: number) {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT CAST(COUNT(*) AS INT) AS n FROM [dbo].[MEMB_INFO]
      WHERE [appl_days] >= DATEADD(minute, ${-minutes}, GETDATE())`;
    return Number(row?.n ?? 0);
  }

  async report(range: WebRange = '7d') {
    const { minutes, bucket, points } = WEB_RANGES[range];
    const w = this.window(minutes);
    const prev = this.window(2 * minutes, minutes);
    const view = Prisma.sql`[Type] = 'view'`;
    const entry = Prisma.sql`[Type] = 'view' AND [Entry] = 1`;

    const [
      now,
      totals,
      previousTotals,
      visitors,
      previousVisitors,
      engagement,
      seriesRows,
      pages,
      entries,
      referrers,
      sources,
      downloads,
      clicks,
      outbound,
      devices,
      browsers,
      systems,
      countries,
      sawDownloads,
      downloaders,
      sawRegister,
      newAccounts,
      [active],
      first,
    ] = await Promise.all([
      serverNow(this.prisma),
      this.totals(w),
      this.totals(prev),
      this.visitors(w),
      this.visitors(prev),
      this.engagement(w),
      this.series(minutes, bucket),
      this.pages(w),
      this.countBy(w, 'Path', entry, true),
      this.countBy(w, 'Referrer', entry, true),
      this.countBy(
        w,
        'Source',
        Prisma.sql`${entry} AND [Source] IS NOT NULL`,
        true,
      ),
      this.downloads(w),
      this.clicks(w),
      this.countBy(w, 'Label', Prisma.sql`[Type] = 'outbound'`, false, 15),
      this.countBy(w, 'Device', view, true),
      this.countBy(w, 'Browser', view, true),
      this.countBy(w, 'Os', view, true),
      this.countBy(w, 'Country', view, true, 15),
      this.visitors(w, Prisma.sql`[Type] = 'view' AND [Path] = '/downloads'`),
      this.visitors(w, Prisma.sql`[Type] = 'download'`),
      this.visitors(w, Prisma.sql`[Type] = 'view' AND [Path] = '/register'`),
      this.newAccounts(minutes),
      this.prisma.$queryRaw<{ n: number }[]>`
        SELECT CAST(COUNT(DISTINCT [Session]) AS INT) AS n FROM [dbo].[WebEvent]
        WHERE [CreatedAt] >= DATEADD(minute, -5, GETDATE())`,
      this.prisma.webEvent.findFirst({
        orderBy: { CreatedAt: 'asc' },
        select: { CreatedAt: true },
      }),
    ]);

    return {
      range,
      bucket,
      checkedAt: now,
      trackingSince: first?.CreatedAt ?? null,
      activeNow: Number(active?.n ?? 0),
      totals: {
        visitors,
        ...totals,
        ...engagement,
        downloaders,
        pagesPerSession: totals.sessions
          ? Math.round((totals.views / totals.sessions) * 10) / 10
          : 0,
      },
      previous: {
        visitors: previousVisitors,
        sessions: previousTotals.sessions,
        views: previousTotals.views,
        downloads: previousTotals.downloads,
      },
      series: fillSeries(seriesRows, bucket, points, now),
      funnel: [
        { label: 'Visitantes', count: visitors },
        { label: 'Entraron a Descargas', count: sawDownloads },
        { label: 'Hicieron click en una descarga', count: downloaders },
        { label: 'Entraron a Crear cuenta', count: sawRegister },
        { label: 'Cuentas creadas', count: newAccounts },
      ],
      pages,
      entries,
      referrers,
      sources,
      downloads,
      clicks,
      outbound,
      devices,
      browsers,
      systems,
      countries,
    };
  }
}
