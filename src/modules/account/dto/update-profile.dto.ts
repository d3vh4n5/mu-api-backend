import {
  IsBoolean,
  IsISO31661Alpha2,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  FULL_NAME_MAX,
  FULL_NAME_PATTERN,
} from '../../user/dto/create-user.dto';
import { IsInternationalPhone } from '../../user/validators/phone';

/** Datos que el jugador puede cambiar desde "Mis datos". */
export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(FULL_NAME_MAX)
  @Matches(FULL_NAME_PATTERN, {
    message:
      'El nombre solo puede tener letras, espacios, apóstrofos y guiones',
  })
  name?: string;

  @IsOptional()
  @IsISO31661Alpha2({ message: 'Elegí un país válido' })
  country?: string;

  @IsOptional()
  @IsInternationalPhone()
  phone?: string;

  @IsOptional()
  @IsBoolean()
  marketingOptIn?: boolean;
}
