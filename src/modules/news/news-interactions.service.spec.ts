import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { NewsInteractionsService } from './news-interactions.service';

jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));
jest.mock('../tickets/staff-names', () => ({
  loadStaffNames: () => Promise.resolve(new Map([['admin', 'GMHans']])),
}));

type Row = Record<string, unknown>;
type Args = { data?: Row; where?: Row; create?: Row; update?: Row };

const PUBLISHED = new Date('2026-12-01T12:00:00Z');

function news(overrides: Row = {}): Row {
  return {
    Id: 1,
    Category: 'novedad',
    Published: true,
    PublishedAt: PUBLISHED,
    AllowReactions: true,
    AllowComments: true,
    Poll: null,
    ...overrides,
  };
}

function pollNews(overrides: Row = {}, poll: Row = {}): Row {
  return news({
    Category: 'votacion',
    Poll: {
      NewsId: 1,
      ClosesAt: null,
      MinAccountAgeDays: 7,
      MinResets: 0,
      MinOnlineHours: 0,
      Options: [
        { Id: 10, Position: 0, Label: 'Sí' },
        { Id: 11, Position: 1, Label: 'No' },
      ],
      ...poll,
    },
    ...overrides,
  });
}

function argOf(fn: jest.Mock, call = 0): Args {
  return (fn.mock.calls[call] as [Args])[0];
}

function setup(newsRow: Row | null = news()) {
  const prisma = {
    news: { findFirst: jest.fn(() => Promise.resolve(newsRow)) },
    newsReaction: {
      groupBy: jest.fn(() => Promise.resolve([] as Row[])),
      findUnique: jest.fn(() => Promise.resolve(null as Row | null)),
      upsert: jest.fn(() => Promise.resolve({})),
      deleteMany: jest.fn(() => Promise.resolve({})),
    },
    newsComment: {
      count: jest.fn(() => Promise.resolve(0)),
      findMany: jest.fn(() => Promise.resolve([] as Row[])),
      findFirst: jest.fn(() => Promise.resolve(null as Row | null)),
      create: jest.fn(() => Promise.resolve({})),
      update: jest.fn(() => Promise.resolve({})),
    },
    newsPollVote: {
      findMany: jest.fn(() => Promise.resolve([] as Row[])),
      findFirst: jest.fn(() => Promise.resolve(null as Row | null)),
      create: jest.fn(() => Promise.resolve({})),
      update: jest.fn(() => Promise.resolve({})),
    },
    newsPoll: {
      findUnique: jest.fn(() => Promise.resolve(null as Row | null)),
      update: jest.fn(() => Promise.resolve({})),
    },
    adminMember: {
      findUnique: jest.fn(() => Promise.resolve(null as Row | null)),
    },
    mEMB_INFO: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          appl_days: new Date('2025-01-01T00:00:00Z'),
          ctl1_code: '0',
        } as Row | null),
      ),
    },
    mEMB_STAT: {
      findUnique: jest.fn(() =>
        Promise.resolve({ OnlineHours: 50, IP: '9.9.9.9' } as Row | null),
      ),
    },
    character: {
      findMany: jest.fn(() =>
        Promise.resolve([
          { Name: 'Chico', ResetCount: 1, MasterResetCount: 0 },
          { Name: 'Grande', ResetCount: 8, MasterResetCount: 0 },
        ] as Row[]),
      ),
    },
    adminAuditLog: { create: jest.fn(() => Promise.resolve({})) },
  };
  const service = new NewsInteractionsService(prisma as never);
  return { prisma, service };
}

