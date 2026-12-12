import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { REACTIONS, type ReactionCode } from '../poll-rules';

export class VoteDto {
  @IsInt({ message: 'Opción inválida' })
  @Min(1, { message: 'Opción inválida' })
  optionId: number;
}

/** null = sacar la reacción. */
export class ReactionDto {
  @ValidateIf((_, value) => value !== null)
  @IsIn(REACTIONS, { message: 'Reacción inválida' })
  reaction: ReactionCode | null;
}

export class CommentDto {
  @IsString()
  @Length(1, 500, {
    message: 'El comentario debe tener entre 1 y 500 caracteres',
  })
  body: string;

  /** Personaje de la cuenta que firma. */
  @IsString()
  @Length(1, 10, { message: 'Elegí un personaje de tu cuenta' })
  character: string;
}

export class InteractionsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  commentsPage?: number;
}
