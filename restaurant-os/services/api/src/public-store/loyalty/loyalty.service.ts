import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CouponType,
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  Prisma,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  RefundIntentOutcome,
  RefundIntentStatus,
} from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/auth.types';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { resolveReleaseCapabilitiesFrom } from '../../config/release-capabilities';
import { PrismaService } from '../../database/prisma.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import type {
  LoyaltySummary,
  LoyaltySummaryProvider,
} from '../customer/loyalty-summary.provider';
import { journeyStepOf } from '../public-order-tracking';
import { PublicMenuService } from '../public-menu.service';
import { sanitizePhone, sanitizeText } from '../sanitize';
import { normalizeImageUrlInput } from '../storefront-image-url';
import { storefrontEmojiProblem } from '../storefront-vitrine';
import type {
  CreateLoyaltyRewardDto,
  UpdateLoyaltyProgramDto,
  UpdateLoyaltyRewardDto,
} from './dto/loyalty-admin.dto';

/**
 * O CLUBE DE PONTOS — a economia inteira num arquivo, e cada regra com o
 * ataque que ela fecha (D7 rev / S-03, 29/09/2026).
 *
 * ===== QUANDO O PONTO NASCE =====
 *
 * No DESFECHO FELIZ, nunca no aceite. `journeyStepOf` tem de dizer `ENTREGUE`
 * (corrida entregue, retirada ou mesa concluida). Pontuar no aceite de um
 * pedido na porta, pago em dinheiro, com telefone livre no DTO e aceite
 * automatico 20/h, e uma maquina de cunhar pontos: 4 000 pontos/hora com uma
 * conta e um telefone falso por pedido. Aqui o ponto so existe depois que a
 * comida chegou — e ainda assim so com as tres travas abaixo.
 *
 *   1. O TELEFONE DO PEDIDO E O DA CONTA (`phonesMatch`). A conta so ganha
 *      pelo que pediu com o proprio numero verificado; o pedido com telefone
 *      inventado, mesmo vinculado a conta pelo Bearer, nao rende nada.
 *   2. MATURACAO. Pago ONLINE (Pix/cartao no link) o dinheiro e real e o ponto
 *      vale na hora; pago NA PORTA o ponto so conta 24 h depois (`availableAt`)
 *      — o tempo de a loja perceber a entrega no endereco errado ou o calote e
 *      cancelar/estornar. `pointsBalance` guarda o saldo TOTAL (inclusive o
 *      imaturo); o saldo DISPONIVEL e `pointsBalance - imaturos`, e e ele que o
 *      resgate confere e a tela mostra.
 *   3. TETO POR DIA POR CONTA (`maxPointsPerDay`, janela deslizante de 24 h),
 *      e a base e `subtotalCents - discountCents`: a taxa de entrega nunca
 *      pontua.
 *
 * ONDE O PONTO NASCE: `creditTerminalSuccess()` e o GANCHO para a transicao
 * que produz o ENTREGUE (`courier-link.service.ts#reportDelivered`,
 * `delivery.service.ts#settleDeliveryWithin` e o passe da retirada) — nao
 * ligado nesta onda, porque esses arquivos nao sao desta frente (handoff
 * documenta os pontos exatos). O que GARANTE o credito hoje e a VARREDURA
 * (`reconcile`, job `loyalty.reconcile`, cadencia do `payment.reconcile`):
 * ela acha os tickets vinculados a conta que chegaram ao ENTREGUE nos ultimos
 * dias e chama a MESMA funcao. Os dois caminhos sao idempotentes pelo indice
 * parcial `(accountId, kind, ticketId) WHERE ticketId IS NOT NULL` — a segunda
 * escrita perde no P2002 e nada e somado duas vezes.
 *
 * ===== QUANDO O PONTO MORRE =====
 *
 *   - `REVERSE`: a varredura le os `RefundIntent` que chegaram a
 *     `SUCCEEDED/REFUNDED` (so LEITURA da tabela do trilho congelado — nada em
 *     `payments/**` e tocado) e devolve o `EARN_ORDER` do ticket, ate o
 *     saldo que a conta ainda tem (o CHECK `>= 0` e a segunda rede).
 *   - `EXPIRE`: `pointsExpireMonths` (0 = nunca) SEM NENHUM GANHO no periodo
 *     zera o saldo — e a regra de "pontos expiram por inatividade", a que da
 *     para provar sem contabilidade FIFO por lancamento (o schema nao tem
 *     coluna de consumo por entrada, e esta congelado).
 *
 * ===== O RESGATE (S-03 (5)) =====
 *
 * Numa transacao: trava consultiva POR CONTA (`pg_advisory_xact_lock`), leitura
 * dos imaturos, `updateMany` CAS `pointsBalance >= custo + imaturos` com
 * `count === 1` obrigatorio, cupom FIXED de uso unico PRESO A CONTA
 * (`Coupon.storeCustomerAccountId`, recusado sem a sessao dela — S-13) e o
 * lancamento REDEEM. Dois resgates simultaneos: um passa no CAS, o outro le
 * `count: 0` e recebe 409. A mesma trava por conta e tomada no EARN, para o
 * saldo e os imaturos nunca serem lidos no meio de uma escrita.
 *
 * ===== ISOLAMENTO =====
 *
 * O clube e do TENANT (uma pessoa, um telefone, varias filiais). Conta,
 * programa, recompensa e razao entram pelo `TENANT_WIDE_ALLOWLIST` (D24), cada
 * consulta com `tenantId` literal E a chave de identidade que a prende a UMA
 * conta/UM programa (`id`, `accountId`, `enabled`...). Ticket, pedido, corrida,
 * estorno e cupom levam `tenantId` E `branchId`. As tres descobertas globais
 * das varreduras (ticket, estorno, programa) leem SO as chaves de escopo e
 * estao em `GLOBAL_SWEEP_ALLOWLIST`.
 */

export const LOYALTY_KIND = {
  EARN_ORDER: 'EARN_ORDER',
  EARN_REVIEW: 'EARN_REVIEW',
  REDEEM: 'REDEEM',
  EXPIRE: 'EXPIRE',
  ADJUST: 'ADJUST',
  REVERSE: 'REVERSE',
} as const;

/** Quanto tempo um ponto de pedido pago na porta leva para valer. */
export const ON_DELIVERY_MATURATION_MS = 24 * 60 * 60_000;
/** A janela deslizante do teto por dia. */
export const DAILY_CAP_WINDOW_MS = 24 * 60 * 60_000;
/** Ate quando a varredura procura ticket entregue ainda sem credito. */
export const EARN_SWEEP_HORIZON_MS = 7 * 24 * 60 * 60_000;
/** Ate quando a varredura procura estorno concluido ainda sem reversao. */
export const REVERSE_SWEEP_HORIZON_MS = 30 * 24 * 60 * 60_000;
/** Validade do cupom que o resgate produz. */
export const REWARD_COUPON_VALIDITY_MS = 30 * 24 * 60 * 60_000;
/** Contas por tenant por passada da expiracao (a proxima passada continua). */
const EXPIRE_BATCH = 200;
/** Codigo do cupom: prefixo + 8 de um alfabeto sem 0/O/1/I. */
const COUPON_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type LoyaltyProgramRow = {
  id: string;
  tenantId: string;
  enabled: boolean;
  name: string;
  pointsPerReal: number;
  ratingBonusPoints: number;
  maxPointsPerDay: number;
  levels: Prisma.JsonValue;
  pointsExpireMonths: number;
};

