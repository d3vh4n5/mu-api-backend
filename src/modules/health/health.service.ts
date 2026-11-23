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

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Estado general para monitoreo externo (UptimeRobot, etc.): base de datos y
   * puertos de cada servidor del MU.
   */
  async getStatus(): Promise<StatusReport> {
    const ports = CONFIG.MU_PORTS;
    const targets: [string, () => Promise<boolean>][] = [
      ['database', () => this.checkDatabase()],
      ['connectServer', () => this.checkPort(ports.connectServer)],
      ['dataServer', () => this.checkPort(ports.dataServer)],
      ['joinServer', () => this.checkPort(ports.joinServer)],
      ['gameServer1', () => this.checkPort(ports.gameServer)],
    ];
    if (ports.gameServer2 > 0) {
      targets.push(['gameServer2', () => this.checkPort(ports.gameServer2)]);
    }

    const results = await Promise.all(targets.map(([, check]) => check()));
    const checks: Record<string, CheckState> = {};
    targets.forEach(([name], i) => (checks[name] = results[i] ? 'up' : 'down'));

    return {
      ok: results.every(Boolean),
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
