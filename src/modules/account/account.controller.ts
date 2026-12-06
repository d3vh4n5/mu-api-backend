import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AccountService } from './account.service';
import { AddPointsDto } from './dto/add-points.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { AuthService } from '../auth/auth.service';
import { Throttle } from '@nestjs/throttler';
import { ProfileService } from './profile.service';
import { realClientIp } from '../../common/security/request-utils';
import type { Request } from 'express';

type AuthenticatedRequest = { user?: { username?: unknown } };

/**
 * Panel de la cuenta logueada. Todas las acciones operan solo sobre la cuenta
 * del token: el usuario sale del JWT, nunca del body ni de la URL.
 */
@Controller('account')
@UseGuards(ApiKeyGuard, JwtAuthGuard)
export class AccountController {
  constructor(
    private readonly accountService: AccountService,
    private readonly profileService: ProfileService,
    private readonly authService: AuthService,
  ) {}

  @Get()
  overview(@Req() req: AuthenticatedRequest) {
    return this.accountService.getOverview(this.username(req));
  }

  // Límite bajo: frena que alguien con la sesión abierta pruebe contraseñas
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  @Post('password')
  @HttpCode(200)
  changePassword(
    @Req() req: AuthenticatedRequest & Request,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.profileService.changePassword(
      this.username(req),
      dto,
      realClientIp(req),
    );
  }

  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  @Post('email/verify')
  @HttpCode(200)
  sendEmailVerification(
    @Req() req: AuthenticatedRequest & { user?: { sub?: unknown } },
  ) {
    const id = req.user?.sub;
    if (typeof id !== 'number')
      throw new UnauthorizedException('Token sin cuenta');
    return this.authService.sendVerificationToAccount(id);
  }

  @Get('profile')
  profile(@Req() req: AuthenticatedRequest) {
    return this.profileService.get(this.username(req));
  }

  @Patch('profile')
  updateProfile(
    @Req() req: AuthenticatedRequest & Request,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.profileService.update(
      this.username(req),
      dto,
      realClientIp(req),
    );
  }

  @Post('characters/:name/reset')
  @HttpCode(200)
  reset(@Req() req: AuthenticatedRequest, @Param('name') name: string) {
    return this.accountService.reset(this.username(req), name);
  }

  @Post('characters/:name/add-points')
  @HttpCode(200)
  addPoints(
    @Req() req: AuthenticatedRequest,
    @Param('name') name: string,
    @Body() dto: AddPointsDto,
  ) {
    return this.accountService.addPoints(this.username(req), name, dto);
  }

  @Post('characters/:name/pk-clear')
  @HttpCode(200)
  clearPk(@Req() req: AuthenticatedRequest, @Param('name') name: string) {
    return this.accountService.clearPk(this.username(req), name);
  }

  @Post('characters/:name/unstuck')
  @HttpCode(200)
  unstuck(@Req() req: AuthenticatedRequest, @Param('name') name: string) {
    return this.accountService.unstuck(this.username(req), name);
  }

  private username(req: AuthenticatedRequest): string {
    const username = req.user?.username;
    if (typeof username !== 'string' || !username) {
      throw new UnauthorizedException('Token sin usuario');
    }
    return username;
  }
}
