import { listenHost } from './listen-host';

describe('listenHost', () => {
  it('sin HOST: todas las interfaces (como hasta ahora)', () => {
    expect(listenHost({})).toBe('0.0.0.0');
  });

  it('HOST=127.0.0.1: solo local (detrás de Caddy, el puerto no queda expuesto)', () => {
    expect(listenHost({ HOST: '127.0.0.1' })).toBe('127.0.0.1');
  });

  it('HOST vacío o con espacios: se ignora', () => {
    expect(listenHost({ HOST: '  ' })).toBe('0.0.0.0');
    expect(listenHost({ HOST: ' 127.0.0.1 ' })).toBe('127.0.0.1');
  });
});
