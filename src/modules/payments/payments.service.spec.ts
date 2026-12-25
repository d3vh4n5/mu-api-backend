import {
  BadRequestException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import type { MpPayment } from './mercadopago.client';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const PUBLIC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

type Row = {
  Id: number;
  PublicId: string;
  AccountId: string;
  Product: string;
  PlanLevel: number;
  Days: number;
  Amount: number;
  Currency: string;
  Status: string;
  StatusDetail: string | null;
  MpPaymentId: string | null;
  Delivered: boolean;
  Revoked: boolean;
  Provider?: string;
  NpPaymentId?: string | null;
};

function row(overrides: Partial<Row> = {}): Row {
  return {
    Id: 1,
    PublicId: PUBLIC_ID.toUpperCase(),
    AccountId: 'player',
    Product: 'vip',
    PlanLevel: 2,
    Days: 7,
    Amount: 2500,
    Currency: 'ARS',
    Status: 'created',
    StatusDetail: null,
    MpPaymentId: null,
    Delivered: false,
    Revoked: false,
    ...overrides,
  };
}

/** Prisma falso: guarda una sola orden y aplica los UPDATE de estado. */
function setup(
  initial: Row | null,
  opts: { enabled?: boolean; open?: number } = {},
) {
  let current = initial ? { ...initial } : null;
  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve([{ open: opts.open ?? 0 }])),
    $executeRaw: jest.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join('?');
        if (current && sql.includes('SET [Status] = ?')) {
          current = {
            ...current,
            Status: values[0] as string,
            StatusDetail: values[1] as string | null,
            MpPaymentId: values[2] as string,
          };
        }
        return Promise.resolve(1);
      },
    ),
    payment: {
      create: jest.fn(() => Promise.resolve(row())),
      findUnique: jest.fn(() => Promise.resolve(current)),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(current)),
    },
    paymentRefund: { findUnique: jest.fn(() => Promise.resolve(null)) },
    paymentEvent: { create: jest.fn(() => Promise.resolve({})) },
  };
  const mp = {
    enabled: opts.enabled ?? true,
    createPreference: jest.fn(() =>
      Promise.resolve({ id: 'pref-1', init_point: 'https://mp/checkout' }),
    ),
    getPayment: jest.fn(),
    searchByReference: jest.fn(),
  };
  const service = new PaymentsService(prisma as never, mp as never);
  const deliver = jest.spyOn(service, 'deliver').mockResolvedValue(true);
  const revoke = jest.spyOn(service, 'revoke').mockResolvedValue(true);
  return { service, prisma, mp, deliver, revoke, get: () => current };
}

function mpPayment(overrides: Partial<MpPayment> = {}): MpPayment {
  return {
    id: 555,
    status: 'approved',
    status_detail: 'accredited',
    external_reference: PUBLIC_ID,
    transaction_amount: 2500,
    currency_id: 'ARS',
    payment_method_id: 'visa',
    ...overrides,
  };
}

const buyer = { username: 'player', name: 'Juan', email: 'j@example.com' };

