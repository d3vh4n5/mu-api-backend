import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gameStaticDirsFromEnv } from '../game/setup-game-static';

/**
 * Nombre de personaje de cada admin, según Util/GameMaster.txt del servidor
 * (la misma lista con que el GameServer da el nivel GM). Clave: cuenta en
 * minúsculas. Si una cuenta tiene varios personajes GM, vale el primero.
 */
export type StaffNames = Map<string, string>;

const LINE_RE = /^\s*"([^"]+)"\s+"([^"]+)"\s+\d+/;

export function parseGameMasters(text: string): StaffNames {
  const names: StaffNames = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = LINE_RE.exec(line);
    if (!match) continue;
    const account = match[1].trim().toLowerCase();
    const name = match[2].trim();
    if (account && name && !names.has(account)) names.set(account, name);
  }
  return names;
}

/** Lee GameMaster.txt; si no está, devuelve un mapa vacío (nunca lanza). */
export async function loadStaffNames(
  serverData = gameStaticDirsFromEnv(process.env).serverData,
): Promise<StaffNames> {
  try {
    const text = await readFile(
      join(serverData, 'Util', 'GameMaster.txt'),
      'latin1',
    );
    return parseGameMasters(text);
  } catch {
    return new Map();
  }
}

/**
 * Nombre público de quien firmó un mensaje del staff: el personaje si lo que
 * quedó guardado es una cuenta admin (mensajes viejos) o ya es un personaje
 * GM. null si no se puede saber (no se muestra la cuenta).
 */
export function staffDisplayName(
  names: StaffNames,
  stored: string,
): string | null {
  const byAccount = names.get(stored.toLowerCase());
  if (byAccount) return byAccount;
  const lower = stored.toLowerCase();
  for (const name of names.values()) {
    if (name.toLowerCase() === lower) return name;
  }
  return null;
}
