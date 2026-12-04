import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  SERVER_TEXT_PATTERN,
  type PromotionType,
  type VipMode,
} from '../benefit-rules';

const DATE_MESSAGE =
  'Fecha inválida: usá el formato AAAA-MM-DDTHH:mm (hora del servidor)';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Beneficios: VIP (siempre el nivel que se vende) y puntos por personaje nuevo. */
export class BenefitDto {
  @IsBoolean()
  vipEnabled: boolean;

  @IsIn(['days', 'until'], { message: 'Modo de VIP inválido' })
  vipMode: VipMode;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt({ message: 'Los días de VIP deben ser un número entero' })
  @Min(1, { message: 'Los días de VIP deben ser entre 1 y 365' })
  @Max(365, { message: 'Los días de VIP deben ser entre 1 y 365' })
  vipDays?: number | null;

  /** Hora del servidor, sin zona. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(SERVER_TEXT_PATTERN, { message: DATE_MESSAGE })
  vipUntil?: string | null;

  @IsInt({ message: 'Los puntos deben ser un número entero' })
  @Min(0, { message: 'Los puntos deben ser entre 0 y 65535' })
  @Max(65535, { message: 'Los puntos deben ser entre 0 y 65535' })
  bonusPoints: number;
}

export class CreatePromotionDto extends BenefitDto {
  @IsIn(['welcome', 'activity'], { message: 'Tipo de promo inválido' })
  type: PromotionType;

  @Transform(trim)
  @IsString()
  @Length(1, 80, { message: 'El nombre debe tener entre 1 y 80 caracteres' })
  name: string;

  /** Hora del servidor, sin zona. Inclusivo. */
  @Matches(SERVER_TEXT_PATTERN, { message: DATE_MESSAGE })
  startsAt: string;

  /** Hora del servidor, sin zona. Exclusivo. */
  @Matches(SERVER_TEXT_PATTERN, { message: DATE_MESSAGE })
  endsAt: string;
}

export class UpdatePromotionDto extends CreatePromotionDto {}
