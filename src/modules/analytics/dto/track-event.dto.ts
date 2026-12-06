import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const EVENT_TYPES = [
  'view',
  'click',
  'download',
  'outbound',
  'leave',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const AREAS = ['header', 'nav', 'footer', 'main'] as const;

/**
 * Evento de la web. Lo arma el script del sitio y lo reenvía el BFF de Astro,
 * que agrega userAgent, country y loggedIn (el navegador no los manda).
 */
export class TrackEventDto {
  @IsIn(EVENT_TYPES)
  type: EventType;

  @IsString()
  @Matches(/^\/[^\s?#]*$/, { message: 'path inválido' })
  @MaxLength(200)
  path: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  target?: string;

  @IsOptional()
  @IsIn(AREAS)
  area?: (typeof AREAS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  referrer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @IsString()
  @Matches(/^[a-z0-9]{8,16}$/i, { message: 'session inválida' })
  session: string;

  @IsOptional()
  @IsBoolean()
  entry?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(24 * 60 * 60 * 1000)
  durationMs?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  scroll?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20000)
  width?: number;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  userAgent?: string;

  @IsOptional()
  @Matches(/^[A-Z]{2}$/)
  country?: string;

  @IsOptional()
  @IsBoolean()
  loggedIn?: boolean;
}

export class WebStatsQueryDto {
  @IsOptional()
  @IsIn(['24h', '7d', '30d', '90d'], { message: 'Rango inválido' })
  range?: '24h' | '7d' | '30d' | '90d';
}
