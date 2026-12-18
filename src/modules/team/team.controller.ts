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
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import type { AdminActor } from '../../common/audit/admin-audit';
import type { AdminAccess } from '../../common/permissions/admin-access';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import { SaveMemberDto, SaveRoleDto } from './dto/team.dto';
import { TeamService } from './team.service';

type TeamRequest = {
  adminAccess: AdminAccess;
  headers: Record<string, string | string[] | undefined>;
};

/** Roles y equipo del panel. Todo menos `me` es exclusivo del Dueño. */
@Controller('admin')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminTeamController {
  constructor(private readonly team: TeamService) {}

  /** Rol y permisos propios: la web los usa para mostrar cada sección. */
  @Get('me')
  @RequirePermission('any-member')
  me(@Req() req: TeamRequest) {
    const { username, roleName, isOwner, permissions } = req.adminAccess;
    return { username, roleName, isOwner, permissions };
  }

  @Get('team')
  @RequirePermission('owner-only')
  overview() {
    return this.team.overview();
  }

  @Post('roles')
  @RequirePermission('owner-only')
  createRole(@Req() req: TeamRequest, @Body() dto: SaveRoleDto) {
    return this.team.createRole(this.actor(req), dto);
  }

  @Put('roles/:id')
  @RequirePermission('owner-only')
  updateRole(
    @Req() req: TeamRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveRoleDto,
  ) {
    return this.team.updateRole(this.actor(req), id, dto);
  }

  @Delete('roles/:id')
  @RequirePermission('owner-only')
  deleteRole(@Req() req: TeamRequest, @Param('id', ParseIntPipe) id: number) {
    return this.team.deleteRole(this.actor(req), id);
  }

  @Post('team')
  @HttpCode(200)
  @RequirePermission('owner-only')
  saveMember(@Req() req: TeamRequest, @Body() dto: SaveMemberDto) {
    return this.team.saveMember(this.actor(req), dto);
  }

  @Delete('team/:username')
  @RequirePermission('owner-only')
  removeMember(@Req() req: TeamRequest, @Param('username') username: string) {
    return this.team.removeMember(this.actor(req), username);
  }

  private actor(req: TeamRequest): AdminActor {
    // La web (proxy de Astro, autenticado con API key) informa la IP real
    const ip = req.headers['x-client-ip'];
    return {
      username: req.adminAccess.username,
      ip: Array.isArray(ip) ? ip[0] : ip,
    };
  }
}
