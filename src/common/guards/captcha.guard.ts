import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { CaptchaService } from '../security/captcha.service';
import { headerValue, isBffRequest } from '../security/request-utils';

/**
 * Exige un captcha válido en las requests que vienen de la web (BFF de Astro),
 * que lo reenvía en `x-captcha-token` junto con la IP real en `x-client-ip`.
 *
 * Los clientes directos (launcher, scripts) no pasan por acá: no tienen
 * navegador para resolver el captcha y los frena el rate limit por IP.
 * Ponerlo después de ApiKeyGuard en las rutas que exigen key.
 */
@Injectable()
export class CaptchaGuard implements CanActivate {
  constructor(private readonly captcha: CaptchaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!isBffRequest(request)) return true;

    const ok = await this.captcha.verify(
      headerValue(request, 'x-captcha-token'),
      headerValue(request, 'x-client-ip'),
    );
    if (!ok) {
      throw new BadRequestException(
        'No pudimos verificar que no seas un robot. Recargá la página y volvé a intentarlo.',
      );
    }
    return true;
  }
}
