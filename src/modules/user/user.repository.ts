import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { wzMd5Password } from '../../common/security/wz-md5';
import { User } from './entities/user.entity';
import { UserMapper } from './mappers/user.mapper';

/**
 * MEMB_INFO.bloc_code de una cuenta que todavía no verificó el email.
 * El JoinServer rechaza el login si bloc_code <> 0 ("cuenta bloqueada").
 * Los baneos usan ctl1_code, así que no se pisan.
 */
export const UNVERIFIED_BLOCK_CODE = '2';

export type NewAccount = {
  username: string;
  password: string;
  name: string;
  email: string;
  /** ISO 3166-1 alfa-2 */
  country: string;
  /** E.164 */
  phone: string;
  marketingOptIn: boolean;
  termsVersion: string;
  ip: string | null;
};

@Injectable()
export class UserRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Alta desde la web: la cuenta nace bloqueada para el juego
   * (bloc_code = UNVERIFIED_BLOCK_CODE) hasta que verifique el email, y sin
   * VIP: el de bienvenida se da al verificar (verifyEmail).
   * Cuenta, perfil y consentimiento van en una sola transacción.
   */
  async create(data: NewAccount): Promise<User> {
    const result = await this.prisma.$transaction(async (tx) => {
      const account = await tx.mEMB_INFO.create({
        data: {
          // Campos variables
          memb___id: data.username,
          memb__pwd: wzMd5Password(data.password, data.username),
          memb_name: data.name,
          mail_addr: data.email,

          // Campos constantes obligatorios (el "relleno" del Mu Online)
          sno__numb: '1111111111111',
          post_code: '1234',
          addr_info: '1',
          addr_deta: '1',
          fpas_ques: 'Pregunta',
          fpas_answ: 'Respuesta',
          job__code: '1',
          mail_chek: '0',
          bloc_code: UNVERIFIED_BLOCK_CODE,
          ctl1_code: '0',

          // Fechas (Prisma traduce new Date() al GETDATE() de SQL)
          appl_days: new Date(),
          modi_days: new Date(),
          out__days: new Date(),
          true_days: new Date(),

          AccountLevel: 0,
        },
      });

      await tx.accountProfile.create({
        data: {
          MembGuid: account.memb_guid,
          Country: data.country,
          Phone: data.phone,
          MarketingOptIn: data.marketingOptIn,
          MarketingUpdatedAt: new Date(),
          TermsVersion: data.termsVersion,
        },
      });

      await tx.marketingConsentLog.create({
        data: {
          MembGuid: account.memb_guid,
          OptIn: data.marketingOptIn,
          Source: 'register',
          Phone: data.phone,
          Ip: data.ip,
        },
      });

      return account;
    });

    return UserMapper.toDomain(result);
  }

  /** Estado para verificar el email (null si la cuenta no existe). */
  async findVerificationState(id: number) {
    const account = await this.prisma.mEMB_INFO.findUnique({
      where: { memb_guid: id },
      select: {
        memb_guid: true,
        memb___id: true,
        memb_name: true,
        mail_addr: true,
        bloc_code: true,
      },
    });
    if (!account) return null;
    const profile = await this.prisma.accountProfile.findUnique({
      where: { MembGuid: account.memb_guid },
      select: { EmailVerifiedAt: true },
    });
    return {
      id: account.memb_guid,
      username: account.memb___id,
      name: account.memb_name,
      email: account.mail_addr ?? '',
      /** Alta nueva todavía bloqueada para el juego. */
      pending: account.bloc_code === UNVERIFIED_BLOCK_CODE,
      /** Verificado alguna vez (cuentas viejas: solo desde "Mis datos"). */
      verified: Boolean(profile?.EmailVerifiedAt),
    };
  }

  /**
   * Cuenta vieja (ya podía jugar) que verifica su email desde "Mis datos":
   * solo se registra la fecha, sin VIP de bienvenida.
   */
  async confirmExistingEmail(id: number): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.mEMB_INFO.update({
        where: { memb_guid: id },
        data: { mail_chek: '1' },
      }),
      this.prisma.accountProfile.upsert({
        where: { MembGuid: id },
        create: { MembGuid: id, TermsVersion: 'previa', EmailVerifiedAt: now },
        update: { EmailVerifiedAt: now, UpdatedAt: now },
      }),
    ]);
  }

  /**
   * Desbloquea la cuenta y le da el VIP de bienvenida. Solo actúa si sigue
   * sin verificar: devuelve false si otro request ya la verificó.
   */
  async markEmailVerified(
    id: number,
    vip: { accountLevel: number; expiresAt: Date },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.mEMB_INFO.updateMany({
        where: { memb_guid: id, bloc_code: UNVERIFIED_BLOCK_CODE },
        data: {
          bloc_code: '0',
          mail_chek: '1',
          ...(vip.accountLevel > 0
            ? {
                AccountLevel: vip.accountLevel,
                AccountExpireDate: vip.expiresAt,
              }
            : {}),
        },
      });
      if (updated.count === 0) return false;
      await tx.accountProfile.updateMany({
        where: { MembGuid: id },
        data: { EmailVerifiedAt: new Date(), UpdatedAt: new Date() },
      });
      return true;
    });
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

    const member = await this.prisma.adminMember.findUnique({
      where: { AccountId: result.memb___id },
      select: { AccountId: true },
    });

    return {
      id: result.memb_guid,
      username: result.memb___id,
      name: result.memb_name,
      email: result.mail_addr ?? '',
      /** Es del equipo: puede abrir el panel (sus permisos los da el rol). */
      isStaff: !!member,
      passwordHash: result.memb__pwd,
      accountLevel: result.AccountLevel,
      controlCode: result.ctl1_code,
      emailVerified: result.bloc_code !== UNVERIFIED_BLOCK_CODE,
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

  /** Solo para deshacer un alta que no pudo mandar el mail. */
  async delete(id: number) {
    return this.prisma.$transaction([
      this.prisma.marketingConsentLog.deleteMany({ where: { MembGuid: id } }),
      this.prisma.accountProfile.deleteMany({ where: { MembGuid: id } }),
      this.prisma.mEMB_INFO.delete({ where: { memb_guid: id } }),
    ]);
  }
}
