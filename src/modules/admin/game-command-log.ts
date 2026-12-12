/**
 * Lectura del LOG\COMMAND_LOG del GameServer (CommandManager.cpp). Cada línea:
 *
 *   HH:MM:SS [CommandMake][cuenta][personaje] - (ItemIndex: 07,021,...)
 *
 * El archivo es del día: LOG\COMMAND_LOG\YYYY-MM-DD.txt. Solo se toman los
 * comandos de GM; los de jugador (/post, /reset, /addpoint...) se ignoran.
 */

export type GameCommandTargetType = 'game' | 'account' | 'character';

export type ParsedGameCommand = {
  /**
   * Instante real. El log trae la hora local de la máquina del GameServer:
   * se interpreta con la zona de la API, que corre en la misma máquina.
   * (Las filas de la web también guardan el instante real: @default(now()).)
   */
  at: Date;
  action: string;
  account: string;
  character: string;
  targetType: GameCommandTargetType;
  target: string;
  /** Lo que sigue a [cuenta][personaje]: los parámetros del comando. */
  text: string;
};

type Rule = {
  action: string;
  target?: (
    text: string,
  ) => { type: GameCommandTargetType; value: string } | null;
};

const LINE =
  /^(\d{2}):(\d{2}):(\d{2}) \[(Command\w+)\]\[([^\]]*)\]\[([^\]]*)\]\s*(.*)$/;

const char = (re: RegExp) => (text: string) => {
  const m = re.exec(text);
  return m ? { type: 'character' as const, value: m[1].trim() } : null;
};
const account = (re: RegExp) => (text: string) => {
  const m = re.exec(text);
  return m ? { type: 'account' as const, value: m[1].trim() } : null;
};

/** "- [cuenta][personaje]" → personaje */
const pair = char(/\[[^\]]*\]\[([^\]]*)\]/);
const named = char(/Name: ?([^,)\s]+)/);

/** Etiqueta del log → acción en AdminAuditLog. Solo comandos de GM. */
export const GM_COMMANDS: Record<string, Rule> = {
  CommandGMMove: { action: 'game.move', target: named },
  CommandGMPost: { action: 'game.post' },
  CommandTrack: { action: 'game.track', target: named },
  CommandTrace: { action: 'game.trace', target: named },
  CommandDisconnect: { action: 'game.disconnect', target: named },
  CommandFireworks: { action: 'game.fireworks' },
  CommandMake: { action: 'game.make' },
  CommandDrop: { action: 'game.drop' },
  CommandSkin: { action: 'game.skin', target: named },
  CommandSetMoney: { action: 'game.set_money', target: named },
  CommandGMEdit: {
    action: 'game.edit',
    target: char(/CharEdit:\[[^\]]*\]\[([^\]]*)\]/),
  },
  CommandGMSetPK: { action: 'game.set_pk', target: named },
  // El GameServer escribe "Account:" pero lo que pone es el nombre del personaje
  CommandGMSetVip: {
    action: 'game.set_vip',
    target: char(/Account: ?([^,)\s]+)/),
  },
  CommandMoveAll: { action: 'game.move_all' },
  CommandMoveGuild: { action: 'game.move_guild' },
  CommandMakeMob: { action: 'game.make_mob' },
  CommandMakeSet: { action: 'game.make_set' },
  CommandBanAcc: {
    action: 'game.ban_account',
    target: account(/\[([^\]]*)\]\[[^\]]*\]/),
  },
  CommandBanChar: { action: 'game.ban_character', target: pair },
  CommandBanChat: { action: 'game.ban_chat', target: pair },
  CommandUnbanAcc: {
    action: 'game.unban_account',
    target: account(/- \[([^\]]*)\]/),
  },
  CommandUnBanChar: {
    action: 'game.unban_character',
    target: char(/- \[([^\]]*)\]/),
  },
  CommandUnbanChat: { action: 'game.unban_chat', target: pair },
  CommandBCStart: { action: 'game.bc_start' },
  CommandDSStart: { action: 'game.ds_start' },
  CommandCCStart: { action: 'game.cc_start' },
  CommandSetBuff: { action: 'game.set_buff', target: pair },
};

/**
 * Convierte una línea del log en una entrada de auditoría. Devuelve null si no
 * es un comando de GM o la línea no tiene el formato esperado.
 * fileDate: "YYYY-MM-DD", el nombre del archivo.
 */
export function parseGameCommandLine(
  fileDate: string,
  line: string,
): ParsedGameCommand | null {
  const m = LINE.exec(line.trimEnd());
  if (!m) return null;
  const [, hh, mi, ss, tag, first, second, rest] = m;
  const rule = GM_COMMANDS[tag];
  if (!rule) return null;
  const [y, mo, d] = fileDate.split('-').map(Number);
  const at = new Date(y, mo - 1, d, +hh, +mi, +ss);
  if (Number.isNaN(at.getTime())) return null;
  const text = rest.trim();

  // CommandMoveGuild escribe [guild][cuenta] (Guild: personaje Map: ...)
  if (tag === 'CommandMoveGuild') {
    const gm = /Guild: ?(\S+)/.exec(text);
    return {
      at,
      action: rule.action,
      account: second,
      character: gm?.[1] ?? '',
      targetType: 'game',
      target: first || '-',
      text,
    };
  }

  const target = rule.target?.(text);
  return {
    at,
    action: rule.action,
    account: first,
    character: second,
    targetType: target?.value ? target.type : 'game',
    target: target?.value || '-',
    text,
  };
}

/** "2026-12-12.txt" → "2026-12-12"; null si no es un archivo del log. */
export function logFileDate(fileName: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})\.txt$/i.exec(fileName);
  return m ? m[1] : null;
}

/**
 * Carpetas a leer, de GAME_COMMAND_LOG_DIRS:
 * "GameServer=C:\MU\GameServer\LOG\COMMAND_LOG;GameServer2=C:\MU\GameServer2\LOG\COMMAND_LOG"
 */
export function parseLogDirs(value: string | undefined) {
  return (value ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const eq = part.indexOf('=');
      if (eq <= 0) return [];
      const server = part.slice(0, eq).trim().slice(0, 20);
      const dir = part.slice(eq + 1).trim();
      return server && dir ? [{ server, dir }] : [];
    });
}
