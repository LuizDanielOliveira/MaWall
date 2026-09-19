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
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { CourierLinkGuard, type CourierRunContext } from './courier-link.guard';
import {
  CourierLinkService,
  type CourierPortalView,
  type CourierPositionReceipt,
} from './courier-link.service';
import { CourierPortalNotFoundFilter } from './courier-portal-not-found.filter';
import { CurrentCourierRun } from './decorators/current-courier-run.decorator';
import { CourierDeliveryCodeDto, CourierPositionDto } from './delivery.dto';

/**
 * Os recibos dos relatos. `domain` porque o handler abre o kernel com o
 * tenant DA CORRIDA (nao ha `user`): e o mesmo desenho do cancelamento pelo
 * cliente no storefront. O recibo guarda so `{ ok: true }` — a vista do
 * portal carrega nome, endereco e telefone de cliente, e isso nao pode
 * ficar no journal de idempotencia; o replay RELE o estado atual, que e o
 * que a tela quer de qualquer jeito.
 */
const COURIER_RUN_IDEMPOTENCY = {
  arrived: { scope: 'courier-run.arrived' },
  delivered: { scope: 'courier-run.delivered' },
  return: { scope: 'courier-run.return' },
} as const;

const PUBLIC_HEADERS = {
  cache: ['Cache-Control', 'no-store'],
  robots: ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  referrer: ['Referrer-Policy', 'no-referrer'],
} as const;

/**
 * O PORTAL DO ENTREGADOR — a fronteira anonima do motoboy.
 *
 * Cinco rotas, todas declaradas em `EXPECTED_PUBLIC_ROUTES` do contrato de
 * inventario. O `@PublicRoute` libera do `JwtAuthGuard` global; quem toma o
 * lugar dele e a dupla de guards, NESSA ordem:
 *
 *   1. `ReleaseCapabilityGuard` com `COURIER_LINK`: desligada, a rota some
 *      (404) antes de o token ser lido.
 *   2. `CourierLinkGuard`: token do CAMINHO, hash em tempo constante, linha
 *      viva, tenant+filial vinculados a partir da linha. Inexistente,
 *      vencido e revogado recebem o mesmo 404.
 *
 * E UM 404 SO, letra por letra. Os dois guards recusam com 404, mas com
 * corpos diferentes ("Recurso indisponivel" contra "Link nao encontrado"), e
 * a diferenca dizia a quem sondasse se aquele restaurante tem o portal ligado
 * — resposta que um token inventado bastava para obter. O
 * `CourierPortalNotFoundFilter` iguala os dois AQUI, sem mexer no guard de
 * capacidade, que o resto do sistema (atras de JWT) continua usando como esta.
 *
 * O token nunca sai em query string (o proxy redige query nos logs, mas o
 * caminho tambem e credencial — por isso `no-store`, `noindex` e
 * `no-referrer` em toda resposta). O corpo nunca carrega o token de volta.
 *
 * O QUE ESTAS ROTAS NAO FAZEM, e e o que as torna aceitaveis como anonimas:
 * nao baixam entrega (`deliveredAt`/`settledAt` sao de `POST /delivery/:id/
 * deliver`, com dinheiro e conta), nao confirmam retorno (`returnedAt` e de
 * `POST /delivery/:id/return`) e nao liberam o entregador. Gravam RELATOS e
 * a posicao. Toda escrita e sobre entrega DO PROPRIO entregador da corrida;
 * a de outro recebe o 404 da inexistente.
 *
 * ===== UM RELATO SAI DA CASA: "CHEGUEI" FALA COM O CANAL =====
 *
 * "Gravam relatos" nao significa "ficam no banco". `arrivedAt` e a entrada do
 * `REPORT_ARRIVED_AT_DESTINATION` do `ChannelLogisticsReporterService`: num
 * pedido vindo de canal (iFood), tocar "Cheguei" neste link anonimo faz o
 * restaurante avisar o canal externo que o entregador chegou ao cliente — e
 * dali o aviso segue para o aplicativo de quem pediu. E o comportamento
 * DESEJADO (a chegada do entregador e exatamente o que o canal quer saber) e
 * fica declarado aqui porque ate 18/09/2026 `arrivedAt` so nascia dentro da
 * baixa feita por um humano autenticado. Nenhum outro relato do portal sai da
 * casa; dinheiro e status do pedido continuam do operador.
 */
