import { BadRequestException, NotFoundException } from '@nestjs/common';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NEWS_IMAGE_NAME,
  parseNewsImage,
  readNewsImage,
  storeNewsImage,
} from './news-images';

// PNG de 1x1 px
const PNG_1PX_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF_BASE64 = Buffer.from('%PDF-1.7 hola').toString('base64');

describe('news-images', () => {
  let dir: string;
  const env = process.env.UPLOADS_DIR;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mu-news-'));
    process.env.UPLOADS_DIR = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env.UPLOADS_DIR = env;
  });

  const png = () =>
    parseNewsImage({ name: 'a.png', type: 'image/png', data: PNG_1PX_BASE64 });

  it('acepta un PNG real y lo guarda en news/', async () => {
    const name = await storeNewsImage(png());
    expect(name).toMatch(NEWS_IMAGE_NAME);
    expect(existsSync(join(dir, 'news', name))).toBe(true);
  });

  it('rechaza PDF aunque sea válido', () => {
    expect(() =>
      parseNewsImage({
        name: 'a.pdf',
        type: 'application/pdf',
        data: PDF_BASE64,
      }),
    ).toThrow('Solo se aceptan imágenes PNG, JPG, GIF o WEBP');
  });

  it('rechaza un texto con tipo image/png', () => {
    expect(() =>
      parseNewsImage({
        name: 'a.png',
        type: 'image/png',
        data: Buffer.from('hola').toString('base64'),
      }),
    ).toThrow('no es un archivo PNG válido');
  });

  it('rechaza más de 2 MB', () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1);
    Buffer.from(PNG_1PX_BASE64, 'base64').copy(big);
    expect(() =>
      parseNewsImage({
        name: 'a.png',
        type: 'image/png',
        data: big.toString('base64'),
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      parseNewsImage({
        name: 'a.png',
        type: 'image/png',
        data: big.toString('base64'),
      }),
    ).toThrow('pesa más de 2 MB');
  });

  it('readNewsImage devuelve datos y tipo', async () => {
    const name = await storeNewsImage(png());
    const image = await readNewsImage(name);
    expect(image.contentType).toBe('image/png');
    expect(image.data.equals(Buffer.from(PNG_1PX_BASE64, 'base64'))).toBe(true);
  });

  it('readNewsImage rechaza ../ y nombres que no son uuid', async () => {
    await expect(readNewsImage('../tickets/x.png')).rejects.toThrow(
      NotFoundException,
    );
    await expect(readNewsImage('foto.png')).rejects.toThrow(NotFoundException);
  });

  it('readNewsImage da 404 si no existe', async () => {
    await expect(
      readNewsImage('3f2a1b4c-1d2e-4f3a-8b9c-0d1e2f3a4b5c.png'),
    ).rejects.toThrow(NotFoundException);
  });
});
