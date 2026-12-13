import { join } from 'path';
import { CONFIG } from '../../constants/config';
import { LauncherStatusService } from './launcher-status.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const FIXTURES = join(__dirname, 'events', 'fixtures');
const GAME_PORT = CONFIG.MU_PORTS.gameServer;

function createService(
  opts: { gameUp?: boolean; dbOk?: boolean; clockOk?: boolean } = {},
) {
  const health = {
    checkPorts: jest.fn(() =>
      Promise.resolve(new Map([[GAME_PORT, opts.gameUp !== false]])),
    ),
    serverClock: jest.fn(() =>
      opts.clockOk === false
        ? Promise.reject(new Error('db'))
        : Promise.resolve({
            serverTime: '2026-12-12T21:34:00.000Z',
            utcOffsetMinutes: -180,
          }),
    ),
  };
  const prisma = {
    mEMB_STAT: {
      count: jest.fn(() =>
        opts.dbOk === false
          ? Promise.reject(new Error('db'))
          : Promise.resolve(37),
      ),
    },
  };
  const service = new LauncherStatusService(health as never, prisma as never);
  return { service, health, prisma };
}

describe('LauncherStatusService.getStatus', () => {
  const originalDir = process.env.MU_EVENT_DIR;
  beforeEach(() => {
    process.env.MU_EVENT_DIR = FIXTURES;
  });
  afterAll(() => {
    process.env.MU_EVENT_DIR = originalDir;
  });

  it('todo arriba: online, jugadores, hora y los cuatro eventos', async () => {
    const { service, health, prisma } = createService();
    const s = await service.getStatus();
    expect(s).toMatchObject({ online: true, players: 37 });
    expect(new Set(s.events.map((e) => e.id))).toEqual(
      new Set(['bc', 'ds', 'cc', 'inv']),
    );
    expect(Date.parse(s.serverTime)).not.toBeNaN();
    expect(health.checkPorts).toHaveBeenCalledWith([GAME_PORT]);
    expect(prisma.mEMB_STAT.count).toHaveBeenCalledWith({
      where: { ConnectStat: 1 },
    });
  });

  it('GameServer caído: online false', async () => {
    const { service } = createService({ gameUp: false });
    expect((await service.getStatus()).online).toBe(false);
  });

  it('base caída: players null y sin eventos, no lanza', async () => {
    const { service } = createService({ dbOk: false, clockOk: false });
    expect(await service.getStatus()).toMatchObject({
      online: true,
      players: null,
      events: [],
    });
  });

  it('chequeo de puertos que falla: online false, no lanza', async () => {
    const { service, health } = createService();
    health.checkPorts.mockRejectedValue(new Error('netstat'));
    expect((await service.getStatus()).online).toBe(false);
  });

  it('sin MU_EVENT_DIR: events []', async () => {
    delete process.env.MU_EVENT_DIR;
    const { service } = createService();
    expect((await service.getStatus()).events).toEqual([]);
  });

  it('base colgada (no responde): online igual, players null y sin eventos', async () => {
    const { service, health, prisma } = createService();
    const never = () => new Promise<never>(() => undefined);
    prisma.mEMB_STAT.count.mockImplementation(never);
    health.serverClock.mockImplementation(never);
    (service as unknown as { dbTimeoutMs: number }).dbTimeoutMs = 30;
    expect(await service.getStatus()).toMatchObject({
      online: true,
      players: null,
      events: [],
    });
  });
});
