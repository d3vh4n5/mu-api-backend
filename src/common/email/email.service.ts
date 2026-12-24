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
    /** A dónde va la respuesta si el destinatario contesta (el remitente es no-reply). */
    replyTo?: EmailRecipient,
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
          ...(replyTo ? { replyTo } : {}),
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

  /** Alta: link para verificar el email (sin esto no puede entrar al juego). */
  async sendEmailVerification(
    recipient: EmailRecipient,
    token: string,
    /** true: cuenta que ya jugaba y verifica desde "Mis datos". */
    existing = false,
  ): Promise<SendTransacEmailResponse> {
    const url = `${process.env.FRONTEND_URL || 'http://localhost:4321'}/verify-email?token=${encodeURIComponent(token)}`;
    const displayName = this.escapeHtml(recipient.name || 'guerrero');
    const body = `
      <tr>
        <td style="padding:36px 32px 12px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">${
            existing
              ? 'Pediste verificar el correo de tu cuenta de Mu Campana. Confirmá que es tuyo con el botón de abajo: así podemos ayudarte si alguna vez tenés que recuperar la cuenta.'
              : 'Tu cuenta de Mu Campana está creada. Falta un solo paso: confirmá que este correo es tuyo. Hasta que lo hagas, la cuenta no puede entrar al juego.'
          }</p>
        </td>
      </tr>
      ${this.button(url, 'Verificar mi correo')}
      <tr>
        <td style="padding:0 32px 36px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;border:1px solid #461303;">
            <tr>
              <td style="padding:18px 20px;">
                <p style="margin:0 0 10px;font-size:13px;line-height:22px;color:#b5a5c6;">El enlace vale 48 horas. Si vence, podés pedir otro desde la web.</p>
                <p style="margin:0;font-size:13px;line-height:22px;color:#b5a5c6;">${
                  existing
                    ? 'Si no lo pediste vos, ignorá este correo.'
                    : 'Si no creaste esta cuenta, ignorá este correo: sin verificar no se puede usar.'
                }</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
    return this.sendEmail(
      [recipient],
      existing
        ? 'Verificá tu correo de Mu Campana'
        : 'Verificá tu correo para empezar a jugar',
      this.layout(
        'Verificá tu correo',
        existing ? 'Verificá tu correo' : 'Un paso más, guerrer@',
        body,
      ),
    );
  }

  /** Aviso de seguridad: se cambió la contraseña desde "Mis datos". */
  async sendPasswordChangedEmail(
    recipient: EmailRecipient,
    data: { account: string; when: string; ip: string | null },
  ): Promise<SendTransacEmailResponse> {
    const displayName = this.escapeHtml(recipient.name || 'guerrero');
    const forgotUrl = `${process.env.FRONTEND_URL || 'http://localhost:4321'}/forgot-password`;
    const body = `
      <tr>
        <td style="padding:36px 32px 12px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Te avisamos que se cambió la contraseña de tu cuenta de Mu Campana. Desde ahora tenés que usar la nueva para entrar al juego y a la web.</p>
        </td>
      </tr>
      ${this.detailBox([
        ['Cuenta', data.account],
        ['Fecha', data.when],
        ...(data.ip ? ([['Desde la IP', data.ip]] as [string, string][]) : []),
      ])}
      <tr>
        <td style="padding:8px 32px 8px;">
          <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;">Si fuiste vos, no tenés que hacer nada. <strong style="color:#cfb279;">Si no fuiste vos</strong>, recuperá tu cuenta ahora y escribinos.</p>
        </td>
      </tr>
      ${this.button(forgotUrl, 'Recuperar mi cuenta')}`;
    return this.sendEmail(
      [recipient],
      'Se cambió la contraseña de tu cuenta',
      this.layout('Contraseña cambiada', 'Tu contraseña cambió', body),
    );
  }

  /** Botón de arrepentimiento: comprobante con el código para el jugador. */
  async sendWithdrawalReceipt(
    recipient: EmailRecipient,
    data: { code: string; account: string; operation: string },
  ): Promise<SendTransacEmailResponse> {
    const body = `
      <tr>
        <td style="padding:36px 32px 12px;">
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Recibimos tu solicitud de arrepentimiento. Guardá este código: identifica tu pedido.</p>
        </td>
      </tr>
      ${this.detailBox([
        ['Código', data.code],
        ['Cuenta', data.account || '-'],
        ['N.º de operación', data.operation || '-'],
      ])}
      <tr>
        <td style="padding:8px 32px 36px;">
          <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;">La vamos a revisar y te responderemos a este correo. Si corresponde, el reembolso se hace por el mismo medio con el que pagaste y se quitan los beneficios VIP de esa compra.</p>
        </td>
      </tr>`;
    return this.sendEmail(
      [recipient],
      `Solicitud de arrepentimiento ${data.code}`,
      this.layout('Solicitud de arrepentimiento', 'Recibimos tu pedido', body),
    );
  }

  /** Botón de arrepentimiento: aviso al staff. */
  async sendWithdrawalNotice(
    staff: EmailRecipient,
    data: {
      code: string;
      email: string;
      account: string;
      operation: string;
      message: string;
      /** Revisión automática (solo informativa) */
      review: { rows: [string, string][]; alerts: string[] };
    },
  ): Promise<SendTransacEmailResponse> {
    const { alerts } = data.review;
    const verdict = alerts.length
      ? alerts
          .map(
            (alert) =>
              `<p style="margin:0 0 6px;font-size:14px;line-height:22px;color:#e08a8a;">⚠ ${this.escapeHtml(alert)}</p>`,
          )
          .join('')
      : '<p style="margin:0;font-size:14px;line-height:22px;color:#8ad19a;">✓ En regla: pago encontrado, en término y sin pedidos previos.</p>';
    const body = `
      ${this.detailBox([
        ['Código', data.code],
        ['Correo', data.email],
        ['Cuenta', data.account || '-'],
        ['N.º de operación', data.operation || '-'],
      ])}
      <tr>
        <td style="padding:8px 32px 0;">${verdict}</td>
      </tr>
      ${this.detailBox(data.review.rows)}
      <tr>
        <td style="padding:8px 32px 36px;">
          <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;white-space:pre-wrap;">${this.escapeHtml(data.message || '(sin comentario)')}</p>
        </td>
      </tr>`;
    return this.sendEmail(
      [staff],
      `[Arrepentimiento${alerts.length ? ' ⚠' : ''}] ${data.code} - ${data.account || data.email}`,
      this.layout('Arrepentimiento', 'Nuevo pedido de arrepentimiento', body),
    );
  }

  // ------------------------------------------------------------ tickets

  /** Ticket de soporte: comprobante para el jugador con copia de lo que escribió. */
  async sendTicketReceipt(
    recipient: EmailRecipient,
    data: {
      code: string;
      account: string;
      subject: string;
      message: string;
      attachments?: number;
    },
  ): Promise<SendTransacEmailResponse> {
    const displayName = this.escapeHtml(recipient.name || 'guerrero');
    const body = `
      <tr>
        <td style="padding:36px 32px 12px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Recibimos tu ticket. El staff lo va a revisar y te avisamos por correo cuando responda. Podés seguir la conversación desde Mi cuenta, en la pestaña Ayuda y soporte.</p>
        </td>
      </tr>
      ${this.detailBox([
        ['Código', data.code],
        ['Cuenta', data.account],
        ['Asunto', data.subject],
      ])}
      ${this.messageBox(data.message)}
      ${this.button(this.ticketsUrl(), 'Ver mis tickets')}`;
    return this.sendEmail(
      [recipient],
      `Ticket ${data.code}: ${data.subject}`,
      this.layout('Ticket recibido', 'Recibimos tu ticket', body),
    );
  }

  /** Ticket de soporte: aviso a admins y staff. Responder el mail le escribe al jugador. */
  async sendTicketNotice(
    recipients: EmailRecipient[],
    data: {
      code: string;
      account: string;
      email: string;
      subject: string;
      message: string;
      /** true: el jugador respondió en un ticket que ya existía. */
      followUp?: boolean;
      /** Cantidad de archivos adjuntos (se ven en el panel). */
      attachments?: number;
    },
  ): Promise<SendTransacEmailResponse> {
    const adminUrl = `${process.env.FRONTEND_URL || 'http://localhost:4321'}/admin#tickets`;
    const body = `
      ${this.detailBox([
        ['Código', data.code],
        ['Cuenta', data.account],
        ['Correo', data.email || '-'],
        ['Asunto', data.subject],
        ...(data.attachments
          ? ([['Adjuntos', `${data.attachments} (ver en el panel)`]] as [
              string,
              string,
            ][])
          : []),
      ])}
      ${this.messageBox(data.message || '(solo adjuntos)')}
      ${this.button(adminUrl, 'Ver en el panel')}`;
    return this.sendEmail(
      recipients,
      `[Ticket] ${data.followUp ? 'Respuesta en ' : ''}${data.code} - ${data.account}: ${data.subject}`,
      data.followUp
        ? this.layout('Respuesta en ticket', 'El jugador respondió', body)
        : this.layout('Nuevo ticket', 'Nuevo ticket de soporte', body),
      data.email ? { email: data.email, name: data.account } : undefined,
    );
  }

  /** El staff respondió el ticket desde el panel. */
  async sendTicketReply(
    recipient: EmailRecipient,
    data: {
      code: string;
      subject: string;
      reply: string;
      closed: boolean;
      attachments?: number;
    },
  ): Promise<SendTransacEmailResponse> {
    const displayName = this.escapeHtml(recipient.name || 'guerrero');
    const body = `
      <tr>
        <td style="padding:36px 32px 12px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">El staff respondió tu ticket <strong>${this.escapeHtml(data.code)}</strong> (${this.escapeHtml(data.subject)})${data.closed ? ' y lo dio por resuelto' : ''}.</p>
        </td>
      </tr>
      ${this.messageBox(data.reply || '(te enviamos archivos adjuntos)')}
      ${
        data.attachments
          ? `<tr><td style="padding:0 32px 12px;"><p style="margin:0;font-size:13px;line-height:22px;color:#b5a5c6;">Incluye ${data.attachments} archivo(s) adjunto(s): los ves en Mi cuenta.</p></td></tr>`
          : ''
      }
      <tr>
        <td style="padding:0 32px 12px;">
          <p style="margin:0;font-size:13px;line-height:22px;color:#b5a5c6;">Para contestar, entrá a Mi cuenta: este correo no recibe respuestas.</p>
        </td>
      </tr>
      ${this.button(this.ticketsUrl(), 'Ver mis tickets')}`;
    return this.sendEmail(
      [recipient],
      `Respuesta a tu ticket ${data.code}`,
      this.layout('Respuesta del staff', 'Respondimos tu ticket', body),
    );
  }

  /** Texto libre del usuario, escapado y con saltos de línea. */
  private messageBox(text: string): string {
    return `
      <tr>
        <td style="padding:0 32px 20px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#070013;border:1px solid #461303;">
            <tr>
              <td style="padding:16px 20px;font-size:14px;line-height:23px;color:#b5a5c6;white-space:pre-wrap;">${this.escapeHtml(text)}</td>
            </tr>
          </table>
        </td>
      </tr>`;
  }

  private ticketsUrl(): string {
    return `${process.env.FRONTEND_URL || 'http://localhost:4321'}/account#ayuda`;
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
        ['N.º de operación', data.operation],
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

  /** Devolución de un pago, con o sin VIP acreditado. */
  async sendRefundEmail(
    recipient: EmailRecipient,
    data: {
      account: string;
      amount: string;
      operation: string;
      refundId: string | null;
      reason: string | null;
      days: number;
    },
  ): Promise<SendTransacEmailResponse> {
    const displayName = this.escapeHtml(recipient.name || data.account);
    const rows: [string, string][] = [
      ['Monto devuelto', data.amount],
      ['N.º de operación', data.operation],
    ];
    if (data.refundId) rows.push(['N.º de devolución', data.refundId]);
    if (data.reason) rows.push(['Motivo', data.reason]);
    if (data.days > 0) rows.push(['Días de VIP quitados', `${data.days}`]);
    const body = `
      <tr>
        <td style="padding:36px 32px 4px;">
          <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#cfb279;">Hola, <strong>${displayName}</strong>.</p>
          <p style="margin:0;font-size:15px;line-height:25px;color:#b5a5c6;">Te devolvimos el pago de la cuenta <strong style="color:#cfb279;">${this.escapeHtml(data.account)}</strong>. La plata vuelve por el mismo medio con el que pagaste y no tenés que hacer nada; cuánto tarda en verse depende del medio de pago.${data.days > 0 ? ' Se quitaron los días de VIP de esa compra.' : ''}</p>
        </td>
      </tr>
      ${this.detailBox(rows)}
      <tr>
        <td style="padding:0 32px 8px;">
          <p style="margin:0;font-size:14px;line-height:23px;color:#b5a5c6;">Guardá este correo como constancia. Nunca te vamos a pedir claves ni datos de tu tarjeta para devolverte la plata.</p>
        </td>
      </tr>
      ${this.button(this.paymentsUrl(), 'Ver mis pagos')}`;
    return this.sendEmail(
      [recipient],
      'Te devolvimos un pago en Mu Campana',
      this.layout('Pago devuelto', 'Pago devuelto', body),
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
        ['N.º de operación', data.operation],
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
