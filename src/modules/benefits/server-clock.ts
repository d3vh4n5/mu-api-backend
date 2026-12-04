import type { PrismaService } from '../../prisma/prisma.service';

/**
 * Hora oficial de los beneficios: GETDATE() del SQL Server, la misma con la
 * que el juego (WZ_GetAccountLevel) decide si un VIP venció y la que usan los
 * triggers de promos.
 *
 * Prisma (adaptador mssql) lee DATETIME como UTC, así que el Date devuelto
 * tiene en sus campos UTC la hora de pared del servidor. Usar siempre
 * getTime()/toISOString() sobre él, nunca la hora local de Node.
 */
export async function serverNow(
  prisma: Pick<PrismaService, '$queryRaw'>,
): Promise<Date> {
  const rows = await prisma.$queryRaw<{ now: Date }[]>`SELECT GETDATE() AS now`;
  return rows[0].now;
}
