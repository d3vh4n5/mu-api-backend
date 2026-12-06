import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { WebStatsService } from './web-stats.service';

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, WebStatsService],
  exports: [WebStatsService],
})
export class AnalyticsModule {}
