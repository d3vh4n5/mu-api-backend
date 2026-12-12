import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AdminService, auditWhere } from './admin.service';
import { AuditQueryDto } from './dto/admin.dto';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('auditWhere', () => {
  it('sin filtros no restringe nada', () => {
    expect(auditWhere({})).toEqual({});
  });

  it('combina origen, cuenta/personaje y rango de fechas', () => {
    expect(
      auditWhere({
        source: 'game',
        who: 'Pepe',
        from: '2026-12-01T03:00:00.000Z',
        to: '2026-12-13T03:00:00.000Z',
      }),
    ).toEqual({
      AND: [
        { Action: { startsWith: 'game.' } },
        {
          OR: [
            { AdminUser: 'Pepe' },
            { Target: 'Pepe' },
            { Details: { contains: '"character":"Pepe"' } },
          ],
        },
        {
          CreatedAt: {
            gte: new Date('2026-12-01T03:00:00.000Z'),
            lt: new Date('2026-12-13T03:00:00.000Z'),
          },
        },
      ],
    });
  });

  it('solo web excluye los comandos del juego', () => {
    expect(auditWhere({ source: 'web' })).toEqual({
      AND: [{ NOT: { Action: { startsWith: 'game.' } } }],
    });
  });
});

describe('AuditQueryDto', () => {
  const errors = (query: Record<string, string>) =>
    validateSync(plainToInstance(AuditQueryDto, query)).map((e) => e.property);

  it('acepta filtros válidos', () => {
    expect(
      errors({
        who: 'Pepe_1',
        from: '2026-12-01T03:00:00.000Z',
        limit: '25',
        offset: '50',
      }),
    ).toEqual([]);
  });

  it('rechaza comodines y fechas mal formadas', () => {
    expect(errors({ who: 'a%b' })).toEqual(['who']);
    expect(errors({ who: 'x"y' })).toEqual(['who']);
    expect(errors({ from: 'ayer' })).toEqual(['from']);
    expect(errors({ offset: '-1' })).toEqual(['offset']);
  });
});

describe('AdminService.audit', () => {
  it('pagina y devuelve el total', async () => {
    const findMany = jest.fn().mockResolvedValue([{ Id: 3 }]);
    const count = jest.fn().mockResolvedValue(51);
    const service = Object.create(AdminService.prototype) as AdminService;
    Object.assign(service, { prisma: { adminAuditLog: { findMany, count } } });

    await expect(service.audit({ source: 'web' }, 25, 50)).resolves.toEqual({
      items: [{ Id: 3 }],
      total: 51,
    });
    const where = auditWhere({ source: 'web' });
    expect(findMany).toHaveBeenCalledWith({
      where,
      orderBy: [{ CreatedAt: 'desc' }, { Id: 'desc' }],
      skip: 50,
      take: 25,
    });
    expect(count).toHaveBeenCalledWith({ where });
  });
});
