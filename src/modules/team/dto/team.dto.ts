import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsString,
  Length,
  Matches,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

export class SaveRoleDto {
  @Transform(trim)
  @IsString()
  @Length(2, 40, { message: 'El nombre debe tener entre 2 y 40 caracteres' })
  name: string;

  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  permissions: string[];
}

export class SaveMemberDto {
  @Transform(trim)
  @IsString()
  @Matches(/^[^[\]%"\\]{1,10}$/, { message: 'Cuenta inválida' })
  username: string;

  @IsInt()
  roleId: number;
}
