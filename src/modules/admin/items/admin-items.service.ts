import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { gameStaticDirsFromEnv } from '../../game/setup-game-static';
import { classNameOf } from '../../account/game-rules';
import { loadCatalog, type ItemCatalog } from './item-catalog';
import {
  decodeItems,
  inventoryArea,
  INVENTORY_SLOTS,
  WAREHOUSE_SLOTS,
  type RawItem,
} from './item-bytes';
import {
  inspectItem,
  type ItemArea,
  type ItemLocation,
  type ItemView,
} from './item-inspect';

interface ExtWarehouseRow {
  AccountID: string;
  Number: number | null;
  Items: Uint8Array | null;
}

/** Recorre un bloque de ítems de la base y anota dónde está cada uno. */
function locate(
  items: RawItem[],
  owner: string,
  account: string,
  warehouse: boolean,
  vault?: number,
): { raw: RawItem; loc: ItemLocation }[] {
  return items.map((raw) => ({
    raw,
    loc: {
      owner,
      account,
      area: warehouse ? 'warehouse' : inventoryArea(raw.slot),
      vault,
      slot: raw.slot,
      index: raw.index,
    },
  }));
}

const sameLocation = (a: ItemLocation, b: ItemLocation) =>
  a.owner === b.owner &&
  a.account === b.account &&
  a.area === b.area &&
  a.vault === b.vault &&
  a.slot === b.slot;

/**
 * Inventario y baúles de un personaje para el panel admin, con alertas de ítems trucheados.
 *
 * Lee lo que guardó el GameServer: si el personaje está online, puede estar unos minutos atrás.
 */
@Injectable()
export class AdminItemsService {
  private readonly logger = new Logger(AdminItemsService.name);
  private catalog: ItemCatalog | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private getCatalog() {
    if (!this.catalog) {
      try {
        this.catalog = loadCatalog(
          gameStaticDirsFromEnv(process.env).serverData,
        );
      } catch (error) {
        this.logger.error(error);
        throw new ServiceUnavailableException(
          'No se pudo leer Item.txt de la config del server',
        );
      }
    }
    return this.catalog;
  }

  private async extWarehouses(account?: string): Promise<ExtWarehouseRow[]> {
    try {
      return account
        ? await this.prisma.$queryRaw<
            ExtWarehouseRow[]
          >`SELECT AccountID, Number, Items FROM dbo.ExtWarehouse WHERE AccountID = ${account}`
        : await this.prisma.$queryRaw<
            ExtWarehouseRow[]
          >`SELECT AccountID, Number, Items FROM dbo.ExtWarehouse`;
    } catch {
      return []; // la tabla es opcional
    }
  }

  /** Último serial que dio el server (GameServerInfo.ItemCount); 0 si no se puede leer. */
  private async serialCounter() {
    try {
      const r = await this.prisma.gameServerInfo.aggregate({
        _max: { ItemCount: true },
      });
      return Math.max(0, r._max.ItemCount ?? 0);
    } catch {
      return 0;
    }
  }

  /** Serial → todos los lugares de la base donde aparece (sin los ítems con serial 0). */
  private async serialIndex() {
    const [characters, warehouses, ext] = await Promise.all([
      this.prisma.character.findMany({
        select: { Name: true, AccountID: true, Inventory: true },
      }),
      this.prisma.warehouse.findMany({
        select: { AccountID: true, Items: true },
      }),
      this.extWarehouses(),
    ]);
    const index = new Map<number, ItemLocation[]>();
    const add = (entries: { raw: RawItem; loc: ItemLocation }[]) => {
      for (const { raw, loc } of entries) {
        if (raw.serial === 0 || raw.serial === 0xffffffff) continue;
        const list = index.get(raw.serial);
        if (list) list.push(loc);
        else index.set(raw.serial, [loc]);
      }
    };
    for (const c of characters)
      add(
        locate(
          decodeItems(c.Inventory, INVENTORY_SLOTS),
          c.Name,
          c.AccountID,
          false,
        ),
      );
    for (const w of warehouses)
      add(
        locate(
          decodeItems(w.Items, WAREHOUSE_SLOTS),
          w.AccountID,
          w.AccountID,
          true,
        ),
      );
    for (const e of ext) {
      add(
        locate(
          decodeItems(e.Items, WAREHOUSE_SLOTS),
          e.AccountID,
          e.AccountID,
          true,
          e.Number ?? 0,
        ),
      );
    }
    return index;
  }

