import {
  amountMatches,
  canTransition,
  mailStatusFromEvents,
  mapMpStatus,
  verifyMpSignature,
} from './payment-rules';

const SECRET = 'secreto-de-prueba';
const REQUEST_ID = 'bb56a2f1-6aae-46ac-982e-9dcd3581d08e';
// HMAC-SHA256 de "id:123456789;request-id:<REQUEST_ID>;ts:1704908010;"
const V1 = 'd0e223fdbac489fb4f4578c32ca393d5982555088d0ccfed8122b82d685c3145';

describe('verifyMpSignature', () => {
  const base = {
    secret: SECRET,
    requestId: REQUEST_ID,
    dataId: '123456789',
  };

  it('acepta una firma válida', () => {
    expect(
      verifyMpSignature({ ...base, signature: `ts=1704908010,v1=${V1}` }),
    ).toBe(true);
  });

  it('tolera espacios y orden distinto en el header', () => {
    expect(
      verifyMpSignature({ ...base, signature: ` v1=${V1} , ts=1704908010` }),
    ).toBe(true);
  });

  it('rechaza si cambia el id, el ts o el secreto', () => {
    const signature = `ts=1704908010,v1=${V1}`;
    expect(verifyMpSignature({ ...base, signature, dataId: '1' })).toBe(false);
    expect(
      verifyMpSignature({ ...base, signature: `ts=1704908011,v1=${V1}` }),
    ).toBe(false);
    expect(verifyMpSignature({ ...base, signature, secret: 'otro' })).toBe(
      false,
    );
  });

  it('rechaza headers ausentes o mal formados', () => {
    expect(verifyMpSignature({ ...base, signature: undefined })).toBe(false);
    expect(verifyMpSignature({ ...base, signature: 'basura' })).toBe(false);
    expect(verifyMpSignature({ ...base, signature: 'ts=1,v1=abc' })).toBe(
      false,
    );
  });
});

describe('mapMpStatus', () => {
  it('traduce los estados de MP', () => {
    expect(mapMpStatus('approved')).toBe('approved');
    expect(mapMpStatus('in_mediation')).toBe('approved');
    expect(mapMpStatus('in_process')).toBe('pending');
    expect(mapMpStatus('rejected')).toBe('rejected');
    expect(mapMpStatus('refunded')).toBe('refunded');
    expect(mapMpStatus('charged_back')).toBe('charged_back');
    expect(mapMpStatus('otra_cosa')).toBeNull();
  });
});

describe('canTransition', () => {
  it('un pending viejo no pisa un aprobado', () => {
    expect(canTransition('approved', 'pending')).toBe(false);
    expect(canTransition('approved', 'rejected')).toBe(false);
  });

  it('un aprobado puede pasar a reembolsado o contracargo', () => {
    expect(canTransition('approved', 'refunded')).toBe(true);
    expect(canTransition('approved', 'charged_back')).toBe(true);
  });

  it('un rechazado se puede aprobar (reintento sobre la misma preferencia)', () => {
    expect(canTransition('rejected', 'approved')).toBe(true);
    expect(canTransition('created', 'pending')).toBe(true);
  });

  it('reembolsado es definitivo', () => {
    expect(canTransition('refunded', 'approved')).toBe(false);
    expect(canTransition('refunded', 'charged_back')).toBe(true);
  });

  it('el mismo estado no es un cambio', () => {
    expect(canTransition('pending', 'pending')).toBe(false);
  });
});

describe('amountMatches', () => {
  it('compara monto y moneda', () => {
    expect(
      amountMatches(2500, 'ARS', {
        transaction_amount: 2500,
        currency_id: 'ARS',
      }),
    ).toBe(true);
    expect(
      amountMatches(2500, 'ARS', {
        transaction_amount: 25,
        currency_id: 'ARS',
      }),
    ).toBe(false);
    expect(
      amountMatches(2500, 'ARS', {
        transaction_amount: 2500,
        currency_id: 'USD',
      }),
    ).toBe(false);
    expect(amountMatches(2500, 'ARS', { currency_id: 'ARS' })).toBe(false);
  });
});

describe('mailStatusFromEvents', () => {
  it('sin resultado todavía: enviando', () => {
    expect(mailStatusFromEvents([{ event: 'requests' }])).toEqual({
      status: 'sending',
    });
  });

  it('entregado (o abierto) gana sobre todo', () => {
    expect(
      mailStatusFromEvents([
        { event: 'softBounces', reason: 'x' },
        { event: 'delivered' },
        { event: 'requests' },
      ]).status,
    ).toBe('delivered');
    expect(mailStatusFromEvents([{ event: 'opened' }]).status).toBe(
      'delivered',
    );
  });

  it('rebote definitivo, bloqueo o inválido: fallido con el motivo', () => {
    expect(
      mailStatusFromEvents([
        { event: 'hardBounces', reason: 'mailbox does not exist' },
        { event: 'requests' },
      ]),
    ).toEqual({ status: 'failed', detail: 'mailbox does not exist' });
    expect(mailStatusFromEvents([{ event: 'invalid' }]).status).toBe('failed');
  });

  it('solo rebote temporal: soft_bounce con el motivo', () => {
    expect(
      mailStatusFromEvents([
        { event: 'softBounces', reason: 'Mailbox full' },
        { event: 'requests' },
      ]),
    ).toEqual({ status: 'soft_bounce', detail: 'Mailbox full' });
  });

  it('un dominio sin MX es fallido aunque Brevo lo marque temporal', () => {
    expect(
      mailStatusFromEvents([
        { event: 'softBounces', reason: 'Unable to find MX of domain b.com' },
      ]),
    ).toEqual({
      status: 'failed',
      detail: 'Unable to find MX of domain b.com',
    });
  });
});
