import { Controller, Get, Header, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService, StatusReport } from './health.service';
import { HealthResponseDto } from './dto/res/health-response.dto';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { CONFIG } from '../../constants/config';

@Controller('health')
export class HealthController {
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
    const status = await this.healthService.getStatus();
    if (!status.ok) res.status(503);
    return status;
  }

  @Get('/readiness')
  @UseGuards(ApiKeyGuard)
  async getStatus(): Promise<HealthResponseDto> {
    const ports = CONFIG.MU_PORTS;
    const portStatus = async (port: number) =>
      (await this.healthService.checkPort(port)) ? 'running' : 'stopped';

    const [
      gameDaemon,
      joinDaemon,
      connectDaemon,
      dataDaemon,
      connectPort,
      joinPort,
      gamePort,
      dataPort,
    ] = await Promise.all([
      this.healthService.checkService('GameServer'),
      this.healthService.checkService('JoinServer'),
      this.healthService.checkService('ConnectServer'),
      this.healthService.checkService('DataServer'),
      portStatus(ports.connectServer),
      portStatus(ports.joinServer),
      portStatus(ports.gameServer),
      portStatus(ports.dataServer),
    ]);

    return {
      api: 'ok',
      muServerDaemons: {
        gameServer: gameDaemon,
        joinServer: joinDaemon,
        connectServer: connectDaemon,
        dataServer: dataDaemon,
      },
      muServer: {
        connectServer: connectPort,
        joinServer: joinPort,
        gameServer: gamePort,
        dataServer: dataPort,
      },
    };
  }
}
