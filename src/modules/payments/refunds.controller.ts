import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import type { AdminAccess } from '../../common/permissions/admin-access';
import { RequirePermission } from '../../common/permissions/require-permission.decorator';
import { ReasonDto } from '../admin/dto/admin.dto';
import { RefundsService } from './refunds.service';

type RefundRequest = {
  adminAccess: AdminAccess;
  headers: Record<string, string | string[] | undefined>;
};

/** Devoluciones por Mercado Pago. El :id es el del pago. */
@Controller('admin/refunds')
@UseGuards(ApiKeyGuard, JwtAuthGuard, AdminGuard)
export class AdminRefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @RequirePermission('payments.view')
  list() {
    return this.refunds.list();
  }

  @Get(':id')
  @RequirePermission('payments.view')
  detail(@Param('id') id: string) {
    return this.refunds.detail(id);
  }

  @Post(':id')
  @HttpCode(200)
  @RequirePermission('payments.refund')
  refund(
    @Req() req: RefundRequest,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    const ip = req.headers['x-client-ip'];
    return this.refunds.refund(
      {
        username: req.adminAccess.username,
        ip: Array.isArray(ip) ? ip[0] : ip,
      },
      id,
      dto.reason,
    );
  }
}
