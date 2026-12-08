/**
 * El cliente web llega al server MU por el puente de la API (/game/ws), que abre el TCP desde esta máquina: el
 * server ve esas cuentas con la IP local. Con WEB_CLIENT_IPS se puede fijar la lista; si no, 127.0.0.1 y
 * MU_SERVER_HOST. (Un cliente normal abierto en el mismo VPS también contaría como web.)
 */
export function webClientIps(env: NodeJS.ProcessEnv = process.env): string[] {
  const list = (env.WEB_CLIENT_IPS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length) return list;
  return [...new Set(['127.0.0.1', env.MU_SERVER_HOST || '127.0.0.1'])];
}

export function clientKind(
  ip: string | null | undefined,
  webIps: string[],
): 'web' | 'normal' {
  return ip && webIps.includes(ip.trim()) ? 'web' : 'normal';
}
