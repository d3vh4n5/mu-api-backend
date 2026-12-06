import { Controller, Get, Header, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService, StatusReport } from './health.service';
import { HealthResponseDto } from './dto/res/health-response.dto';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { CONFIG } from '../../constants/config';

/**
 * La web consulta cada 30 s por visitante y /status es público: con esto cada
 * chequeo corre a lo sumo una vez cada 30 s, haya los pedidos que haya.
 */
const CACHE_TTL_MS = 30_000;

/** Envuelve una función async para reutilizar su resultado durante `ttlMs`. Los errores no se cachean. */
function cached<T>(fn: () => Promise<T>, ttlMs = CACHE_TTL_MS) {
  let entry: { at: number; value: Promise<T> } | null = null;
  return (): Promise<T> => {
    const now = Date.now();
    if (!entry || now - entry.at > ttlMs) {
      const value = fn();
      entry = { at: now, value };
      value.catch(() => {
        if (entry?.value === value) entry = null;
      });
    }
    return entry.value;
  };
}

@Controller('health')
export class HealthController {
  private readonly publicStatus = cached(() => this.healthService.getStatus());
  private readonly readiness = cached(() => this.computeReadiness());

  constructor(private readonly healthService: HealthService) {}

  /**
   * Público, para monitoreo externo: 200 si todo anda, 503 si algo está caído.
   * Solo dice qué está arriba o abajo (sin IPs ni detalles internos).
   */
  @Get('/status')
  @Header('Cache-Control', 'no-store')
  async getPublicStatus(
    @Res({ passthrough: true }) res: Response,
  ): Promise<StatusReport> {
    const status = await this.publicStatus();
    if (!status.ok) res.status(503);
    return status;
  }

  /** Hora del servidor para la web (estado del server y fechas en hora local). */
  @Get('/time')
  @UseGuards(ApiKeyGuard)
  @Header('Cache-Control', 'no-store')
  getServerTime() {
    return this.healthService.serverClock();
  }

  @Get('/readiness')
  @UseGuards(ApiKeyGuard)
  getStatus(): Promise<HealthResponseDto> {
    return this.readiness();
  }

  private async computeReadiness(): Promise<HealthResponseDto> {
    const ports = CONFIG.MU_PORTS;
    const [gameDaemon, joinDaemon, connectDaemon, dataDaemon, portMap] =
      await Promise.all([
        this.healthService.checkService('GameServer'),
        this.healthService.checkService('JoinServer'),
        this.healthService.checkService('ConnectServer'),
        this.healthService.checkService('DataServer'),
        this.healthService.checkPorts([
          ports.connectServer,
          ports.joinServer,
          ports.gameServer,
          ports.dataServer,
        ]),
      ]);
    const portStatus = (port: number) =>
      portMap.get(port) ? 'running' : 'stopped';

    return {
      api: 'ok',
      muServerDaemons: {
        gameServer: gameDaemon,
        joinServer: joinDaemon,
        connectServer: connectDaemon,
        dataServer: dataDaemon,
      },
      muServer: {
        connectServer: portStatus(ports.connectServer),
        joinServer: portStatus(ports.joinServer),
        gameServer: portStatus(ports.gameServer),
        dataServer: portStatus(ports.dataServer),
      },
    };
  }
}
