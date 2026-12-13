import { Injectable, Logger } from '@nestjs/common';
import { CONFIG } from '../../constants/config';
import { PrismaService } from '../../prisma/prisma.service';
import { HealthService } from '../health/health.service';
import { loadEventDefinitions } from './events/event-files';
import { computeEventStarts, LauncherEvent } from './events/next-starts';

export interface LauncherStatus {
  /** El GameServer acepta conexiones. */
  online: boolean;
  /** Cuentas conectadas; null si no se pudo consultar la base. */
  players: number | null;
  /** Instante actual en UTC real, para que los clientes corrijan su reloj. */
  serverTime: string;
  /** Próximos eventos (Data/Event/*.dat); [] si no se pudieron calcular. */
  events: LauncherEvent[];
}

/**
 * Estado para el launcher: cada parte se consulta por separado y, si falla,
 * se responde igual con las demás (nunca un 500 por esto).
 */
@Injectable()
export class LauncherStatusService {
  private readonly logger = new Logger(LauncherStatusService.name);
  /** Tope para cada consulta a la base: si cuelga, se responde sin ese dato. */
  private dbTimeoutMs = 3000;

  constructor(
    private readonly healthService: HealthService,
    private readonly prisma: PrismaService,
  ) {}

  async getStatus(): Promise<LauncherStatus> {
    const [online, players, events] = await Promise.all([
      this.gameServerOnline(),
      this.playersOnline(),
      this.upcomingEvents(),
    ]);
    return {
      online,
      players,
      serverTime: new Date().toISOString(),
      events,
    };
  }

  private async gameServerOnline(): Promise<boolean> {
    const port = CONFIG.MU_PORTS.gameServer;
    try {
      return (await this.healthService.checkPorts([port])).get(port) === true;
    } catch (error) {
      this.logger.warn(
        `No se pudo revisar el GameServer: ${(error as Error).message}`,
      );
      return false;
    }
  }

  private async playersOnline(): Promise<number | null> {
    try {
      return await this.withTimeout(
        this.prisma.mEMB_STAT.count({ where: { ConnectStat: 1 } }),
      );
    } catch (error) {
      this.logger.warn(
        `No se pudieron contar los jugadores: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** Sin el desfase real del servidor no se dan horarios (podrían estar corridos). */
  private async upcomingEvents(): Promise<LauncherEvent[]> {
    try {
      const defs = await loadEventDefinitions(process.env.MU_EVENT_DIR);
      if (!defs.length) return [];
      const { utcOffsetMinutes } = await this.withTimeout(
        this.healthService.serverClock(),
      );
      return computeEventStarts(defs, Date.now(), utcOffsetMinutes);
    } catch (error) {
      this.logger.warn(
        `No se pudieron calcular los eventos: ${(error as Error).message}`,
      );
      return [];
    }
  }

  private async withTimeout<T>(query: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('la base no respondió a tiempo')),
        this.dbTimeoutMs,
      );
    });
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
