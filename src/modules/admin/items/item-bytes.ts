/**
 * Ítems tal como los guarda el GameServer 0.99B en la base (DbVersion 3): 16 bytes por ítem,
 * 0xFF en el byte 0 = casillero vacío.
 *
 *   [0]   índice (8 bits bajos)
 *   [1]   nivel << 3 | skill 0x80 | suerte 0x04 | opción adicional & 3
 *   [2]   durabilidad
 *   [3-6] serial (big endian)
 *   [7]   bit 8 del índice 0x80 | opción adicional > 3 0x40 | excelentes & 0x3F
 *   [8]   ancient (set)
 *   [9-15] sin uso en 0.99B (pueden traer basura)
 *
 * El índice es sección * 32 + número (Item.txt).
 */

export const DB_ITEM_SIZE = 16;
export const INVENTORY_WEAR = 12;
export const INVENTORY_BAG_END = 76;
export const INVENTORY_SLOTS = 108;
export const GRID_WIDTH = 8;
export const WAREHOUSE_SLOTS = 120;

export interface RawItem {
  /** Casillero dentro del bloque (0-107 en el inventario, 0-119 en el baúl). */
  slot: number;
  index: number;
  section: number;
  number: number;
  level: number;
  durability: number;
  skill: boolean;
  luck: boolean;
  /** Opción adicional 0-7 (se muestra multiplicada según el ítem). */
  option: number;
  excellentBits: number;
  setOption: number;
  /** 0 = sin serial (ítems creados por GM o que no llevan serial). */
  serial: number;
  /** Los 10 bytes que usa el server, en hexa, para soporte. */
  hex: string;
}

export function decodeItem(buf: Uint8Array, slot: number): RawItem | null {
  const o = slot * DB_ITEM_SIZE;
  if (o + 10 > buf.length) return null;
  // Igual que el server: índice 511 (0xFF + bit alto) es "vacío".
  if (buf[o] === 0xff && (buf[o + 7] & 0x80) !== 0) return null;
  const index = buf[o] | ((buf[o + 7] & 0x80) << 1);
  return {
    slot,
    index,
    section: index >> 5,
    number: index & 31,
    level: (buf[o + 1] >> 3) & 0x0f,
    durability: buf[o + 2],
    skill: (buf[o + 1] & 0x80) !== 0,
    luck: (buf[o + 1] & 0x04) !== 0,
    option: (buf[o + 1] & 3) | (buf[o + 7] & 0x40 ? 4 : 0),
    excellentBits: buf[o + 7] & 0x3f,
    setOption: buf[o + 8],
    serial:
      ((buf[o + 3] << 24) |
        (buf[o + 4] << 16) |
        (buf[o + 5] << 8) |
        buf[o + 6]) >>>
      0,
    hex: Buffer.from(buf.subarray(o, o + 10)).toString('hex'),
  };
}

export function decodeItems(
  buf: Uint8Array | null | undefined,
  slots: number,
): RawItem[] {
  if (!buf) return [];
  const out: RawItem[] = [];
  for (let s = 0; s < slots; s++) {
    const item = decodeItem(buf, s);
    if (item) out.push(item);
  }
  return out;
}

export const serialHex = (serial: number) =>
  serial.toString(16).toUpperCase().padStart(8, '0');

/** Zona del inventario según el casillero. */
export type InventoryArea = 'equipment' | 'bag' | 'shop';

export function inventoryArea(slot: number): InventoryArea {
  if (slot < INVENTORY_WEAR) return 'equipment';
  return slot < INVENTORY_BAG_END ? 'bag' : 'shop';
}

/** Posición (x, y) en la grilla de 8 columnas de su zona; el equipo no tiene grilla. */
export function gridPosition(area: InventoryArea | 'warehouse', slot: number) {
  const base =
    area === 'bag' ? INVENTORY_WEAR : area === 'shop' ? INVENTORY_BAG_END : 0;
  const i = slot - base;
  return { x: i % GRID_WIDTH, y: Math.floor(i / GRID_WIDTH) };
}

export const EQUIPMENT_SLOT_NAMES = [
  'Mano derecha',
  'Mano izquierda',
  'Casco',
  'Armadura',
  'Pantalones',
  'Guantes',
  'Botas',
  'Alas',
  'Mascota',
  'Colgante',
  'Anillo 1',
  'Anillo 2',
];
