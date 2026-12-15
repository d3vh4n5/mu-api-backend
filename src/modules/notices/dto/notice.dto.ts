import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Igual que el resto del panel: sin comodines de LIKE ni comillas. */
const ACCOUNT_RE = /^[^[\]%"\\]{1,10}$/;

export const NOTICE_FILTERS = ['all', 'unread', 'read'] as const;
export type NoticeFilter = (typeof NOTICE_FILTERS)[number];

/** Aviso del staff a una cuenta. */
export class SendNoticeDto {
  @Transform(trim)
  @IsString()
  @Matches(ACCOUNT_RE, { message: 'Cuenta inválida' })
  account: string;

  @Transform(trim)
  @IsString()
  @Length(3, 120, { message: 'El título debe tener entre 3 y 120 caracteres' })
  subject: string;

  @Transform(trim)
  @IsString()
  @Length(3, 2000, {
    message: 'El mensaje debe tener entre 3 y 2000 caracteres',
  })
  message: string;
}

export class NoticeListQueryDto {
  @IsOptional()
  @IsString()
  @Matches(ACCOUNT_RE, { message: 'Cuenta inválida' })
  account?: string;

  @IsOptional()
  @IsIn(NOTICE_FILTERS)
  status?: NoticeFilter;
}
