import { mkdtemp, rm, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  logFileDate,
  parseGameCommandLine,
  parseLogDirs,
} from './game-command-log';
import { GameCommandLogService } from './game-command-log.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

const DAY = '2026-12-12';

describe('parseGameCommandLine', () => {
  it('lee /make con la hora del archivo y sin objetivo', () => {
    expect(
      parseGameCommandLine(
        DAY,
        '21:05:09 [CommandMake][dekijas][Bullseye] - (ItemIndex: 07,021,Level: 13,Skill: 1,Luck: 1,Option: 7,Exc: 63,Set: 0,JoH: 0,380: 0,Socket: 0)\r',
      ),
    ).toEqual({
      at: new Date(2026, 11, 12, 21, 5, 9),
      action: 'game.make',
      account: 'dekijas',
      character: 'Bullseye',
      targetType: 'game',
      target: '-',
      text: '- (ItemIndex: 07,021,Level: 13,Skill: 1,Luck: 1,Option: 7,Exc: 63,Set: 0,JoH: 0,380: 0,Socket: 0)',
    });
  });

  it.each([
    [
      '[CommandDisconnect][gm][Gm] - (Name: Pepe)',
      'game.disconnect',
      'character',
      'Pepe',
    ],
    [
      '[CommandGMMove][gm][Gm] - (Name: Pepe,Map: 0,X: 130,Y: 130)',
      'game.move',
      'character',
      'Pepe',
    ],
    [
      '[CommandGMSetPK][gm][Gm] - (Set: Name:Pepe PKLevel: 3)',
      'game.set_pk',
      'character',
      'Pepe',
    ],
    [
      '[CommandGMSetVip][gm][Gm] - (Account: Pepe,AccountLevel: 2,Days: 30)',
      'game.set_vip',
      'character',
      'Pepe',
    ],
    [
      '[CommandGMEdit][gm][Gm] CharEdit:[pepe1][Pepe] Level[400] LevelUpPoint[0] Str[1] Agi[1] Vit[1] Ene[1] Cmd[0]',
      'game.edit',
      'character',
      'Pepe',
    ],
    [
      '[CommandBanAcc][gm][Gm] - [pepe1][Pepe]',
      'game.ban_account',
      'account',
      'pepe1',
    ],
    [
      '[CommandBanChar][gm][Gm] - [pepe1][Pepe]',
      'game.ban_character',
      'character',
      'Pepe',
    ],
    [
      '[CommandBanChat][gm][Gm] - [pepe1][Pepe] (Minutes: 10)',
      'game.ban_chat',
      'character',
      'Pepe',
    ],
    [
      '[CommandUnbanAcc][gm][Gm] - [pepe1]',
      'game.unban_account',
      'account',
      'pepe1',
    ],
    [
      '[CommandUnBanChar][gm][Gm] - [Pepe]',
      'game.unban_character',
      'character',
      'Pepe',
    ],
    [
      '[CommandSetBuff][gm][Gm] - AddBuff [pepe1][Pepe] (Buff: 1 Duration: 60 Power1: 0 Power2: 0 Power3: 0 Power4: 0)',
      'game.set_buff',
      'character',
      'Pepe',
    ],
    ['[CommandBCStart][gm][Gm] ForceStart', 'game.bc_start', 'game', '-'],
  ])('%s', (rest, action, targetType, target) => {
    const cmd = parseGameCommandLine(DAY, `10:00:00 ${rest}`);
    expect(cmd).toMatchObject({
      action,
      account: 'gm',
      character: 'Gm',
      targetType,
      target,
    });
  });

  it('acomoda el orden raro de /moveguild', () => {
    expect(
      parseGameCommandLine(
        DAY,
        '10:00:00 [CommandMoveGuild][Campeones][gm] (Guild: Gm Map: 0,X: 125,Y: 125)',
      ),
    ).toMatchObject({
      action: 'game.move_guild',
      account: 'gm',
      character: 'Gm',
      target: 'Campeones',
    });
  });

  it('ignora los comandos de jugador y las líneas raras', () => {
    expect(
      parseGameCommandLine(
        DAY,
        '10:00:00 [CommandReset][pepe1][Pepe] - (Reset: 12)',
      ),
    ).toBeNull();
    expect(
      parseGameCommandLine(
        DAY,
        '10:00:00 [CommandPost][pepe1][Pepe] - (Message: hola)',
      ),
    ).toBeNull();
    expect(parseGameCommandLine(DAY, 'basura')).toBeNull();
    expect(parseGameCommandLine(DAY, '')).toBeNull();
  });
});

