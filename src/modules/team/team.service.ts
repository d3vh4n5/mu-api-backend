import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  writeAdminAudit,
  type AdminActor,
} from '../../common/audit/admin-audit';
import {
  ALL_PERMISSIONS,
  PERMISSIONS,
  cleanPermissions,
  isPermission,
  viewPermissionOf,
} from '../../common/permissions/permissions';
import type { SaveMemberDto, SaveRoleDto } from './dto/team.dto';

/** Serializable: dos cambios a la vez no pueden dejar el panel sin Dueño. */
const SERIALIZABLE = { isolationLevel: 'Serializable' } as const;

@Injectable()
export class TeamService implements OnModuleInit {
  private readonly logger = new Logger('Team');

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.ensureOwner();
    } catch (err) {
      // Sin la migración la API igual tiene que arrancar
      this.logger.error(
        `No se pudo verificar el Dueño: ${(err as Error).message}`,
      );
    }
  }

  /** Si no hay ningún Dueño, lo asigna a la cuenta de ADMIN_OWNER. */
  async ensureOwner() {
    const owners = await this.prisma.adminMember.count({
      where: { Role: { IsOwner: true } },
    });
    if (owners > 0) return;

    const username = process.env.ADMIN_OWNER?.trim();
    if (!username) {
      this.logger.warn('El panel no tiene Dueño: falta ADMIN_OWNER');
      return;
    }
    const [account, role] = await Promise.all([
      this.prisma.mEMB_INFO.findFirst({
        where: { memb___id: username },
        select: { memb___id: true },
      }),
      this.prisma.adminRole.findFirst({ where: { IsOwner: true } }),
    ]);
    if (!account || !role) {
      this.logger.warn(`No se pudo asignar el Dueño: revisar "${username}"`);
      return;
    }
    await this.prisma.adminMember.upsert({
      where: { AccountId: account.memb___id },
      create: {
        AccountId: account.memb___id,
        RoleId: role.Id,
        AddedBy: 'sistema',
      },
      update: { RoleId: role.Id },
    });
    await writeAdminAudit(
      this.prisma,
      { username: 'sistema' },
      {
        action: 'member.owner_assigned',
        targetType: 'member',
        target: account.memb___id,
        reason: 'ADMIN_OWNER',
      },
    );
    this.logger.log(`${account.memb___id} quedó como Dueño del panel`);
  }

  async overview() {
    const [roles, members] = await Promise.all([
      this.prisma.adminRole.findMany({
        include: { Permissions: true, _count: { select: { Members: true } } },
        orderBy: [{ IsOwner: 'desc' }, { Name: 'asc' }],
      }),
      this.prisma.adminMember.findMany({
        include: { Role: true },
        orderBy: { AddedAt: 'asc' },
      }),
    ]);
    return {
      permissions: ALL_PERMISSIONS.map((key) => ({
        key,
        section: PERMISSIONS[key].section,
        label: PERMISSIONS[key].label,
        requires: viewPermissionOf(key),
      })),
      roles: roles.map((r) => ({
        id: r.Id,
        name: r.Name,
        isOwner: r.IsOwner,
        members: r._count.Members,
        permissions: r.IsOwner
          ? ALL_PERMISSIONS
          : cleanPermissions(r.Permissions.map((p) => p.Permission)),
      })),
      members: members.map((m) => ({
        username: m.AccountId,
        roleId: m.RoleId,
        roleName: m.Role.Name,
        isOwner: m.Role.IsOwner,
        addedBy: m.AddedBy,
        addedAt: m.AddedAt,
      })),
    };
  }

  // ---------------------------------------------------------------- roles

  async createRole(actor: AdminActor, dto: SaveRoleDto) {
    const permissions = this.validPermissions(dto.permissions);
    await this.assertNameFree(dto.name);
    const role = await this.prisma.adminRole.create({
      data: {
        Name: dto.name,
        Permissions: {
          create: permissions.map((Permission) => ({ Permission })),
        },
      },
    });
    await writeAdminAudit(this.prisma, actor, {
      action: 'role.create',
      targetType: 'role',
      target: dto.name,
      details: { permissions },
    });
    return { id: role.Id, message: `Rol "${dto.name}" creado` };
  }

  async updateRole(actor: AdminActor, id: number, dto: SaveRoleDto) {
    const role = await this.findEditableRole(id);
    const permissions = this.validPermissions(dto.permissions);
    await this.assertNameFree(dto.name, id);
    await this.prisma.$transaction([
      this.prisma.$executeRaw`
        UPDATE [dbo].[AdminRole]
        SET [Name] = ${dto.name}, [UpdatedAt] = GETDATE() WHERE [Id] = ${id}`,
      this.prisma.adminRolePermission.deleteMany({ where: { RoleId: id } }),
      this.prisma.adminRolePermission.createMany({
        data: permissions.map((Permission) => ({ RoleId: id, Permission })),
      }),
    ]);
    const before = cleanPermissions(role.Permissions.map((p) => p.Permission));
    await writeAdminAudit(this.prisma, actor, {
      action: 'role.update',
      targetType: 'role',
      target: dto.name,
      details: {
        previousName: role.Name,
        added: permissions.filter((p) => !before.includes(p)),
        removed: before.filter((p) => !permissions.includes(p)),
      },
    });
    return { message: `Rol "${dto.name}" guardado` };
  }

  async deleteRole(actor: AdminActor, id: number) {
    const role = await this.findEditableRole(id);
    if (role._count.Members > 0) {
      throw new ConflictException(
        `El rol "${role.Name}" tiene ${role._count.Members} persona(s): primero cambiales el rol`,
      );
    }
    await this.prisma.adminRole.delete({ where: { Id: id } });
    await writeAdminAudit(this.prisma, actor, {
      action: 'role.delete',
      targetType: 'role',
      target: role.Name,
    });
    return { message: `Rol "${role.Name}" borrado` };
  }

  // -------------------------------------------------------------- personas

  /** Agrega a alguien al equipo o le cambia el rol. */
  async saveMember(actor: AdminActor, dto: SaveMemberDto) {
    const [account, role] = await Promise.all([
      this.prisma.mEMB_INFO.findFirst({
        where: { memb___id: dto.username },
        select: { memb___id: true },
      }),
      this.prisma.adminRole.findUnique({ where: { Id: dto.roleId } }),
    ]);
    if (!account) {
      throw new NotFoundException(`La cuenta "${dto.username}" no existe`);
    }
    if (!role) throw new NotFoundException('El rol no existe');
    const username = account.memb___id;

    const previous = await this.prisma.$transaction(async (tx) => {
      const current = await tx.adminMember.findUnique({
        where: { AccountId: username },
        include: { Role: true },
      });
      if (current?.Role.IsOwner && !role.IsOwner) {
        await this.assertAnotherOwner(tx, username);
      }
      await tx.adminMember.upsert({
        where: { AccountId: username },
        create: {
          AccountId: username,
          RoleId: role.Id,
          AddedBy: actor.username.slice(0, 10),
        },
        update: { RoleId: role.Id },
      });
      return current?.Role.Name ?? null;
    }, SERIALIZABLE);

    await writeAdminAudit(this.prisma, actor, {
      action: previous ? 'member.role_change' : 'member.add',
      targetType: 'member',
      target: username,
      details: { previousRole: previous, role: role.Name },
    });
    return { message: `${username} ahora es ${role.Name}` };
  }

  async removeMember(actor: AdminActor, username: string) {
    const role = await this.prisma.$transaction(async (tx) => {
      const current = await tx.adminMember.findUnique({
        where: { AccountId: username },
        include: { Role: true },
      });
      if (!current) {
        throw new NotFoundException(`"${username}" no está en el equipo`);
      }
      if (current.Role.IsOwner) await this.assertAnotherOwner(tx, username);
      await tx.adminMember.delete({ where: { AccountId: username } });
      return current.Role.Name;
    }, SERIALIZABLE);

    await writeAdminAudit(this.prisma, actor, {
      action: 'member.remove',
      targetType: 'member',
      target: username,
      details: { previousRole: role },
    });
    return { message: `${username} ya no tiene acceso al panel` };
  }

  // --------------------------------------------------------------- helpers

  private async assertAnotherOwner(
    tx: Pick<PrismaService, 'adminMember'>,
    username: string,
  ) {
    const others = await tx.adminMember.count({
      where: { Role: { IsOwner: true }, AccountId: { not: username } },
    });
    if (others === 0) {
      throw new BadRequestException(
        'Es el único Dueño: primero asigná otro, para no quedarte sin acceso',
      );
    }
  }

  private async findEditableRole(id: number) {
    const role = await this.prisma.adminRole.findUnique({
      where: { Id: id },
      include: { Permissions: true, _count: { select: { Members: true } } },
    });
    if (!role) throw new NotFoundException('El rol no existe');
    if (role.IsOwner) {
      throw new BadRequestException('El rol Dueño no se puede cambiar');
    }
    return role;
  }

  private async assertNameFree(name: string, exceptId?: number) {
    const existing = await this.prisma.adminRole.findFirst({
      where: { Name: name },
    });
    if (existing && existing.Id !== exceptId) {
      throw new ConflictException(`Ya hay un rol llamado "${name}"`);
    }
  }

  private validPermissions(values: string[]) {
    const unknown = values.filter((v) => !isPermission(v));
    if (unknown.length) {
      throw new BadRequestException(
        `Permiso desconocido: ${unknown.join(', ').slice(0, 100)}`,
      );
    }
    const permissions = cleanPermissions(values);
    if (!permissions.length) {
      throw new BadRequestException('Marcá al menos un permiso');
    }
    return permissions;
  }
}
