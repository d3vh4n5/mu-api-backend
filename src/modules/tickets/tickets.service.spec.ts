import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  MAX_MESSAGES,
  MAX_OPEN_TICKETS,
  TicketsService,
} from './tickets.service';

// El cliente real de Prisma no hace falta: se inyecta un mock en cada test
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

// Disco simulado: storeFiles devuelve rutas sin escribir nada
const disk = {
  storeFiles: jest.fn(
    (files: { FileName: string; ContentType: string; Size: number }[]) =>
      Promise.resolve(
        files.map((f, i) => ({
          FileName: f.FileName,
          ContentType: f.ContentType,
          Size: f.Size,
          StoragePath: `tickets/2026-12/f${i}.png`,
        })),
      ),
  ),
  removeFiles: jest.fn((paths: string[]) => Promise.resolve(void paths)),
  readStoredFile: jest.fn((path: string) => Promise.resolve(Buffer.from(path))),
};
jest.mock('./ticket-files', () => ({
  storeFiles: (...args: Parameters<typeof disk.storeFiles>) =>
    disk.storeFiles(...args),
  removeFiles: (...args: Parameters<typeof disk.removeFiles>) =>
    disk.removeFiles(...args),
  readStoredFile: (...args: Parameters<typeof disk.readStoredFile>) =>
    disk.readStoredFile(...args),
}));
// GameMaster.txt simulado: la cuenta MackAdmin juega con Kingpin
jest.mock('./staff-names', () => {
  const real =
    jest.requireActual<typeof import('./staff-names')>('./staff-names');
  return {
    ...real,
    loadStaffNames: () => Promise.resolve(new Map([['mackadmin', 'Kingpin']])),
  };
});
beforeEach(() => jest.clearAllMocks());

type Row = Record<string, unknown>;

const actor = { username: 'admin', ip: '1.2.3.4' };
const SERVER_NOW = new Date('2026-12-06T10:00:00Z');

function ticket(overrides: Row = {}): Row {
  return {
    Id: 7,
    Code: 'TCK-ABCDEFGH',
    AccountId: 'eva',
    Email: 'eva@example.com',
    Subject: 'No me llegó el VIP',
    Message: 'Pagué y no se acreditó',
    Status: 'open',
    LastAuthor: 'player',
    ClosedAt: null,
    Ip: '9.9.9.9',
    CreatedAt: new Date('2026-12-05T12:00:00Z'),
    UpdatedAt: new Date('2026-12-05T12:00:00Z'),
    Messages: [],
    Attachments: [],
    ...overrides,
  };
}

function setup(
  opts: { open?: number; admins?: Row[]; account?: Row | null } = {},
) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ now: SERVER_NOW }]),
    adminMember: {
      findMany: jest.fn().mockResolvedValue([{ AccountId: 'admin' }]),
    },
    mEMB_INFO: {
      findFirst: jest.fn().mockResolvedValue(
        opts.account === undefined
          ? {
              memb___id: 'eva',
              memb_name: 'Eva',
              mail_addr: 'eva@example.com',
            }
          : opts.account,
      ),
      findMany: jest.fn().mockResolvedValue(
        opts.admins ?? [
          { memb___id: 'admin', mail_addr: 'admin@example.com' },
          { memb___id: 'gm', mail_addr: null },
        ],
      ),
    },
    supportTicket: {
      count: jest.fn().mockResolvedValue(opts.open ?? 0),
      create: jest.fn(({ data }: { data: Row }) =>
        Promise.resolve(ticket({ ...data, Attachments: [] })),
      ),
      findMany: jest.fn().mockResolvedValue([ticket()]),
      findFirst: jest.fn().mockResolvedValue(ticket()),
      findUnique: jest.fn().mockResolvedValue(ticket()),
      update: jest.fn(({ data }: { data: Row }) =>
        Promise.resolve(ticket(data)),
      ),
    },
    supportTicketAttachment: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({
        FileName: 'a.png',
        ContentType: 'image/png',
        StoragePath: 'tickets/2026-12/a.png',
      }),
    },
    supportTicketMessage: {
      create: jest.fn(({ data }: { data: Row }) =>
        Promise.resolve({ Id: 55, ...data }),
      ),
    },
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  // Transacción interactiva: corre el callback con el mismo mock
  Object.assign(prisma, {
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  });
  const email = {
    sendTicketReceipt: jest.fn().mockResolvedValue({}),
    sendTicketNotice: jest.fn().mockResolvedValue({}),
    sendTicketReply: jest.fn().mockResolvedValue({}),
  };
  const service = new TicketsService(prisma as never, email as never);
  return { prisma, email, service };
}

