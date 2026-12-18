import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import type { AdminActor } from '../../common/audit/admin-audit';
import { realClientIp } from '../../common/security/request-utils';
import { TicketsService } from './tickets.service';
import {
  CreateTicketDto,
  PlayerReplyDto,
  ReplyTicketDto,
  TicketListQueryDto,
} from './dto/ticket.dto';

type AuthenticatedRequest = { user?: { username?: unknown } };

const CODE_RE = /^TCK-[A-Z0-9]{8}$/;

/** Imágenes se muestran en el chat; PDF y TXT se descargan. */
function sendFile(
  res: Response,
  file: { FileName: string; ContentType: string; Data: Uint8Array },
) {
  const inline = file.ContentType.startsWith('image/');
  const ascii = file.FileName.replace(/[^ -~]/g, '_').replace(/"/g, '');
  res.set({
    'Content-Type': file.ContentType,
    'Content-Length': String(file.Data.length),
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.FileName)}`,
    'Cache-Control': 'private, max-age=600',
    'X-Content-Type-Options': 'nosniff',
  });
  return new StreamableFile(Buffer.from(file.Data));
}

function usernameOf(req: AuthenticatedRequest): string {
  const username = req.user?.username;
  if (typeof username !== 'string' || !username) {
    throw new UnauthorizedException('Token sin usuario');
  }
  return username;
}

/** Tickets de la cuenta logueada ("Mi cuenta" > Ayuda y soporte). */
@Controller('account/tickets')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.ticketsService.listForPlayer(usernameOf(req));
  }

  // Cada ticket manda varios mails: límite bajo
  @Throttle({ default: { limit: 5, ttl: 60 * 60_000 } })
  @Post()
  create(
    @Req() req: AuthenticatedRequest & Request,
    @Body() dto: CreateTicketDto,
  ) {
    return this.ticketsService.create(usernameOf(req), dto, realClientIp(req));
  }
  @Throttle({ default: { limit: 20, ttl: 60 * 60_000 } })
  @Post(':code/reply')
  @HttpCode(200)
  reply(
    @Req() req: AuthenticatedRequest,
    @Param('code') code: string,
    @Body() dto: PlayerReplyDto,
  ) {
    if (!CODE_RE.test(code)) {
      throw new NotFoundException('Ticket no encontrado');
    }
    return this.ticketsService.playerReply(usernameOf(req), code, dto);
  }

  @Get(':code/attachments/:id')
  async attachment(
    @Req() req: AuthenticatedRequest,
    @Param('code') code: string,
    @Param('id', ParseIntPipe) id: number,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!CODE_RE.test(code))
      throw new NotFoundException('Archivo no encontrado');
    return sendFile(
      res,
      await this.ticketsService.attachmentForPlayer(usernameOf(req), code, id),
    );
  }
}

/** Tickets en el panel admin. Responder, cerrar y reabrir quedan auditados. */
@Controller('admin/tickets')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminTicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Get()
  @RequirePermission('tickets.view')
  list(@Query() query: TicketListQueryDto) {
    return this.ticketsService.listAdmin(query.status ?? 'open');
  }

  @Get('summary')
  @RequirePermission('tickets.view')
  summary() {
    return this.ticketsService.summary();
  }

  @Get(':id')
  @RequirePermission('tickets.view')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.ticketsService.getAdmin(id);
  }

  @Get(':id/attachments/:fileId')
  @RequirePermission('tickets.view')
  async attachment(
    @Param('id', ParseIntPipe) id: number,
    @Param('fileId', ParseIntPipe) fileId: number,
    @Res({ passthrough: true }) res: Response,
  ) {
    return sendFile(
      res,
      await this.ticketsService.attachmentForAdmin(id, fileId),
    );
  }

  @Post(':id/reply')
  @RequirePermission('tickets.reply')
  @HttpCode(200)
  reply(
    @Req() req: AuthenticatedRequest & Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReplyTicketDto,
  ) {
    return this.ticketsService.reply(this.actor(req), id, dto);
  }

  @Post(':id/reopen')
  @RequirePermission('tickets.reply')
  @HttpCode(200)
  reopen(
    @Req() req: AuthenticatedRequest & Request,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.ticketsService.reopen(this.actor(req), id);
  }

  private actor(req: AuthenticatedRequest & Request): AdminActor {
    return { username: usernameOf(req), ip: realClientIp(req) };
  }
}
