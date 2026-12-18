import { SetMetadata } from '@nestjs/common';
import type { Permission } from './permissions';

export const PERMISSION_KEY = 'admin:permission';

/** Cualquier miembro del equipo (p. ej. para saber qué puede ver). */
export const ANY_MEMBER = 'any-member';
/** Solo el Dueño: no se puede dar a otro rol. */
export const OWNER_ONLY = 'owner-only';

export type RequiredAccess = Permission | typeof ANY_MEMBER | typeof OWNER_ONLY;

/** Permiso que pide un endpoint del panel. Sin esto, AdminGuard lo rechaza. */
export const RequirePermission = (access: RequiredAccess) =>
  SetMetadata(PERMISSION_KEY, access);
