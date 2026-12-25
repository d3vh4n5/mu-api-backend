import { BadGatewayException, Injectable, Logger } from '@nestjs/common';

const NP_API = 'https://api.nowpayments.io/v1';
const TIMEOUT_MS = 15_000;

/** Moneda y red en las que se cobra: USDT en BSC (BEP20). */
export const NP_PAY_CURRENCY = 'usdtbsc';
export const NP_PRICE_CURRENCY = 'usdtbsc';

/** Campos de POST /payment y GET /payment/:id que usa la API. */
export interface NpPayment {
  payment_id: number | string;
  payment_status: string;
  order_id?: string;
  pay_address: string;
  pay_amount: number;
  actually_paid?: number;
  /** Hash de la transacción con la que pagó el jugador (el de su comprobante). */
  payin_hash?: string | null;
  price_amount: number;
  price_currency: string;
  pay_currency: string;
  /** Depósito repetido a una dirección ya usada: id del cobro original. */
  parent_payment_id?: number | string | null;
}

/**
 * Cliente mínimo de NOWPayments (sin SDK, con fetch). La API key sale de
 * NOWPAYMENTS_API_KEY.
 */
@Injectable()
export class NowPaymentsClient {
  private readonly logger = new Logger('NowPayments');

  get enabled(): boolean {
    return (
      process.env.NOWPAYMENTS_ENABLED === 'true' &&
      !!process.env.NOWPAYMENTS_API_KEY
    );
  }

  createPayment(input: {
    orderId: string;
    priceAmount: number;
    description: string;
    ipnUrl?: string;
  }): Promise<NpPayment> {
    return this.request('POST', '/payment', {
      price_amount: input.priceAmount,
      price_currency: NP_PRICE_CURRENCY,
      pay_currency: NP_PAY_CURRENCY,
      order_id: input.orderId,
      order_description: input.description,
      ipn_callback_url: input.ipnUrl,
      // La comisión la absorbe el servidor (con true el mínimo sube a ~5 USDT)
      is_fee_paid_by_user: false,
    });
  }

  getPayment(id: string): Promise<NpPayment> {
    return this.request('GET', `/payment/${encodeURIComponent(id)}`);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${NP_API}${path}`, {
        method,
        headers: {
          'x-api-key': process.env.NOWPAYMENTS_API_KEY ?? '',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`${method} ${path}: ${(err as Error).message}`);
      throw new BadGatewayException('No se pudo contactar a NOWPayments');
    }
    const data = (await res.json().catch(() => null)) as
      | (T & { message?: string })
      | null;
    if (!res.ok || !data) {
      this.logger.warn(
        `${method} ${path}: HTTP ${res.status} ${data?.message ?? ''}`,
      );
      throw new BadGatewayException('NOWPayments rechazó el pedido');
    }
    return data;
  }
}
