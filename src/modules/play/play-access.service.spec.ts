import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlayAccessService, playAllowed } from './play-access.service';
import { clientKind, webClientIps } from './web-client';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('playAllowed', () => {
  const admin = { admin: true, listed: false };
  const listed = { admin: false, listed: true };
  const plain = { admin: false, listed: false };

  it('modo admins: solo administradores', () => {
    expect(playAllowed('admins', admin)).toBe(true);
    expect(playAllowed('admins', listed)).toBe(false);
    expect(playAllowed('admins', null)).toBe(false);
  });

  it('modo list: administradores y cuentas habilitadas', () => {
    expect(playAllowed('list', admin)).toBe(true);
    expect(playAllowed('list', listed)).toBe(true);
    expect(playAllowed('list', plain)).toBe(false);
    expect(playAllowed('list', null)).toBe(false);
  });

  it('modo all: cualquiera, incluso sin sesión', () => {
    expect(playAllowed('all', plain)).toBe(true);
    expect(playAllowed('all', null)).toBe(true);
  });
});

describe('web-client', () => {
  it('usa WEB_CLIENT_IPS si está', () => {
    expect(webClientIps({ WEB_CLIENT_IPS: ' 10.0.0.1, 10.0.0.2 ' })).toEqual([
      '10.0.0.1',
      '10.0.0.2',
    ]);
  });
  it('por defecto 127.0.0.1 y MU_SERVER_HOST, sin repetir', () => {
    expect(webClientIps({})).toEqual(['127.0.0.1']);
    expect(webClientIps({ MU_SERVER_HOST: '192.168.1.5' })).toEqual([
      '127.0.0.1',
      '192.168.1.5',
    ]);
  });
  it('clasifica por IP', () => {
    expect(clientKind('127.0.0.1 ', ['127.0.0.1'])).toBe('web');
    expect(clientKind('181.1.2.3', ['127.0.0.1'])).toBe('normal');
    expect(clientKind(null, ['127.0.0.1'])).toBe('normal');
  });
});

function fakePrisma(
  opts: { mode?: string; ctl?: number | null; listed?: boolean } = {},
) {
  return {
    adminMember: { findUnique: jest.fn().mockResolvedValue(null) },
    playAccessSetting: {
      findUnique: jest
        .fn()
        .mockResolvedValue(opts.mode ? { Id: 1, Mode: opts.mode } : null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    playAccessAccount: {
      findUnique: jest
        .fn()
        .mockResolvedValue(opts.listed ? { Account: 'eva' } : null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    mEMB_INFO: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          opts.ctl === null
            ? null
            : { ctl1_code: opts.ctl ?? 0, memb___id: 'eva' },
        ),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
  };
}

const actor = { username: 'admin', ip: '1.1.1.1' } as never;

describe('PlayAccessService', () => {
  it('sin configuración el modo es admins', async () => {
    const svc = new PlayAccessService(fakePrisma() as never);
    expect(await svc.mode()).toBe('admins');
  });

  it('access: cuenta habilitada en modo list', async () => {
    const svc = new PlayAccessService(
      fakePrisma({ mode: 'list', listed: true }) as never,
    );
    expect(await svc.access('eva')).toEqual({
      mode: 'list',
      authenticated: true,
      allowed: true,
    });
  });

  it('access: sin sesión en modo all', async () => {
    const svc = new PlayAccessService(fakePrisma({ mode: 'all' }) as never);
    expect(await svc.access(null)).toEqual({
      mode: 'all',
      authenticated: false,
      allowed: true,
    });
  });

  it('access: cuenta inexistente no queda autenticada', async () => {
    const svc = new PlayAccessService(
      fakePrisma({ mode: 'list', ctl: null }) as never,
    );
    expect(await svc.access('nadie')).toEqual({
      mode: 'list',
      authenticated: false,
      allowed: false,
    });
  });

  it('setMode rechaza modos inválidos', async () => {
    const svc = new PlayAccessService(fakePrisma() as never);
    await expect(svc.setMode(actor, 'vip')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('add rechaza cuentas que no existen', async () => {
    const svc = new PlayAccessService(fakePrisma({ ctl: null }) as never);
    await expect(svc.add(actor, 'nadie')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('add no duplica una cuenta ya habilitada', async () => {
    const prisma = fakePrisma({ listed: true });
    await new PlayAccessService(prisma as never).add(actor, 'eva');
    expect(prisma.playAccessAccount.create).not.toHaveBeenCalled();
  });
});
