import { HealthService, parseListeningPorts } from './health.service';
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
  const down = opts.downPorts ?? [];
  jest
    .spyOn(service, 'listeningPorts')
    .mockResolvedValue(
      new Set(Object.values(CONFIG.MU_PORTS).filter((p) => !down.includes(p))),
    );
  const checkPort = jest.spyOn(service, 'checkPort');
  return { service, prisma, checkPort };
}

describe('HealthService.getStatus', () => {
  const ports = CONFIG.MU_PORTS;

  it('todo arriba: ok=true y cada chequeo en "up"', async () => {
    const { service, checkPort } = createService();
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
    // Con el MU local no abre conexiones a los puertos (ensucian los logs del MU)
    expect(checkPort).not.toHaveBeenCalled();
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

  it('si netstat falla, cae al chequeo por conexión TCP', async () => {
    const { service, checkPort } = createService();
    jest.spyOn(service, 'listeningPorts').mockResolvedValue(null);
    checkPort.mockResolvedValue(true);
    const status = await service.getStatus();
    expect(status.ok).toBe(true);
    expect(checkPort).toHaveBeenCalled();
  });
});

describe('parseListeningPorts', () => {
  it('devuelve solo los puertos TCP en LISTENING', () => {
    const out = [
      '',
      'Active Connections',
      '',
      '  Proto  Local Address          Foreign Address        State',
      '  TCP    0.0.0.0:44405          0.0.0.0:0              LISTENING',
      '  TCP    0.0.0.0:55970          0.0.0.0:0              LISTENING',
      '  TCP    127.0.0.1:55960        0.0.0.0:0              LISTENING',
      '  TCP    127.0.0.1:50123        127.0.0.1:55900        ESTABLISHED',
      '  TCP    [::]:55900             [::]:0                 LISTENING',
    ].join('\r\n');

    expect([...parseListeningPorts(out)].sort()).toEqual([
      44405, 55900, 55960, 55970,
    ]);
  });

  it('salida vacía → ningún puerto', () => {
    expect(parseListeningPorts('').size).toBe(0);
  });
});