@ApiExcludeController()
@PublicRoute(
  'Portal do entregador, que nao possui conta no sistema. Autorizada pelo ' +
    'CourierLinkGuard: token opaco de 32 bytes no caminho, so o hash no banco, ' +
    'conferido em tempo constante, com prazo e revogacao; tenant e filial vem ' +
    'da linha do token. Escreve apenas relatos (chegada, entrega relatada, ' +
    'retorno relatado, posicao) em entregas do proprio entregador; a baixa e ' +
    'a confirmacao de retorno continuam nas rotas autenticadas do operador. ' +
    'UM desses relatos sai da casa: "Cheguei" grava arrivedAt, e num pedido ' +
    'de canal isso faz o restaurante avisar o canal externo (iFood) que o ' +
    'entregador chegou ao cliente. ' +
    'Teto de 60/min na leitura e menor nas escritas.',
)
@RequireReleaseCapability('COURIER_LINK')
@UseGuards(ReleaseCapabilityGuard, CourierLinkGuard)
// Os dois guards recusam com 404, e o filtro faz os DOIS corpos serem o mesmo:
// "portal desligado" e "token ruim" nao podem ser separaveis de fora. O guard
// de capacidade continua intacto para o resto do sistema.
@UseFilters(CourierPortalNotFoundFilter)
@Controller('public/v1/run')
export class CourierLinkPublicController {
  constructor(
    private readonly links: CourierLinkService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  /** A vista inteira: rota atual, hoje, periodo e historico sem PII. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @Get(':token')
  read(
    @CurrentCourierRun() run: CourierRunContext,
  ): Promise<CourierPortalView> {
    return this.links.readRun(run);
  }

  /**
   * A posicao, a cada 30 s enquanto a pagina esta aberta. READ_ONLY_POST pela
   * mesma leitura do batimento da impressao: grava a ULTIMA posicao na linha
   * do link e nao toca estado de dominio; repetir e o proposito da rota, e um
   * recibo devolveria a vista da primeira batida em todas as seguintes.
   *
   * RESPONDE BARATO, e nao a vista (18/09/2026): duas batidas por minuto por
   * entregador nao podem custar as seis consultas e os ~3 000 calculos de
   * remuneracao de `readRun`. A tela busca a vista nas outras quatro rotas e
   * no seu proprio ritmo; daqui ela leva `serverNow`, que e o relogio que
   * decide o atraso.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Telemetria de posicao do entregador: grava a ultima posicao na linha do link e nao toca estado de dominio. Repetir e o proposito.',
  })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/position')
  position(
    @CurrentCourierRun() run: CourierRunContext,
    @Body() body: CourierPositionDto,
  ): Promise<CourierPositionReceipt> {
    return this.links.reportPosition(run, body);
  }

  /** "Cheguei" numa parada. Idempotente por construcao e por recibo. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.arrived)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/arrived')
  arrived(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalView> {
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.arrived,
      key,
      { deliveryId },
      () => this.links.reportArrived(run, deliveryId),
    );
  }

  /** "Entreguei" numa parada: relato, nunca a baixa. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.delivered)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/delivered')
  delivered(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalView> {
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.delivered,
      key,
      { deliveryId },
      () => this.links.reportDelivered(run, deliveryId),
    );
  }

  /**
   * O CODIGO DA PORTA — a UNICA rota do Portal sem chave de idempotencia, e a
   * ausencia dela e o ponto inteiro.
   *
   * O codigo NAO PODE viajar no corpo do "Entreguei": aquele toque passa pelo
   * kernel de idempotencia com chave deterministica do proprio celular, e o
   * kernel recusa a mesma chave com corpo diferente. Um digito errado
   * prenderia a entrega legitima — a segunda tentativa levaria 409 de
   * idempotencia em vez de "codigo errado, tente de novo". Numa rota sem chave
   * deterministica, errar e so errar.
   *
   * O TETO E MAIS APERTADO que o das outras (10 contra 20 por minuto): aqui o
   * que se repete e uma tentativa de adivinhar seis digitos. Ele nao e a
   * protecao principal — o `CheckoutAttemptGuard` desta casa ja documenta que
   * rotacao de IP derrota teto por origem —, e por isso o contador de verdade
   * e POR ENTREGA e mora no banco, falhando FECHADO.
   *
   * A RESPOSTA E A VISTA INTEIRA, e nao um `{ ok }`: conferido o codigo,
   * `requiresCode` daquela parada vira `false` e a tela troca o campo pelo
   * botao "Entreguei" sem precisar saber por que. Errado ou esgotado, o
   * servico lanca — e a mensagem ja vem pronta para a tela, com quantas
   * tentativas restam.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/code')
  async code(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: CourierDeliveryCodeDto,
  ): Promise<CourierPortalView> {
    await this.links.verifyDeliveryCode(run, deliveryId, body.code);
    return this.links.readRun(run);
  }

  /** "Voltei": relato em toda entrega sem retorno confirmado. Nao libera. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.return)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/return')
  returned(
    @CurrentCourierRun() run: CourierRunContext,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalView> {
    return this.command(run, COURIER_RUN_IDEMPOTENCY.return, key, {}, () =>
      this.links.reportReturn(run),
    );
  }

  /**
   * O recibo fecha sobre `{ ok: true }` e o replay RELE a vista: o journal
   * nunca guarda nome, telefone ou endereco de cliente, e a segunda resposta
   * traz o estado de agora (o `returnLate` anda com o relogio).
   */
  private command(
    run: CourierRunContext,
    policy: { scope: string },
    key: string | undefined,
    request: Record<string, unknown>,
    handler: () => Promise<CourierPortalView>,
  ) {
    return runCriticalPublicCommand<CourierPortalView>(
      this.idempotency,
      { tenantId: run.tenantId, branchId: run.branchId },
      {
        scope: policy.scope,
        key,
        request: { ...request, courierId: run.courierId },
        resourceType: 'CourierRunToken',
        resourceId: run.runId,
        serializeResult: () => ({ ok: true }),
        replayResult: () => this.links.readRun(run),
        handler,
      },
    );
  }
}
