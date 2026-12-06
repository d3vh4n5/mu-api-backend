import { browserOf, deviceOf, isBot, osOf } from './user-agent';

const CHROME_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EDGE_WIN = `${CHROME_WIN} Edg/131.0.0.0`;
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET =
  'Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FIREFOX_LINUX =
  'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

describe('user-agent', () => {
  it('detecta bots, vistas previas y clientes sin navegador', () => {
    expect(isBot('Googlebot/2.1 (+http://www.google.com/bot.html)')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; bingbot/2.0)')).toBe(true);
    expect(isBot('WhatsApp/2.23.20.0 A')).toBe(true);
    expect(isBot(`${CHROME_WIN} HeadlessChrome`)).toBe(true);
    expect(isBot('curl/8.4.0')).toBe(true);
    expect(isBot(undefined)).toBe(true);
    expect(isBot('')).toBe(true);
    expect(isBot(CHROME_WIN)).toBe(false);
    expect(isBot(IPHONE)).toBe(false);
  });

  it('distingue celular, tablet y computadora', () => {
    expect(deviceOf(CHROME_WIN)).toBe('desktop');
    expect(deviceOf(IPHONE)).toBe('mobile');
    expect(deviceOf(ANDROID_PHONE)).toBe('mobile');
    expect(deviceOf(ANDROID_TABLET)).toBe('tablet');
    expect(deviceOf(CHROME_WIN, 390)).toBe('mobile');
  });

  it('reconoce el navegador sin confundir Edge con Chrome', () => {
    expect(browserOf(CHROME_WIN)).toBe('Chrome');
    expect(browserOf(EDGE_WIN)).toBe('Edge');
    expect(browserOf(IPHONE)).toBe('Safari');
    expect(browserOf(FIREFOX_LINUX)).toBe('Firefox');
    expect(browserOf('Algo raro/1.0')).toBe('Otro');
  });

  it('reconoce el sistema operativo', () => {
    expect(osOf(CHROME_WIN)).toBe('Windows');
    expect(osOf(IPHONE)).toBe('iOS');
    expect(osOf(ANDROID_PHONE)).toBe('Android');
    expect(osOf(FIREFOX_LINUX)).toBe('Linux');
  });
});
