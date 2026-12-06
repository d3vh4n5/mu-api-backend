import { timingSafeEqual } from 'node:crypto';
import { WZ_MD5_KEYVAL } from './wz-md5-keys';

/**
 * MD5 "de WebZen" que usa el JoinServer con `MD5Encryption = 1`
 * (JoinServerProtocol.cpp → MD5::MD5_CheckValue).
 *
 * Es MD5 normal, pero los 4 valores iniciales salen de una tabla de 256 claves
 * (MD5_KEYVAL.H). La clave depende del nombre de la cuenta (MakeAccountKey),
 * así que el mismo password da hashes distintos en cuentas distintas.
 * Se guarda como 16 bytes en MEMB_INFO.memb__pwd (varbinary(16)).
 *
 * El mismo cálculo existe en SQL: dbo.fn_WzMd5Password (migración 7).
 * Si se cambia uno, cambiar el otro.
 */

/** Util.cpp → MakeAccountKey. Los char de C son con signo (>127 = negativo). */
export function wzAccountKey(account: string): number {
  const bytes = Buffer.from(account, 'latin1');
  let key = 0;
  for (const byte of bytes) {
    key += (byte > 127 ? byte - 256 : byte) + 17;
  }
  return (((key + (10 - bytes.length) * 17) % 256) + 256) % 256;
}

export function wzMd5Password(
  password: string,
  account: string,
): Buffer<ArrayBuffer> {
  return md5WithKey(Buffer.from(password, 'latin1'), wzAccountKey(account));
}

/** Compara en tiempo constante. `stored` es lo leído de memb__pwd. */
export function verifyWzMd5Password(
  password: string,
  account: string,
  stored: Uint8Array | null | undefined,
): boolean {
  if (!stored || stored.length !== 16) return false;
  return timingSafeEqual(wzMd5Password(password, account), Buffer.from(stored));
}

// ---------------------------------------------------------------------------
// MD5 (RFC 1321) con valores iniciales elegibles
// ---------------------------------------------------------------------------

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
  9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
  16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15,
  21,
];

const T = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32),
);

function md5WithKey(message: Buffer, keyIndex: number): Buffer<ArrayBuffer> {
  return md5WithState(
    message,
    WZ_MD5_KEYVAL.slice(keyIndex * 4, keyIndex * 4 + 4),
  );
}

/** Exportada solo para los tests. */
export function md5WithState(
  message: Buffer,
  initial: number[],
): Buffer<ArrayBuffer> {
  const state = [...initial];

  // Relleno: 0x80, ceros hasta 56 mod 64, largo en bits (64 bits little-endian)
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
  const data = Buffer.alloc(paddedLength);
  message.copy(data);
  data[message.length] = 0x80;
  const bits = message.length * 8;
  data.writeUInt32LE(bits >>> 0, paddedLength - 8);
  data.writeUInt32LE(Math.floor(bits / 2 ** 32), paddedLength - 4);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    const x = Array.from({ length: 16 }, (_, i) =>
      data.readUInt32LE(offset + i * 4),
    );
    let [a, b, c, d] = state;

    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (b & d) | (c & ~d);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + T[i] + x[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << S[i]) | (sum >>> (32 - S[i])))) >>> 0;
    }

    state[0] = (state[0] + a) >>> 0;
    state[1] = (state[1] + b) >>> 0;
    state[2] = (state[2] + c) >>> 0;
    state[3] = (state[3] + d) >>> 0;
  }

  const digest = Buffer.alloc(16);
  state.forEach((word, i) => digest.writeUInt32LE(word, i * 4));
  return digest;
}
