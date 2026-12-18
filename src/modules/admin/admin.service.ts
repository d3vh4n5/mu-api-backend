import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ADMIN_CONTROL_CODES } from '../../common/guards/admin.guard';
import {
  baseClassOf,
  CLASS_CODES,
  classNameOf,
  effectiveAccountLevel,
  LEVEL_RULES,
  mapNameOf,
  MAX_LEVEL,
  MAX_MONEY,
} from '../account/game-rules';
import type { AuditFilters } from './dto/admin.dto';
import { EditCharacterDto, SetVipDto } from './dto/admin.dto';
import type { Prisma } from '../../../generated/prisma/client.js';
import {
  AdminActor,
  AuditEntry,
  writeAdminAudit,
} from '../../common/audit/admin-audit';

import { UserService } from '../user/user.service';
import { UNVERIFIED_BLOCK_CODE } from '../user/user.repository';
import { BenefitsService } from '../benefits/benefits.service';
import { serverNow } from '../benefits/server-clock';
import { clientKind, webClientIps } from '../play/web-client';

export type { AdminActor } from '../../common/audit/admin-audit';

const CHARACTER_BANNED = 1;
const CHARACTER_GM = 32;
const CHARACTER_NORMAL = 0;

const CHARACTER_EDIT_SELECT = {
  Name: true,
  AccountID: true,
  Class: true,
  cLevel: true,
  LevelUpPoint: true,
  Strength: true,
  Dexterity: true,
  Vitality: true,
  Energy: true,
  Leadership: true,
  ResetCount: true,
  MasterResetCount: true,
  Money: true,
} as const;

type CharacterEditRow = {
  Name: string;
  AccountID: string;
  Class: number | null;
  cLevel: number | null;
  LevelUpPoint: number | null;
  Strength: number | null;
  Dexterity: number | null;
  Vitality: number | null;
  Energy: number | null;
  Leadership: number | null;
  ResetCount: number;
  MasterResetCount: number;
  Money: number | null;
};

type EditableFields = {
  level: number;
  freePoints: number;
  strength: number;
  dexterity: number;
  vitality: number;
  energy: number;
  leadership: number;
  resets: number;
  masterResets: number;
  money: number;
};

