import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { extensionFor, type CleanAttachment } from './attachments';

/**
 * Archivos adjuntos de tickets en disco. La base guarda solo la ruta relativa
 * (StoragePath). La carpeta no se sirve como estática: los archivos salen
 * únicamente por la API, que antes revisa que el ticket sea de quien pide.
 */
export function uploadsRoot(): string {
  return resolve(process.env.UPLOADS_DIR || join(process.cwd(), 'uploads'));
}

/** Ruta absoluta de un StoragePath, sin dejar salir de la carpeta de uploads. */
export function absolutePath(storagePath: string): string {
  const root = uploadsRoot();
  const full = resolve(root, storagePath);
  const rel = relative(root, full);
  // Vacía, hacia arriba (..) o en otra unidad (Windows devuelve absoluta)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new NotFoundException('Archivo no encontrado');
  }
  return full;
}

export type StoredAttachment = Omit<CleanAttachment, 'Data'> & {
  StoragePath: string;
};

/**
 * Escribe los archivos (tickets/<año-mes>/<uuid>.<ext>) y devuelve las filas
 * para la base. Si falla a mitad de camino borra lo que alcanzó a escribir.
 */
export async function storeFiles(
  files: CleanAttachment[],
  now = new Date(),
): Promise<StoredAttachment[]> {
  const month = now.toISOString().slice(0, 7);
  const stored: StoredAttachment[] = [];
  try {
    for (const file of files) {
      const storagePath = `tickets/${month}/${randomUUID()}.${extensionFor(file.ContentType)}`;
      const full = absolutePath(storagePath);
      await mkdir(dirname(full), { recursive: true });
      // wx: nunca pisar un archivo existente
      await writeFile(full, file.Data, { flag: 'wx' });
      stored.push({
        FileName: file.FileName,
        ContentType: file.ContentType,
        Size: file.Size,
        StoragePath: storagePath,
      });
    }
  } catch (error) {
    await removeFiles(stored.map((s) => s.StoragePath));
    throw error;
  }
  return stored;
}

/** Borra archivos sin fallar (limpieza cuando no se pudo guardar en la base). */
export async function removeFiles(paths: string[]): Promise<void> {
  await Promise.all(
    paths.map((p) => unlink(absolutePath(p)).catch(() => undefined)),
  );
}

export async function readStoredFile(storagePath: string): Promise<Buffer> {
  try {
    return await readFile(absolutePath(storagePath));
  } catch (error) {
    if (error instanceof NotFoundException) throw error;
    throw new NotFoundException('El archivo ya no está disponible');
  }
}
