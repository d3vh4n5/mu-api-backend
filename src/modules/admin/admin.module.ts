import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { UpdatesService } from './updates.service';
import { StatsService } from './stats.service';
import { GameCommandLogService } from './game-command-log.service';
import { AdminItemsService } from './items/admin-items.service';
import { BenefitsCoreModule } from '../benefits/benefits-core.module';
import { UserModule } from '../user/user.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [AuthModule, BenefitsCoreModule, UserModule, AnalyticsModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    AdminGuard,
    UpdatesService,
    StatsService,
    GameCommandLogService,
    AdminItemsService,
  ],
})
export class AdminModule {}
