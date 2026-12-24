import { LegalService } from './legal.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../../common/email/email.service', () => ({
  EmailService: class {},
}));

type Where = { where: Record<string, unknown> };
type CreateArgs = { data: Record<string, unknown> };
type NoticeData = { review: { alerts: string[] } };

const now = new Date('2026-01-05T12:00:00Z');

function paymentRow(overrides: Record<string, unknown> = {}) {
  return {
    Id: 7,
    AccountId: 'eva',
    PlanLevel: 2,
    Days: 30,
    Amount: { toFixed: () => '1000.00' },
    Currency: 'ARS',
    Status: 'approved',
    Delivered: true,
    Revoked: false,
    PaidAt: new Date('2026-01-01T10:00:00Z'),
    DeliveredAt: new Date('2026-01-01T10:01:00Z'),
    MpPaymentId: '123456',
    ...overrides,
  };
}

function setup() {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([{ now }]),
    payment: { findFirst: jest.fn<Promise<unknown>, [Where]>() },
    withdrawalRequest: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn<Promise<unknown>, [CreateArgs]>().mockResolvedValue({}),
    },
  };
  const email = {
    sendWithdrawalReceipt: jest.fn().mockResolvedValue({}),
    sendWithdrawalNotice: jest
      .fn<Promise<unknown>, [unknown, NoticeData]>()
      .mockResolvedValue({}),
  };
  const service = new LegalService(prisma as never, email as never);
  return { prisma, email, service };
}

describe('LegalService.review', () => {
  it('busca primero por N.º de operación', async () => {
    const { prisma, service } = setup();
    prisma.payment.findFirst.mockResolvedValueOnce(paymentRow());

    const review = await service.review('a@b.com', 'eva', '123456');

    expect(prisma.payment.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.payment.findFirst.mock.calls[0][0].where).toEqual({
      OR: [{ MpPaymentId: '123456' }, { NpPaymentId: '123456' }],
    });
    expect(review.payment?.Id).toBe(7);
    expect(review.check).toEqual({ flags: [], daysSincePurchase: 4 });
  });

  it('sin operación usa la cuenta y después el correo', async () => {
    const { prisma, service } = setup();
    prisma.payment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(paymentRow());

    await service.review('a@b.com', 'eva', '');

    const wheres = prisma.payment.findFirst.mock.calls.map((c) => c[0].where);
    expect(wheres).toEqual([
      { AccountId: 'eva', PaidAt: { not: null } },
      { PayerEmail: 'a@b.com', PaidAt: { not: null } },
    ]);
  });

  it('cuenta pedidos previos y duplicados', async () => {
    const { prisma, service } = setup();
    prisma.payment.findFirst.mockResolvedValueOnce(paymentRow());
    prisma.withdrawalRequest.count
      .mockResolvedValueOnce(1) // mismo pago
      .mockResolvedValueOnce(2); // previos en 90 días

    const review = await service.review('a@b.com', '', '123456');

    expect(review.priorRequests).toBe(2);
    expect(review.check.flags).toEqual(['duplicate', 'repeat']);
  });

  it('si la revisión falla, el pedido se guarda igual con check_error', async () => {
    const { prisma, email, service } = setup();
    prisma.$queryRaw.mockRejectedValueOnce(new Error('sin base'));
    jest.spyOn(service['logger'], 'error').mockImplementation(() => {});
    process.env.SUPPORT_EMAIL = 'staff@example.com';

    const result = await service.requestWithdrawal(
      { email: 'a@b.com', account: 'eva' },
      '1.2.3.4',
    );

    expect(result.code).toMatch(/^ARR-/);
    expect(prisma.withdrawalRequest.create.mock.calls[0][0].data).toMatchObject(
      { CheckFlags: 'check_error', PaymentId: null, PriorRequests: 0 },
    );
    expect(
      email.sendWithdrawalNotice.mock.calls[0][1].review.alerts,
    ).toHaveLength(1);
  });
});

describe('LegalService con pagos en USDT', () => {
  it('el aviso al staff muestra el monto en USDT y el N.º de NOWPayments', async () => {
    const { prisma, email, service } = setup();
    prisma.payment.findFirst.mockResolvedValue(
      paymentRow({
        Amount: { toFixed: () => '3.00' },
        Currency: 'USD',
        MpPaymentId: null,
        NpPaymentId: '900',
      }),
    );

    await service.requestWithdrawal(
      { email: 'a@b.com', account: 'eva', operation: '900' },
      '1.2.3.4',
    );

    const notice = JSON.stringify(email.sendWithdrawalNotice.mock.calls[0][1]);
    expect(notice).toContain('3,00 USDT');
    expect(notice).toContain('["N.º de operación","900"]');
  });
});
