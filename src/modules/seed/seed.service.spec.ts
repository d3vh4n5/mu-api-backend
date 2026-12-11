import { SeedService } from './seed.service';

jest.mock('src/prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('SeedService', () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it.each(['production', 'test', ''])(
    'con NODE_ENV="%s" no toca la base',
    async (env) => {
      process.env.NODE_ENV = env;
      const prisma = { $transaction: jest.fn() };
      const service = new SeedService(prisma as never);
      await expect(service.execute()).rejects.toThrow('development');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});
