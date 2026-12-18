import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminGuard } from './admin.guard';
import {
  RequirePermission,
  type RequiredAccess,
} from '../permissions/require-permission.decorator';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

function run(opts: {
  required?: RequiredAccess;
  owner?: boolean;
  permissions?: string[];
  member?: boolean;
  code?: string;
}) {
  const handler = () => undefined;
  if (opts.required) RequirePermission(opts.required)(handler);
  const prisma = {
    adminMember: {
      findUnique: () =>
        Promise.resolve(
          opts.member === false
            ? null
            : {
                AccountId: 'staff',
                RoleId: 2,
                Role: {
                  Name: 'Rol',
                  IsOwner: opts.owner ?? false,
                  Permissions: (opts.permissions ?? []).map((Permission) => ({
                    Permission,
                  })),
                },
              },
        ),
    },
    mEMB_INFO: {
      findFirst: () => Promise.resolve({ ctl1_code: opts.code ?? '0' }),
    },
  };
  const context = {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => ({ user: { username: 'staff' } }),
    }),
  } as unknown as ExecutionContext;
  return new AdminGuard(prisma as never, new Reflector()).canActivate(context);
}

describe('AdminGuard', () => {
  it('rechaza un endpoint sin permiso declarado, incluso al Dueño', async () => {
    await expect(run({ owner: true })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rechaza a quien no es del equipo, aunque sea admin en el juego', async () => {
    await expect(
      run({ required: 'news.view', member: false, code: '32' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechaza si falta el permiso y deja pasar si lo tiene', async () => {
    await expect(
      run({ required: 'payments.refund', permissions: ['payments.view'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      run({ required: 'payments.view', permissions: ['payments.view'] }),
    ).resolves.toBe(true);
  });

  it('lo exclusivo del Dueño no lo pasa nadie más', async () => {
    await expect(
      run({ required: 'owner-only', permissions: ['payments.refund'] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(run({ required: 'owner-only', owner: true })).resolves.toBe(
      true,
    );
  });

  it('una cuenta baneada pierde el acceso', async () => {
    await expect(
      run({ required: 'news.view', owner: true, code: '1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
