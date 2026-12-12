import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { AdminNewsController, NewsController } from './news.controller';
import { NewsService } from './news.service';
import {
  AccountNewsController,
  AdminNewsPollController,
  NewsInteractionsController,
} from './news-interactions.controller';
import { NewsInteractionsService } from './news-interactions.service';

@Module({
  imports: [AuthModule],
  controllers: [
    NewsController,
    AdminNewsController,
    NewsInteractionsController,
    AccountNewsController,
    AdminNewsPollController,
  ],
  providers: [NewsService, NewsInteractionsService, AdminGuard],
  exports: [NewsService],
})
export class NewsModule {}
