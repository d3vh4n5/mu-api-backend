import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { EmailService } from 'src/common/email/email.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { WithdrawalDto } from './dto/withdrawal.dto';

/** Sin 0/O/1/I para que se pueda dictar sin confusiones. */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Botón de arrepentimiento (Res. 424/2020): cualquiera puede pedirlo sin
 * iniciar sesión. Se guarda, se le manda al jugador un código que identifica
 * el pedido y se avisa al staff (SUPPORT_EMAIL) para que lo resuelva.
 */
@Injectable()
export class LegalService {
  private readonly logger = new Logger(LegalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
  ) {}

  async requestWithdrawal(dto: WithdrawalDto, ip: string | null) {
    const code = this.newCode();
    const email = dto.email.trim();
    const account = dto.account?.trim() ?? '';
    const operation = dto.operation?.trim() ?? '';
    const message = dto.message?.trim() ?? '';

    await this.prisma.withdrawalRequest.create({
      data: {
        Code: code,
        Email: email,
        AccountId: account || null,
        Operation: operation || null,
        Message: message || null,
        Ip: ip,
      },
    });

    // El pedido ya quedó guardado: si falla un mail, igual se devuelve el código
    try {
      await this.emailService.sendWithdrawalReceipt(
        { email, name: account || email },
        { code, account, operation },
      );
    } catch (error) {
      this.logger.error(`No se pudo mandar el comprobante ${code}`, error);
    }

    const staff = process.env.SUPPORT_EMAIL;
    if (staff) {
      try {
        await this.emailService.sendWithdrawalNotice(
          { email: staff, name: 'Staff Mu Campana' },
          { code, email, account, operation, message },
        );
      } catch (error) {
        this.logger.error(
          `No se pudo avisar al staff del pedido ${code}`,
          error,
        );
      }
    } else {
      this.logger.warn(
        `Pedido de arrepentimiento ${code} sin aviso: falta SUPPORT_EMAIL`,
      );
    }

    return {
      code,
      message: `Recibimos tu solicitud. Tu código es ${code}; también te lo mandamos por correo.`,
    };
  }

  private newCode(): string {
    const bytes = randomBytes(8);
    let out = '';
    for (const byte of bytes) out += CODE_CHARS[byte % CODE_CHARS.length];
    return `ARR-${out}`;
  }
}