describe('NewsInteractionsService', () => {
  const env = process.env.WEB_CLIENT_IPS;
  beforeEach(() => {
    process.env.WEB_CLIENT_IPS = '10.0.0.1';
  });
  afterEach(() => {
    process.env.WEB_CLIENT_IPS = env;
  });

  describe('noticia no visible', () => {
    it('da 404 en lectura y escrituras', async () => {
      const { service } = setup(null);
      await expect(service.get(1, null)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.vote(1, 'juan', 10, '1.1.1.1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.react(1, 'juan', 'fire')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        service.comment(1, 'juan', 'hola', 'Grande'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('solo busca noticias publicadas con fecha cumplida', async () => {
      const { prisma, service } = setup();
      await service.get(1, null);
      const where = argOf(prisma.news.findFirst).where!;
      expect(where.Published).toBe(true);
      expect((where.PublishedAt as { lte: unknown }).lte).toBeInstanceOf(Date);
    });
  });

  describe('casillas apagadas', () => {
    it('no deja reaccionar', async () => {
      const { prisma, service } = setup(news({ AllowReactions: false }));
      await expect(service.react(1, 'juan', 'fire')).rejects.toThrow(
        new ForbiddenException(
          'Las reacciones están desactivadas en esta noticia',
        ),
      );
      expect(prisma.newsReaction.upsert).not.toHaveBeenCalled();
    });

    it('no deja comentar', async () => {
      const { prisma, service } = setup(news({ AllowComments: false }));
      await expect(
        service.comment(1, 'juan', 'hola', 'Grande'),
      ).rejects.toThrow(
        new ForbiddenException(
          'Los comentarios están desactivados en esta noticia',
        ),
      );
      expect(prisma.newsComment.create).not.toHaveBeenCalled();
    });

    it('el estado no trae reacciones ni comentarios', async () => {
      const { service } = setup(
        news({ AllowReactions: false, AllowComments: false }),
      );
      const state = await service.get(1, null);
      expect(state.reactions).toBeNull();
      expect(state.comments).toBeNull();
      expect(state.poll).toBeNull();
      expect(state.viewer).toBeNull();
    });
  });

  describe('votar', () => {
    it('rechaza una votación cerrada', async () => {
      const { service } = setup(
        pollNews({}, { ClosesAt: new Date('2026-12-02T00:00:00Z') }),
      );
      await expect(service.vote(1, 'juan', 10, '1.1.1.1')).rejects.toThrow(
        new BadRequestException('La votación está cerrada'),
      );
    });

    it('rechaza una opción de otra votación', async () => {
      const { service } = setup(pollNews());
      await expect(service.vote(1, 'juan', 99, '1.1.1.1')).rejects.toThrow(
        new BadRequestException('Opción inválida'),
      );
    });

    it('rechaza a quien no cumple los requisitos, con el motivo', async () => {
      const { prisma, service } = setup(pollNews({}, { MinResets: 20 }));
      await expect(service.vote(1, 'juan', 10, '1.1.1.1')).rejects.toThrow(
        new ForbiddenException('Necesitás un personaje con al menos 20 resets'),
      );
      expect(prisma.newsPollVote.create).not.toHaveBeenCalled();
    });

    it('un voto repetido (índice único) responde 409', async () => {
      const { prisma, service } = setup(pollNews());
      prisma.newsPollVote.create.mockRejectedValue(
        Object.assign(new Error('Unique constraint'), { code: 'P2002' }),
      );
      await expect(service.vote(1, 'juan', 10, '1.1.1.1')).rejects.toThrow(
        new ConflictException('Ya votaste en esta votación'),
      );
    });

    it('guarda la IP web y la del juego', async () => {
      const { prisma, service } = setup(pollNews());
      await service.vote(1, 'juan', 10, '1.1.1.1');
      expect(argOf(prisma.newsPollVote.create).data).toMatchObject({
        NewsId: 1,
        OptionId: 10,
        Account: 'juan',
        WebIp: '1.1.1.1',
        GameIp: '9.9.9.9',
      });
    });

    it('con la IP del puente del cliente web guarda GameIp null', async () => {
      const { prisma, service } = setup(pollNews());
      prisma.mEMB_STAT.findUnique.mockResolvedValue({
        OnlineHours: 50,
        IP: '10.0.0.1',
      });
      await service.vote(1, 'juan', 10, '1.1.1.1');
      expect(argOf(prisma.newsPollVote.create).data!.GameIp).toBeNull();
    });
  });

  describe('estado de la votación', () => {
    it('abierta y sin votar: sin resultados, con elegibilidad', async () => {
      const { service } = setup(pollNews());
      const state = await service.get(1, 'juan');
      expect(state.poll!.results).toBeNull();
      expect(state.poll!.myVote).toBeNull();
      expect(state.poll!.eligibility).toEqual({ ok: true });
      expect(state.poll!.requirements.accountCreatedBefore).toBe(
        '2026-11-24T12:00:00.000Z',
      );
    });

    it('con antigüedad 0 informa igual el corte (la publicación)', async () => {
      const { service } = setup(pollNews({}, { MinAccountAgeDays: 0 }));
      const state = await service.get(1, null);
      expect(state.poll!.requirements.accountCreatedBefore).toBe(
        PUBLISHED.toISOString(),
      );
    });

    it('sin sesión no hay elegibilidad ni voto propio', async () => {
      const { service } = setup(pollNews());
      const state = await service.get(1, null);
      expect(state.poll!.eligibility).toBeNull();
      expect(state.poll!.myVote).toBeNull();
      expect(state.viewer).toBeNull();
    });

    it('después de votar ve el conteo sin anulados', async () => {
      const { prisma, service } = setup(pollNews());
      prisma.newsPollVote.findMany.mockResolvedValue([
        { Account: 'juan', OptionId: 10, Annulled: false },
        { Account: 'otro', OptionId: 10, Annulled: true },
        { Account: 'tres', OptionId: 11, Annulled: false },
      ]);
      const state = await service.get(1, 'JUAN');
      expect(state.poll!.myVote).toBe(10);
      expect(state.poll!.results).toEqual({
        total: 2,
        counts: [
          { optionId: 10, votes: 1 },
          { optionId: 11, votes: 1 },
        ],
      });
    });

    it('cerrada: cualquiera ve los resultados', async () => {
      const { service } = setup(
        pollNews({}, { ClosesAt: new Date('2026-12-02T00:00:00Z') }),
      );
      const state = await service.get(1, null);
      expect(state.poll!.closed).toBe(true);
      expect(state.poll!.results).toEqual({
        total: 0,
        counts: [
          { optionId: 10, votes: 0 },
          { optionId: 11, votes: 0 },
        ],
      });
    });

    it('nunca expone IPs fuera del admin', async () => {
      const { prisma, service } = setup(pollNews());
      prisma.newsPollVote.findMany.mockResolvedValue([
        { Account: 'juan', OptionId: 10, Annulled: false },
      ]);
      const json = JSON.stringify(await service.vote(1, 'juan', 10, '1.1.1.1'));
      expect(json).not.toMatch(
        /webIp|gameIp|WebIp|GameIp|1\.1\.1\.1|9\.9\.9\.9/,
      );
      const select = (argOf(prisma.newsPollVote.findMany) as { select?: Row })
        .select;
      expect(select).toBeDefined();
      expect(select!.WebIp).toBeUndefined();
      expect(select!.GameIp).toBeUndefined();
    });
  });

  describe('reacciones', () => {
    it('cuenta por código y marca la propia', async () => {
      const { prisma, service } = setup();
      prisma.newsReaction.groupBy.mockResolvedValue([
        { Reaction: 'fire', _count: { _all: 3 } },
      ]);
      prisma.newsReaction.findUnique.mockResolvedValue({ Reaction: 'fire' });
      const state = await service.get(1, 'juan');
      expect(state.reactions!.counts.fire).toBe(3);
      expect(state.reactions!.counts.like).toBe(0);
      expect(state.reactions!.mine).toBe('fire');
    });

    it('reaccionar hace upsert y null la saca', async () => {
      const { prisma, service } = setup();
      await service.react(1, 'juan', 'fire');
      expect(argOf(prisma.newsReaction.upsert).create).toMatchObject({
        NewsId: 1,
        Account: 'juan',
        Reaction: 'fire',
      });
      await service.react(1, 'juan', null);
      expect(argOf(prisma.newsReaction.deleteMany).where).toEqual({
        NewsId: 1,
        Account: 'juan',
      });
    });
  });

  describe('comentarios', () => {
    it('el personaje tiene que ser de la cuenta', async () => {
      const { service } = setup();
      await expect(service.comment(1, 'juan', 'hola', 'Ajeno')).rejects.toThrow(
        new BadRequestException('Elegí un personaje de tu cuenta'),
      );
    });

    it('rechaza un comentario vacío', async () => {
      const { service } = setup();
      await expect(
        service.comment(1, 'juan', '   ', 'Grande'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('uno cada 30 segundos', async () => {
      const { prisma, service } = setup();
      prisma.newsComment.findFirst.mockResolvedValue({
        CreatedAt: new Date(Date.now() - 10_000),
      });
      const error = await service
        .comment(1, 'juan', 'hola', 'Grande')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).message).toBe(
        'Esperá unos segundos antes de volver a comentar',
      );
    });

    it('guarda el texto recortado y firmado con el personaje', async () => {
      const { prisma, service } = setup();
      await service.comment(1, 'juan', '  hola  ', 'grande');
      expect(argOf(prisma.newsComment.create).data).toMatchObject({
        NewsId: 1,
        Account: 'juan',
        CharacterName: 'Grande',
        Body: 'hola',
      });
    });

    it('lista sin borrados, sin la cuenta, marcando los propios', async () => {
      const { prisma, service } = setup();
      prisma.newsComment.count.mockResolvedValue(1);
      prisma.newsComment.findMany.mockResolvedValue([
        {
          Id: 5,
          Account: 'juan',
          CharacterName: 'Grande',
          Body: 'hola',
          CreatedAt: new Date('2026-12-03T00:00:00Z'),
        },
      ]);
      const state = await service.get(1, 'juan');
      expect(argOf(prisma.newsComment.findMany).where).toMatchObject({
        NewsId: 1,
        DeletedAt: null,
      });
      expect(state.comments!.items).toEqual([
        {
          id: 5,
          character: 'Grande',
          body: 'hola',
          createdAt: '2026-12-03T00:00:00.000Z',
          mine: true,
        },
      ]);
    });

    it('un jugador no borra comentarios ajenos', async () => {
      const { prisma, service } = setup();
      prisma.newsComment.findFirst.mockResolvedValue({
        Id: 5,
        Account: 'otro',
      });
      await expect(service.deleteComment(1, 'juan', 5)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.newsComment.update).not.toHaveBeenCalled();
    });

    it('el autor borra el suyo sin auditoría', async () => {
      const { prisma, service } = setup();
      prisma.newsComment.findFirst.mockResolvedValue({
        Id: 5,
        Account: 'juan',
      });
      await service.deleteComment(1, 'juan', 5);
      expect(argOf(prisma.newsComment.update).data).toMatchObject({
        DeletedBy: 'juan',
      });
      expect(prisma.adminAuditLog.create).not.toHaveBeenCalled();
    });

    it('un admin borra cualquiera y queda auditado', async () => {
      const { prisma, service } = setup();
      prisma.adminMember.findUnique.mockResolvedValue({
        AccountId: 'admin',
        Role: {
          Name: 'Editor',
          IsOwner: false,
          Permissions: [{ Permission: 'news.manage' }],
        },
      });
      prisma.newsComment.findFirst.mockResolvedValue({
        Id: 5,
        Account: 'otro',
      });
      await service.deleteComment(1, 'admin', 5, '2.2.2.2');
      expect(argOf(prisma.newsComment.update).data!.DeletedAt).toBeInstanceOf(
        Date,
      );
      expect(argOf(prisma.adminAuditLog.create).data).toMatchObject({
        Action: 'news.comment.delete',
        TargetType: 'news',
      });
    });
  });

  it('el visitante logueado recibe sus personajes, GM primero y después por resets', async () => {
    const { prisma, service } = setup();
    prisma.adminMember.findUnique.mockResolvedValue({
      AccountId: 'admin',
      Role: {
        Name: 'Editor',
        IsOwner: false,
        Permissions: [{ Permission: 'news.manage' }],
      },
    });
    prisma.character.findMany.mockResolvedValue([
      { Name: 'Chico', ResetCount: 1, MasterResetCount: 0 },
      { Name: 'GMHans', ResetCount: 0, MasterResetCount: 0 },
      { Name: 'Grande', ResetCount: 8, MasterResetCount: 0 },
    ]);
    const state = await service.get(1, 'admin');
    expect(state.viewer).toEqual({
      isAdmin: true,
      characters: [
        { name: 'GMHans', resets: 0 },
        { name: 'Grande', resets: 8 },
        { name: 'Chico', resets: 1 },
      ],
    });
  });
});

describe('NewsInteractionsService: panel de votos', () => {
  const actor = { username: 'admin', ip: '2.2.2.2' };

  function adminPollRow(votes: Row[]): Row {
    return {
      NewsId: 1,
      ClosesAt: null,
      Options: [
        { Id: 10, Position: 0, Label: 'Sí' },
        { Id: 11, Position: 1, Label: 'No' },
      ],
      Votes: votes,
    };
  }

  const vote = (Id: number, overrides: Row = {}): Row => ({
    Id,
    Account: `acc${Id}`,
    OptionId: 10,
    CreatedAt: new Date('2026-12-03T00:00:00Z'),
    WebIp: `w${Id}`,
    GameIp: null,
    Annulled: false,
    AnnulledBy: null,
    AnnulledAt: null,
    ...overrides,
  });

  it('una noticia sin votación da 404', async () => {
    const { service } = setup();
    await expect(service.adminPoll(1)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('muestra conteo, anulados, IPs y marca los que comparten IP', async () => {
    const { prisma, service } = setup();
    prisma.newsPoll.findUnique.mockResolvedValue(
      adminPollRow([
        vote(1, { WebIp: 'same' }),
        vote(2, { WebIp: 'same', OptionId: 11 }),
        vote(3, { Annulled: true, AnnulledBy: 'admin' }),
      ]),
    );
    const poll = await service.adminPoll(1);
    expect(poll.total).toBe(2);
    expect(poll.annulled).toBe(1);
    expect(poll.counts).toEqual([
      { optionId: 10, label: 'Sí', votes: 1 },
      { optionId: 11, label: 'No', votes: 1 },
    ]);
    expect(poll.votes.map((v) => [v.id, v.suspicious])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
    expect(poll.votes[1]).toMatchObject({
      account: 'acc2',
      optionLabel: 'No',
      webIp: 'same',
      gameIp: null,
    });
  });

  it('anular y restaurar quedan auditados', async () => {
    const { prisma, service } = setup();
    prisma.newsPoll.findUnique.mockResolvedValue(adminPollRow([vote(1)]));
    prisma.newsPollVote.findFirst.mockResolvedValue(vote(1));
    await service.setAnnulled(actor, 1, 1, true);
    expect(argOf(prisma.newsPollVote.update).data).toMatchObject({
      Annulled: true,
      AnnulledBy: 'admin',
    });
    await service.setAnnulled(actor, 1, 1, false);
    expect(argOf(prisma.newsPollVote.update, 1).data).toMatchObject({
      Annulled: false,
      AnnulledBy: null,
      AnnulledAt: null,
    });
    const actions = prisma.adminAuditLog.create.mock.calls.map(
      (c) => (c as unknown as [Args])[0].data!.Action,
    );
    expect(actions).toEqual(['news.poll.annul', 'news.poll.restore']);
  });

  it('un voto de otra noticia da 404', async () => {
    const { prisma, service } = setup();
    prisma.newsPoll.findUnique.mockResolvedValue(adminPollRow([]));
    await expect(
      service.setAnnulled(actor, 1, 99, true),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(argOf(prisma.newsPollVote.findFirst).where).toEqual({
      Id: 99,
      NewsId: 1,
    });
  });

  it('cerrar pone la fecha de cierre en ahora y queda auditado', async () => {
    const { prisma, service } = setup();
    prisma.newsPoll.findUnique.mockResolvedValue(adminPollRow([]));
    const before = Date.now();
    await service.closePoll(actor, 1);
    const closesAt = argOf(prisma.newsPoll.update).data!.ClosesAt as Date;
    expect(closesAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(argOf(prisma.adminAuditLog.create).data!.Action).toBe(
      'news.poll.close',
    );
  });
});
