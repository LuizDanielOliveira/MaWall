import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type MarketingCampaign } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  MarketingAiService,
  readMarketingCreative,
} from './marketing-ai.service';
import {
  MarketingContextService,
  marketingScope,
  type MarketingScope,
} from './marketing-context.service';
import type {
  CreateMarketingCampaignDto,
  MarketingCampaignQueryDto,
  UpdateMarketingCampaignDto,
} from './marketing.dto';
import {
  buildMarketingKit,
  compatibleCouponWindow,
  couponForMarketing,
  eligibleMarketingCoupon,
  english,
  marketingFactsHash,
  marketingPlan,
  validateMarketingWindow,
} from './marketing.rules';
import type {
  MarketingCampaignView,
  MarketingContext,
  MarketingPlan,
  MarketingProduct,
} from './marketing.types';

const snapshotSchema = z
  .object({
    id: z.string(),
    categoryId: z.string().nullable(),
    type: z.enum(['SIMPLE', 'COMBO', 'SERVICE']),
    name: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    priceCents: z.number().int().nonnegative(),
    priceFromCents: z.number().int().nonnegative(),
    priceLabel: z.string(),
    available: z.boolean(),
    hasModifiers: z.boolean(),
  })
  .strict();
type LoadedContext = Awaited<ReturnType<MarketingContextService['load']>>;

