import {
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

  async create(createUserDto: CreateUserDto) {
    const { username, email } = createUserDto;

    const existingUser = await this.userRepository.findByUsername(username);
    const existingEmail = await this.userRepository.findByEmail(email);

    if (existingEmail) {
      throw new ConflictException('El correo electrónico ya está registrado');
    }

    if (existingUser) {
      throw new ConflictException('El nombre de usuario ya existe');
    }

    const randomNumber = this.randomNumber();

    // VIP de bienvenida (config fija o promo vigente, en hora del servidor SQL)
    const welcome = await this.benefitsService.welcomeForRegistration();

    const result = await this.userRepository.create(
      {
        ...createUserDto,
        password: randomNumber.toString(),
      },
      { accountLevel: welcome.accountLevel, expiresAt: welcome.expiresAt },
    );

    if (!result) {
      throw new Error('Error al crear el usuario');
    }

    try {
      const emailResult = await this.emailService.sendWelcomeWithPasswordEmail(
        { email: result.email, name: result.name },
        randomNumber.toString(),
      );

      Logger.log(
        `Email sent to ${result.email}: ${JSON.stringify(emailResult)}`,
      );
    } catch (error) {
      // Rollback manual
      await this.userRepository.delete(result.id);

      Logger.error(
        `No se pudo enviar el email a ${result.email}. Usuario eliminado.`,
        error,
      );

      throw new InternalServerErrorException(
        'No se pudo enviar el correo de bienvenida',
      );
    }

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

    return result;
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
