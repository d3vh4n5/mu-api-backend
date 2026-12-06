import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

export class SearchDto {
  @IsString()
  @Length(2, 50, { message: 'La búsqueda debe tener entre 2 y 50 caracteres' })
  q: string;
}

export class ReasonDto {
  @IsString()
  @Length(3, 255, { message: 'Indicá un motivo (3 a 255 caracteres)' })
  reason: string;
}

export class OptionalReasonDto {
  @IsOptional()
  @IsString()
  @Length(0, 255)
  reason?: string;
}

export class SetVipDto extends OptionalReasonDto {
  @IsInt()
  @Min(0)
  @Max(3)
  level: number;

  /** Duración en días (requerida si level > 0). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  days?: number;

  /**
   * set (por defecto): el VIP vence en `days` días desde hoy.
   * extend: suma `days` al vencimiento actual si el VIP sigue vigente.
   */
  @IsOptional()
  @IsIn(['set', 'extend'], { message: 'Modo inválido' })
  mode?: 'set' | 'extend';
}

/**
 * Edición de un personaje desde el panel. Solo se mandan los campos que
 * cambian. Los topes los vuelve a revisar el servicio con las reglas del
 * servidor (game-rules.ts).
 */
export class EditCharacterDto extends OptionalReasonDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(400)
  level?: number;

  /** Puntos libres (LevelUpPoint). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  freePoints?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  strength?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  dexterity?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  vitality?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32767)
  energy?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(32767)
  leadership?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  resets?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  masterResets?: number;

  /** Zen en el inventario. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  money?: number;
}

export class OnlineHistoryQueryDto {
  @IsOptional()
  @IsIn(['24h', '7d', '30d', '90d'], { message: 'Rango inválido' })
  range?: '24h' | '7d' | '30d' | '90d';
}

export class VipListQueryDto {
  @IsOptional()
  @IsIn(['active', 'expired', 'all'], { message: 'Filtro inválido' })
  status?: 'active' | 'expired' | 'all';
}

export class AuditQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @IsString()
  @Length(1, 50)
  target?: string;
}
