import { Injectable } from '@nestjs/common';
import { exec } from 'child_process';
import net from 'net';
import { CONFIG } from '../../constants/config';
import { PrismaService } from '../../prisma/prisma.service';

export type ServiceStatus = 'running' | 'stopped' | 'not_installed' | 'unknown';

export type CheckState = 'up' | 'down';

export interface StatusReport {
  /** true solo si todos los chequeos están "up" */
  ok: boolean;
  checkedAt: string;
  checks: Record<string, CheckState>;
}

const DATABASE_TIMEOUT_MS = 3000;

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/** Puertos TCP en estado LISTENING según la salida de `netstat -an -p TCP`. */
export function parseListeningPorts(netstatOutput: string): Set<number> {
  const ports = new Set<number>();
  for (const line of netstatOutput.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols[0] !== 'TCP' || cols[3] !== 'LISTENING') continue;
    const port = Number(cols[1].slice(cols[1].lastIndexOf(':') + 1));
    if (Number.isInteger(port)) ports.add(port);
  }
  return ports;
}

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Hora oficial del juego (GETDATE() del SQL Server) y su desfase con UTC.
   * Las fechas de la base son hora local del servidor sin zona: con el
   * desfase la web las pasa a la hora de cada jugador.
   * `serverTime` va con "Z" pero es la hora de pared del servidor (igual que
   * todas las fechas que devuelve Prisma).
   */
  async serverClock() {
    const rows = await this.prisma.$queryRaw<
      { now: Date; offset: number }[]
    >`SELECT GETDATE() AS now, DATEDIFF(MINUTE, GETUTCDATE(), GETDATE()) AS offset`;
    return {
      serverTime: rows[0].now.toISOString(),
      // Redondeado a 15 min: GETDATE y GETUTCDATE pueden diferir en un tic
      utcOffsetMinutes: Math.round(Number(rows[0].offset) / 15) * 15,
    };
  }

  /**
   * Estado general para monitoreo externo (UptimeRobot, etc.): base de datos y
   * puertos de cada servidor del MU.
   */
  async getStatus(): Promise<StatusReport> {
    const ports = CONFIG.MU_PORTS;
    const portTargets: [string, number][] = [
      ['connectServer', ports.connectServer],
      ['dataServer', ports.dataServer],
      ['joinServer', ports.joinServer],
      ['gameServer1', ports.gameServer],
    ];
    if (ports.gameServer2 > 0) {
      portTargets.push(['gameServer2', ports.gameServer2]);
    }

    const [database, portMap] = await Promise.all([
      this.checkDatabase(),
      this.checkPorts(portTargets.map(([, port]) => port)),
    ]);

    const checks: Record<string, CheckState> = {
      database: database ? 'up' : 'down',
    };
    for (const [name, port] of portTargets) {
      checks[name] = portMap.get(port) ? 'up' : 'down';
    }

    return {
      ok: Object.values(checks).every((state) => state === 'up'),
      checkedAt: new Date().toISOString(),
      checks,
    };
  }

  /** True si la base responde a un SELECT 1 en menos de 3 segundos. */
  async checkDatabase(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), DATABASE_TIMEOUT_MS);
    });
    const query = this.prisma.$queryRaw`SELECT 1 AS ok`.then(
      () => true,
      () => false,
    );
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Estado de un servicio de Windows (solo funciona corriendo en el VPS). */
  async checkService(name: string): Promise<ServiceStatus> {
    return new Promise((resolve) => {
      exec(`sc query "${name}"`, (err, stdout) => {
        if (err) return resolve('not_installed');
        if (stdout.includes('RUNNING')) return resolve('running');
        if (stdout.includes('STOPPED')) return resolve('stopped');
        resolve('unknown');
      });
    });
  }

  /**
   * Puertos en escucha en esta máquina, sin abrir conexiones. Null si netstat falla.
   * Importa: JoinServer/DataServer toman cualquier conexión entrante como un GameServer y,
   * al cortarse, loguean "GameServer disconnected [] [127.0.0.1:65535][65535]".
   */
  async listeningPorts(): Promise<Set<number> | null> {
    return new Promise((resolve) => {
      exec('netstat -an -p TCP', { timeout: 3000 }, (err, stdout) =>
        resolve(err ? null : parseListeningPorts(stdout)),
      );
    });
  }

  /** Estado de varios puertos: por netstat si el MU es local, si no por conexión TCP. */
  async checkPorts(
    ports: number[],
    host: string = CONFIG.MU_SERVER_HOST,
  ): Promise<Map<number, boolean>> {
    const listening = LOCAL_HOSTS.has(host)
      ? await this.listeningPorts()
      : null;
    const results = await Promise.all(
      ports.map(async (p) =>
        listening ? listening.has(p) : this.checkPort(p, host),
      ),
    );
    return new Map(ports.map((p, i) => [p, results[i]]));
  }

  /** True si el puerto acepta conexiones TCP. */
  async checkPort(
    port: number,
    host: string = CONFIG.MU_SERVER_HOST,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      const done = (ok: boolean) => {
        socket.destroy();
        resolve(ok);
      };

      socket.setTimeout(1000);
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
      socket.once('timeout', () => done(false));

      socket.connect(port, host);
    });
  }
}
