import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Lo que el server sabe de cada ítem, leído de su config (Data/Item):
 *   Item.txt               nombre, tamaño, slot, skill
 *   ItemOption.txt         qué ítems admiten skill, suerte, opción adicional y qué bits de excelente
 *   ExcellentOptionRate.txt nombres de los excelentes por rango
 *   SetItemType.txt        qué ítems pueden ser ancient
 *   SetItemOption.txt      nombres de los sets
 */

export interface ItemDef {
  index: number;
  name: string;
  width: number;
  height: number;
  /** Slot de equipo (0-11) o -1. */
  slot: number;
  skill: number;
  haveSerial: boolean;
  haveOption: boolean;
}

interface OptionRow {
  min: number;
  max: number;
  optionIndex: number;
  optionValue: number;
  skill: boolean;
  luck: boolean;
  additional: boolean;
  /** Bits de excelente que habilita la fila (0 si no es de excelente). */
  excellent: number;
}

interface ExcRow {
  bit: number;
  min: number;
  max: number;
  name: string;
}

interface SetType {
  option1: number;
  option2: number;
}

export interface AdditionalRule {
  optionIndex: number;
  /** Valor por punto (4 en armas = +4/+8/...; 1 en alas = 1% de vida). */
  value: number;
  excellent: number;
}

export interface ItemRules {
  skill: boolean;
  luck: boolean;
  /**
   * Opciones adicionales posibles. Con `excellent` != 0 la fila aplica si el ítem tiene ese bit (las alas 2
   * usan un bit de "excelente" para elegir qué opción adicional tienen); si no, es la de por defecto.
   */
  additional: AdditionalRule[];
  /** Bits que solo eligen la opción adicional: no se muestran como excelentes. */
  selectorBits: number;
  excellentMask: number;
  excellentNames: Map<number, string>;
  set: SetType | null;
}

export interface ItemCatalog {
  def(index: number): ItemDef | undefined;
  rules(index: number): ItemRules;
  setName(id: number): string | undefined;
}

/** "07,003" → 7 * 32 + 3 */
const itemRef = (s: string) => {
  const m = /^(\d+),(\d+)$/.exec(s);
  return m ? Number(m[1]) * 32 + Number(m[2]) : NaN;
};

const tokens = (line: string) =>
  [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

/** Líneas con datos: sin comentarios de línea entera y cortando el "//" final. */
function dataLines(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, '').trim())
    .filter((l) => l && l.toLowerCase() !== 'end');
}

export function parseItemTxt(text: string): Map<number, ItemDef> {
  const out = new Map<number, ItemDef>();
  let section: number | null = null;
  let head: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('//')) {
      if (/^\/\/\s*Type\b/.test(line)) head = tokens(line.slice(2));
      continue;
    }
    if (line.toLowerCase() === 'end') {
      section = null;
      continue;
    }
    if (section === null) {
      if (/^\d+$/.test(line)) section = Number(line);
      continue;
    }
    const cols = tokens(line);
    const col = (name: string) => {
      const i = head.indexOf(name);
      return i >= 0 ? cols[i] : undefined;
    };
    const num = (name: string) => Number(col(name) ?? 0);
    const index = section * 32 + num('Type');
    out.set(index, {
      index,
      name: col('Name') ?? `Ítem ${section},${num('Type')}`,
      width: num('Width') || 1,
      height: num('Height') || 1,
      slot: col('Slot') === undefined ? -1 : num('Slot'),
      skill: num('Skill'),
      haveSerial: num('HaveSerial') === 1,
      haveOption: num('HaveOption') === 1,
    });
  }
  return out;
}

export function parseItemOption(text: string): OptionRow[] {
  return dataLines(text).flatMap((line) => {
    const c = line.split(/\s+/);
    if (c.length < 9) return [];
    const min = itemRef(c[3]);
    const max = itemRef(c[4]);
    if (Number.isNaN(min) || Number.isNaN(max)) return [];
    return [
      {
        min,
        max,
        optionIndex: Number(c[1]) || 0,
        optionValue: Number(c[2]) || 0,
        skill: c[5] === '1',
        luck: c[6] === '1',
        additional: c[7] !== '*' && c[7] !== '0',
        excellent: c[8] === '*' ? 0 : Number(c[8]) || 0,
      },
    ];
  });
}

export function parseExcellentRate(text: string): ExcRow[] {
  return dataLines(text).flatMap((line) => {
    const c = tokens(line);
    if (c.length < 4) return [];
    const min = itemRef(c[1]);
    const max = itemRef(c[2]);
    if (Number.isNaN(min) || Number.isNaN(max)) return [];
    return [{ bit: Number(c[0]), min, max, name: c[3] }];
  });
}

export function parseSetItemType(text: string): Map<number, SetType> {
  const out = new Map<number, SetType>();
  for (const line of dataLines(text)) {
    const c = line.split(/\s+/);
    const index = itemRef(c[0]);
    if (Number.isNaN(index) || c.length < 4) continue;
    out.set(index, { option1: Number(c[2]) || 0, option2: Number(c[3]) || 0 });
  }
  return out;
}

