import { createHash } from 'node:crypto';
import {
  md5WithState,
  verifyWzMd5Password,
  wzAccountKey,
  wzMd5Password,
} from './wz-md5';
import { WZ_MD5_KEYVAL } from './wz-md5-keys';

// Valores generados compilando MD5.cpp + MD5_KEYVAL.H del JoinServer original
// (MD5_EncodeKeyVal con MakeAccountKey(account)).
const REFERENCE: [
  account: string,
  password: string,
  key: number,
  hex: string,
][] = [
  ['MackAdmin', '123456', 15, '7237f9c7c5955299b2539f943ba7b685'],
  ['HansAdmin', 'Eva2026', 29, '63e97a6f0c77f8f8f3508a59d87d7ccc'],
  ['hans', '1', 84, 'dcb76b90fa4b0eb184e2668ec45ee9dc'],
  ['a', 'a', 11, 'c0a883dc9a3b02e8c257c15f7f449822'],
  ['abcdefghij', '0123456789', 161, '188e261ad59d12b92d1913afb82d2bfc'],
  ['Test', 'PaSs', 74, '842ab50073260af3412eaa84843c2c04'],
  ['admin', 'admin', 179, '535d6a4b9824d7f41116accb7be41d68'],
  ['zzzzzzzzzz', 'zzzzzzzzzz', 110, '6a18a8889ff9c37d328ec6135c1518f6'],
];

describe('wz-md5', () => {
  it('tiene las 1024 palabras de MD5_KEYVAL', () => {
    expect(WZ_MD5_KEYVAL).toHaveLength(1024);
  });

  it.each(REFERENCE)(
    'cuenta %s / password %s coincide con el JoinServer',
    (account, password, key, hex) => {
      expect(wzAccountKey(account)).toBe(key);
      expect(wzMd5Password(password, account).toString('hex')).toBe(hex);
    },
  );

  it('verifica el password correcto y rechaza el resto', () => {
    const stored = wzMd5Password('Eva2026', 'HansAdmin');
    expect(verifyWzMd5Password('Eva2026', 'HansAdmin', stored)).toBe(true);
    expect(verifyWzMd5Password('eva2026', 'HansAdmin', stored)).toBe(false);
    expect(verifyWzMd5Password('Eva2026', 'hansadmin', stored)).toBe(false);
    expect(verifyWzMd5Password('Eva2026', 'HansAdmin', null)).toBe(false);
    expect(
      verifyWzMd5Password('Eva2026', 'HansAdmin', Buffer.from('Eva2026')),
    ).toBe(false);
  });

  it('el núcleo MD5 es el estándar (incluso con más de un bloque)', () => {
    const standardIv = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (const message of ['', 'abc', 'x'.repeat(55), 'y'.repeat(130)]) {
      expect(
        md5WithState(Buffer.from(message, 'latin1'), standardIv).toString(
          'hex',
        ),
      ).toBe(createHash('md5').update(message, 'latin1').digest('hex'));
    }
  });
});
