import { Injectable } from '@nestjs/common';
import { exec } from 'child_process';
import net from 'net';
import { CONFIG } from '../../constants/config';

export type ServiceStatus = 'running' | 'stopped' | 'not_installed' | 'unknown';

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