describe('PaymentsService.createCheckout', () => {
  it('rechaza un plan o duración que no está a la venta', async () => {
    const { service } = setup(null);
    await expect(service.createCheckout(buyer, 2, 999)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('no cobra si Mercado Pago está deshabilitado', async () => {
    const { service } = setup(null, { enabled: false });
    await expect(service.createCheckout(buyer, 2, 7)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('limita las órdenes abiertas por hora', async () => {
    const { service } = setup(null, { open: 5 });
    await expect(service.createCheckout(buyer, 2, 7)).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('crea la orden con el precio del catálogo y devuelve el link', async () => {
    const { service, prisma, mp } = setup(null);
    const result = await service.createCheckout(buyer, 2, 7);

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        AccountId: 'player',
        Days: 7,
        Amount: 2500,
      }) as unknown,
    });
    expect(mp.createPreference).toHaveBeenCalledWith(
      expect.objectContaining({
        externalReference: PUBLIC_ID,
        unitPrice: 2500,
      }),
    );
    expect(result).toEqual({ id: PUBLIC_ID, url: 'https://mp/checkout' });
  });
});

describe('PaymentsService.syncMpPayment', () => {
  it('acredita un pago aprobado con el monto correcto', async () => {
    const ctx = setup(row());
    ctx.mp.getPayment.mockResolvedValue(mpPayment());

    await ctx.service.syncMpPayment('555', 'webhook');

    expect(ctx.get()?.Status).toBe('approved');
    expect(ctx.deliver).toHaveBeenCalledTimes(1);
  });

  it('no acredita si el monto no coincide', async () => {
    const ctx = setup(row());
    ctx.mp.getPayment.mockResolvedValue(mpPayment({ transaction_amount: 10 }));

    await ctx.service.syncMpPayment('555', 'webhook');

    expect(ctx.get()?.StatusDetail).toBe('amount_mismatch');
    expect(ctx.deliver).not.toHaveBeenCalled();
  });

  it('un pago pendiente no acredita', async () => {
    const ctx = setup(row());
    ctx.mp.getPayment.mockResolvedValue(mpPayment({ status: 'in_process' }));

    await ctx.service.syncMpPayment('555', 'webhook');

    expect(ctx.get()?.Status).toBe('pending');
    expect(ctx.deliver).not.toHaveBeenCalled();
  });

  it('un webhook repetido de un pago ya acreditado no vuelve a acreditar', async () => {
    const ctx = setup(
      row({ Status: 'approved', MpPaymentId: '555', Delivered: true }),
    );
    ctx.mp.getPayment.mockResolvedValue(mpPayment());

    await ctx.service.syncMpPayment('555', 'webhook');

    expect(ctx.deliver).not.toHaveBeenCalled();
  });

  it('un reembolso de un pago acreditado quita el VIP', async () => {
    const ctx = setup(
      row({ Status: 'approved', MpPaymentId: '555', Delivered: true }),
    );
    ctx.mp.getPayment.mockResolvedValue(mpPayment({ status: 'refunded' }));

    await ctx.service.syncMpPayment('555', 'webhook');

    expect(ctx.get()?.Status).toBe('refunded');
    expect(ctx.revoke).toHaveBeenCalledTimes(1);
  });

  it('un segundo pago sobre una orden ya cobrada no la modifica', async () => {
    const ctx = setup(
      row({ Status: 'approved', MpPaymentId: '555', Delivered: true }),
    );
    ctx.mp.getPayment.mockResolvedValue(mpPayment({ id: 777 }));

    await ctx.service.syncMpPayment('777', 'webhook');

    expect(ctx.get()?.MpPaymentId).toBe('555');
    expect(ctx.deliver).not.toHaveBeenCalled();
    expect(ctx.prisma.paymentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        Note: expect.stringContaining('Otro pago') as unknown,
      }) as unknown,
    });
  });

  it('ignora pagos de MP sin una orden propia', async () => {
    const ctx = setup(null);
    ctx.mp.getPayment.mockResolvedValue(
      mpPayment({ external_reference: 'otra-cosa' }),
    );

    await expect(
      ctx.service.syncMpPayment('555', 'webhook'),
    ).resolves.toBeNull();
    expect(ctx.deliver).not.toHaveBeenCalled();
  });

  it('rechaza ids que no son numéricos', async () => {
    const ctx = setup(null);
    await expect(
      ctx.service.syncMpPayment('1; DROP TABLE', 'webhook'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.mp.getPayment).not.toHaveBeenCalled();
  });
});

describe('PaymentsService.detailForAccount', () => {
  it('no muestra pagos de otra cuenta', async () => {
    const ctx = setup(row({ AccountId: 'otro' }));
    await expect(
      ctx.service.detailForAccount('player', PUBLIC_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza ids con formato inválido sin consultar la base', async () => {
    const ctx = setup(row());
    await expect(
      ctx.service.detailForAccount('player', 'no-es-un-guid'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ctx.prisma.payment.findUnique).not.toHaveBeenCalled();
  });
});

describe('PaymentsService.detailForAdmin', () => {
  function detailSetup(overrides: Partial<Row> & Record<string, unknown>) {
    const ctx = setup(row(overrides));
    Object.assign(ctx.prisma, {
      mEMB_INFO: {
        findFirst: jest.fn(() =>
          Promise.resolve({
            AccountLevel: 2,
            AccountExpireDate: new Date('2027-01-08T16:07:00Z'),
          }),
        ),
      },
    });
    Object.assign(ctx.prisma.paymentEvent, {
      findMany: jest.fn(() => Promise.resolve([])),
    });
    return ctx;
  }

  it('la cuenta es el nombre y el VIP actual va aparte', async () => {
    const ctx = detailSetup({});
    const detail = await ctx.service.detailForAdmin(PUBLIC_ID);
    expect(detail.account).toBe('player');
    expect(detail.accountVip).toEqual({
      accountLevel: 2,
      expiresAt: new Date('2027-01-08T16:07:00Z'),
    });
  });

  it('un pago en USDT trae los datos para validar el comprobante', async () => {
    const ctx = detailSetup({
      Provider: 'nowpayments',
      NpPaymentId: '6369669080',
      PayAddress: '0x4E29',
      PayAmount: '3',
      PayinHash: '0x9e54',
      ActuallyPaid: '3.000453',
    });
    const detail = await ctx.service.detailForAdmin(PUBLIC_ID);
    expect(detail).toMatchObject({
      payAddress: '0x4E29',
      payAmount: 3,
      payinHash: '0x9e54',
      actuallyPaid: 3.000453,
    });
  });
});

describe('PaymentsService.reconcile', () => {
  function reconcileSetup() {
    const prisma = {
      $queryRaw: jest.fn(() => Promise.resolve([])),
      $executeRaw: jest.fn(() => Promise.resolve(0)),
    };
    const mp = { enabled: true };
    const service = new PaymentsService(prisma as never, mp as never);
    const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?');
    return { service, prisma, sqlOf };
  }

  it('revisa los pendientes viejos solo una vez por día', async () => {
    const { service, prisma, sqlOf } = reconcileSetup();
    const staleQueries = () =>
      (prisma.$queryRaw.mock.calls as unknown[][]).filter((c) =>
        sqlOf(c).includes('<= DATEADD(HOUR, -72'),
      ).length;

    await service.reconcile();
    expect(staleQueries()).toBe(1);

    await service.reconcile();
    expect(staleQueries()).toBe(1);
  });

  it('vence las órdenes sin pagar de más de 24 h', async () => {
    const { service, prisma, sqlOf } = reconcileSetup();
    await service.reconcile();
    const updates = (prisma.$executeRaw.mock.calls as unknown[][]).map(sqlOf);
    expect(
      updates.some((sql) => sql.includes("SET [Status] = 'expired'")),
    ).toBe(true);
  });
});

describe('PaymentsService: reclamos, contracargos y mails', () => {
  it('un reclamo (in_mediation) se registra sin quitar el VIP', async () => {
    const ctx = setup(
      row({
        Status: 'approved',
        StatusDetail: 'accredited',
        MpPaymentId: '555',
        Delivered: true,
      }),
    );
    ctx.mp.getPayment.mockResolvedValue(mpPayment({ status: 'in_mediation' }));

    await ctx.service.syncMpPayment('555', 'webhook');

    expect(ctx.get()?.Status).toBe('approved');
    expect(ctx.get()?.StatusDetail).toBe('in_mediation');
    expect(ctx.revoke).not.toHaveBeenCalled();
    expect(ctx.deliver).not.toHaveBeenCalled();
  });

  it('un contracargo sincroniza cada pago afectado', async () => {
    const ctx = setup(null);
    const mp = ctx.mp as unknown as { getChargeback: jest.Mock };
    mp.getChargeback = jest
      .fn()
      .mockResolvedValue({ id: 'cb1', payments: [555, 556] });
    const sync = jest
      .spyOn(ctx.service, 'syncMpPayment')
      .mockResolvedValue(null);

    await ctx.service.syncChargeback('cb1');

    expect(sync).toHaveBeenCalledWith('555', 'webhook');
    expect(sync).toHaveBeenCalledWith('556', 'webhook');
  });

  it('el mail de VIP activo sale una sola vez aunque se intente acreditar dos veces', async () => {
    let delivered = false;
    const tx = {
      // Primer UPDATE marca Delivered; si ya estaba marcado, 0 filas
      $executeRaw: jest.fn((strings: TemplateStringsArray) => {
        if (strings.join('?').includes('SET [Delivered] = 1')) {
          if (delivered) return Promise.resolve(0);
          delivered = true;
        }
        return Promise.resolve(1);
      }),
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      $executeRaw: jest.fn(() => Promise.resolve(1)),
      payment: {
        findUniqueOrThrow: jest.fn(() =>
          Promise.resolve({
            ...row({ Status: 'approved', MpPaymentId: '555' }),
            VipExpiresAfter: new Date(),
          }),
        ),
      },
      mEMB_INFO: {
        findFirst: jest.fn(() =>
          Promise.resolve({
            mail_addr: 'player@example.com',
            memb_name: 'Player',
          }),
        ),
      },
      paymentEvent: { create: jest.fn(() => Promise.resolve({})) },
    };
    const email = {
      sendVipActivatedEmail: jest.fn(() => Promise.resolve({})),
      sendVipRevokedEmail: jest.fn(() => Promise.resolve({})),
    };
    const service = new PaymentsService(
      prisma as never,
      { enabled: true } as never,
      email as never,
    );
    const payment = row({ Status: 'approved', MpPaymentId: '555' });

    await service.deliver(payment as never, 'webhook');
    await service.deliver(payment as never, 'webhook');
    await new Promise((r) => setImmediate(r));

    expect(email.sendVipActivatedEmail).toHaveBeenCalledTimes(1);
    expect(email.sendVipActivatedEmail).toHaveBeenCalledWith(
      { email: 'player@example.com', name: 'Player' },
      expect.objectContaining({ account: 'player', days: 7, operation: '555' }),
    );
    // Acreditación automática y mail registrado como "enviado, sin confirmar"
    expect(tx.$executeRaw.mock.calls[0]).toContain('auto');
    const saved = prisma.$executeRaw.mock.calls as unknown[][];
    expect(saved.some((c) => c.includes('sending'))).toBe(true);
  });

  it('una acreditación del admin queda como manual con su cuenta', async () => {
    const tx = { $executeRaw: jest.fn(() => Promise.resolve(1)) };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      paymentEvent: { create: jest.fn(() => Promise.resolve({})) },
    };
    const service = new PaymentsService(
      prisma as never,
      { enabled: true } as never,
    );
    const payment = row({ Status: 'approved', MpPaymentId: '555' });

    await service.deliver(payment as never, 'admin', 'juan');

    expect(tx.$executeRaw.mock.calls[0]).toContain('admin:juan');
    expect(prisma.paymentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        Source: 'admin',
        Note: expect.stringContaining('manual, por juan'),
      }),
    });
  });
});

describe('PaymentsService con órdenes en USDT', () => {
  const actor = { username: 'admin' };
  const partial = () =>
    row({
      Provider: 'nowpayments',
      Status: 'pending',
      StatusDetail: 'partially_paid',
      Days: 15,
      Amount: 3,
      Currency: 'USD',
    });

  it('la conciliación de Mercado Pago no consulta ni vence órdenes USDT', async () => {
    const { service, prisma } = setup(null);
    prisma.$queryRaw.mockResolvedValue([]);

    await service.reconcile();
    Object.assign(prisma.payment, {
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
    });
    await service.listForAccount('player', {});

    const sql = [
      ...prisma.$queryRaw.mock.calls,
      ...prisma.$executeRaw.mock.calls,
    ].map((call) => (call as unknown as [string[]])[0].join('?'));
    expect(sql).toHaveLength(5);
    for (const q of sql) expect(q).toContain("[Provider] = 'mercadopago'");
  });

  it('el total del mes separa pesos de USDT', async () => {
    const { service, prisma } = setup(null);
    const aggregate = jest.fn(({ where }: { where: { Currency: string } }) =>
      Promise.resolve({
        _sum: { Amount: where.Currency === 'ARS' ? 2500 : 8 },
        _count: { _all: 1 },
      }),
    );
    Object.assign(prisma.payment, {
      aggregate,
      findMany: jest.fn(() => Promise.resolve([])),
      count: jest.fn(() => Promise.resolve(0)),
      groupBy: jest.fn(() => Promise.resolve([])),
    });
    prisma.$queryRaw.mockResolvedValue([{ now: new Date() }] as never);

    const { summary } = await service.listForAdmin({});

    expect(summary.monthApprovedAmount).toBe(2500);
    expect(summary.monthApprovedUsdt).toBe(8);
  });

  it('el admin acepta un pago incompleto dando un motivo', async () => {
    const ctx = setup(partial());
    ctx.prisma.$executeRaw.mockImplementation((strings) => {
      if (strings.join('?').includes("SET [Status] = 'approved'")) {
        Object.assign(ctx.get()!, { Status: 'approved' });
      }
      return Promise.resolve(1);
    });
    Object.assign(ctx.prisma, {
      adminAuditLog: { create: jest.fn(() => Promise.resolve({})) },
    });

    await ctx.service.adminDeliver(actor, PUBLIC_ID, 'faltó un centavo');

    expect(ctx.deliver).toHaveBeenCalledTimes(1);
  });

  it('sin motivo no acepta un pago incompleto', async () => {
    const ctx = setup(partial());
    await expect(
      ctx.service.adminDeliver(actor, PUBLIC_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.deliver).not.toHaveBeenCalled();
  });

  it('expone el proveedor y el número de operación', async () => {
    const ctx = setup(
      row({
        Provider: 'nowpayments',
        NpPaymentId: '900',
        Status: 'approved',
        Delivered: true,
      }),
    );
    await expect(
      ctx.service.detailForAccount('player', PUBLIC_ID),
    ).resolves.toMatchObject({ provider: 'nowpayments', operation: '900' });
  });

  it('el mail muestra el monto en USDT y el id de NOWPayments', async () => {
    const paid = row({
      Provider: 'nowpayments',
      NpPaymentId: '900',
      Status: 'approved',
      Delivered: true,
      Days: 15,
      Amount: 3,
      Currency: 'USD',
    });
    const { prisma, mp } = setup(paid);
    Object.assign(prisma, {
      mEMB_INFO: {
        findFirst: jest.fn(() =>
          Promise.resolve({ mail_addr: 'j@example.com', memb_name: 'Juan' }),
        ),
      },
    });
    const email = {
      sendVipActivatedEmail: jest.fn(() => Promise.resolve({})),
    };
    const service = new PaymentsService(
      prisma as never,
      mp as never,
      email as never,
    );
    Object.assign(prisma, {
      adminAuditLog: { create: jest.fn(() => Promise.resolve({})) },
    });

    await service.adminResendMail(actor, PUBLIC_ID);

    expect(email.sendVipActivatedEmail).toHaveBeenCalledWith(
      expect.anything() as unknown,
      expect.objectContaining({
        amount: '3,00 USDT',
        operation: '900',
      }) as unknown,
    );
  });
});
