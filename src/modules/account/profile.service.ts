import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { EmailService } from 'src/common/email/email.service';
import { verifyWzMd5Password, wzMd5Password } from 'src/common/security/wz-md5';
import { ChangePasswordDto } from './dto/change-password.dto';
import { normalizePhone } from '../user/validators/phone';
import { UpdateProfileDto } from './dto/update-profile.dto';

export type ProfileView = {
  username: string;
  name: string;
  email: string;
  country: string | null;
  phone: string | null;
  marketingOptIn: boolean;
  marketingUpdatedAt: Date | null;
  emailVerified: boolean;
  emailVerifiedAt: Date | null;
  /** Todavía no hay verificación de celular. */
  phoneVerified: boolean;
};

/**
 * "Mis datos": nombre, país, celular y permiso de promociones.
 * Las cuentas creadas antes de la migración 8 no tienen AccountProfile:
 * se crea la primera vez que guardan (con país obligatorio).
 * Cada cambio del permiso de promociones queda en MarketingConsentLog.
 */
@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
  ) {}

  async get(username: string): Promise<ProfileView> {
    const account = await this.findAccount(username);
    const profile = await this.prisma.accountProfile.findUnique({
      where: { MembGuid: account.memb_guid },
    });
    return {
      username: account.memb___id,
      name: account.memb_name.trim(),
      email: account.mail_addr ?? '',
      country: profile?.Country ?? null,
      phone: profile?.Phone ?? null,
      marketingOptIn: profile?.MarketingOptIn ?? false,
      marketingUpdatedAt: profile?.MarketingUpdatedAt ?? null,
      emailVerified: Boolean(profile?.EmailVerifiedAt),
      emailVerifiedAt: profile?.EmailVerifiedAt ?? null,
      phoneVerified: false,
    };
  }

  async update(
    username: string,
    dto: UpdateProfileDto,
    ip: string | null,
  ): Promise<ProfileView> {
    const account = await this.findAccount(username);
    const current = await this.prisma.accountProfile.findUnique({
      where: { MembGuid: account.memb_guid },
    });

    const phone =
      dto.phone === undefined
        ? (current?.Phone ?? null)
        : normalizePhone(dto.phone);
    if (dto.phone !== undefined && !phone) {
      throw new BadRequestException('El celular no es válido');
    }
    const country = dto.country?.toUpperCase() ?? current?.Country;
    if (!country) {
      throw new BadRequestException('Elegí tu país');
    }
    const optIn = dto.marketingOptIn ?? current?.MarketingOptIn ?? false;
    if (optIn && !phone) {
      throw new BadRequestException(
        'Cargá tu celular para recibir promociones',
      );
    }
    const consentChanged = optIn !== (current?.MarketingOptIn ?? false);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined) {
        await tx.mEMB_INFO.update({
          where: { memb_guid: account.memb_guid },
          data: { memb_name: dto.name.trim().replace(/\s+/g, ' ') },
        });
      }

      const data = {
        Country: country,
        Phone: phone,
        MarketingOptIn: optIn,
        ...(consentChanged || !current ? { MarketingUpdatedAt: now } : {}),
        UpdatedAt: now,
      };
      if (current) {
        await tx.accountProfile.update({
          where: { MembGuid: account.memb_guid },
          data,
        });
      } else {
        // Cuenta vieja: acepta los términos vigentes al completar sus datos
        await tx.accountProfile.create({
          data: {
            MembGuid: account.memb_guid,
            TermsVersion: 'previa',
            ...data,
          },
        });
      }

      if (consentChanged || (!current && optIn)) {
        await tx.marketingConsentLog.create({
          data: {
            MembGuid: account.memb_guid,
            OptIn: optIn,
            Source: 'account',
            Phone: phone,
            Ip: ip,
          },
        });
      }
    });

    return this.get(username);
  }

  /**
   * Cambio de contraseña desde "Mis datos". El hash depende del nombre de la
   * cuenta (MD5 de WebZen), igual que en el registro. Avisa por correo.
   * Los errores son 400 (no 401): un 401 cerraría la sesión en la web.
   */
  async changePassword(
    username: string,
    dto: ChangePasswordDto,
    ip: string | null,
  ) {
    const account = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: username },
      select: {
        memb_guid: true,
        memb___id: true,
        memb__pwd: true,
        memb_name: true,
        mail_addr: true,
      },
    });
    if (!account) throw new NotFoundException('Cuenta no encontrada');

    if (
      !verifyWzMd5Password(
        dto.currentPassword,
        account.memb___id,
        account.memb__pwd,
      )
    ) {
      throw new BadRequestException('La contraseña actual no es correcta');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'La contraseña nueva tiene que ser distinta de la actual',
      );
    }

    await this.prisma.mEMB_INFO.update({
      where: { memb_guid: account.memb_guid },
      data: {
        memb__pwd: wzMd5Password(dto.newPassword, account.memb___id),
        modi_days: new Date(),
      },
    });

    // La contraseña ya cambió: si el aviso falla, solo se registra
    if (account.mail_addr) {
      try {
        await this.emailService.sendPasswordChangedEmail(
          { email: account.mail_addr, name: account.memb_name.trim() },
          {
            account: account.memb___id,
            when: new Date().toLocaleString('es-AR', {
              timeZone: 'America/Argentina/Buenos_Aires',
              dateStyle: 'long',
              timeStyle: 'short',
            }),
            ip,
          },
        );
      } catch (error) {
        this.logger.error(
          `No se pudo avisar el cambio de contraseña de ${account.memb___id}`,
          error,
        );
      }
    }

    return {
      message: account.mail_addr
        ? 'Tu contraseña se cambió. Te mandamos un aviso por correo.'
        : 'Tu contraseña se cambió.',
    };
  }

  private async findAccount(username: string) {
    const account = await this.prisma.mEMB_INFO.findFirst({
      where: { memb___id: username },
      select: {
        memb_guid: true,
        memb___id: true,
        memb_name: true,
        mail_addr: true,
      },
    });
    if (!account) throw new NotFoundException('Cuenta no encontrada');
    return account;
  }
}
