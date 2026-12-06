import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { UpdatesService } from './updates.service';
import { BenefitsCoreModule } from '../benefits/benefits-core.module';
import { UserModule } from '../user/user.module';

@Module({
  imports: [AuthModule, BenefitsCoreModule, UserModule],
  controllers: [AdminController],
  providers: [AdminService, AdminGuard, UpdatesService],
})
export class AdminModule {}
