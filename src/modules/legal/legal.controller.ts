import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { CaptchaGuard } from '../../common/guards/captcha.guard';
import { realClientIp } from '../../common/security/request-utils';
import { WithdrawalDto } from './dto/withdrawal.dto';
import { LegalService } from './legal.service';

@Controller('legal')
export class LegalController {
  constructor(private readonly legalService: LegalService) {}

  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  @Post('/withdrawal')
  @UseGuards(ApiKeyGuard, CaptchaGuard)
  withdrawal(@Body() dto: WithdrawalDto, @Req() request: Request) {
    return this.legalService.requestWithdrawal(dto, realClientIp(request));
  }
}
