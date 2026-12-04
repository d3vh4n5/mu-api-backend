import { Module } from '@nestjs/common';
import { BenefitsService } from './benefits.service';

/**
 * Solo el servicio de beneficios, sin AuthModule: lo usan UserModule
 * (registro) y AdminModule. Va en su propio archivo para no formar el ciclo
 * de imports user.module → benefits.module → auth.module → user.module.
 */
@Module({
  providers: [BenefitsService],
  exports: [BenefitsService],
})
export class BenefitsCoreModule {}
