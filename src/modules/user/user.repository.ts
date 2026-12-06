import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { wzMd5Password } from '../../common/security/wz-md5';
import { CreateUserDto } from './dto/create-user.dto';
//import { UpdateUserDto } from './dto/update-user.dto';
import { User } from './entities/user.entity';
import { UserMapper } from './mappers/user.mapper';

@Injectable()
export class UserRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * vip: nivel y vencimiento de bienvenida (BenefitsService). El vencimiento
   * está en hora del SQL Server, igual que lo compara el juego.
   */
  async create(
    createUserDto: CreateUserDto,
    vip: { accountLevel: number; expiresAt: Date },
  ): Promise<User> {
    const result = await this.prisma.mEMB_INFO.create({
      data: {
        // Campos variables
        memb___id: createUserDto.username,
        memb__pwd: wzMd5Password(
          createUserDto.password ?? '',
          createUserDto.username,
        ),
        memb_name: createUserDto.name || createUserDto.username,
        mail_addr: createUserDto.email,

        // Campos constantes obligatorios (el "relleno" del Mu Online)
        sno__numb: '1111111111111',
        post_code: '1234',
        addr_info: '1',
        addr_deta: '1',
        fpas_ques: 'Pregunta',
        fpas_answ: 'Respuesta',
        job__code: '1',
        mail_chek: '0',
        bloc_code: '0',
        ctl1_code: '0',

        // Fechas (Prisma traduce new Date() al GETDATE() de SQL)
        appl_days: new Date(),
        modi_days: new Date(),
        out__days: new Date(),
        true_days: new Date(),

        // VIP de bienvenida (0 = sin VIP)
        AccountLevel: vip.accountLevel,
        AccountExpireDate: vip.expiresAt,
      },
    });

    return UserMapper.toDomain(result);
  }

  async findByUsername(username: string): Promise<User | null> {
    const result = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: username },
    });

    if (result) {
      return UserMapper.toDomain(result);
    }

    return null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const result = await this.prisma.mEMB_INFO.findFirst({
      where: { mail_addr: email },
    });

    if (result) {
      return UserMapper.toDomain(result);
    }

    return null;
  }

  async findCredentialsByLogin(login: string) {
    const result = await this.prisma.mEMB_INFO.findFirst({
      where: { OR: [{ memb___id: login }, { mail_addr: login }] },
    });

    if (!result) return null;

    return {
      id: result.memb_guid,
      username: result.memb___id,
      name: result.memb_name,
      email: result.mail_addr ?? '',
      passwordHash: result.memb__pwd,
      accountLevel: result.AccountLevel,
      controlCode: result.ctl1_code,
    };
  }

  async findAll() {
    return this.prisma.mEMB_INFO.findMany();
  }

  /** El hash depende del nombre de la cuenta: tiene que ser el guardado. */
  updatePassword(id: number, username: string, password: string) {
    return this.prisma.mEMB_INFO.update({
      where: { memb_guid: id },
      data: { memb__pwd: wzMd5Password(password, username) },
    });
  }

  async delete(id: number) {
    return this.prisma.mEMB_INFO.delete({ where: { memb_guid: id } });
  }
}
