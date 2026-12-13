/**
 * Interfaz en la que escucha la API (HOST). En el VPS va HOST=127.0.0.1: Caddy
 * le habla por localhost y el puerto de la API no queda abierto a internet por
 * HTTP sin cifrar. Sin HOST escucha en todas las interfaces (desarrollo).
 */
export function listenHost(env: Record<string, string | undefined>): string {
  return env.HOST?.trim() || '0.0.0.0';
}
