import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EmailService } from 'src/common/email/email.service';
import { wzMd5Password } from 'src/common/security/wz-md5';
import { UserService } from '../user/user.service';
import { AuthService } from './auth.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

process.env.AUTH_RESET_SECRET = 'secreto-de-test';

function setup(controlCode = '0', emailVerified = true, isStaff = false) {
  const credentials = {
    id: 7,
    username: 'HansAdmin',
    name: 'Hans',
    email: 'hans@example.com',
    passwordHash: wzMd5Password('Eva2026', 'HansAdmin'),
    accountLevel: 0,
    controlCode,
    isStaff,
    emailVerified,
  };
  const userService = {
    findCredentialsByLogin: jest.fn().mockResolvedValue(credentials),
    findVerificationState: jest.fn().mockResolvedValue({
      id: 7,
      username: 'HansAdmin',
      name: 'Hans',
      email: 'hans@example.com',
      pending: true,
      verified: false,
    }),
    verifyEmail: jest.fn().mockResolvedValue(true),
    confirmExistingEmail: jest.fn().mockResolvedValue(undefined),
    findByEmail: jest.fn().mockResolvedValue({ id: 7 }),
    create: jest.fn(
      (
        _dto: unknown,
        options: { sendVerification: (u: object) => Promise<unknown> },
      ) =>
        options.sendVerification({
          id: 7,
          email: 'hans@example.com',
          name: 'Hans',
        }),
    ),
  };
  const emailService = {
    sendEmailVerification: jest.fn().mockResolvedValue({}),
    sendPasswordResetEmail: jest.fn().mockResolvedValue({}),
  };
  const jwtService = { signAsync: jest.fn().mockResolvedValue('token') };
  const service = new AuthService(
    userService as unknown as UserService,
    emailService as unknown as EmailService,
    jwtService as unknown as JwtService,
  );
  return { service, userService, emailService };
}

describe('AuthService.login (contraseñas MD5 de WebZen)', () => {
  it('entra con la contraseña correcta', async () => {
    const { service } = setup('0', true, true);
    const result = await service.login({
      login: 'HansAdmin',
      password: 'Eva2026',
    });
    expect(result.access_token).toBe('token');
    expect(result.user.roles).toEqual(['user', 'admin']);
  });

  it('ser admin en el juego no da acceso al panel', async () => {
    const { service } = setup('32');
    const result = await service.login({
      login: 'HansAdmin',
      password: 'Eva2026',
    });
    expect(result.user.roles).toEqual(['user']);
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

describe('AuthService — verificación de email', () => {
  it('no deja entrar a la web sin verificar (con la clave correcta)', async () => {
    const { service } = setup('0', false);
    await expect(
      service.login({ login: 'HansAdmin', password: 'Eva2026' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Con la clave incorrecta sigue siendo 401: no revela el estado
    await expect(
      service.login({ login: 'HansAdmin', password: 'otra' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  async function tokenFromRegister() {
    const ctx = setup();
    await ctx.service.register({} as never, null);
    const [, token] = ctx.emailService.sendEmailVerification.mock.calls[0] as [
      unknown,
      string,
    ];
    return { ...ctx, token };
  }

  it('el link del registro verifica la cuenta', async () => {
    const { service, userService, token } = await tokenFromRegister();
    await expect(service.verifyEmail(token)).resolves.toMatchObject({
      username: 'HansAdmin',
      alreadyVerified: false,
    });
    expect(userService.verifyEmail).toHaveBeenCalledWith(7, 'HansAdmin');
  });

  it('rechaza links alterados o de otro email', async () => {
    const { service, userService, token } = await tokenFromRegister();
    await expect(service.verifyEmail(token + 'x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    userService.findVerificationState.mockResolvedValueOnce({
      id: 7,
      username: 'HansAdmin',
      name: 'Hans',
      email: 'nuevo@example.com',
      pending: true,
    });
    await expect(service.verifyEmail(token)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(userService.verifyEmail).not.toHaveBeenCalled();
  });

  it('un link de recuperar contraseña no sirve para verificar', async () => {
    const { service, emailService } = setup();
    await service.forgotPassword('hans@example.com');
    const [, resetToken] = emailService.sendPasswordResetEmail.mock
      .calls[0] as [unknown, string];
    await expect(service.verifyEmail(resetToken)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('reenviar solo manda si la cuenta sigue sin verificar', async () => {
    const { service, userService, emailService } = setup();
    await service.resendVerification('hans@example.com');
    expect(emailService.sendEmailVerification).toHaveBeenCalledTimes(1);

    userService.findVerificationState.mockResolvedValueOnce({
      id: 7,
      username: 'HansAdmin',
      name: 'Hans',
      email: 'hans@example.com',
      pending: false,
    });
    await service.resendVerification('hans@example.com');
    expect(emailService.sendEmailVerification).toHaveBeenCalledTimes(1);
  });
});

describe('AuthService — cuentas viejas verifican desde Mis datos', () => {
  it('manda el link y, al abrirlo, solo registra la verificación', async () => {
    const { service, userService, emailService } = setup();
    const legacy = {
      id: 7,
      username: 'HansAdmin',
      name: 'Hans',
      email: 'hans@example.com',
      pending: false,
      verified: false,
    };
    userService.findVerificationState.mockResolvedValue(legacy);

    await service.sendVerificationToAccount(7);
    const [, token, existing] = emailService.sendEmailVerification.mock
      .calls[0] as [unknown, string, boolean];
    expect(existing).toBe(true);

    await expect(service.verifyEmail(token)).resolves.toMatchObject({
      alreadyVerified: false,
    });
    expect(userService.confirmExistingEmail).toHaveBeenCalledWith(7);
    // Sin VIP de bienvenida: no pasa por verifyEmail del UserService
    expect(userService.verifyEmail).not.toHaveBeenCalled();
  });

  it('no manda el link si ya está verificada', async () => {
    const { service, userService } = setup();
    userService.findVerificationState.mockResolvedValue({
      id: 7,
      username: 'HansAdmin',
      name: 'Hans',
      email: 'hans@example.com',
      pending: false,
      verified: true,
    });
    await expect(service.sendVerificationToAccount(7)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
