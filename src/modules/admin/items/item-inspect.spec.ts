import { join } from 'node:path';
import {
  decodeItem,
  decodeItems,
  gridPosition,
  INVENTORY_SLOTS,
} from './item-bytes';
import { loadCatalog } from './item-catalog';
import { inspectItem, type ItemLocation } from './item-inspect';

/** La config real del server que está en el repo. */
const catalog = loadCatalog(
  join(__dirname, '..', '..', '..', '..', '..', 'mu-server-config', 'Data'),
);

/** Arma los 16 bytes de un ítem como los guarda el GameServer. */
function dbItem(o: {
  section: number;
  number: number;
  level?: number;
  dur?: number;
  skill?: boolean;
  luck?: boolean;
  option?: number;
  exc?: number;
  set?: number;
  serial?: number;
}) {
  const index = o.section * 32 + o.number;
  const option = o.option ?? 0;
  const serial = o.serial ?? 0x1234;
  const b = new Uint8Array(16).fill(0);
  b[0] = index & 0xff;
  b[1] =
    ((o.level ?? 0) << 3) |
    (o.skill ? 0x80 : 0) |
    (o.luck ? 0x04 : 0) |
    (option & 3);
  b[2] = o.dur ?? 20;
  b[3] = (serial >>> 24) & 0xff;
  b[4] = (serial >>> 16) & 0xff;
  b[5] = (serial >>> 8) & 0xff;
  b[6] = serial & 0xff;
  b[7] = (index & 0x100 ? 0x80 : 0) | (option > 3 ? 0x40 : 0) | (o.exc ?? 0);
  b[8] = o.set ?? 0;
  return b;
}

const view = (
  bytes: Uint8Array,
  area: 'equipment' | 'bag' | 'warehouse' = 'bag',
  slot = 12,
  others: ItemLocation[] = [],
  serialCounter = 0,
) => {
  const raw = decodeItem(bytes, 0)!;
  return inspectItem({ ...raw, slot }, area, catalog, others, serialCounter);
};

describe('item-bytes', () => {
  it('decodifica un ítem real del seed (Wings of Angel +0 de PRO_ADM)', () => {
    const raw = decodeItem(
      Buffer.from('8100c80005e97b8000004377130e520b', 'hex'),
      0,
    )!;
    expect(raw).toMatchObject({
      index: 12 * 32 + 1,
      section: 12,
      number: 1,
      level: 0,
      durability: 200,
      serial: 0x0005e97b,
    });
  });

  it('el casillero 0xFF.. vacío no es un ítem', () => {
    const buf = new Uint8Array(INVENTORY_SLOTS * 16).fill(0xff);
    buf.set(dbItem({ section: 0, number: 1 }), 16 * 20);
    expect(decodeItems(buf, INVENTORY_SLOTS).map((i) => i.slot)).toEqual([20]);
  });

  it('ubica la bolsa y el baúl en grillas de 8 columnas', () => {
    expect(gridPosition('bag', 12)).toEqual({ x: 0, y: 0 });
    expect(gridPosition('bag', 29)).toEqual({ x: 1, y: 2 });
    expect(gridPosition('warehouse', 119)).toEqual({ x: 7, y: 14 });
  });
});

describe('inspectItem', () => {
  it('un arma excelente normal no tiene alertas', () => {
    const v = view(
      dbItem({
        section: 0,
        number: 5,
        level: 9,
        skill: true,
        luck: true,
        option: 3,
        exc: 0b101,
      }),
    );
    expect(v.name).toBe('Blade');
    expect(v.issues).toEqual([]);
    expect(v.optionText).toBe('Daño +12');
    expect(v.excellent).toHaveLength(2);
    expect(v.serial).toBe('00001234');
  });

  it('marca excelente en un jewel', () => {
    const v = view(dbItem({ section: 14, number: 13, exc: 1 }));
    expect(v.issues.map((i) => i.level)).toContain('danger');
  });

  it('marca suerte y opción en un ítem que no las admite', () => {
    const v = view(dbItem({ section: 14, number: 13, luck: true, option: 1 }));
    expect(v.issues.filter((i) => i.level === 'danger')).toHaveLength(2);
  });

  it('acepta +13 y marca niveles por encima', () => {
    expect(view(dbItem({ section: 0, number: 5, level: 13 })).issues).toEqual(
      [],
    );
    const v = view(dbItem({ section: 0, number: 5, level: 15 }));
    expect(v.issues[0].text).toMatch(/\+15/);
  });

  it('marca un ítem que no existe', () => {
    const v = view(dbItem({ section: 15, number: 30 }));
    expect(v.issues[0].text).toMatch(/no existe/);
  });

  it('nombra el ancient y marca uno inválido', () => {
    expect(
      view(dbItem({ section: 0, number: 2, set: 1 | (2 << 2) })).ancient,
    ).toMatch(/\+10/);
    expect(
      view(dbItem({ section: 0, number: 2, set: 2 })).issues[0].text,
    ).toMatch(/ancient/i);
  });

  it('avisa el serial repetido con dónde más está', () => {
    const other: ItemLocation = {
      owner: 'Otro',
      account: 'cuenta2',
      area: 'bag',
      slot: 30,
      index: 5,
    };
    const v = view(dbItem({ section: 0, number: 5 }), 'bag', 12, [other]);
    expect(v.issues[0]).toMatchObject({ level: 'danger' });
    expect(v.issues[0].text).toMatch(/inventario de Otro \(cuenta cuenta2\)/);
  });

  it('avisa un ítem equipado en el casillero equivocado', () => {
    const helm = dbItem({ section: 7, number: 1 });
    expect(view(helm, 'equipment', 2).issues).toEqual([]);
    expect(view(helm, 'equipment', 6).issues[0].level).toBe('warn');
  });

  it('los ítems sin serial se informan sin alarma', () => {
    const v = view(dbItem({ section: 0, number: 5, serial: 0 }));
    expect(v.serial).toBeNull();
    expect(v.issues).toEqual([expect.objectContaining({ level: 'info' })]);
  });

  it('las alas 2 usan sus opciones propias sin falsos positivos', () => {
    const v = view(
      dbItem({ section: 12, number: 4, luck: true, option: 2, exc: 1 | 32 }),
    );
    expect(v.issues).toEqual([]);
    // En Wings of Soul el bit 32 elige "Daño mágico" en vez de "Recupera vida": no es un excelente.
    expect(v.excellent).toHaveLength(1);
    expect(v.optionText).toBe('Daño mágico +8');
    const plain = view(dbItem({ section: 12, number: 4, option: 2 }));
    expect(plain.optionText).toBe('Recupera vida 2%');
  });

  it('marca un serial mayor que el contador del server', () => {
    const item = dbItem({ section: 0, number: 0, serial: 814_787 });
    const v = view(item, 'bag', 12, [], 814_786);
    expect(v.issues).toHaveLength(1);
    expect(v.issues[0].level).toBe('danger');
    expect(v.issues[0].text).toContain('no lo generó el juego');
    expect(v.serialNumber).toBe(814_787);
  });

  it('acepta seriales hasta el contador y no chequea sin contador', () => {
    const item = dbItem({ section: 0, number: 0, serial: 814_786 });
    expect(view(item, 'bag', 12, [], 814_786).issues).toEqual([]);
    const high = dbItem({ section: 0, number: 0, serial: 999_999 });
    expect(view(high, 'bag', 12, [], 0).issues).toEqual([]);
  });
});
