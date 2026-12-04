import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminActor, writeAdminAudit } from '../../common/audit/admin-audit';
import type { Promotion } from '../../../generated/prisma/client.js';
import {
  BenefitSource,
  PromotionLike,
  PromotionType,
  VipMode,
  activePromotion,
  findOverlap,
  fromServerText,
  promotionStatus,
  resolveWelcome,
  toServerText,
  welcomeVip,
} from './benefit-rules';
import { serverNow } from './server-clock';
import {
  BenefitDto,
  CreatePromotionDto,
  UpdatePromotionDto,
} from './dto/benefits.dto';

const DISABLED: BenefitSource = {
  vipEnabled: false,
  vipMode: 'days',
  vipDays: null,
  vipUntil: null,
  bonusPoints: 0,
};

export type WelcomeGrant = { promotionId: number | null; days: number };

/**
 * Beneficios para jugadores: config fija de bienvenida, promos programadas y
 * registro de lo otorgado. El VIP de bienvenida lo aplica el registro (API);
 * los puntos y el VIP de actividad, triggers SQL (migración 4_player_benefits).
 * Hora oficial: GETDATE() del SQL Server (ver server-clock.ts).
 */
@Injectable()
export class BenefitsService {
  constructor(private readonly prisma: PrismaService) {}

  // --------------------------------------------------------------- lectura

  async overview() {
    const now = await serverNow(this.prisma);
    const [config, rows, counts] = await Promise.all([
      this.loadConfig(),
      this.prisma.promotion.findMany({ orderBy: { StartsAt: 'desc' } }),
      this.prisma.playerBenefitLog.groupBy({
        by: ['PromotionId'],
        where: { Kind: { in: ['welcome', 'activity'] } },
        _count: { _all: true },
      }),
    ]);
    const granted = new Map<number | null, number>(
      counts.map((c) => [c.PromotionId, c._count._all]),
    );
    const promos = rows.map((row) => this.toLike(row));
    const view = (row: Promotion) => ({
      ...this.sourceView(this.toLike(row)),
      id: row.Id,
      type: row.Type,
      name: row.Name,
      startsAt: toServerText(row.StartsAt),
      endsAt: toServerText(row.EndsAt),
      cancelled: row.Cancelled,
      status: promotionStatus(this.toLike(row), now),
      grantedAccounts: granted.get(row.Id) ?? 0,
      createdBy: row.CreatedBy,
      updatedBy: row.UpdatedBy,
    });
    const current = (type: PromotionType) => {
      const active = activePromotion(promos, type, now);
      const row = active && rows.find((r) => r.Id === active.id);
      return row ? view(row) : null;
    };

    return {
      serverNow: toServerText(now),
      current: { welcome: current('welcome'), activity: current('activity') },
      defaults: this.sourceView(config),
      promotions: rows.map(view),
    };
  }

  /** Lo que recibió una cuenta (para el detalle de cuenta del admin). */
  async logsFor(username: string) {
    const rows = await this.prisma.playerBenefitLog.findMany({
      where: { AccountId: username },
      orderBy: { CreatedAt: 'desc' },
      take: 50,
    });
    const ids = [
      ...new Set(rows.map((r) => r.PromotionId).filter((id) => id !== null)),
    ];
    const promos = ids.length
      ? await this.prisma.promotion.findMany({
          where: { Id: { in: ids } },
          select: { Id: true, Name: true },
        })
      : [];
    const names = new Map(promos.map((p) => [p.Id, p.Name]));
    return rows.map((r) => ({
      kind: r.Kind,
      promotionId: r.PromotionId,
      promotionName:
        r.PromotionId === null ? null : (names.get(r.PromotionId) ?? null),
      characterName: r.CharacterName,
      vipDays: r.VipDays,
      vipExpiresBefore: toServerText(r.VipExpiresBefore),
      vipExpiresAfter: toServerText(r.VipExpiresAfter),
      bonusPoints: r.BonusPoints,
      createdAt: toServerText(r.CreatedAt),
    }));
  }

