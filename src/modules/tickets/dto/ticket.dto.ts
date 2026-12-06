import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBase64,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  ALLOWED_TYPES,
  MAX_FILE_BYTES,
  MAX_FILES_PER_MESSAGE,
} from '../attachments';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const TICKET_STATUSES = ['open', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Archivo en base64 (sin el prefijo "data:...;base64,"). */
export class AttachmentDto {
  @IsString()
  @Length(1, 200)
  name: string;

  @IsIn(ALLOWED_TYPES, {
    message: 'Solo se aceptan imágenes (PNG, JPG, WEBP, GIF), PDF o TXT',
  })
  type: string;

  @IsBase64()
  // Tope grueso antes de decodificar; el real lo controla parseAttachments
  @MaxLength(Math.ceil((MAX_FILE_BYTES * 4) / 3) + 4, {
    message: 'Cada archivo puede pesar hasta 2 MB',
  })
  data: string;
}

class WithAttachments {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_FILES_PER_MESSAGE, {
    message: `Podés adjuntar hasta ${MAX_FILES_PER_MESSAGE} archivos por mensaje`,
  })
  @ValidateNested({ each: true })
  @Type(() => AttachmentDto)
  attachments?: AttachmentDto[];
}

/** Alta de ticket desde "Mi cuenta". La cuenta sale del JWT. */
export class CreateTicketDto extends WithAttachments {
  @Transform(trim)
  @IsString()
  @Length(3, 120, { message: 'El asunto debe tener entre 3 y 120 caracteres' })
  subject: string;

  @Transform(trim)
  @IsString()
  @Length(10, 2000, {
    message: 'El mensaje debe tener entre 10 y 2000 caracteres',
  })
  message: string;
}

/** El jugador responde en su ticket. Puede ser solo un adjunto. */
export class PlayerReplyDto extends WithAttachments {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(0, 2000, { message: 'La respuesta admite hasta 2000 caracteres' })
  message?: string;
}

export class TicketListQueryDto {
  @IsOptional()
  @IsIn([...TICKET_STATUSES, 'all'])
  status?: TicketStatus | 'all';
}

/** Respuesta del staff. close: además lo da por resuelto. */
export class ReplyTicketDto extends WithAttachments {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(0, 2000, { message: 'La respuesta admite hasta 2000 caracteres' })
  reply?: string;

  @IsOptional()
  @IsBoolean()
  close?: boolean;
}
