import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import { CurrentStore } from './decorators/current-store.decorator';
import {
  AnswerHalfInviteDto,
  CreateHalfInviteDto,
} from './dto/half-invite.dto';
import { HalfInviteService } from './half-invite.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreGuard } from './public-store.guard';

/**
 * O MEIO A MEIO A DOIS (loja publica 2.0, prototipo v7, 19/11/2026).
 *
 * Tres rotas anonimas atras do `PublicStoreGuard`, num controller proprio pela
 * mesma regra do `PublicCatalogController`: o `PublicStoreController` carrega o
 * trilho de pagamento congelado, e aqui nada fala de dinheiro. O convite e um
 * rascunho de 30 minutos no Redis (ver `HalfInviteService`), nao um pedido.
 *
 * A POSSE DO CODIGO E A AUTORIZACAO: quem tem as 8 letras le a primeira metade
 * e escreve a segunda, e so isso. Codigo inexistente, vencido, malformado ou de
 * outra loja devolvem o MESMO 404.
 */
@PublicRoute(
  'Convite do meio a meio a dois da loja publica, para o consumidor final sem ' +
    'conta. Autorizado pelo PublicStoreGuard (slug unico e ativo de loja ' +
    'publicada, tenant vinculado ao contexto, isolamento estrito) e pela posse ' +
    'de um codigo de uso curto de 8 letras aleatorias, valido por 30 minutos e ' +
    'preso a tenant e filial na chave do Redis. Nao toca o banco, nao cria ' +
    'pedido nem preco: guarda so ids do catalogo. Protegido por teto de 10 ' +
    'criacoes e 20 respostas por 10 minutos por IP, com 404 uniforme.',
)
@ApiExcludeController()
@UseGuards(PublicStoreGuard)
@Controller('public/v1')
export class HalfInviteController {
  constructor(private readonly invites: HalfInviteService) {}

  /**
   * A pessoa A abre o convite. Sem recibo HTTP de idempotencia: a resposta e
   * o proprio codigo (a credencial do convite), e um recibo o gravaria em
   * claro no banco. O duplo clique gera um segundo codigo independente, que
   * expira sozinho em 30 minutos e esbarra no teto por IP.
   */
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A resposta revela o codigo do convite, que e a credencial de leitura e escrita dele; um recibo comum o persistiria em claro. Repetir cria outro codigo independente, preso ao teto por IP e ao prazo de 30 minutos.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @HttpCode(201)
  @Post('s/:storeSlug/half-invites')
  create(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CreateHalfInviteDto,
  ) {
    return this.invites.create(store, {
      productId: dto.productId,
      firstOptionId: dto.firstOptionId,
    });
  }

  /** O celular de A pergunta de 3 em 3 segundos; o link de B le a 1a metade. */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @Get('s/:storeSlug/half-invites/:code')
  read(@CurrentStore() store: ResolvedStore, @Param('code') code: string) {
    return this.invites.get(store, code);
  }

  /**
   * B escolhe a segunda metade. Idempotente pelo proprio protocolo: grava o
   * estado ABSOLUTO (`SET ... XX KEEPTTL`), entao repetir o mesmo corpo da o
   * mesmo estado e a mesma resposta, sem esticar o prazo e sem recriar convite
   * vencido.
   */
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'IDEMPOTENCY_PROTOCOL',
    justification:
      'Escrita de estado absoluto no Redis por SET XX KEEPTTL: repetir o mesmo corpo produz o mesmo estado e a mesma resposta, nunca estende o prazo e nunca recria convite vencido. Nao toca banco, pedido nem dinheiro.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @HttpCode(200)
  @Put('s/:storeSlug/half-invites/:code')
  answer(
    @CurrentStore() store: ResolvedStore,
    @Param('code') code: string,
    @Body() dto: AnswerHalfInviteDto,
  ) {
    return this.invites.answer(store, code, {
      secondOptionId: dto.secondOptionId,
    });
  }
}
