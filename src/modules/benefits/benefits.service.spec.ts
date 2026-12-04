import { BadRequestException } from '@nestjs/common';
import { BenefitsService } from './benefits.service';
import { fromServerText } from './benefit-rules';
import type { CreatePromotionDto } from './dto/benefits.dto';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

type Row = Record<string, unknown>;
type Args = { data?: Row; where?: Row; create?: Row; update?: Row };

const DAY = 24 * 60 * 60 * 1000;
const actor = { username: 'admin', ip: '1.2.3.4' };
const now = fromServerText('2026-01-10T12:00');
const at = (text: string) => fromServerText(text);

function promoRow(overrides: Row = {}): Row {
  return {
    Id: 1,
    Type: 'welcome',
    Name: 'Lanzamiento',
    StartsAt: at('2026-01-01T00:00'),
    EndsAt: at('2026-01-15T00:00'),
    VipEnabled: true,
    VipMode: 'days',
    VipDays: 7,
    VipUntil: null,
    BonusPoints: 50,
    Cancelled: false,
    CreatedAt: at('2025-12-20T00:00'),
    CreatedBy: 'admin',
    UpdatedAt: at('2025-12-20T00:00'),
    UpdatedBy: null,
    ...overrides,
  };
}

function dto(overrides: Partial<CreatePromotionDto> = {}): CreatePromotionDto {
  return {
    type: 'welcome',
    name: 'Verano',
    startsAt: '2026-02-01T00:00',
    endsAt: '2026-03-01T00:00',
    vipEnabled: true,
    vipMode: 'days',
    vipDays: 3,
    vipUntil: null,
    bonusPoints: 20,
    ...overrides,
  };
}

function argOf(fn: jest.Mock, call = 0): Args {
  return (fn.mock.calls[call] as [Args])[0];
}

function setup(promos: Row[] = [], config: Row | null = null) {
  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve([{ now }])),
    newPlayerBenefits: {
      findUnique: jest.fn(() => Promise.resolve(config)),
      upsert: jest.fn((args: Args) =>
        Promise.resolve({ Id: 1, ...args.update }),
      ),
    },
    promotion: {
      findMany: jest.fn(() => Promise.resolve(promos)),
      findUnique: jest.fn((args: Args) =>
        Promise.resolve(promos.find((p) => p.Id === args.where?.Id) ?? null),
      ),
      create: jest.fn((args: Args) =>
        Promise.resolve(promoRow({ ...args.data, Id: 7 })),
      ),
      update: jest.fn((args: Args) =>
        Promise.resolve(promoRow({ ...args.data, Id: args.where?.Id })),
      ),
      delete: jest.fn(() => Promise.resolve({})),
    },
    playerBenefitLog: {
      groupBy: jest.fn(() => Promise.resolve([])),
      findMany: jest.fn(() => Promise.resolve([])),
      create: jest.fn(() => Promise.resolve({})),
    },
    adminAuditLog: { create: jest.fn(() => Promise.resolve({})) },
  };
  const service = new BenefitsService(prisma as never);
  return { prisma, service };
}

async function expectBadRequest(promise: Promise<unknown>, text: RegExp) {
  await expect(promise).rejects.toBeInstanceOf(BadRequestException);
  await expect(promise).rejects.toThrow(text);
}

describe('BenefitsService.createPromotion', () => {
  it('crea una promo de bienvenida con fechas en hora del servidor y la audita', async () => {
    const { prisma, service } = setup();
    await service.createPromotion(actor, dto());
    const data = argOf(prisma.promotion.create).data!;
    expect(data.StartsAt).toEqual(at('2026-02-01T00:00'));
    expect(data.EndsAt).toEqual(at('2026-03-01T00:00'));
    expect(data.Type).toBe('welcome');
    expect(data.CreatedBy).toBe('admin');
    const audit = argOf(prisma.adminAuditLog.create).data!;
    expect(audit.Action).toBe('promotion.create');
  });

  it('rechaza superposición con otra del mismo tipo', async () => {
    const { service } = setup([
      promoRow({
        StartsAt: at('2026-02-10T00:00'),
        EndsAt: at('2026-02-20T00:00'),
      }),
    ]);
    await expectBadRequest(service.createPromotion(actor, dto()), /superpone/);
  });

  it('permite coincidir con una de otro tipo', async () => {
    const { prisma, service } = setup([
      promoRow({
        Type: 'activity',
        StartsAt: at('2026-02-10T00:00'),
        EndsAt: at('2026-02-20T00:00'),
      }),
    ]);
    await service.createPromotion(actor, dto());
    expect(prisma.promotion.create).toHaveBeenCalled();
  });

  it.each([
    ['con puntos', { bonusPoints: 5 }],
    ['sin VIP', { vipEnabled: false, bonusPoints: 0 }],
    [
      'con modo hasta',
      { vipMode: 'until' as const, vipUntil: '2026-02-20T00:00' },
    ],
  ])('rechaza una promo de actividad %s', async (_, overrides) => {
    const { service } = setup();
    await expectBadRequest(
      service.createPromotion(
        actor,
        dto({ type: 'activity', bonusPoints: 0, ...overrides }),
      ),
      /actividad/,
    );
  });

  it('rechaza una promo de bienvenida que no da nada', async () => {
    const { service } = setup();
    await expectBadRequest(
      service.createPromotion(
        actor,
        dto({ vipEnabled: false, bonusPoints: 0 }),
      ),
      /no da ningún beneficio/,
    );
  });

  it('rechaza fin anterior o igual al inicio', async () => {
    const { service } = setup();
    await expectBadRequest(
      service.createPromotion(actor, dto({ endsAt: '2026-02-01T00:00' })),
      /fin/,
    );
  });

  it('rechaza crear una promo que ya terminó', async () => {
    const { service } = setup();
    await expectBadRequest(
      service.createPromotion(
        actor,
        dto({ startsAt: '2026-01-01T00:00', endsAt: '2026-01-05T00:00' }),
      ),
      /ya pasó/,
    );
  });

  it('rechaza VIP en días sin cantidad de días', async () => {
    const { service } = setup();
    await expectBadRequest(
      service.createPromotion(actor, dto({ vipDays: null })),
      /días/,
    );
  });
});