  async characterItems(name: string) {
    const catalog = this.getCatalog();
    const c = await this.prisma.character.findUnique({
      where: { Name: name },
      select: {
        Name: true,
        AccountID: true,
        Class: true,
        cLevel: true,
        Inventory: true,
        Money: true,
        Strength: true,
        Dexterity: true,
        Vitality: true,
        Energy: true,
        Leadership: true,
      },
    });
    if (!c) throw new NotFoundException(`El personaje "${name}" no existe`);

    const [warehouse, ext, serials, stat] = await Promise.all([
      this.prisma.warehouse.findUnique({
        where: { AccountID: c.AccountID },
        select: { Items: true, Money: true },
      }),
      this.extWarehouses(c.AccountID),
      this.serialIndex(),
      this.prisma.mEMB_STAT.findUnique({
        where: { memb___id: c.AccountID },
        select: { ConnectStat: true },
      }),
    ]);

    // Después de leer los ítems: un ítem creado mientras tanto ya tiene su serial contado.
    const serialCounter = await this.serialCounter();

    const view = (entries: { raw: RawItem; loc: ItemLocation }[]): ItemView[] =>
      entries.map(({ raw, loc }) => {
        const others = raw.serial
          ? (serials.get(raw.serial) ?? []).filter((l) => !sameLocation(l, loc))
          : [];
        return inspectItem(raw, loc.area, catalog, others, serialCounter);
      });

    const inventory = view(
      locate(
        decodeItems(c.Inventory, INVENTORY_SLOTS),
        c.Name,
        c.AccountID,
        false,
      ),
    );
    const byArea = (area: ItemArea) => inventory.filter((i) => i.area === area);
    const vaults = [
      {
        number: 0,
        money: warehouse?.Money ?? 0,
        items: view(
          locate(
            decodeItems(warehouse?.Items, WAREHOUSE_SLOTS),
            c.AccountID,
            c.AccountID,
            true,
          ),
        ),
      },
      ...ext
        .sort((a, b) => (a.Number ?? 0) - (b.Number ?? 0))
        .map((e) => ({
          number: e.Number ?? 0,
          money: null,
          items: view(
            locate(
              decodeItems(e.Items, WAREHOUSE_SLOTS),
              c.AccountID,
              c.AccountID,
              true,
              e.Number ?? 0,
            ),
          ),
        })),
    ];

    const all = [...inventory, ...vaults.flatMap((v) => v.items)];
    const count = (level: string) =>
      all.filter((i) => i.issues.some((x) => x.level === level)).length;
    return {
      character: {
        name: c.Name,
        account: c.AccountID,
        classCode: c.Class ?? 0,
        className: classNameOf(c.Class),
        level: c.cLevel ?? 1,
        money: c.Money ?? 0,
        online: stat?.ConnectStat === 1,
        // Para el tooltip del visor 3D (requisitos en rojo, como en el juego).
        stats: {
          str: c.Strength ?? 0,
          agi: c.Dexterity ?? 0,
          vit: c.Vitality ?? 0,
          ene: c.Energy ?? 0,
          cmd: c.Leadership ?? 0,
        },
      },
      equipment: byArea('equipment'),
      bag: byArea('bag'),
      shop: byArea('shop'),
      vaults,
      summary: {
        items: all.length,
        danger: count('danger'),
        serialCounter,
        warn: count('warn'),
      },
    };
  }
}
