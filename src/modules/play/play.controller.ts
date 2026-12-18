import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IsIn, IsString, Length } from 'class-validator';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import type { AdminActor } from '../../common/audit/admin-audit';
import {
  PLAY_MODES,
  PlayAccessService,
  type PlayMode,
} from './play-access.service';

export class PlayModeDto {
  @IsIn(PLAY_MODES as unknown as string[], { message: 'Modo inválido' })
  mode: PlayMode;
}

export class PlayAccountDto {
  @IsString()
  @Length(1, 10, { message: 'Cuenta inválida' })
  username: string;
}

type Req = {
  user?: { username?: unknown };
  headers: Record<string, string | string[] | undefined>;
};

/**
 * Acceso al cliente 3D web. Lo consulta el front (servidor y Header) con su API key; el token de la sesión
 * es opcional: sin él solo se entra en modo 'all'.
 */
@Controller('play')
@UseGuards(ApiKeyGuard)
export class PlayController {
  constructor(
    private readonly access: PlayAccessService,
    private readonly jwt: JwtService,
  ) {}

  @Get('access')
  async check(@Req() req: Req) {
    const [scheme, token] =
      (req.headers.authorization as string | undefined)?.split(' ') ?? [];
    let username: string | null = null;
    if (scheme === 'Bearer' && token) {
      try {
        const payload = await this.jwt.verifyAsync<{ username?: unknown }>(
          token,
        );
        if (typeof payload.username === 'string') username = payload.username;
      } catch {
        /* token vencido: como sin sesión */
      }
    }
    return this.access.access(username);
  }
}

/** Configuración del acceso desde /admin (auditada). */
@Controller('admin/play-access')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminPlayController {
  constructor(private readonly access: PlayAccessService) {}

  @Get()
  @RequirePermission('play.view')
  list() {
    return this.access.list();
  }

  @Put('mode')
  @RequirePermission('play.manage')
  setMode(@Req() req: Req, @Body() dto: PlayModeDto) {
    return this.access.setMode(actor(req), dto.mode);
  }

  @Post('accounts')
  @RequirePermission('play.manage')
  @HttpCode(200)
  add(@Req() req: Req, @Body() dto: PlayAccountDto) {
    return this.access.add(actor(req), dto.username);
  }

  @Delete('accounts/:username')
  @RequirePermission('play.manage')
  remove(@Req() req: Req, @Param('username') username: string) {
    return this.access.remove(actor(req), username);
  }
}

function actor(req: Req): AdminActor {
  const username = req.user?.username;
  if (typeof username !== 'string' || !username)
    throw new UnauthorizedException('Token sin usuario');
  const ip = req.headers['x-client-ip'];
  return { username, ip: Array.isArray(ip) ? ip[0] : ip };
}
