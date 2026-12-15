import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import type { AdminActor } from '../../common/audit/admin-audit';
import { realClientIp } from '../../common/security/request-utils';
import { NoticesService } from './notices.service';
import { NoticeListQueryDto, SendNoticeDto } from './dto/notice.dto';

type AuthenticatedRequest = { user?: { username?: unknown } };

function usernameOf(req: AuthenticatedRequest): string {
  const username = req.user?.username;
  if (typeof username !== 'string' || !username) {
    throw new UnauthorizedException('Token sin usuario');
  }
  return username;
}

/** Avisos sin leer de la cuenta logueada (cartel en "Mi cuenta"). */
@Controller('account/notices')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
export class NoticesController {
  constructor(private readonly noticesService: NoticesService) {}

  @Get()
  pending(@Req() req: AuthenticatedRequest) {
    return this.noticesService.pendingForPlayer(usernameOf(req));
  }

  @Get('history')
  history(@Req() req: AuthenticatedRequest) {
    return this.noticesService.historyForPlayer(usernameOf(req));
  }

  @Post(':id/read')
  @HttpCode(200)
  read(
    @Req() req: AuthenticatedRequest & Request,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.noticesService.markRead(usernameOf(req), id, realClientIp(req));
  }
}

/** Avisos en el panel admin. Enviar y retirar quedan auditados. */
@Controller('admin/notices')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminNoticesController {
  constructor(private readonly noticesService: NoticesService) {}

  @Get()
  list(@Query() query: NoticeListQueryDto) {
    return this.noticesService.listAdmin(query);
  }

  @Post()
  send(@Req() req: AuthenticatedRequest & Request, @Body() dto: SendNoticeDto) {
    return this.noticesService.send(this.actor(req), dto);
  }

  @Delete(':id')
  remove(
    @Req() req: AuthenticatedRequest & Request,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.noticesService.remove(this.actor(req), id);
  }

  private actor(req: AuthenticatedRequest & Request): AdminActor {
    return { username: usernameOf(req), ip: realClientIp(req) };
  }
}
