import { Logger } from '@nestjs/common';
import { readFile, stat } from 'fs/promises';
import { join } from 'path';

/**
 * Lee los horarios de los eventos de Data/Event/*.dat del GameServer.
 * Cada campo de horario es un número fijo o "*" (cualquiera), igual que lo
 * interpreta CScheduleManager del GameServer.
 */

/** null = "*" (cualquier valor). */
export type Field = number | null;

export interface EventSlot {
  year: Field;
  month: Field;
  day: Field;
  /** 1 = domingo … 7 = sábado (convención de CTime). */
  dayOfWeek: Field;
  hour: Field;
  minute: Field;
  second: Field;
}

export type EventId = 'bc' | 'ds' | 'cc' | 'inv';

export interface EventDefinition {
  id: EventId;
  name: string;
  /** Tipo de invasión (Skeleton King, Red Dragon…); null en los demás. */
  label: string | null;
  durationMinutes: number;
  slots: EventSlot[];
}

interface Row {
  tokens: string[];
  comment: string | null;
}

const logger = new Logger('EventFiles');

/** Secciones del .dat con su comentario de fin de línea (si lo hay). */
function parseRows(text: string): Map<number, Row[]> {
  const sections = new Map<number, Row[]>();
  let current: Row[] | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const at = rawLine.indexOf('//');
    const body = (at >= 0 ? rawLine.slice(0, at) : rawLine).trim();
    const comment = at >= 0 ? rawLine.slice(at + 2).trim() || null : null;
    if (!body) continue;
    if (current === null) {
      if (/^\d+$/.test(body)) {
        current = [];
        sections.set(Number(body), current);
      }
      continue;
    }
    if (body.toLowerCase() === 'end') {
      current = null;
      continue;
    }
    current.push({ tokens: body.split(/\s+/), comment });
  }
  return sections;
}

/** Número de sección → filas de tokens, sin comentarios ni líneas vacías. */
export function parseSections(text: string): Map<number, string[][]> {
  const result = new Map<number, string[][]>();
  for (const [n, rows] of parseRows(text)) {
    result.set(
      n,
      rows.map((r) => r.tokens),
    );
  }
  return result;
}

function parseField(token: string | undefined): Field | undefined {
  if (token === '*') return null;
  if (token !== undefined && /^\d+$/.test(token)) return Number(token);
  return undefined; // inválido
}

/** Los 7 campos de horario desde `tokens[offset]`; undefined si alguno es inválido. */
function parseSlot(tokens: string[], offset: number): EventSlot | undefined {
  const fields = tokens.slice(offset, offset + 7).map(parseField);
  if (fields.length < 7 || fields.some((f) => f === undefined))
    return undefined;
  const [year, month, day, dayOfWeek, hour, minute, second] = fields as Field[];
  return { year, month, day, dayOfWeek, hour, minute, second };
}

/** Blood Castle, Devil Square y Chaos Castle: duración en la sección 0, horarios en la 1. */
export function parseArenaEvent(
  text: string,
  id: 'bc' | 'ds' | 'cc',
  name: string,
): EventDefinition {
  const sections = parseRows(text);
  const eventTime = Number(sections.get(0)?.[0]?.tokens[2]);
  const slots: EventSlot[] = [];
  for (const row of sections.get(1) ?? []) {
    const slot = parseSlot(row.tokens, 0);
    if (slot) slots.push(slot);
    else
      logger.warn(
        `${name}: horario inválido ignorado: ${row.tokens.join(' ')}`,
      );
  }
  return {
    id,
    name,
    label: null,
    durationMinutes: Number.isFinite(eventTime) ? eventTime : 0,
    slots,
  };
}

/** Una definición por tipo de invasión: horarios en la sección 0, nombre y duración en la 1. */
export function parseInvasions(text: string): EventDefinition[] {
  const sections = parseRows(text);

  const info = new Map<number, { label: string | null; minutes: number }>();
  for (const row of sections.get(1) ?? []) {
    const index = Number(row.tokens[0]);
    const seconds = Number(row.tokens[5]);
    if (!Number.isInteger(index) || !Number.isFinite(seconds)) continue;
    info.set(index, { label: row.comment, minutes: seconds / 60 });
  }

  const byIndex = new Map<number, EventSlot[]>();
  for (const row of sections.get(0) ?? []) {
    const index = parseField(row.tokens[0]);
    const slot = parseSlot(row.tokens, 1);
    if (typeof index !== 'number' || !slot) {
      logger.warn(
        `Invasiones: horario inválido ignorado: ${row.tokens.join(' ')}`,
      );
      continue;
    }
    if (!byIndex.has(index)) byIndex.set(index, []);
    byIndex.get(index)!.push(slot);
  }

  const byLabel = new Map<string, EventDefinition>();
  for (const index of [...byIndex.keys()].sort((a, b) => a - b)) {
    const label = info.get(index)?.label ?? `Invasión ${index}`;
    const existing = byLabel.get(label);
    if (existing) {
      existing.slots.push(...byIndex.get(index)!);
      continue;
    }
    byLabel.set(label, {
      id: 'inv',
      name: 'Invasiones',
      label,
      durationMinutes: info.get(index)?.minutes ?? 10,
      slots: [...byIndex.get(index)!],
    });
  }

  return [...byLabel.values()];
}

const FILES: {
  file: string;
  parse: (text: string) => EventDefinition[];
}[] = [
  {
    file: 'BloodCastle.dat',
    parse: (t) => [parseArenaEvent(t, 'bc', 'Blood Castle')],
  },
  {
    file: 'DevilSquare.dat',
    parse: (t) => [parseArenaEvent(t, 'ds', 'Devil Square')],
  },
  {
    file: 'ChaosCastle.dat',
    parse: (t) => [parseArenaEvent(t, 'cc', 'Chaos Castle')],
  },
  { file: 'InvasionManager.dat', parse: parseInvasions },
];

const cache = new Map<string, { mtimeMs: number; defs: EventDefinition[] }>();

/**
 * Todos los eventos de la carpeta, en orden bc, ds, cc, inv. Cada archivo se
 * relee solo si cambió su fecha de modificación. Un archivo faltante o roto se
 * loguea y se saltea.
 */
export async function loadEventDefinitions(
  dir: string | undefined,
): Promise<EventDefinition[]> {
  if (!dir) return [];
  const result: EventDefinition[] = [];
  for (const { file, parse } of FILES) {
    const path = join(dir, file);
    try {
      const { mtimeMs } = await stat(path);
      const cached = cache.get(path);
      if (cached && cached.mtimeMs === mtimeMs) {
        result.push(...cached.defs);
        continue;
      }
      const defs = parse(await readFile(path, 'utf-8'));
      cache.set(path, { mtimeMs, defs });
      result.push(...defs);
    } catch (error) {
      logger.warn(`No se pudo leer ${path}: ${(error as Error).message}`);
    }
  }
  return result;
}
