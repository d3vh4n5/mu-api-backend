import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class WithdrawalDto {
  @IsEmail()
  @MaxLength(100)
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  @Matches(/^[A-Za-z0-9]*$/, {
    message: 'La cuenta solo tiene letras y números',
  })
  account?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(/^[0-9A-Za-z-]*$/, { message: 'El N.º de operación no es válido' })
  operation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;
}
