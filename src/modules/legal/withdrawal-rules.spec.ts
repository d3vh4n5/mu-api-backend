import {
  PaymentLike,
  WithdrawalCheckInput,
  calendarDaysBetween,
  checkWithdrawal,
} from './withdrawal-rules';

const at = (text: string) => new Date(`${text}Z`);

function payment(overrides: Partial<PaymentLike> = {}): PaymentLike {
  return {
    AccountId: 'eva',
    Status: 'approved',
    Delivered: true,
    Revoked: false,
    PaidAt: at('2026-01-01T10:00:00'),
    DeliveredAt: at('2026-01-01T10:01:00'),
    ...overrides,
  };
}

function input(
  overrides: Partial<WithdrawalCheckInput> = {},
): WithdrawalCheckInput {
  return {
    payment: payment(),
    account: 'eva',
    now: at('2026-01-05T12:00:00'),
    samePaymentRequests: 0,
    priorRequests: 0,
    ...overrides,
  };
}

describe('calendarDaysBetween', () => {
  it('cuenta días corridos, no horas', () => {
    expect(
      calendarDaysBetween(at('2026-01-01T23:59:00'), at('2026-01-02T00:01:00')),
    ).toBe(1);
    expect(
      calendarDaysBetween(at('2026-01-01T00:00:00'), at('2026-01-01T23:59:00')),
    ).toBe(0);
    expect(
      calendarDaysBetween(at('2026-02-25T10:00:00'), at('2026-03-07T10:00:00')),
    ).toBe(10);
  });
});

describe('checkWithdrawal', () => {
  it('un pedido en regla no tiene marcas', () => {
    expect(checkWithdrawal(input())).toEqual({
      flags: [],
      daysSincePurchase: 4,
    });
  });

  it('sin pago encontrado', () => {
    expect(checkWithdrawal(input({ payment: null }))).toEqual({
      flags: ['no_payment'],
      daysSincePurchase: null,
    });
  });

  it('el día 10 está en término y el 11 no', () => {
    expect(
      checkWithdrawal(input({ now: at('2026-01-11T23:59:00') })).flags,
    ).toEqual([]);
    const late = checkWithdrawal(input({ now: at('2026-01-12T00:00:00') }));
    expect(late.flags).toEqual(['late']);
    expect(late.daysSincePurchase).toBe(11);
  });

  it('cuenta desde la acreditación, o desde el pago si no se acreditó', () => {
    expect(
      checkWithdrawal(
        input({ payment: payment({ DeliveredAt: at('2026-01-03T09:00:00') }) }),
      ).daysSincePurchase,
    ).toBe(2);
    expect(
      checkWithdrawal(
        input({ payment: payment({ Delivered: false, DeliveredAt: null }) }),
      ),
    ).toEqual({ flags: ['not_delivered'], daysSincePurchase: 4 });
  });

  it('pagos ya devueltos, revocados o sin aprobar', () => {
    expect(
      checkWithdrawal(input({ payment: payment({ Status: 'refunded' }) }))
        .flags,
    ).toEqual(['already_refunded']);
    expect(
      checkWithdrawal(input({ payment: payment({ Status: 'charged_back' }) }))
        .flags,
    ).toEqual(['already_refunded']);
    expect(
      checkWithdrawal(input({ payment: payment({ Revoked: true }) })).flags,
    ).toEqual(['already_refunded']);
    expect(
      checkWithdrawal(
        input({
          payment: payment({
            Status: 'pending',
            Delivered: false,
            PaidAt: null,
            DeliveredAt: null,
          }),
        }),
      ),
    ).toEqual({ flags: ['not_paid'], daysSincePurchase: null });
  });

  it('cuenta distinta, sin importar mayúsculas', () => {
    expect(checkWithdrawal(input({ account: 'EVA' })).flags).toEqual([]);
    expect(checkWithdrawal(input({ account: 'otro' })).flags).toEqual([
      'account_mismatch',
    ]);
    expect(checkWithdrawal(input({ account: '' })).flags).toEqual([]);
  });

  it('marca duplicados y reincidentes', () => {
    expect(
      checkWithdrawal(input({ samePaymentRequests: 1, priorRequests: 1 }))
        .flags,
    ).toEqual(['duplicate', 'repeat']);
    expect(
      checkWithdrawal(input({ payment: null, priorRequests: 2 })).flags,
    ).toEqual(['no_payment', 'repeat']);
  });
});
