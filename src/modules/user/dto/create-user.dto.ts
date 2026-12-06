import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsISO31661Alpha2,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsInternationalPhone, normalizePhone } from '../validators/phone';

/** Letras (con tildes y ñ), espacios, apóstrofo, punto y guion. */
export const FULL_NAME_PATTERN = /^[A-Za-zÀ-ÖØ-öø-ÿ' .-]+$/;
export const FULL_NAME_MAX = 100;

/**
 * El cliente del MU acepta hasta 10 caracteres y el JoinServer compara el
 * hash de esos bytes: solo letras y números para que se pueda escribir igual
 * en el juego y en la web.
 */
export const PASSWORD_PATTERN = /^[A-Za-z0-9]{6,10}$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

export class CreateUserDto {
  @IsString()
  @MinLength(4)
  @MaxLength(10)
  @Matches(/^[A-Za-z0-9]+$/, {
    message: 'El usuario solo puede tener letras y números',
  })
  username: string;

  @IsString()
  @Matches(PASSWORD_PATTERN, {
    message: 'La contraseña debe tener de 6 a 10 letras o números',
  })
  password: string;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(FULL_NAME_MAX)
  @Matches(FULL_NAME_PATTERN, {
    message:
      'El nombre solo puede tener letras, espacios, apóstrofos y guiones',
  })
  name: string;

  @Transform(trim)
  @IsString()
  @IsEmail()
  @MaxLength(50)
  email: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsISO31661Alpha2({ message: 'Elegí un país válido' })
  country: string;

  @Transform(({ value }: { value: unknown }) => normalizePhone(value))
  @IsInternationalPhone()
  phone: string;

  @IsOptional()
  @IsBoolean()
  marketingOptIn?: boolean;

  @Equals(true, { message: 'Debés aceptar los términos y condiciones' })
  acceptTerms: boolean;
}
