import { Controller, Get, UseGuards } from '@nestjs/common';
import { HealthService } from './health.service';
import { HealthResponseDto } from './dto/res/health-response.dto';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { CONFIG } from '../../constants/config';

/** La web consulta cada 30 s por visitante: con esto se chequea a lo sumo una vez cada 30 s. */
const CACHE_TTL_MS = 30_000;

@Controller('health')
@UseGuards(ApiKeyGuard)
export class HealthController {
  private cache: { at: number; value: Promise<HealthResponseDto> } | null =
    null;

  constructor(private readonly healthService: HealthService) {}

  @Get('/readiness')
  getStatus(): Promise<HealthResponseDto> {
    const now = Date.now();
    if (!this.cache || now - this.cache.at > CACHE_TTL_MS) {
      const value = this.computeStatus();
      this.cache = { at: now, value };
      // Si falla, no dejamos el error cacheado.
      value.catch(() => {
        if (this.cache?.value === value) this.cache = null;
      });
    }
    return this.cache.value;
  }

  private async computeStatus(): Promise<HealthResponseDto> {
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
