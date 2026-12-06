import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EmailService } from 'src/common/email/email.service';
import { wzMd5Password } from 'src/common/security/wz-md5';
import { UserService } from '../user/user.service';
import { AuthService } from './auth.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

function setup(controlCode = '0') {
  const credentials = {
    id: 7,
    username: 'HansAdmin',
    name: 'Hans',
    email: 'hans@example.com',
    passwordHash: wzMd5Password('Eva2026', 'HansAdmin'),
    accountLevel: 0,
    controlCode,
  };
  const userService = {
    findCredentialsByLogin: jest.fn().mockResolvedValue(credentials),
  };
  const jwtService = { signAsync: jest.fn().mockResolvedValue('token') };
  const service = new AuthService(
    userService as unknown as UserService,
    {} as EmailService,
    jwtService as unknown as JwtService,
  );
  return { service, userService };
}

describe('AuthService.login (contraseñas MD5 de WebZen)', () => {
  it('entra con la contraseña correcta', async () => {
    const { service } = setup('32');
    const result = await service.login({
      login: 'HansAdmin',
      password: 'Eva2026',
    });
    expect(result.access_token).toBe('token');
    expect(result.user.roles).toEqual(['user', 'admin']);
  });

  it('entra con el email usando la clave del nombre guardado', async () => {
    const { service } = setup();
    await expect(
      service.login({ login: 'hans@example.com', password: 'Eva2026' }),
    ).resolves.toHaveProperty('access_token', 'token');
  });

  it('rechaza contraseña incorrecta o con otras mayúsculas', async () => {
    const { service } = setup();
    for (const password of ['eva2026', 'Eva2027', '']) {
      await expect(
        service.login({ login: 'HansAdmin', password }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });

  it('rechaza cuentas inexistentes y bloqueadas', async () => {
    const { service, userService } = setup('1');
    await expect(
      service.login({ login: 'HansAdmin', password: 'Eva2026' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    userService.findCredentialsByLogin.mockResolvedValue(null);
    await expect(
      service.login({ login: 'nadie', password: 'x' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
