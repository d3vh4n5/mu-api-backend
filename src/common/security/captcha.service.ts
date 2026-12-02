import { Injectable, Logger, Optional } from '@nestjs/common';

const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Los tokens de Turnstile miden hasta 2048 caracteres. */
const MAX_TOKEN_LENGTH = 2048;

/**
 * Verifica tokens de Cloudflare Turnstile (captcha anti-bots).
 *
 * Sin TURNSTILE_SECRET_KEY queda desactivado y deja pasar todo, para que
 * desarrollo y entornos sin claves funcionen igual que antes.
 * Si Cloudflare no responde, rechaza (falla cerrado).
 */
@Injectable()
export class CaptchaService {
  private readonly logger = new Logger('Captcha');
  private readonly secret: string;

  constructor(@Optional() secret?: string) {
    this.secret = (secret ?? process.env.TURNSTILE_SECRET_KEY ?? '').trim();
    if (!this.secret && process.env.NODE_ENV === 'production') {
      this.logger.warn(
        'TURNSTILE_SECRET_KEY no está configurada: el captcha está DESACTIVADO',
      );
    }
  }

  get enabled(): boolean {
    return this.secret.length > 0;
  }

  async verify(token: string | undefined, ip?: string): Promise<boolean> {
    if (!this.enabled) return true;
    if (!token || token.length > MAX_TOKEN_LENGTH) return false;

    const body = new URLSearchParams({ secret: this.secret, response: token });
    if (ip) body.set('remoteip', ip);

    try {
      const response = await fetch(SITEVERIFY_URL, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        this.logger.error(`siteverify respondió HTTP ${response.status}`);
        return false;
      }
      const result = (await response.json()) as {
        success?: boolean;
        'error-codes'?: string[];
      };
      if (result.success !== true) {
        this.logger.warn(
          `Captcha rechazado (${(result['error-codes'] ?? []).join(', ') || 'sin código'})`,
        );
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error(
        `No se pudo verificar el captcha: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
