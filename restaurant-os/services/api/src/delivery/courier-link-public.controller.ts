import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  Optional,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { CourierPositionRateLimit } from '../rate-limit/courier-position-rate-limit.decorator';
import {
  CourierArrivedDto,
  CourierDeliveredDeclarationDto,
  CourierDeliveryCodeDto,
  CourierDoorPaymentCorrectionDto,
  CourierIncidentAckDto,
  CourierIncidentDto,
  CourierPlanStampDto,
  CourierReturnDto,
  CourierRunsQueryDto,
  type CourierCommandIdentityDto,
  type CourierDoorPaymentDto,
  type CourierPaymentBasisDto,
} from './courier-link.dto';
import { CourierLinkGuard, type CourierRunContext } from './courier-link.guard';
import {
  CourierLinkService,
  declarationAmbiguous,
  type CourierCommandIdentity,
  type CourierCommandOutcome,
  type CourierCommandReport,
  type CourierDeliveredDeclaration,
  type CourierPortalCommand,
  type CourierPortalCommandView,
  type CourierPortalView,
  type CourierPositionReceipt,
} from './courier-link.service';
import {
  CourierPortalChanges,
  CourierPortalChangesBusy,
  type CourierPortalChange,
} from './courier-portal-changes';
import { CourierPortalNotFoundFilter } from './courier-portal-not-found.filter';
import { CurrentCourierRun } from './decorators/current-courier-run.decorator';
import { CourierPositionDto, CourierTrackingDto } from './delivery.dto';
import type { DoorCommand } from './door-declaration-write';
import { courierIncidentKeyMismatch } from './delivery-incident';
import type { DoorPaymentInput } from './door-payment';
import {
  DeliveryRunReceiptService,
  type CourierRunHistoryPage,
} from './delivery-run-receipt.service';
import type { CourierRunReceiptView } from './delivery-run-receipt-projection';
import type {
  CourierJourneyView,
  CourierTrackingView,
} from './courier-journey';

/**
 * Os recibos dos relatos. `domain` porque o handler abre o kernel com o
 * tenant DA CORRIDA (nao ha `user`): e o mesmo desenho do cancelamento pelo
 * cliente no storefront. O recibo guarda so `{ ok: true, outcome }` — a vista
 * do portal carrega nome, endereco e telefone de cliente, e isso nao pode
 * ficar no journal de idempotencia; o replay RELE o estado atual, que e o
 * que a tela quer de qualquer jeito. (Recibo antigo, gravado antes de
 * 27/09/2026, e `{ ok: true }` sem desfecho, e continua valendo: o replay nao
 * depende dele.)
 *
 * `code` entrou em 19/09/2026 e e o unico cujo recibo pode guardar uma
 * RECUSA em vez de `{ ok: true }` — o porque esta em `CourierCodeRefusal`
 * logo abaixo. O que ele NUNCA guarda, nem no recibo nem no fingerprint, e o
 * codigo digitado.
 */
const COURIER_RUN_IDEMPOTENCY = {
  arrived: { scope: 'courier-run.arrived' },
  delivered: { scope: 'courier-run.delivered' },
  // A correcao da declaracao da porta (Entregas V3 4.3, D2).
  payment: { scope: 'courier-run.payment' },
  code: { scope: 'courier-run.code' },
  return: { scope: 'courier-run.return' },
  tracking: { scope: 'courier-run.tracking' },
  // "Tive um problema" e o "Entendi" da instrucao (Entregas V3 4.5).
  incident: { scope: 'courier-run.incident' },
  // A de nivel corrida tem escopo proprio: um escopo, uma rota.
  runIncident: { scope: 'courier-run.run-incident' },
  incidentAck: { scope: 'courier-run.incident-ack' },
  // O recebido e a ciencia da rota atualizada pela loja (Entregas V3 5.7).
  planReceived: { scope: 'courier-run.plan-received' },
  planAck: { scope: 'courier-run.plan-ack' },
} as const;

/**
 * OS CODIGOS DE RECUSA DO CODIGO DA PORTA QUE VIRAM RECIBO.
 *
 * Sao os dois desfechos em que o servico JA DECIDIU: o digito errado (que ja
 * cobrou a tentativa no banco) e a trava depois da quinta. Eles nao sao falha
 * de infraestrutura — sao a resposta do comando —, e por isso o recibo os
 * guarda em vez de deixar a excecao subir de dentro da transacao do kernel.
 *
 * Qualquer OUTRA excecao (404 de entrega alheia, `DELIVERY_CODE_RETRY` do CAS
 * que nao conseguiu cobrar, queda de banco) continua subindo: nao houve
 * desfecho para guardar, a transacao volta atras e a retentativa reexecuta.
 */
const COURIER_CODE_REFUSALS = new Set([
  'DELIVERY_CODE_WRONG',
  'DELIVERY_CODE_LOCKED',
]);

/**
 * A RECUSA DENTRO DO RECIBO — o unico jeito de a tentativa ficar cobrada.
 *
 * O kernel roda o handler DENTRO da transacao dele. Se o handler lancar, a
 * transacao volta atras e leva junto o `deliveryCodeAttempts` que o servico
 * acabou de incrementar: o contador que segura quem adivinha seis digitos
 * nunca sairia de zero. Entao o handler NAO lanca — ele devolve a recusa, o
 * kernel commita (tentativa cobrada + recibo gravado) e quem lanca e o
 * controlador, ja do lado de fora. A retentativa HTTP do MESMO envio rele o
 * recibo e recebe a MESMA recusa sem gastar uma segunda das cinco tentativas.
 */
