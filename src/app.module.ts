import 'dotenv/config';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { UserModule } from './modules/user/user.module';
import { RankingModule } from './modules/ranking/ranking.module';
import { DataExportModule } from './modules/tools/data-export/data-export.module';
import { SeedModule } from './modules/seed/seed.module';
import { LauncherModule } from './modules/launcher/launcher.module';
import { PlayersModule } from './modules/players/players.module';
import { ServerResetModule } from './modules/tools/server-reset/server-reset.module';
import { ClientPublishModule } from './modules/tools/client-publish/client-publish.module';
import { AccountModule } from './modules/account/account.module';
import { AdminModule } from './modules/admin/admin.module';
import { NewsModule } from './modules/news/news.module';
import { VipModule } from './modules/vip/vip.module';
import { BenefitsModule } from './modules/benefits/benefits.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { LegalModule } from './modules/legal/legal.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { PlayModule } from './modules/play/play.module';
import { PrismaModule } from './prisma/prisma.module';
import { SecurityModule } from './common/security/security.module';
import { AppThrottlerGuard } from './common/security/app-throttler.guard';

// El seed BORRA MEMB_INFO/Character/AccountCharacter: solo se registra en desarrollo.
const devOnlyModules =
  process.env.NODE_ENV === 'development' ? [SeedModule] : [];

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 120),
      },
    ]),
    PrismaModule,
    SecurityModule,
    HealthModule,
    AuthModule,
    UserModule,
    RankingModule,
    DataExportModule,
    LauncherModule,
    PlayersModule,
    ServerResetModule,
    ClientPublishModule,
    AccountModule,
    AdminModule,
    NewsModule,
    VipModule,
    LegalModule,
    TicketsModule,
    BenefitsModule,
    PaymentsModule,
    AnalyticsModule,
    PlayModule,
    ...devOnlyModules,
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
