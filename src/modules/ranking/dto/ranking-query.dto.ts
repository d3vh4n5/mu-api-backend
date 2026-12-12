import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

/** Clase base del filtro: dw, dk, elf, mg, dl (incluye sus evoluciones). */
export const RANKING_CLASSES = {
  dw: 0,
  dk: 1,
  elf: 2,
  mg: 3,
  dl: 4,
} as const;

export type RankingClassKey = keyof typeof RANKING_CLASSES;

export class RankingQueryDto {
  @IsOptional()
  @IsIn(Object.keys(RANKING_CLASSES), { message: 'Clase inválida' })
  class?: RankingClassKey;

  /** Parte del nombre del personaje. */
  @IsOptional()
  @Matches(/^[^[\]%_"\\]{1,10}$/, { message: 'Nombre inválido' })
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([10, 25, 50, 100], { message: 'Tamaño de página inválido' })
  pageSize?: number;
}
