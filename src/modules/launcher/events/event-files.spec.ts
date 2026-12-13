import { copyFile, mkdtemp, rm, utimes, writeFile } from 'fs/promises';
import { readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  loadEventDefinitions,
  parseArenaEvent,
  parseInvasions,
  parseSections,
} from './event-files';

const FIXTURES = join(__dirname, 'fixtures');
const read = (name: string) => readFileSync(join(FIXTURES, name), 'utf-8');

describe('event-files', () => {
  it('parseSections: separa secciones e ignora comentarios', () => {
    const sections = parseSections('// hola\n0\n 1 2 // x\nend\n1\n* 3\nend\n');
    expect(sections.get(0)).toEqual([['1', '2']]);
    expect(sections.get(1)).toEqual([['*', '3']]);
  });

  it('Blood Castle: 12 horarios pares, 15 min', () => {
    const bc = parseArenaEvent(read('BloodCastle.dat'), 'bc', 'Blood Castle');
    expect(bc).toMatchObject({ id: 'bc', label: null, durationMinutes: 15 });
    expect(bc.slots.map((s) => s.hour)).toEqual([
      0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22,
    ]);
    expect(bc.slots[0]).toEqual({
      year: null,
      month: null,
      day: null,
      dayOfWeek: null,
      hour: 0,
      minute: 0,
      second: 0,
    });
  });

  it('Devil Square a y media cada 4 h, 20 min', () => {
    const ds = parseArenaEvent(read('DevilSquare.dat'), 'ds', 'Devil Square');
    expect(ds.durationMinutes).toBe(20);
    expect(ds.slots.map((s) => [s.hour, s.minute])).toEqual([
      [0, 30],
      [4, 30],
      [8, 30],
      [12, 30],
      [16, 30],
      [20, 30],
    ]);
  });

  it('Chaos Castle en horas impares, 10 min', () => {
    const cc = parseArenaEvent(read('ChaosCastle.dat'), 'cc', 'Chaos Castle');
    expect(cc.durationMinutes).toBe(10);
    expect(cc.slots.map((s) => s.hour)).toEqual([
      1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23,
    ]);
  });

  it('invasiones: nombre del comentario, 10 min, Golden Dragon 8:41', () => {
    const inv = parseInvasions(read('InvasionManager.dat'));
    expect(inv.map((e) => e.label)).toEqual([
      'Skeleton King',
      'Red Dragon',
      'Golden Dragon',
      'White Wizard',
    ]);
    expect(inv.every((e) => e.id === 'inv' && e.durationMinutes === 10)).toBe(
      true,
    );
    expect(inv.every((e) => e.slots.length === 6)).toBe(true);
    expect(inv[2].slots.find((s) => s.hour === 8)?.minute).toBe(41);
  });

  it('sin comentario, la invasión se llama "Invasión N"', () => {
    const text = '0\n 5 * * * * 10 0 0\nend\n1\n 5 1 * 10 2 300 0\nend\n';
    const [inv] = parseInvasions(text);
    expect(inv).toMatchObject({ label: 'Invasión 5', durationMinutes: 5 });
  });

  it('una línea de horario rota se saltea', () => {
    const text = '0\n 5 1 15 4\nend\n1\n * * * * x 0 0\n * * * * 2 0 0\nend\n';
    const bc = parseArenaEvent(text, 'bc', 'Blood Castle');
    expect(bc.slots.map((s) => s.hour)).toEqual([2]);
  });

  describe('loadEventDefinitions', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'events-'));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('un archivo faltante no impide los demás', async () => {
      for (const f of ['BloodCastle.dat', 'InvasionManager.dat']) {
        await copyFile(join(FIXTURES, f), join(dir, f));
      }
      const defs = await loadEventDefinitions(dir);
      expect(defs.map((e) => e.id)).toEqual(['bc', 'inv', 'inv', 'inv', 'inv']);
    });

    it('sin carpeta configurada devuelve []', async () => {
      expect(await loadEventDefinitions(undefined)).toEqual([]);
    });

    it('relee un archivo solo si cambió', async () => {
      const file = join(dir, 'BloodCastle.dat');
      await copyFile(join(FIXTURES, 'BloodCastle.dat'), file);
      expect((await loadEventDefinitions(dir))[0].slots).toHaveLength(12);

      await writeFile(file, '0\n 5 1 15 4\nend\n1\n * * * * 3 0 0\nend\n');
      const later = new Date(Date.now() + 5000);
      await utimes(file, later, later);
      expect((await loadEventDefinitions(dir))[0].slots).toHaveLength(1);
    });
  });
});
