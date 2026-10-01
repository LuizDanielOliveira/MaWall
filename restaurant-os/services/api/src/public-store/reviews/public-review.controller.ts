import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Optional,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../../auth/decorators/public-route.decorator';
import { runCriticalPublicCommand } from '../../domain-events/critical-command';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import { RateLimitFailClosed } from '../../rate-limit/rate-limit-failure-policy.decorator';
import { CurrentStore } from '../decorators/current-store.decorator';
import { hashTrackingToken } from '../public-order.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import { PublicStoreGuard } from '../public-store.guard';
import { CreatePublicReviewDto } from './dto/create-review.dto';
import {
  StoreOrderReviewService,
  type ReviewReceipt,
  type PublicReviewEligibility,
} from './store-order-review.service';

const REVIEW_IDEMPOTENCY = { scope: 'public-order.review' } as const;

/**
 * A AVALIACAO PELO LINK — a rota anonima que escreve DEPOIS do pedido acabar.
 *
 * Controller PROPRIO, no mesmo modulo: `public-store.controller.ts` e um ponto
 * quente da onda (plano §6, D24) e as rotas novas nascem em arquivos novos. O
 * `@PublicRoute` libera do `JwtAuthGuard` global e o `PublicStoreGuard` toma o
 * lugar dele — mesma dupla das outras rotas da loja.
 *
 * O QUE AUTENTICA: a posse do token opaco de acompanhamento (SHA-256 no banco,
 * `tenantId+branchId` no `where`, 404 uniforme). O que LIMITA: 5 por 10 min
 * por IP, o teto por hora por filial (503) e o unico por pedido no banco.
 * O GET le somente a elegibilidade e a propria nota, sob o mesmo token e
 * escopo. Ele nao amplia `GET /t/:token`, evitando quebrar clientes N-1.
 */
@PublicRoute(
  'Avaliacao do proprio pedido pelo cliente anonimo do storefront. Autorizada ' +
    'pela posse do token de acompanhamento (SHA-256 no banco, busca com ' +
    'tenantId+branchId no where e 404 uniforme); uso unico por pedido, garantido ' +
    'por indice unico (a segunda chamada devolve a primeira avaliacao); so em ' +
    'pedido ENTREGUE e dentro da janela da filial (409 fora); 404 quando a ' +
    'filial nao liga avaliacoes. Teto de 5 chamadas por 10 minutos por IP e ' +
    'teto de avaliacoes por hora por filial (503). Devolve nota, etiquetas e os ' +
    'pontos do clube creditados — nunca nome, telefone ou id interno. A leitura ' +
    'GET no mesmo caminho usa o mesmo token/filial e devolve somente ' +
    'canReview e a nota existente, sem escrita e sem exigir conta/SMS.',
)
@ApiExcludeController()
@UseGuards(PublicStoreGuard)
@Controller('public/v1')
export class PublicReviewController {
  constructor(
    private readonly reviews: StoreOrderReviewService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  /** Independent read response: it never widens the legacy tracking payload. */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @Get('s/:storeSlug/t/:trackingToken/review')
  eligibility(
    @CurrentStore() store: ResolvedStore,
    @Param('trackingToken') trackingToken: string,
    @Query('receipt') receipt?: string,
  ): Promise<PublicReviewEligibility> {
    if (receipt !== 'points') {
      return this.reviews.eligibility(store, hashTrackingToken(trackingToken));
    }
    // The old closed parser expects only rating. New menus explicitly request
    // this review's ledger receipt, so API-first rollout remains compatible.
    return this.reviews.eligibility(
      store,
      hashTrackingToken(trackingToken),
      undefined,
      receipt === 'points',
    );
  }

  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @RateLimitFailClosed()
  @RequireIdempotency(REVIEW_IDEMPOTENCY)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @HttpCode(201)
  @Post('s/:storeSlug/t/:trackingToken/review')
  review(
    @CurrentStore() store: ResolvedStore,
    @Param('trackingToken') trackingToken: string,
    @Body() dto: CreatePublicReviewDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<ReviewReceipt> {
    // O hash e feito AQUI e o servico recebe so ele, como no cancelamento: o
    // token em claro nao desce um degrau a mais do que precisa.
    const trackingTokenHash = hashTrackingToken(trackingToken);
    return runCriticalPublicCommand(this.idempotency, store, {
      ...REVIEW_IDEMPOTENCY,
      key,
      request: {
        trackingTokenHash,
        rating: dto.rating,
        tags: [...(dto.tags ?? [])].sort(),
        comment: dto.comment ?? null,
      },
      resourceType: 'StoreOrderReview',
      handler: () =>
        this.reviews.submit(store, trackingTokenHash, {
          rating: dto.rating,
          tags: dto.tags ?? [],
          comment: dto.comment ?? null,
        }),
    });
  }
}