export function parseSetNames(text: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of dataLines(text)) {
    const c = tokens(line);
    if (c.length >= 2 && /^\d+$/.test(c[0])) out.set(Number(c[0]), c[1]);
  }
  return out;
}

/** OptionIndex de la opción adicional → texto (n = opción × valor). */
const ADDITIONAL_LABELS: Record<number, (n: number) => string> = {
  80: (n) => `Daño +${n}`,
  81: (n) => `Daño mágico +${n}`,
  82: (n) => `Tasa de defensa +${n}`,
  83: (n) => `Defensa +${n}`,
  85: (n) => `Recupera vida ${n}%`,
};

export function additionalText(rule: AdditionalRule, option: number) {
  const n = option * rule.value;
  return ADDITIONAL_LABELS[rule.optionIndex]?.(n) ?? `Opción adicional +${n}`;
}

/** Elige la opción adicional que aplica según los bits de excelente del ítem. */
export function pickAdditional(rules: ItemRules, excellentBits: number) {
  return (
    rules.additional.find((a) => a.excellent && excellentBits & a.excellent) ??
    rules.additional.find((a) => !a.excellent)
  );
}

/** Nombres de excelentes del server → texto del tooltip. */
const EXCELLENT_LABELS: Record<string, string> = {
  'Add Hunt MP': 'Maná al matar +maná/8',
  'Add Hunt HP': 'Vida al matar +vida/8',
  'Add Speed': 'Velocidad de ataque +7',
  'Mul Physi Damage': 'Daño +2%',
  'Mul Magic Damage': 'Daño mágico +2%',
  'Add Physi Damage By Level': 'Daño +nivel/20',
  'Add Magic Damage By Level': 'Daño mágico +nivel/20',
  'Add Excellent Damage Rate': 'Daño excelente +10%',
  'Add Money Amount Drop Rate': 'Zen al matar +40%',
  'Mul Defense Success Rate': 'Tasa de defensa +10%',
  'Add Damage Reflect': 'Refleja daño 5%',
  'Add Damage Reduction': 'Reduce daño 4%',
  'Mul MP': 'Maná máximo +4%',
  'Mul HP': 'Vida máxima +4%',
  'Add Ignore Defense Rate': 'Ignora defensa 5%',
  'Add Wing HP': 'Vida máxima +50+nivel×5',
  'Add Wing MP': 'Maná máximo +50+nivel×5',
  'Add Wing Leadership': 'Command +10+nivel×5',
  'Add BP': 'BP +5',
  'Add Dinorant 1': 'Opción de Dinorant',
};

export function buildCatalog(files: {
  item: string;
  option?: string;
  excellent?: string;
  setType?: string;
  setOption?: string;
}): ItemCatalog {
  const defs = parseItemTxt(files.item);
  const options = files.option ? parseItemOption(files.option) : [];
  const excellent = files.excellent ? parseExcellentRate(files.excellent) : [];
  const sets = files.setType
    ? parseSetItemType(files.setType)
    : new Map<number, SetType>();
  const setNames = files.setOption
    ? parseSetNames(files.setOption)
    : new Map<number, string>();
  const cache = new Map<number, ItemRules>();

  return {
    def: (index) => defs.get(index),
    setName: (id) => setNames.get(id),
    rules(index) {
      const hit = cache.get(index);
      if (hit) return hit;
      const rows = options.filter((r) => r.min <= index && index <= r.max);
      const def = defs.get(index);
      const names = new Map<number, string>();
      for (const r of excellent) {
        if (r.min <= index && index <= r.max && !names.has(r.bit)) {
          names.set(r.bit, EXCELLENT_LABELS[r.name] ?? r.name);
        }
      }
      let mask = 0;
      for (const r of rows) mask |= r.excellent;
      for (const bit of names.keys()) mask |= bit;
      const additional = rows
        .filter((r) => r.additional)
        .map((r) => ({
          optionIndex: r.optionIndex,
          value: r.optionValue || 4,
          excellent: r.excellent,
        }));
      let selectorBits = 0;
      for (const a of additional) {
        if (!names.has(a.excellent)) selectorBits |= a.excellent;
      }
      const rules: ItemRules = {
        skill: rows.some((r) => r.skill) || (def?.skill ?? 0) > 0,
        luck: rows.some((r) => r.luck),
        additional,
        selectorBits,
        excellentMask: mask,
        excellentNames: names,
        set: sets.get(index) ?? null,
      };
      cache.set(index, rules);
      return rules;
    },
  };
}

/** Lee la config del server de `<serverData>/Item`. Item.txt es obligatorio; el resto, si está. */
export function loadCatalog(serverData: string): ItemCatalog {
  const dir = join(serverData, 'Item');
  const read = (name: string) => {
    try {
      return readFileSync(join(dir, name), 'latin1');
    } catch {
      return undefined;
    }
  };
  const item = read('Item.txt');
  if (!item) throw new Error(`No se encontró ${join(dir, 'Item.txt')}`);
  return buildCatalog({
    item,
    option: read('ItemOption.txt'),
    excellent: read('ExcellentOptionRate.txt'),
    setType: read('SetItemType.txt'),
    setOption: read('SetItemOption.txt'),
  });
}
