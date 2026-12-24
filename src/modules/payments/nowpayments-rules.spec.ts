import { createHmac } from 'node:crypto';
import { mapNpStatus, verifyNpSignature } from './nowpayments-rules';

describe('mapNpStatus', () => {
  it.each([
    ['waiting', 'created', null],
    ['confirming', 'pending', null],
    ['confirmed', 'pending', null],
    ['sending', 'pending', null],
    ['partially_paid', 'pending', 'partially_paid'],
    ['finished', 'approved', null],
    ['failed', 'rejected', null],
    ['expired', 'expired', null],
    ['refunded', 'refunded', null],
  ])('%s → %s', (np, status, detail) => {
    expect(mapNpStatus(np)).toEqual({ status, detail });
  });

  it('un estado desconocido no se aplica', () => {
    expect(mapNpStatus('otro')).toBeNull();
  });
});

describe('verifyNpSignature', () => {
  const sig = createHmac('sha512', 's')
    .update('{"a":1,"b":{"c":2,"d":3}}')
    .digest('hex');
  const body = { b: { d: 3, c: 2 }, a: 1 };

  it('valida la firma con las claves ordenadas en todos los niveles', () => {
    expect(verifyNpSignature('s', body, sig)).toBe(true);
  });

  it('rechaza otra clave o sin firma', () => {
    expect(verifyNpSignature('otro', body, sig)).toBe(false);
    expect(verifyNpSignature('s', body, undefined)).toBe(false);
  });
});
