import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { EmailModule } from '../../common/email/email.module';
import { AuthModule } from '../auth/auth.module';
import {
  AdminTicketsController,
  TicketsController,
} from './tickets.controller';
import { TicketsService } from './tickets.service';

@Module({
  imports: [AuthModule, EmailModule],
  controllers: [TicketsController, AdminTicketsController],
  providers: [TicketsService, AdminGuard],
})
export class TicketsModule {}
