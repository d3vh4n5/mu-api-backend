import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { CaptchaService } from './captcha.service';
import { CaptchaGuard } from '../guards/captcha.guard';

const SECRET = 'test-secret';

function mockFetch(body: unknown, ok = true) {
  return jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({ ok, json: () => Promise.resolve(body) } as Response);
}

describe('CaptchaService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sin clave secreta está desactivado y deja pasar', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const service = new CaptchaService('');
    expect(service.enabled).toBe(false);
    await expect(service.verify(undefined)).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rechaza sin token, sin llamar a Cloudflare', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const service = new CaptchaService(SECRET);
    await expect(service.verify(undefined)).resolves.toBe(false);
    await expect(service.verify('')).resolves.toBe(false);
    await expect(service.verify('x'.repeat(3000))).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('manda secreto, token e IP a siteverify y acepta success=true', async () => {
    const fetchSpy = mockFetch({ success: true });
    const service = new CaptchaService(SECRET);
    await expect(service.verify('tok', '200.1.2.3')).resolves.toBe(true);

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    );
    const sent = init?.body as URLSearchParams;
    expect(sent.get('secret')).toBe(SECRET);
    expect(sent.get('response')).toBe('tok');
    expect(sent.get('remoteip')).toBe('200.1.2.3');
  });

  it('rechaza si Cloudflare responde success=false', async () => {
    mockFetch({ success: false, 'error-codes': ['invalid-input-response'] });
    await expect(new CaptchaService(SECRET).verify('tok')).resolves.toBe(false);
  });

  it('rechaza si Cloudflare no responde (falla cerrado)', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    await expect(new CaptchaService(SECRET).verify('tok')).resolves.toBe(false);
  });

  it('rechaza si siteverify devuelve un error HTTP', async () => {
    mockFetch({}, false);
    await expect(new CaptchaService(SECRET).verify('tok')).resolves.toBe(false);
  });
});

describe('CaptchaGuard', () => {
  const OLD_KEY = process.env.SECRET_API_KEY;
  beforeAll(() => (process.env.SECRET_API_KEY = 'bff-key'));
  afterAll(() => (process.env.SECRET_API_KEY = OLD_KEY));

  function context(headers: Record<string, string>): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => ({ headers }) }),
    } as unknown as ExecutionContext;
  }

  function guardWith(result: boolean) {
    const verify = jest.fn().mockResolvedValue(result);
    const guard = new CaptchaGuard({ verify } as unknown as CaptchaService);
    return { guard, verify };
  }

  it('requests del BFF: valida el token con la IP real del jugador', async () => {
    const { guard, verify } = guardWith(true);
    await expect(
      guard.canActivate(
        context({
          'x-api-key': 'bff-key',
          'x-captcha-token': 'tok',
          'x-client-ip': '200.1.2.3',
        }),
      ),
    ).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith('tok', '200.1.2.3');
  });

  it('requests del BFF con captcha inválido: 400', async () => {
    const { guard } = guardWith(false);
    await expect(
      guard.canActivate(context({ 'x-api-key': 'bff-key' })),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('clientes directos (sin key del BFF) no pasan por el captcha', async () => {
    const { guard, verify } = guardWith(false);
    await expect(guard.canActivate(context({}))).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
  });
});
