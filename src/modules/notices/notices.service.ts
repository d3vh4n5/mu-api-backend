import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminActor, writeAdminAudit } from '../../common/audit/admin-audit';
import { serverNow } from '../benefits/server-clock';
import type { AccountNotice } from '../../../generated/prisma/client.js';
import {
  loadStaffNames,
  staffDisplayName,
  type StaffNames,
} from '../tickets/staff-names';
import type { NoticeFilter, SendNoticeDto } from './dto/notice.dto';

/** Avisos sin leer por cuenta: frena que se acumulen por error. */
export const MAX_UNREAD_PER_ACCOUNT = 10;
/** Lo que se le muestra al jugador si el admin no tiene personaje GM. */
const STAFF_FALLBACK = 'Staff';

/** Avisos que el jugador puede volver a leer en su pestaña Notificaciones. */
export const PLAYER_HISTORY_LIMIT = 50;

/** Lo que ve el jugador: nunca la cuenta del admin, la fecha ni la IP de lectura. */
export type PlayerNotice = {
  id: number;
  subject: string;
  message: string;
  from: string;
  createdAt: string;
};

/** En el historial del jugador: solo si ya tocó "Entendido". */
export type PlayerNoticeEntry = PlayerNotice & { read: boolean };

export type AdminNotice = PlayerNotice & {
  account: string;
  /** Cuenta admin que lo mandó. */
  sentBy: string;
  readAt: string | null;
  readIp: string | null;
};

/**
 * Avisos del staff a una cuenta. El jugador los ve en un cartel al abrir
 * "Mi cuenta" y solo puede marcarlos como leídos; el panel admin ve cuándo.
 */
@Injectable()
export class NoticesService {
  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------- jugador

  /** Sin leer, el más viejo primero (se muestran en ese orden). */
  async pendingForPlayer(username: string): Promise<PlayerNotice[]> {
    const rows = await this.prisma.accountNotice.findMany({
      where: { AccountId: username, ReadAt: null },
      orderBy: { Id: 'asc' },
      take: MAX_UNREAD_PER_ACCOUNT,
    });
    const names = await loadStaffNames();
    return rows.map((row) => this.toPlayer(row, names));
  }

  /** Todos sus avisos, el más nuevo primero (pestaña Notificaciones). */
  async historyForPlayer(username: string): Promise<PlayerNoticeEntry[]> {
    const rows = await this.prisma.accountNotice.findMany({
      where: { AccountId: username },
      orderBy: { Id: 'desc' },
      take: PLAYER_HISTORY_LIMIT,
    });
    const names = await loadStaffNames();
    return rows.map((row) => ({
      ...this.toPlayer(row, names),
      read: row.ReadAt !== null,
    }));
  }

  /** Idempotente: marcarlo dos veces no cambia la primera fecha. */
  async markRead(username: string, id: number, ip: string | null) {
    const notice = await this.prisma.accountNotice.findFirst({
      where: { Id: id, AccountId: username },
      select: { Id: true, ReadAt: true },
    });
    // Mismo error si no existe o es de otra cuenta
    if (!notice) throw new NotFoundException('Aviso no encontrado');
    if (!notice.ReadAt) {
      await this.prisma.accountNotice.updateMany({
        where: { Id: id, ReadAt: null },
        data: { ReadAt: await serverNow(this.prisma), ReadIp: ip },
      });
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------- admin

  async send(actor: AdminActor, dto: SendNoticeDto) {
    const subject = dto.subject.trim().replace(/\s+/g, ' ');
    const message = dto.message.trim();
    if (subject.length < 3 || message.length < 3) {
      throw new BadRequestException('Completá el título y el mensaje');
    }

    const account = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: dto.account.trim() },
      select: { memb___id: true },
    });
    if (!account) throw new NotFoundException('Cuenta no encontrada');

    const unread = await this.prisma.accountNotice.count({
      where: { AccountId: account.memb___id, ReadAt: null },
    });
    if (unread >= MAX_UNREAD_PER_ACCOUNT) {
      throw new BadRequestException(
        `La cuenta ya tiene ${unread} avisos sin leer. Esperá a que los lea o retirá alguno.`,
      );
    }

    const row = await this.prisma.accountNotice.create({
      data: {
        AccountId: account.memb___id,
        Subject: subject,
        Message: message,
        SentBy: actor.username.slice(0, 10),
        CreatedAt: await serverNow(this.prisma),
      },
    });

    await writeAdminAudit(this.prisma, actor, {
      action: 'notice.send',
      targetType: 'account',
      target: account.memb___id,
      reason: subject,
      details: { notice: row.Id },
    });

    return {
      message: `Aviso enviado a ${account.memb___id}. Lo va a ver al abrir Mi cuenta.`,
      notice: this.toAdmin(row, await loadStaffNames()),
    };
  }

  async listAdmin(filter: { account?: string; status?: NoticeFilter }) {
    const status = filter.status ?? 'all';
    const where = {
      ...(filter.account ? { AccountId: filter.account.trim() } : {}),
      ...(status === 'unread'
        ? { ReadAt: null }
        : status === 'read'
          ? { NOT: { ReadAt: null } }
          : {}),
    };
    const [rows, unread] = await Promise.all([
      this.prisma.accountNotice.findMany({
        where,
        orderBy: { Id: 'desc' },
        take: 200,
      }),
      this.prisma.accountNotice.count({
        where: {
          ...(filter.account ? { AccountId: filter.account.trim() } : {}),
          ReadAt: null,
        },
      }),
    ]);
    const names = await loadStaffNames();
    return { unread, items: rows.map((row) => this.toAdmin(row, names)) };
  }

  /** Solo se retira uno sin leer: el leído queda como constancia. */
  async remove(actor: AdminActor, id: number) {
    const notice = await this.prisma.accountNotice.findUnique({
      where: { Id: id },
    });
    if (!notice) throw new NotFoundException('Aviso no encontrado');
    if (notice.ReadAt) {
      throw new BadRequestException(
        'El jugador ya leyó este aviso: queda guardado como constancia',
      );
    }
    const { count } = await this.prisma.accountNotice.deleteMany({
      where: { Id: id, ReadAt: null },
    });
    if (!count) {
      throw new BadRequestException('El jugador lo acaba de leer');
    }
    await writeAdminAudit(this.prisma, actor, {
      action: 'notice.delete',
      targetType: 'account',
      target: notice.AccountId,
      reason: notice.Subject,
      details: { notice: notice.Id },
    });
    return { message: 'Aviso retirado: el jugador ya no lo va a ver.' };
  }

  // -------------------------------------------------------------- interno

  private from(row: AccountNotice, names: StaffNames): string {
    return staffDisplayName(names, row.SentBy) ?? STAFF_FALLBACK;
  }

  private toPlayer(row: AccountNotice, names: StaffNames): PlayerNotice {
    return {
      id: row.Id,
      subject: row.Subject,
      message: row.Message,
      from: this.from(row, names),
      createdAt: row.CreatedAt.toISOString(),
    };
  }

  private toAdmin(row: AccountNotice, names: StaffNames): AdminNotice {
    return {
      ...this.toPlayer(row, names),
      account: row.AccountId,
      sentBy: row.SentBy,
      readAt: row.ReadAt ? row.ReadAt.toISOString() : null,
      readIp: row.ReadIp,
    };
  }
}
