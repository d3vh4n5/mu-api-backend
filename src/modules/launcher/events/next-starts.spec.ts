import type { EventDefinition, EventId, EventSlot } from './event-files';
import { computeEventStarts } from './next-starts';

const ANY: EventSlot = {
  year: null,
  month: null,
  day: null,
  dayOfWeek: null,
  hour: null,
  minute: null,
  second: 0,
};

function def(
  id: EventId,
  durationMinutes: number,
  slots: Partial<EventSlot>[],
): EventDefinition {
  return {
    id,
    name: id,
    label: null,
    durationMinutes,
    slots: slots.map((s) => ({ ...ANY, ...s })),
  };
}

// Servidor en UTC-3
const OFFSET = -180;
const bc = def('bc', 15, [
  { hour: 0, minute: 0 },
  { hour: 22, minute: 0 },
]);
const firstStart = (iso: string) =>
  computeEventStarts([bc], Date.parse(iso), OFFSET)[0].starts[0];

describe('computeEventStarts', () => {
  it('convierte la hora del servidor a UTC', () => {
    // 21:30 en el servidor = 00:30Z → próximo 22:00 servidor = 01:00Z
    expect(firstStart('2026-12-13T00:30:00Z')).toBe('2026-12-13T01:00:00.000Z');
  });

  it('cruza la medianoche', () => {
    // 23:30 servidor → 00:00 del día siguiente servidor = 03:00Z
    expect(firstStart('2026-12-13T02:30:00Z')).toBe('2026-12-13T03:00:00.000Z');
  });

  it('en curso hasta start + duración, exclusivo', () => {
    expect(firstStart('2026-12-13T01:14:59Z')).toBe('2026-12-13T01:00:00.000Z');
    expect(firstStart('2026-12-13T01:15:00Z')).toBe('2026-12-13T03:00:00.000Z');
  });

  it('empieza justo ahora: cuenta como en curso', () => {
    expect(firstStart('2026-12-13T01:00:00Z')).toBe('2026-12-13T01:00:00.000Z');
  });

  it('lista todos los inicios de las próximas 24 h en orden', () => {
    const [e] = computeEventStarts(
      [bc],
      Date.parse('2026-12-13T00:30:00Z'),
      OFFSET,
    );
    expect(e.starts).toEqual([
      '2026-12-13T01:00:00.000Z',
      '2026-12-13T03:00:00.000Z',
    ]);
    expect(e).toMatchObject({ id: 'bc', label: null, durationMinutes: 15 });
  });

  it('día de la semana fijo (1 = domingo)', () => {
    const sab = def('ds', 20, [{ dayOfWeek: 7, hour: 20, minute: 0 }]);
    // viernes 2026-12-11 12:00 servidor → sábado 2026-12-12 20:00 servidor = 23:00Z
    const [e] = computeEventStarts(
      [sab],
      Date.parse('2026-12-11T15:00:00Z'),
      OFFSET,
      2880,
    );
    expect(e.starts).toEqual(['2026-12-12T23:00:00.000Z']);
  });

  it('segundo fijo distinto de 0', () => {
    const e = def('cc', 10, [{ hour: 1, minute: 0, second: 30 }]);
    const [r] = computeEventStarts(
      [e],
      Date.parse('2026-12-13T03:00:00Z'),
      OFFSET,
    );
    expect(r.starts[0]).toBe('2026-12-13T04:00:30.000Z');
  });

  it('sin inicios en el horizonte, el evento se omite', () => {
    const viejo = def('cc', 10, [{ year: 2020, hour: 1, minute: 0 }]);
    expect(
      computeEventStarts([viejo], Date.parse('2026-12-13T00:00:00Z'), OFFSET),
    ).toEqual([]);
  });
});
