import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { PAYMENT_STATUSES, type PaymentStatus } from '../payment-rules';

export class CheckoutDto {
  @IsInt()
  @Min(1)
  @Max(3)
  level: number;

  @IsInt()
  @Min(1)
  @Max(3650)
  days: number;
}

export class PaymentListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class AdminPaymentListQueryDto extends PaymentListQueryDto {
  @IsOptional()
  @IsString()
  @Length(1, 10)
  account?: string;

  @IsOptional()
  @IsIn(PAYMENT_STATUSES, { message: 'Estado inválido' })
  status?: PaymentStatus;

  /** Desde (inclusive), AAAA-MM-DD en hora del servidor. */
  @IsOptional()
  @Matches(DATE, { message: 'Fecha inválida (AAAA-MM-DD)' })
  from?: string;

  /** Hasta (inclusive), AAAA-MM-DD en hora del servidor. */
  @IsOptional()
  @Matches(DATE, { message: 'Fecha inválida (AAAA-MM-DD)' })
  to?: string;
}
