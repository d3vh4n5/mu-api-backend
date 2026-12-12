import { BadRequestException, NotFoundException } from '@nestjs/common';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NewsService } from './news.service';
import type { CreateNewsDto } from './dto/news.dto';

// El cliente real de Prisma no hace falta: se inyecta un mock en cada test
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

type Row = Record<string, unknown>;
type Args = { data?: Row; where?: Row; skip?: number; take?: number };

const actor = { username: 'admin', ip: '1.2.3.4' };

function row(overrides: Row = {}): Row {
  return {
    Id: 1,
    Title: 'Título',
    Summary: null,
    Content: 'Contenido',
    Category: 'novedad',
    ImageUrl: null,
    Published: true,
    Pinned: false,
    PublishedAt: new Date('2026-11-10T12:00:00Z'),
    CreatedAt: new Date('2026-11-01T12:00:00Z'),
    UpdatedAt: new Date('2026-11-01T12:00:00Z'),
    CreatedBy: 'admin',
    UpdatedBy: null,
    AllowReactions: false,
    AllowComments: false,
    ...overrides,
  };
}

function dto(overrides: Partial<CreateNewsDto> = {}): CreateNewsDto {
  return {
    title: '  Nueva noticia  ',
    content: ' Hola ',
    category: 'novedad',
    published: true,
    pinned: false,
    ...overrides,
  };
}

/** Primer argumento de la llamada n de un mock. */
function argOf(fn: jest.Mock, call = 0): Args {
  return (fn.mock.calls[call] as [Args])[0];
}

function setup() {
  const prisma = {
    news: {
      count: jest.fn(() => Promise.resolve(0)),
      findMany: jest.fn<Promise<Row[]>, [Args]>(() => Promise.resolve([])),
      findFirst: jest.fn<Promise<Row | null>, [Args]>(() =>
        Promise.resolve(null),
      ),
      findUnique: jest.fn<Promise<Row | null>, [Args]>(() =>
        Promise.resolve(null),
      ),
      // El mock no simula escrituras anidadas: la encuesta devuelta es null
      create: jest.fn((args: Args) =>
        Promise.resolve(row({ ...args.data, Poll: null, Id: 7 })),
      ),
      update: jest.fn((args: Args) =>
        Promise.resolve(row({ ...args.data, Poll: null })),
      ),
      delete: jest.fn(() => Promise.resolve({})),
    },
    adminAuditLog: {
      create: jest.fn<Promise<object>, [Args]>(() => Promise.resolve({})),
    },
  };
  const service = new NewsService(prisma as never);
  return { prisma, service };
}

