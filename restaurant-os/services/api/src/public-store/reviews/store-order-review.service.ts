import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { OrderChannel, Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import type { BackgroundJobLeaseExecutionContext } from '../../background-jobs/background-job-lease.service';
import { PrismaService } from '../../database/prisma.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { journeyStepOf } from '../public-order-tracking';
import { sanitizeText } from '../sanitize';
import { reviewAdmission } from './review-eligibility';
import {
  REVIEW_COMMENT_MAX,
  REVIEW_TAGS,
  type ReviewTag,
} from './dto/create-review.dto';

/**
 * A AVALIACAO DO PEDIDO — a nota que o cliente da pelo link, e o que ela vira.
 *
 * S-14 / D10, 29/09/2026. Cinco decisoes, cada uma fecha um jeito de a nota
 * mentir ou vazar:
 *
 *  1. SO NO DESFECHO FELIZ. `journeyStepOf` tem de dizer `ENTREGUE` (a
 *     corrida entregou, ou a retirada/mesa concluiu). Avaliar um pedido em
 *     preparo avaliaria uma comida que ainda nao existe; avaliar um recusado
 *     puniria a loja por uma decisao que ela tomou por escrito. 409.
 *  2. JANELA. `publicReviewWindowDays` (1..30, padrao 7) contados da
 *     conclusao. Depois disso 409: a memoria do prato ja e outra coisa, e um
 *     link que circulou por semanas nao pode virar avaliacao surpresa.
 *  3. UMA POR PEDIDO, por construcao: `@@unique([tenantId, branchId, ticketId])`
 *     no banco. A segunda tentativa devolve a primeira (idempotente), nunca
 *     um erro e nunca uma segunda linha.
 *  4. A NOTA DA LOJA E MATERIALIZADA em `BranchSettings.publicRatingSum/Count`,
 *     na MESMA transacao da avaliacao. A avaliacao morre com o ticket (180 d,
 *     CASCADE); a media recalculada das linhas vivas cairia em silencio. O
 *     agregado sobrevive — e e money-equivalente no drill de restore.
 *  5. TETO POR HORA POR FILIAL (503, como o cancelamento): o teto por IP nao
 *     protege a loja de um script que roda 200 links encaminhados.
 *
 * O COMENTARIO e dado pessoal em potencial: `sanitizeText` na entrada e
 * `redactExpiredComments` aos 365 dias (o executor que `retention-policy.ts`
 * nomeia — o motor de retencao apaga linhas, nao sabe redigir colunas).
 *
 * TODA consulta leva `tenantId` E `branchId` literais e nenhuma usa `include`:
 * a avaliacao e escrita com o escopo do PROPRIO ticket, encontrado pelo hash
 * do token exatamente como `track()` — um token de outra filial da mesma rede
 * recebe o mesmo 404 de token inexistente.
 */

/**
 * Teto de avaliacoes por hora por filial. CONSTANTE, nao coluna: o schema
 * esta congelado apos a onda 1a e o plano nao previu a coluna. 120 e alto para
 * uma filial de verdade (2 por minuto, o dia inteiro) e baixo para um script.
 */
export const REVIEW_HOURLY_CAP_PER_BRANCH = 120;

/** Quanto tempo o comentario livre vive antes de ser redigido. */
export const REVIEW_COMMENT_RETENTION_DAYS = 365;

export type ReviewReceipt = {
  rating: number;
  tags: ReviewTag[];
  /** Pontos do clube creditados por esta avaliacao (0 sem clube/conta). */
  thanksPoints: number;
};

export type PublicReviewEligibility = {
  canReview: boolean;
  review: { rating: number; thanksPoints?: number } | null;
};

export type AdminReviewRow = {
  id: string;
  rating: number;
  tags: string[];
  comment: string | null;
  /** O numero do pedido na lingua do balcao; NUNCA nome ou telefone. */
  displayCode: string | null;
  createdAt: string;
};

export type AdminReviewPage = {
  items: AdminReviewRow[];
  page: number;
  limit: number;
  total: number;
};

export type AdminReviewSummary = {
  /** Media com uma casa, ou `null` sem avaliacoes. */
  average: number | null;
  count: number;
  /** Quantas avaliacoes (das ultimas 500) marcaram cada etiqueta. */
  tags: Record<ReviewTag, number>;
  /** O piso a partir do qual a loja mostra a nota (`publicRatingMinReviews`). */
  minReviews: number;
  enabled: boolean;
  windowDays: number;
};

export type ReviewRedactionResult = {
  branches: number;
  redacted: number;
  failed: number;
};

type Scope = { tenantId: string; branchId: string };

@Injectable()
export class StoreOrderReviewService {
  private readonly logger = new Logger(StoreOrderReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly loyalty?: LoyaltyService,
  ) {}

  /** Read-only receipt; only this review's earned points are opt-in, never balance. */
  async eligibility(
    store: Scope,
    trackingTokenHash: string,
    now: Date = new Date(),
    includePoints = false,
  ): Promise<PublicReviewEligibility> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicReviewsEnabled: true, publicReviewWindowDays: true },
    });
    if (!settings?.publicReviewsEnabled) throw naoEncontrado();
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        trackingTokenHash,
      },
      select: {
        id: true,
        status: true,
        channel: true,
        totalCents: true,
        createdAt: true,
        reviewedAt: true,
        updatedAt: true,
        orderId: true,
      },
    });
    if (!ticket) throw naoEncontrado();
    const review = await this.prisma.storeOrderReview.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        ticketId: ticket.id,
      },
      select: { id: true, accountId: true, rating: true },
    });
    if (review) {
      const thanksPoints = includePoints
        ? await this.receivedBonus(store, ticket.id, review)
        : undefined;
      return {
        canReview: false,
        review: {
          rating: review.rating,
          ...(includePoints ? { thanksPoints } : {}),
        },
      };
    }
    const order = ticket.orderId
      ? await this.prisma.order.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: ticket.orderId,
          },
          select: { status: true, updatedAt: true },
        })
      : null;
    const delivery =
      ticket.orderId && ticket.channel === OrderChannel.DELIVERY
        ? await this.prisma.deliveryOrder.findFirst({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              orderId: ticket.orderId,
            },
            select: {
              status: true,
              deliveredAt: true,
              promisedAt: true,
              promisedDeadlineAt: true,
            },
          })
        : null;
    const step = journeyStepOf({
      ticket: {
        status: ticket.status,
        channel: ticket.channel,
        totalCents: ticket.totalCents,
        createdAt: ticket.createdAt,
        reviewedAt: ticket.reviewedAt,
        rejectReason: null,
      },
      order: order ? { status: order.status } : null,
      delivery,
      prepMinutes: null,
      charge: null,
    });
    return {
      canReview:
        reviewAdmission({
          step,
          deliveredAt: delivery?.deliveredAt,
          orderUpdatedAt: order?.updatedAt,
          ticketUpdatedAt: ticket.updatedAt,
          windowDays: settings.publicReviewWindowDays,
          now,
        }) === null,
      review: null,
    };
  }

  async submit(
    store: Scope,
    trackingTokenHash: string,
    input: { rating: number; tags?: string[] | null; comment?: string | null },
    now: Date = new Date(),
  ): Promise<ReviewReceipt> {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicReviewsEnabled: true, publicReviewWindowDays: true },
    });
    // Desligado e "nao existe": 404 uniforme, sem confirmar que a filial
    // conhece o recurso — o mesmo 404 do token inexistente.
    if (!settings?.publicReviewsEnabled) throw naoEncontrado();

    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        trackingTokenHash,
      },
      select: {
        id: true,
        status: true,
        channel: true,
        totalCents: true,
        createdAt: true,
        reviewedAt: true,
        updatedAt: true,
        orderId: true,
        customerPhone: true,
        storeCustomerAccountId: true,
      },
    });
    if (!ticket) throw naoEncontrado();

    const existente = await this.prisma.storeOrderReview.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        ticketId: ticket.id,
      },
      select: { id: true, accountId: true, rating: true, tags: true },
    });
    if (existente)
      return recibo(
        existente,
        await this.receivedBonus(store, ticket.id, existente),
      );

    const order = ticket.orderId
      ? await this.prisma.order.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: ticket.orderId,
          },
          select: { status: true, updatedAt: true },
        })
      : null;
    const delivery =
      ticket.orderId && ticket.channel === OrderChannel.DELIVERY
        ? await this.prisma.deliveryOrder.findFirst({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              orderId: ticket.orderId,
            },
            select: {
              status: true,
              deliveredAt: true,
              promisedAt: true,
              promisedDeadlineAt: true,
            },
          })
        : null;

    // A MESMA tradutora da tela de acompanhamento decide o que e "entregue":
    // uma segunda regra aqui divergiria dela na primeira refatoracao.
    const step = journeyStepOf({
      ticket: {
        status: ticket.status,
        channel: ticket.channel,
        totalCents: ticket.totalCents,
        createdAt: ticket.createdAt,
        reviewedAt: ticket.reviewedAt,
        rejectReason: null,
      },
      order: order ? { status: order.status } : null,
      delivery,
      prepMinutes: null,
      charge: null,
    });
    const admission = reviewAdmission({
      step,
      deliveredAt: delivery?.deliveredAt,
      orderUpdatedAt: order?.updatedAt,
      ticketUpdatedAt: ticket.updatedAt,
      windowDays: settings.publicReviewWindowDays,
      now,
    });
    if (admission === 'not-terminal') {
      throw new ConflictException({
        code: 'REVIEW_NOT_TERMINAL',
        message:
          'Este pedido ainda nao foi concluido. A avaliacao abre quando ele for entregue.',
      });
    }

    const janelaDias = settings.publicReviewWindowDays ?? 7;
    if (admission === 'window-closed') {
      throw new ConflictException({
        code: 'REVIEW_WINDOW_CLOSED',
        message: `A avaliacao deste pedido fechou: ela fica aberta por ${janelaDias} dia(s) depois da entrega.`,
      });
    }

    const rating = Math.trunc(input.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('Nota fora da escala de 1 a 5');
    }
    const tags = etiquetas(input.tags);
    const comment = input.comment ? comentarioLimpo(input.comment) : null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const accountId = this.loyalty
          ? await this.loyalty.lockReviewAccount(
              tx,
              store.tenantId,
              ticket.storeCustomerAccountId,
            )
          : ticket.storeCustomerAccountId;
        const naHora = await tx.storeOrderReview.count({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            createdAt: { gte: new Date(now.getTime() - 3_600_000) },
          },
        });
        if (naHora >= REVIEW_HOURLY_CAP_PER_BRANCH) {
          // 503 e nao 429: o problema nao e a taxa DESTE cliente, que pode
          // estar avaliando o primeiro pedido da vida dele.
          throw new ServiceUnavailableException(
            'Nao foi possivel registrar a avaliacao agora. Tente de novo em alguns minutos.',
          );
        }
        const review = await tx.storeOrderReview.create({
          data: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            ticketId: ticket.id,
            accountId,
            rating,
            tags,
            comment,
            createdAt: now,
          },
          select: { id: true, rating: true, tags: true },
        });
        // O agregado na MESMA transacao (S-14 (2)): incremento atomico, sem
        // ler-somar-gravar. Se a linha de settings sumiu, a avaliacao nao
        // pode nascer sem a nota — a transacao inteira volta.
        const agregado = await tx.branchSettings.updateMany({
          where: { tenantId: store.tenantId, branchId: store.branchId },
          data: {
            publicRatingSum: { increment: rating },
            publicRatingCount: { increment: 1 },
          },
        });
        if (agregado.count !== 1) {
          throw new Error('BranchSettings ausente ao materializar a nota');
        }
        // One durable fact: a successful receipt includes its earned points.
        // A technical credit failure rolls back review + aggregate as well;
        // the same request can retry without a lost bonus or a second credit.
        const thanksPoints = this.loyalty
          ? await this.loyalty.creditReviewBonus(
              {
                tenantId: store.tenantId,
                branchId: store.branchId,
                ticketId: ticket.id,
                reviewId: review.id,
                accountId,
                customerPhone: ticket.customerPhone,
                now,
              },
              tx,
            )
          : 0;
        return recibo(review, thanksPoints);
      });
    } catch (error) {
      // Dois envios simultaneos do mesmo link: o segundo perde no unico e
      // recebe a avaliacao do primeiro — idempotente, sem segunda linha.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const vencedora = await this.prisma.storeOrderReview.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            ticketId: ticket.id,
          },
          select: { id: true, accountId: true, rating: true, tags: true },
        });
        if (vencedora)
          return recibo(
            vencedora,
            await this.receivedBonus(store, ticket.id, vencedora),
          );
      }
      throw error;
    }
  }

  /** A committed ledger receipt, not today's bonus rule and not the account balance. */
  private async receivedBonus(
    store: Scope,
    ticketId: string,
    review: { id: string; accountId: string | null },
  ): Promise<number> {
    if (!review.accountId) return 0;
    const entry = await this.prisma.loyaltyLedgerEntry.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        accountId: review.accountId,
        ticketId,
        reviewId: review.id,
        kind: 'EARN_REVIEW',
      },
      select: { deltaPoints: true },
    });
    return entry?.deltaPoints ?? 0;
  }

  /**
   * O EXECUTOR DA RETENCAO (`retention-policy.ts`, `StoreOrderReview`): o
   * comentario livre e redigido aos 365 dias de `createdAt`. A linha fica (a
   * nota e a etiqueta nao sao pessoais); `commentRedactedAt` prova quando.
   *
   * POR QUE ELE EXISTE. A avaliacao morre em cascata com o ticket aos 180 d —
   * mas o ticket com cobranca ou estorno NUNCA e apagado (obrigacao fiscal,
   * `NO_MONEY_ATTACHED_TICKET`), e a avaliacao dele ficaria para sempre com o
   * comentario inteiro. O motor de retencao apaga linhas; redigir coluna e
   * trabalho deste servico. O CHECK `commentRedactedAt IS NULL OR comment IS
   * NULL` garante que ninguem "redige" deixando o texto.
   *
   * IDEMPOTENTE: o `where` exige `commentRedactedAt: null`; a segunda passada
   * do dia nao encontra nada. A descoberta global le so as chaves de escopo
   * (`GLOBAL_SWEEP_ALLOWLIST`), e o trabalho roda uma filial por vez.
   */
  async redactExpiredComments(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<ReviewRedactionResult> {
    execution?.signal.throwIfAborted();
    const corte = new Date(
      now.getTime() - REVIEW_COMMENT_RETENTION_DAYS * 86_400_000,
    );
    const scopes = await this.prisma.storeOrderReview.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        comment: { not: null },
        commentRedactedAt: null,
        createdAt: { lt: corte },
      },
      _count: { _all: true },
    });
    if (scopes.length === 0) return { branches: 0, redacted: 0, failed: 0 };

    let redacted = 0;
    let failed = 0;
    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;
      try {
        const resultado = await this.prisma.storeOrderReview.updateMany({
          where: {
            tenantId,
            branchId,
            comment: { not: null },
            commentRedactedAt: null,
            createdAt: { lt: corte },
          },
          data: { comment: null, commentRedactedAt: now },
        });
        redacted += resultado.count;
      } catch (error) {
        failed += 1;
        this.logger.error({
          event: 'store_order_review.redaction_failed',
          ...safeErrorDescriptor(error),
        });
      }
    }
    return { branches: scopes.length, redacted, failed };
  }

  /* ----------------------------- lado do dono ----------------------------- */

  async list(
    user: JwtPayload,
    query: { page?: number; limit?: number },
  ): Promise<AdminReviewPage> {
    const branchId = requireBranch(user);
    const page = Math.max(1, Math.trunc(query.page ?? 1) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Math.trunc(query.limit ?? 20) || 20),
    );

    const [total, reviews] = await Promise.all([
      this.prisma.storeOrderReview.count({
        where: { tenantId: user.tenantId, branchId },
      }),
      this.prisma.storeOrderReview.findMany({
        where: { tenantId: user.tenantId, branchId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          ticketId: true,
          rating: true,
          tags: true,
          comment: true,
          createdAt: true,
        },
      }),
    ]);

    // Ticket -> pedido -> codigo curto, em duas consultas escopadas e sem
    // `include`: o `displayCode` e o UNICO identificador que o dono ve aqui.
    // Nome e telefone do cliente nao entram (S-14 (5)).
    const ticketIds = reviews.map((review) => review.ticketId);
    const tickets =
      ticketIds.length > 0
        ? await this.prisma.publicOrderTicket.findMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              id: { in: ticketIds },
            },
            select: { id: true, orderId: true },
          })
        : [];
    const orderIds = tickets.flatMap((ticket) =>
      ticket.orderId ? [ticket.orderId] : [],
    );
    const orders =
      orderIds.length > 0
        ? await this.prisma.order.findMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              id: { in: orderIds },
            },
            select: { id: true, code: true },
          })
        : [];
    const orderIdPorTicket = new Map(
      tickets.map((ticket) => [ticket.id, ticket.orderId] as const),
    );
    const codePorOrder = new Map(
      orders.map((order) => [order.id, order.code] as const),
    );

    return {
      items: reviews.map((review) => {
        const orderId = orderIdPorTicket.get(review.ticketId) ?? null;
        const code = orderId ? (codePorOrder.get(orderId) ?? null) : null;
        return {
          id: review.id,
          rating: review.rating,
          tags: review.tags,
          comment: review.comment,
          displayCode: code ? code.slice(0, 12) : null,
          createdAt: review.createdAt.toISOString(),
        };
      }),
      page,
      limit,
      total,
    };
  }

  async summary(user: JwtPayload): Promise<AdminReviewSummary> {
    const branchId = requireBranch(user);
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: {
        publicRatingSum: true,
        publicRatingCount: true,
        publicRatingMinReviews: true,
        publicReviewsEnabled: true,
        publicReviewWindowDays: true,
      },
    });
    const count = settings?.publicRatingCount ?? 0;
    const sum = settings?.publicRatingSum ?? 0;

    // O histograma de etiquetas nao e materializado (a etiqueta nao vira
    // nota): le as ultimas 500 avaliacoes vivas, que e o que o dono quer ver
    // — o que os clientes estao dizendo AGORA.
    const recentes = await this.prisma.storeOrderReview.findMany({
      where: { tenantId: user.tenantId, branchId },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { tags: true },
    });
    const tags = Object.fromEntries(
      REVIEW_TAGS.map((tag) => [tag, 0]),
    ) as Record<ReviewTag, number>;
    for (const review of recentes) {
      for (const tag of review.tags) {
        if ((REVIEW_TAGS as readonly string[]).includes(tag)) {
          tags[tag as ReviewTag] += 1;
        }
      }
    }

    return {
      average: count > 0 ? Math.round((sum / count) * 10) / 10 : null,
      count,
      tags,
      minReviews: settings?.publicRatingMinReviews ?? 10,
      enabled: settings?.publicReviewsEnabled ?? false,
      windowDays: settings?.publicReviewWindowDays ?? 7,
    };
  }
}