type CourierCodeRefusal = {
  refused: { status: number; body: Record<string, unknown> };
};

function isCourierCodeRefusal(value: unknown): value is CourierCodeRefusal {
  if (typeof value !== 'object' || value === null) return false;
  const refused = (value as CourierCodeRefusal).refused;
  return (
    typeof refused === 'object' &&
    refused !== null &&
    typeof refused.status === 'number'
  );
}

/** A excecao do servico virando recibo — so os dois desfechos de cima. */
function asCourierCodeRefusal(error: unknown): CourierCodeRefusal | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse();
  if (typeof body !== 'object' || body === null) return null;
  const code = (body as { code?: unknown }).code;
  if (typeof code !== 'string' || !COURIER_CODE_REFUSALS.has(code)) return null;
  return {
    refused: {
      status: error.getStatus(),
      body: body as Record<string, unknown>,
    },
  };
}

/**
 * O RECIBO QUE O JOURNAL GUARDA para um relato aceito: so o desfecho, nunca a
 * vista. Um recibo antigo (`{ ok: true }`) ou de outra forma nao lanca — lancar
 * aqui viraria o 503 de "recibo invalido" numa retentativa que so quer a vista.
 */
type CourierCommandReceipt = {
  ok: true;
  outcome?: CourierCommandOutcome;
  /** A ocorrencia do relato ou do "Entendi" (4.5): so o id, nunca a nota. */
  incidentId?: string;
};

const RECEIPT_INCIDENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

function commandReceiptOf(stored: unknown): CourierCommandReceipt {
  const record =
    typeof stored === 'object' && stored !== null
      ? (stored as { outcome?: unknown; incidentId?: unknown })
      : {};
  const receipt: CourierCommandReceipt = { ok: true };
  if (record.outcome === 'applied' || record.outcome === 'already-applied') {
    receipt.outcome = record.outcome;
  }
  if (
    typeof record.incidentId === 'string' &&
    RECEIPT_INCIDENT_ID.test(record.incidentId)
  ) {
    receipt.incidentId = record.incidentId;
  }
  return receipt;
}

const PUBLIC_HEADERS = {
  cache: ['Cache-Control', 'no-store'],
  robots: ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  referrer: ['Referrer-Policy', 'no-referrer'],
} as const;

/**
 * SO AS CHAVES QUE VIERAM. O DTO pode chegar como `{}` (toque sem corpo), com
 * um campo `undefined` ou com `null` (`@IsOptional` deixa nulo passar, e nulo
 * e "nao disse", nao um valor); espalhar qualquer dos dois no `request` do
 * kernel faria o fingerprint de "sem corpo" e o de "corpo vazio" divergirem
 * por um detalhe de serializacao, e a retentativa de um toque antigo deixaria
 * de casar.
 */
function declarationOf(
  body: CourierDeliveredDeclarationDto | undefined,
): CourierDeliveredDeclaration {
  const declaration: CourierDeliveredDeclaration = {};
  if (body?.paymentMethod != null) {
    declaration.paymentMethod = body.paymentMethod;
  }
  if (body?.tenderedCents != null) {
    declaration.tenderedCents = body.tenderedCents;
  }
  return declaration;
}

/**
 * A TENTATIVA QUE O TOQUE DISSE (envelope v2, Entregas V3 3.3) — com a mesma
 * disciplina de `declarationOf`: so as chaves que vieram, porque ela ENTRA no
 * fingerprint do kernel. O toque do portal antigo (sem corpo) produz `{}` e o
 * fingerprint dele fica exatamente o de antes; o do portal novo fecha sobre a
 * corrida e a tentativa, e a mesma chave com OUTRA tentativa e conflito do
 * kernel, nunca o recibo de outra saida.
 */
function identityOf(
  body: Partial<CourierCommandIdentityDto> | undefined,
): CourierCommandIdentity {
  const identity: CourierCommandIdentity = {};
  if (body?.runId != null) identity.runId = body.runId;
  if (body?.attempt != null) identity.attempt = body.attempt;
  return identity;
}

/**
 * O PAGAMENTO DA PORTA COMO ENTRA NO FINGERPRINT (Entregas V3 4.3): objetos
 * planos, so as chaves que vieram — a mesma disciplina de `declarationOf`. A
 * mesma intencao com OUTRO pagamento ou OUTRA base e conflito do kernel,
 * nunca o recibo de um pagamento que nao foi o dito.
 */
function basisOf(basis: CourierPaymentBasisDto): DoorCommand['basis'] {
  return {
    dueCents: basis.dueCents ?? null,
    state: basis.state,
    declarationRevision: basis.declarationRevision ?? null,
  };
}

