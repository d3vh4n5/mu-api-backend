import { NotFoundException } from '@nestjs/common';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  absolutePath,
  readStoredFile,
  removeFiles,
  storeFiles,
} from './ticket-files';

describe('ticket-files', () => {
  let dir: string;
  const env = process.env.UPLOADS_DIR;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mu-uploads-'));
    process.env.UPLOADS_DIR = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env.UPLOADS_DIR = env;
  });

  const file = (name = 'recibo.pdf') => ({
    FileName: name,
    ContentType: 'application/pdf',
    Size: 8,
    Data: Buffer.from('%PDF-1.7'),
  });

  it('guarda en tickets/<año-mes>/<uuid>.<ext> y se puede volver a leer', async () => {
    const [stored] = await storeFiles(
      [file()],
      new Date('2026-12-06T10:00:00Z'),
    );
    expect(stored.StoragePath).toMatch(
      /^tickets\/2026-12\/[0-9a-f-]{36}\.pdf$/,
    );
    expect(stored).not.toHaveProperty('Data');
    expect(readFileSync(join(dir, stored.StoragePath), 'latin1')).toBe(
      '%PDF-1.7',
    );
    await expect(readStoredFile(stored.StoragePath)).resolves.toEqual(
      Buffer.from('%PDF-1.7'),
    );
  });

  it('el nombre del usuario nunca forma parte de la ruta', async () => {
    const [stored] = await storeFiles([file('../../../windows/evil.pdf')]);
    expect(stored.StoragePath).not.toContain('evil');
    expect(stored.FileName).toBe('../../../windows/evil.pdf');
  });

  it('no deja salir de la carpeta de uploads', () => {
    expect(() => absolutePath('../secreto.txt')).toThrow(NotFoundException);
    expect(() => absolutePath('tickets/../../x')).toThrow(NotFoundException);
    expect(() => absolutePath('')).toThrow(NotFoundException);
    expect(absolutePath('tickets/2026-12/a.png')).toBe(
      join(dir, 'tickets', '2026-12', 'a.png'),
    );
  });

  it('un archivo borrado del disco da 404, no un error interno', async () => {
    const [stored] = await storeFiles([file()]);
    await removeFiles([stored.StoragePath]);
    expect(existsSync(join(dir, stored.StoragePath))).toBe(false);
    await expect(readStoredFile(stored.StoragePath)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
