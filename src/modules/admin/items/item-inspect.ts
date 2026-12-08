import {
  additionalText,
  pickAdditional,
  type ItemCatalog,
} from './item-catalog';
import {
  EQUIPMENT_SLOT_NAMES,
  gridPosition,
  serialHex,
  type InventoryArea,
  type RawItem,
} from './item-bytes';

/** Máximo nivel de ítem del server (hay +12/+13 en jugadores reales; el byte admite hasta 15). */
export const MAX_ITEM_LEVEL = 13;

export type ItemArea = InventoryArea | 'warehouse';
export type IssueLevel = 'danger' | 'warn' | 'info';

export interface ItemIssue {
  level: IssueLevel;
  text: string;
}

/** Dónde está un ítem en la base (para cruzar seriales). */
export interface ItemLocation {
  /** Personaje o, en baúles, la cuenta. */
  owner: string;
  account: string;
  area: ItemArea;
  /** Número de baúl extra (ExtWarehouse); undefined = baúl principal o inventario. */
  vault?: number;
  slot: number;
  index: number;
}

export interface ItemView {
  slot: number;
  area: ItemArea;
  /** Nombre del casillero de equipo (solo área equipment). */
  slotName?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  index: number;
  section: number;
  number: number;
  name: string;
  level: number;
  durability: number;
  skill: boolean;
  luck: boolean;
  option: number;
  /** "+12" de daño, "1%" de recuperación, etc. Vacío si no tiene. */
  optionText: string;
  excellentBits: number;
  excellent: string[];
  setOption: number;
  ancient: string | null;
  serial: string | null;
  /** Serial como número (orden de creación: más bajo = más viejo). null si no tiene. */
  serialNumber: number | null;
  hex: string;
  issues: ItemIssue[];
}

const AREA_TEXT: Record<ItemArea, string> = {
  equipment: 'equipado',
  bag: 'inventario',
  shop: 'tienda personal',
  warehouse: 'baúl',
};

export function describeLocation(l: ItemLocation) {
  if (l.area === 'warehouse') {
    return `baúl${l.vault ? ` extra ${l.vault}` : ''} de la cuenta ${l.account}`;
  }
  return `${AREA_TEXT[l.area]} de ${l.owner} (cuenta ${l.account})`;
}

/** Equipado en un casillero que no le corresponde (manos y anillos admiten los dos lados). */
function wrongSlot(itemSlot: number, slot: number) {
  if (itemSlot < 0) return true;
  if (slot <= 1) return itemSlot > 1;
  if (slot >= 10) return itemSlot !== 10 && itemSlot !== 11;
  return itemSlot !== slot;
}

/**
 * Arma la vista de un ítem con sus alertas.
 * `sameSerial` son los OTROS lugares de la base donde aparece el mismo serial.
 * `serialCounter` es GameServerInfo.ItemCount: WZ_GetItemSerial le suma 1 y le da ese valor al ítem,
 * así que ningún serial del server puede ser mayor (0 o ausente = no se chequea).
 */
export function inspectItem(
  raw: RawItem,
  area: ItemArea,
  catalog: ItemCatalog,
  sameSerial: ItemLocation[] = [],
  serialCounter = 0,
): ItemView {
  const def = catalog.def(raw.index);
  const rules = catalog.rules(raw.index);
  const issues: ItemIssue[] = [];
  const pos =
    area === 'equipment' ? { x: 0, y: 0 } : gridPosition(area, raw.slot);

  if (!def) {
    issues.push({
      level: 'danger',
      text: `El ítem ${raw.section},${raw.number} no existe en Item.txt`,
    });
  }
  if (sameSerial.length) {
    issues.push({
      level: 'danger',
      text: `Serial repetido (posible dupeo). También en: ${sameSerial.map(describeLocation).join('; ')}`,
    });
  }
  if (
    serialCounter > 0 &&
    raw.serial > serialCounter &&
    raw.serial !== 0xffffffff
  ) {
    issues.push({
      level: 'danger',
      text: `Serial ${serialHex(raw.serial)} mayor que el último que dio el server (${serialHex(serialCounter)}): no lo generó el juego, fue creado o editado por fuera`,
    });
  }
  if (raw.level > MAX_ITEM_LEVEL) {
    issues.push({
      level: 'danger',
      text: `Nivel +${raw.level}: el máximo del juego es +${MAX_ITEM_LEVEL}`,
    });
  }
  const badExc = raw.excellentBits & ~rules.excellentMask;
  if (def && badExc) {
    issues.push({
      level: 'danger',
      text: rules.excellentMask
        ? `Tiene opciones excelentes que este ítem no admite (bits ${badExc})`
        : 'Es excelente, pero este ítem no puede serlo',
    });
  }
  if (def && raw.luck && !rules.luck)
    issues.push({
      level: 'danger',
      text: 'Tiene suerte, pero este ítem no la admite',
    });
  if (def && raw.skill && !rules.skill)
    issues.push({
      level: 'danger',
      text: 'Tiene skill, pero este ítem no la admite',
    });
  if (def && raw.option > 0 && !pickAdditional(rules, raw.excellentBits)) {
    issues.push({
      level: 'danger',
      text: 'Tiene opción adicional, pero este ítem no la admite',
    });
  }

  const setType = raw.setOption & 3;
  let ancient: string | null = null;
  if (setType) {
    const setId =
      setType === 1
        ? rules.set?.option1
        : setType === 2
          ? rules.set?.option2
          : 0;
    if (!setId) {
      issues.push({
        level: 'danger',
        text: 'Es ancient, pero este ítem no tiene ese set',
      });
      ancient = 'Ancient inválido';
    } else {
      const bonus = (raw.setOption >> 2) & 3;
      ancient = `${catalog.setName(setId) ?? `Set ${setId}`}${bonus ? ` (+${bonus * 5} stamina)` : ''}`;
    }
  }

  if (area === 'equipment' && def && wrongSlot(def.slot, raw.slot)) {
    issues.push({
      level: 'warn',
      text: `Equipado en "${EQUIPMENT_SLOT_NAMES[raw.slot]}", que no le corresponde`,
    });
  }
  if (raw.serial === 0 && def?.haveSerial) {
    issues.push({
      level: 'info',
      text: 'Sin serial: lo creó un GM, un comando o un evento',
    });
  }

  const excellent: string[] = [];
  for (let bit = 1; bit <= 32; bit <<= 1) {
    if (raw.excellentBits & bit & ~rules.selectorBits)
      excellent.push(rules.excellentNames.get(bit) ?? `Excelente (bit ${bit})`);
  }
  const additional = raw.option
    ? pickAdditional(rules, raw.excellentBits)
    : undefined;

  return {
    slot: raw.slot,
    area,
    slotName: area === 'equipment' ? EQUIPMENT_SLOT_NAMES[raw.slot] : undefined,
    x: pos.x,
    y: pos.y,
    width: def?.width ?? 1,
    height: def?.height ?? 1,
    index: raw.index,
    section: raw.section,
    number: raw.number,
    name: def?.name ?? `Desconocido (${raw.section},${raw.number})`,
    level: raw.level,
    durability: raw.durability,
    skill: raw.skill,
    luck: raw.luck,
    option: raw.option,
    optionText: additional ? additionalText(additional, raw.option) : '',
    excellentBits: raw.excellentBits,
    excellent,
    setOption: raw.setOption,
    ancient,
    serial: raw.serial ? serialHex(raw.serial) : null,
    serialNumber: raw.serial ? raw.serial : null,
    hex: raw.hex,
    issues,
  };
}