@Injectable()
export class MarketingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contexts: MarketingContextService,
    private readonly ai: MarketingAiService,
    private readonly audit: AuditLogService,
  ) {}

  async context(user: JwtPayload): Promise<MarketingContext> {
    const scope = marketingScope(user);
    const [{ context }, ai] = await Promise.all([
      this.contexts.load(scope),
      this.ai.availability(scope),
    ]);
    return { ...context, ai };
  }

  async list(user: JwtPayload, query: MarketingCampaignQueryDto) {
    const scope = marketingScope(user);
    const limit = query.limit ?? 30;
    const cursor = query.cursor
      ? await this.require(scope, query.cursor)
      : null;
    const [rows, loaded] = await Promise.all([
      this.prisma.marketingCampaign.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      }),
      this.contexts.load(scope),
    ]);
    return {
      items: await Promise.all(
        rows.slice(0, limit).map((row) => this.view(scope, row, loaded)),
      ),
      nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    };
  }

  async findOne(user: JwtPayload, id: string): Promise<MarketingCampaignView> {
    const scope = marketingScope(user);
    const [row, loaded] = await Promise.all([
      this.require(scope, id),
      this.contexts.load(scope),
    ]);
    return this.view(scope, row, loaded);
  }

  async create(
    user: JwtPayload,
    dto: CreateMarketingCampaignDto,
  ): Promise<MarketingCampaignView> {
    const scope = marketingScope(user);
    const now = new Date();
    const plan = marketingPlan(dto, null, now);
    const loaded = await this.contexts.load(scope, now);
    const product = this.selectProduct(loaded.context, plan);
    const coupon = await this.selectedCoupon(scope, plan, loaded, true, now);
    this.validateProduct(plan, product);
    // The HTTP idempotency kernel supplies the ambient transaction. Serialize
    // creations for this branch so the bounded campaign count cannot race.
    await this.prisma.$queryRaw(
      Prisma.sql`SELECT "id" FROM "Branch" WHERE "tenantId" = ${scope.tenantId} AND "id" = ${scope.branchId} FOR UPDATE`,
    );
    const count = await this.prisma.marketingCampaign.count({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
    });
    if (count >= 1000)
      throw new BadRequestException({
        code: 'MARKETING_CAMPAIGN_LIMIT',
        message: 'Esta filial atingiu o limite de campanhas salvas.',
      });
    const row = await this.prisma.marketingCampaign.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        ...plan,
        title: plan.title || product.name.slice(0, 100),
        publicToken: randomBytes(24).toString('hex'),
        productSnapshot: product,
        factsHash: marketingFactsHash(product, coupon, loaded.context.store),
        createdBy: user.sub,
      },
    });
    await this.record(user, row, 'marketing.campaign_created');
    return this.view(scope, row, loaded, now);
  }

  async update(
    user: JwtPayload,
    id: string,
    dto: UpdateMarketingCampaignDto,
  ): Promise<MarketingCampaignView> {
    const scope = marketingScope(user);
    const row = await this.require(scope, id);
    this.mutable(row, dto.version);
    const now = new Date();
    const plan = marketingPlan(dto, this.planOf(row), now);
    const loaded = await this.contexts.load(scope, now);
    const product = this.selectProduct(loaded.context, plan);
    const coupon = await this.selectedCoupon(scope, plan, loaded, true, now);
    this.validateProduct(plan, product);
    const changed = await this.prisma.marketingCampaign.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id,
        version: dto.version,
        status: { not: 'ARCHIVED' },
      },
      data: {
        ...plan,
        title: plan.title || product.name.slice(0, 100),
        status: 'DRAFT',
        approvedAt: null,
        publicToken: randomBytes(24).toString('hex'),
        version: { increment: 1 },
        aiHeadline: null,
        aiOpening: null,
        productSnapshot: product,
        factsHash: marketingFactsHash(product, coupon, loaded.context.store),
      },
    });
    this.assertChanged(changed.count);
    const updated = await this.require(scope, id);
    await this.record(user, updated, 'marketing.campaign_updated');
    return this.view(scope, updated, loaded, now);
  }

  async ready(
    user: JwtPayload,
    id: string,
    version: number,
  ): Promise<MarketingCampaignView> {
    const scope = marketingScope(user);
    const row = await this.require(scope, id);
    this.mutable(row, version);
    const now = new Date();
    const loaded = await this.contexts.load(scope, now);
    const plan = this.planOf(row);
    const product = this.selectProduct(loaded.context, plan);
    const coupon = await this.selectedCoupon(scope, plan, loaded, false, now);
    if (
      marketingFactsHash(product, coupon, loaded.context.store) !==
      row.factsHash
    )
      throw new ConflictException({
        code: 'MARKETING_FACTS_CHANGED',
        message:
          'O catálogo ou cupom mudou. Revise e salve o rascunho antes de marcar como pronto.',
      });
    const issues = this.blockers(plan, product, coupon, loaded.context, now);
    this.validateProduct(plan, product);
    if (issues.length)
      throw new BadRequestException({
        code: 'MARKETING_NOT_READY',
        message: issues.join(' '),
        issues,
      });
    if (row.status === 'READY') return this.view(scope, row, loaded, now);
    const changed = await this.prisma.marketingCampaign.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id,
        version,
        status: { not: 'ARCHIVED' },
      },
      data: {
        status: 'READY',
        approvedAt: now,
        publicToken: randomBytes(24).toString('hex'),
        version: { increment: 1 },
        productSnapshot: product,
        factsHash: marketingFactsHash(product, coupon, loaded.context.store),
      },
    });
    this.assertChanged(changed.count);
    const updated = await this.require(scope, id);
    await this.record(user, updated, 'marketing.campaign_ready');
    return this.view(scope, updated, loaded, now);
  }

  async archive(
    user: JwtPayload,
    id: string,
    version: number,
  ): Promise<MarketingCampaignView> {
    const scope = marketingScope(user);
    const row = await this.require(scope, id);
    this.mutable(row, version);
    const changed = await this.prisma.marketingCampaign.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id,
        version,
        status: { not: 'ARCHIVED' },
      },
      data: { status: 'ARCHIVED', version: { increment: 1 } },
    });
    this.assertChanged(changed.count);
    const updated = await this.require(scope, id);
    await this.record(user, updated, 'marketing.campaign_archived');
    return this.view(scope, updated, await this.contexts.load(scope));
  }

  async refine(user: JwtPayload, id: string, version: number) {
    const scope = marketingScope(user);
    const row = await this.require(scope, id);
    this.mutable(row, version);
    const loaded = await this.contexts.load(scope);
    this.assertCouponRelease(this.planOf(row), loaded);
    const result = await this.ai.refine(
      scope,
      this.planOf(row),
      loaded.context.store.locale,
    );
    if (!result.creative)
      return {
        campaign: await this.findOne(user, id),
        ai: {
          status: 'unavailable' as const,
          reasonCode: result.reasonCode,
          message: this.aiMessage(result.reasonCode, loaded.context),
        },
      };
    const changed = await this.prisma.marketingCampaign.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id,
        version,
        status: { not: 'ARCHIVED' },
      },
      data: {
        aiHeadline: result.creative.headline,
        aiOpening: result.creative.opening,
        status: 'DRAFT',
        approvedAt: null,
        publicToken: randomBytes(24).toString('hex'),
        version: { increment: 1 },
      },
    });
    this.assertChanged(changed.count);
    const updated = await this.require(scope, id);
    await this.record(user, updated, 'marketing.campaign_refined');
    return {
      campaign: await this.view(scope, updated, loaded),
      ai: {
        status: 'refined' as const,
        message: english(loaded.context.store)
          ? 'Sinapse prepared an editorial suggestion. Review it before marking the draft ready. Catalog facts and coupon conditions were preserved.'
          : 'A Sinapse preparou uma sugestão editorial. Revise antes de marcar o rascunho como pronto. Os fatos do catálogo e as condições do cupom foram preservados.',
      },
    };
  }

  async results(user: JwtPayload, id: string) {
    const scope = marketingScope(user);
    const row = await this.require(scope, id);
    const groups = await this.prisma.publicOrderTicket.groupBy({
      by: ['status'],
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        marketingCampaignId: id,
      },
      _count: { _all: true },
      _sum: { totalCents: true },
    });
    const count = (status: string) =>
      groups.find((group) => group.status === status)?._count._all ?? 0;
    const value = (status?: string) =>
      groups
        .filter((group) => !status || group.status === status)
        .reduce((total, group) => total + (group._sum.totalCents ?? 0), 0);
    const associatedOrderValueCents = value();
    if (!Number.isSafeInteger(associatedOrderValueCents))
      throw new BadRequestException(
        'Janela de resultados excede o limite de cálculo.',
      );
    return {
      attribution: 'OBSERVATIONAL' as const,
      ordersCreated: groups.reduce((sum, group) => sum + group._count._all, 0),
      ordersAccepted: count('ACCEPTED'),
      ordersCancelled: count('CANCELLED'),
      ordersRejected: count('REJECTED'),
      ordersExpired: count('EXPIRED'),
      associatedOrderValueCents,
      acceptedOrderValueCents: value('ACCEPTED'),
      paidRevenueCents: null,
      incrementalRevenueCents: null,
      visits: null,
      conversionPercent: null,
      window: {
        startsAt: row.createdAt.toISOString(),
        endsAt: new Date().toISOString(),
      },
      note: 'Pedidos associados ao link, incluindo pedidos não concluídos e todas as revisões desta campanha. Aceite não comprova pagamento ou entrega. Sem conciliação de receita, medição de visitas ou prova de venda incremental.',
    };
  }

  private async require(
    scope: MarketingScope,
    id: string,
  ): Promise<MarketingCampaign> {
    const row = await this.prisma.marketingCampaign.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, id },
    });
    if (!row)
      throw new NotFoundException({
        code: 'MARKETING_CAMPAIGN_NOT_FOUND',
        message: 'Campanha não encontrada.',
      });
    return row;
  }

  private planOf(row: MarketingCampaign): MarketingPlan {
    return {
      title: row.title,
      objective: row.objective as MarketingPlan['objective'],
      productId: row.productId,
      couponId: row.couponId,
      channel: row.channel as MarketingPlan['channel'],
      tone: row.tone as MarketingPlan['tone'],
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      quantityLimit: row.quantityLimit,
      brief: row.brief,
    };
  }

  private selectProduct(
    context: MarketingContext,
    plan: MarketingPlan,
  ): MarketingProduct {
    const product = context.products.find(
      (candidate) => candidate.id === plan.productId,
    );
    if (!product)
      throw new BadRequestException({
        code: 'MARKETING_PRODUCT_UNAVAILABLE',
        message: 'Escolha um produto do cardápio desta filial.',
      });
    return product;
  }

  private validateProduct(plan: MarketingPlan, product: MarketingProduct) {
    if (plan.objective === 'combo' && product.type !== 'COMBO')
      throw new BadRequestException({
        code: 'MARKETING_COMBO_REQUIRED',
        message:
          'Escolha um combo já cadastrado. A divulgação não cria combos.',
      });
  }

  private async selectedCoupon(
    scope: MarketingScope,
    plan: MarketingPlan,
    loaded: LoadedContext,
    fillWindow: boolean,
    now: Date,
  ) {
    if (!plan.couponId) return null;
    this.assertCouponRelease(plan, loaded);
    const coupon =
      loaded.couponRows.find((candidate) => candidate.id === plan.couponId) ??
      (await this.prisma.coupon.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: plan.couponId,
        },
      }));
    if (!coupon || !eligibleMarketingCoupon(coupon, now))
      throw new BadRequestException({
        code: 'MARKETING_COUPON_UNAVAILABLE',
        message:
          'O cupom não está disponível para divulgação nesta filial. Configure um cupom comum válido.',
      });
    if (fillWindow) {
      plan.startsAt ??=
        coupon.startsAt && coupon.startsAt > now ? coupon.startsAt : null;
      plan.endsAt ??= coupon.endsAt;
      validateMarketingWindow(plan, now);
    }
    if (!compatibleCouponWindow(plan, coupon, now))
      throw new BadRequestException({
        code: 'MARKETING_COUPON_WINDOW',
        message: 'A janela da campanha deve estar dentro da validade do cupom.',
      });
    return couponForMarketing(coupon, loaded.context.store);
  }

  private assertCouponRelease(plan: MarketingPlan, loaded: LoadedContext) {
    if (
      (plan.couponId || plan.objective === 'promotion') &&
      loaded.couponsEnabled !== true
    )
      throw new BadRequestException({
        code: 'MARKETING_COUPON_DISABLED',
        message:
          'Cupons estão desativados na loja pública. Não é possível divulgar esse benefício.',
      });
  }

  private blockers(
    plan: MarketingPlan,
    product: MarketingProduct,
    coupon: MarketingCampaignView['coupon'],
    context: MarketingContext,
    now: Date,
  ): string[] {
    const en = english(context.store);
    return [
      !product.available
        ? en
          ? 'The product is unavailable.'
          : 'O produto está indisponível.'
        : null,
      !context.store.orderingEnabled || !context.store.publicUrl
        ? en
          ? 'Enable the public store and configure its link.'
          : 'Ative a loja pública e configure seu link.'
        : null,
      plan.endsAt && plan.endsAt <= now
        ? en
          ? 'The campaign has expired.'
          : 'A campanha está vencida.'
        : null,
      plan.objective === 'promotion' && !coupon
        ? en
          ? 'Choose a valid coupon in the coupon editor.'
          : 'Configure e escolha um cupom válido no editor de cupons.'
        : null,
      plan.objective === 'quiet_hours' && (!plan.startsAt || !plan.endsAt)
        ? en
          ? 'Set the start and end of the planned time window.'
          : 'Defina o início e o fim do horário planejado.'
        : null,
    ].filter((issue): issue is string => issue !== null);
  }

  private async view(
    scope: MarketingScope,
    row: MarketingCampaign,
    loaded: LoadedContext,
    now = new Date(),
  ): Promise<MarketingCampaignView> {
    const plan = this.planOf(row);
    const currentProduct = loaded.context.products.find(
      (product) => product.id === row.productId,
    );
    const product = currentProduct ?? {
      ...snapshotSchema.parse(row.productSnapshot),
      available: false,
    };
    const en = english(loaded.context.store);
    let coupon: MarketingCampaignView['coupon'] = null;
    let couponIssue = false;
    try {
      coupon = await this.selectedCoupon(scope, plan, loaded, false, now);
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      couponIssue = true;
    }
    const blockers = this.blockers(plan, product, coupon, loaded.context, now);
    if (couponIssue)
      blockers.push(
        en
          ? 'The selected coupon is no longer eligible. Review it before sharing.'
          : 'O cupom selecionado não está mais elegível. Revise antes de divulgar.',
      );
    const changed =
      marketingFactsHash(product, coupon, loaded.context.store) !==
      row.factsHash;
    const readyForUse =
      row.status === 'READY' &&
      row.approvedAt !== null &&
      !blockers.length &&
      !changed;
    const shareUrl = readyForUse
      ? this.shareUrl(loaded.context.store.publicUrl!, row.publicToken)
      : null;
    const creative = readMarketingCreative({
      headline: row.aiHeadline,
      opening: row.aiOpening,
    });
    return {
      ...plan,
      id: row.id,
      version: row.version,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      status: row.status as MarketingCampaignView['status'],
      startsAt: row.startsAt?.toISOString() ?? null,
      endsAt: row.endsAt?.toISOString() ?? null,
      product,
      coupon,
      readyForUse,
      shareUrl,
      kit: buildMarketingKit(
        plan,
        product,
        coupon,
        loaded.context.store,
        shareUrl,
        creative,
      ),
      warnings: [
        ...blockers,
        ...(changed
          ? [
              en
                ? 'Catalog or coupon facts changed. Review and save the draft before marking it ready again.'
                : 'O catálogo ou cupom mudou. Revise e salve o rascunho antes de marcar como pronto novamente.',
            ]
          : []),
        ...(creative
          ? [
              en
                ? 'AI wording is an unverified suggestion. Automatic checks cannot validate every claim; confirm wording, ingredients and conditions before use.'
                : 'O texto de IA é uma sugestão não verificada. Os filtros não validam toda afirmação; confira texto, ingredientes e condições antes de usar.',
            ]
          : []),
        ...loaded.context.limitations,
      ],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private shareUrl(base: string, token: string): string {
    const url = new URL(base);
    url.searchParams.set('mc', token);
    return url.href;
  }
  private mutable(row: MarketingCampaign, version: number) {
    if (row.status === 'ARCHIVED')
      throw new ConflictException({
        code: 'MARKETING_ARCHIVED',
        message: 'Esta campanha está arquivada.',
      });
    if (row.version !== version) this.assertChanged(0);
  }
  private assertChanged(count: number) {
    if (count !== 1)
      throw new ConflictException({
        code: 'MARKETING_VERSION_CONFLICT',
        message: 'A campanha mudou em outra sessão. Atualize antes de salvar.',
      });
  }
  private async record(
    user: JwtPayload,
    row: MarketingCampaign,
    action: string,
  ) {
    await this.audit.create({
      tenantId: row.tenantId,
      branchId: row.branchId,
      userId: user.sub,
      action,
      entity: 'MarketingCampaign',
      entityId: row.id,
      after: {
        status: row.status,
        version: row.version,
        objective: row.objective,
        productId: row.productId,
        couponId: row.couponId,
      },
    });
  }
  private aiMessage(code: string, context: MarketingContext): string {
    if (code === 'credit_exhausted')
      return english(context.store)
        ? 'The AI provider has no credit. Your base kit is preserved and remains usable.'
        : 'O provedor de IA está sem crédito. Seu kit base foi preservado e continua utilizável.';
    return english(context.store)
      ? 'AI refinement is unavailable. Your base kit is preserved; you can continue without AI.'
      : 'O refinamento com IA está indisponível. Seu kit base foi preservado; você pode continuar sem IA.';
  }
}
