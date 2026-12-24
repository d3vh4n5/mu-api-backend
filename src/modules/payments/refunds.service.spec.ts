import { BadGatewayException, ConflictException } from '@nestjs/common';
import { MpRequestError } from './mercadopago.client';
import { RefundsService } from './refunds.service';
import { refundBlocker, salesEnabled } from './refund-rules';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const actor = { username: 'HansAdmin' };

type RefundRow = {
  Id: number;
  PaymentId: number;
  MpPaymentId: string;
  MpRefundId: string | null;
  IdempotencyKey: string;
  Status: string;
  Reason: string;
};

function payment(overrides: object = {}) {
  return {
    Id: 1,
    PublicId: ID.toUpperCase(),
    AccountId: 'player',
    Amount: 2500,
    Currency: 'ARS',
    Status: 'approved',
    StatusDetail: 'accredited',
    MpPaymentId: '555',
    PaidAt: new Date(),
    Delivered: true,
    Revoked: false,
    ...overrides,
  };
}

/** Base falsa con una sola devolución, que respeta la unicidad y los estados. */
function setup(opts: { payment?: object; row?: RefundRow; mp?: object } = {}) {
  let row: RefundRow | null = opts.row ?? null;
  const pay = payment(opts.payment);
  const prisma = {
    payment: { findUnique: jest.fn(() => Promise.resolve(pay)) },
    paymentRefund: {
      findUnique: jest.fn(() => Promise.resolve(row && { ...row })),
      findUniqueOrThrow: jest.fn(() => Promise.resolve({ ...row })),
      findMany: jest.fn(() =>
        Promise.resolve(row ? [{ ...row, Payment: pay }] : []),
      ),
      create: jest.fn(({ data }: { data: Omit<RefundRow, 'Id'> }) => {
        if (row) {
          return Promise.reject(
            Object.assign(new Error('unique'), { code: 'P2002' }),
          );
        }
        row = { ...data, Id: 1, Status: 'processing', MpRefundId: null };
        return Promise.resolve({ ...row });
      }),
    },
    $executeRaw: jest.fn((sql: TemplateStringsArray, ...v: unknown[]) => {
      const text = sql.join('?');
      if (text.includes('[IdempotencyKey] = ?')) {
        if (!row || !['rejected', 'uncertain'].includes(row.Status)) {
          return Promise.resolve(0);
        }
        row = { ...row, Status: 'processing', IdempotencyKey: v[0] as string };
      } else if (text.includes('[MpRefundId] = COALESCE') && row) {
        row = {
          ...row,
          Status: v[0] as string,
          MpRefundId: (v[1] as string | null) ?? row.MpRefundId,
        };
      }
      return Promise.resolve(1);
    }),
    adminAuditLog: { create: jest.fn(() => Promise.resolve({})) },
  };
  const mp = {
    enabled: true,
    getPayment: jest.fn(() =>
      Promise.resolve({
        id: 555,
        status: 'approved',
        transaction_amount: 2500,
        currency_id: 'ARS',
        ...opts.mp,
      }),
    ),
    refundPayment: jest.fn((id: string, key: string) =>
      Promise.resolve({ id: 99, status: 'approved', key, of: id }),
    ),
    listRefunds: jest.fn(() => Promise.resolve([] as object[])),
  };
  const payments = {
    applyRefund: jest.fn(() => Promise.resolve({})),
    sendRefundMail: jest.fn(() => Promise.resolve()),
    syncMpPayment: jest.fn(() => Promise.resolve({})),
  };
  const service = new RefundsService(
    prisma as never,
    mp as never,
    payments as never,
  );
  return { service, mp, payments, prisma, row: () => row };
}

