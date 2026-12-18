import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import { AdminActor, AdminService } from './admin.service';
import { UpdatesService } from './updates.service';
import { AdminItemsService } from './items/admin-items.service';
import { StatsService } from './stats.service';
import { WebStatsService } from '../analytics/web-stats.service';
import { WebStatsQueryDto } from '../analytics/dto/track-event.dto';
import {
  AuditQueryDto,
  EditCharacterDto,
  OnlineHistoryQueryDto,
  OptionalReasonDto,
  ReasonDto,
  SearchDto,
  SetVipDto,
  VipListQueryDto,
} from './dto/admin.dto';

type AdminRequest = {
  user?: { username?: unknown };
  headers: Record<string, string | string[] | undefined>;
};

/**
 * Panel de administración. Requiere API key, JWT válido y que la cuenta sea
 * admin en la base (AdminGuard). Toda acción de escritura queda auditada.
 */
@Controller('admin')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly updatesService: UpdatesService,
    private readonly statsService: StatsService,
    private readonly webStats: WebStatsService,
    private readonly items: AdminItemsService,
  ) {}

  /** Launcher, updater y manifest publicados en /downloads (solo lectura). */
  @Get('updates')
  @RequirePermission('updates.view')
  updates() {
    return this.updatesService.status();
  }

  @Get('search')
  @RequirePermission('search.view')
  search(@Query() query: SearchDto) {
    return this.adminService.search(query.q);
  }

  @Get('online')
  @RequirePermission('online.view')
  online() {
    return this.adminService.online();
  }

  @Get('audit')
  @RequirePermission('audit.view')
  audit(@Query() query: AuditQueryDto) {
    const { limit, offset, ...filters } = query;
    return this.adminService.audit(
      filters,
      Number(limit ?? 50),
      Number(offset ?? 0),
    );
  }

  @Get('vips')
  @RequirePermission('vip.view')
  vips(@Query() query: VipListQueryDto) {
    return this.adminService.vips(query.status ?? 'all');
  }

  @Get('accounts/:username')
  @RequirePermission('search.view')
  accountDetail(@Param('username') username: string) {
    return this.adminService.accountDetail(username);
  }

  @Post('accounts/:username/ban')
  @RequirePermission('accounts.ban')
  @HttpCode(200)
  banAccount(
    @Req() req: AdminRequest,
    @Param('username') username: string,
    @Body() dto: ReasonDto,
  ) {
    return this.adminService.banAccount(this.actor(req), username, dto.reason);
  }

  @Post('accounts/:username/unban')
  @RequirePermission('accounts.ban')
  @HttpCode(200)
  unbanAccount(
    @Req() req: AdminRequest,
    @Param('username') username: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.adminService.unbanAccount(
      this.actor(req),
      username,
      dto.reason,
    );
  }

  @Post('accounts/:username/verify-email')
  @RequirePermission('accounts.verify')
  @HttpCode(200)
  verifyEmail(
    @Req() req: AdminRequest,
    @Param('username') username: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.adminService.verifyAccountEmail(
      this.actor(req),
      username,
      dto.reason,
    );
  }

  @Post('accounts/:username/vip')
  @RequirePermission('vip.manage')
  @HttpCode(200)
  setVip(
    @Req() req: AdminRequest,
    @Param('username') username: string,
    @Body() dto: SetVipDto,
  ) {
    return this.adminService.setVip(this.actor(req), username, dto);
  }

  @Get('stats')
  @RequirePermission('stats.view')
  stats() {
    return this.statsService.overview();
  }

  @Get('stats/online')
  @RequirePermission('stats.view')
  onlineHistory(@Query() query: OnlineHistoryQueryDto) {
    return this.statsService.onlineHistory(query.range ?? '24h');
  }

  /** Tráfico de la web: visitas, páginas, clicks y descargas. */
  @Get('stats/web')
  @RequirePermission('web.view')
  webStatsReport(@Query() query: WebStatsQueryDto) {
    return this.webStats.report(query.range ?? '7d');
  }

  @Get('characters/:name')
  @RequirePermission('search.view')
  characterDetail(@Param('name') name: string) {
    return this.adminService.characterDetail(name);
  }

  /** Equipo, inventario, tienda personal y baúles, con alertas de ítems trucheados (solo lectura). */
  @Get('characters/:name/items')
  @RequirePermission('search.view')
  characterItems(@Param('name') name: string) {
    return this.items.characterItems(name);
  }

  @Post('characters/:name/edit')
  @RequirePermission('characters.edit')
  @HttpCode(200)
  editCharacter(
    @Req() req: AdminRequest,
    @Param('name') name: string,
    @Body() dto: EditCharacterDto,
  ) {
    return this.adminService.editCharacter(this.actor(req), name, dto);
  }

  @Post('characters/:name/ban')
  @RequirePermission('characters.ban')
  @HttpCode(200)
  banCharacter(
    @Req() req: AdminRequest,
    @Param('name') name: string,
    @Body() dto: ReasonDto,
  ) {
    return this.adminService.banCharacter(this.actor(req), name, dto.reason);
  }

  @Post('characters/:name/unban')
  @RequirePermission('characters.ban')
  @HttpCode(200)
  unbanCharacter(
    @Req() req: AdminRequest,
    @Param('name') name: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.adminService.unbanCharacter(this.actor(req), name, dto.reason);
  }

  @Post('characters/:name/gm')
  @RequirePermission('characters.gm')
  @HttpCode(200)
  grantGm(
    @Req() req: AdminRequest,
    @Param('name') name: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.adminService.grantGm(this.actor(req), name, dto.reason);
  }

  @Post('characters/:name/ungm')
  @RequirePermission('characters.gm')
  @HttpCode(200)
  revokeGm(
    @Req() req: AdminRequest,
    @Param('name') name: string,
    @Body() dto: OptionalReasonDto,
  ) {
    return this.adminService.revokeGm(this.actor(req), name, dto.reason);
  }

  private actor(req: AdminRequest): AdminActor {
    const username = req.user?.username;
    if (typeof username !== 'string' || !username) {
      throw new UnauthorizedException('Token sin usuario');
    }
    // La web (proxy de Astro, autenticado con API key) informa la IP real del cliente
    const ip = req.headers['x-client-ip'];
    return { username, ip: Array.isArray(ip) ? ip[0] : ip };
  }
}
