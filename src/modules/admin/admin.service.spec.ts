import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AdminService } from './admin.service';

// El cliente real de Prisma no hace falta: se inyecta un mock en cada test
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../user/user.service', () => ({ UserService: class {} }));

type Account = {
  memb___id: string;
  ctl1_code: string;
  AccountLevel: number;
  AccountExpireDate: Date;
};

function createPrismaMock(
  accounts: Account[],
  characters: { Name: string; AccountID: string; CtlCode: number }[] = [],
  members: string[] = [],
) {
  return {
    adminMember: {
      findUnique: jest.fn(({ where }: { where: { AccountId: string } }) =>
        Promise.resolve(members.includes(where.AccountId) ? where : null),
      ),
    },
    $queryRaw: jest.fn(() => Promise.resolve([{ now: new Date() }])),
    mEMB_INFO: {
      findFirst: jest.fn(({ where }: { where: { memb___id: string } }) =>
        Promise.resolve(
          accounts.find((a) => a.memb___id === where.memb___id) ?? null,
        ),
      ),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
    mEMB_STAT: {
      findUnique: jest.fn(() => Promise.resolve({ ConnectStat: 0 })),
    },
    character: {
      findUnique: jest.fn(({ where }: { where: { Name: string } }) =>
        Promise.resolve(characters.find((c) => c.Name === where.Name) ?? null),
      ),
      update: jest.fn(() => Promise.resolve({})),
    },
    adminAuditLog: {
      create: jest.fn(() => Promise.resolve({})),
    },
  };
}

const actor = { username: 'boss', ip: '1.2.3.4' };

function benefitsMock(logs: unknown[] = []) {
  return { logsFor: jest.fn(() => Promise.resolve(logs)) };
}
const account = (memb___id: string, ctl1_code = '0'): Account => ({
  memb___id,
  ctl1_code,
  AccountLevel: 0,
  AccountExpireDate: new Date(),
});

describe('AdminService', () => {
  it('banea una cuenta normal y lo registra en auditoría', async () => {
    const prisma = createPrismaMock([account('boss', '8'), account('cheater')]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await service.banAccount(actor, 'cheater', 'Uso de speed hack');

    expect(prisma.mEMB_INFO.updateMany).toHaveBeenCalledWith({
      where: { memb___id: 'cheater' },
      data: { ctl1_code: '1' },
    });
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        AdminUser: 'boss',
        Action: 'account.ban',
        Target: 'cheater',
        Reason: 'Uso de speed hack',
        Ip: '1.2.3.4',
      }),
    });
  });

  it('no permite banear la propia cuenta', async () => {
    const prisma = createPrismaMock([account('boss', '8')]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(
      service.banAccount(actor, 'boss', 'test'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.mEMB_INFO.updateMany).not.toHaveBeenCalled();
  });

  it('no permite banear otra cuenta admin', async () => {
    const prisma = createPrismaMock([
      account('boss', '8'),
      account('otro', '32'),
    ]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(
      service.banAccount(actor, 'otro', 'test'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('no permite banear a alguien del equipo', async () => {
    const prisma = createPrismaMock([account('editor')], [], ['editor']);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(
      service.banAccount(actor, 'editor', 'test'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.mEMB_INFO.updateMany).not.toHaveBeenCalled();
  });

  it('falla si la cuenta no existe', async () => {
    const prisma = createPrismaMock([]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(
      service.banAccount(actor, 'nadie', 'test'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('VIP con nivel > 0 exige duración', async () => {
    const prisma = createPrismaMock([account('player')]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(
      service.setVip(actor, 'player', { level: 2 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('asigna VIP con vencimiento y lo audita', async () => {
    const prisma = createPrismaMock([account('player')]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );
    const before = Date.now();

    await service.setVip(actor, 'player', { level: 3, days: 30 });

    const call = prisma.mEMB_INFO.updateMany.mock.calls[0] as unknown as [
      { data: { AccountLevel: number; AccountExpireDate: Date } },
    ];
    const { data } = call[0];
    expect(data.AccountLevel).toBe(3);
    const days = (data.AccountExpireDate.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThan(30.01);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledTimes(1);
  });

  it('extender suma días al vencimiento actual si el VIP sigue vigente', async () => {
    const current = new Date(Date.now() + 10 * 86_400_000);
    const prisma = createPrismaMock([
      { ...account('player'), AccountLevel: 2, AccountExpireDate: current },
    ]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await service.setVip(actor, 'player', {
      level: 2,
      days: 30,
      mode: 'extend',
    });

    const call = prisma.mEMB_INFO.updateMany.mock.calls[0] as unknown as [
      { data: { AccountLevel: number; AccountExpireDate: Date } },
    ];
    expect(call[0].data.AccountExpireDate.getTime()).toBe(
      current.getTime() + 30 * 86_400_000,
    );
  });

  it('extender un VIP vencido cuenta desde hoy', async () => {
    const prisma = createPrismaMock([
      {
        ...account('player'),
        AccountLevel: 1,
        AccountExpireDate: new Date(Date.now() - 5 * 86_400_000),
      },
    ]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );
    const before = Date.now();

    await service.setVip(actor, 'player', {
      level: 1,
      days: 7,
      mode: 'extend',
    });

    const call = prisma.mEMB_INFO.updateMany.mock.calls[0] as unknown as [
      { data: { AccountExpireDate: Date } },
    ];
    const days =
      (call[0].data.AccountExpireDate.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
  });

  it('no permite extender con nivel 0', async () => {
    const prisma = createPrismaMock([account('player')]);
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(
      service.setVip(actor, 'player', { level: 0, days: 5, mode: 'extend' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('no da GM a un personaje baneado', async () => {
    const prisma = createPrismaMock(
      [],
      [{ Name: 'Pepe', AccountID: 'x', CtlCode: 1 }],
    );
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await expect(service.grantGm(actor, 'Pepe')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.character.update).not.toHaveBeenCalled();
  });

  it('banea un personaje y guarda el código anterior en la auditoría', async () => {
    const prisma = createPrismaMock(
      [],
      [{ Name: 'Pepe', AccountID: 'x', CtlCode: 0 }],
    );
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );

    await service.banCharacter(actor, 'Pepe', 'Insultos');

    expect(prisma.character.update).toHaveBeenCalledWith({
      where: { Name: 'Pepe' },
      data: { CtlCode: 1 },
    });
    const call = prisma.adminAuditLog.create.mock.calls[0] as unknown as [
      { data: { Details: string } },
    ];
    expect(JSON.parse(call[0].data.Details)).toMatchObject({
      account: 'x',
      previousCode: 0,
      newCode: 1,
    });
  });
});

describe('AdminService.editCharacter', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    Name: 'Pepe',
    AccountID: 'pepe',
    Class: 16, // Dark Knight
    cLevel: 350,
    LevelUpPoint: 10,
    Strength: 500,
    Dexterity: 300,
    Vitality: 200,
    Energy: 50,
    Leadership: 0,
    ResetCount: 12,
    MasterResetCount: 0,
    Money: 1000,
    ...overrides,
  });

  function setup(online: boolean, character = row()) {
    const prisma = {
      ...createPrismaMock([]),
      mEMB_STAT: {
        findUnique: jest.fn(() =>
          Promise.resolve({ ConnectStat: online ? 1 : 0 }),
        ),
      },
    };
    prisma.character.findUnique = jest.fn(() =>
      Promise.resolve(character),
    ) as never;
    const service = new AdminService(
      prisma as never,
      benefitsMock() as never,
      {} as never,
    );
    return { prisma, service };
  }

  it('guarda solo lo que cambió y lo deja en la auditoría', async () => {
    const { prisma, service } = setup(false);

    await service.editCharacter(actor, 'Pepe', {
      resets: 20,
      freePoints: 10, // igual al actual: no se toca
      money: 50_000_000,
      reason: 'Compensación',
    });

    expect(prisma.character.update).toHaveBeenCalledWith({
      where: { Name: 'Pepe' },
      data: { ResetCount: 20, Money: 50_000_000 },
    });
    const call = prisma.adminAuditLog.create.mock.calls[0] as unknown as [
      { data: { Action: string; Details: string } },
    ];
    expect(call[0].data.Action).toBe('character.edit');
    expect(JSON.parse(call[0].data.Details)).toEqual({
      account: 'pepe',
      changes: {
        resets: { from: 12, to: 20 },
        money: { from: 1000, to: 50_000_000 },
      },
    });
  });

  it('al cambiar el nivel pone la experiencia en 0', async () => {
    const { prisma, service } = setup(false);

    await service.editCharacter(actor, 'Pepe', { level: 100 });

    expect(prisma.character.update).toHaveBeenCalledWith({
      where: { Name: 'Pepe' },
      data: { cLevel: 100, Experience: 0 },
    });
  });

  it('rechaza la edición si la cuenta está conectada', async () => {
    const { prisma, service } = setup(true);

    await expect(
      service.editCharacter(actor, 'Pepe', { level: 100 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.character.update).not.toHaveBeenCalled();
  });

  it('no da Command a una clase que no es Dark Lord', async () => {
    const { prisma, service } = setup(false);

    await expect(
      service.editCharacter(actor, 'Pepe', { leadership: 100 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.character.update).not.toHaveBeenCalled();
  });

  it('avisa si no hay cambios', async () => {
    const { service } = setup(false);

    await expect(
      service.editCharacter(actor, 'Pepe', { level: 350 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('el personaje tiene que existir', async () => {
    const { service } = setup(false, null as never);

    await expect(
      service.editCharacter(actor, 'Nadie', { level: 2 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.accountDetail — beneficios', () => {
  it('incluye los beneficios recibidos por la cuenta', async () => {
    const prisma = {
      ...createPrismaMock([account('pepe')]),
      character: { findMany: jest.fn(() => Promise.resolve([])) },
      accountCharacter: { findUnique: jest.fn(() => Promise.resolve(null)) },
      adminAuditLog: { findMany: jest.fn(() => Promise.resolve([])) },
    };
    const logs = [{ kind: 'activity', promotionName: 'Finde', vipDays: 3 }];
    const benefits = benefitsMock(logs);
    const service = new AdminService(
      prisma as never,
      benefits as never,
      {} as never,
    );

    const detail = await service.accountDetail('pepe');

    expect(benefits.logsFor).toHaveBeenCalledWith('pepe');
    expect(detail.benefits).toEqual(logs);
    expect(detail.panelRole).toBeNull();
  });

  it('dice qué rol del panel tiene la cuenta', async () => {
    const prisma = {
      ...createPrismaMock([account('pepe')]),
      adminMember: {
        findUnique: jest.fn(() =>
          Promise.resolve({ Role: { Id: 3, Name: 'Soporte', IsOwner: false } }),
        ),
      },
      character: { findMany: jest.fn(() => Promise.resolve([])) },
      accountCharacter: { findUnique: jest.fn(() => Promise.resolve(null)) },
      adminAuditLog: { findMany: jest.fn(() => Promise.resolve([])) },
    };
    const service = new AdminService(
      prisma as never,
      benefitsMock([]) as never,
      {} as never,
    );

    const detail = await service.accountDetail('pepe');

    expect(detail.panelRole).toEqual({
      id: 3,
      name: 'Soporte',
      isOwner: false,
    });
  });
});
