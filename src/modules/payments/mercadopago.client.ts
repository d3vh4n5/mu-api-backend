import { BadGatewayException, Injectable, Logger } from '@nestjs/common';

const MP_API = 'https://api.mercadopago.com';

export interface PreferenceInput {
  externalReference: string;
  title: string;
  description: string;
  unitPrice: number;
  currency: string;
  payer: { name?: string; email?: string };
  backUrls?: { success: string; pending: string; failure: string };
  notificationUrl?: string;
  statementDescriptor?: string;
  /** Hasta cuándo se puede pagar la preferencia. */
  expiresAt: Date;
}

export interface PreferenceResult {
  id: string;
  init_point: string;
  sandbox_init_point?: string;
}

/** Campos de GET /v1/payments/:id que usa la API. */
export interface MpPayment {
  id: number;
  status: string;
  status_detail?: string;
  external_reference?: string | null;
  transaction_amount?: number;
  transaction_amount_refunded?: number;
  currency_id?: string;
  payment_method_id?: string;
  payment_type_id?: string;
  date_approved?: string | null;
  payer?: { email?: string | null };
}

/** Devolución de MP (POST y GET /v1/payments/:id/refunds). */
export interface MpRefund {
  id: number;
  payment_id?: number;
  amount?: number;
  status?: string;
  date_created?: string;
}

/**
 * Error de MP. `httpStatus` null = no hubo respuesta (corte o timeout): no se
 * sabe si MP llegó a procesar el pedido.
 */
export class MpRequestError extends BadGatewayException {
  constructor(
    message: string,
    readonly httpStatus: number | null,
    readonly mpMessage?: string,
  ) {
    super(message);
  }

  /** MP lo rechazó seguro. 408, 409, 429 y 5xx no son concluyentes. */
  get definitive(): boolean {
    const s = this.httpStatus;
    return s !== null && s >= 400 && s < 500 && ![408, 409, 429].includes(s);
  }
}

/**
 * Cliente mínimo de la API de Mercado Pago (sin SDK, con fetch).
 * El access token sale de MP_ACCESS_TOKEN.
 */
@Injectable()
export class MercadoPagoClient {
  private readonly logger = new Logger('MercadoPago');

  get enabled(): boolean {
    return process.env.MP_ENABLED === 'true' && !!process.env.MP_ACCESS_TOKEN;
  }

  async createPreference(input: PreferenceInput): Promise<PreferenceResult> {
    const body: Record<string, unknown> = {
      items: [
        {
          id: input.externalReference,
          title: input.title,
          description: input.description,
          category_id: 'virtual_goods',
          quantity: 1,
          currency_id: input.currency,
          unit_price: input.unitPrice,
        },
      ],
      payer: input.payer,
      external_reference: input.externalReference,
      expires: true,
      expiration_date_to: input.expiresAt.toISOString(),
      // Sin efectivo: un ticket de Rapipago puede tardar días en acreditarse
      payment_methods: { excluded_payment_types: [{ id: 'ticket' }] },
    };
    if (input.backUrls) {
      body.back_urls = input.backUrls;
      // MP rechaza auto_return con URLs no públicas (http://localhost en dev):
      // ahí el comprador vuelve con el botón "Volver al sitio".
      if (input.backUrls.success.startsWith('https://')) {
        body.auto_return = 'approved';
      }
    }
    if (input.notificationUrl) body.notification_url = input.notificationUrl;
    if (input.statementDescriptor) {
      body.statement_descriptor = input.statementDescriptor.slice(0, 13);
    }

    const data = await this.request<PreferenceResult>(
      'POST',
      '/checkout/preferences',
      body,
      // Reintentar con la misma clave no crea dos preferencias
      { 'X-Idempotency-Key': input.externalReference },
    );
    if (!data.id || !data.init_point) {
      throw new BadGatewayException('Mercado Pago no devolvió el link de pago');
    }
    return data;
  }

  getPayment(id: string): Promise<MpPayment> {
    return this.request<MpPayment>(
      'GET',
      `/v1/payments/${encodeURIComponent(id)}`,
    );
  }

  /** Devuelve el total del pago. Con la misma clave no devuelve dos veces. */
  refundPayment(id: string, idempotencyKey: string): Promise<MpRefund> {
    return this.request<MpRefund>(
      'POST',
      `/v1/payments/${encodeURIComponent(id)}/refunds`,
      {},
      { 'X-Idempotency-Key': idempotencyKey },
    );
  }

  listRefunds(id: string): Promise<MpRefund[]> {
    return this.request<MpRefund[]>(
      'GET',
      `/v1/payments/${encodeURIComponent(id)}/refunds`,
    );
  }

  /** Contracargo (GET /v1/chargebacks/:id): trae los pagos afectados. */
  getChargeback(id: string): Promise<{ id: string; payments?: number[] }> {
    return this.request('GET', `/v1/chargebacks/${encodeURIComponent(id)}`);
  }

  /**
   * Pagos de una orden (por external_reference), el más nuevo primero.
   * Sirve cuando se perdió el webhook y todavía no se conoce el id del pago.
   */
  async searchByReference(externalReference: string): Promise<MpPayment[]> {
    const query = new URLSearchParams({
      external_reference: externalReference,
      sort: 'date_created',
      criteria: 'desc',
      limit: '10',
    });
    const data = await this.request<{ results?: MpPayment[] }>(
      'GET',
      `/v1/payments/search?${query.toString()}`,
    );
    return data.results ?? [];
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const token = process.env.MP_ACCESS_TOKEN;
    if (!token) {
      throw new BadGatewayException('Mercado Pago no está configurado');
    }
    let response: Response;
    try {
      response = await fetch(`${MP_API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      this.logger.error(`${method} ${path}: ${(err as Error).message}`);
      throw new MpRequestError('No se pudo contactar a Mercado Pago', null);
    }

    const data = (await response.json().catch(() => ({}))) as T & {
      message?: string;
    };
    if (!response.ok) {
      this.logger.error(
        `${method} ${path} → ${response.status}: ${data.message ?? response.statusText}`,
      );
      throw new MpRequestError(
        `Mercado Pago respondió ${response.status}`,
        response.status,
        data.message,
      );
    }
    return data;
  }
}
