import { ServerResetService } from './server-reset.service';

jest.mock('src/prisma/prisma.service', () => ({ PrismaService: class {} }));

function setup() {
  const tx = {
    $executeRawUnsafe: jest.fn<Promise<number>, [string]>(() =>
      Promise.resolve(0),
    ),
  };
  const prisma = {
    $transaction: jest.fn((cb: (t: typeof tx) => Promise<void>) => cb(tx)),
  };
  const service = new ServerResetService(prisma as never);
  const sql = () => tx.$executeRawUnsafe.mock.calls.map((c) => c[0]);
  return { service, sql, prisma };
}

const originalEnv = process.env.NODE_ENV;

afterEach(() => {
  process.env.NODE_ENV = originalEnv;
});

describe('ServerResetService — solo en desarrollo', () => {
  it.each(['production', 'test', ''])(
    'con NODE_ENV="%s" no toca la base',
    async (env) => {
      process.env.NODE_ENV = env;
      const { service, prisma } = setup();
      await expect(service.reset({})).rejects.toThrow('development');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});

describe('ServerResetService — registro de beneficios', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'development';
  });

  it('al borrar cuentas borra todo el registro de beneficios', async () => {
    const { service, sql } = setup();
    await service.reset({ resetCharacters: true, resetMembInfo: true });
    expect(sql()).toContain('DELETE FROM [dbo].[PlayerBenefitLog]');
  });

  it('al borrar solo personajes borra solo sus puntos registrados', async () => {
    const { service, sql } = setup();
    await service.reset({ resetCharacters: true, resetMembInfo: false });
    expect(sql()).toContain(
      "DELETE FROM [dbo].[PlayerBenefitLog] WHERE [Kind] = 'character'",
    );
    expect(sql()).not.toContain('DELETE FROM [dbo].[PlayerBenefitLog]');
  });
});
