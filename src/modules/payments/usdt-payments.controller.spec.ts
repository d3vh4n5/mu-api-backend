import { createHmac } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { NowPaymentsWebhookController } from './usdt-payments.controller';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('NowPaymentsWebhookController', () => {
  const env = process.env.NOWPAYMENTS_IPN_SECRET;
  afterEach(() => {
    process.env.NOWPAYMENTS_IPN_SECRET = env;
  });

  const body = { payment_id: 900, payment_status: 'finished' };
  const sig = createHmac('sha512', 's')
    .update(JSON.stringify(body))
    .digest('hex');

  function setup(secret: string) {
    process.env.NOWPAYMENTS_IPN_SECRET = secret;
    const usdt = { sync: jest.fn(() => Promise.resolve(null)) };
    return {
      usdt,
      controller: new NowPaymentsWebhookController(usdt as never),
    };
  }

  it('con firma válida consulta el cobro', async () => {
    const { usdt, controller } = setup('s');
    await controller.nowpayments(body, sig);
    expect(usdt.sync).toHaveBeenCalledWith('900', 'webhook');
  });

  it.each([
    ['firma inválida', 's', 'abc'],
    ['sin firma', 's', undefined],
    ['sin clave configurada', '', sig],
  ])('rechaza: %s', async (_name, secret, signature) => {
    const { usdt, controller } = setup(secret);
    await expect(
      controller.nowpayments(body, signature),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(usdt.sync).not.toHaveBeenCalled();
  });
});
