/** Por defecto: a lo sumo una ejecución cada 30 s, haya los pedidos que haya. */
export const CACHE_TTL_MS = 30_000;

/** Envuelve una función async para reutilizar su resultado durante `ttlMs`. Los errores no se cachean. */
export function cached<T>(fn: () => Promise<T>, ttlMs = CACHE_TTL_MS) {
  let entry: { at: number; value: Promise<T> } | null = null;
  return (): Promise<T> => {
    const now = Date.now();
    if (!entry || now - entry.at > ttlMs) {
      const value = fn();
      entry = { at: now, value };
      value.catch(() => {
        if (entry?.value === value) entry = null;
      });
    }
    return entry.value;
  };
}
