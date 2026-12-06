import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_PATTERN } from '../../user/dto/create-user.dto';

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(10)
  currentPassword: string;

  @IsString()
  @Matches(PASSWORD_PATTERN, {
    message: 'La contraseña nueva debe tener de 6 a 10 letras o números',
  })
  newPassword: string;
}
