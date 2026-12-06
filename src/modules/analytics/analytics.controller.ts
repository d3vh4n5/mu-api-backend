import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { realClientIp } from '../../common/security/request-utils';
import { AnalyticsService } from './analytics.service';
import { TrackEventDto } from './dto/track-event.dto';

/** Eventos de la web. Solo los manda el BFF de Astro (/api/e). */
@Controller('analytics')
@UseGuards(ApiKeyGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Post('event')
  @HttpCode(204)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async event(@Req() req: Request, @Body() dto: TrackEventDto) {
    await this.analytics.record(dto, realClientIp(req));
  }
}
