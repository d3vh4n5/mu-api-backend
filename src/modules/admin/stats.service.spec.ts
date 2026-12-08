import { bucketSnapshots, registrationsPerDay } from './stats.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const at = (iso: string, accounts: number, web = 0) => ({
  CapturedAt: new Date(iso),
  Accounts: accounts,
  WebAccounts: web,
});

describe('bucketSnapshots', () => {
  it('agrupa por hora con promedio y máximo, en orden', () => {
    const points = bucketSnapshots(
      [
        at('2026-12-06T11:05:00Z', 4),
        at('2026-12-06T10:00:00Z', 2, 1),
        at('2026-12-06T10:30:00Z', 5, 2),
        at('2026-12-06T10:55:00Z', 3),
      ],
      60 * 60 * 1000,
    );
    expect(points).toEqual([
      { t: '2026-12-06T10:00:00.000Z', avg: 3.3, max: 5, webAvg: 1, webMax: 2 },
      { t: '2026-12-06T11:00:00.000Z', avg: 4, max: 4, webAvg: 0, webMax: 0 },
    ]);
  });

  it('no inventa puntos para los tramos sin muestras', () => {
    const points = bucketSnapshots(
      [at('2026-12-06T08:00:00Z', 1), at('2026-12-06T12:00:00Z', 7)],
      60 * 60 * 1000,
    );
    expect(points.map((p) => p.t)).toEqual([
      '2026-12-06T08:00:00.000Z',
      '2026-12-06T12:00:00.000Z',
    ]);
  });
});

describe('registrationsPerDay', () => {
  it('cuenta altas por día e incluye los días en cero', () => {
    const now = new Date('2026-12-06T15:00:00Z');
    const result = registrationsPerDay(
      [
        new Date('2026-12-06T01:00:00Z'),
        new Date('2026-12-06T09:00:00Z'),
        new Date('2026-12-04T23:59:00Z'),
        new Date('2026-11-01T00:00:00Z'), // fuera del rango
        null,
      ],
      now,
      3,
    );
    expect(result).toEqual([
      { day: '2026-12-04', count: 1 },
      { day: '2026-12-05', count: 0 },
      { day: '2026-12-06', count: 2 },
    ]);
  });
});
