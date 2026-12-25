import {
  BadRequestException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { NpPayment } from './nowpayments.client';
import { UsdtPaymentsService } from './usdt-payments.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const PUBLIC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function row(overrides: Record<string, unknown> = {}) {
  return {
    Id: 1,
    PublicId: PUBLIC_ID.toUpperCase(),
    AccountId: 'player',
    PlanLevel: 2,
    Days: 15,
    Amount: 3,
    Currency: 'USD',
    Provider: 'nowpayments',
    Status: 'created',
    StatusDetail: null as string | null,
    NpPaymentId: '900',
    PayAddress: '0xabc',
    PayAmount: 3,
    PayinHash: null as string | null,
    ActuallyPaid: null as number | null,
    Delivered: false,
    Revoked: false,
    ...overrides,
  };
}

/** Prisma falso: guarda una sola orden y aplica los UPDATE de estado. */
function setup(
  initial: ReturnType<typeof row> | null,
  opts: { enabled?: boolean; open?: number } = {},
) {
  let current = initial ? { ...initial } : null;
  const notes: string[] = [];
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
          };
        }
        if (current && sql.includes("SET [Status] = 'cancelled'")) {
          current = { ...current, Status: 'cancelled' };
        }
        if (current && sql.includes('SET [PayinHash] = ')) {
          current = {
            ...current,
            PayinHash: values[0] as string | null,
            ActuallyPaid: values[1] as number | null,
          };
        }
        if (current && sql.includes('SET [NpPaymentId] = ?')) {
          current = {
            ...current,
            NpPaymentId: values[0] as string,
            PayAddress: values[1] as string,
            PayAmount: values[2] as number,
          };
        }
        return Promise.resolve(1);
      },
    ),
    payment: {
      create: jest.fn(() => Promise.resolve(row())),
      findFirst: jest.fn(({ where }: { where: { NpPaymentId: string } }) =>
        Promise.resolve(
          current?.NpPaymentId === where.NpPaymentId ? current : null,
        ),
      ),
      findUnique: jest.fn(() => Promise.resolve(current)),
      findUniqueOrThrow: jest.fn(() => Promise.resolve(current)),
    },
  };
  const np = {
    enabled: opts.enabled ?? true,
    createPayment: jest.fn(() => Promise.resolve(npPayment())),
    getPayment: jest.fn(),
  };
  const payments = {
    deliver: jest.fn(() => Promise.resolve(true)),
    revoke: jest.fn(() => Promise.resolve(true)),
    event: jest.fn(
      (_id: unknown, _mp: unknown, _src: unknown, data: { note?: string }) => {
        notes.push(data.note ?? '');
        return Promise.resolve();
      },
    ),
  };
  const service = new UsdtPaymentsService(
    prisma as never,
    np as never,
    payments as never,
  );
  return { service, prisma, np, payments, notes, get: () => current };
}

function npPayment(overrides: Partial<NpPayment> = {}): NpPayment {
  return {
    payment_id: '900',
    payment_status: 'waiting',
    pay_address: '0xabc',
    pay_amount: 3,
    price_amount: 3,
    price_currency: 'usdtbsc',
    pay_currency: 'usdtbsc',
    ...overrides,
  };
}

const buyer = { username: 'player' };

/** Sincroniza la orden con un cobro en el estado dado. */
async function syncWith(
  initial: ReturnType<typeof row>,
  payment: Partial<NpPayment>,
) {
  const ctx = setup(initial);
  ctx.np.getPayment.mockResolvedValue(npPayment(payment));
  await ctx.service.sync('900', 'webhook');
  return ctx;
}

