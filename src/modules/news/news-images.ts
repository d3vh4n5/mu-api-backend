import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  extensionFor,
  parseAttachments,
  type AttachmentInput,
  type CleanAttachment,
} from '../tickets/attachments';
import { absolutePath } from '../tickets/ticket-files';

/**
 * Imágenes de noticias: se guardan en UPLOADS_DIR/news/<uuid>.<ext> y la web
 * las sirve públicas en /news-images/<archivo> (con caché). Validación de tipo
 * real y tamaño: la misma de los adjuntos de tickets, solo imágenes.
 */
export const NEWS_IMAGE_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/;

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const IMAGE_TYPES = new Set(Object.values(CONTENT_TYPES));

export function parseNewsImage(input: AttachmentInput): CleanAttachment {
  if (!IMAGE_TYPES.has(input?.type)) {
    throw new BadRequestException(
      'Solo se aceptan imágenes PNG, JPG, GIF o WEBP',
    );
  }
  return parseAttachments([input])[0];
}

/** Guarda la imagen y devuelve el nombre de archivo (<uuid>.<ext>). */
export async function storeNewsImage(file: CleanAttachment): Promise<string> {
  const name = `${randomUUID()}.${extensionFor(file.ContentType)}`;
  const full = absolutePath(`news/${name}`);
  await mkdir(dirname(full), { recursive: true });
  // wx: nunca pisar un archivo existente
  await writeFile(full, file.Data, { flag: 'wx' });
  return name;
}

export async function readNewsImage(
  name: string,
): Promise<{ data: Buffer; contentType: string }> {
  if (!NEWS_IMAGE_NAME.test(name)) {
    throw new NotFoundException('Imagen no encontrada');
  }
  try {
    const data = await readFile(absolutePath(`news/${name}`));
    return { data, contentType: CONTENT_TYPES[name.split('.').pop()!] };
  } catch {
    throw new NotFoundException('Imagen no encontrada');
  }
}
