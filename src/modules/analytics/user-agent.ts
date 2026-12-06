/**
 * Clasificación simple del User-Agent para las estadísticas de la web.
 * No guarda el User-Agent: solo familia de navegador, sistema y tipo de equipo.
 */

const BOT =
  /bot\b|bot\/|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|preview|prerender|facebookexternalhit|whatsapp\/|curl\/|wget\/|python-|node-fetch|axios\/|okhttp|java\/|go-http|postman|insomnia/i;

export function isBot(userAgent: string | undefined): boolean {
  if (!userAgent || userAgent.length < 20) return true;
  return BOT.test(userAgent);
}

export type Device = 'mobile' | 'tablet' | 'desktop';

export function deviceOf(userAgent: string, width?: number): Device {
  if (
    /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(userAgent)
  ) {
    return 'tablet';
  }
  if (
    /mobi|iphone|ipod|android|windows phone|blackberry|opera mini/i.test(
      userAgent,
    )
  ) {
    return 'mobile';
  }
  // iPadOS se presenta como Mac: la pantalla táctil chica lo delata
  if (width && width < 700) return 'mobile';
  return 'desktop';
}

/** El orden importa: Edge y Opera también dicen "Chrome"; Chrome dice "Safari". */
const BROWSERS: [RegExp, string][] = [
  [/edg(e|a|ios)?\//i, 'Edge'],
  [/opr\/|opera/i, 'Opera'],
  [/samsungbrowser/i, 'Samsung'],
  [/yabrowser/i, 'Yandex'],
  [/firefox|fxios/i, 'Firefox'],
  [/chrome|crios|chromium/i, 'Chrome'],
  [/safari/i, 'Safari'],
];

export function browserOf(userAgent: string): string {
  return BROWSERS.find(([re]) => re.test(userAgent))?.[1] ?? 'Otro';
}

const SYSTEMS: [RegExp, string][] = [
  [/windows/i, 'Windows'],
  [/android/i, 'Android'],
  [/iphone|ipad|ipod/i, 'iOS'],
  [/mac os x|macintosh/i, 'macOS'],
  [/cros/i, 'ChromeOS'],
  [/linux/i, 'Linux'],
];

export function osOf(userAgent: string): string {
  return SYSTEMS.find(([re]) => re.test(userAgent))?.[1] ?? 'Otro';
}
