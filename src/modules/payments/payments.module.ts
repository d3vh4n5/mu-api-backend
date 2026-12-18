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

@Module({
  imports: [AuthModule, EmailModule],
  controllers: [
    PaymentsWebhookController,
    AccountPaymentsController,
    AdminPaymentsController,
    AdminRefundsController,
  ],
  providers: [PaymentsService, RefundsService, MercadoPagoClient, AdminGuard],
})
export class PaymentsModule {}
