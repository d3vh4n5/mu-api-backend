import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { AdminBenefitsController } from './benefits.controller';
import { BenefitsCoreModule } from './benefits-core.module';

/** Endpoints del panel admin de beneficios y promos. */
@Module({
  imports: [AuthModule, BenefitsCoreModule],
  controllers: [AdminBenefitsController],
  providers: [AdminGuard],
})
export class BenefitsModule {}
