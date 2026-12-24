import { Module } from '@nestjs/common';
import { AdminGuard } from '../../common/guards/admin.guard';
import { AuthModule } from '../auth/auth.module';
import { EmailModule } from '../../common/email/email.module';
import { MercadoPagoClient } from './mercadopago.client';
import {
  AccountPaymentsController,
  AdminPaymentsController,
  PaymentsWebhookController,
} from './payments.controller';
import { PaymentsService } from './payments.service';
import { AdminRefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { NowPaymentsClient } from './nowpayments.client';
import {
  AccountUsdtPaymentsController,
  NowPaymentsWebhookController,
} from './usdt-payments.controller';
import { UsdtPaymentsService } from './usdt-payments.service';

@Module({
  imports: [AuthModule, EmailModule],
  controllers: [
    PaymentsWebhookController,
    NowPaymentsWebhookController,
    // Antes que AccountPaymentsController (que tiene GET :id)
    AccountUsdtPaymentsController,
    AccountPaymentsController,
    AdminPaymentsController,
    AdminRefundsController,
  ],
  providers: [
    PaymentsService,
    UsdtPaymentsService,
    RefundsService,
    MercadoPagoClient,
    NowPaymentsClient,
    AdminGuard,
  ],
})
export class PaymentsModule {}
