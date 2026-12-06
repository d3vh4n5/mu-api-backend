import { createHmac } from 'node:crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { TrackEventDto } from './dto/track-event.dto';
import { browserOf, deviceOf, isBot, osOf } from './user-agent';

/** Eventos más viejos que esto se borran. */
export const WEB_EVENT_RETENTION_DAYS = 365;

/** Texto de una línea, sin espacios repetidos, cortado al largo de la columna. */
export function cleanText(value: string | undefined, max: number) {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

/** Host del sitio de origen, sin "www." (nada si no parece un host). */
export function cleanHost(value: string | undefined) {
  const host = value
    ?.trim()
    .toLowerCase()
    .replace(/^www\./, '');
  return host && /^[a-z0-9.-]{1,100}$/.test(host) ? host : null;
}

/** Destino de un link sin query ni hash: pueden traer tokens o claves. */
export function cleanTarget(value: string | undefined) {
  return cleanText(value?.split(/[?#]/)[0], 300);
}

/**
 * Id anónimo del visitante: HMAC de IP + navegador con una clave que cambia
 * cada día. Sirve para contar visitantes únicos por día sin guardar la IP ni
 * poder seguir a alguien de un día al otro.
 */
export function visitorId(
  secret: string,
  day: string,
  ip: string,
  userAgent: string,
) {
  return createHmac('sha256', `${secret}:${day}`)
    .update(`${ip}|${userAgent}`)
    .digest('hex')
    .slice(0, 16);
}

/** Fecha local (YYYY-MM-DD) del servidor donde corre la API. */
function localDay(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Guarda los eventos que manda la web (vía el BFF) en WebEvent. */
@Injectable()
export class AnalyticsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Analytics');
  private timer?: NodeJS.Timeout;
  private readonly secret =
    process.env.ANALYTICS_SECRET ?? process.env.SECRET_API_KEY ?? 'mu-web';

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.purge(), 6 * 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Devuelve false si el evento se descartó (bot). */
  async record(dto: TrackEventDto, ip: string): Promise<boolean> {
    const userAgent = dto.userAgent ?? '';
    if (isBot(userAgent)) return false;

    try {
      await this.prisma.webEvent.create({
        data: {
          Type: dto.type,
          Path: dto.path.slice(0, 200),
          Label: cleanText(dto.label, 100),
          Target: cleanTarget(dto.target),
          Area: dto.area ?? null,
          Referrer: dto.type === 'view' ? cleanHost(dto.referrer) : null,
          Source: dto.type === 'view' ? cleanText(dto.source, 60) : null,
          Visitor: visitorId(this.secret, localDay(), ip, userAgent),
          Session: dto.session.toLowerCase(),
          Entry: dto.type === 'view' && dto.entry === true,
          Device: deviceOf(userAgent, dto.width),
          Browser: browserOf(userAgent),
          Os: osOf(userAgent),
          Country: dto.country ?? null,
          LoggedIn: dto.loggedIn === true,
          DurationMs: dto.type === 'leave' ? (dto.durationMs ?? null) : null,
          Scroll: dto.type === 'leave' ? (dto.scroll ?? null) : null,
        },
      });
      return true;
    } catch (error) {
      this.logger.warn(
        `No se pudo guardar el evento: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  async purge() {
    try {
      await this.prisma.$executeRaw`
        DELETE FROM [dbo].[WebEvent]
        WHERE [CreatedAt] < DATEADD(day, ${-WEB_EVENT_RETENTION_DAYS}, GETDATE())`;
    } catch (error) {
      this.logger.warn(
        `No se pudieron borrar eventos viejos: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
