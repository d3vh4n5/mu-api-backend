import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { AdminPlayController, PlayController } from './play.controller';
import { PlayAccessService } from './play-access.service';

@Module({
  imports: [AuthModule],
  controllers: [PlayController, AdminPlayController],
  providers: [PlayAccessService, AdminGuard],
})
export class PlayModule {}