describe('RefundsService', () => {
  it('devuelve, guarda el número y aplica la devolución', async () => {
    const t = setup();
    await expect(t.service.refund(actor, ID, 'Relanzamiento')).resolves.toEqual(
      expect.objectContaining({ status: 'approved', refundId: '99' }),
    );
    expect(t.row()).toMatchObject({ Status: 'approved', MpRefundId: '99' });
    expect(t.payments.applyRefund).toHaveBeenCalledTimes(1);
    expect(t.payments.sendRefundMail).not.toHaveBeenCalled();
  });

  it('dos pedidos a la vez llaman una sola vez a Mercado Pago', async () => {
    const t = setup();
    const results = await Promise.allSettled([
      t.service.refund(actor, ID, 'uno'),
      t.service.refund(actor, ID, 'dos'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(t.mp.refundPayment).toHaveBeenCalledTimes(1);
  });

  it('un timeout queda incierto y el reintento usa la misma clave', async () => {
    const t = setup();
    t.mp.refundPayment.mockRejectedValueOnce(new MpRequestError('x', null));
    await expect(t.service.refund(actor, ID, 'r1')).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(t.row()?.Status).toBe('uncertain');
    expect(t.payments.applyRefund).not.toHaveBeenCalled();
    await t.service.refund(actor, ID, 'r1');
    const [first, second] = t.mp.refundPayment.mock.calls;
    expect(second[1]).toBe(first[1]);
  });

  it('un rechazo no toca el VIP y el reintento usa otra clave', async () => {
    const t = setup();
    t.mp.refundPayment.mockRejectedValueOnce(
      new MpRequestError('x', 400, 'Insufficient balance'),
    );
    await expect(t.service.refund(actor, ID, 'r1')).rejects.toThrow(
      /Insufficient balance/,
    );
    expect(t.row()?.Status).toBe('rejected');
    expect(t.payments.applyRefund).not.toHaveBeenCalled();
    await t.service.refund(actor, ID, 'r1');
    const [first, second] = t.mp.refundPayment.mock.calls;
    expect(second[1]).not.toBe(first[1]);
  });

  it('consulta a MP una incierta y la cierra sin volver a devolver', async () => {
    const t = setup({
      row: {
        Id: 1,
        PaymentId: 1,
        MpPaymentId: '555',
        MpRefundId: null,
        IdempotencyKey: 'k',
        Status: 'uncertain',
        Reason: 'r',
      },
    });
    t.mp.listRefunds.mockResolvedValue([{ id: 77, status: 'approved' }]);
    await t.service.settle();
    expect(t.row()).toMatchObject({ Status: 'approved', MpRefundId: '77' });
    expect(t.payments.applyRefund).toHaveBeenCalledTimes(1);
    expect(t.mp.refundPayment).not.toHaveBeenCalled();
  });

  it.each([
    ['reclamo abierto', { status: 'in_mediation' }],
    ['ya devuelto', { status: 'refunded' }],
    ['devolución parcial', { transaction_amount_refunded: 100 }],
    ['otro monto', { transaction_amount: 9 }],
  ])('no devuelve si MP informa: %s', async (_name, mp) => {
    const t = setup({ mp });
    await expect(t.service.refund(actor, ID, 'r1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(t.mp.refundPayment).not.toHaveBeenCalled();
    expect(t.row()).toBeNull();
  });

  it('si no había VIP para quitar, avisa igual', async () => {
    const t = setup({ payment: { Delivered: false } });
    await t.service.refund(actor, ID, 'r1');
    expect(t.payments.sendRefundMail).toHaveBeenCalledWith(1);
  });
});

describe('refundBlocker', () => {
  it('solo deja pasar pagos aprobados, sin dudas y dentro del plazo', () => {
    expect(refundBlocker(payment())).toBeNull();
    for (const bad of [
      { Status: 'refunded' },
      { Status: 'charged_back' },
      { Status: 'pending' },
      { MpPaymentId: null },
      { StatusDetail: 'in_mediation' },
      { StatusDetail: 'amount_mismatch' },
      { StatusDetail: 'partially_refunded' },
      { PaidAt: new Date(Date.now() - 181 * 86_400_000) },
    ]) {
      expect(refundBlocker(payment(bad))).toEqual(expect.any(String));
    }
  });

  it('un pago en USDT se devuelve a mano', () => {
    expect(refundBlocker(payment({ Provider: 'nowpayments' }))).toBe(
      'Pago en USDT: devolvelo a mano',
    );
  });

  it('MP_SALES_ENABLED=false pausa las ventas', () => {
    expect(salesEnabled({})).toBe(true);
    expect(salesEnabled({ MP_SALES_ENABLED: 'false' })).toBe(false);
  });
});
