import { BadRequestException } from '@nestjs/common';
import { MAX_FILE_BYTES, parseAttachments, safeFileName } from './attachments';

const b64 = (bytes: number[] | Buffer) => Buffer.from(bytes).toString('base64');
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('parseAttachments', () => {
  it('acepta PNG, JPG, PDF y TXT reconociéndolos por su contenido', () => {
    const files = parseAttachments([
      { name: 'a.png', type: 'image/png', data: b64(PNG) },
      {
        name: 'b.jpg',
        type: 'image/jpeg',
        data: b64([0xff, 0xd8, 0xff, 0xe0]),
      },
      {
        name: 'c.pdf',
        type: 'application/pdf',
        data: b64(Buffer.from('%PDF-1.7')),
      },
    ]);
    expect(files.map((f) => f.ContentType)).toEqual([
      'image/png',
      'image/jpeg',
      'application/pdf',
    ]);
    expect(
      parseAttachments([
        { name: 'n.txt', type: 'text/plain', data: b64(Buffer.from('hola')) },
      ])[0].Size,
    ).toBe(4);
  });

  it('rechaza tipos no permitidos, contenido falso y binarios como texto', () => {
    expect(() =>
      parseAttachments([
        { name: 'x.exe', type: 'application/x-msdownload', data: b64([1]) },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      parseAttachments([
        { name: 'x.pdf', type: 'application/pdf', data: b64(PNG) },
      ]),
    ).toThrow(/no es un archivo PDF/);
    expect(() =>
      parseAttachments([
        { name: 'x.txt', type: 'text/plain', data: b64([0x41, 0, 0x42]) },
      ]),
    ).toThrow(BadRequestException);
  });

  it('controla tamaño por archivo, total por mensaje y cantidad', () => {
    const big = Buffer.concat([Buffer.from(PNG), Buffer.alloc(MAX_FILE_BYTES)]);
    expect(() =>
      parseAttachments([
        { name: 'big.png', type: 'image/png', data: b64(big) },
      ]),
    ).toThrow(/2 MB/);

    const half = Buffer.concat([
      Buffer.from(PNG),
      Buffer.alloc(1.4 * 1024 * 1024),
    ]);
    expect(() =>
      parseAttachments([
        { name: 'a.png', type: 'image/png', data: b64(half) },
        { name: 'b.png', type: 'image/png', data: b64(half) },
      ]),
    ).toThrow(/2,5 MB/);

    const four = Array.from({ length: 4 }, () => ({
      name: 'a.png',
      type: 'image/png',
      data: b64(PNG),
    }));
    expect(() => parseAttachments(four)).toThrow(/hasta 3/);
    expect(() => parseAttachments(four.slice(0, 1), 15)).toThrow(/máximo/);
  });
});

describe('safeFileName', () => {
  it('limpia caracteres raros y fuerza la extensión del tipo real', () => {
    expect(safeFileName('../../etc/passwd', 'text/plain')).toBe('passwd.txt');
    expect(safeFileName('Comprobante ñandú.PNG', 'image/png')).toBe(
      'Comprobante ñandú.png',
    );
    expect(safeFileName('foto.exe', 'image/jpeg')).toBe('foto.jpg');
    expect(safeFileName('', 'application/pdf')).toBe('archivo.pdf');
  });
});

describe('safeFileName con rutas de Windows', () => {
  it('se queda solo con el nombre', () => {
    expect(safeFileName('C:\\fakepath\\recibo.pdf', 'application/pdf')).toBe(
      'recibo.pdf',
    );
  });
});
