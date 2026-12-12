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
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { realClientIp } from '../../common/security/request-utils';
import { NewsInteractionsService } from './news-interactions.service';
import {
  CommentDto,
  InteractionsQueryDto,
  ReactionDto,
  VoteDto,
} from './dto/news-interactions.dto';

type AuthenticatedRequest = Request & { user?: { username?: unknown } };

function usernameOf(req: AuthenticatedRequest): string {
  const username = req.user?.username;
  if (typeof username !== 'string' || !username) {
    throw new UnauthorizedException('Token sin usuario');
  }
  return username;
}

// El ValidationPipe global valida pero no transforma: el query llega como texto
const pageOf = (query: InteractionsQueryDto) => Number(query.commentsPage ?? 1);

/** Votación, reacciones y comentarios de una noticia, sin sesión. */
@Controller('news/:id/interactions')
@UseGuards(ApiKeyGuard)
export class NewsInteractionsController {
  constructor(private readonly interactions: NewsInteractionsService) {}

  @Get()
  get(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: InteractionsQueryDto,
  ) {
    return this.interactions.get(id, null, pageOf(query));
  }
}

/** Lo mismo con la cuenta logueada: votar, reaccionar y comentar. */
@Controller('account/news')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
export class AccountNewsController {
  constructor(private readonly interactions: NewsInteractionsService) {}

  @Get(':id/interactions')
  get(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: InteractionsQueryDto,
  ) {
    return this.interactions.get(id, usernameOf(req), pageOf(query));
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/vote')
  @HttpCode(200)
  vote(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: VoteDto,
  ) {
    return this.interactions.vote(
      id,
      usernameOf(req),
      dto.optionId,
      realClientIp(req),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/reaction')
  @HttpCode(200)
  react(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReactionDto,
  ) {
    return this.interactions.react(id, usernameOf(req), dto.reaction ?? null);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/comments')
  @HttpCode(200)
  comment(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CommentDto,
  ) {
    return this.interactions.comment(
      id,
      usernameOf(req),
      dto.body,
      dto.character,
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Delete(':id/comments/:commentId')
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Param('commentId', ParseIntPipe) commentId: number,
  ) {
    return this.interactions.deleteComment(
      id,
      usernameOf(req),
      commentId,
      realClientIp(req),
    );
  }
}