function paymentOf(payment: CourierDoorPaymentDto): DoorPaymentInput {
  const plain: {
    outcome: string;
    parts?: { method: string; amountCents: number; tenderedCents?: number }[];
    reasonCode?: string;
  } = { outcome: payment.outcome };
  if (payment.parts != null) {
    plain.parts = payment.parts.map((part) => {
      const entry: {
        method: string;
        amountCents: number;
        tenderedCents?: number;
      } = { method: part.method, amountCents: part.amountCents };
      if (part.tenderedCents != null) entry.tenderedCents = part.tenderedCents;
      return entry;
    });
  }
  if (payment.reasonCode != null) plain.reasonCode = payment.reasonCode;
  return plain;
}

/**
 * A INTENCAO DO CORPO E A DA CHAVE (§1.4): o ultimo pedaco da
 * `Idempotency-Key` do envelope v2. Uma intencao que viaja com a chave de
 * outra e 400 antes do kernel — o recibo de um gesto nunca responde por outro.
 */
function assertIntentMatchesKey(intentId: string, key: string | undefined) {
  const segment = key?.split('.').at(-1);
  if (segment !== intentId) {
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_INTENT_MISMATCH',
      message:
        'A intenção do envio não corresponde à chave. Atualize a página e conclua de novo.',
    });
  }
}

/**
 * O ENVELOPE V2 DO PAGAMENTO do "Entreguei", conferido na borda (Entregas V3
 * 4.3). Nulo = corpo sem base (portal antigo, ou o 3.3 sem pagamento), e o
 * toque segue o caminho de sempre.
 *
 *   - os campos legados junto do pagamento novo: 400
 *     `COURIER_DECLARATION_AMBIGUOUS`;
 *   - pagamento sem a base que o motoboy viu: 400
 *     `COURIER_PAYMENT_BASIS_REQUIRED` — sem ela nao ha CAS contra a porta;
 *   - base sem intencao, ou intencao diferente da chave: 400.
 */
function doorCommandOf(
  body: CourierDeliveredDeclarationDto | undefined,
  key: string | undefined,
): DoorCommand | null {
  const legacy = body?.paymentMethod != null || body?.tenderedCents != null;
  const basis = body?.paymentBasis ?? null;
  const payment = body?.payment ?? null;
  if (legacy && (basis !== null || payment !== null)) {
    throw declarationAmbiguous();
  }
  if (payment !== null && basis === null) {
    throw new BadRequestException({
      code: 'COURIER_PAYMENT_BASIS_REQUIRED',
      message:
        'O pagamento veio sem o valor que a tela mostrava. Atualize a página e conclua de novo.',
    });
  }
  const intentId = body?.intentId ?? null;
  if (intentId !== null) assertIntentMatchesKey(intentId, key);
  if (basis === null) return null;
  if (intentId === null) {
    throw new BadRequestException({
      code: 'COURIER_INTENT_REQUIRED',
      message:
        'O envio veio sem a intenção do toque. Atualize a página e conclua de novo.',
    });
  }
  return {
    intentId,
    basis: basisOf(basis),
    payment: payment === null ? null : paymentOf(payment),
  };
}

/**
 * O RELATO NO FINGERPRINT (4.5): so as chaves que vieram, como os outros. A
 * nota entra — a mesma chave com outro texto e conflito do kernel —, e o
 * journal guarda so o hash do pedido, nunca o texto.
 */
function incidentRequestOf(body: CourierIncidentDto): Record<string, unknown> {
  const request: Record<string, unknown> = {
    intentId: body.intentId,
    kind: body.kind,
  };
  if (body.reasonCode != null) request.reasonCode = body.reasonCode;
  if (body.note != null) request.note = body.note;
  if (body.requestedAction != null) {
    request.requestedAction = body.requestedAction;
  }
  return request;
}

/**
 * A CHAVE DO RELATO E O CORPO DIZEM A MESMA COISA (§2.4): corrida, parada,
 * tentativa e intencao. A divergencia e 400 antes do kernel — o recibo de um
 * relato nunca responde por outro.
 */
function assertIncidentKey(
  key: string | undefined,
  target: {
    runId: string | null;
    deliveryId: string | null;
    attempt: number;
    intentId: string;
  },
) {
  const mismatch = courierIncidentKeyMismatch(key ?? '', target);
  if (mismatch) {
    const { status, ...body } = mismatch;
    throw new HttpException(body, status);
  }
}

/** O que o envelope v2 do pagamento acrescenta ao fingerprint do kernel. */
function doorRequestOf(door: DoorCommand | null): Record<string, unknown> {
  if (door === null) return {};
  const request: Record<string, unknown> = {
    intentId: door.intentId,
    paymentBasis: door.basis,
  };
  if (door.payment !== null) request.payment = door.payment;
  return request;
}

/**
 * O ENVELOPE DO PORTAL ANTERIOR A V3: nem corrida nem tentativa no corpo. E so
 * para ele que a guarda de antes do recibo existe
 * (`assertLegacyStopCommandAllowed`, V3-MIG01).
 */
function isLegacyEnvelope(identity: CourierCommandIdentity): boolean {
  return identity.runId == null && identity.attempt == null;
}

/** O alvo do bloco `command`: o que o toque disse, nulo quando nao disse. */
function commandTarget(
  deliveryId: string | null,
  identity: CourierCommandIdentity,
): CourierPortalCommand['target'] {
  return {
    deliveryId,
    runId: identity.runId ?? null,
    attempt: identity.attempt ?? null,
  };
}

