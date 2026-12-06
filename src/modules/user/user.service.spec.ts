import { BadRequestException, ConflictException } from '@nestjs/common';
import { UserService } from './user.service';
import type { CreateUserDto } from './dto/create-user.dto';
import { TERMS_VERSION } from 'src/common/legal/terms';

jest.mock('src/common/email/email.service', () => ({ EmailService: class {} }));
jest.mock('./user.repository', () => ({
  UserRepository: class {},
  UNVERIFIED_BLOCK_CODE: '2',
}));
jest.mock('../benefits/benefits.service', () => ({
  BenefitsService: class {},
}));

const expiresAt = new Date('2026-01-17T12:00:00Z');
const dto: CreateUserDto = {
  username: 'pepe',
  password: 'Clave123',
  name: '  Pepe   Argento ',
  email: 'pepe@example.com',
  country: 'ar',
  phone: '+54 9 11 2345-6789',
  marketingOptIn: true,
  acceptTerms: true,
};

function setup(grant: { promotionId: number | null; days: number } | null) {
  const userRepository = {
    findByUsername: jest.fn(() => Promise.resolve(null)),
    findByEmail: jest.fn(() => Promise.resolve(null)),
    create: jest.fn(() =>
      Promise.resolve({
        id: 1,
        username: 'pepe',
        email: dto.email,
        name: 'Pepe Argento',
      }),
    ),
    delete: jest.fn(() => Promise.resolve({})),
    markEmailVerified: jest.fn(() => Promise.resolve(true)),
  };
  const benefitsService = {
    welcomeForRegistration: jest.fn(() =>
      Promise.resolve({ accountLevel: grant ? 2 : 0, expiresAt, grant }),
    ),
    logWelcome: jest.fn(() => Promise.resolve()),
  };
  const sendVerification = jest.fn(() => Promise.resolve({}));
  const service = new UserService(
    userRepository as never,
    {} as never,
    benefitsService as never,
  );
  return { service, userRepository, benefitsService, sendVerification };
}

describe('UserService.create — registro con verificación de email', () => {
  it('guarda los datos normalizados y manda el link', async () => {
    const { service, userRepository, sendVerification, benefitsService } =
      setup({ promotionId: 4, days: 7 });
    await expect(
      service.create(dto, { ip: '1.2.3.4', sendVerification }),
    ).resolves.toEqual({ id: 1, username: 'pepe', email: dto.email });

    expect(userRepository.create).toHaveBeenCalledWith({
      username: 'pepe',
      password: 'Clave123',
      name: 'Pepe Argento',
      email: 'pepe@example.com',
      country: 'AR',
      phone: '+5491123456789',
      marketingOptIn: true,
      termsVersion: TERMS_VERSION,
      ip: '1.2.3.4',
    });
    expect(sendVerification).toHaveBeenCalledWith({
      id: 1,
      email: dto.email,
      name: 'Pepe Argento',
    });
    // El VIP de bienvenida espera a la verificación
    expect(benefitsService.welcomeForRegistration).not.toHaveBeenCalled();
  });

  it('sin tildar promociones queda en false', async () => {
    const { service, userRepository, sendVerification } = setup(null);
    await service.create(
      { ...dto, marketingOptIn: undefined },
      { sendVerification },
    );
    expect(userRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ marketingOptIn: false, ip: null }),
    );
  });

  it('rechaza celulares inválidos y duplicados', async () => {
    const { service, userRepository, sendVerification } = setup(null);
    await expect(
      service.create({ ...dto, phone: '11 2345 6789' }, { sendVerification }),
    ).rejects.toBeInstanceOf(BadRequestException);

    userRepository.findByEmail.mockResolvedValueOnce({ id: 9 } as never);
    await expect(
      service.create(dto, { sendVerification }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(userRepository.create).not.toHaveBeenCalled();
  });

  it('si no sale el mail, borra la cuenta', async () => {
    const { service, userRepository, sendVerification } = setup(null);
    sendVerification.mockRejectedValueOnce(new Error('brevo'));
    await expect(service.create(dto, { sendVerification })).rejects.toThrow(
      'No se pudo enviar el correo de verificación',
    );
    expect(userRepository.delete).toHaveBeenCalledWith(1);
  });
});

describe('UserService.verifyEmail — VIP de bienvenida', () => {
  it('desbloquea con el VIP vigente y lo registra', async () => {
    const grant = { promotionId: 4, days: 7 };
    const { service, userRepository, benefitsService } = setup(grant);
    await expect(service.verifyEmail(1, 'pepe')).resolves.toBe(true);
    expect(userRepository.markEmailVerified).toHaveBeenCalledWith(1, {
      accountLevel: 2,
      expiresAt,
    });
    expect(benefitsService.logWelcome).toHaveBeenCalledWith(
      'pepe',
      grant,
      expiresAt,
    );
  });

  it('si ya estaba verificada no da el VIP otra vez', async () => {
    const { service, userRepository, benefitsService } = setup({
      promotionId: null,
      days: 3,
    });
    userRepository.markEmailVerified.mockResolvedValueOnce(false);
    await expect(service.verifyEmail(1, 'pepe')).resolves.toBe(false);
    expect(benefitsService.logWelcome).not.toHaveBeenCalled();
  });

  it('si falla el registro del beneficio, igual queda verificada', async () => {
    const { service, benefitsService } = setup({ promotionId: null, days: 3 });
    benefitsService.logWelcome.mockRejectedValueOnce(new Error('db'));
    await expect(service.verifyEmail(1, 'pepe')).resolves.toBe(true);
  });
});