export type LoyaltyLevel = { name: string; minPoints: number };

export type LoyaltyRewardView = {
  id: string;
  name: string;
  emoji: string | null;
  imageUrl: string | null;
  costPoints: number;
  productId: string;
  active: boolean;
  sortOrder: number;
};

export type LoyaltyProgramView = {
  enabled: boolean;
  name: string;
  pointsPerReal: number;
  ratingBonusPoints: number;
  maxPointsPerDay: number;
  levels: LoyaltyLevel[];
  pointsExpireMonths: number;
  /** A pre-condicao do `enabled` (§2.8): login do cliente resolvido. */
  customerLoginResolved: boolean;
  rewards: LoyaltyRewardView[];
};

export type RedeemResult = {
  couponCode: string;
  /** ISO. */
  expiresAt: string;
  costPoints: number;
  /** Saldo DISPONIVEL depois do resgate. */
  remainingPoints: number;
};

export type LoyaltyReconcileResult = {
  earnBranches: number;
  earned: number;
  reverseBranches: number;
  reversed: number;
  expireTenants: number;
  expired: number;
  failed: number;
};

const PROGRAM_SELECT = {
  id: true,
  tenantId: true,
  enabled: true,
  name: true,
  pointsPerReal: true,
  ratingBonusPoints: true,
  maxPointsPerDay: true,
  levels: true,
  pointsExpireMonths: true,
} as const;

const REWARD_SELECT = {
  id: true,
  name: true,
  emoji: true,
  imageUrl: true,
  costPoints: true,
  productId: true,
  active: true,
  sortOrder: true,
} as const;

/**
 * O telefone do pedido (digitos, `sanitizePhone`) e o da conta (`+55...`)
 * sao a MESMA linha? Compara os digitos nacionais: `+5511987654321` casa com
 * `11987654321`, `(11) 98765-4321` e `5511987654321`; fixo, curto ou outro
 * numero nao casam.
 */
export function phonesMatch(
  ticketPhone: string | null | undefined,
  accountPhoneE164: string | null | undefined,
): boolean {
  if (!ticketPhone || !accountPhoneE164) return false;
  const doPedido = sanitizePhone(ticketPhone);
  const daConta = sanitizePhone(accountPhoneE164);
  return doPedido !== null && daConta !== null && doPedido === daConta;
}

/** `floor((subtotal - desconto) / R$ 1) * pontosPorReal`; nunca a taxa. */
export function pointsForOrder(
  subtotalCents: number,
  discountCents: number,
  pointsPerReal: number,
): number {
  const base = Math.max(0, subtotalCents - discountCents);
  return Math.floor(base / 100) * Math.max(0, pointsPerReal);
}

/** Pago no link vale agora; pago na porta amadurece em 24 h. */
export function availableAtFor(
  paymentIntent: PublicOrderPaymentIntent,
  now: Date,
): Date {
  return paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE ||
    paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE
    ? now
    : new Date(now.getTime() + ON_DELIVERY_MATURATION_MS);
}

/** `levels` como o admin gravou: lista ascendente por `minPoints`. */
export function parseLevels(value: Prisma.JsonValue): LoyaltyLevel[] {
  if (!Array.isArray(value)) return [];
  const niveis = value.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const { name, minPoints } = item as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) return [];
    if (!Number.isSafeInteger(minPoints) || Number(minPoints) < 0) return [];
    return [{ name: name.trim().slice(0, 16), minPoints: Number(minPoints) }];
  });
  return niveis.sort((a, b) => a.minPoints - b.minPoints).slice(0, 5);
}

export function levelFor(
  levels: LoyaltyLevel[],
  points: number,
): string | null {
  let atual: string | null = null;
  for (const nivel of levels) {
    if (points >= nivel.minPoints) atual = nivel.name;
  }
  return atual;
}

function couponCode(): string {
  const bytes = randomBytes(8);
  let out = 'CLUBE-';
  for (let i = 0; i < 8; i += 1) {
    out += COUPON_ALPHABET[bytes[i] % COUPON_ALPHABET.length];
  }
  return out;
}

function lockKey(tenantId: string, accountId: string): string {
  return `loyalty-account:${tenantId}:${accountId}`;
}

type Tx = Prisma.TransactionClient;
type CreditInput = {
  tenantId: string;
  branchId: string;
  accountId: string;
  kind: 'EARN_ORDER' | 'EARN_REVIEW';
  points: number;
  maxPointsPerDay: number;
  availableAt: Date;
  ticketId: string;
  reviewId: string | null;
  now: Date;
};

