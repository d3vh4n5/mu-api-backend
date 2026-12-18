import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALL_PERMISSIONS,
  cleanPermissions,
  isPermission,
  viewPermissionOf,
} from './permissions';

describe('permisos del panel', () => {
  it('agrega el permiso de ver que necesita una acción', () => {
    expect(cleanPermissions(['payments.refund'])).toEqual([
      'payments.view',
      'payments.refund',
    ]);
  });

  it('descarta repetidos y claves desconocidas', () => {
    expect(
      cleanPermissions(['news.view', 'news.view', 'toString', 'root']),
    ).toEqual(['news.view']);
    expect(isPermission('constructor')).toBe(false);
  });

  it('cada "view" apunta a un permiso que existe', () => {
    for (const p of ALL_PERMISSIONS) {
      const view = viewPermissionOf(p);
      if (view) expect(isPermission(view)).toBe(true);
    }
  });

  it('la migración solo usa permisos del catálogo y no reparte devoluciones', () => {
    const sql = readFileSync(
      join(process.cwd(), 'prisma/migrations/21_admin_roles/migration.sql'),
      'utf8',
    );
    const used = [...sql.matchAll(/'([a-z]+\.[a-z]+)'/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((p) => !isPermission(p))).toEqual([]);
    expect(used).not.toContain('payments.refund');
    // Administrador: todo lo demás
    expect(new Set(used).size).toBe(ALL_PERMISSIONS.length - 1);
  });
});
