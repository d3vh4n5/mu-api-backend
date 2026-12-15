import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MAX_UNREAD_PER_ACCOUNT, NoticesService } from './notices.service';
import { serverCapacity } from '../players/players.service';

// El cliente real de Prisma no hace falta: se inyecta un mock en cada test
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));
// GameMaster.txt simulado: la cuenta MackAdmin juega con Kingpin
jest.mock('../tickets/staff-names', () => {
  const real = jest.requireActual<typeof import('../tickets/staff-names')>(
    '../tickets/staff-names',
  );
  return {
    ...real,
    loadStaffNames: () => Promise.resolve(new Map([['mackadmin', 'Kingpin']])),
  };
});

type Row = Record<string, unknown>;

const SERVER_NOW = new Date('2026-12-14T10:00:00Z');
const actor = { username: 'MackAdmin', ip: '1.2.3.4' };

function notice(overrides: Row = {}): Row {
  return {
    Id: 3,
    AccountId: 'eva',
    Subject: 'Aviso de prueba',
    Message: 'Tu reclamo quedó resuelto.',
    SentBy: 'MackAdmin',
    CreatedAt: new Date('2026-12-13T12:00:00Z'),
    ReadAt: null,
    ReadIp: null,
    ...overrides,
  };
}

function setup(
  opts: { unread?: number; account?: Row | null; found?: Row | null } = {},
) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ now: SERVER_NOW }]),
    mEMB_INFO: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          opts.account === undefined ? { memb___id: 'eva' } : opts.account,
        ),
    },
    accountNotice: {
      findMany: jest.fn().mockResolvedValue([notice()]),
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.found === undefined ? notice() : opts.found),
      findUnique: jest
        .fn()
        .mockResolvedValue(opts.found === undefined ? notice() : opts.found),
      count: jest.fn().mockResolvedValue(opts.unread ?? 0),
      create: jest.fn((args: { data: Row }) =>
        Promise.resolve(notice({ Id: 9, ...args.data })),
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const service = new NoticesService(prisma as never);
  return { prisma, service };
}

describe('NoticesService', () => {
  it('manda el aviso a la cuenta tal como está guardada y lo audita', async () => {
    const { prisma, service } = setup({ account: { memb___id: 'Eva' } });
    const result = await service.send(actor, {
      account: 'eva',
      subject: '  Tu   reclamo ',
      message: ' Ya está resuelto. ',
    });

    expect(prisma.accountNotice.create).toHaveBeenCalledWith({
      data: {
        AccountId: 'Eva',
        Subject: 'Tu reclamo',
        Message: 'Ya está resuelto.',
        SentBy: 'MackAdmin',
        CreatedAt: SERVER_NOW,
      },
    });
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        Action: 'notice.send',
        TargetType: 'account',
        Target: 'Eva',
        Reason: 'Tu reclamo',
      }) as unknown,
    });
    expect(result.notice).toMatchObject({ from: 'Kingpin', readAt: null });
  });

  it('no manda a una cuenta que no existe', async () => {
    const { service } = setup({ account: null });
    await expect(
      service.send(actor, {
        account: 'nadie',
        subject: 'Hola',
        message: 'Algo',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('frena cuando la cuenta ya tiene demasiados sin leer', async () => {
    const { prisma, service } = setup({ unread: MAX_UNREAD_PER_ACCOUNT });
    await expect(
      service.send(actor, { account: 'eva', subject: 'Hola', message: 'Algo' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.accountNotice.create).not.toHaveBeenCalled();
  });

  it('al jugador le muestra el personaje GM, nunca la cuenta admin', async () => {
    const { prisma, service } = setup();
    prisma.accountNotice.findMany.mockResolvedValue([
      notice(),
      notice({ Id: 4, SentBy: 'otroadmin' }),
    ]);
    const list = await service.pendingForPlayer('eva');
    expect(list.map((n) => n.from)).toEqual(['Kingpin', 'Staff']);
    expect(list[0]).not.toHaveProperty('sentBy');
    expect(list[0]).not.toHaveProperty('readAt');
    expect(prisma.accountNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { AccountId: 'eva', ReadAt: null } }),
    );
  });

  it('el historial del jugador trae leídos y sin leer, sin fecha ni IP de lectura', async () => {
    const { prisma, service } = setup();
    prisma.accountNotice.findMany.mockResolvedValue([
      notice({ Id: 5 }),
      notice({ Id: 4, ReadAt: SERVER_NOW, ReadIp: '9.9.9.9' }),
    ]);
    const list = await service.historyForPlayer('eva');
    expect(prisma.accountNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AccountId: 'eva' },
        orderBy: { Id: 'desc' },
      }),
    );
    expect(list.map((n) => [n.id, n.read])).toEqual([
      [5, false],
      [4, true],
    ]);
    expect(list[1]).not.toHaveProperty('readAt');
    expect(list[1]).not.toHaveProperty('readIp');
  });

  it('marca leído con la hora del servidor y la IP', async () => {
    const { prisma, service } = setup();
    await service.markRead('eva', 3, '9.9.9.9');
    expect(prisma.accountNotice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { Id: 3, AccountId: 'eva' } }),
    );
    expect(prisma.accountNotice.updateMany).toHaveBeenCalledWith({
      where: { Id: 3, ReadAt: null },
      data: { ReadAt: SERVER_NOW, ReadIp: '9.9.9.9' },
    });
  });

  it('marcar leído otra vez no pisa la primera fecha', async () => {
    const { prisma, service } = setup({
      found: notice({ ReadAt: SERVER_NOW }),
    });
    await service.markRead('eva', 3, '9.9.9.9');
    expect(prisma.accountNotice.updateMany).not.toHaveBeenCalled();
  });

  it('un aviso de otra cuenta no se puede marcar', async () => {
    const { service } = setup({ found: null });
    await expect(service.markRead('mallory', 3, null)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('el admin ve si lo leyó y cuándo', async () => {
    const { prisma, service } = setup();
    prisma.accountNotice.findMany.mockResolvedValue([
      notice({ ReadAt: SERVER_NOW, ReadIp: '9.9.9.9' }),
    ]);
    const result = await service.listAdmin({ account: 'eva', status: 'read' });
    expect(prisma.accountNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AccountId: 'eva', NOT: { ReadAt: null } },
      }),
    );
    expect(result.items[0]).toMatchObject({
      account: 'eva',
      sentBy: 'MackAdmin',
      readAt: SERVER_NOW.toISOString(),
      readIp: '9.9.9.9',
    });
  });

  it('retira un aviso sin leer y lo audita', async () => {
    const { prisma, service } = setup();
    await service.remove(actor, 3);
    expect(prisma.accountNotice.deleteMany).toHaveBeenCalledWith({
      where: { Id: 3, ReadAt: null },
    });
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ Action: 'notice.delete' }) as unknown,
    });
  });

  it('no retira uno que ya leyó', async () => {
    const { prisma, service } = setup({
      found: notice({ ReadAt: SERVER_NOW }),
    });
    await expect(service.remove(actor, 3)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.accountNotice.deleteMany).not.toHaveBeenCalled();
  });
});

describe('serverCapacity', () => {
  it('usa SERVER_MAX_USERS o 50 por defecto', () => {
    expect(serverCapacity({})).toBe(50);
    expect(serverCapacity({ SERVER_MAX_USERS: '150' })).toBe(150);
    expect(serverCapacity({ SERVER_MAX_USERS: 'abc' })).toBe(50);
    expect(serverCapacity({ SERVER_MAX_USERS: '0' })).toBe(50);
  });
});
