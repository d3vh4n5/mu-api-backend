/**
 * Permisos del panel. `view` es el permiso de "ver" que una acción necesita:
 * no tiene sentido devolver un pago sin poder abrir la sección Pagos.
 * La clave se guarda en AdminRolePermission: no renombrarla sin migrar.
 */
export const PERMISSIONS = {
  'search.view': { section: 'Buscar', label: 'Ver cuentas y personajes' },
  'accounts.ban': {
    section: 'Buscar',
    label: 'Banear y desbanear cuentas',
    view: 'search.view',
  },
  'accounts.verify': {
    section: 'Buscar',
    label: 'Verificar el correo de una cuenta',
    view: 'search.view',
  },
  'characters.ban': {
    section: 'Buscar',
    label: 'Banear y desbanear personajes',
    view: 'search.view',
  },
  'characters.edit': {
    section: 'Buscar',
    label: 'Editar personajes',
    view: 'search.view',
  },
  'characters.gm': {
    section: 'Buscar',
    label: 'Dar y quitar GM',
    view: 'search.view',
  },
  'tickets.view': { section: 'Tickets', label: 'Ver tickets' },
  'tickets.reply': {
    section: 'Tickets',
    label: 'Responder y reabrir tickets',
    view: 'tickets.view',
  },
  'notices.view': { section: 'Avisos', label: 'Ver avisos' },
  'notices.manage': {
    section: 'Avisos',
    label: 'Mandar y borrar avisos',
    view: 'notices.view',
  },
  'online.view': { section: 'Online', label: 'Ver jugadores conectados' },
  'stats.view': { section: 'Estadísticas', label: 'Ver estadísticas' },
  'web.view': { section: 'Tráfico web', label: 'Ver tráfico web' },
  'audit.view': { section: 'Auditoría', label: 'Ver auditoría' },
  'gm.view': { section: 'Herramientas GM', label: 'Usar herramientas GM' },
  'vip.view': { section: 'VIP', label: 'Ver cuentas VIP' },
  'vip.manage': {
    section: 'VIP',
    label: 'Dar y quitar VIP',
    view: 'vip.view',
  },
  'payments.view': { section: 'Pagos', label: 'Ver pagos' },
  'payments.manage': {
    section: 'Pagos',
    label: 'Acreditar, revocar y reenviar mails',
    view: 'payments.view',
  },
  'payments.refund': {
    section: 'Pagos',
    label: 'Devolver pagos',
    view: 'payments.view',
  },
  'benefits.view': { section: 'Beneficios', label: 'Ver beneficios' },
  'benefits.manage': {
    section: 'Beneficios',
    label: 'Editar beneficios y promociones',
    view: 'benefits.view',
  },
  'play.view': { section: 'Cliente 3D', label: 'Ver accesos al cliente 3D' },
  'play.manage': {
    section: 'Cliente 3D',
    label: 'Cambiar accesos al cliente 3D',
    view: 'play.view',
  },
  'news.view': { section: 'Noticias', label: 'Ver noticias' },
  'news.manage': {
    section: 'Noticias',
    label: 'Publicar, editar y moderar noticias',
    view: 'news.view',
  },
  'updates.view': {
    section: 'Actualizaciones',
    label: 'Ver archivos publicados',
  },
} as const satisfies Record<
  string,
  { section: string; label: string; view?: string }
>;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && Object.hasOwn(PERMISSIONS, value);
}

/** Permiso de "ver" que necesita una acción (null si ya es de ver). */
export function viewPermissionOf(permission: Permission): Permission | null {
  const info = PERMISSIONS[permission];
  return 'view' in info ? info.view : null;
}

/**
 * Deja la lista sin repetidos ni claves desconocidas (p. ej. de una versión
 * vieja) y suma el permiso de "ver" que necesita cada acción.
 */
export function cleanPermissions(values: readonly string[]): Permission[] {
  const result = new Set<Permission>();
  for (const value of values) {
    if (!isPermission(value)) continue;
    const view = viewPermissionOf(value);
    if (view) result.add(view);
    result.add(value);
  }
  return ALL_PERMISSIONS.filter((p) => result.has(p));
}
