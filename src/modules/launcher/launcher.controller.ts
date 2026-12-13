import { Controller, Get, Header, Query } from '@nestjs/common';
import { LauncherService } from './launcher.service';
import { GetVersionDto } from './dto/version.dto';
import { NewsService } from '../news/news.service';
import { LauncherStatusService } from './launcher-status.service';
import { cached } from '../../common/cache/cached';

@Controller('launcher')
export class LauncherController {
  /** Público: cada launcher abierto consulta cada minuto; se calcula a lo sumo cada 30 s. */
  private readonly status = cached(() => this.launcherStatus.getStatus());

  constructor(
    private readonly launcherService: LauncherService,
    private readonly newsService: NewsService,
    private readonly launcherStatus: LauncherStatusService,
  ) {}

  /** Estado del servidor, jugadores conectados y próximos eventos. */
  @Get('status')
  @Header('Cache-Control', 'no-store')
  getStatus() {
    return this.status();
  }

  /** Últimas noticias, resumidas (título, categoría, fecha y link a la web). */
  @Get('news')
  getNews() {
    return this.newsService.listForLauncher(5);
  }

  @Get()
  getLauncherInfo(@Query() dto: GetVersionDto) {
    return this.launcherService.getLauncherInfo(dto.version);
  }

  @Get('servers')
  getServers() {
    return this.launcherService.getServers();
  }

  @Get('manifest')
  getManifest() {
    return this.launcherService.getManifest();
  }
}
