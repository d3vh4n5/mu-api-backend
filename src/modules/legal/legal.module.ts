import { Module } from '@nestjs/common';
import { EmailModule } from 'src/common/email/email.module';
import { LegalController } from './legal.controller';
import { LegalService } from './legal.service';

@Module({
  imports: [EmailModule],
  controllers: [LegalController],
  providers: [LegalService],
})
export class LegalModule {}