  // --------------------------------------------------------------- registro

  /** VIP con el que se crea una cuenta nueva (config fija o promo de bienvenida). */
  async welcomeForRegistration(): Promise<{
    accountLevel: number;
    expiresAt: Date;
    grant: WelcomeGrant | null;
  }> {
    const now = await serverNow(this.prisma);
    const [config, rows] = await Promise.all([
      this.loadConfig(),
      this.prisma.promotion.findMany({
        where: {
          Type: 'welcome',
          Cancelled: false,
          StartsAt: { lte: now },
          EndsAt: { gt: now },
        },
      }),
    ]);
    const { source, promotionId } = resolveWelcome(
      now,
      config,
      rows.map((row) => this.toLike(row)),
    );
    const vip = welcomeVip(now, source);
    if (!vip) return { accountLevel: 0, expiresAt: now, grant: null };
    return {
      accountLevel: vip.level,
      expiresAt: vip.expiresAt,
      grant: { promotionId, days: vip.days },
    };
  }

  async logWelcome(username: string, grant: WelcomeGrant, expiresAt: Date) {
    await this.prisma.playerBenefitLog.create({
      data: {
        Kind: 'welcome',
        AccountId: username,
        PromotionId: grant.promotionId,
        VipDays: grant.days,
        VipExpiresAfter: expiresAt,
      },
    });
  }

  // ------------------------------------------------------------ config fija

  async updateDefaults(actor: AdminActor, dto: BenefitDto) {
    const now = await serverNow(this.prisma);
    const before = await this.loadConfig();
    const source = this.toSource(dto, now);
    const data = {
      ...this.sourceData(source),
      UpdatedAt: now,
      UpdatedBy: actor.username.slice(0, 10),
    };
    await this.prisma.newPlayerBenefits.upsert({
      where: { Id: 1 },
      create: { Id: 1, ...data },
      update: data,
    });
    await writeAdminAudit(this.prisma, actor, {
      action: 'benefits.default.update',
      targetType: 'benefits',
      target: 'bienvenida fija',
      details: { from: this.sourceView(before), to: this.sourceView(source) },
    });
    return { message: 'Configuración de bienvenida guardada.' };
  }

  // ----------------------------------------------------------------- promos

  async createPromotion(actor: AdminActor, dto: CreatePromotionDto) {
    const now = await serverNow(this.prisma);
    const candidate = this.validatePromotion(dto, now);
    if (candidate.endsAt.getTime() <= now.getTime()) {
      throw new BadRequestException('La fecha de fin ya pasó');
    }
    await this.assertNoOverlap(candidate);

    const row = await this.prisma.promotion.create({
      data: {
        ...this.promotionData(dto, candidate),
        CreatedAt: now,
        CreatedBy: actor.username.slice(0, 10),
        UpdatedAt: now,
      },
    });
    await this.audit(actor, 'promotion.create', row, {
      to: this.promoAudit(row),
    });
    return { message: `Promo "${row.Name}" creada.`, id: row.Id };
  }

  async updatePromotion(
    actor: AdminActor,
    id: number,
    dto: UpdatePromotionDto,
  ) {
    const now = await serverNow(this.prisma);
    const current = await this.findOrFail(id);
    const status = promotionStatus(this.toLike(current), now);
    if (status === 'terminada' || status === 'cancelada') {
      throw new BadRequestException(
        `La promo está ${status}: no se puede editar`,
      );
    }

    const candidate = this.validatePromotion(dto, now, id);
    if (status === 'vigente' && this.changesLocked(current, candidate)) {
      throw new BadRequestException(
        'La promo ya empezó: solo se puede cambiar el nombre y la fecha de fin',
      );
    }
    if (candidate.endsAt.getTime() <= now.getTime()) {
      throw new BadRequestException(
        'La fecha de fin ya pasó: para terminarla ahora, cancelala',
      );
    }
    await this.assertNoOverlap(candidate);

    const row = await this.prisma.promotion.update({
      where: { Id: id },
      data: {
        ...this.promotionData(dto, candidate),
        UpdatedAt: now,
        UpdatedBy: actor.username.slice(0, 10),
      },
    });
    await this.audit(actor, 'promotion.update', row, {
      from: this.promoAudit(current),
      to: this.promoAudit(row),
    });
    return { message: `Promo "${row.Name}" actualizada.` };
  }

