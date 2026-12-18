import type { PrismaService } from '../../prisma/prisma.service';
import {
  ALL_PERMISSIONS,
  cleanPermissions,
  type Permission,
} from './permissions';

export type AdminAccess = {
  username: string;
  roleId: number;
  roleName: string;
  isOwner: boolean;
  permissions: Permission[];
};

/**
 * Rol y permisos de una cuenta, leídos de la base. null si no es del equipo o
 * si está baneada (así un ban corta el acceso aunque el token siga vigente).
 */
export async function loadAdminAccess(
  prisma: PrismaService,
  username: string,
): Promise<AdminAccess | null> {
  const [member, account] = await Promise.all([
    prisma.adminMember.findUnique({
      where: { AccountId: username },
      include: { Role: { include: { Permissions: true } } },
    }),
    prisma.mEMB_INFO.findFirst({
      where: { memb___id: username },
      select: { ctl1_code: true },
    }),
  ]);
  if (!member || !account || account.ctl1_code === '1') return null;
  return {
    username: member.AccountId,
    roleId: member.RoleId,
    roleName: member.Role.Name,
    isOwner: member.Role.IsOwner,
    permissions: member.Role.IsOwner
      ? [...ALL_PERMISSIONS]
      : cleanPermissions(member.Role.Permissions.map((p) => p.Permission)),
  };
}

export function can(
  access: AdminAccess | null,
  permission: Permission,
): boolean {
  return !!access && access.permissions.includes(permission);
}
