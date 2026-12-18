import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { loadAdminAccess } from '../../common/permissions/admin-access';
import {
  writeAdminAudit,
  type AdminActor,
} from '../../common/audit/admin-audit';

/**
 * Quién puede abrir el cliente 3D web (mucampana.com/play):
 *  - admins: solo el equipo del panel, con cualquier rol
 *  - list:   los administradores y las cuentas que habilite un admin
 *  - all:    cualquiera, con o sin sesión en la web
 * Los admins entran siempre. Sin fila guardada vale 'admins'.
 */
export const PLAY_MODES = ['admins', 'list', 'all'] as const;
export type PlayMode = (typeof PLAY_MODES)[number];

export const isPlayMode = (v: unknown): v is PlayMode =>
  typeof v === 'string' && (PLAY_MODES as readonly string[]).includes(v);

/** Decide el acceso con el modo, si hay cuenta, si es admin y si está en la lista. */
export function playAllowed(
  mode: PlayMode,
  account: { admin: boolean; listed: boolean } | null,
): boolean {
  if (mode === 'all') return true;
  if (!account) return false;
  if (account.admin) return true;
  return mode === 'list' && account.listed;
}

@Injectable()
export class PlayAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async mode(): Promise<PlayMode> {
    const row = await this.prisma.playAccessSetting.findUnique({
      where: { Id: 1 },
    });
    return isPlayMode(row?.Mode) ? row.Mode : 'admins';
  }

  /** ¿Puede jugar esta cuenta (null = sin sesión)? */
  async access(username: string | null) {
    const mode = await this.mode();
    let account: { admin: boolean; listed: boolean } | null = null;
    if (username) {
      const [info, staff, listed] = await Promise.all([
        this.prisma.mEMB_INFO.findFirst({
          where: { memb___id: username },
          select: { memb___id: true },
        }),
        loadAdminAccess(this.prisma, username),
        this.prisma.playAccessAccount.findUnique({
          where: { Account: username },
        }),
      ]);
      if (info) {
        account = {
          admin: !!staff,
          listed: !!listed,
        };
      }
    }
    return {
      mode,
      authenticated: !!account,
      allowed: playAllowed(mode, account),
    };
  }

  async list() {
    const [mode, setting, accounts] = await Promise.all([
      this.mode(),
      this.prisma.playAccessSetting.findUnique({ where: { Id: 1 } }),
      this.prisma.playAccessAccount.findMany({ orderBy: { AddedAt: 'desc' } }),
    ]);
    return {
      mode,
      updatedAt: setting?.UpdatedAt ?? null,
      updatedBy: setting?.UpdatedBy ?? null,
      accounts: accounts.map((a) => ({
        username: a.Account,
        addedAt: a.AddedAt,
        addedBy: a.AddedBy,
      })),
    };
  }

  async setMode(actor: AdminActor, mode: unknown) {
    if (!isPlayMode(mode)) throw new BadRequestException('Modo inválido');
    const before = await this.mode();
    await this.prisma.playAccessSetting.upsert({
      where: { Id: 1 },
      create: { Id: 1, Mode: mode, UpdatedBy: actor.username.slice(0, 10) },
      update: {
        Mode: mode,
        UpdatedAt: new Date(),
        UpdatedBy: actor.username.slice(0, 10),
      },
    });
    await writeAdminAudit(this.prisma, actor, {
      action: 'play.mode',
      targetType: 'play',
      target: mode,
      details: { before },
    });
    return this.list();
  }

  async add(actor: AdminActor, username: string) {
    const name = username.trim();
    const account = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: name },
      select: { memb___id: true },
    });
    if (!account) throw new NotFoundException('No existe esa cuenta');
    const exists = await this.prisma.playAccessAccount.findUnique({
      where: { Account: account.memb___id },
    });
    if (!exists) {
      await this.prisma.playAccessAccount.create({
        data: {
          Account: account.memb___id,
          AddedBy: actor.username.slice(0, 10),
        },
      });
      await writeAdminAudit(this.prisma, actor, {
        action: 'play.enable',
        targetType: 'account',
        target: account.memb___id,
      });
    }
    return this.list();
  }

  async remove(actor: AdminActor, username: string) {
    const { count } = await this.prisma.playAccessAccount.deleteMany({
      where: { Account: username },
    });
    if (count) {
      await writeAdminAudit(this.prisma, actor, {
        action: 'play.disable',
        targetType: 'account',
        target: username,
      });
    }
    return this.list();
  }
}
