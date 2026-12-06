import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EmailModule } from 'src/common/email/email.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { ProfileService } from './profile.service';

@Module({
  imports: [AuthModule, EmailModule],
  controllers: [AccountController],
  providers: [AccountService, ProfileService],
})
export class AccountModule {}