describe('NewsService', () => {
  it('al publicar sin fecha usa el momento actual y recorta espacios', async () => {
    const { prisma, service } = setup();
    const before = Date.now();
    await service.create(actor, dto());
    const data = argOf(prisma.news.create).data!;
    expect(data.Title).toBe('Nueva noticia');
    expect(data.Content).toBe('Hola');
    expect(data.CreatedBy).toBe('admin');
    expect((data.PublishedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
  });

  it('un borrador no tiene fecha de publicación', async () => {
    const { prisma, service } = setup();
    await service.create(actor, dto({ published: false }));
    expect(argOf(prisma.news.create).data!.PublishedAt).toBeNull();
  });

  it('respeta la fecha indicada (programar una publicación)', async () => {
    const { prisma, service } = setup();
    await service.create(actor, dto({ publishedAt: '2030-01-01T10:00:00Z' }));
    expect(argOf(prisma.news.create).data!.PublishedAt).toEqual(
      new Date('2030-01-01T10:00:00Z'),
    );
  });

  it('despublicar y volver a publicar conserva la fecha original', async () => {
    const { prisma, service } = setup();
    const original = new Date('2026-11-10T12:00:00Z');
    prisma.news.findUnique.mockResolvedValue(
      row({ Published: false, PublishedAt: original }),
    );
    await service.update(actor, 1, dto({ published: true }));
    const data = argOf(prisma.news.update).data!;
    expect(data.PublishedAt).toEqual(original);
    expect(data.UpdatedBy).toBe('admin');
  });

  it('las escrituras quedan auditadas como news.*', async () => {
    const { prisma, service } = setup();
    await service.create(actor, dto());
    prisma.news.findUnique.mockResolvedValue(row({ Id: 7 }));
    await service.remove(actor, 7);
    const audit = prisma.adminAuditLog.create;
    expect(argOf(audit, 0).data!.Action).toBe('news.create');
    expect(argOf(audit, 1).data!.Action).toBe('news.delete');
    expect(argOf(audit, 0).data!.TargetType).toBe('news');
  });

  it('el público solo ve publicadas con fecha cumplida', async () => {
    const { prisma, service } = setup();
    await service.listPublic(2, 5);
    const args = argOf(prisma.news.findMany);
    expect(args.where!.Published).toBe(true);
    expect((args.where!.PublishedAt as { lte: unknown }).lte).toBeInstanceOf(
      Date,
    );
    expect(args.skip).toBe(5);
    expect(args.take).toBe(5);
  });

  it('una noticia no visible da 404', async () => {
    const { service } = setup();
    await expect(service.getPublic(99)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('sin resumen, lo arma con el contenido sin Markdown', async () => {
    const { prisma, service } = setup();
    prisma.news.findFirst.mockResolvedValue(
      row({
        Content:
          '# Evento\n**Castle Siege** el [sábado](https://x.y) ' +
          'a'.repeat(300),
      }),
    );
    const news = await service.getPublic(1);
    expect(news.summary.startsWith('Evento Castle Siege el sábado')).toBe(true);
    expect(news.summary.endsWith('…')).toBe(true);
    expect(news.summary.length).toBeLessThanOrEqual(181);
  });

  it('el launcher recibe links a la web y se cachea hasta la próxima edición', async () => {
    process.env.FRONTEND_URL = 'https://web.example/';
    const { prisma, service } = setup();
    prisma.news.findMany.mockResolvedValue([
      {
        Id: 3,
        Title: 'Hola',
        Category: 'evento',
        Pinned: true,
        PublishedAt: new Date('2026-11-10T12:00:00Z'),
      },
    ]);
    const first = (await service.listForLauncher(5)) as {
      newsUrl: string;
      items: { url: string }[];
    };
    expect(first.newsUrl).toBe('https://web.example/news');
    expect(first.items[0].url).toBe('https://web.example/news/3');

    await service.listForLauncher(5);
    expect(prisma.news.findMany).toHaveBeenCalledTimes(1);

    await service.create(actor, dto());
    await service.listForLauncher(5);
    expect(prisma.news.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('NewsService.uploadImage', () => {
  const PNG_1PX_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  let dir: string;
  const env = process.env.UPLOADS_DIR;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mu-news-svc-'));
    process.env.UPLOADS_DIR = dir;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env.UPLOADS_DIR = env;
  });

  it('guarda la imagen y audita news.image.upload', async () => {
    const { prisma, service } = setup();
    const result = await service.uploadImage(actor, {
      name: 'a.png',
      type: 'image/png',
      data: PNG_1PX_BASE64,
    });
    expect(result.url).toMatch(/^\/news-images\/[0-9a-f-]{36}\.png$/);
    const data = argOf(prisma.adminAuditLog.create).data!;
    expect(data.Action).toBe('news.image.upload');
    expect(data.TargetType).toBe('news');
    expect(data.Target).toBe(result.url.replace('/news-images/', ''));
  });
});

describe('NewsService: votaciones y casillas', () => {
  const pollDto = (options = ['  Sí ', 'No']) => ({
    options,
    closesAt: null,
    minAccountAgeDays: 7,
    minResets: 0,
    minOnlineHours: 0,
  });

  /** Noticia de votación guardada, con sus opciones y N votos. */
  function pollRow(votes: number, labels = ['Sí', 'No']) {
    return row({
      Category: 'votacion',
      Poll: {
        NewsId: 1,
        ClosesAt: null,
        MinAccountAgeDays: 7,
        MinResets: 0,
        MinOnlineHours: 0,
        Options: labels.map((Label, i) => ({ Id: 10 + i, Position: i, Label })),
        _count: { Votes: votes },
      },
    });
  }

  type PollWrite = Record<string, Record<string, unknown> | boolean>;
  const pollWrite = (fn: jest.Mock, call = 0) =>
    argOf(fn, call).data!.Poll as PollWrite;

  it('una votación sin opciones se rechaza', async () => {
    const { service } = setup();
    await expect(
      service.create(actor, dto({ category: 'votacion' })),
    ).rejects.toThrow(
      new BadRequestException('Cargá las opciones de la votación'),
    );
  });

  it('crear una votación guarda la encuesta y las opciones en orden y recortadas', async () => {
    const { prisma, service } = setup();
    await service.create(actor, dto({ category: 'votacion', poll: pollDto() }));
    const create = pollWrite(prisma.news.create).create as Record<
      string,
      unknown
    >;
    expect(create.MinAccountAgeDays).toBe(7);
    expect(create.ClosesAt).toBeNull();
    expect(create.Options).toEqual({
      create: [
        { Position: 0, Label: 'Sí' },
        { Position: 1, Label: 'No' },
      ],
    });
  });

  it('una noticia común no crea encuesta aunque llegue poll', async () => {
    const { prisma, service } = setup();
    await service.create(actor, dto({ poll: pollDto() }));
    expect(argOf(prisma.news.create).data!.Poll).toBeUndefined();
  });

  it('sin casillas, reacciones y comentarios quedan apagados', async () => {
    const { prisma, service } = setup();
    await service.create(actor, dto());
    const data = argOf(prisma.news.create).data!;
    expect(data.AllowReactions).toBe(false);
    expect(data.AllowComments).toBe(false);
  });

  it('con votos no se pueden cambiar las opciones', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(3));
    await expect(
      service.update(
        actor,
        1,
        dto({ category: 'votacion', poll: pollDto(['Sí', 'Tal vez']) }),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'La votación ya tiene votos: no se pueden cambiar las opciones',
      ),
    );
    expect(prisma.news.update).not.toHaveBeenCalled();
  });

  it('con votos no se puede cambiar la categoría', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(1));
    await expect(service.update(actor, 1, dto())).rejects.toThrow(
      new BadRequestException(
        'La votación ya tiene votos: no se puede cambiar la categoría',
      ),
    );
  });

  it('con votos y las mismas opciones, actualiza solo requisitos y cierre', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(2));
    await service.update(
      actor,
      1,
      dto({
        category: 'votacion',
        poll: { ...pollDto(), minResets: 5, closesAt: '2030-01-01T00:00:00Z' },
      }),
    );
    const update = pollWrite(prisma.news.update).update as Record<
      string,
      unknown
    >;
    expect(update.MinResets).toBe(5);
    expect(update.ClosesAt).toEqual(new Date('2030-01-01T00:00:00Z'));
    expect(update.Options).toBeUndefined();
  });

  it('sin votos y con las mismas opciones no las recrea (sus ids siguen valiendo)', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(0));
    await service.update(
      actor,
      1,
      dto({ category: 'votacion', poll: pollDto(['Sí', ' No ']) }),
    );
    const update = pollWrite(prisma.news.update).update as Record<
      string,
      unknown
    >;
    expect(update.Options).toBeUndefined();
    expect(update.MinAccountAgeDays).toBe(7);
  });

  it('sin votos reemplaza las opciones', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(0));
    await service.update(
      actor,
      1,
      dto({ category: 'votacion', poll: pollDto(['A', 'B', 'C']) }),
    );
    const update = pollWrite(prisma.news.update).update as Record<
      string,
      unknown
    >;
    expect(update.Options).toEqual({
      deleteMany: {},
      create: [
        { Position: 0, Label: 'A' },
        { Position: 1, Label: 'B' },
        { Position: 2, Label: 'C' },
      ],
    });
  });

  it('pasar una votación sin votos a otra categoría borra la encuesta', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(0));
    await service.update(actor, 1, dto());
    expect(pollWrite(prisma.news.update)).toEqual({ delete: true });
  });

  it('una noticia común que pasa a votación crea la encuesta', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(row());
    await service.update(
      actor,
      1,
      dto({ category: 'votacion', poll: pollDto() }),
    );
    expect(pollWrite(prisma.news.update).create).toBeDefined();
  });

  it('el admin ve la encuesta con su cantidad de votos y si está bloqueada', async () => {
    const { prisma, service } = setup();
    prisma.news.findUnique.mockResolvedValue(pollRow(4));
    const news = await service.getAdmin(1);
    expect(news.poll).toEqual({
      options: [
        { id: 10, label: 'Sí' },
        { id: 11, label: 'No' },
      ],
      closesAt: null,
      minAccountAgeDays: 7,
      minResets: 0,
      minOnlineHours: 0,
      votes: 4,
      locked: true,
    });
    expect(news.allowReactions).toBe(false);
  });

  it('el público recibe si la noticia permite reacciones y comentarios', async () => {
    const { prisma, service } = setup();
    prisma.news.findFirst.mockResolvedValue(
      row({ AllowReactions: true, AllowComments: false }),
    );
    const news = await service.getPublic(1);
    expect(news.allowReactions).toBe(true);
    expect(news.allowComments).toBe(false);
  });
});
