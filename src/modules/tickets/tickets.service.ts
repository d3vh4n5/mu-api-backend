import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { EmailService } from '../../common/email/email.service';
import type { EmailRecipient } from '../../common/email/types';
import { PrismaService } from '../../prisma/prisma.service';
import type { Permission } from '../../common/permissions/permissions';
import { AdminActor, writeAdminAudit } from '../../common/audit/admin-audit';
import { serverNow } from '../benefits/server-clock';
import type {
  SupportTicket,
  SupportTicketMessage,
} from '../../../generated/prisma/client.js';
import { parseAttachments, type CleanAttachment } from './attachments';
import { readStoredFile, removeFiles, storeFiles } from './ticket-files';
import {
  loadStaffNames,
  staffDisplayName,
  type StaffNames,
} from './staff-names';
import type {
  CreateTicketDto,
  PlayerReplyDto,
  ReplyTicketDto,
  TicketStatus,
} from './dto/ticket.dto';

/** Sin 0/O/1/I para que se pueda dictar sin confusiones. */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Tickets abiertos a la vez por cuenta: frena el spam desde una sesión. */
export const MAX_OPEN_TICKETS = 3;
/** Respuestas por ticket: pasado esto, que abra uno nuevo. */
export const MAX_MESSAGES = 50;
const DEFAULT_SUPPORT_EMAIL = 'staff@mucampana.com';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type AttachmentMeta = {
  Id: number;
  MessageId: number | null;
  FileName: string;
  ContentType: string;
  Size: number;
};
type TicketWithMessages = SupportTicket & {
  Messages: SupportTicketMessage[];
  Attachments: AttachmentMeta[];
};

/** Hilo y metadatos de adjuntos (nunca el contenido de los archivos). */
const WITH_THREAD = {
  Messages: { orderBy: { CreatedAt: 'asc' as const } },
  Attachments: {
    orderBy: { Id: 'asc' as const },
    select: {
      Id: true,
      MessageId: true,
      FileName: true,
      ContentType: true,
      Size: true,
    },
  },
};

export type TicketAttachment = {
  id: number;
  name: string;
  type: string;
  size: number;
};

export type TicketMessage = {
  author: 'player' | 'staff';
  /**
   * Jugador: su cuenta. Staff: el personaje GM (Util/GameMaster.txt); la
   * cuenta del admin nunca se le muestra al jugador, solo al panel admin si
   * no hay personaje para ella.
   */
  authorName: string | null;
  body: string;
  attachments: TicketAttachment[];
  createdAt: string;
};