const firstArg = (fn: jest.Mock) => (fn.mock.calls[0] as [Row])[0];
const dataOf = (fn: jest.Mock) => firstArg(fn).data as Row;

const dto = {
  subject: '  No   me llegó el VIP ',
  message: ' Pagué y no se acreditó \n',
};

describe('TicketsService', () => {
  const env = process.env.SUPPORT_EMAIL;
  beforeEach(() => (process.env.SUPPORT_EMAIL = 'staff@mucampana.com'));
  afterAll(() => (process.env.SUPPORT_EMAIL = env));

  describe('alta', () => {
    it('guarda el ticket con la cuenta del token y limpia espacios', async () => {
      const { prisma, service } = setup();
      const result = await service.create('eva', dto, '9.9.9.9');
      const data = dataOf(prisma.supportTicket.create);
      expect(data).toMatchObject({
        AccountId: 'eva',
        Email: 'eva@example.com',
        Subject: 'No me llegó el VIP',
        Message: 'Pagué y no se acreditó',
        Ip: '9.9.9.9',
      });
      expect(data.Code).toMatch(/^TCK-[A-HJ-NP-Z2-9]{8}$/);
      expect(result.ticket.messages).toEqual([
        expect.objectContaining({
          author: 'player',
          body: 'Pagué y no se acreditó',
        }),
      ]);
    });

    it('manda comprobante al jugador y aviso a staff + admins con correo', async () => {
      const { email, service } = setup();
      await service.create('eva', dto, null);
      expect(email.sendTicketReceipt).toHaveBeenCalledWith(
        { email: 'eva@example.com', name: 'Eva' },
        expect.objectContaining({ account: 'eva' }),
      );
      const [recipients, data] = email.sendTicketNotice.mock.calls[0] as [
        { email: string }[],
        { email: string },
      ];
      expect(recipients.map((r) => r.email)).toEqual([
        'staff@mucampana.com',
        'admin@example.com',
      ]);
      expect(data.email).toBe('eva@example.com');
    });

    it('no repite destinatarios y usa staff@ si falta SUPPORT_EMAIL', async () => {
      delete process.env.SUPPORT_EMAIL;
      const { service } = setup({
        admins: [
          { memb___id: 'a', mail_addr: 'STAFF@mucampana.com' },
          { memb___id: 'b', mail_addr: 'no-es-mail' },
          { memb___id: 'c', mail_addr: 'c@example.com' },
        ],
      });
      const list = await service.staffRecipients();
      expect(list.map((r) => r.email)).toEqual([
        'staff@mucampana.com',
        'c@example.com',
      ]);
    });

    it('si falla un mail el ticket igual queda creado', async () => {
      const { email, service } = setup();
      email.sendTicketReceipt.mockRejectedValue(new Error('brevo caído'));
      email.sendTicketNotice.mockRejectedValue(new Error('brevo caído'));
      await expect(service.create('eva', dto, null)).resolves.toHaveProperty(
        'ticket',
      );
    });

    it('sin correo en la cuenta no manda comprobante pero sí avisa al staff', async () => {
      const { email, service } = setup({
        account: { memb___id: 'eva', memb_name: 'Eva', mail_addr: '  ' },
      });
      await service.create('eva', dto, null);
      expect(email.sendTicketReceipt).not.toHaveBeenCalled();
      expect(email.sendTicketNotice).toHaveBeenCalled();
    });

    it(`no deja abrir más de ${MAX_OPEN_TICKETS} tickets a la vez`, async () => {
      const { prisma, service } = setup({ open: MAX_OPEN_TICKETS });
      await expect(service.create('eva', dto, null)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.supportTicket.create).not.toHaveBeenCalled();
    });
  });

  describe('respuesta del jugador', () => {
    it('agrega el mensaje, marca que espera al staff y avisa al staff', async () => {
      const { prisma, email, service } = setup();
      await service.playerReply('eva', 'TCK-ABCDEFGH', {
        message: ' Sigue sin llegar ',
      });
      expect(firstArg(prisma.supportTicket.findFirst)).toMatchObject({
        where: { Code: 'TCK-ABCDEFGH', AccountId: 'eva' },
      });
      expect(dataOf(prisma.supportTicketMessage.create)).toMatchObject({
        TicketId: 7,
        Author: 'player',
        AuthorName: 'eva',
        Body: 'Sigue sin llegar',
        CreatedAt: SERVER_NOW,
      });
      expect(dataOf(prisma.supportTicket.update)).toMatchObject({
        LastAuthor: 'player',
        UpdatedAt: SERVER_NOW,
      });
      expect(email.sendTicketNotice).toHaveBeenCalledWith(
        expect.any(Array),
        expect.objectContaining({
          followUp: true,
          message: 'Sigue sin llegar',
        }),
      );
    });

    it('responder un ticket cerrado lo reabre', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.findFirst.mockResolvedValue(
        ticket({ Status: 'closed', ClosedAt: SERVER_NOW }),
      );
      const result = await service.playerReply('eva', 'TCK-ABCDEFGH', {
        message: 'Otra cosa',
      });
      expect(dataOf(prisma.supportTicket.update)).toMatchObject({
        Status: 'open',
        ClosedAt: null,
      });
      expect(result.message).toMatch(/volvió a abrir/);
    });

    it('un ticket de otra cuenta da 404', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.findFirst.mockResolvedValue(null);
      await expect(
        service.playerReply('otro', 'TCK-ABCDEFGH', { message: 'hola' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.supportTicketMessage.create).not.toHaveBeenCalled();
    });

    it(`frena en ${MAX_MESSAGES} mensajes`, async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.findFirst.mockResolvedValue(
        ticket({
          Messages: Array.from({ length: MAX_MESSAGES }, (_, i) => ({ Id: i })),
        }),
      );
      await expect(
        service.playerReply('eva', 'TCK-ABCDEFGH', { message: 'hola' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('admin', () => {
    it('responder y cerrar agrega el mensaje del staff, audita y avisa', async () => {
      const { prisma, email, service } = setup();
      await service.reply(actor, 7, {
        reply: ' Ya está acreditado ',
        close: true,
      });
      expect(dataOf(prisma.supportTicketMessage.create)).toMatchObject({
        Author: 'staff',
        AuthorName: 'admin',
        Body: 'Ya está acreditado',
      });
      expect(dataOf(prisma.supportTicket.update)).toMatchObject({
        LastAuthor: 'staff',
        Status: 'closed',
        ClosedAt: SERVER_NOW,
      });
      expect(dataOf(prisma.adminAuditLog.create)).toMatchObject({
        Action: 'ticket.reply_close',
        TargetType: 'ticket',
        Target: 'TCK-ABCDEFGH',
      });
      expect(email.sendTicketReply).toHaveBeenCalledWith(
        { email: 'eva@example.com', name: 'eva' },
        expect.objectContaining({ reply: 'Ya está acreditado', closed: true }),
      );
    });

    it('cerrar sin respuesta no agrega mensaje ni manda mail', async () => {
      const { prisma, email, service } = setup();
      await service.reply(actor, 7, { close: true });
      expect(prisma.supportTicketMessage.create).not.toHaveBeenCalled();
      expect(dataOf(prisma.supportTicket.update)).toMatchObject({
        Status: 'closed',
      });
      expect(email.sendTicketReply).not.toHaveBeenCalled();
    });

    it('pide respuesta o cierre', async () => {
      const { service } = setup();
      await expect(
        service.reply(actor, 7, { reply: '   ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('sin personaje GM, al jugador no se le muestra la cuenta del admin; al admin sí', async () => {
      const { prisma, service } = setup();
      const withReply = ticket({
        Messages: [
          {
            Author: 'staff',
            AuthorName: 'admin',
            Body: 'Listo',
            CreatedAt: SERVER_NOW,
          },
        ],
      });
      prisma.supportTicket.findMany.mockResolvedValue([withReply]);
      prisma.supportTicket.findUnique.mockResolvedValue(withReply);
      const [mine] = await service.listForPlayer('eva');
      expect(mine.messages[1]).toMatchObject({
        author: 'staff',
        authorName: null,
      });
      const admin = await service.getAdmin(7);
      expect(admin.messages[1]).toMatchObject({ authorName: 'admin' });
    });

    it('el admin firma con su personaje GM, no con la cuenta', async () => {
      const { prisma, service } = setup();
      await service.reply({ username: 'MACKADMIN' }, 7, { reply: 'Hecho' });
      expect(dataOf(prisma.supportTicketMessage.create)).toMatchObject({
        Author: 'staff',
        AuthorName: 'Kingpin',
      });
    });

    it('el jugador y el admin ven el personaje, también en mensajes viejos firmados con la cuenta', async () => {
      const { prisma, service } = setup();
      const withReplies = ticket({
        Messages: [
          {
            Author: 'staff',
            AuthorName: 'MackAdmin',
            Body: 'Viejo',
            CreatedAt: SERVER_NOW,
          },
          {
            Author: 'staff',
            AuthorName: 'Kingpin',
            Body: 'Nuevo',
            CreatedAt: SERVER_NOW,
          },
        ],
      });
      prisma.supportTicket.findMany.mockResolvedValue([withReplies]);
      prisma.supportTicket.findUnique.mockResolvedValue(withReplies);
      const [mine] = await service.listForPlayer('eva');
      expect(mine.messages.slice(1).map((m) => m.authorName)).toEqual([
        'Kingpin',
        'Kingpin',
      ]);
      const admin = await service.getAdmin(7);
      expect(admin.messages.slice(1).map((m) => m.authorName)).toEqual([
        'Kingpin',
        'Kingpin',
      ]);
    });

    it('reabrir un ticket cerrado lo vuelve a abierto', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.findUnique.mockResolvedValue(
        ticket({ Status: 'closed', ClosedAt: SERVER_NOW }),
      );
      await service.reopen(actor, 7);
      expect(dataOf(prisma.supportTicket.update)).toMatchObject({
        Status: 'open',
        ClosedAt: null,
      });
    });

    it('ticket inexistente da 404', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.findUnique.mockResolvedValue(null);
      await expect(service.getAdmin(99)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('el resumen separa abiertos de los que esperan al staff', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.count
        .mockResolvedValueOnce(4)
        .mockResolvedValueOnce(2);
      await expect(service.summary()).resolves.toEqual({ open: 4, waiting: 2 });
    });
  });

  describe('adjuntos', () => {
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0,
    ]).toString('base64');

    it('guarda los adjuntos del alta en el ticket (mensaje de apertura)', async () => {
      const { prisma, service } = setup();
      await service.create(
        'eva',
        {
          ...dto,
          attachments: [
            { name: 'comprobante.png', type: 'image/png', data: png },
          ],
        },
        null,
      );
      const data = dataOf(prisma.supportTicket.create);
      const files = (data.Attachments as { create: Row[] }).create;
      expect(files).toHaveLength(1);
      // En la base va la ruta, no el contenido
      expect(files[0]).toEqual({
        FileName: 'comprobante.png',
        ContentType: 'image/png',
        Size: 10,
        StoragePath: 'tickets/2026-12/f0.png',
      });
      expect(disk.removeFiles).not.toHaveBeenCalled();
    });

    it('si la base falla al crear el ticket, borra los archivos ya escritos', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.create.mockRejectedValue(new Error('db caída'));
      await expect(
        service.create(
          'eva',
          {
            ...dto,
            attachments: [{ name: 'a.png', type: 'image/png', data: png }],
          },
          null,
        ),
      ).rejects.toThrow('db caída');
      expect(disk.removeFiles).toHaveBeenCalledWith(['tickets/2026-12/f0.png']);
    });

    it('si falla la transacción de una respuesta, borra sus archivos', async () => {
      const { prisma, service } = setup();
      prisma.supportTicketMessage.create.mockRejectedValue(
        new Error('db caída'),
      );
      await expect(
        service.playerReply('eva', 'TCK-ABCDEFGH', {
          attachments: [{ name: 'a.png', type: 'image/png', data: png }],
        }),
      ).rejects.toThrow('db caída');
      expect(disk.removeFiles).toHaveBeenCalledWith(['tickets/2026-12/f0.png']);
    });

    it('rechaza un archivo que no es lo que dice ser y no crea nada', async () => {
      const { prisma, service } = setup();
      const fake = Buffer.from('MZ ejecutable').toString('base64');
      await expect(
        service.create(
          'eva',
          {
            ...dto,
            attachments: [{ name: 'foto.png', type: 'image/png', data: fake }],
          },
          null,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.supportTicket.create).not.toHaveBeenCalled();
    });

    it('el jugador puede responder solo con un adjunto; se liga al mensaje', async () => {
      const { prisma, service } = setup();
      await service.playerReply('eva', 'TCK-ABCDEFGH', {
        attachments: [{ name: 'otra.png', type: 'image/png', data: png }],
      });
      expect(dataOf(prisma.supportTicketMessage.create)).toMatchObject({
        Body: '',
      });
      const files = dataOf(
        prisma.supportTicketAttachment.createMany,
      ) as unknown as Row[];
      expect(files[0]).toMatchObject({
        TicketId: 7,
        MessageId: 55,
        StoragePath: 'tickets/2026-12/f0.png',
      });
      expect(files[0]).not.toHaveProperty('Data');
    });

    it('sin texto ni adjuntos pide la respuesta', async () => {
      const { service } = setup();
      await expect(
        service.playerReply('eva', 'TCK-ABCDEFGH', { message: '  ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('cada adjunto aparece en su mensaje del hilo', async () => {
      const { prisma, service } = setup();
      prisma.supportTicket.findMany.mockResolvedValue([
        ticket({
          Messages: [
            {
              Id: 3,
              Author: 'staff',
              AuthorName: 'admin',
              Body: 'ok',
              CreatedAt: SERVER_NOW,
            },
          ],
          Attachments: [
            {
              Id: 1,
              MessageId: null,
              FileName: 'a.png',
              ContentType: 'image/png',
              Size: 10,
            },
            {
              Id: 2,
              MessageId: 3,
              FileName: 'b.pdf',
              ContentType: 'application/pdf',
              Size: 20,
            },
          ],
        }),
      ]);
      const [mine] = await service.listForPlayer('eva');
      expect(mine.messages[0].attachments).toEqual([
        { id: 1, name: 'a.png', type: 'image/png', size: 10 },
      ]);
      expect(mine.messages[1].attachments).toEqual([
        { id: 2, name: 'b.pdf', type: 'application/pdf', size: 20 },
      ]);
    });

    it('la descarga del jugador se filtra por su cuenta y código', async () => {
      const { prisma, service } = setup();
      const file = await service.attachmentForPlayer('eva', 'TCK-ABCDEFGH', 1);
      expect(disk.readStoredFile).toHaveBeenCalledWith('tickets/2026-12/a.png');
      expect(file).toMatchObject({
        FileName: 'a.png',
        ContentType: 'image/png',
      });
      expect(firstArg(prisma.supportTicketAttachment.findFirst)).toMatchObject({
        where: { Id: 1, Ticket: { Code: 'TCK-ABCDEFGH', AccountId: 'eva' } },
      });
      prisma.supportTicketAttachment.findFirst.mockResolvedValue(null);
      await expect(
        service.attachmentForPlayer('otro', 'TCK-ABCDEFGH', 1),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