@Injectable()
export class LoyaltyService implements LoyaltySummaryProvider {
  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional()
    private readonly menu: PublicMenuService = new PublicMenuService(prisma),
  ) {}

  /* ------------------------------ programa ------------------------------ */

  /** O programa LIGADO do tenant, ou `null` (desligado ou inexistente). */
  async enabledProgram(tenantId: string): Promise<LoyaltyProgramRow | null> {
    return this.prisma.loyaltyProgram.findFirst({
      where: { tenantId, enabled: true },
      select: PROGRAM_SELECT,
    });
  }

  /* ------------------------------- ganho -------------------------------- */

  /**
   * O GANCHO da transicao terminal: credita o ticket se — e so se — ele esta
   * no ENTREGUE, vinculado a uma conta cujo telefone e o do pedido. Seguro de
   * chamar quantas vezes for (indice parcial). Devolve os pontos creditados
   * (0 quando nada a fazer).
   */
  async creditTerminalSuccess(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
    now?: Date;
  }): Promise<number> {
    const now = input.now ?? new Date();
    const program = await this.enabledProgram(input.tenantId);
    if (!program) return 0;

    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        id: input.ticketId,
      },
      select: TICKET_SELECT,
    });
    if (!ticket?.storeCustomerAccountId || !ticket.orderId) return 0;

    const order = await this.prisma.order.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        id: ticket.orderId,
      },
      select: { id: true, status: true },
    });
    const delivery =
      ticket.channel === OrderChannel.DELIVERY
        ? await this.prisma.deliveryOrder.findFirst({
            where: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              orderId: ticket.orderId,
            },
            select: { orderId: true, status: true },
          })
        : null;
    if (!isTerminalSuccess(ticket, order, delivery)) return 0;

    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, id: ticket.storeCustomerAccountId },
      select: { id: true, phoneE164: true, erasedAt: true },
    });
    if (!account) return 0;
    return this.earnForTicket(program, ticket, account, now);
  }

  /**
   * O credito em si — as tres travas e a escrita idempotente. Recebe o ticket
   * JA provado terminal por quem chamou.
   */
  private async earnForTicket(
    program: LoyaltyProgramRow,
    ticket: TicketRow,
    account: { id: string; phoneE164: string; erasedAt: Date | null },
    now: Date,
  ): Promise<number> {
    if (account.erasedAt) return 0;
    if (!phonesMatch(ticket.customerPhone, account.phoneE164)) return 0;

    const bruto = pointsForOrder(
      ticket.subtotalCents,
      ticket.discountCents,
      program.pointsPerReal,
    );
    if (bruto <= 0) return 0;

    return this.creditWithinLock({
      tenantId: ticket.tenantId,
      branchId: ticket.branchId,
      accountId: account.id,
      kind: LOYALTY_KIND.EARN_ORDER,
      points: bruto,
      maxPointsPerDay: program.maxPointsPerDay,
      availableAt: availableAtFor(ticket.paymentIntent, now),
      ticketId: ticket.id,
      reviewId: null,
      now,
    });
  }

  /** Serialize review credit with account erasure before any review write. */
  async lockReviewAccount(
    tx: Tx,
    tenantId: string,
    accountId: string | null,
  ): Promise<string | null> {
    if (!accountId) return null;
    // Before the review/FK/aggregate writes: erase takes the account row first.
    await this.lockAccount(tx, tenantId, accountId);
    const rows = await tx.$queryRaw<
      Array<{ id: string; erasedAt: Date | null }>
    >`
      SELECT "id", "erasedAt" FROM "StoreCustomerAccount"
      WHERE "tenantId" = ${tenantId} AND "id" = ${accountId} FOR UPDATE`;
    return rows[0]?.erasedAt === null ? rows[0].id : null;
  }

  /** Bonus for a new review; a supplied transaction owns the entire receipt. */
  async creditReviewBonus(
    input: {
      tenantId: string;
      branchId: string;
      ticketId: string;
      reviewId: string;
      accountId: string | null;
      customerPhone: string;
      now?: Date;
    },
    tx?: Tx,
  ): Promise<number> {
    if (!input.accountId) return 0;
    const now = input.now ?? new Date();
    const db = tx ?? this.prisma;
    const program = tx
      ? await tx.loyaltyProgram.findFirst({
          where: { tenantId: input.tenantId, enabled: true },
          select: PROGRAM_SELECT,
        })
      : await this.enabledProgram(input.tenantId);
    if (!program || program.ratingBonusPoints <= 0) return 0;

    const account = await db.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, id: input.accountId },
      select: { id: true, phoneE164: true, erasedAt: true },
    });
    if (!account || account.erasedAt) return 0;
    if (!phonesMatch(input.customerPhone, account.phoneE164)) return 0;

    return this.creditWithinLock(
      {
        tenantId: input.tenantId,
        branchId: input.branchId,
        accountId: account.id,
        kind: LOYALTY_KIND.EARN_REVIEW,
        points: program.ratingBonusPoints,
        maxPointsPerDay: program.maxPointsPerDay,
        availableAt: now,
        ticketId: input.ticketId,
        reviewId: input.reviewId,
        now,
      },
      tx,
    );
  }

  /**
   * Trava por conta -> teto do dia -> lancamento + saldo na mesma transacao.
   * P2002 no indice parcial = ja creditado antes: devolve 0 sem erro.
   */
  private async creditWithinLock(input: CreditInput, tx?: Tx): Promise<number> {
    // Caller owns commit/rollback. In particular, never swallow a P2002 in an
    // aborted shared transaction or commit a ledger before its review exists.
    if (tx) return this.creditInTransaction(tx, input);
    try {
      return await this.prisma.$transaction((ownedTx) =>
        this.creditInTransaction(ownedTx, input),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 0;
      }
      throw error;
    }
  }

  private async creditInTransaction(
    tx: Tx,
    input: CreditInput,
  ): Promise<number> {
    await this.lockAccount(tx, input.tenantId, input.accountId);
    // Erasure may have committed while the caller waited for this lock.
    const active = await tx.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, id: input.accountId, erasedAt: null },
      select: { id: true },
    });
    if (!active) return 0;

    const noDia = await tx.loyaltyLedgerEntry.aggregate({
      where: {
        tenantId: input.tenantId,
        accountId: input.accountId,
        kind: { in: [LOYALTY_KIND.EARN_ORDER, LOYALTY_KIND.EARN_REVIEW] },
        createdAt: {
          gte: new Date(input.now.getTime() - DAILY_CAP_WINDOW_MS),
        },
      },
      _sum: { deltaPoints: true },
    });
    const jaGanhou = noDia._sum.deltaPoints ?? 0;
    const restante = Math.max(0, input.maxPointsPerDay - jaGanhou);
    const pontos = Math.min(input.points, restante);
    if (pontos <= 0) return 0;

    await tx.loyaltyLedgerEntry.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        accountId: input.accountId,
        deltaPoints: pontos,
        kind: input.kind,
        availableAt: input.availableAt,
        ticketId: input.ticketId,
        reviewId: input.reviewId,
        createdAt: input.now,
      },
      select: { id: true },
    });
    const saldo = await tx.storeCustomerAccount.updateMany({
      where: { tenantId: input.tenantId, id: input.accountId, erasedAt: null },
      data: { pointsBalance: { increment: pontos } },
    });
    if (saldo.count !== 1) {
      throw new Error('Conta do clube ausente ao creditar pontos');
    }
    return pontos;
  }

  private async lockAccount(tx: Tx, tenantId: string, accountId: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey(tenantId, accountId)}, 0)) IS NULL AS "locked"`;
  }

  /* ------------------------------- saldo -------------------------------- */

  /** Soma dos lancamentos que AINDA nao valem (`availableAt > now`). */
  private async immaturePoints(
    db: Tx | PrismaService,
    tenantId: string,
    accountId: string,
    now: Date,
  ): Promise<number> {
    const imaturos = await db.loyaltyLedgerEntry.aggregate({
      where: { tenantId, accountId, availableAt: { gt: now } },
      _sum: { deltaPoints: true },
    });
    return Math.max(0, imaturos._sum.deltaPoints ?? 0);
  }

  /** A tomada do `GET /me` (B2): saldo DISPONIVEL, nivel e proxima recompensa. */
  async summaryFor(input: {
    tenantId: string;
    accountId: string;
    now?: Date;
  }): Promise<LoyaltySummary | null> {
    const now = input.now ?? new Date();
    const program = await this.enabledProgram(input.tenantId);
    if (!program) return null;
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, id: input.accountId },
      select: { id: true, pointsBalance: true },
    });
    if (!account) return null;
    const imaturos = await this.immaturePoints(
      this.prisma,
      input.tenantId,
      input.accountId,
      now,
    );
    const points = Math.max(0, account.pointsBalance - imaturos);
    const rewards = await this.prisma.loyaltyReward.findMany({
      where: { tenantId: input.tenantId, active: true },
      orderBy: [{ costPoints: 'asc' }, { sortOrder: 'asc' }],
      select: { name: true, costPoints: true },
    });
    const proxima =
      rewards.find((reward) => reward.costPoints > points) ?? null;
    return {
      points,
      level: levelFor(parseLevels(program.levels), account.pointsBalance),
      nextReward: proxima
        ? { name: proxima.name, costPoints: proxima.costPoints }
        : null,
    };
  }

  /* ------------------------------ resgate ------------------------------- */

  /** Account-private rewards available in this branch, including saved receipts. */
  async catalogFor(
    store: {
      tenantId: string;
      branchId: string;
      brandId?: string | null;
      name?: string;
    },
    accountId: string,
    now = new Date(),
  ) {
    const program = await this.enabledProgram(store.tenantId);
    let summary = await this.summaryFor({
      tenantId: store.tenantId,
      accountId,
      now,
    });
    if (!summary) {
      const account = await this.prisma.storeCustomerAccount.findFirst({
        where: { tenantId: store.tenantId, id: accountId, erasedAt: null },
        select: { pointsBalance: true },
      });
      if (!account) return null;
      const immature = await this.immaturePoints(
        this.prisma,
        store.tenantId,
        accountId,
        now,
      );
      summary = {
        points: Math.max(0, account.pointsBalance - immature),
        level: null,
        nextReward: null,
      };
    }
    const candidates = program
      ? await this.prisma.loyaltyReward.findMany({
          where: { tenantId: store.tenantId, active: true },
          select: REWARD_SELECT,
          orderBy: [{ sortOrder: 'asc' }, { costPoints: 'asc' }],
          take: 100,
        })
      : [];
    // Use the same sellability as the public catalog: required options, hidden
    // categories and an invalid/paused builder must not consume points either.
    const products = candidates.length
      ? (await this.menu.build(store)).categories.flatMap(
          (category) => category.items,
        )
      : [];
    const couponEnabled = this.couponResolved();
    const byId = new Map(products.map((product) => [product.id, product]));
    const copyOf = await this.copiesInMenu(
      store,
      candidates
        .map((reward) => reward.productId)
        .filter((id) => !byId.has(id)),
      [...byId.keys()],
    );
    const rewards = candidates.flatMap((reward) => {
      const product =
        byId.get(reward.productId) ??
        byId.get(copyOf.get(reward.productId) ?? '');
      if (!product || product.priceCents <= 0) return [];
      return [
        {
          id: reward.id,
          name: reward.name,
          emoji: reward.emoji,
          imageUrl: reward.imageUrl,
          costPoints: reward.costPoints,
          productId: reward.productId,
          amountOffCents: product.priceCents,
          available: product.available,
          canRedeem:
            couponEnabled &&
            product.available &&
            summary.points >= reward.costPoints,
        },
      ];
    });
    const saved = await this.prisma.coupon.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        storeCustomerAccountId: accountId,
        active: true,
        redeemedCount: 0,
        rewardProductId: { not: null },
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      select: {
        code: true,
        headline: true,
        rewardProductId: true,
        amountOffCents: true,
        minSubtotalCents: true,
        endsAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    // Recompensa guardada na loja de outra marca nao aparece aqui: o item nao
    // esta neste cardapio e o cupom recusaria na hora de pagar.
    const menuIds =
      store.brandId && saved.length
        ? new Set(
            (products.length
              ? products
              : (await this.menu.build(store)).categories.flatMap(
                  (category) => category.items,
                )
            ).map((product) => product.id),
          )
        : null;
    const usable = menuIds
      ? saved.filter(
          (coupon) =>
            coupon.rewardProductId && menuIds.has(coupon.rewardProductId),
        )
      : saved;
    const next = rewards
      .filter(
        (reward) => reward.available && reward.costPoints > summary.points,
      )
      .sort((a, b) => a.costPoints - b.costPoints)[0];
    // Disabling the program stops new rewards, never hides benefits already
    // paid for with points. The saved coupon remains bound to this account.
    if (!program && usable.length === 0) return null;
    return {
      enabled: Boolean(program),
      // Na loja de uma marca o cliente nao ve o nome da rede, como na vitrine.
      name: (store.brandId ? store.name : program?.name) ?? 'Suas recompensas',
      points: summary.points,
      pointsPerReal: program?.pointsPerReal ?? 0,
      level: summary.level,
      nextReward: next
        ? { name: next.name, costPoints: next.costPoints }
        : null,
      rewards,
      coupons: usable.flatMap((coupon) =>
        coupon.rewardProductId &&
        coupon.endsAt &&
        (coupon.amountOffCents ?? 0) > 0
          ? [
              {
                code: coupon.code,
                headline: coupon.headline ?? 'Recompensa do clube',
                productId: coupon.rewardProductId,
                amountOffCents: coupon.amountOffCents!,
                minSubtotalCents: coupon.minSubtotalCents,
                expiresAt: coupon.endsAt.toISOString(),
              },
            ]
          : [],
      ),
    };
  }

  /**
   * Na loja de uma marca separada o cardapio traz a COPIA do produto, e a
   * recompensa aponta para o original: a copia vale por ele. So consulta
   * quando alguma recompensa nao foi achada pelo id.
   */
  private async copiesInMenu(
    store: { tenantId: string; branchId: string },
    originals: string[],
    menuIds: string[],
  ): Promise<Map<string, string>> {
    if (originals.length === 0 || menuIds.length === 0) return new Map();
    const copies = await this.prisma.product.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: { in: menuIds },
        sourceProductId: { in: originals },
      },
      select: { id: true, sourceProductId: true },
    });
    return new Map(
      copies.map((copy) => [copy.sourceProductId as string, copy.id]),
    );
  }

  async redeem(
    store: { tenantId: string; branchId: string },
    account: { accountId: string },
    rewardId: string,
    now: Date = new Date(),
  ): Promise<RedeemResult> {
    if (!this.couponResolved()) {
      throw new ConflictException({
        code: 'LOYALTY_REDEEM_DISABLED',
        message:
          'Os resgates estao temporariamente indisponiveis. Seus pontos continuam salvos.',
      });
    }
    const program = await this.enabledProgram(store.tenantId);
    if (!program)
      throw new NotFoundException({
        code: 'LOYALTY_REWARD_UNAVAILABLE',
        message: 'Clube indisponivel nesta loja',
      });

    const reward = await this.prisma.loyaltyReward.findFirst({
      where: { tenantId: store.tenantId, id: rewardId, active: true },
      select: REWARD_SELECT,
    });
    if (!reward)
      throw new NotFoundException({
        code: 'LOYALTY_REWARD_UNAVAILABLE',
        message: 'Recompensa indisponivel',
      });

    // Redeem only the actual menu product of the branch the customer is using.
    const items = (await this.menu.build(store)).categories.flatMap(
      (category) => category.items,
    );
    const copyOf = await this.copiesInMenu(
      store,
      items.some((item) => item.id === reward.productId)
        ? []
        : [reward.productId],
      items.map((item) => item.id),
    );
    const wanted = copyOf.get(reward.productId) ?? reward.productId;
    const product = items.find((item) => item.id === wanted);
    if (!product || !product.available || product.priceCents <= 0) {
      throw new ConflictException({
        code: 'LOYALTY_REWARD_UNAVAILABLE',
        message: 'Esta recompensa nao esta disponivel no momento.',
      });
    }

    const expiresAt = new Date(now.getTime() + REWARD_COUPON_VALIDITY_MS);

    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, store.tenantId, account.accountId);
      const imaturos = await this.immaturePoints(
        tx,
        store.tenantId,
        account.accountId,
        now,
      );

      // O CAS: desconta so se o saldo TOTAL cobre custo + imaturos, ou seja,
      // se o saldo DISPONIVEL cobre o custo. `count === 1` e a prova.
      const debitado = await tx.storeCustomerAccount.updateMany({
        where: {
          tenantId: store.tenantId,
          id: account.accountId,
          pointsBalance: { gte: reward.costPoints + imaturos },
        },
        data: { pointsBalance: { decrement: reward.costPoints } },
      });
      if (debitado.count !== 1) {
        throw new ConflictException({
          code: 'LOYALTY_INSUFFICIENT_POINTS',
          message: 'Pontos insuficientes para esta recompensa.',
        });
      }

      const coupon = await this.createRewardCoupon(tx, {
        tenantId: store.tenantId,
        branchId: store.branchId,
        accountId: account.accountId,
        rewardName: reward.name,
        productId: product.id,
        amountOffCents: product.priceCents,
        now,
        expiresAt,
      });

      await tx.loyaltyLedgerEntry.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          accountId: account.accountId,
          deltaPoints: -reward.costPoints,
          kind: LOYALTY_KIND.REDEEM,
          availableAt: now,
          rewardId: reward.id,
          couponId: coupon.id,
          createdAt: now,
        },
        select: { id: true },
      });

      const depois = await tx.storeCustomerAccount.findFirst({
        where: { tenantId: store.tenantId, id: account.accountId },
        select: { id: true, pointsBalance: true },
      });
      return {
        couponCode: coupon.code,
        expiresAt: expiresAt.toISOString(),
        costPoints: reward.costPoints,
        remainingPoints: Math.max(0, (depois?.pointsBalance ?? 0) - imaturos),
      };
    });
  }

  private couponResolved(): boolean {
    return resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
      .PUBLIC_COUPON;
  }

  /**
   * Cupom FIXED de uso unico preso a conta e ao produto escolhido no resgate.
   * O motor exige esse produto e limita o desconto a uma unidade sem adicionais. Codigo
   * unico por (tenant, filial) — colisao (P2002) sorteia de novo.
   */
  private async createRewardCoupon(
    tx: Tx,
    input: {
      tenantId: string;
      branchId: string;
      accountId: string;
      rewardName: string;
      productId: string;
      amountOffCents: number;
      now: Date;
      expiresAt: Date;
    },
  ): Promise<{ id: string; code: string }> {
    for (let tentativa = 0; tentativa < 3; tentativa += 1) {
      const code = couponCode();
      try {
        return await tx.coupon.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            code,
            type: CouponType.FIXED,
            active: true,
            amountOffCents: input.amountOffCents,
            minSubtotalCents: 0,
            startsAt: input.now,
            endsAt: input.expiresAt,
            maxRedemptions: 1,
            maxRedemptionsPerPhone: 1,
            appliesToPickup: true,
            appliesToDelivery: true,
            isPublic: false,
            isWelcome: false,
            firstOrderOnly: false,
            headline:
              sanitizeText(input.rewardName, 48) || 'Recompensa do clube',
            description: sanitizeText(
              `Resgate do clube: ${input.rewardName}`,
              120,
            ),
            storeCustomerAccountId: input.accountId,
            rewardProductId: input.productId,
          },
          select: { id: true, code: true },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          tentativa < 2
        ) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('unreachable');
  }

  /* ----------------------------- varreduras ----------------------------- */

  /**
   * O JOB `loyalty.reconcile`: credita o que chegou ao ENTREGUE, reverte o que
   * foi estornado e expira o que ficou parado. Cada parte isola falha por
   * (tenant, filial): a proxima passada continua de onde parou.
   */
  async reconcile(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<LoyaltyReconcileResult> {
    const earn = await this.sweepEarn(now, execution);
    const reverse = await this.sweepReverse(now, execution);
    const expire = await this.sweepExpire(now, execution);
    return {
      earnBranches: earn.branches,
      earned: earn.earned,
      reverseBranches: reverse.branches,
      reversed: reverse.reversed,
      expireTenants: expire.tenants,
      expired: expire.expired,
      failed: earn.failed + reverse.failed + expire.failed,
    };
  }

  /**
   * EARN por varredura: tickets ACEITOS vinculados a conta, revisados dentro do
   * horizonte, sem `EARN_ORDER` — os que `journeyStepOf` diz ENTREGUE ganham.
   */
  async sweepEarn(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{ branches: number; earned: number; failed: number }> {
    execution?.signal.throwIfAborted();
    const horizonte = new Date(now.getTime() - EARN_SWEEP_HORIZON_MS);
    const scopes = await this.prisma.publicOrderTicket.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        status: PublicOrderTicketStatus.ACCEPTED,
        storeCustomerAccountId: { not: null },
        reviewedAt: { gte: horizonte },
      },
      _count: { _all: true },
    });
    if (scopes.length === 0) return { branches: 0, earned: 0, failed: 0 };

    let earned = 0;
    let failed = 0;
    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;
      try {
        const program = await this.enabledProgram(tenantId);
        if (!program) continue;

        const tickets = await this.prisma.publicOrderTicket.findMany({
          where: {
            tenantId,
            branchId,
            status: PublicOrderTicketStatus.ACCEPTED,
            storeCustomerAccountId: { not: null },
            reviewedAt: { gte: horizonte },
            orderId: { not: null },
          },
          select: TICKET_SELECT,
          take: 500,
        });
        if (tickets.length === 0) continue;

        const ticketIds = tickets.map((ticket) => ticket.id);
        const jaCreditados = new Set(
          (
            await this.prisma.loyaltyLedgerEntry.findMany({
              where: {
                tenantId,
                branchId,
                kind: LOYALTY_KIND.EARN_ORDER,
                ticketId: { in: ticketIds },
              },
              select: { ticketId: true },
            })
          ).map((entry) => entry.ticketId),
        );
        const pendentes = tickets.filter(
          (ticket) => !jaCreditados.has(ticket.id),
        );
        if (pendentes.length === 0) continue;

        const orderIds = pendentes.flatMap((ticket) =>
          ticket.orderId ? [ticket.orderId] : [],
        );
        const orders = await this.prisma.order.findMany({
          where: { tenantId, branchId, id: { in: orderIds } },
          select: { id: true, status: true },
        });
        const deliveries = await this.prisma.deliveryOrder.findMany({
          where: { tenantId, branchId, orderId: { in: orderIds } },
          select: { orderId: true, status: true },
        });
        const orderById = new Map(orders.map((order) => [order.id, order]));
        const deliveryByOrder = new Map(
          deliveries.flatMap((delivery) =>
            delivery.orderId ? [[delivery.orderId, delivery] as const] : [],
          ),
        );

        const accountIds = [
          ...new Set(
            pendentes.flatMap((ticket) =>
              ticket.storeCustomerAccountId
                ? [ticket.storeCustomerAccountId]
                : [],
            ),
          ),
        ];
        const accounts = await this.prisma.storeCustomerAccount.findMany({
          where: { tenantId, id: { in: accountIds } },
          select: { id: true, phoneE164: true, erasedAt: true },
        });
        const accountById = new Map(accounts.map((acc) => [acc.id, acc]));

        for (const ticket of pendentes) {
          execution?.signal.throwIfAborted();
          const order = ticket.orderId
            ? (orderById.get(ticket.orderId) ?? null)
            : null;
          const delivery = ticket.orderId
            ? (deliveryByOrder.get(ticket.orderId) ?? null)
            : null;
          if (!isTerminalSuccess(ticket, order, delivery)) continue;
          const account = ticket.storeCustomerAccountId
            ? accountById.get(ticket.storeCustomerAccountId)
            : undefined;
          if (!account) continue;
          const pontos = await this.earnForTicket(
            program,
            ticket,
            account,
            now,
          );
          if (pontos > 0) earned += 1;
        }
      } catch (error) {
        failed += 1;
        this.logger.error({
          event: 'loyalty.sweep_earn_failed',
          ...safeErrorDescriptor(error),
        });
      }
    }
    return { branches: scopes.length, earned, failed };
  }

  /**
   * REVERSE por varredura: estornos `SUCCEEDED/REFUNDED` de ticket do link,
   * concluidos dentro do horizonte, cujo `EARN_ORDER` ainda nao foi revertido.
   * So LEITURA de `RefundIntent` — o trilho de pagamento nao e tocado.
   */
  async sweepReverse(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{ branches: number; reversed: number; failed: number }> {
    execution?.signal.throwIfAborted();
    const horizonte = new Date(now.getTime() - REVERSE_SWEEP_HORIZON_MS);
    const scopes = await this.prisma.refundIntent.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        publicOrderTicketId: { not: null },
        completedAt: { gte: horizonte },
      },
      _count: { _all: true },
    });
    if (scopes.length === 0) return { branches: 0, reversed: 0, failed: 0 };

    let reversed = 0;
    let failed = 0;
    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;
      try {
        const estornos = await this.prisma.refundIntent.findMany({
          where: {
            tenantId,
            branchId,
            status: RefundIntentStatus.SUCCEEDED,
            outcome: RefundIntentOutcome.REFUNDED,
            publicOrderTicketId: { not: null },
            completedAt: { gte: horizonte },
          },
          select: { publicOrderTicketId: true },
          take: 500,
        });
        const ticketIds = estornos.flatMap((intent) =>
          intent.publicOrderTicketId ? [intent.publicOrderTicketId] : [],
        );
        if (ticketIds.length === 0) continue;

        const ganhos = await this.prisma.loyaltyLedgerEntry.findMany({
          where: {
            tenantId,
            branchId,
            kind: LOYALTY_KIND.EARN_ORDER,
            ticketId: { in: ticketIds },
          },
          select: { accountId: true, ticketId: true, deltaPoints: true },
        });
        if (ganhos.length === 0) continue;
        const revertidos = new Set(
          (
            await this.prisma.loyaltyLedgerEntry.findMany({
              where: {
                tenantId,
                branchId,
                kind: LOYALTY_KIND.REVERSE,
                ticketId: { in: ticketIds },
              },
              select: { ticketId: true },
            })
          ).map((entry) => entry.ticketId),
        );

        for (const ganho of ganhos) {
          execution?.signal.throwIfAborted();
          if (!ganho.ticketId || revertidos.has(ganho.ticketId)) continue;
          const feito = await this.reverseEarn({
            tenantId,
            branchId,
            accountId: ganho.accountId,
            ticketId: ganho.ticketId,
            earned: ganho.deltaPoints,
            now,
          });
          if (feito) reversed += 1;
        }
      } catch (error) {
        failed += 1;
        this.logger.error({
          event: 'loyalty.sweep_reverse_failed',
          ...safeErrorDescriptor(error),
        });
      }
    }
    return { branches: scopes.length, reversed, failed };
  }

  /**
   * Devolve o ganho do ticket ate onde o saldo alcanca (o cliente pode ja ter
   * gastado). `deltaPoints <> 0` e CHECK: sem saldo para reverter, nada e
   * escrito e a proxima passada tenta de novo dentro do horizonte.
   */
  private async reverseEarn(input: {
    tenantId: string;
    branchId: string;
    accountId: string;
    ticketId: string;
    earned: number;
    now: Date;
  }): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.lockAccount(tx, input.tenantId, input.accountId);
        const conta = await tx.storeCustomerAccount.findFirst({
          where: { tenantId: input.tenantId, id: input.accountId },
          select: { id: true, pointsBalance: true },
        });
        if (!conta) return false;
        const removivel = Math.min(
          Math.max(0, input.earned),
          conta.pointsBalance,
        );
        if (removivel <= 0) return false;

        await tx.loyaltyLedgerEntry.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            accountId: input.accountId,
            deltaPoints: -removivel,
            kind: LOYALTY_KIND.REVERSE,
            availableAt: input.now,
            ticketId: input.ticketId,
            createdAt: input.now,
          },
          select: { id: true },
        });
        const saldo = await tx.storeCustomerAccount.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.accountId,
            pointsBalance: { gte: removivel },
          },
          data: { pointsBalance: { decrement: removivel } },
        });
        if (saldo.count !== 1) {
          throw new Error('Saldo mudou durante a reversao');
        }
        return true;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return false;
      }
      throw error;
    }
  }

  /**
   * EXPIRE por inatividade: em tenants com `pointsExpireMonths > 0`, a conta
   * com saldo e SEM NENHUM ganho no periodo perde o saldo inteiro num
   * lancamento `EXPIRE`. Lotes de `EXPIRE_BATCH` contas por tenant por passada.
   */
  async sweepExpire(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{ tenants: number; expired: number; failed: number }> {
    execution?.signal.throwIfAborted();
    const programas = await this.prisma.loyaltyProgram.findMany({
      where: { enabled: true, pointsExpireMonths: { gt: 0 } },
      select: { tenantId: true },
    });
    if (programas.length === 0) return { tenants: 0, expired: 0, failed: 0 };

    let expired = 0;
    let failed = 0;
    for (const { tenantId } of programas) {
      execution?.signal.throwIfAborted();
      try {
        const program = await this.enabledProgram(tenantId);
        if (!program || program.pointsExpireMonths <= 0) continue;
        const corte = new Date(now);
        corte.setUTCMonth(corte.getUTCMonth() - program.pointsExpireMonths);

        const contas = await this.prisma.storeCustomerAccount.findMany({
          where: { tenantId, pointsBalance: { gt: 0 }, erasedAt: null },
          select: { id: true, pointsBalance: true },
          orderBy: { createdAt: 'asc' },
          take: EXPIRE_BATCH,
        });
        if (contas.length === 0) continue;

        const ultimosGanhos = await this.prisma.loyaltyLedgerEntry.groupBy({
          by: ['accountId'],
          where: {
            tenantId,
            accountId: { in: contas.map((conta) => conta.id) },
            kind: { in: [LOYALTY_KIND.EARN_ORDER, LOYALTY_KIND.EARN_REVIEW] },
          },
          _max: { createdAt: true },
        });
        const ultimoPorConta = new Map(
          ultimosGanhos.map((linha) => [linha.accountId, linha._max.createdAt]),
        );

        for (const conta of contas) {
          execution?.signal.throwIfAborted();
          const ultimo = ultimoPorConta.get(conta.id) ?? null;
          // Sem ganho nunca (saldo veio de ADJUST) ou ganho anterior ao
          // corte: expira. Ganho recente: fica.
          if (ultimo && ultimo.getTime() >= corte.getTime()) continue;
          if (await this.expireBalance(tenantId, conta.id, now)) expired += 1;
        }
      } catch (error) {
        failed += 1;
        this.logger.error({
          event: 'loyalty.sweep_expire_failed',
          ...safeErrorDescriptor(error),
        });
      }
    }
    return { tenants: programas.length, expired, failed };
  }

  private async expireBalance(
    tenantId: string,
    accountId: string,
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, tenantId, accountId);
      const conta = await tx.storeCustomerAccount.findFirst({
        where: { tenantId, id: accountId },
        select: { id: true, pointsBalance: true },
      });
      if (!conta || conta.pointsBalance <= 0) return false;
      await tx.loyaltyLedgerEntry.create({
        data: {
          tenantId,
          accountId,
          deltaPoints: -conta.pointsBalance,
          kind: LOYALTY_KIND.EXPIRE,
          availableAt: now,
          createdAt: now,
        },
        select: { id: true },
      });
      const zerado = await tx.storeCustomerAccount.updateMany({
        where: { tenantId, id: accountId, pointsBalance: conta.pointsBalance },
        data: { pointsBalance: 0 },
      });
      if (zerado.count !== 1)
        throw new Error('Saldo mudou durante a expiracao');
      return true;
    });
  }

  /* ------------------------------- admin -------------------------------- */

  private customerLoginResolved(): boolean {
    const capabilities = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    return (
      capabilities.PUBLIC_CUSTOMER_LOGIN ||
      capabilities.PUBLIC_CUSTOMER_PASSWORD_LOGIN === true
    );
  }

  /**
   * O programa do tenant, ligado ou desligado. Duas leituras porque a regra
   * de isolamento exige uma chave de identidade alem de `tenantId`, e a unica
   * que um singleton tem e o proprio `enabled`.
   */
  private async programOf(tenantId: string): Promise<LoyaltyProgramRow | null> {
    return (
      (await this.enabledProgram(tenantId)) ??
      (await this.prisma.loyaltyProgram.findFirst({
        where: { tenantId, enabled: false },
        select: PROGRAM_SELECT,
      }))
    );
  }

  async getProgram(user: JwtPayload): Promise<LoyaltyProgramView> {
    const program = await this.programOf(user.tenantId);
    const rewards = await this.allRewards(user.tenantId);
    return this.view(program, rewards);
  }

  async updateProgram(
    user: JwtPayload,
    dto: UpdateLoyaltyProgramDto,
  ): Promise<LoyaltyProgramView> {
    const antes = await this.programOf(user.tenantId);
    const levels =
      dto.levels !== undefined ? validateLevels(dto.levels) : undefined;

    // A pre-condicao do §2.8: pontos exigem telefone verificado, e telefone
    // verificado exige o login do cliente resolvido (captcha + canal).
    if (dto.enabled === true && !this.customerLoginResolved()) {
      throw new UnprocessableEntityException({
        code: 'LOYALTY_REQUIRES_CUSTOMER_LOGIN',
        message:
          'O clube de pontos exige a conta do cliente ativa. Ative o acesso por senha ou código antes de ligar o clube.',
      });
    }

    const data = {
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      ...(dto.name !== undefined
        ? { name: sanitizeText(dto.name, 24) || 'Clube' }
        : {}),
      ...(dto.pointsPerReal !== undefined
        ? { pointsPerReal: dto.pointsPerReal }
        : {}),
      ...(dto.ratingBonusPoints !== undefined
        ? { ratingBonusPoints: dto.ratingBonusPoints }
        : {}),
      ...(dto.maxPointsPerDay !== undefined
        ? { maxPointsPerDay: dto.maxPointsPerDay }
        : {}),
      ...(levels !== undefined
        ? { levels: levels as unknown as Prisma.InputJsonValue }
        : {}),
      ...(dto.pointsExpireMonths !== undefined
        ? { pointsExpireMonths: dto.pointsExpireMonths }
        : {}),
    };

    let depois: LoyaltyProgramRow;
    if (antes) {
      await this.prisma.loyaltyProgram.updateMany({
        where: { tenantId: user.tenantId, id: antes.id },
        data,
      });
      depois = (await this.programOf(user.tenantId)) ?? antes;
    } else {
      depois = await this.prisma.loyaltyProgram.create({
        data: {
          tenantId: user.tenantId,
          enabled: dto.enabled ?? false,
          ...data,
        },
        select: PROGRAM_SELECT,
      });
    }

    await this.audit?.create({
      tenantId: user.tenantId,
      branchId: null,
      userId: user.sub,
      action: 'loyalty.program_updated',
      entity: 'LoyaltyProgram',
      entityId: depois.id,
      before: antes ? auditProgram(antes) : undefined,
      after: auditProgram(depois),
    });

    return this.view(depois, await this.allRewards(user.tenantId));
  }

  /** Ativas e inativas, em duas leituras identificadas por `active`. */
  private async allRewards(tenantId: string): Promise<LoyaltyRewardView[]> {
    const ativas = await this.prisma.loyaltyReward.findMany({
      where: { tenantId, active: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: REWARD_SELECT,
    });
    const inativas = await this.prisma.loyaltyReward.findMany({
      where: { tenantId, active: false },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: REWARD_SELECT,
    });
    return [...ativas, ...inativas];
  }

  async listRewards(user: JwtPayload): Promise<LoyaltyRewardView[]> {
    return this.allRewards(user.tenantId);
  }

  async createReward(
    user: JwtPayload,
    dto: CreateLoyaltyRewardDto,
  ): Promise<LoyaltyRewardView> {
    const program = await this.programOf(user.tenantId);
    if (!program) {
      throw new ConflictException({
        code: 'LOYALTY_PROGRAM_MISSING',
        message: 'Salve o clube antes de cadastrar recompensas.',
      });
    }
    await this.assertRewardProduct(user.tenantId, dto.productId);
    const emoji = this.emojiOrNull(dto.emoji);
    const imageUrl = this.imageUrlOrNull(dto.imageUrl, 'Imagem da recompensa');

    const created = await this.prisma.loyaltyReward.create({
      data: {
        tenantId: user.tenantId,
        name: sanitizeText(dto.name, 40),
        emoji,
        imageUrl: imageUrl ?? null,
        costPoints: dto.costPoints,
        productId: dto.productId,
        active: dto.active ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
      select: REWARD_SELECT,
    });
    if (!created.name) {
      await this.prisma.loyaltyReward.deleteMany({
        where: { tenantId: user.tenantId, id: created.id },
      });
      throw new BadRequestException('Nome da recompensa vazio');
    }
    await this.audit?.create({
      tenantId: user.tenantId,
      branchId: null,
      userId: user.sub,
      action: 'loyalty.reward_created',
      entity: 'LoyaltyReward',
      entityId: created.id,
      after: created,
    });
    return created;
  }

  async updateReward(
    user: JwtPayload,
    id: string,
    dto: UpdateLoyaltyRewardDto,
  ): Promise<LoyaltyRewardView> {
    const antes = await this.prisma.loyaltyReward.findFirst({
      where: { tenantId: user.tenantId, id },
      select: REWARD_SELECT,
    });
    if (!antes) throw new NotFoundException('Recompensa nao encontrada');
    if (dto.productId !== undefined) {
      await this.assertRewardProduct(user.tenantId, dto.productId);
    }
    const data = {
      ...(dto.name !== undefined ? { name: sanitizeText(dto.name, 40) } : {}),
      ...(dto.emoji !== undefined
        ? { emoji: this.emojiOrNull(dto.emoji) }
        : {}),
      ...(dto.imageUrl !== undefined
        ? {
            imageUrl:
              this.imageUrlOrNull(dto.imageUrl, 'Imagem da recompensa') ?? null,
          }
        : {}),
      ...(dto.costPoints !== undefined ? { costPoints: dto.costPoints } : {}),
      ...(dto.productId !== undefined ? { productId: dto.productId } : {}),
      ...(dto.active !== undefined ? { active: dto.active } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    };
    if ('name' in data && !data.name) {
      throw new BadRequestException('Nome da recompensa vazio');
    }
    await this.prisma.loyaltyReward.updateMany({
      where: { tenantId: user.tenantId, id },
      data,
    });
    const depois = await this.prisma.loyaltyReward.findFirst({
      where: { tenantId: user.tenantId, id },
      select: REWARD_SELECT,
    });
    if (!depois) throw new NotFoundException('Recompensa nao encontrada');
    await this.audit?.create({
      tenantId: user.tenantId,
      branchId: null,
      userId: user.sub,
      action: 'loyalty.reward_updated',
      entity: 'LoyaltyReward',
      entityId: id,
      before: antes,
      after: depois,
    });
    return depois;
  }

  async deleteReward(user: JwtPayload, id: string): Promise<{ deleted: true }> {
    const antes = await this.prisma.loyaltyReward.findFirst({
      where: { tenantId: user.tenantId, id },
      select: REWARD_SELECT,
    });
    if (!antes) throw new NotFoundException('Recompensa nao encontrada');
    await this.prisma.loyaltyReward.deleteMany({
      where: { tenantId: user.tenantId, id },
    });
    await this.audit?.create({
      tenantId: user.tenantId,
      branchId: null,
      userId: user.sub,
      action: 'loyalty.reward_deleted',
      entity: 'LoyaltyReward',
      entityId: id,
      before: antes,
    });
    return { deleted: true };
  }

  /** O produto tem de existir NA REDE e estar ativo — e o que o cupom vai dar. */
  private async assertRewardProduct(tenantId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { tenantId, id: productId },
      select: { id: true, isActive: true },
    });
    if (!product || !product.isActive) {
      throw new BadRequestException({
        code: 'LOYALTY_REWARD_PRODUCT_INVALID',
        message: 'Escolha um produto ativo do cardapio para a recompensa.',
      });
    }
  }

  private emojiOrNull(value: string | null | undefined): string | null {
    if (value === undefined || value === null) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const problema = storefrontEmojiProblem(trimmed);
    if (problema) throw new BadRequestException(problema);
    return trimmed;
  }

  private imageUrlOrNull(
    value: string | null | undefined,
    label: string,
  ): string | null | undefined {
    return normalizeImageUrlInput(
      value,
      label,
      this.config.get<string>('MEDIA_PUBLIC_BASE_URL', ''),
    );
  }

  private view(
    program: LoyaltyProgramRow | null,
    rewards: LoyaltyRewardView[],
  ): LoyaltyProgramView {
    return {
      enabled: program?.enabled ?? false,
      name: program?.name ?? 'Clube',
      pointsPerReal: program?.pointsPerReal ?? 1,
      ratingBonusPoints: program?.ratingBonusPoints ?? 20,
      maxPointsPerDay: program?.maxPointsPerDay ?? 500,
      levels: program
        ? parseLevels(program.levels)
        : [{ name: 'Maré', minPoints: 0 }],
      pointsExpireMonths: program?.pointsExpireMonths ?? 12,
      customerLoginResolved: this.customerLoginResolved(),
      rewards,
    };
  }
}

const TICKET_SELECT = {
  id: true,
  tenantId: true,
  branchId: true,
  status: true,
  channel: true,
  orderId: true,
  totalCents: true,
  subtotalCents: true,
  discountCents: true,
  paymentIntent: true,
  customerPhone: true,
  storeCustomerAccountId: true,
  createdAt: true,
  reviewedAt: true,
} as const;

type TicketRow = {
  id: string;
  tenantId: string;
  branchId: string;
  status: PublicOrderTicketStatus;
  channel: OrderChannel;
  orderId: string | null;
  totalCents: number;
  subtotalCents: number;
  discountCents: number;
  paymentIntent: PublicOrderPaymentIntent;
  customerPhone: string;
  storeCustomerAccountId: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
};

/**
 * "Desfecho feliz" e a MESMA pergunta da tela de acompanhamento: ENTREGUE.
 * Uma segunda regra aqui divergiria da tela na primeira refatoracao.
 */
export function isTerminalSuccess(
  ticket: Pick<
    TicketRow,
    'status' | 'channel' | 'totalCents' | 'createdAt' | 'reviewedAt'
  >,
  order: { status: OrderStatus } | null,
  delivery: { status: DeliveryStatus } | null,
): boolean {
  return (
    journeyStepOf({
      ticket: {
        status: ticket.status,
        channel: ticket.channel,
        totalCents: ticket.totalCents,
        createdAt: ticket.createdAt,
        reviewedAt: ticket.reviewedAt,
        rejectReason: null,
      },
      order: order ? { status: order.status } : null,
      delivery: delivery
        ? {
            status: delivery.status,
            promisedAt: null,
            promisedDeadlineAt: null,
          }
        : null,
      prepMinutes: null,
      charge: null,
    }) === 'ENTREGUE'
  );
}

function validateLevels(levels: unknown): LoyaltyLevel[] {
  if (!Array.isArray(levels) || levels.length > 5) {
    throw new BadRequestException('Niveis: ate 5, em lista');
  }
  const parsed = parseLevels(levels as Prisma.JsonValue);
  if (parsed.length !== levels.length) {
    throw new BadRequestException(
      'Niveis: cada um precisa de nome (ate 16) e minPoints inteiro >= 0',
    );
  }
  for (let i = 1; i < parsed.length; i += 1) {
    if (parsed[i].minPoints <= parsed[i - 1].minPoints) {
      throw new BadRequestException('Niveis: minPoints precisa ser crescente');
    }
  }
  return parsed;
}

function auditProgram(program: LoyaltyProgramRow): Prisma.InputJsonValue {
  return {
    enabled: program.enabled,
    name: program.name,
    pointsPerReal: program.pointsPerReal,
    ratingBonusPoints: program.ratingBonusPoints,
    maxPointsPerDay: program.maxPointsPerDay,
    levels: parseLevels(program.levels),
    pointsExpireMonths: program.pointsExpireMonths,
  };
}
