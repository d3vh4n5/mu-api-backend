import { Injectable } from '@nestjs/common';
import { BrevoClient } from '@getbrevo/brevo';
import { EmailRecipient } from './types';
import { SendTransacEmailResponse } from 'node_modules/@getbrevo/brevo/dist/cjs/api';

@Injectable()
export class EmailService {
  private brevoClient: BrevoClient;

  constructor() {
    this.brevoClient = new BrevoClient({
      apiKey: process.env.BREVO_API_KEY || 'your_brevo_api_key',
      timeoutInSeconds: 30,
      maxRetries: 3,
    });
  }

  private async sendEmail(
    arrRecipients: EmailRecipient[],
    subject: string,
    htmlContent: string,
  ): Promise<SendTransacEmailResponse> {
    try {
      const response: SendTransacEmailResponse =
        await this.brevoClient.transactionalEmails.sendTransacEmail({
          sender: {
            name: process.env.MAIL_FROM_NAME || 'Mu Campana',
            email: process.env.MAIL_FROM || 'no-reply@mucampana.com',
          },
          to: arrRecipients,
          subject: subject,
          htmlContent: htmlContent,
          textContent: htmlContent.replace(/<[^>]+>/g, ''), // Remove HTML tags for plain text version
        });

      return response;
    } catch (error) {
      console.error('Error sending email:', error);
      throw new Error(
        `Failed to send email: ${(error as Error)?.message ?? 'unknown error'}`,
      );
    }
  }

  /**
   * Eventos de entrega de un mail transaccional según Brevo (requests,
   * delivered, softBounces, hardBounces, blocked, invalid, opened, ...).
   */
  async getMessageEvents(
    messageId: string,
  ): Promise<{ event: string; reason?: string; date: string }[]> {
    const report =
      await this.brevoClient.transactionalEmails.getEmailEventReport({
        messageId,
        days: 30,
        limit: 50,
      });
    return (report.events ?? []).map((e) => ({
      event: String(e.event),
      reason: e.reason,
      date: e.date,
    }));
  }

