import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service';
import {
  can,
  loadAdminAccess,
  type AdminAccess,
} from '../permissions/admin-access';
import {
  ANY_MEMBER,
  OWNER_ONLY,
  PERMISSION_KEY,
  type RequiredAccess,
} from '../permissions/require-permission.decorator';

/**
 * ctl1_code de administrador dentro del juego. No da acceso al panel (eso sale
 * de AdminMember): solo se usa para no banear esas cuentas.
 */
export const ADMIN_CONTROL_CODES = ['8', '32'];

type AdminRequest = {
  user?: { username?: unknown };
  adminAccess?: AdminAccess;
};

/**
 * Verifica contra la base, en cada request, que el rol de la cuenta tenga el
 * permiso que pide el endpoint (@RequirePermission). Cambiar un rol tiene
 * efecto inmediato. Un endpoint sin permiso declarado se rechaza siempre.
 * Debe usarse después de JwtAuthGuard.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<
      RequiredAccess | undefined
    >(PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const username = request.user?.username;
    if (!required || typeof username !== 'string' || !username) throw denied();

    const access = await loadAdminAccess(this.prisma, username);
    if (!access) throw denied();
    const allowed =
      access.isOwner ||
      required === ANY_MEMBER ||
      (required !== OWNER_ONLY && can(access, required));
    if (!allowed) throw denied();

    request.adminAccess = access;
    return true;
  }
}

function denied() {
  return new ForbiddenException('No tenés permisos para esta acción');
}
