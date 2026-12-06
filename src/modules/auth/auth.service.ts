import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { EmailService } from 'src/common/email/email.service';
import { verifyWzMd5Password } from 'src/common/security/wz-md5';
import { UserService } from '../user/user.service';
import { LoginDto } from './dto/login.dto';
import { CreateUserDto } from '../user/dto/create-user.dto';

/** Código que el front y el launcher usan para ofrecer reenviar el mail. */
export const EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED';

/** El link de verificación vale 48 horas; después se pide otro. */
const VERIFY_TTL_MS = 48 * 60 * 60 * 1000;

type VerifyPayload = {
  userId: number;
  email: string;
  expiresAt: number;
};

type ResetPayload = {
  userId: number;
  email: string;
  expiresAt: number;
  nonce: string;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly userService: UserService,
    private readonly emailService: EmailService,
    private readonly jwtService: JwtService,
  ) {}

  async login(dto: LoginDto) {
    const credentials = await this.userService.findCredentialsByLogin(
      dto.login,
    );

    if (!credentials || credentials.controlCode === '1') {
      throw new UnauthorizedException('Usuario o contraseña inválidos');
    }

    // Mismo hash que el JoinServer (MD5Encryption = 1). La clave sale del
    // nombre guardado de la cuenta, igual que en el juego.
    if (
      !verifyWzMd5Password(
        dto.password,
        credentials.username,
        credentials.passwordHash,
      )
    ) {
      throw new UnauthorizedException('Usuario o contraseña inválidos');
    }

    // Recién después de validar la contraseña, para no revelar el estado
    if (!credentials.emailVerified) {
      throw new ForbiddenException({
        statusCode: 403,
        code: EMAIL_NOT_VERIFIED,
        email: credentials.email,
        message:
          'Tenés que verificar tu correo antes de entrar. Buscá el mail que te mandamos (revisá también spam o correo no deseado).',
      });
    }

    const roles = ['user'];
    if (credentials.controlCode === '8' || credentials.controlCode === '32') {
      roles.push('admin');
    }

    const payload = {
      sub: credentials.id,
      username: credentials.username,
      name: credentials.name,
      email: credentials.email,
      accountLevel: credentials.accountLevel,
      roles,
    };

    return {
      access_token: await this.jwtService.signAsync(payload),
      token_type: 'Bearer',
      expires_in: 3600,
      user: {
        id: credentials.id,
        username: credentials.username,
        name: credentials.name,
        email: credentials.email,
        accountLevel: credentials.accountLevel,
        roles,
      },
    };
  }

  /** Alta desde la web: crea la cuenta bloqueada y manda el link. */
  register(dto: CreateUserDto, ip: string | null) {
    return this.userService.create(dto, {
      ip,
      sendVerification: (user) => this.sendVerification(user),
    });
  }

  async verifyEmail(token: string) {
    const payload = this.verifySignedToken<VerifyPayload>(
      token,
      'verify-email',
      'El enlace de verificación no es válido o venció. Pedí uno nuevo.',
    );
    if (
      !Number.isInteger(payload.userId) ||
      typeof payload.email !== 'string' ||
      typeof payload.expiresAt !== 'number' ||
      payload.expiresAt <= Date.now()
    ) {
      throw new BadRequestException(
        'El enlace de verificación no es válido o venció. Pedí uno nuevo.',
      );
    }

    const account = await this.userService.findVerificationState(
      payload.userId,
    );
    // Si cambió el email desde que se mandó el link, el link no sirve
    if (!account || account.email !== payload.email) {
      throw new BadRequestException(
        'El enlace de verificación no es válido o venció. Pedí uno nuevo.',
      );
    }

    if (!account.pending) {
      // Cuenta vieja que pidió verificar desde "Mis datos"
      if (!account.verified) {
        await this.userService.confirmExistingEmail(account.id);
        return {
          username: account.username,
          alreadyVerified: false,
          message: 'Listo, tu correo quedó verificado.',
        };
      }
      return {
        username: account.username,
        alreadyVerified: true,
        message: 'Tu correo ya estaba verificado. Ya podés entrar al juego.',
      };
    }

    const verified = await this.userService.verifyEmail(
      account.id,
      account.username,
    );
    return {
      username: account.username,
      alreadyVerified: !verified,
      message: 'Listo, tu correo quedó verificado. Ya podés entrar al juego.',
    };
  }

  /** Respuesta siempre igual: no revela si el correo existe. */
  async resendVerification(email: string) {
    const user = await this.userService.findByEmail(email.trim());
    if (user) {
      const state = await this.userService.findVerificationState(user.id);
      if (state?.pending) {
        await this.sendVerification({
          id: state.id,
          email: state.email,
          name: state.name,
        });
        this.logger.log(`Verification email re-sent to ${state.email}`);
      }
    }
    return {
      message:
        'Si hay una cuenta sin verificar con ese correo, te mandamos un nuevo enlace. Revisá también spam o correo no deseado.',
    };
  }

  /** "Mis datos": cuenta vieja que todavía no verificó su correo. */
  async sendVerificationToAccount(id: number) {
    const state = await this.userService.findVerificationState(id);
    if (!state) throw new BadRequestException('Cuenta no encontrada');
    if (state.verified) {
      throw new BadRequestException('Tu correo ya está verificado');
    }
    if (!state.email) {
      throw new BadRequestException('Tu cuenta no tiene correo cargado');
    }
    await this.sendVerification(
      { id: state.id, email: state.email, name: state.name },
      true,
    );
    return {
      message: `Te mandamos un enlace a ${state.email}. Revisá también spam o correo no deseado.`,
    };
  }

  private sendVerification(
    user: { id: number; email: string; name: string },
    existing = false,
  ) {
    const token = this.createSignedToken(
      {
        userId: user.id,
        email: user.email,
        expiresAt: Date.now() + VERIFY_TTL_MS,
      } satisfies VerifyPayload,
      'verify-email',
    );
    return this.emailService.sendEmailVerification(
      { email: user.email, name: user.name },
      token,
      existing,
    );
  }

  async forgotPassword(email: string) {
    const user = await this.userService.findByEmail(email);

    if (user) {
      const token = this.createResetToken({
        userId: user.id,
        email: user.email,
        expiresAt: Date.now() + 60 * 60 * 1000,
        nonce: randomBytes(16).toString('hex'),
      });

      await this.emailService.sendPasswordResetEmail(
        { email: user.email, name: user.name },
        token,
      );
      this.logger.log(`Password reset email sent to ${user.email}`);
    }

    return {
      message:
        'Si existe una cuenta con ese correo, recibirás instrucciones para recuperar la contraseña.',
    };
  }

  async resetPassword(token: string) {
    const payload = this.verifyResetToken(token);
    const user = await this.userService.findByEmail(payload.email);

    if (!user || user.id !== payload.userId) {
      throw new BadRequestException('El enlace de recuperación no es válido');
    }

    const newPassword = this.userService.randomNumber();

    await this.userService.updatePassword(
      user.id,
      user.username,
      newPassword.toString(),
    );

    return {
      message: 'La contraseña fue actualizada correctamente',
      newPassword,
    };
  }

  private createResetToken(payload: ResetPayload): string {
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
      'base64url',
    );
    return `${encodedPayload}.${this.sign(encodedPayload)}`;
  }

  /**
   * Token firmado con un "scope" distinto al de recuperación: un link de
   * verificación no sirve para cambiar la contraseña ni al revés.
   */
  private createSignedToken(payload: object, scope: string): string {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${this.sign(`${scope}:${encoded}`)}`;
  }

  private verifySignedToken<T>(
    token: string,
    scope: string,
    invalidMessage: string,
  ): T {
    const [encoded, signature] = token.split('.');
    if (!encoded || !signature) throw new BadRequestException(invalidMessage);

    const expected = Buffer.from(this.sign(`${scope}:${encoded}`), 'base64url');
    const received = Buffer.from(signature, 'base64url');
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      throw new BadRequestException(invalidMessage);
    }

    try {
      return JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as T;
    } catch {
      throw new BadRequestException(invalidMessage);
    }
  }

  private verifyResetToken(token: string): ResetPayload {
    const [encodedPayload, signature] = token.split('.');

    if (!encodedPayload || !signature) {
      throw new BadRequestException('El enlace de recuperación no es válido');
    }

    const expected = Buffer.from(this.sign(encodedPayload), 'base64url');
    const received = Buffer.from(signature, 'base64url');

    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      throw new BadRequestException('El enlace de recuperación no es válido');
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encodedPayload, 'base64url').toString('utf8'),
      ) as ResetPayload;

      if (
        !Number.isInteger(payload.userId) ||
        typeof payload.email !== 'string' ||
        typeof payload.expiresAt !== 'number' ||
        payload.expiresAt <= Date.now()
      ) {
        throw new Error('Invalid payload');
      }

      return payload;
    } catch {
      throw new BadRequestException('El enlace de recuperación no es válido');
    }
  }

  private sign(value: string): string {
    const secret = process.env.AUTH_RESET_SECRET;

    if (!secret) {
      throw new Error('AUTH_RESET_SECRET no está definida');
    }

    return createHmac('sha256', secret).update(value).digest('base64url');
  }
}
