import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { TeamService } from './team.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const actor = { username: 'HansAdmin', ip: '1.1.1.1' };

function setup(
  opts: {
    role?: object | null;
    sameName?: object | null;
    member?: object | null;
    owners?: number;
  } = {},
) {
  const transaction = jest.fn();
  const prisma = {
    adminRole: {
      findUnique: jest.fn().mockResolvedValue(opts.role ?? null),
      findFirst: jest.fn().mockResolvedValue(opts.sameName ?? null),
      create: jest.fn().mockResolvedValue({ Id: 9 }),
      delete: jest.fn().mockResolvedValue({}),
    },
    adminMember: {
      findUnique: jest.fn().mockResolvedValue(opts.member ?? null),
      count: jest.fn().mockResolvedValue(opts.owners ?? 0),
      upsert: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    mEMB_INFO: {
      findFirst: jest.fn().mockResolvedValue({ memb___id: 'HansAdmin' }),
    },
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
    $transaction: transaction,
  };
  transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
  return { prisma, service: new TeamService(prisma as never) };
}

const ownerRole = {
  Id: 1,
  Name: 'Dueño',
  IsOwner: true,
  Permissions: [],
  _count: { Members: 1 },
};

describe('TeamService', () => {
  it('crea un rol con nombre propio y suma el permiso de ver', async () => {
    const { prisma, service } = setup();
    await service.createRole(actor, {
      name: 'Tesorero',
      permissions: ['payments.refund'],
    });
    expect(prisma.adminRole.create).toHaveBeenCalledWith({
      data: {
        Name: 'Tesorero',
        Permissions: {
          create: [
            { Permission: 'payments.view' },
            { Permission: 'payments.refund' },
          ],
        },
      },
    });
    expect(prisma.adminAuditLog.create).toHaveBeenCalled();
  });

  it('rechaza nombre repetido, permiso desconocido y rol vacío', async () => {
    await expect(
      setup({ sameName: { Id: 3 } }).service.createRole(actor, {
        name: 'GM',
        permissions: ['news.view'],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    for (const permissions of [['root'], []]) {
      await expect(
        setup().service.createRole(actor, { name: 'X1', permissions }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('el rol Dueño no se edita ni se borra', async () => {
    const { service } = setup({ role: ownerRole });
    await expect(
      service.updateRole(actor, 1, { name: 'X1', permissions: ['news.view'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.deleteRole(actor, 1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('no borra un rol con personas', async () => {
    const { prisma, service } = setup({
      role: { ...ownerRole, IsOwner: false, _count: { Members: 2 } },
    });
    await expect(service.deleteRole(actor, 2)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.adminRole.delete).not.toHaveBeenCalled();
  });

  it('no deja quitar ni degradar al último Dueño', async () => {
    const { prisma, service } = setup({
      member: { AccountId: 'HansAdmin', Role: ownerRole },
      role: { Id: 2, Name: 'Editor', IsOwner: false },
      owners: 0,
    });
    await expect(
      service.removeMember(actor, 'HansAdmin'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.saveMember(actor, { username: 'HansAdmin', roleId: 2 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.adminMember.delete).not.toHaveBeenCalled();
    expect(prisma.adminMember.upsert).not.toHaveBeenCalled();
  });

  it('asigna ADMIN_OWNER solo si no hay Dueño', async () => {
    const before = process.env.ADMIN_OWNER;
    process.env.ADMIN_OWNER = 'HansAdmin';
    try {
      const empty = setup({ sameName: ownerRole, owners: 0 });
      await empty.service.ensureOwner();
      expect(empty.prisma.adminMember.upsert).toHaveBeenCalled();
      const taken = setup({ sameName: ownerRole, owners: 1 });
      await taken.service.ensureOwner();
      expect(taken.prisma.adminMember.upsert).not.toHaveBeenCalled();
    } finally {
      process.env.ADMIN_OWNER = before;
    }
  });
});

describe('endpoints del panel', () => {
  it('todos declaran su permiso', () => {
    const root = join(process.cwd(), 'src/modules');
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.controller.ts'))
      .map((f) => readFileSync(join(root, f), 'utf8'));
    let checked = 0;
    for (const source of files) {
      for (const block of source.split(/(?=@Controller\()/).slice(1)) {
        if (!/^@Controller\('admin/.test(block)) continue;
        expect(block).toMatch(/@UseGuards\([^)]*AdminGuard/);
        const routes = block.match(/@(Get|Post|Put|Patch|Delete)\(/g) ?? [];
        const declared = block.match(/@RequirePermission\(/g) ?? [];
        expect(declared.length).toBe(routes.length);
        checked += routes.length;
      }
    }
    expect(checked).toBeGreaterThan(50);
  });
});
