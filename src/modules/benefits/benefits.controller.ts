import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import type { AdminActor } from '../../common/audit/admin-audit';
import { BenefitsService } from './benefits.service';
import {
  BenefitDto,
  CreatePromotionDto,
  UpdatePromotionDto,
} from './dto/benefits.dto';

type AdminRequest = {
  user?: { username?: unknown };
  headers: Record<string, string | string[] | undefined>;
};

/**
 * Beneficios para jugadores (panel admin): bienvenida fija y promos.
 * Las fechas viajan como hora del SQL Server, sin zona ("2026-01-15T23:59").
 */
@Controller('admin')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminBenefitsController {
  constructor(private readonly benefitsService: BenefitsService) {}

  @Get('benefits')
  @RequirePermission('benefits.view')
  overview() {
    return this.benefitsService.overview();
  }

  @Put('benefits/default')
  @RequirePermission('benefits.manage')
  updateDefaults(@Req() req: AdminRequest, @Body() dto: BenefitDto) {
    return this.benefitsService.updateDefaults(this.actor(req), dto);
  }

  @Post('promotions')
  @RequirePermission('benefits.manage')
  create(@Req() req: AdminRequest, @Body() dto: CreatePromotionDto) {
    return this.benefitsService.createPromotion(this.actor(req), dto);
  }

  @Put('promotions/:id')
  @RequirePermission('benefits.manage')
  update(
    @Req() req: AdminRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePromotionDto,
  ) {
    return this.benefitsService.updatePromotion(this.actor(req), id, dto);
  }

  @Post('promotions/:id/cancel')
  @RequirePermission('benefits.manage')
  @HttpCode(200)
  cancel(@Req() req: AdminRequest, @Param('id', ParseIntPipe) id: number) {
    return this.benefitsService.cancelPromotion(this.actor(req), id);
  }

  @Delete('promotions/:id')
  @RequirePermission('benefits.manage')
  @HttpCode(200)
  remove(@Req() req: AdminRequest, @Param('id', ParseIntPipe) id: number) {
    return this.benefitsService.deletePromotion(this.actor(req), id);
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
