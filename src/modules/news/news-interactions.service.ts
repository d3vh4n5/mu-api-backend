import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  News,
  NewsPoll,
  NewsPollOption,
} from '../../../generated/prisma/client.js';
import {
  type AdminActor,
  writeAdminAudit,
} from '../../common/audit/admin-audit';
import { ADMIN_CONTROL_CODES } from '../../common/guards/admin.guard';
import { webClientIps } from '../play/web-client';
import { loadStaffNames } from '../tickets/staff-names';
import {
  accountCutoff,
  checkEligibility,
  type Eligibility,
  isPollClosed,
  REACTIONS,
  type ReactionCode,
  suspiciousVoteIds,
  tally,
} from './poll-rules';

export const COMMENTS_PER_PAGE = 30;
const COMMENT_COOLDOWN_MS = 30_000;

/** Lo que ve la web de las interacciones de una noticia. Nunca lleva IPs. */
export type NewsInteractions = {
  newsId: number;
  reactions: null | {
    counts: Record<ReactionCode, number>;
    mine: ReactionCode | null;
  };
  comments: null | {
    page: number;
    pages: number;
    total: number;
    items: {
      id: number;
      character: string;
      body: string;
      createdAt: string;
      mine: boolean;
    }[];
  };
  poll: null | {
    options: { id: number; label: string }[];
    closesAt: string | null;
    closed: boolean;
    requirements: {
      minAccountAgeDays: number;
      minResets: number;
      minOnlineHours: number;
      accountCreatedBefore: string | null;
    };
    myVote: number | null;
    eligibility: Eligibility | null;
    results: null | {
      total: number;
      counts: { optionId: number; votes: number }[];
    };
  };
  viewer: null | {
    isAdmin: boolean;
    characters: { name: string; resets: number }[];
  };
};

/** Votación vista desde el admin: con IPs y votos sospechosos. */
export type AdminPoll = {
  newsId: number;
  closesAt: string | null;
  closed: boolean;
  total: number;
  annulled: number;
  counts: { optionId: number; label: string; votes: number }[];
  votes: {
    id: number;
    account: string;
    optionId: number;
    optionLabel: string;
    createdAt: string;
    webIp: string | null;
    gameIp: string | null;
    annulled: boolean;
    annulledBy: string | null;
    annulledAt: string | null;
    suspicious: boolean;
  }[];
};

/** Datos de la cuenta logueada que usan votos, comentarios y permisos. */
type AccountInfo = {
  createdAt: Date | null;
  isAdmin: boolean;
  onlineHours: number;
  gameIp: string | null;
  characters: { name: string; resets: number; masterResets: number }[];
};