  async cancelPromotion(actor: AdminActor, id: number) {
    const now = await serverNow(this.prisma);
    const current = await this.findOrFail(id);
    const status = promotionStatus(this.toLike(current), now);
    if (status === 'terminada' || status === 'cancelada') {
      throw new BadRequestException(`La promo ya está ${status}`);
    }
    const row = await this.prisma.promotion.update({
      where: { Id: id },
      data: {
        Cancelled: true,
        UpdatedAt: now,
        UpdatedBy: actor.username.slice(0, 10),
      },
    });
    await this.audit(actor, 'promotion.cancel', row, { status });
    return {
      message: `Promo "${row.Name}" cancelada. Lo ya otorgado se mantiene.`,
    };
  }

  async deletePromotion(actor: AdminActor, id: number) {
    const now = await serverNow(this.prisma);
    const current = await this.findOrFail(id);
    if (promotionStatus(this.toLike(current), now) !== 'programada') {
      throw new BadRequestException(
        'Solo se pueden borrar promos que no empezaron; si está vigente, cancelala',
      );
    }
    await this.prisma.promotion.delete({ where: { Id: id } });
    await this.audit(actor, 'promotion.delete', current, {
      promo: this.promoAudit(current),
    });
    return { message: `Promo "${current.Name}" borrada.` };
  }

  // ---------------------------------------------------------------- helpers

  private async findOrFail(id: number) {
    const row = await this.prisma.promotion.findUnique({ where: { Id: id } });
    if (!row) throw new NotFoundException('Promo no encontrada');
    return row;
  }

  private async loadConfig(): Promise<BenefitSource> {
    const row = await this.prisma.newPlayerBenefits.findUnique({
      where: { Id: 1 },
    });
    if (!row) return DISABLED;
    return {
      vipEnabled: row.VipEnabled,
      vipMode: row.VipMode as VipMode,
      vipDays: row.VipDays,
      vipUntil: row.VipUntil,
      bonusPoints: row.BonusPoints,
    };
  }

  /** Valida los datos de VIP/puntos y los normaliza (nulos lo que no aplica). */
  private toSource(dto: BenefitDto, now: Date): BenefitSource {
    if (!dto.vipEnabled) {
      return { ...DISABLED, bonusPoints: dto.bonusPoints };
    }
    if (dto.vipMode === 'days') {
      if (!dto.vipDays) {
        throw new BadRequestException('Indicá la cantidad de días de VIP');
      }
      return {
        vipEnabled: true,
        vipMode: 'days',
        vipDays: dto.vipDays,
        vipUntil: null,
        bonusPoints: dto.bonusPoints,
      };
    }
    if (!dto.vipUntil) {
      throw new BadRequestException('Indicá hasta qué fecha dura el VIP');
    }
    const until = fromServerText(dto.vipUntil);
    if (until.getTime() <= now.getTime()) {
      throw new BadRequestException('La fecha de fin del VIP ya pasó');
    }
    return {
      vipEnabled: true,
      vipMode: 'until',
      vipDays: null,
      vipUntil: until,
      bonusPoints: dto.bonusPoints,
    };
  }

