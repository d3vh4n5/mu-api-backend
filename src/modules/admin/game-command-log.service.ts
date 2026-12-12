import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import {
  logFileDate,
  parseGameCommandLine,
  parseLogDirs,
} from './game-command-log';

/** Bytes leídos por vuelta y archivo: evita cargar un log enorme de una vez. */
const CHUNK_BYTES = 512 * 1024;

/**
 * Pasa los comandos de GM del LOG\COMMAND_LOG de cada GameServer a
 * AdminAuditLog (Action 'game.*'), para verlos en el panel junto a lo que el
 * staff hace en la web.
 *
 * Carpetas en GAME_COMMAND_LOG_DIRS (vacío = desactivado). Lo leído se guarda
 * en GameCommandLogCursor: archivo del día y byte, así no se repite nada al
 * reiniciar la API. La primera vez importa todos los archivos que haya.
 */
@Injectable()
export class GameCommandLogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('GameCommandLog');
  private readonly dirs = parseLogDirs(process.env.GAME_COMMAND_LOG_DIRS);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || !this.dirs.length) return;
    const seconds = Math.max(
      10,
      Number(process.env.GAME_COMMAND_LOG_INTERVAL_SEC ?? 60) || 60,
    );
    this.timer = setInterval(() => void this.importAll(), seconds * 1000);
    this.timer.unref();
    setTimeout(() => void this.importAll(), 10_000).unref();
    this.logger.log(
      `Leyendo comandos de GM de: ${this.dirs.map((d) => d.server).join(', ')}`,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Importa lo nuevo de todas las carpetas. Devuelve cuántos comandos guardó. */
  async importAll() {
    if (this.running) return 0;
    this.running = true;
    let total = 0;
    try {
      for (const { server, dir } of this.dirs) {
        try {
          total += await this.importServer(server, dir);
        } catch (error) {
          this.logger.warn(
            `${server}: no se pudo leer ${dir}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
    return total;
  }

  async importServer(server: string, dir: string) {
    const files = (await readdir(dir))
      .map((name) => ({ name, date: logFileDate(name) }))
      .filter((f): f is { name: string; date: string } => f.date !== null)
      .sort((a, b) => a.date.localeCompare(b.date));

    const cursor = await this.prisma.gameCommandLogCursor.findUnique({
      where: { Server: server },
    });
    let imported = 0;

    for (const file of files) {
      if (cursor && file.date < cursor.FileDate) continue;
      let offset =
        cursor && file.date === cursor.FileDate ? Number(cursor.Offset) : 0;
      const path = join(dir, file.name);

      for (;;) {
        const { size } = await stat(path);
        // El archivo se volvió a crear más chico: leerlo desde el principio
        if (size < offset) offset = 0;
        if (size === offset) break;

        const chunk = await readChunk(path, offset, CHUNK_BYTES);
        // Solo líneas completas: la última puede estar a medio escribir
        const end = chunk.lastIndexOf(0x0a);
        if (end < 0) break;
        const consumed = end + 1;
        const lines = chunk
          .subarray(0, consumed)
          .toString('latin1')
          .split('\n');

        const entries = lines.flatMap((line) => {
          const cmd = parseGameCommandLine(file.date, line);
          if (!cmd) return [];
          return [
            {
              CreatedAt: cmd.at,
              AdminUser: cmd.account.slice(0, 10),
              Action: cmd.action,
              TargetType: cmd.targetType,
              Target: cmd.target.slice(0, 50),
              Reason: cmd.text.slice(0, 255) || null,
              Details: JSON.stringify({
                server,
                character: cmd.character,
                line: line.trim(),
              }),
              Ip: null,
            },
          ];
        });

        offset += consumed;
        await this.prisma.$transaction([
          ...(entries.length
            ? [this.prisma.adminAuditLog.createMany({ data: entries })]
            : []),
          this.prisma.gameCommandLogCursor.upsert({
            where: { Server: server },
            create: { Server: server, FileDate: file.date, Offset: offset },
            update: {
              FileDate: file.date,
              Offset: offset,
              UpdatedAt: new Date(),
            },
          }),
        ]);
        imported += entries.length;
        if (chunk.length < CHUNK_BYTES) break;
      }
    }

    if (imported)
      this.logger.log(`${server}: ${imported} comandos de GM nuevos`);
    return imported;
  }
}

async function readChunk(path: string, offset: number, length: number) {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
