import { UserService } from './user.service';
import type { CreateUserDto } from './dto/create-user.dto';

jest.mock('src/common/email/email.service', () => ({ EmailService: class {} }));
jest.mock('./user.repository', () => ({ UserRepository: class {} }));
jest.mock('../benefits/benefits.service', () => ({
  BenefitsService: class {},
}));

const expiresAt = new Date('2026-01-17T12:00:00Z');
const dto = {
  username: 'pepe',
  email: 'pepe@example.com',
  name: 'Pepe',
} as CreateUserDto;

function setup(grant: { promotionId: number | null; days: number } | null) {
  const userRepository = {
    findByUsername: jest.fn(() => Promise.resolve(null)),
    findByEmail: jest.fn(() => Promise.resolve(null)),
    create: jest.fn(() =>
      Promise.resolve({ id: 1, email: dto.email, name: dto.name }),
    ),
    delete: jest.fn(() => Promise.resolve({})),
  };
  const emailService = {
    sendWelcomeWithPasswordEmail: jest.fn(() => Promise.resolve({})),
  };
  const benefitsService = {
    welcomeForRegistration: jest.fn(() =>
      Promise.resolve({
        accountLevel: grant ? 2 : 0,
        expiresAt,
        grant,
      }),
    ),
    logWelcome: jest.fn(() => Promise.resolve()),
  };
  const service = new UserService(
    userRepository as never,
    emailService as never,
    benefitsService as never,
  );
  return { service, userRepository, benefitsService };
}

describe('UserService.create — VIP de bienvenida', () => {
  it('crea la cuenta con el VIP que corresponde y lo registra', async () => {
    const grant = { promotionId: 4, days: 7 };
    const { service, userRepository, benefitsService } = setup(grant);
    await service.create(dto);
    expect(userRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'pepe' }),
      { accountLevel: 2, expiresAt },
    );
    expect(benefitsService.logWelcome).toHaveBeenCalledWith(
      'pepe',
      grant,
      expiresAt,
    );
  });

  it('sin VIP no registra beneficio', async () => {
    const { service, userRepository, benefitsService } = setup(null);
    await service.create(dto);
    expect(userRepository.create).toHaveBeenCalledWith(expect.anything(), {
      accountLevel: 0,
      expiresAt,
    });
    expect(benefitsService.logWelcome).not.toHaveBeenCalled();
  });

  it('si falla el registro del beneficio, la cuenta igual se crea', async () => {
    const { service, benefitsService } = setup({ promotionId: null, days: 3 });
    benefitsService.logWelcome.mockRejectedValueOnce(new Error('db'));
    await expect(service.create(dto)).resolves.toMatchObject({ id: 1 });
  });
});
