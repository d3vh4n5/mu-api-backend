jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

import {
  AnalyticsService,
  cleanHost,
  cleanTarget,
  cleanText,
  visitorId,
} from './analytics.service';
import { fillSeries } from './web-series';
import type { TrackEventDto } from './dto/track-event.dto';

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

describe('analytics helpers', () => {
  it('limpia textos, hosts y destinos', () => {
    expect(cleanText('  Crear\n   cuenta  ', 100)).toBe('Crear cuenta');
    expect(cleanText('   ', 100)).toBeNull();
    expect(cleanText('abcdef', 3)).toBe('abc');
    expect(cleanHost('WWW.Google.com')).toBe('google.com');
    expect(cleanHost('no es un host')).toBeNull();
    expect(cleanTarget('mega.nz/file/abc#clave-secreta')).toBe(
      'mega.nz/file/abc',
    );
    expect(cleanTarget('/reset-password?token=xyz')).toBe('/reset-password');
  });

  it('el id del visitante es estable en el día y cambia al día siguiente', () => {
    const a = visitorId('s', '2026-12-06', '1.2.3.4', CHROME);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(visitorId('s', '2026-12-06', '1.2.3.4', CHROME)).toBe(a);
    expect(visitorId('s', '2026-12-07', '1.2.3.4', CHROME)).not.toBe(a);
    expect(visitorId('s', '2026-12-06', '1.2.3.5', CHROME)).not.toBe(a);
  });

  it('completa la serie con ceros y termina en el tramo actual', () => {
    const now = new Date('2026-12-06T17:40:00Z');
    const days = fillSeries(
      [
        {
          t: new Date('2026-12-05T00:00:00Z'),
          views: 7,
          visitors: 3,
          downloads: 1,
        },
      ],
      'day',
      3,
      now,
    );
    expect(days.map((d) => d.t.slice(0, 10))).toEqual([
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(days[1]).toMatchObject({ views: 7, visitors: 3, downloads: 1 });
    expect(days[2].views).toBe(0);

    const hours = fillSeries([], 'hour', 24, now);
    expect(hours).toHaveLength(24);
    expect(hours[23].t).toBe('2026-12-06T17:00:00.000Z');
  });
});

type CreateArgs = { data: Record<string, unknown> };
const createMock = () => jest.fn<Promise<unknown>, [CreateArgs]>();

describe('AnalyticsService.record', () => {
  const event: TrackEventDto = {
    type: 'view',
    path: '/downloads',
    session: 'abc123def456',
    entry: true,
    referrer: 'www.google.com',
    userAgent: CHROME,
    country: 'AR',
  };

  it('guarda la visita sin la IP y con el origen normalizado', async () => {
    const create = createMock().mockResolvedValue({});
    const service = new AnalyticsService({ webEvent: { create } } as never);
    await expect(service.record(event, '1.2.3.4')).resolves.toBe(true);
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      Type: 'view',
      Path: '/downloads',
      Referrer: 'google.com',
      Entry: true,
      Device: 'desktop',
      Browser: 'Chrome',
      Os: 'Windows',
      Country: 'AR',
    });
    expect(JSON.stringify(data)).not.toContain('1.2.3.4');
  });

  it('descarta bots sin tocar la base', async () => {
    const create = createMock();
    const service = new AnalyticsService({ webEvent: { create } } as never);
    await expect(
      service.record({ ...event, userAgent: 'Googlebot/2.1' }, '1.2.3.4'),
    ).resolves.toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('solo guarda duración y scroll en el evento de salida', async () => {
    const create = createMock().mockResolvedValue({});
    const service = new AnalyticsService({ webEvent: { create } } as never);
    await service.record(
      { ...event, type: 'click', durationMs: 5000, scroll: 50 },
      'ip',
    );
    expect(create.mock.calls[0][0].data).toMatchObject({
      DurationMs: null,
      Scroll: null,
      Referrer: null,
      Entry: false,
    });
  });
});
