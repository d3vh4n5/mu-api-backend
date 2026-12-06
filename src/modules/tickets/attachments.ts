import { BadRequestException } from '@nestjs/common';

/**
 * Adjuntos de tickets (validación; el guardado en disco está en ticket-files.ts).
 * Viajan en base64 dentro del JSON porque pasan por el
 * proxy de Astro en Vercel, que corta las requests de más de 4,5 MB: 2,5 MB
 * de archivos son ~3,4 MB en base64, con margen para el resto del body.
 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_MESSAGE_BYTES = 2.5 * 1024 * 1024;
export const MAX_FILES_PER_MESSAGE = 3;
export const MAX_FILES_PER_TICKET = 15;

/** Tipos admitidos y cómo reconocerlos por sus primeros bytes. */
const TYPES: Record<string, { ext: string; check: (b: Buffer) => boolean }> = {
  'image/png': {
    ext: 'png',
    check: (b) =>
      b
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  'image/jpeg': {
    ext: 'jpg',
    check: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  'image/gif': {
    ext: 'gif',
    check: (b) => /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1')),
  },
  'image/webp': {
    ext: 'webp',
    check: (b) =>
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  'application/pdf': {
    ext: 'pdf',
    check: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  'text/plain': {
    ext: 'txt',
    // Texto: sin bytes nulos (descarta binarios renombrados)
    check: (b) => !b.includes(0),
  },
};

export const ALLOWED_TYPES = Object.keys(TYPES);

export type AttachmentInput = { name: string; type: string; data: string };
export type CleanAttachment = {
  FileName: string;
  ContentType: string;
  Size: number;
  Data: Buffer;
};

/** Extensión con que se guarda un tipo admitido. */
export function extensionFor(type: string): string {
  return TYPES[type]?.ext ?? 'bin';
}

/** Nombre seguro para guardar y para Content-Disposition. */
export function safeFileName(name: string, type: string): string {
  const ext = extensionFor(type);
  // Solo el nombre: sin carpetas (C:\fakepath\..., ../)
  const base = (name.split(/[\\/]/).pop() ?? '')
    .normalize('NFC')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} _().-]/gu, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${base || 'archivo'}.${ext}`;
}

/** Decodifica, valida tipo real y tamaños. Lanza 400 con un mensaje para el usuario. */
export function parseAttachments(
  input: AttachmentInput[] | undefined,
  alreadyOnTicket = 0,
): CleanAttachment[] {
  const list = input ?? [];
  if (!list.length) return [];
  if (list.length > MAX_FILES_PER_MESSAGE) {
    throw new BadRequestException(
      `Podés adjuntar hasta ${MAX_FILES_PER_MESSAGE} archivos por mensaje`,
    );
  }
  if (alreadyOnTicket + list.length > MAX_FILES_PER_TICKET) {
    throw new BadRequestException(
      `Este ticket ya tiene el máximo de ${MAX_FILES_PER_TICKET} adjuntos`,
    );
  }

  let total = 0;
  return list.map((file) => {
    const type = TYPES[file.type];
    if (!type) {
      throw new BadRequestException(
        `"${file.name}": solo se aceptan imágenes (PNG, JPG, WEBP, GIF), PDF o TXT`,
      );
    }
    const data = Buffer.from(file.data, 'base64');
    if (!data.length) {
      throw new BadRequestException(`"${file.name}" está vacío`);
    }
    if (data.length > MAX_FILE_BYTES) {
      throw new BadRequestException(`"${file.name}" pesa más de 2 MB`);
    }
    if (!type.check(data)) {
      throw new BadRequestException(
        `"${file.name}" no es un archivo ${type.ext.toUpperCase()} válido`,
      );
    }
    total += data.length;
    if (total > MAX_MESSAGE_BYTES) {
      throw new BadRequestException(
        'Los adjuntos de un mensaje no pueden sumar más de 2,5 MB',
      );
    }
    return {
      FileName: safeFileName(file.name, file.type),
      ContentType: file.type,
      Size: data.length,
      Data: data,
    };
  });
}