/** Lo que ve el jugador de sus tickets. */
export type PlayerTicket = {
  code: string;
  subject: string;
  status: string;
  /** player = espera al staff, staff = respondido */
  lastAuthor: string;
  /** Hilo completo, empezando por el mensaje con que se abrió. */
  messages: TicketMessage[];
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Lo que ve el admin. */
export type AdminTicket = PlayerTicket & {
  id: number;
  account: string;
  email: string | null;
  ip: string | null;
};

/**
 * Tickets de soporte: una conversación entre el jugador ("Mi cuenta") y el
 * staff (/admin). Al abrirse se avisa por mail (no-reply) al jugador, a las
 * cuentas admin con correo y a SUPPORT_EMAIL. Después, cada respuesta avisa
 * a la otra parte: el staff al jugador y el jugador al staff.
 */
@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
  ) {}

  // -------------------------------------------------------------- jugador

  async create(username: string, dto: CreateTicketDto, ip: string | null) {
    // El ValidationPipe global no transforma: se limpia acá
    const subject = dto.subject.trim().replace(/\s+/g, ' ');
    const message = dto.message.trim();
    if (subject.length < 3 || message.length < 10) {
      throw new BadRequestException('Completá el asunto y el mensaje');
    }

    // Primero los archivos: si alguno no sirve no se crea nada
    const files = parseAttachments(dto.attachments);

    const account = await this.findAccount(username);
    const open = await this.prisma.supportTicket.count({
      where: { AccountId: account.memb___id, Status: 'open' },
    });
    if (open >= MAX_OPEN_TICKETS) {
      throw new BadRequestException(
        `Ya tenés ${open} tickets abiertos. Seguí la conversación en alguno de ellos o esperá a que el staff los cierre.`,
      );
    }

    const email = account.mail_addr?.trim() || null;
    const code = this.newCode();
    // Archivos a disco primero; si la base falla se borran
    const stored = await storeFiles(files);
    let ticket: TicketWithMessages;
    try {
      ticket = await this.prisma.supportTicket.create({
        data: {
          Code: code,
          AccountId: account.memb___id,
          Email: email,
          Subject: subject,
          Message: message,
          Ip: ip,
          ...(stored.length ? { Attachments: { create: stored } } : {}),
        },
        include: WITH_THREAD,
      });
    } catch (error) {
      await removeFiles(stored.map((f) => f.StoragePath));
      throw error;
    }

    // El ticket ya quedó guardado: si falla un mail no se pierde nada
    await this.notifyCreated(ticket, account.memb_name, files.length);

    return {
      message: `Recibimos tu ticket ${code}. Te avisamos por correo cuando el staff responda.`,
      ticket: this.toPlayer(ticket, await loadStaffNames()),
    };
  }

  async listForPlayer(username: string): Promise<PlayerTicket[]> {
    const rows = await this.prisma.supportTicket.findMany({
      where: { AccountId: username },
      orderBy: { UpdatedAt: 'desc' },
      take: 20,
      include: WITH_THREAD,
    });
    const names = await loadStaffNames();
    return rows.map((row) => this.toPlayer(row, names));
  }

  /** El jugador sigue la conversación. Si estaba cerrado, lo reabre. */
  async playerReply(username: string, code: string, dto: PlayerReplyDto) {
    const body = dto.message?.trim() ?? '';
    if (!body && !dto.attachments?.length) {
      throw new BadRequestException(
        'Escribí tu respuesta o adjuntá un archivo',
      );
    }

    const ticket = await this.prisma.supportTicket.findFirst({
      where: { Code: code, AccountId: username },
      include: {
        Messages: { select: { Id: true } },
        Attachments: { select: { Id: true } },
      },
    });
    // Mismo error si no existe o es de otra cuenta: no se revela nada
    if (!ticket) throw new NotFoundException('Ticket no encontrado');
    if (ticket.Messages.length >= MAX_MESSAGES) {
      throw new BadRequestException(
        'Este ticket llegó al máximo de mensajes. Abrí uno nuevo si necesitás algo más.',
      );
    }

    const files = parseAttachments(dto.attachments, ticket.Attachments.length);

    const reopened = ticket.Status === 'closed';
    const updated = await this.addMessage(ticket.Id, {
      author: 'player',
      authorName: ticket.AccountId,
      body,
      files,
      reopen: reopened,
    });

    try {
      const staff = await this.staffRecipients();
      if (staff.length) {
        await this.emailService.sendTicketNotice(staff, {
          code: updated.Code,
          account: updated.AccountId,
          email: updated.Email ?? '',
          subject: updated.Subject,
          message: body,
          followUp: true,
          attachments: files.length,
        });
      }
    } catch (error) {
      this.logger.error(
        `No se pudo avisar al staff de la respuesta en ${updated.Code}`,
        error,
      );
    }

    return {
      message: reopened
        ? 'Respuesta enviada. El ticket se volvió a abrir.'
        : 'Respuesta enviada. Te avisamos por correo cuando el staff conteste.',
      ticket: this.toPlayer(updated, await loadStaffNames()),
    };
  }

  // ---------------------------------------------------------------- admin

  async listAdmin(status: TicketStatus | 'all' = 'open') {
    const where = status === 'all' ? {} : { Status: status };
    const [rows, open, waiting] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        // Abiertos: el que espera hace más tiempo primero. Resto: más nuevos primero.
        orderBy: { UpdatedAt: status === 'open' ? 'asc' : 'desc' },
        take: 200,
        include: WITH_THREAD,
      }),
      this.prisma.supportTicket.count({ where: { Status: 'open' } }),
      this.prisma.supportTicket.count({
        where: { Status: 'open', LastAuthor: 'player' },
      }),
    ]);
    const names = await loadStaffNames();
    return {
      open,
      waiting,
      items: rows.map((row) => this.toAdmin(row, names)),
    };
  }

  /** Para el aviso al conectarse (header y panel). waiting: esperan respuesta del staff. */
  async summary() {
    const [open, waiting] = await Promise.all([
      this.prisma.supportTicket.count({ where: { Status: 'open' } }),
      this.prisma.supportTicket.count({
        where: { Status: 'open', LastAuthor: 'player' },
      }),
    ]);
    return { open, waiting };
  }

  async getAdmin(id: number) {
    return this.toAdmin(await this.find(id), await loadStaffNames());
  }

  async reply(actor: AdminActor, id: number, dto: ReplyTicketDto) {
    const ticket = await this.find(id);
    const body = dto.reply?.trim() ?? '';
    const close = dto.close === true;
    const files = parseAttachments(dto.attachments, ticket.Attachments.length);
    const writes = Boolean(body || files.length);
    if (!writes && !close) {
      throw new BadRequestException('Escribí una respuesta o cerrá el ticket');
    }
    if (!writes && ticket.Status === 'closed') {
      throw new BadRequestException('El ticket ya está cerrado');
    }

    const names = await loadStaffNames();
    let updated: TicketWithMessages;
    if (writes) {
      updated = await this.addMessage(ticket.Id, {
        author: 'staff',
        // Firma con el personaje GM; la cuenta solo si no tiene uno
        authorName: (
          names.get(actor.username.toLowerCase()) ?? actor.username
        ).slice(0, 10),
        body,
        files,
        close,
        // Responder un ticket cerrado sin cerrarlo lo reabre
        reopen: !close && ticket.Status === 'closed',
      });
    } else {
      const now = await serverNow(this.prisma);
      updated = await this.prisma.supportTicket.update({
        where: { Id: id },
        data: { Status: 'closed', ClosedAt: now, UpdatedAt: now },
        include: WITH_THREAD,
      });
    }

    await writeAdminAudit(this.prisma, actor, {
      action: writes
        ? close
          ? 'ticket.reply_close'
          : 'ticket.reply'
        : 'ticket.close',
      targetType: 'ticket',
      target: ticket.Code,
      details: { account: ticket.AccountId, attachments: files.length },
    });

    let mailed = false;
    if (writes && updated.Email) {
      try {
        await this.emailService.sendTicketReply(
          { email: updated.Email, name: updated.AccountId },
          {
            code: updated.Code,
            subject: updated.Subject,
            reply: body,
            closed: updated.Status === 'closed',
            attachments: files.length,
          },
        );
        mailed = true;
      } catch (error) {
        this.logger.error(
          `No se pudo mandar la respuesta del ticket ${updated.Code}`,
          error,
        );
      }
    }

    const parts = [
      writes ? 'Respuesta enviada' : null,
      close ? 'ticket cerrado' : null,
    ]
      .filter(Boolean)
      .join(' y ');
    const mailNote = writes
      ? mailed
        ? '. Le avisamos al jugador por correo.'
        : '. No se pudo avisar por correo: la ve en Mi cuenta.'
      : '.';
    return {
      message: `${parts.charAt(0).toUpperCase()}${parts.slice(1)}${mailNote}`,
      ticket: this.toAdmin(updated, names),
    };
  }

  async reopen(actor: AdminActor, id: number) {
    const ticket = await this.find(id);
    if (ticket.Status === 'open') {
      throw new BadRequestException('El ticket ya está abierto');
    }
    const updated = await this.prisma.supportTicket.update({
      where: { Id: id },
      data: {
        Status: 'open',
        ClosedAt: null,
        UpdatedAt: await serverNow(this.prisma),
      },
      include: WITH_THREAD,
    });
    await writeAdminAudit(this.prisma, actor, {
      action: 'ticket.reopen',
      targetType: 'ticket',
      target: ticket.Code,
      details: { account: ticket.AccountId },
    });
    return {
      message: 'Ticket reabierto.',
      ticket: this.toAdmin(updated, await loadStaffNames()),
    };
  }

  // ------------------------------------------------------------- adjuntos

  /** Descarga del jugador: solo de sus propios tickets. */
  async attachmentForPlayer(username: string, code: string, id: number) {
    return this.download({
      Id: id,
      Ticket: { Code: code, AccountId: username },
    });
  }

  async attachmentForAdmin(ticketId: number, id: number) {
    return this.download({ Id: id, TicketId: ticketId });
  }

  private async download(where: {
    Id: number;
    TicketId?: number;
    Ticket?: { Code: string; AccountId: string };
  }) {
    const file = await this.prisma.supportTicketAttachment.findFirst({
      where,
      select: { FileName: true, ContentType: true, StoragePath: true },
    });
    if (!file) throw new NotFoundException('Archivo no encontrado');
    return {
      FileName: file.FileName,
      ContentType: file.ContentType,
      Data: await readStoredFile(file.StoragePath),
    };
  }

  // -------------------------------------------------------------- interno

  private async findAccount(username: string) {
    const account = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: username },
      select: { memb___id: true, memb_name: true, mail_addr: true },
    });
    if (!account) throw new NotFoundException('Cuenta no encontrada');
    return account;
  }

  private async find(id: number): Promise<TicketWithMessages> {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { Id: id },
      include: WITH_THREAD,
    });
    if (!ticket) throw new NotFoundException('Ticket no encontrado');
    return ticket;
  }

  /**
   * Agrega un mensaje (con sus adjuntos) al hilo y actualiza estado y "quién
   * escribió último", todo en una transacción. Los archivos se escriben antes
   * en disco y se borran si la transacción falla.
   */
  private async addMessage(
    ticketId: number,
    msg: {
      author: 'player' | 'staff';
      authorName: string;
      body: string;
      files?: CleanAttachment[];
      close?: boolean;
      reopen?: boolean;
    },
  ): Promise<TicketWithMessages> {
    const now = await serverNow(this.prisma);
    const stored = await storeFiles(msg.files ?? []);
    try {
      return await this.saveMessage(ticketId, msg, stored, now);
    } catch (error) {
      await removeFiles(stored.map((f) => f.StoragePath));
      throw error;
    }
  }

  private saveMessage(
    ticketId: number,
    msg: {
      author: 'player' | 'staff';
      authorName: string;
      body: string;
      close?: boolean;
      reopen?: boolean;
    },
    stored: Awaited<ReturnType<typeof storeFiles>>,
    now: Date,
  ): Promise<TicketWithMessages> {
    return this.prisma.$transaction(async (tx) => {
      const message = await tx.supportTicketMessage.create({
        data: {
          TicketId: ticketId,
          Author: msg.author,
          AuthorName: msg.authorName,
          Body: msg.body,
          CreatedAt: now,
        },
      });
      if (stored.length) {
        await tx.supportTicketAttachment.createMany({
          data: stored.map((file) => ({
            ...file,
            TicketId: ticketId,
            MessageId: message.Id,
            CreatedAt: now,
          })),
        });
      }
      return tx.supportTicket.update({
        where: { Id: ticketId },
        data: {
          LastAuthor: msg.author,
          UpdatedAt: now,
          ...(msg.close ? { Status: 'closed', ClosedAt: now } : {}),
          ...(msg.reopen ? { Status: 'open', ClosedAt: null } : {}),
        },
        include: WITH_THREAD,
      });
    });
  }

  /** Comprobante al jugador y aviso a admins + SUPPORT_EMAIL. Nunca lanza. */
  private async notifyCreated(
    ticket: SupportTicket,
    name: string,
    attachments: number,
  ) {
    const data = {
      code: ticket.Code,
      account: ticket.AccountId,
      subject: ticket.Subject,
      message: ticket.Message,
      attachments,
    };

    if (ticket.Email) {
      try {
        await this.emailService.sendTicketReceipt(
          { email: ticket.Email, name: name || ticket.AccountId },
          data,
        );
      } catch (error) {
        this.logger.error(
          `No se pudo mandar el comprobante del ticket ${ticket.Code}`,
          error,
        );
      }
    }

    try {
      const staff = await this.staffRecipients();
      if (!staff.length) {
        this.logger.warn(
          `Ticket ${ticket.Code} sin aviso: no hay correos de staff`,
        );
        return;
      }
      await this.emailService.sendTicketNotice(staff, {
        ...data,
        email: ticket.Email ?? '',
      });
    } catch (error) {
      this.logger.error(
        `No se pudo avisar al staff del ticket ${ticket.Code}`,
        error,
      );
    }
  }

  /** SUPPORT_EMAIL (staff@) más el correo de cada persona del equipo que puede ver tickets. */
  async staffRecipients(): Promise<EmailRecipient[]> {
    const permission: Permission = 'tickets.view';
    const members = await this.prisma.adminMember.findMany({
      where: {
        Role: {
          OR: [
            { IsOwner: true },
            { Permissions: { some: { Permission: permission } } },
          ],
        },
      },
      select: { AccountId: true },
    });
    const admins = await this.prisma.mEMB_INFO.findMany({
      where: { memb___id: { in: members.map((m) => m.AccountId) } },
      select: { memb___id: true, mail_addr: true },
    });
    const list: EmailRecipient[] = [
      {
        email: process.env.SUPPORT_EMAIL?.trim() || DEFAULT_SUPPORT_EMAIL,
        name: 'Staff Mu Campana',
      },
      ...admins.map((a) => ({
        email: a.mail_addr?.trim() ?? '',
        name: a.memb___id,
      })),
    ];
    const seen = new Set<string>();
    return list.filter((r) => {
      const key = r.email.toLowerCase();
      if (!EMAIL_RE.test(r.email) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private newCode(): string {
    let out = '';
    for (const byte of randomBytes(8))
      out += CODE_CHARS[byte % CODE_CHARS.length];
    return `TCK-${out}`;
  }

  /** Primer mensaje (el del alta) + respuestas, cada uno con sus adjuntos. */
  private thread(
    row: TicketWithMessages,
    names: StaffNames,
    forAdmin: boolean,
  ) {
    const filesOf = (messageId: number | null): TicketAttachment[] =>
      row.Attachments.filter((a) => a.MessageId === messageId).map((a) => ({
        id: a.Id,
        name: a.FileName,
        type: a.ContentType,
        size: a.Size,
      }));
    const first: TicketMessage = {
      author: 'player',
      authorName: row.AccountId,
      body: row.Message,
      attachments: filesOf(null),
      createdAt: row.CreatedAt.toISOString(),
    };
    return [
      first,
      ...row.Messages.map(
        (m): TicketMessage => ({
          author: m.Author === 'staff' ? 'staff' : 'player',
          authorName:
            m.Author === 'staff'
              ? (staffDisplayName(names, m.AuthorName) ??
                (forAdmin ? m.AuthorName : null))
              : m.AuthorName,
          body: m.Body,
          attachments: filesOf(m.Id),
          createdAt: m.CreatedAt.toISOString(),
        }),
      ),
    ];
  }

  private base(
    row: TicketWithMessages,
    names: StaffNames,
    forAdmin: boolean,
  ): PlayerTicket {
    return {
      code: row.Code,
      subject: row.Subject,
      status: row.Status,
      lastAuthor: row.LastAuthor,
      messages: this.thread(row, names, forAdmin),
      closedAt: row.ClosedAt ? row.ClosedAt.toISOString() : null,
      createdAt: row.CreatedAt.toISOString(),
      updatedAt: row.UpdatedAt.toISOString(),
    };
  }

  private toPlayer(row: TicketWithMessages, names: StaffNames): PlayerTicket {
    return this.base(row, names, false);
  }

  private toAdmin(row: TicketWithMessages, names: StaffNames): AdminTicket {
    return {
      ...this.base(row, names, true),
      id: row.Id,
      account: row.AccountId,
      email: row.Email,
      ip: row.Ip,
    };
  }
}
