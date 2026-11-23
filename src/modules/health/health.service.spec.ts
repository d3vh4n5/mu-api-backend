import { HealthService } from './health.service';
import { CONFIG } from '../../constants/config';

// El cliente real de Prisma no hace falta: se inyecta un mock
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

function createService(opts: { dbOk?: boolean; downPorts?: number[] } = {}) {
  const prisma = {
    $queryRaw: jest.fn(() =>
      opts.dbOk === false
        ? Promise.reject(new Error('sin conexión'))
        : Promise.resolve([{ ok: 1 }]),
    ),
  };
  const service = new HealthService(prisma as never);
  jest
    .spyOn(service, 'checkPort')
    .mockImplementation((port: number) =>
      Promise.resolve(!(opts.downPorts ?? []).includes(port)),
    );
  return { service, prisma };
}

describe('HealthService.getStatus', () => {
  const ports = CONFIG.MU_PORTS;

  it('todo arriba: ok=true y cada chequeo en "up"', async () => {
    const { service } = createService();
    const status = await service.getStatus();
    expect(status.ok).toBe(true);
    expect(status.checks).toEqual({
      database: 'up',
      connectServer: 'up',
      dataServer: 'up',
      joinServer: 'up',
      gameServer1: 'up',
      gameServer2: 'up',
    });
    expect(typeof status.checkedAt).toBe('string');
  });

  it('un GameServer caído: ok=false y marca cuál', async () => {
    const { service } = createService({ downPorts: [ports.gameServer2] });
    const status = await service.getStatus();
    expect(status.ok).toBe(false);
    expect(status.checks.gameServer2).toBe('down');
    expect(status.checks.gameServer1).toBe('up');
  });

  it('base de datos caída: ok=false', async () => {
    const { service } = createService({ dbOk: false });
    const status = await service.getStatus();
    expect(status.ok).toBe(false);
    expect(status.checks.database).toBe('down');
  });

  it('base de datos colgada: se corta por timeout y da "down"', async () => {
    jest.useFakeTimers();
    try {
      const { service, prisma } = createService();
      prisma.$queryRaw.mockImplementation(() => new Promise(() => {}));
      const pending = service.checkDatabase();
      await jest.advanceTimersByTimeAsync(5000);
      await expect(pending).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
