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
import { LauncherModule } from './modules/launcher/launcher.module';
import { PlayersModule } from './modules/players/players.module';
import { ClientPublishModule } from './modules/tools/client-publish/client-publish.module';
import { AccountModule } from './modules/account/account.module';
import { AdminModule } from './modules/admin/admin.module';
import { NewsModule } from './modules/news/news.module';
import { VipModule } from './modules/vip/vip.module';
import { BenefitsModule } from './modules/benefits/benefits.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { LegalModule } from './modules/legal/legal.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { NoticesModule } from './modules/notices/notices.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { TeamModule } from './modules/team/team.module';
import { PlayModule } from './modules/play/play.module';
import { PrismaModule } from './prisma/prisma.module';
import { SecurityModule } from './common/security/security.module';
import { AppThrottlerGuard } from './common/security/app-throttler.guard';

// DESHABILITADOS a propósito: GET /seed y POST /tools/server-reset BORRAN cuentas y
// personajes. Para usar uno en desarrollo, descomentar su import, devOnlyModules y la
// línea ...devOnlyModules. Aun así, solo funcionan con NODE_ENV=development.
// import { SeedModule } from './modules/seed/seed.module';
// import { ServerResetModule } from './modules/tools/server-reset/server-reset.module';
// const devOnlyModules =
//   process.env.NODE_ENV === 'development' ? [SeedModule, ServerResetModule] : [];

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
    ClientPublishModule,
    AccountModule,
    AdminModule,
    NewsModule,
    VipModule,
    LegalModule,
    TicketsModule,
    NoticesModule,
    BenefitsModule,
    PaymentsModule,
    AnalyticsModule,
    PlayModule,
    TeamModule,
    // ...devOnlyModules, // deshabilitado (ver arriba)
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
