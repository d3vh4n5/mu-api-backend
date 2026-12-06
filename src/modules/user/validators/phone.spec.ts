import { normalizePhone } from './phone';

describe('normalizePhone', () => {
  it.each([
    ['+54 9 11 2345-6789', '+5491123456789'],
    ['+54 9 351 555 1234', '+5493515551234'],
    ['+598 94 231 234', '+59894231234'],
    ['+34 612 34 56 78', '+34612345678'],
    ['+1 (201) 555-0123', '+12015550123'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    ['sin código de país', '11 2345 6789'],
    ['línea fija argentina (sin el 9)', '+54 11 2345 6789'],
    ['muy corto', '+54 9 11 23'],
    ['basura', '+54 abc'],
  ])('rechaza %s', (_label, input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('rechaza lo que no es texto', () => {
    expect(normalizePhone(5491123456789)).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});