function naoEncontrado() {
  return new NotFoundException('Pedido não encontrado');
}

function recibo(
  review: { rating: number; tags: string[] },
  thanksPoints: number,
): ReviewReceipt {
  return { rating: review.rating, tags: etiquetas(review.tags), thanksPoints };
}

/**
 * O comentario do cliente, tratado na ENTRADA. Tag inteira primeiro
 * (`<b>x</b>` vira `x`), depois qualquer sinal solto, depois `sanitizeText`
 * (controle, URL, teto) — o mesmo tratamento de `publicRejectReason`, porque
 * este texto vai para a tela do dono (React escaparia de novo e mostraria
 * `&lt;b&gt;` literal) e para a redacao aos 365 dias.
 */
export function comentarioLimpo(raw: string): string | null {
  const limpo = sanitizeText(
    raw.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' '),
    REVIEW_COMMENT_MAX,
  )
    .replace(/\s+/g, ' ')
    .trim();
  return limpo.length > 0 ? limpo : null;
}

/** Vocabulario fechado, sem repeticao, na ordem em que veio. */
export function etiquetas(tags: string[] | null | undefined): ReviewTag[] {
  if (!Array.isArray(tags)) return [];
  const vistas = new Set<ReviewTag>();
  for (const tag of tags) {
    if ((REVIEW_TAGS as readonly string[]).includes(tag)) {
      vistas.add(tag as ReviewTag);
    }
  }
  return [...vistas];
}

function requireBranch(user: JwtPayload): string {
  if (!user.branchId) throw new BadRequestException('Selecione uma filial');
  return user.branchId;
}