type LoadedNews = News & {
  Poll: (NewsPoll & { Options: NewsPollOption[] }) | null;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

@Injectable()
export class NewsInteractionsService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------ lectura

  async get(
    newsId: number,
    account: string | null,
    commentsPage = 1,
  ): Promise<NewsInteractions> {
    const news = await this.loadNews(newsId);
    const info = account ? await this.loadAccount(account) : null;
    return this.state(news, account, info, commentsPage);
  }

  // ---------------------------------------------------------- escrituras

  async vote(
    newsId: number,
    account: string,
    optionId: number,
    webIp: string | undefined,
  ): Promise<NewsInteractions> {
    const news = await this.loadNews(newsId);
    const poll = news.Poll;
    if (news.Category !== 'votacion' || !poll) {
      throw new NotFoundException('Esta noticia no es una votación');
    }
    if (isPollClosed(poll.ClosesAt, new Date())) {
      throw new BadRequestException('La votación está cerrada');
    }
    if (!poll.Options.some((o) => o.Id === optionId)) {
      throw new BadRequestException('Opción inválida');
    }
    const info = await this.loadAccount(account);
    const eligibility = this.eligibility(news, info);
    if (!eligibility.ok) throw new ForbiddenException(eligibility.reason);

    const gameIp =
      info.gameIp && !webClientIps().includes(info.gameIp.trim())
        ? info.gameIp.trim().slice(0, 15)
        : null;
    try {
      await this.prisma.newsPollVote.create({
        data: {
          NewsId: newsId,
          OptionId: optionId,
          Account: account.slice(0, 10),
          CreatedAt: new Date(),
          WebIp: webIp?.slice(0, 45) ?? null,
          GameIp: gameIp,
        },
      });
    } catch (error) {
      // UX_NewsPollVote_NewsId_Account: un voto por cuenta, aun con requests simultáneas
      if ((error as { code?: unknown }).code === 'P2002') {
        throw new ConflictException('Ya votaste en esta votación');
      }
      throw error;
    }
    return this.state(news, account, info, 1);
  }

  async react(
    newsId: number,
    account: string,
    reaction: ReactionCode | null,
  ): Promise<NewsInteractions> {
    const news = await this.loadNews(newsId);
    if (!news.AllowReactions) {
      throw new ForbiddenException(
        'Las reacciones están desactivadas en esta noticia',
      );
    }
    const key = { NewsId: newsId, Account: account.slice(0, 10) };
    if (reaction === null) {
      await this.prisma.newsReaction.deleteMany({ where: key });
    } else {
      await this.prisma.newsReaction.upsert({
        where: { NewsId_Account: key },
        create: { ...key, Reaction: reaction, CreatedAt: new Date() },
        update: { Reaction: reaction, CreatedAt: new Date() },
      });
    }
    return this.get(newsId, account);
  }

  async comment(
    newsId: number,
    account: string,
    body: string,
    character: string,
  ): Promise<NewsInteractions> {
    const news = await this.loadNews(newsId);
    if (!news.AllowComments) {
      throw new ForbiddenException(
        'Los comentarios están desactivados en esta noticia',
      );
    }
    const text = body.trim();
    if (!text || text.length > 500) {
      throw new BadRequestException(
        'El comentario debe tener entre 1 y 500 caracteres',
      );
    }
    const info = await this.loadAccount(account);
    const signer = info.characters.find((c) => same(c.name, character));
    if (!signer) {
      throw new BadRequestException('Elegí un personaje de tu cuenta');
    }

    const now = new Date();
    const last = await this.prisma.newsComment.findFirst({
      where: { Account: account },
      orderBy: { CreatedAt: 'desc' },
      select: { CreatedAt: true },
    });
    if (
      last &&
      now.getTime() - last.CreatedAt.getTime() < COMMENT_COOLDOWN_MS
    ) {
      throw new HttpException(
        'Esperá unos segundos antes de volver a comentar',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.prisma.newsComment.create({
      data: {
        NewsId: newsId,
        Account: account.slice(0, 10),
        CharacterName: signer.name,
        Body: text,
        CreatedAt: now,
      },
    });
    // Se muestra la última página, donde quedó el comentario nuevo
    const total = await this.prisma.newsComment.count({
      where: { NewsId: newsId, DeletedAt: null },
    });
    return this.state(
      news,
      account,
      info,
      Math.max(1, Math.ceil(total / COMMENTS_PER_PAGE)),
    );
  }

  /** El autor borra el suyo; un admin cualquiera (queda auditado). */
  async deleteComment(
    newsId: number,
    account: string,
    commentId: number,
    ip?: string,
  ): Promise<NewsInteractions> {
    const news = await this.loadNews(newsId);
    const comment = await this.prisma.newsComment.findFirst({
      where: { Id: commentId, NewsId: newsId, DeletedAt: null },
    });
    if (!comment) throw new NotFoundException('Comentario no encontrado');

    const info = await this.loadAccount(account);
    const own = same(comment.Account, account);
    if (!own && !info.isAdmin) {
      throw new ForbiddenException('No podés borrar este comentario');
    }
    await this.prisma.newsComment.update({
      where: { Id: commentId },
      data: { DeletedAt: new Date(), DeletedBy: account.slice(0, 10) },
    });
    if (!own) {
      await writeAdminAudit(
        this.prisma,
        { username: account, ip },
        {
          action: 'news.comment.delete',
          targetType: 'news',
          target: `#${newsId} comentario ${commentId}`,
          details: { author: comment.Account, body: comment.Body },
        },
      );
    }
    return this.state(news, account, info, 1);
  }

  // -------------------------------------------------------------- admin

  async adminPoll(newsId: number): Promise<AdminPoll> {
    const poll = await this.prisma.newsPoll.findUnique({
      where: { NewsId: newsId },
      include: {
        Options: { orderBy: { Position: 'asc' } },
        Votes: { orderBy: { Id: 'asc' } },
      },
    });
    if (!poll) throw new NotFoundException('Votación no encontrada');

    const labels = new Map(poll.Options.map((o) => [o.Id, o.Label]));
    const suspicious = suspiciousVoteIds(
      poll.Votes.map((v) => ({ id: v.Id, webIp: v.WebIp, gameIp: v.GameIp })),
    );
    const result = tally(
      poll.Options.map((o) => o.Id),
      poll.Votes.map((v) => ({ optionId: v.OptionId, annulled: v.Annulled })),
    );
    return {
      newsId,
      closesAt: poll.ClosesAt?.toISOString() ?? null,
      closed: isPollClosed(poll.ClosesAt, new Date()),
      total: result.total,
      annulled: poll.Votes.filter((v) => v.Annulled).length,
      counts: result.counts.map((c) => ({
        ...c,
        label: labels.get(c.optionId) ?? '',
      })),
      votes: poll.Votes.map((v) => ({
        id: v.Id,
        account: v.Account,
        optionId: v.OptionId,
        optionLabel: labels.get(v.OptionId) ?? '',
        createdAt: v.CreatedAt.toISOString(),
        webIp: v.WebIp,
        gameIp: v.GameIp,
        annulled: v.Annulled,
        annulledBy: v.AnnulledBy,
        annulledAt: v.AnnulledAt?.toISOString() ?? null,
        suspicious: suspicious.has(v.Id),
      })),
    };
  }

  /** Un voto anulado no cuenta, y la cuenta no puede volver a votar. */
  async setAnnulled(
    actor: AdminActor,
    newsId: number,
    voteId: number,
    annulled: boolean,
  ): Promise<AdminPoll> {
    const vote = await this.prisma.newsPollVote.findFirst({
      where: { Id: voteId, NewsId: newsId },
    });
    if (!vote) throw new NotFoundException('Voto no encontrado');
    await this.prisma.newsPollVote.update({
      where: { Id: voteId },
      data: annulled
        ? {
            Annulled: true,
            AnnulledBy: actor.username.slice(0, 10),
            AnnulledAt: new Date(),
          }
        : { Annulled: false, AnnulledBy: null, AnnulledAt: null },
    });
    await writeAdminAudit(this.prisma, actor, {
      action: annulled ? 'news.poll.annul' : 'news.poll.restore',
      targetType: 'news',
      target: `#${newsId} voto ${voteId}`,
      details: { account: vote.Account, optionId: vote.OptionId },
    });
    return this.adminPoll(newsId);
  }

  async closePoll(actor: AdminActor, newsId: number): Promise<AdminPoll> {
    await this.adminPoll(newsId); // 404 si no es una votación
    await this.prisma.newsPoll.update({
      where: { NewsId: newsId },
      data: { ClosesAt: new Date() },
    });
    await writeAdminAudit(this.prisma, actor, {
      action: 'news.poll.close',
      targetType: 'news',
      target: `#${newsId}`,
    });
    return this.adminPoll(newsId);
  }

  // ------------------------------------------------------------ helpers

  /** Solo noticias publicadas y con fecha cumplida (igual que la web). */
  private async loadNews(newsId: number): Promise<LoadedNews> {
    const news = await this.prisma.news.findFirst({
      where: { Id: newsId, Published: true, PublishedAt: { lte: new Date() } },
      include: {
        Poll: { include: { Options: { orderBy: { Position: 'asc' } } } },
      },
    });
    if (!news) throw new NotFoundException('Noticia no encontrada');
    return news;
  }

  private async loadAccount(account: string): Promise<AccountInfo> {
    const [member, stat, characters] = await Promise.all([
      this.prisma.mEMB_INFO.findFirst({
        where: { memb___id: account },
        select: { appl_days: true, ctl1_code: true },
      }),
      this.prisma.mEMB_STAT.findUnique({
        where: { memb___id: account },
        select: { OnlineHours: true, IP: true },
      }),
      this.prisma.character.findMany({
        where: { AccountID: account },
        select: { Name: true, ResetCount: true, MasterResetCount: true },
      }),
    ]);
    return {
      createdAt: member?.appl_days ?? null,
      isAdmin: !!member && ADMIN_CONTROL_CODES.includes(member.ctl1_code),
      onlineHours: stat?.OnlineHours ?? 0,
      gameIp: stat?.IP ?? null,
      characters: characters.map((c) => ({
        name: c.Name,
        resets: c.ResetCount,
        masterResets: c.MasterResetCount,
      })),
    };
  }

  private eligibility(news: LoadedNews, info: AccountInfo): Eligibility {
    const poll = news.Poll!;
    return checkEligibility(
      {
        minAccountAgeDays: poll.MinAccountAgeDays,
        minResets: poll.MinResets,
        minOnlineHours: poll.MinOnlineHours,
      },
      news.PublishedAt ?? news.CreatedAt,
      {
        createdAt: info.createdAt,
        onlineHours: info.onlineHours,
        bestResets: Math.max(0, ...info.characters.map((c) => c.resets)),
        hasMasterReset: info.characters.some((c) => c.masterResets > 0),
      },
    );
  }

  private async state(
    news: LoadedNews,
    account: string | null,
    info: AccountInfo | null,
    commentsPage: number,
  ): Promise<NewsInteractions> {
    const [reactions, comments, poll, viewer] = await Promise.all([
      news.AllowReactions ? this.reactionsState(news.Id, account) : null,
      news.AllowComments
        ? this.commentsState(news.Id, account, commentsPage)
        : null,
      news.Category === 'votacion' && news.Poll
        ? this.pollState(news, account, info)
        : null,
      account && info ? this.viewerState(account, info) : null,
    ]);
    return { newsId: news.Id, reactions, comments, poll, viewer };
  }

  private async reactionsState(newsId: number, account: string | null) {
    const [groups, mine] = await Promise.all([
      this.prisma.newsReaction.groupBy({
        by: ['Reaction'],
        where: { NewsId: newsId },
        _count: { _all: true },
      }),
      account
        ? this.prisma.newsReaction.findUnique({
            where: { NewsId_Account: { NewsId: newsId, Account: account } },
            select: { Reaction: true },
          })
        : null,
    ]);
    const counts = Object.fromEntries(REACTIONS.map((r) => [r, 0])) as Record<
      ReactionCode,
      number
    >;
    for (const group of groups) {
      if (group.Reaction in counts) {
        counts[group.Reaction as ReactionCode] = group._count._all;
      }
    }
    const own = mine?.Reaction;
    return {
      counts,
      mine: own && own in counts ? (own as ReactionCode) : null,
    };
  }

  private async commentsState(
    newsId: number,
    account: string | null,
    requestedPage: number,
  ) {
    const where = { NewsId: newsId, DeletedAt: null };
    const total = await this.prisma.newsComment.count({ where });
    const pages = Math.max(1, Math.ceil(total / COMMENTS_PER_PAGE));
    const page = Math.min(Math.max(1, requestedPage), pages);
    const rows = await this.prisma.newsComment.findMany({
      where,
      orderBy: { Id: 'asc' },
      skip: (page - 1) * COMMENTS_PER_PAGE,
      take: COMMENTS_PER_PAGE,
      select: {
        Id: true,
        Account: true,
        CharacterName: true,
        Body: true,
        CreatedAt: true,
      },
    });
    return {
      page,
      pages,
      total,
      // La cuenta (login) nunca sale: solo el personaje que firma
      items: rows.map((c) => ({
        id: c.Id,
        character: c.CharacterName,
        body: c.Body,
        createdAt: c.CreatedAt.toISOString(),
        mine: !!account && same(c.Account, account),
      })),
    };
  }

  private async pollState(
    news: LoadedNews,
    account: string | null,
    info: AccountInfo | null,
  ): Promise<NonNullable<NewsInteractions['poll']>> {
    const poll = news.Poll!;
    // Sin IPs: solo lo necesario para contar y encontrar el voto propio
    const votes = await this.prisma.newsPollVote.findMany({
      where: { NewsId: news.Id },
      select: { Account: true, OptionId: true, Annulled: true },
    });
    const mine = account
      ? votes.find((v) => same(v.Account, account))
      : undefined;
    const closed = isPollClosed(poll.ClosesAt, new Date());
    const optionIds = poll.Options.map((o) => o.Id);
    const publishedAt = news.PublishedAt ?? news.CreatedAt;
    return {
      options: poll.Options.map((o) => ({ id: o.Id, label: o.Label })),
      closesAt: poll.ClosesAt?.toISOString() ?? null,
      closed,
      requirements: {
        minAccountAgeDays: poll.MinAccountAgeDays,
        minResets: poll.MinResets,
        minOnlineHours: poll.MinOnlineHours,
        accountCreatedBefore:
          poll.MinAccountAgeDays > 0
            ? accountCutoff(publishedAt, poll.MinAccountAgeDays).toISOString()
            : null,
      },
      myVote: mine?.OptionId ?? null,
      eligibility: info ? this.eligibility(news, info) : null,
      results:
        mine || closed
          ? tally(
              optionIds,
              votes.map((v) => ({
                optionId: v.OptionId,
                annulled: v.Annulled,
              })),
            )
          : null,
    };
  }

  /** Personajes para firmar: el GM de la cuenta primero, después por resets. */
  private async viewerState(account: string, info: AccountInfo) {
    const gm = (await loadStaffNames()).get(account.toLowerCase());
    const characters = [...info.characters]
      .sort((a, b) => {
        const aGm = !!gm && same(a.name, gm);
        const bGm = !!gm && same(b.name, gm);
        if (aGm !== bGm) return aGm ? -1 : 1;
        return b.resets - a.resets;
      })
      .map((c) => ({ name: c.name, resets: c.resets }));
    return { isAdmin: info.isAdmin, characters };
  }
}
