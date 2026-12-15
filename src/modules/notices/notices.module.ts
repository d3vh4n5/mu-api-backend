import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import {
  AdminNoticesController,
  NoticesController,
} from './notices.controller';
import { NoticesService } from './notices.service';

@Module({
  imports: [AuthModule],
  controllers: [NoticesController, AdminNoticesController],
  providers: [NoticesService, AdminGuard],
})
export class NoticesModule {}