describe('UsdtPaymentsService.createCheckout', () => {
  const env = process.env.MP_SALES_ENABLED;
  afterEach(() => {
    process.env.MP_SALES_ENABLED = env;
  });

  it('crea la orden con el precio en USDT del catálogo', async () => {
    const { service, prisma, get } = setup(row({ NpPaymentId: null }));
    const result = await service.createCheckout(buyer, 2, 15);

    expect(prisma.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        Provider: 'nowpayments',
        Amount: 3,
        Currency: 'USD',
        Days: 15,
      }) as unknown,
    });
    expect(get()).toMatchObject({
      NpPaymentId: '900',
      PayAddress: '0xabc',
      PayAmount: 3,
    });
    expect(result).toEqual({ id: PUBLIC_ID });
  });

  it('no vende 7 días', async () => {
    const { service } = setup(null);
    await expect(service.createCheckout(buyer, 2, 7)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('no vende si está deshabilitado', async () => {
    const { service } = setup(null, { enabled: false });
    await expect(service.createCheckout(buyer, 2, 15)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('no vende con las ventas pausadas', async () => {
    process.env.MP_SALES_ENABLED = 'false';
    const { service } = setup(null);
    await expect(service.createCheckout(buyer, 2, 15)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('limita a 5 órdenes abiertas por hora', async () => {
    const { service } = setup(null, { open: 5 });
    await expect(service.createCheckout(buyer, 2, 15)).rejects.toBeInstanceOf(
      HttpException,
    );
  });

  it('si NOWPayments falla, la orden queda cancelled', async () => {
    const { service, np, get } = setup(row({ NpPaymentId: null }));
    np.createPayment.mockRejectedValue(new Error('caído'));
    await expect(service.createCheckout(buyer, 2, 15)).rejects.toThrow('caído');
    expect(get()?.Status).toBe('cancelled');
  });
});

describe('UsdtPaymentsService.sync', () => {
  it('finished acredita una vez', async () => {
    const first = await syncWith(row(), { payment_status: 'finished' });
    expect(first.get()?.Status).toBe('approved');
    expect(first.payments.deliver).toHaveBeenCalledTimes(1);

    const again = await syncWith(row({ Status: 'approved', Delivered: true }), {
      payment_status: 'finished',
    });
    expect(again.payments.deliver).not.toHaveBeenCalled();
  });

  it('no acredita si el precio no coincide', async () => {
    const ctx = await syncWith(row(), {
      payment_status: 'finished',
      price_amount: 1,
    });
    expect(ctx.get()?.StatusDetail).toBe('amount_mismatch');
    expect(ctx.payments.deliver).not.toHaveBeenCalled();
  });

  it('partially_paid no acredita', async () => {
    const ctx = await syncWith(row(), { payment_status: 'partially_paid' });
    expect(ctx.get()).toMatchObject({
      Status: 'pending',
      StatusDetail: 'partially_paid',
    });
    expect(ctx.payments.deliver).not.toHaveBeenCalled();
  });

  it('un pago incompleto no se marca vencido', async () => {
    const ctx = await syncWith(
      row({ Status: 'pending', StatusDetail: 'partially_paid' }),
      { payment_status: 'expired' },
    );
    expect(ctx.get()?.Status).toBe('pending');
  });

  it('una orden sin pagar se marca vencida', async () => {
    const ctx = await syncWith(row(), { payment_status: 'expired' });
    expect(ctx.get()?.Status).toBe('expired');
  });

  it('finished sobre una orden expired acredita', async () => {
    const ctx = await syncWith(row({ Status: 'expired' }), {
      payment_status: 'finished',
    });
    expect(ctx.payments.deliver).toHaveBeenCalledTimes(1);
  });

  it('guarda el hash de la transacción y cuánto llegó', async () => {
    const ctx = await syncWith(row(), {
      payment_status: 'finished',
      actually_paid: 3.000453,
      payin_hash: '0x9e54',
    });
    expect(ctx.get()).toMatchObject({
      PayinHash: '0x9e54',
      ActuallyPaid: 3.000453,
    });
  });

  it('completa el hash de un pago ya acreditado al reconsultar', async () => {
    const ctx = await syncWith(row({ Status: 'approved', Delivered: true }), {
      payment_status: 'finished',
      actually_paid: 3.000453,
      payin_hash: '0x9e54',
    });
    expect(ctx.get()?.PayinHash).toBe('0x9e54');
    expect(ctx.payments.deliver).not.toHaveBeenCalled();
  });

  it('el depósito repetido deja su hash en el historial', async () => {
    const ctx = setup(row());
    ctx.np.getPayment.mockResolvedValue(
      npPayment({
        payment_id: '901',
        parent_payment_id: '900',
        payment_status: 'finished',
        actually_paid: 1,
        payin_hash: '0xotro',
      }),
    );
    await ctx.service.sync('901', 'webhook');
    expect(ctx.notes.join()).toContain('0xotro');
    expect(ctx.get()?.PayinHash).toBeNull();
  });

  it('un depósito repetido no acredita y queda para revisar', async () => {
    const ctx = setup(row());
    ctx.np.getPayment.mockResolvedValue(
      npPayment({
        payment_id: '901',
        parent_payment_id: '900',
        payment_status: 'finished',
      }),
    );
    await ctx.service.sync('901', 'webhook');
    expect(ctx.payments.deliver).not.toHaveBeenCalled();
    expect(ctx.notes.join()).toContain('revisar');
  });

  it('el aviso firmado marca el depósito repetido aunque la consulta no lo diga', async () => {
    const ctx = setup(row());
    ctx.np.getPayment.mockResolvedValue(
      npPayment({ payment_id: '901', payment_status: 'finished' }),
    );
    await ctx.service.sync('901', 'webhook', '900');
    expect(ctx.payments.deliver).not.toHaveBeenCalled();
    expect(ctx.notes.join()).toContain('revisar');
    expect(ctx.payments.event.mock.calls[0][0]).toBe(1);
  });

  it('un cobro desconocido de una orden queda en su historial, sin acreditar', async () => {
    const ctx = setup(row());
    ctx.np.getPayment.mockResolvedValue(
      npPayment({
        payment_id: '901',
        order_id: PUBLIC_ID,
        payment_status: 'finished',
      }),
    );
    await ctx.service.sync('901', 'webhook');
    expect(ctx.payments.deliver).not.toHaveBeenCalled();
    expect(ctx.notes.join()).toContain('revisar');
    expect(ctx.payments.event.mock.calls[0][0]).toBe(1);
  });

  it('un pago incompleto deja registrado cuánto llegó', async () => {
    const ctx = await syncWith(row(), {
      payment_status: 'partially_paid',
      actually_paid: 0.1,
    });
    expect(ctx.notes.join()).toContain('llegaron 0.1 de 3 USDT');
  });

  it('refunded de un pago acreditado quita el VIP', async () => {
    const ctx = await syncWith(row({ Status: 'approved', Delivered: true }), {
      payment_status: 'refunded',
    });
    expect(ctx.payments.revoke).toHaveBeenCalledTimes(1);
  });
});

describe('UsdtPaymentsService.statusForAccount', () => {
  it('devuelve los datos para pagar', async () => {
    const ctx = setup(row());
    ctx.np.getPayment.mockResolvedValue(npPayment());
    await expect(
      ctx.service.statusForAccount('player', PUBLIC_ID),
    ).resolves.toEqual({
      id: PUBLIC_ID,
      days: 15,
      amount: 3,
      payAmount: 3,
      payAddress: '0xabc',
      network: 'BEP20',
      status: 'created',
      statusDetail: null,
      delivered: false,
    });
  });

  it('otra cuenta no ve la orden', async () => {
    const { service } = setup(row());
    await expect(
      service.statusForAccount('otro', PUBLIC_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