const EDIT_LABELS: Record<keyof EditableFields, string> = {
  level: 'nivel',
  freePoints: 'puntos libres',
  strength: 'fuerza',
  dexterity: 'agilidad',
  vitality: 'vitalidad',
  energy: 'energía',
  leadership: 'command',
  resets: 'resets',
  masterResets: 'master resets',
  money: 'zen',
};

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly benefitsService: BenefitsService,
    private readonly userService: UserService,
  ) {}

  // ---------------------------------------------------------------- lectura

  async search(q: string) {
    const term = q.trim();
    const [accounts, characters] = await Promise.all([
      this.prisma.mEMB_INFO.findMany({
        where: {
          OR: [
            { memb___id: { contains: term } },
            { mail_addr: { contains: term } },
            { memb_name: { contains: term } },
          ],
        },
        select: {
          memb___id: true,
          memb_name: true,
          mail_addr: true,
          ctl1_code: true,
          bloc_code: true,
          AccountLevel: true,
          AccountExpireDate: true,
        },
        take: 20,
        orderBy: { memb___id: 'asc' },
      }),
      this.prisma.character.findMany({
        where: { Name: { contains: term } },
        select: {
          Name: true,
          AccountID: true,
          Class: true,
          cLevel: true,
          ResetCount: true,
          CtlCode: true,
        },
        take: 20,
        orderBy: { Name: 'asc' },
      }),
    ]);

    return {
      accounts: accounts.map((a) => ({
        username: a.memb___id,
        name: a.memb_name,
        email: a.mail_addr ?? '',
        status: this.accountStatus(a.ctl1_code),
        emailVerified: a.bloc_code !== UNVERIFIED_BLOCK_CODE,
        accountLevel: effectiveAccountLevel(
          a.AccountLevel,
          a.AccountExpireDate,
        ),
      })),
      characters: characters.map((c) => ({
        name: c.Name,
        account: c.AccountID,
        className: classNameOf(c.Class),
        level: c.cLevel ?? 1,
        resets: c.ResetCount ?? 0,
        status: this.characterStatus(c.CtlCode),
      })),
    };
  }

  async accountDetail(username: string) {
    const account = await this.findAccount(username);
    const [stat, characters, slots, audit, benefits, member] =
      await Promise.all([
        this.prisma.mEMB_STAT.findUnique({ where: { memb___id: username } }),
        this.prisma.character.findMany({
          where: { AccountID: username },
          select: {
            Name: true,
            Class: true,
            cLevel: true,
            ResetCount: true,
            CtlCode: true,
            Money: true,
            MapNumber: true,
            MapPosX: true,
            MapPosY: true,
            PkLevel: true,
            PkCount: true,
            LevelUpPoint: true,
          },
        }),
        this.prisma.accountCharacter.findUnique({ where: { Id: username } }),
        this.auditFor(username),
        this.benefitsService.logsFor(username),
        this.prisma.adminMember.findUnique({
          where: { AccountId: account.memb___id },
          select: { Role: { select: { Id: true, Name: true, IsOwner: true } } },
        }),
      ]);

    return {
      panelRole: member
        ? {
            id: member.Role.Id,
            name: member.Role.Name,
            isOwner: member.Role.IsOwner,
          }
        : null,
      account: {
        username: account.memb___id,
        name: account.memb_name,
        email: account.mail_addr ?? '',
        status: this.accountStatus(account.ctl1_code),
        controlCode: account.ctl1_code,
        emailVerified: account.bloc_code !== UNVERIFIED_BLOCK_CODE,
        storedAccountLevel: account.AccountLevel,
        accountLevel: effectiveAccountLevel(
          account.AccountLevel,
          account.AccountExpireDate,
        ),
        vipExpiresAt: account.AccountExpireDate,
        createdAt: account.appl_days,
      },
      connection: {
        online: stat?.ConnectStat === 1,
        server: stat?.ServerName ?? null,
        ip: stat?.IP ?? null,
        lastConnect: stat?.ConnectTM ?? null,
        lastDisconnect: stat?.DisConnectTM ?? null,
        currentCharacter:
          stat?.ConnectStat === 1 ? (slots?.GameIDC ?? null) : null,
        onlineHours: stat?.OnlineHours ?? 0,
      },
      characters: characters.map((c) => ({
        name: c.Name,
        className: classNameOf(c.Class),
        level: c.cLevel ?? 1,
        resets: c.ResetCount ?? 0,
        status: this.characterStatus(c.CtlCode),
        money: c.Money ?? 0,
        freePoints: c.LevelUpPoint ?? 0,
        pk: { level: c.PkLevel ?? 3, count: c.PkCount ?? 0 },
        map: {
          name: mapNameOf(c.MapNumber),
          x: c.MapPosX ?? 0,
          y: c.MapPosY ?? 0,
        },
      })),
      audit,
      /** VIP y puntos recibidos por bienvenida o promos (fechas en hora del servidor). */
      benefits,
    };
  }

  async online() {
    const stats = await this.prisma.mEMB_STAT.findMany({
      where: { ConnectStat: 1 },
      orderBy: { ConnectTM: 'desc' },
      take: 500,
    });
    const slots = await this.prisma.accountCharacter.findMany({
      where: { Id: { in: stats.map((s) => s.memb___id) } },
      select: { Id: true, GameIDC: true },
    });
    const current = new Map(slots.map((s) => [s.Id, s.GameIDC]));

    const webIps = webClientIps();
    return stats.map((s) => {
      const client = clientKind(s.IP, webIps);
      return {
        username: s.memb___id,
        character: current.get(s.memb___id) ?? null,
        server: s.ServerName,
        // Los del cliente web llegan todos con la IP del puente: no sirve mostrarla.
        ip: client === 'web' ? null : s.IP,
        client,
        since: s.ConnectTM,
      };
    });
  }

  /** Auditoría filtrada y paginada, de lo más nuevo a lo más viejo. */
  async audit(filters: AuditFilters = {}, limit = 50, offset = 0) {
    const where = auditWhere(filters);
    // Los comandos del juego (Action 'game.*') se importan del log con su hora
    // original y llegan tarde: ordenar por fecha, no por Id.
    const [items, total] = await Promise.all([
      this.prisma.adminAuditLog.findMany({
        where,
        orderBy: [{ CreatedAt: 'desc' }, { Id: 'desc' }],
        skip: Math.max(offset, 0),
        take: Math.min(Math.max(limit, 1), 200),
      }),
      this.prisma.adminAuditLog.count({ where }),
    ]);
    return { items, total };
  }

  // ---------------------------------------------------------------- cuentas

  async banAccount(actor: AdminActor, username: string, reason: string) {
    const account = await this.findAccount(username);
    if (username === actor.username) {
      throw new BadRequestException('No podés banear tu propia cuenta');
    }
    const member = await this.prisma.adminMember.findUnique({
      where: { AccountId: username },
    });
    if (member || ADMIN_CONTROL_CODES.includes(account.ctl1_code)) {
      throw new ForbiddenException(
        'No se puede banear una cuenta de administrador',
      );
    }
    if (account.ctl1_code === '1') {
      throw new BadRequestException('La cuenta ya está baneada');
    }

    await this.prisma.mEMB_INFO.updateMany({
      where: { memb___id: username },
      data: { ctl1_code: '1' },
    });
    await this.log(actor, {
      action: 'account.ban',
      targetType: 'account',
      target: username,
      reason,
      details: { previousCode: account.ctl1_code },
    });

    const online = await this.isOnline(username);
    return {
      message: online
        ? `Cuenta ${username} baneada. Está conectada: el ban se aplica al próximo ingreso.`
        : `Cuenta ${username} baneada`,
    };
  }

  async unbanAccount(actor: AdminActor, username: string, reason?: string) {
    const account = await this.findAccount(username);
    if (account.ctl1_code !== '1') {
      throw new BadRequestException('La cuenta no está baneada');
    }

    await this.prisma.mEMB_INFO.updateMany({
      where: { memb___id: username },
      data: { ctl1_code: '0' },
    });
    await this.log(actor, {
      action: 'account.unban',
      targetType: 'account',
      target: username,
      reason,
    });
    return { message: `Cuenta ${username} desbaneada` };
  }

  /**
   * Verificar el email a mano (el jugador no recibe el mail): desbloquea el
   * juego y da el VIP de bienvenida, igual que el link.
   */
  async verifyAccountEmail(
    actor: AdminActor,
    username: string,
    reason?: string,
  ) {
    const account = await this.findAccount(username);
    if (account.bloc_code !== UNVERIFIED_BLOCK_CODE) {
      throw new BadRequestException('La cuenta ya tiene el correo verificado');
    }
    await this.userService.verifyEmail(account.memb_guid, account.memb___id);
    await this.log(actor, {
      action: 'account.verify_email',
      targetType: 'account',
      target: username,
      reason,
      details: { email: account.mail_addr },
    });
    return {
      message: `Correo de ${username} verificado: ya puede entrar al juego`,
    };
  }

  /** Cuentas con nivel VIP guardado (> 0), vigentes y/o vencidas. */
  async vips(status: 'active' | 'expired' | 'all' = 'all') {
    const now = new Date();
    const accounts = await this.prisma.mEMB_INFO.findMany({
      where: {
        AccountLevel: { gt: 0 },
        ...(status === 'active' ? { AccountExpireDate: { gt: now } } : {}),
        ...(status === 'expired' ? { AccountExpireDate: { lte: now } } : {}),
      },
      select: {
        memb___id: true,
        memb_name: true,
        mail_addr: true,
        ctl1_code: true,
        AccountLevel: true,
        AccountExpireDate: true,
      },
      orderBy: { AccountExpireDate: 'asc' },
      take: 1000,
    });

    const online = new Set(
      (
        await this.prisma.mEMB_STAT.findMany({
          where: {
            ConnectStat: 1,
            memb___id: { in: accounts.map((a) => a.memb___id) },
          },
          select: { memb___id: true },
        })
      ).map((s) => s.memb___id),
    );

    const items = accounts.map((a) => {
      const level = effectiveAccountLevel(
        a.AccountLevel,
        a.AccountExpireDate,
        now,
      );
      return {
        username: a.memb___id,
        name: a.memb_name,
        email: a.mail_addr ?? '',
        status: this.accountStatus(a.ctl1_code),
        storedAccountLevel: a.AccountLevel,
        accountLevel: level,
        expiresAt: a.AccountExpireDate,
        active: level > 0,
        online: online.has(a.memb___id),
      };
    });

    const summary = { total: 0, expired: 0, byLevel: { 1: 0, 2: 0, 3: 0 } };
    for (const item of items) {
      if (item.active) {
        summary.total += 1;
        summary.byLevel[item.accountLevel as 1 | 2 | 3] += 1;
      } else {
        summary.expired += 1;
      }
    }

    return { items, summary, checkedAt: now };
  }

  async setVip(actor: AdminActor, username: string, dto: SetVipDto) {
    const account = await this.findAccount(username);
    if (dto.level > 0 && !dto.days) {
      throw new BadRequestException('Indicá la duración en días');
    }
    const mode = dto.mode ?? 'set';
    if (mode === 'extend' && dto.level === 0) {
      throw new BadRequestException('Para quitar el VIP no se usa "extender"');
    }

    // Hora del SQL Server: la misma con la que el juego vence el VIP
    const serverDate = await serverNow(this.prisma);
    const now = serverDate.getTime();
    const currentLevel = effectiveAccountLevel(
      account.AccountLevel,
      account.AccountExpireDate,
      serverDate,
    );
    // Al extender, si el VIP sigue vigente se suma al vencimiento actual
    const base =
      mode === 'extend' && currentLevel > 0 && account.AccountExpireDate
        ? account.AccountExpireDate.getTime()
        : now;
    const expiresAt =
      dto.level > 0
        ? new Date(base + (dto.days as number) * 24 * 60 * 60 * 1000)
        : new Date(now);

    await this.prisma.mEMB_INFO.updateMany({
      where: { memb___id: username },
      data: { AccountLevel: dto.level, AccountExpireDate: expiresAt },
    });
    await this.log(actor, {
      action: 'account.vip',
      targetType: 'account',
      target: username,
      reason: dto.reason,
      details: {
        from: {
          level: account.AccountLevel,
          expiresAt: account.AccountExpireDate,
        },
        to: { level: dto.level, expiresAt, days: dto.days ?? null, mode },
      },
    });

    const online = await this.isOnline(username);
    const relog = online
      ? ' La cuenta está conectada: el cambio se aplica al volver a ingresar.'
      : '';
    return {
      message:
        (dto.level > 0
          ? `VIP ${dto.level} ${mode === 'extend' && base !== now ? 'extendido' : 'asignado'} a ${username} hasta el ${expiresAt.toLocaleString('es-AR')}.`
          : `Se quitó el VIP a ${username}.`) + relog,
    };
  }

  // ----------------------------------------------------------- personajes

  async banCharacter(actor: AdminActor, name: string, reason: string) {
    const character = await this.findCharacter(name);
    if (character.CtlCode === CHARACTER_BANNED) {
      throw new BadRequestException('El personaje ya está baneado');
    }
    await this.setCharacterCode(
      actor,
      character,
      CHARACTER_BANNED,
      'character.ban',
      reason,
    );
    return { message: `Personaje ${character.Name} baneado` };
  }

  async unbanCharacter(actor: AdminActor, name: string, reason?: string) {
    const character = await this.findCharacter(name);
    if (character.CtlCode !== CHARACTER_BANNED) {
      throw new BadRequestException('El personaje no está baneado');
    }
    await this.setCharacterCode(
      actor,
      character,
      CHARACTER_NORMAL,
      'character.unban',
      reason,
    );
    return { message: `Personaje ${character.Name} desbaneado` };
  }

  async grantGm(actor: AdminActor, name: string, reason?: string) {
    const character = await this.findCharacter(name);
    if (character.CtlCode === CHARACTER_BANNED) {
      throw new BadRequestException(
        'No se puede dar GM a un personaje baneado',
      );
    }
    if (character.CtlCode === CHARACTER_GM) {
      throw new BadRequestException('El personaje ya es GM');
    }
    await this.setCharacterCode(
      actor,
      character,
      CHARACTER_GM,
      'character.gm.grant',
      reason,
    );
    return { message: `${character.Name} ahora es GM` };
  }

  async revokeGm(actor: AdminActor, name: string, reason?: string) {
    const character = await this.findCharacter(name);
    if (character.CtlCode !== CHARACTER_GM) {
      throw new BadRequestException('El personaje no es GM');
    }
    await this.setCharacterCode(
      actor,
      character,
      CHARACTER_NORMAL,
      'character.gm.revoke',
      reason,
    );
    return { message: `${character.Name} ya no es GM` };
  }

  /** Datos editables de un personaje (para el editor del panel). */
  async characterDetail(name: string) {
    const c = await this.prisma.character.findUnique({
      where: { Name: name },
      select: CHARACTER_EDIT_SELECT,
    });
    if (!c) throw new NotFoundException(`El personaje "${name}" no existe`);
    return {
      ...this.characterEditView(c),
      online: await this.isOnline(c.AccountID),
      limits: {
        maxLevel: MAX_LEVEL,
        maxStat: Math.max(...LEVEL_RULES.maxStatPoint),
        maxMoney: MAX_MONEY,
        resetLimit: Math.max(...LEVEL_RULES.resetLimit),
      },
    };
  }

  /**
   * Cambia nivel, puntos, stats, resets o zen directo en la base.
   *
   * Solo con la cuenta desconectada: el GameServer guarda el personaje que
   * tiene en memoria al salir y pisaría cualquier cambio hecho mientras juega.
   */
  async editCharacter(actor: AdminActor, name: string, dto: EditCharacterDto) {
    const c = await this.prisma.character.findUnique({
      where: { Name: name },
      select: CHARACTER_EDIT_SELECT,
    });
    if (!c) throw new NotFoundException(`El personaje "${name}" no existe`);
    if (await this.isOnline(c.AccountID)) {
      throw new BadRequestException(
        `La cuenta ${c.AccountID} está conectada: el juego pisaría los cambios al salir. Desconectala (/disconnect ${c.Name}) y volvé a intentar.`,
      );
    }

    const before = this.characterEditView(c);
    const isDl = baseClassOf(c.Class) === CLASS_CODES.DL;
    if (dto.leadership !== undefined && dto.leadership > 0 && !isDl) {
      throw new BadRequestException('Solo el Dark Lord usa Command');
    }

    const data: Prisma.CharacterUpdateInput = {};
    const changes: Record<string, { from: number; to: number }> = {};
    const fields: [keyof EditableFields, keyof Prisma.CharacterUpdateInput][] =
      [
        ['level', 'cLevel'],
        ['freePoints', 'LevelUpPoint'],
        ['strength', 'Strength'],
        ['dexterity', 'Dexterity'],
        ['vitality', 'Vitality'],
        ['energy', 'Energy'],
        ['leadership', 'Leadership'],
        ['resets', 'ResetCount'],
        ['masterResets', 'MasterResetCount'],
        ['money', 'Money'],
      ];
    for (const [key, column] of fields) {
      const value = dto[key];
      if (value === undefined || value === before[key]) continue;
      (data as Record<string, number>)[column] = value;
      changes[key] = { from: before[key], to: value };
    }

    if (!Object.keys(changes).length) {
      throw new BadRequestException('No hay cambios para guardar');
    }
    // Con otro nivel, la experiencia guardada ya no corresponde: en 0 el
    // GameServer la lleva al mínimo del nivel al cargar el personaje
    // (gObjCalcExperience); si quedara alta, subiría de nivel solo.
    if (changes.level) data.Experience = 0;

    await this.prisma.character.update({ where: { Name: c.Name }, data });
    await this.log(actor, {
      action: 'character.edit',
      targetType: 'character',
      target: c.Name,
      reason: dto.reason,
      details: { account: c.AccountID, changes },
    });

    const list = Object.entries(changes)
      .map(([k, v]) => `${EDIT_LABELS[k as keyof EditableFields]} ${v.to}`)
      .join(', ');
    return { message: `${c.Name} actualizado: ${list}` };
  }

  // ---------------------------------------------------------------- helpers

  private characterEditView(c: CharacterEditRow): EditableFields & {
    name: string;
    account: string;
    className: string;
    isDarkLord: boolean;
  } {
    return {
      name: c.Name,
      account: c.AccountID,
      className: classNameOf(c.Class),
      isDarkLord: baseClassOf(c.Class) === CLASS_CODES.DL,
      level: c.cLevel ?? 1,
      freePoints: c.LevelUpPoint ?? 0,
      strength: c.Strength ?? 0,
      dexterity: c.Dexterity ?? 0,
      vitality: c.Vitality ?? 0,
      energy: c.Energy ?? 0,
      leadership: c.Leadership ?? 0,
      resets: c.ResetCount,
      masterResets: c.MasterResetCount,
      money: c.Money ?? 0,
    };
  }

  private async setCharacterCode(
    actor: AdminActor,
    character: { Name: string; AccountID: string; CtlCode: number | null },
    code: number,
    action: string,
    reason?: string,
  ) {
    await this.prisma.character.update({
      where: { Name: character.Name },
      data: { CtlCode: code },
    });
    await this.log(actor, {
      action,
      targetType: 'character',
      target: character.Name,
      reason,
      details: {
        account: character.AccountID,
        previousCode: character.CtlCode,
        newCode: code,
      },
    });
  }

  private async findAccount(username: string) {
    const account = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: username },
    });
    if (!account)
      throw new NotFoundException(`La cuenta "${username}" no existe`);
    return account;
  }

  private async findCharacter(name: string) {
    const character = await this.prisma.character.findUnique({
      where: { Name: name },
      select: { Name: true, AccountID: true, CtlCode: true },
    });
    if (!character)
      throw new NotFoundException(`El personaje "${name}" no existe`);
    return character;
  }

  private async isOnline(username: string) {
    const stat = await this.prisma.mEMB_STAT.findUnique({
      where: { memb___id: username },
      select: { ConnectStat: true },
    });
    return stat?.ConnectStat === 1;
  }

  /** Últimas acciones sobre una cuenta y sus personajes. */
  private async auditFor(username: string) {
    const characters = await this.prisma.character.findMany({
      where: { AccountID: username },
      select: { Name: true },
    });
    return this.prisma.adminAuditLog.findMany({
      where: { Target: { in: [username, ...characters.map((c) => c.Name)] } },
      orderBy: [{ CreatedAt: 'desc' }, { Id: 'desc' }],
      take: 30,
    });
  }

  private log(actor: AdminActor, entry: AuditEntry) {
    return writeAdminAudit(this.prisma, actor, entry);
  }

  private accountStatus(code: string) {
    if (code === '1') return 'banned';
    if (ADMIN_CONTROL_CODES.includes(code)) return 'admin';
    return 'active';
  }

  private characterStatus(code: number | null) {
    if (code === CHARACTER_BANNED) return 'banned';
    if (code === CHARACTER_GM || code === 8) return 'gm';
    return 'normal';
  }
}

/** Filtros de la auditoría → where de Prisma. */
export function auditWhere(f: AuditFilters): Prisma.AdminAuditLogWhereInput {
  const and: Prisma.AdminAuditLogWhereInput[] = [];
  const game = { Action: { startsWith: 'game.' } };
  if (f.source === 'game') and.push(game);
  if (f.source === 'web') and.push({ NOT: game });
  if (f.target) and.push({ Target: f.target });
  if (f.who) {
    and.push({
      OR: [
        { AdminUser: f.who },
        { Target: f.who },
        // Personaje del GM en los comandos del juego (ver GameCommandLogService)
        { Details: { contains: `"character":${JSON.stringify(f.who)}` } },
      ],
    });
  }
  if (f.from || f.to) {
    and.push({
      CreatedAt: {
        ...(f.from ? { gte: new Date(f.from) } : {}),
        ...(f.to ? { lt: new Date(f.to) } : {}),
      },
    });
  }
  return and.length ? { AND: and } : {};
}
