import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { CreateUserDto } from './dto/create-user.dto';
//import { UpdateUserDto } from './dto/update-user.dto';
import { UserRepository } from './user.repository';
import { EmailService } from 'src/common/email/email.service';
import { BenefitsService } from '../benefits/benefits.service';
import { TERMS_VERSION } from 'src/common/legal/terms';
import { normalizePhone } from './validators/phone';

@Injectable()
export class UserService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly emailService: EmailService,
    private readonly benefitsService: BenefitsService,
  ) {}

  randomNumber() {
    return Math.floor(100000 + Math.random() * 900000);
  }

  /**
   * Alta desde la web. La cuenta queda bloqueada para el juego hasta que
   * verifique el email con el link que le mandamos (AuthService).
   * `sendVerification` lo pasa AuthService para no depender de él acá.
   */
  async create(
    createUserDto: CreateUserDto,
    options: {
      ip?: string | null;
      sendVerification: (user: {
        id: number;
        email: string;
        name: string;
      }) => Promise<unknown>;
    },
  ) {
    const username = createUserDto.username.trim();
    const email = createUserDto.email.trim();
    const phone = normalizePhone(createUserDto.phone);
    if (!phone) {
      throw new BadRequestException('El celular no es válido');
    }

    const existingUser = await this.userRepository.findByUsername(username);
    const existingEmail = await this.userRepository.findByEmail(email);

    if (existingEmail) {
      throw new ConflictException('El correo electrónico ya está registrado');
    }

    if (existingUser) {
      throw new ConflictException('El nombre de usuario ya existe');
    }

    const result = await this.userRepository.create({
      username,
      password: createUserDto.password,
      name: createUserDto.name.trim().replace(/\s+/g, ' '),
      email,
      country: createUserDto.country.toUpperCase(),
      phone,
      marketingOptIn: createUserDto.marketingOptIn === true,
      termsVersion: TERMS_VERSION,
      ip: options.ip ?? null,
    });

    try {
      await options.sendVerification({
        id: result.id,
        email: result.email,
        name: result.name,
      });
    } catch (error) {
      // Sin el mail no puede verificar ni jugar: mejor que vuelva a intentar
      await this.userRepository.delete(result.id);

      Logger.error(
        `No se pudo enviar el email a ${result.email}. Usuario eliminado.`,
        error,
      );

      throw new InternalServerErrorException(
        'No se pudo enviar el correo de verificación. Intentá de nuevo en unos minutos.',
      );
    }

    return { id: result.id, username: result.username, email: result.email };
  }

  findVerificationState(id: number) {
    return this.userRepository.findVerificationState(id);
  }

  confirmExistingEmail(id: number) {
    return this.userRepository.confirmExistingEmail(id);
  }

  /**
   * Verifica el email: desbloquea el juego y da el VIP de bienvenida (config
   * fija o promo vigente al momento de verificar, en hora del SQL Server).
   * Devuelve false si ya estaba verificada.
   */
  async verifyEmail(id: number, username: string): Promise<boolean> {
    const welcome = await this.benefitsService.welcomeForRegistration();
    const verified = await this.userRepository.markEmailVerified(id, {
      accountLevel: welcome.accountLevel,
      expiresAt: welcome.expiresAt,
    });
    if (!verified) return false;

    if (welcome.grant) {
      try {
        await this.benefitsService.logWelcome(
          username,
          welcome.grant,
          welcome.expiresAt,
        );
      } catch (error) {
        // El VIP ya quedó en la cuenta: solo falta el registro para el panel
        Logger.error(
          `No se pudo registrar el VIP de bienvenida de ${username}`,
          error,
        );
      }
    }
    return true;
  }

  findAll() {
    return this.userRepository.findAll();
  }

  findByEmail(email: string) {
    return this.userRepository.findByEmail(email);
  }

  findCredentialsByLogin(login: string) {
    return this.userRepository.findCredentialsByLogin(login);
  }

  updatePassword(id: number, username: string, password: string) {
    return this.userRepository.updatePassword(id, username, password);
  }

  findOne(id: number) {
    return `This action returns a #${id} user`;
  }

  // update(id: number, updateUserDto: UpdateUserDto) {
  //   return `This action updates a #${id} user`;
  // }

  remove(id: number) {
    return `This action removes a #${id} user`;
  }
}