  private escapeHtml(value: string): string {
    return value.replace(
      /[&<>"']/g,
      (character) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[character] || character,
    );
  }

  async sendWelcomeWithPasswordEmail(
    recipient: EmailRecipient,
    password: string,
  ): Promise<SendTransacEmailResponse> {
    const subject = 'Bienvenido a Mu Campana';
    const displayName = this.escapeHtml(recipient.name || 'guerrero');
    const htmlContent = `
      <!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Bienvenido a Mu Campana</title>
        </head>
        <body style="margin:0;padding:0;background-color:#070013;color:#cfb279;font-family:Georgia,'Times New Roman',serif;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;">
            <tr>
              <td align="center" style="padding:32px 16px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#0f031d;border:1px solid #461303;overflow:hidden;">
                  <tr>
                    <td style="padding:30px 32px;background-color:#070013;border-bottom:3px solid #592bad;color:#cfb279;text-align:center;">
                      <div style="font-size:13px;letter-spacing:3px;font-weight:bold;text-transform:uppercase;">Mu Campana</div>
                      <div style="margin-top:10px;font-size:28px;line-height:36px;font-weight:bold;">Bienvenid@, guerrer@</div>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:36px 32px 12px;">
                      <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
                      <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Tu cuenta se ha creado correctamente. Ya puedes comenzar tu aventura en Mu Campana.</p>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:20px 32px;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;border:1px solid #592bad;">
                        <tr>
                          <td style="padding:20px 24px;">
                            <div style="font-size:12px;line-height:18px;color:#b5a5c6;text-transform:uppercase;letter-spacing:1px;">Tu contraseña</div>
                            <div style="margin-top:8px;color:#cfb279;font-size:26px;line-height:34px;font-weight:bold;letter-spacing:2px;">${password}</div>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:8px 32px 36px;">
                      <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;">Esta es la contraseña de tu cuenta. Guárdala en un lugar seguro y no la compartas con nadie.</p>
                      <p style="margin:24px 0 0;font-size:15px;line-height:24px;color:#cfb279;font-weight:bold;">Nos vemos dentro, guerrer@.</p>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:18px 32px;background-color:#461303;text-align:center;">
                      <p style="margin:0;color:#cfb279;font-size:12px;line-height:20px;">Este mensaje fue enviado automáticamente. No respondas a este correo.</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `;
    return this.sendEmail([recipient], subject, htmlContent);
  }

  async sendPasswordResetEmail(
    recipient: EmailRecipient,
    token: string,
  ): Promise<SendTransacEmailResponse> {
    const resetUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/reset-password?token=${encodeURIComponent(token)}`;
    const subject = 'Recuperación de contraseña';
    const displayName = this.escapeHtml(recipient.name || 'guerrero');
    const htmlContent = `
      <!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Recuperación de contraseña</title>
        </head>
        <body style="margin:0;padding:0;background-color:#070013;color:#cfb279;font-family:Georgia,'Times New Roman',serif;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;">
            <tr>
              <td align="center" style="padding:32px 16px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#0f031d;border:1px solid #461303;overflow:hidden;">
                  <tr>
                    <td style="padding:30px 32px;background-color:#070013;border-bottom:3px solid #592bad;color:#cfb279;text-align:center;">
                      <div style="font-size:13px;letter-spacing:3px;font-weight:bold;text-transform:uppercase;">Mu Campana</div>
                      <div style="margin-top:10px;font-size:28px;line-height:36px;font-weight:bold;">Recupera tu acceso</div>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:36px 32px 12px;">
                      <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
                      <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Recibimos una solicitud para cambiar la contraseña de tu cuenta de Mu Campana.</p>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding:24px 32px 28px;">
                      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                        <tr>
                          <td align="center" bgcolor="#592bad" style="background-color:#592bad;border:1px solid #cfb279;">
                            <a href="${resetUrl}" style="display:inline-block;padding:15px 28px;color:#ffffff;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:20px;font-weight:bold;text-decoration:none;">Cambiar contraseña</a>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:0 32px 36px;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;border:1px solid #461303;">
                        <tr>
                          <td style="padding:18px 20px;">
                            <p style="margin:0;font-size:13px;line-height:22px;color:#b5a5c6;">Este enlace estará disponible durante 1 hora. Si no solicitaste este cambio, puedes ignorar este correo.</p>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:18px 32px;background-color:#461303;text-align:center;">
                      <p style="margin:0;color:#cfb279;font-size:12px;line-height:20px;">Este mensaje fue enviado automáticamente. No respondas a este correo.</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `;
    return this.sendEmail([recipient], subject, htmlContent);
  }

  // ------------------------------------------------------------ pagos VIP

  /** Marco común (mismo diseño que bienvenida y recuperar contraseña). */
  private layout(title: string, heading: string, body: string): string {
    return `
      <!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${title}</title>
        </head>
        <body style="margin:0;padding:0;background-color:#070013;color:#cfb279;font-family:Georgia,'Times New Roman',serif;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;">
            <tr>
              <td align="center" style="padding:32px 16px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#0f031d;border:1px solid #461303;overflow:hidden;">
                  <tr>
                    <td style="padding:30px 32px;background-color:#070013;border-bottom:3px solid #592bad;color:#cfb279;text-align:center;">
                      <div style="font-size:13px;letter-spacing:3px;font-weight:bold;text-transform:uppercase;">Mu Campana</div>
                      <div style="margin-top:10px;font-size:28px;line-height:36px;font-weight:bold;">${heading}</div>
                    </td>
                  </tr>
                  ${body}
                  <tr>
                    <td style="padding:18px 32px;background-color:#461303;text-align:center;">
                      <p style="margin:0;color:#cfb279;font-size:12px;line-height:20px;">Este mensaje fue enviado automáticamente. No respondas a este correo.</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `;
  }

  /** Filas "dato: valor" dentro de un recuadro. */
  private detailBox(rows: [string, string][]): string {
    const cells = rows
      .map(
        ([label, value]) => `
          <tr>
            <td style="padding:6px 0;font-size:12px;line-height:18px;color:#b5a5c6;text-transform:uppercase;letter-spacing:1px;">${this.escapeHtml(label)}</td>
            <td style="padding:6px 0;font-size:15px;line-height:20px;color:#cfb279;font-weight:bold;text-align:right;">${this.escapeHtml(value)}</td>
          </tr>`,
      )
      .join('');
    return `
      <tr>
        <td style="padding:20px 32px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;border:1px solid #592bad;">
            <tr><td style="padding:14px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${cells}</table>
            </td></tr>
          </table>
        </td>
      </tr>`;
  }

  private paymentsUrl(): string {
    return `${process.env.FRONTEND_URL || 'http://localhost:4321'}/account#pagos`;
  }

  private button(url: string, label: string): string {
    return `
      <tr>
        <td align="center" style="padding:8px 32px 28px;">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td align="center" bgcolor="#592bad" style="background-color:#592bad;border:1px solid #cfb279;">
                <a href="${url}" style="display:inline-block;padding:15px 28px;color:#ffffff;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:20px;font-weight:bold;text-decoration:none;">${label}</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
  }

  /** El pago se aprobó y el VIP quedó acreditado. */
  async sendVipActivatedEmail(
    recipient: EmailRecipient,
    data: {
      account: string;
      days: number;
      amount: string;
      operation: string;
      expiresAt: string;
    },
  ): Promise<SendTransacEmailResponse> {
    const displayName = this.escapeHtml(recipient.name || data.account);
    const body = `
      <tr>
        <td style="padding:36px 32px 4px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">¡Gracias por apoyar a Mu Campana! Recibimos tu pago y el VIP ya está activo en tu cuenta <strong style="color:#cfb279;">${this.escapeHtml(data.account)}</strong>.</p>
        </td>
      </tr>
      ${this.detailBox([
        ['Plan', `VIP ${data.days} días`],
        ['Monto', data.amount],
        ['VIP activo hasta', data.expiresAt],
        ['N.º de operación MP', data.operation],
      ])}
      <tr>
        <td style="padding:0 32px 8px;">
          <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;">Si estabas conectado al juego, salí y volvé a ingresar para que el VIP se aplique.</p>
        </td>
      </tr>
      ${this.button(this.paymentsUrl(), 'Ver mis pagos')}`;
    return this.sendEmail(
      [recipient],
      'Tu VIP de Mu Campana está activo',
      this.layout('Tu VIP está activo', 'Tu VIP está activo', body),
    );
  }

  /** Se quitaron los días de VIP de un pago (reembolso, contracargo o revisión). */
  async sendVipRevokedEmail(
    recipient: EmailRecipient,
    data: {
      account: string;
      days: number;
      operation: string;
      reason: 'refunded' | 'charged_back' | 'manual';
    },
  ): Promise<SendTransacEmailResponse> {
    const displayName = this.escapeHtml(recipient.name || data.account);
    const why =
      data.reason === 'refunded'
        ? 'el pago fue reembolsado'
        : data.reason === 'charged_back'
          ? 'el pago fue desconocido ante el banco o la tarjeta (contracargo)'
          : 'el equipo revisó el pago';
    const body = `
      <tr>
        <td style="padding:36px 32px 4px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Te avisamos que ${why}, por lo que se quitaron de tu cuenta <strong style="color:#cfb279;">${this.escapeHtml(data.account)}</strong> los días de VIP de esa compra.</p>
        </td>
      </tr>
      ${this.detailBox([
        ['Días quitados', `${data.days}`],
        ['N.º de operación MP', data.operation],
      ])}
      <tr>
        <td style="padding:0 32px 8px;">
          <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;">Si creés que es un error, enviá un ticket desde tu cuenta con el número de operación.</p>
        </td>
      </tr>
      ${this.button(this.paymentsUrl(), 'Ver mis pagos')}`;
    return this.sendEmail(
      [recipient],
      'Se quitó el VIP de una compra en Mu Campana',
      this.layout('VIP quitado', 'Cambio en tu VIP', body),
    );
  }
}
