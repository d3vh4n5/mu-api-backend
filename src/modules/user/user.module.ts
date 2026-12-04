import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { UserRepository } from './user.repository';
import { EmailModule } from 'src/common/email/email.module';
import { BenefitsCoreModule } from '../benefits/benefits-core.module';

@Module({
  imports: [EmailModule, BenefitsCoreModule],
  controllers: [UserController],
  providers: [UserService, UserRepository],
  exports: [UserService],
})
export class UserModule {}