describe('BenefitsService.updatePromotion', () => {
  it('en una promo vigente no deja cambiar los beneficios', async () => {
    const { service } = setup([promoRow()]);
    await expectBadRequest(
      service.updatePromotion(
        actor,
        1,
        dto({
          name: 'Lanzamiento',
          startsAt: '2026-01-01T00:00',
          endsAt: '2026-01-15T00:00',
          vipDays: 7,
          bonusPoints: 99,
        }),
      ),
      /ya empezó/,
    );
  });

  it('en una promo vigente deja cambiar nombre y fin', async () => {
    const { prisma, service } = setup([promoRow()]);
    await service.updatePromotion(
      actor,
      1,
      dto({
        name: 'Lanzamiento extendido',
        startsAt: '2026-01-01T00:00',
        endsAt: '2026-01-20T00:00',
        vipDays: 7,
        bonusPoints: 50,
      }),
    );
    const data = argOf(prisma.promotion.update).data!;
    expect(data.Name).toBe('Lanzamiento extendido');
    expect(data.EndsAt).toEqual(at('2026-01-20T00:00'));
    expect(argOf(prisma.adminAuditLog.create).data!.Action).toBe(
      'promotion.update',
    );
  });

  it('no deja editar una promo terminada o cancelada', async () => {
    const ended = promoRow({ EndsAt: at('2026-01-05T00:00') });
    const { service } = setup([ended, promoRow({ Id: 2, Cancelled: true })]);
    await expectBadRequest(
      service.updatePromotion(actor, 1, dto()),
      /terminada/,
    );
    await expectBadRequest(
      service.updatePromotion(actor, 2, dto()),
      /cancelada/,
    );
  });
});

describe('BenefitsService cancelar y borrar', () => {
  it('no deja borrar una promo vigente', async () => {
    const { service } = setup([promoRow()]);
    await expectBadRequest(service.deletePromotion(actor, 1), /cancelala/);
  });

  it('borra una promo programada y lo audita', async () => {
    const { prisma, service } = setup([
      promoRow({
        StartsAt: at('2026-02-01T00:00'),
        EndsAt: at('2026-02-10T00:00'),
      }),
    ]);
    await service.deletePromotion(actor, 1);
    expect(prisma.promotion.delete).toHaveBeenCalled();
    expect(argOf(prisma.adminAuditLog.create).data!.Action).toBe(
      'promotion.delete',
    );
  });

  it('cancela una promo vigente', async () => {
    const { prisma, service } = setup([promoRow()]);
    await service.cancelPromotion(actor, 1);
    expect(argOf(prisma.promotion.update).data!.Cancelled).toBe(true);
    expect(argOf(prisma.adminAuditLog.create).data!.Action).toBe(
      'promotion.cancel',
    );
  });
});

describe('BenefitsService.welcomeForRegistration', () => {
  it('con promo de bienvenida vigente otorga su VIP', async () => {
    const { service } = setup([promoRow({ Id: 4 })]);
    const result = await service.welcomeForRegistration();
    expect(result.accountLevel).toBe(2);
    expect(result.expiresAt).toEqual(new Date(now.getTime() + 7 * DAY));
    expect(result.grant).toEqual({ promotionId: 4, days: 7 });
  });

  it('sin VIP configurado deja la cuenta sin VIP', async () => {
    const { service } = setup([], null);
    const result = await service.welcomeForRegistration();
    expect(result).toEqual({ accountLevel: 0, expiresAt: now, grant: null });
  });
});

describe('BenefitsService.updateDefaults', () => {
  it('rechaza VIP por días sin días', async () => {
    const { service } = setup();
    await expectBadRequest(
      service.updateDefaults(actor, {
        vipEnabled: true,
        vipMode: 'days',
        vipDays: null,
        bonusPoints: 0,
      }),
      /días/,
    );
  });

  it('guarda la fila 1 y audita el antes y el después', async () => {
    const { prisma, service } = setup();
    await service.updateDefaults(actor, {
      vipEnabled: true,
      vipMode: 'days',
      vipDays: 3,
      bonusPoints: 10,
    });
    const args = argOf(prisma.newPlayerBenefits.upsert);
    expect(args.where).toEqual({ Id: 1 });
    expect(args.update).toMatchObject({
      VipEnabled: true,
      VipDays: 3,
      BonusPoints: 10,
    });
    const audit = argOf(prisma.adminAuditLog.create).data!;
    expect(audit.Action).toBe('benefits.default.update');
    expect(JSON.parse(audit.Details as string)).toHaveProperty('from');
  });
});