/**
 * O PORTAL DO ENTREGADOR — a fronteira anonima do motoboy.
 *
 * Quinze rotas (as tres de ocorrencia entraram no 4.5 das Entregas V3; as
 * duas do plano atualizado, recebido e ciencia, no 5.7), todas declaradas em
 * `EXPECTED_PUBLIC_ROUTES` do contrato de inventario. O `@PublicRoute` libera
 * do `JwtAuthGuard` global; quem toma o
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
 * nao fazem o acerto (`settledAt` e de `POST /delivery/:id/deliver`, com
 * dinheiro e conta), nao confirmam retorno (`returnedAt` e de
 * `POST /delivery/:id/return`) e nao liberam o entregador. "Entreguei" marca
 * DELIVERED/deliveredAt desde 19/09/2026. Toda escrita e sobre entrega DO PROPRIO entregador da corrida;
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
    'da linha do token. Escreve apenas relatos (chegada, entrega — com a ' +
    'declaracao opcional de como o cliente pagou, que e declaracao e nao ' +
    'recebimento —, retorno relatado, posicao, relato de ocorrencia e ' +
    'confirmacao de instrucao lida) em entregas do proprio ' +
    'entregador; o acerto do dinheiro e a confirmacao de retorno continuam ' +
    'nas rotas autenticadas do operador (recolhimento). ' +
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
    @Optional() private readonly changesChannel?: CourierPortalChanges,
    /*
     * O RECIBO DA CORRIDA (Entregas V3 6.6). `@Optional()` no fim, pelo
     * contrato de sempre (specs constroem por posicao); sem ele as duas rotas
     * do recibo respondem 503 legivel e o resto do portal segue.
     */
    @Optional() private readonly receipts?: DeliveryRunReceiptService,
  ) {}

  /**
   * O CANAL DE MUDANCAS (Entregas V3 3.6): long-poll, e nao socket nem SSE — o
   * socket do painel exige JWT e ~15 KB de cliente; SSE prende slot HTTP/1.1 e
   * precisaria reconferir a revogacao dentro do fluxo.
   *
   * `after` e a revisao da vista que a tela MOSTRA. Maior agora: responde na
   * hora. Senao o pedido fica segurado ate 25 s e volta quando a revisao do
   * entregador sobe (NOTIFY no COMMIT de quem escreveu) ou quando o prazo
   * passa. O corpo e so `{ revision, serverNow }`: a tela rele a vista.
   *
   * Os mesmos guards e o mesmo 404 das irmas — e o link revogado DURANTE a
   * espera tambem vira esse 404, sem clique (V3-SYN07). Teto proprio de 20 por
   * minuto: um pedido a cada 25 s mais as releituras de mudanca seguidas.
   * Instancia cheia: 503 com `Retry-After`. GET: nenhuma politica de
   * idempotencia. A tela so liga o canal que a vista anuncia
   * (`sync.channel = 'changes-v1'`): contra uma API sem esta rota, o 404 de
   * rota inexistente nunca e confundido com revogacao.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @Get(':token/changes')
  async changes(
    @CurrentCourierRun() run: CourierRunContext,
    @Query('after') after: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CourierPortalChange> {
    if (!this.changesChannel) {
      throw new ServiceUnavailableException({
        code: 'COURIER_PORTAL_CHANGES_UNAVAILABLE',
        message: 'Canal de atualização indisponível.',
      });
    }
    // Um inteiro de 0 a 2^31-1, em texto decimal — o `Int` da revisao.
    const cursor = typeof after === 'string' ? Number(after) : Number.NaN;
    if (
      typeof after !== 'string' ||
      !/^\d{1,10}$/.test(after) ||
      cursor > 2_147_483_647
    ) {
      throw new BadRequestException({
        code: 'COURIER_PORTAL_CHANGES_CURSOR_INVALID',
        message: 'Revisão inválida.',
      });
    }
    // O aparelho que foi embora (aba fechada, rede caiu) solta o esperante
    // na hora. `close` da RESPOSTA, e nao do pedido: um GET sem corpo termina
    // de ser lido de imediato, e o `close` do pedido nao diz nada do socket.
    const closed = new AbortController();
    const onClose = () => {
      if (!response.writableFinished) closed.abort();
    };
    response.on('close', onClose);
    try {
      return await this.changesChannel.hold(run, cursor, closed.signal);
    } catch (error) {
      if (error instanceof CourierPortalChangesBusy) {
        response.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      throw error;
    } finally {
      response.off('close', onClose);
    }
  }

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

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @Get(':token/stops/:deliveryId/journey')
  journey(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
  ): Promise<CourierJourneyView> {
    return this.links.readJourney(run, deliveryId);
  }

  /**
   * O RECIBO DA CORRIDA, VISTO PELO ENTREGADOR (Entregas V3 6.6, FIN06): a
   * MESMA projecao da doca e do caixa, reduzida (`toCourierView`) — sem
   * operador, sem o texto do motivo, sem referencia do razao. Antes do
   * recolhimento, a parte pre-recolhimento dela: o que ele apresenta na volta.
   * Corrida de outro entregador, legada ou inexistente: 404. Leitura sob
   * demanda, fora da vista: a tela nao calcula nada, so mostra.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @Get(':token/runs/:runId/receipt')
  runReceipt(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('runId') runId: string,
  ): Promise<CourierRunReceiptView> {
    return this.receiptService().courierReceipt(
      run.tenantId,
      run.branchId,
      run.courierId,
      runId,
    );
  }

  /**
   * AS CORRIDAS DO PROPRIO ENTREGADOR (Entregas V3 6.6, P8): recolhidas ou
   * fechadas, ultimos 30 dias, pagina por cursor assinado. Uma linha por
   * corrida, sem parada e sem dado de cliente.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @Get(':token/runs')
  runs(
    @CurrentCourierRun() run: CourierRunContext,
    @Query() query: CourierRunsQueryDto,
  ): Promise<CourierRunHistoryPage> {
    return this.receiptService().courierRuns(
      run.tenantId,
      run.branchId,
      run.courierId,
      query.cursor,
    );
  }

  private receiptService(): DeliveryRunReceiptService {
    if (!this.receipts) {
      throw new ServiceUnavailableException({
        code: 'COURIER_RECEIPT_UNAVAILABLE',
        message: 'O recibo da corrida esta indisponivel agora.',
      });
    }
    return this.receipts;
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.tracking)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/tracking')
  tracking(
    @CurrentCourierRun() run: CourierRunContext,
    @Body() body: CourierTrackingDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierTrackingView> {
    return runCriticalPublicCommand(
      this.idempotency,
      { tenantId: run.tenantId, branchId: run.branchId },
      {
        scope: COURIER_RUN_IDEMPOTENCY.tracking.scope,
        key,
        request: {
          courierId: run.courierId,
          enabled: body.enabled,
          consentVersion: body.consentVersion,
        },
        resourceType: 'CourierRunToken',
        resourceId: run.linkId,
        serializeResult: () => ({ ok: true }),
        replayResult: () => this.links.readTracking(run),
        handler: () => this.links.setTracking(run, body),
      },
    );
  }

  /**
   * Telemetria enquanto a pagina esta aberta. Atualiza a ultima posicao e,
   * somente com opt-in separado, acrescenta amostras limitadas do trajeto.
   * O timestamp deduplica amostras sob lock por entregador; repeticao nao soma
   * distancia duas vezes. Nao baixa entrega, altera fluxo nem move dinheiro.
   *
   * RESPONDE BARATO, e nao a vista (18/09/2026): duas batidas por minuto por
   * entregador nao podem custar as seis consultas e os ~3 000 calculos de
   * remuneracao de `readRun`. A tela busca a vista nas outras quatro rotas e
   * no seu proprio ritmo; daqui ela leva `serverNow`, que e o relogio que
   * decide o atraso.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @CourierPositionRateLimit()
  @SkipHttpIdempotency({
    reason: 'BOUNDED_TELEMETRY',
    justification:
      'Amostras GPS com timestamp, limite e deduplicacao serializada por entregador; sem transicao de entrega ou efeito financeiro. Repeticoes nao somam distancia.',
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

  /**
   * "Cheguei" numa parada. Idempotente por construcao e por recibo.
   *
   * O corpo e opcional desde o envelope v2 (3.3): a corrida e a tentativa que
   * a tela mostrava (`CourierArrivedDto`). O portal antigo continua mandando
   * sem corpo.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.arrived)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/arrived')
  async arrived(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Headers('idempotency-key') key?: string,
    // Depois da chave, e nao antes: quem ja chamava `(run, id, chave)` — os
    // specs do kernel — continua chamando o mesmo toque sem corpo.
    @Body() body?: CourierArrivedDto,
  ): Promise<CourierPortalCommandView> {
    const identity = identityOf(body);
    // O portal antigo numa saida seguinte: recusa antes do recibo velho.
    if (isLegacyEnvelope(identity)) {
      await this.links.assertLegacyStopCommandAllowed(run, deliveryId);
    }
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.arrived,
      key,
      { deliveryId, ...identity },
      commandTarget(deliveryId, identity),
      () => this.links.reportArrived(run, deliveryId, new Date(), identity),
    );
  }

  /**
   * "Entreguei" numa parada: a entrega, nunca a baixa.
   *
   * O CORPO E OPCIONAL (26/09/2026): a declaracao de como o cliente pagou
   * (`CourierDeliveredDeclarationDto`). Ela ENTRA NO FINGERPRINT do kernel
   * junto com o alvo, e isso e deliberado: a chave do portal e deterministica
   * (`courier.delivered.<id>`), entao a retentativa do MESMO toque — mesma
   * forma, mesma nota — rele o recibo e devolve a vista, enquanto a mesma
   * chave com OUTRA declaracao recebe o conflito do kernel em vez de fingir
   * que gravou o que nao gravou. A tela ja trata esse conflito relendo a
   * rota, e a rota mostra o que de fato ficou.
   *
   * O ENVELOPE V2 (3.3) acrescenta a corrida e a tentativa ao mesmo corpo, e
   * elas tambem entram no fingerprint. A chave do portal novo e da INTENCAO
   * (`courier.v2.deliver.<corrida>.<entrega>.<tentativa>.<gesto>`): o reenvio
   * da mesma intencao rele o recibo; dois aparelhos com chaves diferentes
   * disputam o CAS do servico, e so um fato nasce (V3-CMD08).
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.delivered)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/delivered')
  async delivered(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: CourierDeliveredDeclarationDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    const declaration = declarationOf(body);
    const identity = identityOf(body);
    const door = doorCommandOf(body, key);
    if (isLegacyEnvelope(identity)) {
      await this.links.assertLegacyStopCommandAllowed(run, deliveryId);
    }
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.delivered,
      key,
      { deliveryId, ...declaration, ...identity, ...doorRequestOf(door) },
      commandTarget(deliveryId, identity),
      () =>
        this.links.reportDelivered(
          run,
          deliveryId,
          new Date(),
          declaration,
          identity,
          door,
        ),
    );
  }

  /**
   * A CORRECAO DO PAGAMENTO DA PORTA (Entregas V3 4.3, D2): o motoboy corrige
   * o que declarou enquanto a loja ainda nao acertou. Declaracao, nunca
   * recebimento — nenhum dinheiro se move por aqui.
   *
   * O corpo e o envelope v2 inteiro e obrigatorio: corrida, tentativa,
   * intencao (o ultimo pedaco da chave), a base que a tela mostrava — com a
   * revisao da declaracao, que entra no CAS — e o pagamento. Teto mais
   * apertado que o do "Entreguei": corrigir e excecao.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.payment)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/payment')
  payment(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: CourierDoorPaymentCorrectionDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    const identity = identityOf(body);
    assertIntentMatchesKey(body.intentId, key);
    const door = {
      intentId: body.intentId,
      basis: basisOf(body.paymentBasis),
      payment: paymentOf(body.payment),
    };
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.payment,
      key,
      { deliveryId, ...identity, ...doorRequestOf(door) },
      commandTarget(deliveryId, identity),
      () =>
        this.links.correctDoorPayment(
          run,
          deliveryId,
          door,
          new Date(),
          identity,
        ),
    );
  }

  /**
   * O CODIGO DA PORTA — com recibo, como as irmas, e com CHAVE NOVA A CADA
   * ENVIO.
   *
   * ATE 19/09/2026 ESTA ROTA NAO DECLARAVA POLITICA NENHUMA, e isso nao era
   * uma escolha de desenho: o `HttpIdempotencyInterceptor` e GLOBAL e responde
   * 500 `IDEMPOTENCY_POLICY_MISSING` a todo metodo inseguro sem politica. O
   * campo do codigo nunca funcionou — o motoboy digitava certo e levava 500,
   * com a entrega presa na rua. O comentario que estava aqui explicava por que
   * a rota era "a unica sem chave"; ele descrevia um desenho que o kernel
   * nunca deixou existir.
   *
   * O codigo continua NAO viajando no corpo do "Entreguei": aquele toque usa
   * chave DETERMINISTICA do proprio celular (`courier.delivered.<id>`), e o
   * kernel recusa a mesma chave com corpo diferente — um digito errado
   * prenderia a entrega legitima num 409 de idempotencia.
   *
   * E POR ISSO A CHAVE DAQUI E SORTEADA A CADA ENVIO (ver `verifyDeliveryCode`
   * em `apps/menu/src/courier/api.ts`). Chave deterministica por entrega faria
   * o recibo guardar o desfecho do PRIMEIRO digito errado e devolve-lo para
   * sempre, prendendo a entrega do mesmo jeito. Chave nova por envio faz cada
   * "Conferir" ser um comando proprio; o que o recibo cobre e a RETENTATIVA
   * HTTP do mesmo envio, que assim nao gasta uma segunda das cinco tentativas.
   *
   * O VALOR DIGITADO NAO ENTRA NO `request` DO KERNEL — e isso e deliberado.
   * O fingerprint do comando e um sha256 do payload; com o codigo dentro dele,
   * o journal guardaria um hash de seis digitos sob tenant, filial e entrega
   * conhecidos, que se quebra offline em segundos. O fingerprint fecha sobre
   * `{ deliveryId, courierId }`, e o codigo morre no servico que o confere.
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
   *
   * O ENVELOPE V2 (3.3) nao muda nada disso: a chave continua uma por GESTO
   * (agora `courier.v2.code.<corrida>.<entrega>.<tentativa>.<gesto>`), o
   * reenvio incerto da MESMA intencao rele a MESMA recusa sem gastar outra
   * tentativa, e um gesto novo e um comando novo (V3-CMD05). A corrida e a
   * tentativa entram no fingerprint; o codigo, nunca.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.code)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/code')
  async code(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: CourierDeliveryCodeDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    const identity = identityOf(body);
    if (isLegacyEnvelope(identity)) {
      await this.links.assertLegacyStopCommandAllowed(run, deliveryId);
    }
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.code,
      key,
      { deliveryId, ...identity },
      commandTarget(deliveryId, identity),
      async () => {
        try {
          const verified = await this.links.verifyDeliveryCode(
            run,
            deliveryId,
            body.code,
            new Date(),
            identity,
          );
          return { outcome: verified.outcome };
        } catch (error) {
          // A recusa NAO sobe daqui: subindo, ela levaria a transacao do
          // kernel — e com ela a tentativa que o servico acabou de cobrar.
          const refusal = asCourierCodeRefusal(error);
          if (!refusal) throw error;
          return refusal;
        }
      },
    );
  }

  /**
   * "TIVE UM PROBLEMA" NUMA PARADA (Entregas V3 4.5, INC01/INC05). Relato, nao
   * poder: nenhum dinheiro, nenhum estoque, nenhum estorno sai daqui — o
   * `requestedAction` e so o pedido do motoboy, que a loja encaminha ao dono
   * (INC06). A chave e da intencao do gesto e o corpo tem de dizer a mesma
   * corrida, parada, tentativa e intencao. O recibo guarda `{ outcome,
   * incidentId }`; a nota nunca.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.incident)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/stops/:deliveryId/incidents')
  incident(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('deliveryId') deliveryId: string,
    @Body() body: CourierIncidentDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    const identity = identityOf(body);
    if (identity.attempt == null) {
      throw new BadRequestException({
        code: 'COURIER_INCIDENT_ATTEMPT_REQUIRED',
        message:
          'O relato veio sem a tentativa da entrega. Atualize a página e relate de novo.',
      });
    }
    assertIncidentKey(key, {
      runId: identity.runId ?? null,
      deliveryId,
      attempt: identity.attempt,
      intentId: body.intentId,
    });
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.incident,
      key,
      { deliveryId, ...identity, ...incidentRequestOf(body) },
      commandTarget(deliveryId, identity),
      () =>
        this.links.reportIncident(
          run,
          deliveryId,
          {
            intentId: body.intentId,
            kind: body.kind,
            reasonCode: body.reasonCode ?? null,
            note: body.note ?? null,
            requestedAction: body.requestedAction ?? null,
          },
          identity,
          new Date(),
        ),
    );
  }

  /**
   * "NAO CONSIGO SEGUIR" (Entregas V3 4.5, `COURIER_UNABLE`): a ocorrencia da
   * CORRIDA. `runId` e obrigatorio; a chave e
   * `courier.v2.incident.<corrida>.run.0.<intencao>`.
   */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.runIncident)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/incidents')
  runIncident(
    @CurrentCourierRun() run: CourierRunContext,
    @Body() body: CourierIncidentDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    const runId = body.runId ?? null;
    if (runId === null) {
      throw new BadRequestException({
        code: 'COURIER_INCIDENT_RUN_REQUIRED',
        message:
          'O relato da corrida veio sem a corrida. Atualize a página e relate de novo.',
      });
    }
    assertIncidentKey(key, {
      runId,
      deliveryId: null,
      attempt: 0,
      intentId: body.intentId,
    });
    const scope = identityOf({ runId });
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.runIncident,
      key,
      { ...scope, ...incidentRequestOf(body) },
      commandTarget(null, scope),
      () =>
        this.links.reportRunIncident(
          run,
          runId,
          {
            intentId: body.intentId,
            kind: body.kind,
            note: body.note ?? null,
            requestedAction: body.requestedAction ?? null,
          },
          new Date(),
        ),
    );
  }

  /**
   * "ENTENDI" (Entregas V3 4.5, INC04): o motoboy confirma que leu ESTA
   * instrucao (`instructionSeq` no CAS). A intencao e o ultimo pedaco da chave.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.incidentAck)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/incidents/:incidentId/ack')
  incidentAck(
    @CurrentCourierRun() run: CourierRunContext,
    @Param('incidentId') incidentId: string,
    @Body() body: CourierIncidentAckDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    assertIntentMatchesKey(body.intentId, key);
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.incidentAck,
      key,
      {
        incidentId,
        intentId: body.intentId,
        instructionSeq: body.instructionSeq,
      },
      commandTarget(null, {}),
      () =>
        this.links.ackIncident(
          run,
          incidentId,
          { intentId: body.intentId, instructionSeq: body.instructionSeq },
          new Date(),
        ),
    );
  }

  /**
   * "Voltei": relato em toda entrega sem retorno confirmado. Nao libera.
   *
   * Com o corpo do envelope v2 (`{ runId }`, 3.3) o relato fica dentro DESSA
   * corrida; sem corpo, o portal antigo relata como sempre.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.return)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/return')
  async returned(
    @CurrentCourierRun() run: CourierRunContext,
    @Headers('idempotency-key') key?: string,
    // Depois da chave, como no "Cheguei": `(run, chave)` continua valendo.
    @Body() body?: CourierReturnDto,
  ): Promise<CourierPortalCommandView> {
    const scope = identityOf({ runId: body?.runId });
    // O "Voltei" antigo repete a chave da volta anterior quando a mesma
    // entrega sai de novo como ultima parada: recusa antes do recibo velho.
    if (isLegacyEnvelope(scope)) {
      await this.links.assertLegacyReturnAllowed(run);
    }
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.return,
      key,
      { ...scope },
      commandTarget(null, scope),
      () => this.links.reportReturn(run, new Date(), scope),
    );
  }

  /**
   * A ROTA ATUALIZADA PELA LOJA CHEGOU AO CELULAR (Entregas V3 5.7). A tela
   * manda sozinha quando aplica a vista com a revisao nova; a chave e
   * deterministica por corrida e revisao, entao reenvio e F5 repetem o recibo.
   * Nao sobe a revisao do portal nem a versao da corrida.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.planReceived)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/plan/received')
  planReceived(
    @CurrentCourierRun() run: CourierRunContext,
    @Body() body: CourierPlanStampDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.planReceived,
      key,
      { runId: body.runId, revision: body.revision },
      commandTarget(null, { runId: body.runId }),
      () =>
        this.links.stampPlan(
          run,
          { runId: body.runId, revision: body.revision },
          'received',
        ),
    );
  }

  /**
   * "Entendi" (Entregas V3 5.7): a ciencia da rota atualizada. Nunca e
   * pre-requisito de nada — "Cheguei" e "Entreguei" continuam valendo sem
   * ela. O primeiro toque vence.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @RequireIdempotency(COURIER_RUN_IDEMPOTENCY.planAck)
  @Header(...PUBLIC_HEADERS.cache)
  @Header(...PUBLIC_HEADERS.robots)
  @Header(...PUBLIC_HEADERS.referrer)
  @HttpCode(200)
  @Post(':token/plan/ack')
  planAck(
    @CurrentCourierRun() run: CourierRunContext,
    @Body() body: CourierPlanStampDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierPortalCommandView> {
    return this.command(
      run,
      COURIER_RUN_IDEMPOTENCY.planAck,
      key,
      { runId: body.runId, revision: body.revision },
      commandTarget(null, { runId: body.runId }),
      () =>
        this.links.stampPlan(
          run,
          { runId: body.runId, revision: body.revision },
          'ack',
        ),
    );
  }

  /**
   * O COMANDO DO PORTAL, EM DOIS TEMPOS (Entregas V3 3.1).
   *
   *   1. O kernel roda o handler na transacao dele, e o handler devolve SO o
   *      desfecho (`{ outcome }`). O recibo fecha sobre `{ ok: true, outcome }`:
   *      o journal nunca guarda nome, telefone ou endereco de cliente.
   *   2. DEPOIS de o kernel resolver — ou seja, depois do COMMIT —, a vista e
   *      lida com `readRun`, no primeiro envio E em toda retentativa.
   *
   * POR QUE DEPOIS. A revisao do portal sobe no COMMIT (gatilho adiado); lida
   * dentro do kernel, a vista traria o efeito do toque com a revisao de ANTES
   * dele, e uma leitura atrasada com essa mesma revisao passaria pela regua da
   * tela (V3-SYN01). Depois do commit, a revisao da resposta e a do conteudo
   * — e a leitura pesada deixa de segurar a transacao de escrita.
   *
   * `command.outcome` diz o que aconteceu: `applied`/`already-applied` quando
   * o handler rodou neste pedido; `replayed` quando o kernel devolveu o recibo
   * de um envio anterior sem executar nada (o recibo antigo `{ ok: true }`,
   * sem desfecho, replaya do mesmo jeito).
   *
   * A EXCECAO E A RECUSA DO CODIGO DA PORTA, e ela tambem vira recibo. Nem
   * `serializeResult` nem `replayResult` podem LANCAR: os dois rodam dentro da
   * transacao do kernel, e um throw ali desfaria a tentativa ja cobrada (no
   * caminho de replay ele viraria um 503 de "recibo invalido"). Entao a recusa
   * viaja como VALOR ate aqui fora, e so entao volta a ser excecao — a mesma,
   * letra por letra, no primeiro envio e em toda retentativa dele.
   */
  private async command(
    run: CourierRunContext,
    policy: { scope: string },
    key: string | undefined,
    request: Record<string, unknown>,
    target: CourierPortalCommand['target'],
    handler: () => Promise<CourierCommandReport | CourierCodeRefusal>,
  ): Promise<CourierPortalCommandView> {
    // O desfecho de QUEM EXECUTOU neste pedido. Continua nulo quando o kernel
    // respondeu com o recibo de um envio anterior, sem chamar o handler.
    const execution: { outcome: CourierCommandOutcome | null } = {
      outcome: null,
    };
    const result = await runCriticalPublicCommand<
      CourierCommandReport | CourierCommandReceipt | CourierCodeRefusal
    >(
      this.idempotency,
      { tenantId: run.tenantId, branchId: run.branchId },
      {
        scope: policy.scope,
        key,
        request: { ...request, courierId: run.courierId },
        resourceType: 'CourierRunToken',
        resourceId: run.linkId,
        serializeResult: (value) =>
          isCourierCodeRefusal(value)
            ? value
            : commandReceiptOf({
                outcome: value.outcome,
                incidentId: value.incidentId,
              }),
        replayResult: (stored) =>
          isCourierCodeRefusal(stored) ? stored : commandReceiptOf(stored),
        handler: async () => {
          const outcome = await handler();
          if (!isCourierCodeRefusal(outcome)) {
            execution.outcome = outcome.outcome;
          }
          return outcome;
        },
      },
    );
    if (isCourierCodeRefusal(result)) {
      throw new HttpException(result.refused.body, result.refused.status);
    }
    const command: CourierPortalCommand = {
      outcome: execution.outcome ?? 'replayed',
      target,
    };
    // A ocorrencia do relato (4.5): do handler ou, na retentativa, do recibo.
    const incidentId = commandReceiptOf(result).incidentId;
    if (incidentId) command.incidentId = incidentId;
    const view: CourierPortalView = await this.links.readRun(run);
    return { ...view, command };
  }
}