  private validatePromotion(
    dto: CreatePromotionDto,
    now: Date,
    id?: number,
  ): PromotionLike {
    if (dto.type === 'activity') {
      if (!dto.vipEnabled || dto.vipMode !== 'days' || dto.bonusPoints > 0) {
        throw new BadRequestException(
          'Una promo de actividad da solo VIP por una cantidad de días (sin puntos)',
        );
      }
    } else if (!dto.vipEnabled && dto.bonusPoints <= 0) {
      throw new BadRequestException(
        'La promo no da ningún beneficio: activá el VIP o poné puntos',
      );
    }

    const startsAt = fromServerText(dto.startsAt);
    const endsAt = fromServerText(dto.endsAt);
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new BadRequestException(
        'La fecha de fin tiene que ser posterior a la de inicio',
      );
    }
    return {
      ...this.toSource(dto, now),
      id: id ?? 0,
      type: dto.type,
      startsAt,
      endsAt,
      cancelled: false,
    };
  }

  private async assertNoOverlap(candidate: PromotionLike) {
    const rows = await this.prisma.promotion.findMany({
      where: { Type: candidate.type, Cancelled: false },
    });
    const overlap = findOverlap(
      { ...candidate, id: candidate.id || undefined },
      rows.map((row) => this.toLike(row)),
    );
    if (overlap) {
      const name = rows.find((r) => r.Id === overlap.id)?.Name ?? '';
      throw new BadRequestException(
        `Se superpone con la promo "${name}" (${toServerText(overlap.startsAt)} a ${toServerText(overlap.endsAt)})`,
      );
    }
  }

  /** En una promo vigente solo pueden cambiar el nombre y la fecha de fin. */
  private changesLocked(current: Promotion, next: PromotionLike) {
    const cur = this.toLike(current);
    return (
      cur.type !== next.type ||
      cur.startsAt.getTime() !== next.startsAt.getTime() ||
      cur.vipEnabled !== next.vipEnabled ||
      (cur.vipEnabled &&
        (cur.vipMode !== next.vipMode ||
          cur.vipDays !== next.vipDays ||
          toServerText(cur.vipUntil) !== toServerText(next.vipUntil))) ||
      cur.bonusPoints !== next.bonusPoints
    );
  }

  private toLike(row: Promotion): PromotionLike {
    return {
      id: row.Id,
      type: row.Type as PromotionType,
      startsAt: row.StartsAt,
      endsAt: row.EndsAt,
      cancelled: row.Cancelled,
      vipEnabled: row.VipEnabled,
      vipMode: row.VipMode as VipMode,
      vipDays: row.VipDays,
      vipUntil: row.VipUntil,
      bonusPoints: row.BonusPoints,
    };
  }

  private sourceData(source: BenefitSource) {
    return {
      VipEnabled: source.vipEnabled,
      VipMode: source.vipMode,
      VipDays: source.vipDays,
      VipUntil: source.vipUntil,
      BonusPoints: source.bonusPoints,
    };
  }

  private promotionData(dto: CreatePromotionDto, candidate: PromotionLike) {
    return {
      ...this.sourceData(candidate),
      Type: candidate.type,
      Name: dto.name.trim(),
      StartsAt: candidate.startsAt,
      EndsAt: candidate.endsAt,
    };
  }

  private sourceView(source: BenefitSource) {
    return {
      vipEnabled: source.vipEnabled,
      vipMode: source.vipMode,
      vipDays: source.vipDays,
      vipUntil: toServerText(source.vipUntil),
      bonusPoints: source.bonusPoints,
    };
  }

  private promoAudit(row: Promotion) {
    return {
      ...this.sourceView(this.toLike(row)),
      type: row.Type,
      name: row.Name,
      startsAt: toServerText(row.StartsAt),
      endsAt: toServerText(row.EndsAt),
    };
  }

  private audit(
    actor: AdminActor,
    action: string,
    row: Promotion,
    details: Record<string, unknown>,
  ) {
    return writeAdminAudit(this.prisma, actor, {
      action,
      targetType: 'promotion',
      target: `#${row.Id} ${row.Name}`,
      details,
    });
  }
}