describe('logFileDate y parseLogDirs', () => {
  it('reconoce solo los archivos del día', () => {
    expect(logFileDate('2026-12-12.txt')).toBe('2026-12-12');
    expect(logFileDate('notas.txt')).toBeNull();
  });

  it('separa servidor y carpeta', () => {
    expect(
      parseLogDirs(
        ' GameServer=C:\\MU\\GS\\LOG\\COMMAND_LOG ; GameServer2=D:\\x ;mal;',
      ),
    ).toEqual([
      { server: 'GameServer', dir: 'C:\\MU\\GS\\LOG\\COMMAND_LOG' },
      { server: 'GameServer2', dir: 'D:\\x' },
    ]);
  });
});

describe('GameCommandLogService.importServer', () => {
  let dir: string;
  let cursor: { Server: string; FileDate: string; Offset: bigint } | null;
  let saved: { Action: string; Target: string; CreatedAt: Date }[];
  let service: GameCommandLogService;

  type CursorArgs = {
    where: { Server: string };
    create: { FileDate: string; Offset: number };
  };
  type Op =
    | { kind: 'audit'; args: { data: typeof saved } }
    | { kind: 'cursor'; args: CursorArgs };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cmdlog-'));
    cursor = null;
    saved = [];
    const prisma = {
      gameCommandLogCursor: {
        findUnique: jest.fn(() => Promise.resolve(cursor)),
        upsert: jest.fn((args: CursorArgs): Op => ({ kind: 'cursor', args })),
      },
      adminAuditLog: {
        createMany: jest.fn(
          (args: { data: typeof saved }): Op => ({ kind: 'audit', args }),
        ),
      },
      $transaction: jest.fn((ops: Op[]) => {
        for (const op of ops) {
          if (op.kind === 'audit') saved.push(...op.args.data);
          else {
            const { FileDate, Offset } = op.args.create;
            cursor = {
              Server: op.args.where.Server,
              FileDate,
              Offset: BigInt(Offset),
            };
          }
        }
        return Promise.resolve();
      }),
    };
    service = new GameCommandLogService(
      prisma as unknown as ConstructorParameters<
        typeof GameCommandLogService
      >[0],
    );
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('importa solo lo nuevo, en orden de archivos, y no repite', async () => {
    await writeFile(
      join(dir, '2026-12-11.txt'),
      '23:59:00 [CommandMake][gm][Gm] - (ItemIndex: 07,021)\r\n' +
        '23:59:30 [CommandReset][pepe1][Pepe] - (Reset: 1)\r\n',
    );
    await writeFile(
      join(dir, '2026-12-12.txt'),
      '00:01:00 [CommandDisconnect][gm][Gm] - (Name: Pepe)\r\n' +
        '00:02:00 [CommandTrack][gm][Gm] - (Na', // a medio escribir
    );
    await writeFile(join(dir, 'otro.log'), 'nada');

    expect(await service.importServer('GameServer', dir)).toBe(2);
    expect(saved.map((s) => [s.Action, s.Target])).toEqual([
      ['game.make', '-'],
      ['game.disconnect', 'Pepe'],
    ]);
    expect(cursor?.FileDate).toBe('2026-12-12');

    // Sin cambios: nada nuevo
    expect(await service.importServer('GameServer', dir)).toBe(0);

    // Se completa la línea cortada
    await appendFile(join(dir, '2026-12-12.txt'), 'me: Pepe)\r\n');
    expect(await service.importServer('GameServer', dir)).toBe(1);
    expect(saved[2]).toMatchObject({
      Action: 'game.track',
      Target: 'Pepe',
      CreatedAt: new Date(2026, 11, 12, 0, 2, 0),
    });
  });

  it('salta los archivos anteriores al cursor', async () => {
    await writeFile(
      join(dir, '2026-12-10.txt'),
      '10:00:00 [CommandMake][gm][Gm] - x\r\n',
    );
    cursor = { Server: 'GameServer', FileDate: '2026-12-11', Offset: 0n };
    expect(await service.importServer('GameServer', dir)).toBe(0);
    expect(saved).toEqual([]);
  });
});
