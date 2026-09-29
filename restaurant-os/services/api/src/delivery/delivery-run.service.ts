import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockDeliveryForUpdate,
  lockOpenCashRegisterForPayment,
} from '../database/transaction-locks';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { MetricsService } from '../observability/metrics.service';
import { RealtimeService } from '../realtime/realtime.service';
import { releaseCourierIfIdle } from './cancel-delivery-within';
import {
  buildCollectSummary,
  buildDeliveryRunDto,
  legacyRunHead,
  parseRunKey,
  RUN_HEAD_SELECT,
  RUN_STOP_SELECT,
  toRunStopInput,
  type DeliveryRunDto,
  type PlannedPart,
  type RunHeadInput,
  type RunStopInput,
  type StopPlan,
  type StopResolutionInput,
} from './delivery-run-collect';
import {
  changeFundReturnedCents,
  collectCountOf,
  collectResultFromRevision,
  headFromLegacySummary,
  receiptDeclarationRefOf,
  type CollectRunResult,
  type ReceiptHead,
  type ReceiptRevisionStop,
} from './delivery-run-receipt';
import {
  insertReceiptRevisionWithin,
  readReceiptHeadWithin,
} from './delivery-run-receipt-revisions';
import {
  markRunReturnedWithin,
  registerStopReturnWithin,
} from './delivery-run-return';
import type {
  CollectDeliveryRunDto,
  CompleteDeliveryDto,
} from './delivery.dto';
import { DeliveryService, type SettlementOutcome } from './delivery.service';
import { readRunProgress } from './run-progress-reader';
import { userDomainActor } from '../auth/domain-actor';
import {
  autoResolveStopIncidentsWithin,
  ensurePaymentIncidentWithin,
  incidentNotice,
  lockStopIncidentsForCollectWithin,
  openIncidentWithin,
  setIncidentCustodyWithin,
  transitionIncidentWithin,
  type IncidentNotice,
  type IncidentRow,
} from './delivery-incident-write';
import { PAYMENT_INCIDENT_KINDS } from './delivery-incident';
import { DeliveryIncidentService } from './delivery-incident.service';
import { declarationOfAttempt } from './door-payment-read';
import {
  DeliveryPhysicalCompletion,
  type PhysicalEffectsOutcome,
} from './physical-completion';

/**
 * A CORRIDA E O RECOLHIMENTO (26/09/2026).
 *
 * O caminho normal da operacao: o funcionario da central DESPACHA a corrida e
 * RECOLHE o entregador quando ele volta — um clique cada. Recolher e uma
 * declaracao sobre a corrida INTEIRA: o dinheiro das paradas entra no caixa
 * (uma baixa por parada, pelo MESMO nucleo da baixa unitaria), o fundo de troco
 * volta, a presenca da pessoa na loja e registrada e a corrida fecha com um
 * recibo unico. Excecoes (forma desconhecida, caixa fechado, diferenca na
 * contagem) existem e sao resolvidas AQUI, nomeadas — nunca ditam cliques a
 * mais em toda corrida, e nunca sao inventadas para simplificar.
 *
 * O QUE ESTE SERVICO NAO E. Nao e um segundo caminho de dinheiro: a regra de
 * quanto se recebe, como se fecha a conta, quando o estoque sai e como o pedido
 * da loja publica conclui mora em `DeliveryService.settleDeliveryWithin`, e o
 * recolhimento a chama parada a parada dentro da transacao dele. Nao e um
 * segundo caminho de presenca: o carimbo do retorno e a distancia da volta
 * moram em `delivery-run-return.ts`, partilhados com `confirmReturn`. O que ele
 * acrescenta e a ORQUESTRACAO — as travas em ordem, a versao, o recibo, a
 * decisao "acerta agora ou fica pendente" — e o journal de idempotencia do
 * comando.
 *
 * DEPENDE de `DeliveryService`, e nao o contrario: `readOverview` monta as
 * corridas do mapa com o mesmo modulo puro (`delivery-run-collect.ts`), sem
 * passar por aqui, entao nao ha ciclo.
 */

/** Recibo do recolhimento no journal: permanente, como o da baixa unitaria. */
const PERMANENT_COLLECT_IDEMPOTENCY_EXPIRY = new Date(
  '9999-12-31T23:59:59.999Z',
);

/**
 * A resposta do recolhimento. O tipo mora no modulo puro do recibo
 * (`delivery-run-receipt.ts`), que tambem a reconstroi de uma revisao.
 */
export type { CollectRunResult };

/**
 * UM RECOLHIMENTO ANTERIOR da mesma corrida (26/09/2026). A corrida recolhida
 * com acerto pendente (caixa fechado, parada nao recebida) e recolhida de novo
 * depois — e o recibo novo nao pode apagar o que foi CONTADO da primeira vez:
 * o valor, a diferenca e o motivo escrito sao o unico registro de que a nota
 * de 10 faltou na volta do motoboy, e nao no acerto do dia seguinte.
 */
type PreviousCollection = {
  receiptId: string;
  collectedAt: string;
  collectedBy: string | null;
  expectedCashCents: number;
  receivedCashCents: number;
  differenceCents: number;
  note: string | null;
  settlementPendingReason: string | null;
};

/**
 * A COMPOSICAO DO RECIBO, gravada em `DeliveryRun.collectionSummary`. E dela
 * que a resposta do comando e reconstruida no replay e em
 * `GET /delivery/runs/:runId/receipt`. Sem PII: ids, codigos, dinheiro.
 */
type CollectionSummaryJson = {
  schema: 1;
  receiptId: string;
  previousReceiptIds: string[];
  /** Os recolhimentos anteriores, do mais antigo ao mais recente. */
  previousCollections: PreviousCollection[];
  runId: string;
  /** Quando o motoboy foi RECEBIDO: first-write-wins, como `returnedAt`. */
  collectedAt: string;
  collectedBy: string | null;
  returnedAt: string;
  settlement: 'SETTLED' | 'PENDING';
  settlementPendingReason: string | null;
  summaryVersion: string;
  expectedCashCents: number;
  receivedCashCents: number;
  differenceCents: number;
  note: string | null;
  cashSalesCents: number;
  changeFundCents: number;
  prepaidCents: number;
  alreadySettledCents: number;
  electronic: Array<{
    deliveryId: string;
    method: string;
    cents: number;
    declared: boolean;
  }>;
  /** As paradas que o operador declarou NAO RECEBIDAS: devem, sem acerto. */
  notReceived: Array<{ deliveryId: string; remainingCents: number }>;
  /**
   * RECEBIDAS EM PARTE (Entregas V3 4.5, PAY03): o que entrou no razao nesta
   * porta e o que continua devendo. Ausente antes do 4.5.
   */
  partial?: Array<{
    deliveryId: string;
    receivedCents: number;
    openCents: number;
    paymentIds: string[];
  }>;
  /** A mercadoria que voltou e a parada que foi para nova tentativa (4.5). */
  goodsReturned?: Array<{ deliveryId: string; incidentIds: string[] }>;
  /**
   * A CUSTODIA (Entregas V3 4.4): dinheiro da porta que a conta nao devia
   * mais. Entra na especie esperada e nunca na venda. Ausente antes do 4.4.
   */
  custodyCents?: number;
  custody?: Array<{
    deliveryId: string;
    incidentId: string;
    amountCents: number;
    cashMovementId: string;
  }>;
  stops: Array<{
    deliveryId: string;
    code: string;
    kind: StopPlan['kind'];
    remainingCents: number;
    parts: PlannedPart[];
    declared: boolean;
    /** A nota declarada em dinheiro, crua — o que foi dito, nao o cobrado. */
    declaredTenderedCents: number | null;
    settled: boolean;
    paymentStatus: string;
    receivedCents: number | null;
    changeCents: number;
    paymentId: string | null;
  }>;
  closed: boolean;
  legacyMaterialized: boolean;
};

/**
 * POR QUE O ACERTO FICOU PENDENTE, na linha da corrida. `CASH_REGISTER_CLOSED`:
 * nenhum pagamento foi gravado, o caixa estava fechado. `STOP_NOT_RECEIVED`
 * (26/09/2026): as paradas com dinheiro foram acertadas, mas ha parada que o
 * operador declarou nao recebida — entregue, devendo, sem `settledAt`. A
 * corrida so fecha quando essa parada for acertada (ou a conta paga por outro
 * caminho) — "entregue" nao e "dinheiro".
 */
type SettlementPendingReason =
  | 'CASH_REGISTER_CLOSED'
  | 'STOP_NOT_RECEIVED'
  // Entregas V3 4.5 (PAY03): parada recebida em parte, conta aberta pelo resto.
  | 'STOP_PARTIALLY_RECEIVED';

type RunHeadRow = Prisma.DeliveryRunGetPayload<{
  select: typeof RUN_HEAD_SELECT;
}>;
type RunStopRow = Prisma.DeliveryOrderGetPayload<{
  select: typeof RUN_STOP_SELECT;
}>;

/** O que o comando precisa saber ANTES de travar: quem e a corrida e o que travar. */
type LocatedRun = {
  runId: string | null;
  courierId: string;
  dispatchedAt: Date;
  stopIds: string[];
  billIds: string[];
};

@Injectable()
export class DeliveryRunService {
  private readonly logger = new Logger(DeliveryRunService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: DeliveryService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    /*
     * O journal do comando. `@Optional()` pelo mesmo motivo do
     * `DeliveryService`: os specs constroem por posicao. Sem ele o
     * recolhimento continua correto — o claim CAS de cada parada e a versao
     * da corrida impedem a duplicata —, mas a MESMA chave deixa de devolver o
     * mesmo recibo. Em producao o Nest injeta o real.
     */
    @Optional()
    private readonly idempotency?: IdempotencyService,
    /*
     * O contador da compatibilidade P10 (`expectedCashCents: null` com
     * resolucoes). `@Optional()` pelo mesmo contrato: os specs constroem por
     * posicao; em producao o `ObservabilityModule` (global) injeta o real.
     */
    @Optional()
    private readonly metrics?: MetricsService,
    /*
     * As ocorrencias (Entregas V3 4.4): so o AVISO depois do commit mora no
     * servico — a escrita e do modulo `delivery-incident-write`, dentro da
     * transacao do recolhimento. `@Optional()` no FIM pelo contrato de
     * construcao por posicao; `grafo-de-injecao.spec.ts` confere a injecao.
     */
    @Optional()
    private readonly incidents?: DeliveryIncidentService,
  ) {}

  // ======================================================================
  // LEITURA
  // ======================================================================

  /**
   * A corrida pelo id persistido ou pela chave legada
   * (`legacy:<courierId>@<dispatchedAt ISO>`). O grupo legado que ja foi
   * materializado por um recolhimento responde pela corrida persistida — a
   * chave antiga continua abrindo a mesma ficha em vez de virar 404 entre
   * dois refreshes do painel.
   */
  async readRun(
    tenantId: string,
    branchId: string,
    runKey: string,
  ): Promise<DeliveryRunDto> {
    const parsed = this.parseKey(runKey);
    if (parsed.kind === 'PERSISTED') {
      return this.readPersisted(this.prisma, tenantId, branchId, parsed.runId);
    }
    const stops = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        courierId: parsed.courierId,
        dispatchedAt: parsed.dispatchedAt,
      },
      select: RUN_STOP_SELECT,
      orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
    });
    if (stops.length === 0)
      throw new NotFoundException('Corrida não encontrada');
    const runIds = [
      ...new Set(stops.map((stop) => stop.runId).filter(Boolean)),
    ];
    if (runIds.length === 1 && stops.every((stop) => stop.runId)) {
      return this.readPersisted(this.prisma, tenantId, branchId, runIds[0]!);
    }
    const legacy = stops.filter((stop) => !stop.runId);
    const tickets = await this.delivery.runTicketsByOrder(
      tenantId,
      branchId,
      legacy.map((stop) => stop.orderId).filter((id): id is string => !!id),
    );
    return buildDeliveryRunDto(
      legacyRunHead(parsed.courierId, parsed.dispatchedAt),
      legacy.map((stop) =>
        toRunStopInput(stop, stop.orderId ? tickets.get(stop.orderId) : null),
      ),
    );
  }

  /*
   * O RECIBO nao e lido aqui desde o 6.2 (Entregas V3): a unica leitura e
   * `DeliveryRunReceiptService`, a mesma para a doca e para o caixa, e ela
   * continua devolvendo os campos v1 — com `closed`, `settlement` e
   * `settlementPendingReason` do JSON relidos da LINHA da corrida
   * (`receiptV1FieldsOf`), como este servico fazia.
   */

  // ======================================================================
  // O COMANDO: RECOLHER
  // ======================================================================

  /**
   * RECOLHER A CORRIDA. Journal de dominio em `delivery.run.collect` (o mesmo
   * desenho da baixa unitaria): a mesma chave devolve o MESMO recibo; uma
   * resposta perdida depois do commit e recuperada pela corrida cujo
   * `collectionReceiptId` e o id do comando.
   */
  async collect(
    tenantId: string,
    branchId: string,
    runKey: string,
    body: CollectDeliveryRunDto,
    actor: JwtPayload,
    idempotencyKey: string,
    ifMatchVersion: number,
  ): Promise<CollectRunResult> {
    if (actor.tenantId !== tenantId || actor.branchId !== branchId) {
      // O ator vem INTEIRO do JWT porque o fechamento canonico da conta
      // resolve a filial pelo payload (`closeBillWithin`). Mesma guarda da
      // baixa unitaria.
      throw new BadRequestException(
        'O operador não pertence à filial desta corrida',
      );
    }
    const parsed = this.parseKey(runKey);
    const resourceId =
      parsed.kind === 'PERSISTED' ? parsed.runId : runKey.trim();
    if (!this.idempotency) {
      return this.executeCollect(
        tenantId,
        branchId,
        runKey,
        body,
        actor,
        ifMatchVersion,
        { commandId: randomUUID(), journaled: false },
      );
    }
    return this.idempotency.run<CollectRunResult>({
      tenantId,
      branchId,
      scope: MONEY_COMMAND_SCOPES.collectDeliveryRun,
      key: idempotencyKey,
      request: { runKey: runKey.trim(), ifMatchVersion, body },
      expiresAt: PERMANENT_COLLECT_IDEMPOTENCY_EXPIRY,
      resourceType: 'DeliveryRun',
      resourceId,
      recoverResult: ({ id }) => this.recoverCollect(tenantId, branchId, id),
      handler: ({ id }) =>
        this.executeCollect(
          tenantId,
          branchId,
          runKey,
          body,
          actor,
          ifMatchVersion,
          { commandId: id, journaled: true },
        ),
    });
  }

  /**
   * Retry com a MESMA chave depois de um commit cuja resposta se perdeu.
   * Devolver o mesmo 200 e a unica saida que nao recusa o operador nem recolhe
   * duas vezes.
   *
   * A RESPOSTA E A DO PROPRIO GESTO (Entregas V3 6.1, B03). Ate aqui a busca
   * era pela corrida cujo `collectionReceiptId` e o id do comando — e esse
   * campo e reescrito pelo recolhimento seguinte. Depois do acerto (R2), a
   * chave do primeiro recolhimento (R1) nao achava mais nada e o operador
   * levava 409 "resultado desconhecido" por um recolhimento que deu certo. A
   * revisao do recibo guarda o id do comando e nunca e reescrita: e por ela
   * que a resposta volta. O JSON v1 fica para as linhas de antes desta tabela.
   */
  private async recoverCollect(
    tenantId: string,
    branchId: string,
    commandId: string,
  ): Promise<{ result: CollectRunResult } | null> {
    const revision = await this.prisma.deliveryRunReceiptRevision.findFirst({
      where: { tenantId, branchId, commandId },
      select: {
        id: true,
        runId: true,
        kind: true,
        settlement: true,
        settlementPendingReason: true,
        countedCashCents: true,
        differenceCents: true,
        cashSalesCents: true,
        changeFundCents: true,
        body: true,
      },
    });
    if (revision) {
      const result = collectResultFromRevision(revision);
      if (result) return { result };
    }
    const run = await this.prisma.deliveryRun.findFirst({
      where: { tenantId, branchId, collectionReceiptId: commandId },
      select: { id: true, collectionSummary: true },
    });
    if (!run) return null;
    const summary = run.collectionSummary as CollectionSummaryJson | null;
    if (!summary || summary.schema !== 1) return null;
    return { result: this.collectResponse(summary) };
  }

  private async executeCollect(
    tenantId: string,
    branchId: string,
    runKey: string,
    body: CollectDeliveryRunDto,
    actor: JwtPayload,
    ifMatchVersion: number,
    command: { commandId: string; journaled: boolean },
  ): Promise<CollectRunResult> {
    const now = new Date();
    const located = await this.locateRun(tenantId, branchId, runKey);
    const resolutions: StopResolutionInput[] = (body.resolutions ?? []).map(
      (item) => ({
        deliveryId: item.deliveryId,
        // O desfecho explicito (4.5) vence o encoding antigo: "mercadoria
        // voltou" nunca vira "nao recebido" por nao trazer forma.
        outcome: item.outcome,
        /*
         * "NAO RECEBIDO" NO FIO (26/09/2026). O DTO nao tem `kind` (o
         * ValidationPipe global recusa campo fora da classe), entao a decisao
         * viaja pela AUSENCIA de forma: a resolucao que nomeia a parada e nao
         * traz `paymentMethod` nem `payments` e a declaracao explicita de que
         * nada foi recebido naquela porta. O painel de hoje nunca manda uma
         * resolucao sem forma (`buildCollectBody` so emite com forma), entao
         * nada muda por acidente; quem mandar de proposito recebe uma parada
         * entregue, devendo e sem pagamento inventado.
         */
        kind:
          item.outcome === 'GOODS_RETURNED'
            ? undefined
            : item.outcome === 'NOT_RECEIVED' ||
                (!item.paymentMethod &&
                  !(item.payments && item.payments.length > 0))
              ? 'NOT_RECEIVED'
              : undefined,
        paymentMethod: item.paymentMethod,
        tenderedCents: item.tenderedCents,
        payments: item.payments?.map((part) => ({
          method: part.method,
          amountCents: part.amountCents,
          tenderedCents: part.tenderedCents,
        })),
      }),
    );

    const outcome = await this.prisma.$transaction(async (tx) => {
      /*
       * (b) AS TRAVAS, EM ORDEM DETERMINISTA: contas por id, depois entregas
       * por id, depois (so se houver dinheiro a acertar) o caixa FOR SHARE.
       * E a MESMA hierarquia da baixa unitaria (conta -> entrega -> caixa);
       * ordenar por id dentro de cada nivel e o que impede dois recolhimentos
       * (ou um recolhimento e uma baixa unitaria) de se travarem em cruz.
       */
      for (const billId of [...located.billIds].sort()) {
        const locked = await lockBillForUpdate(tx, tenantId, branchId, billId);
        if (!locked) throw new NotFoundException('Conta não encontrada');
      }
      for (const deliveryId of [...located.stopIds].sort()) {
        const locked = await lockDeliveryForUpdate(
          tx,
          tenantId,
          branchId,
          deliveryId,
        );
        if (!locked) throw new NotFoundException('Entrega não encontrada');
      }
      /*
       * (b2) AS OCORRENCIAS ATIVAS DAS PARADAS, logo depois das entregas
       * (Entregas V3 4.4, §6): conta -> entrega -> ocorrencia -> caixa.
       * Nenhum caminho segura uma ocorrencia e depois pede a entrega; o
       * conflito de pagamento que este recolhimento abrir ou repetir ja esta
       * travado aqui.
       */
      // 4.5: tambem as que dizem que a mercadoria esta com o entregador (a
      // volta autorizada, o cancelamento na rua) — o Recolher as recebe.
      const lockedIncidents = await lockStopIncidentsForCollectWithin(
        tx,
        { tenantId, branchId },
        located.stopIds,
      );

      /*
       * (a) A CORRIDA LEGADA GANHA LINHA — depois das travas, de proposito.
       * Materializar antes de travar escreveria nas paradas (uma escrita e
       * uma trava de linha) ANTES de travar as contas, invertendo a
       * hierarquia conta -> entrega e abrindo a porta para um deadlock com a
       * baixa unitaria. Com as paradas ja travadas, a reescrita do `runId` e
       * nossa e de mais ninguem; e se OUTRO recolhimento materializou o grupo
       * entre a nossa leitura e a nossa trava, a releitura o encontra e o
       * comando segue com a corrida dele em vez de criar uma segunda.
       */
      let runId = located.runId;
      let legacyMaterialized = false;
      if (!runId) {
        const linked = await tx.deliveryOrder.findMany({
          where: { tenantId, branchId, id: { in: located.stopIds } },
          select: { id: true, runId: true },
        });
        const existing = [
          ...new Set(linked.map((row) => row.runId).filter(Boolean)),
        ] as string[];
        if (existing.length > 1) {
          throw new ConflictException({
            code: 'DELIVERY_RUN_SPLIT',
            message:
              'As paradas deste grupo foram ligadas a corridas diferentes. Recarregue a Central de Rotas.',
          });
        }
        if (existing.length === 1) {
          runId = existing[0];
        } else {
          runId = randomUUID();
          await tx.deliveryRun.create({
            data: {
              id: runId,
              tenantId,
              branchId,
              courierId: located.courierId,
              dispatchedAt: located.dispatchedAt,
              // Ninguem despachou esta corrida pelo caminho novo: o autor da
              // saida e desconhecido, e nulo e a verdade.
              dispatchedBy: null,
              changeFundCents: null,
            },
          });
          await tx.deliveryOrder.updateMany({
            where: {
              tenantId,
              branchId,
              id: { in: located.stopIds },
              runId: null,
            },
            data: { runId },
          });
          legacyMaterialized = true;
        }
      }

      // (c) RELER TUDO sob trava: a corrida, as paradas, as contas (dentro das
      // paradas) e os tickets. E deste retrato, e nao do que o painel viu, que
      // o resumo e recomputado.
      const run = await tx.deliveryRun.findFirst({
        where: { id: runId, tenantId, branchId },
        select: RUN_HEAD_SELECT,
      });
      if (!run) throw new NotFoundException('Corrida não encontrada');
      const stops = await tx.deliveryOrder.findMany({
        where: { tenantId, branchId, runId },
        select: RUN_STOP_SELECT,
        orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
      });
      const tickets = await this.delivery.runTicketsByOrder(
        tenantId,
        branchId,
        stops.map((stop) => stop.orderId).filter((id): id is string => !!id),
        tx,
      );
      const inputs = stops.map((stop) =>
        toRunStopInput(stop, stop.orderId ? tickets.get(stop.orderId) : null),
      );
      const head: RunHeadInput = { ...run, id: run.id };
      const current = buildDeliveryRunDto(head, inputs);

      /*
       * O ESTADO TERMINAL VEM ANTES DE TUDO (26/09/2026). Ja recolhida E
       * acertada: outra chave nao recolhe de novo, e a resposta certa e "ja foi
       * recolhida, eis o recibo" — mesmo para a tela velha, cuja versao tambem
       * esta atrasada. Checar a versao primeiro devolvia VERSION_CONFLICT com a
       * corrida atual, e o operador via "a corrida mudou, confira" numa
       * corrida que nao tem mais nada a conferir. A corrida recolhida com
       * acerto PENDENTE passa: e exatamente a segunda chamada, com o caixa
       * aberto (ou com a parada nao recebida resolvida), que acerta e fecha.
       */
      if (run.collectedAt && run.settlementPendingReason === null) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_ALREADY_COLLECTED',
          message: 'Esta corrida já foi recolhida.',
          receiptId: run.collectionReceiptId,
        });
      }

      /*
       * A VERSAO QUE O OPERADOR VIU. Um comando com versao velha recolheria um
       * valor que ele nao viu — o 409 carrega a corrida ATUAL para a tela
       * mostrar o numero novo em vez de mandar "tente de novo" no escuro.
       * Para o grupo legado a versao e zero; a materializacao nao a sobe.
       */
      if (run.version !== ifMatchVersion) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_VERSION_CONFLICT',
          message:
            'A corrida mudou desde que a tela foi carregada. Confira o resumo atualizado antes de recolher.',
          current,
        });
      }
      /*
       * O RESUMO QUE O OPERADOR VIU, antes de qualquer resolucao: o hash das
       * entradas (`summaryVersion`) nao depende do que ele decidiu, entao a
       * tela velha e recusada aqui, com a corrida atual. O NUMERO do botao so
       * e conferido depois do plano — ver abaixo.
       */
      if (body.summaryVersion !== current.collect.summaryVersion) {
        throw this.summaryChanged(current);
      }
      // O PLANO com as resolucoes do operador por cima do resumo. O que
      // continuar desconhecido e recusa, nao chute. A parada em rota e
      // conferida NO PLANO (4.5): a ocorrencia aberta que o operador resolve
      // com "mercadoria voltou" deixa de segurar o Recolher.
      const planned = buildCollectSummary(inputs, head, { resolutions });
      const pendingBlockers = planned.collect.blockers.filter(
        (blocker) =>
          blocker.code === 'STOP_PENDING' ||
          blocker.code === 'CODE_PENDING' ||
          blocker.code === 'INCIDENT_OPEN',
      );
      if (pendingBlockers.length > 0) {
        const incidentOpen = pendingBlockers.some(
          (blocker) => blocker.code === 'INCIDENT_OPEN',
        );
        throw new ConflictException({
          code: 'DELIVERY_RUN_STOPS_PENDING',
          message: incidentOpen
            ? 'Há parada em rota com ocorrência aberta: se a mercadoria voltou, marque "Mercadoria voltou" nela antes de recolher.'
            : 'Ainda há parada em rota ou com código da porta pendente nesta corrida.',
          deliveryIds: [
            ...new Set(
              pendingBlockers
                .map((blocker) => blocker.deliveryId)
                .filter((id): id is string => !!id),
            ),
          ],
          incidentOpenIds: pendingBlockers
            .filter((blocker) => blocker.code === 'INCIDENT_OPEN')
            .map((blocker) => blocker.deliveryId)
            .filter((id): id is string => !!id),
        });
      }
      if (planned.collect.unknown.length > 0) {
        throw new BadRequestException({
          code: 'DELIVERY_RUN_PAYMENT_UNKNOWN',
          message:
            'Há parada com valor a receber e forma de pagamento desconhecida. Informe como o cliente pagou em cada uma.',
          deliveryIds: planned.collect.unknown.map((item) => item.deliveryId),
        });
      }
      /*
       * O NUMERO QUE O BOTAO MOSTROU (27/09/2026, Entregas V3 6.0, D-A). Com
       * parada desconhecida o painel mostra o esperado PROJETADO — vendas em
       * dinheiro + fundo + o restante de cada parada que o operador resolveu
       * em dinheiro (`projectedExpectedCashCents`, a unica conta da tela) — e
       * o manda no corpo. Ate aqui ele era comparado com o resumo de ANTES
       * das resolucoes, que e nulo sempre que ha parada desconhecida: todo
       * recolhimento pelo caminho da resolucao morria em 409 SUMMARY_CHANGED.
       * A comparacao certa e com o PLANO, o resumo com as MESMAS resolucoes
       * aplicadas; sem parada desconhecida os dois sao o mesmo numero.
       *
       * COMPATIBILIDADE POR UMA VERSAO (P10): a tela antiga, ainda em cache,
       * manda `null` junto com as resolucoes. Isso so vale quando o resumo
       * mostrado ERA nulo — `null` diante de um numero conhecido continua 409
       * — e deixa rastro (log estruturado sem PII e contador no `/metrics`)
       * para a tolerancia sair quando o contador zerar.
       */
      const legacyNullExpected =
        body.expectedCashCents === null &&
        current.collect.expectedCashCents === null;
      if (
        !legacyNullExpected &&
        body.expectedCashCents !== planned.collect.expectedCashCents
      ) {
        throw this.summaryChanged(current);
      }
      if (legacyNullExpected) {
        this.logger.warn(
          JSON.stringify({
            event: 'collect.legacy_null_expected',
            tenantId,
            branchId,
            runId: run.id,
            resolutions: resolutions.length,
          }),
        );
        this.metrics?.observeDeliveryRunCollectLegacyNullExpected();
      }
      /*
       * O RECOLHIMENTO REPETIDO NAO APAGA O PRIMEIRO (26/09/2026). A corrida
       * recolhida com acerto pendente volta aqui quando o caixa abre. O que
       * foi CONTADO na primeira vez e um fato fisico — o dinheiro que estava
       * na mao do motoboy — e nao muda porque o caixa abriu. Sem um valor novo
       * no corpo, o contado e o de antes (e o motivo escrito vem junto, porque
       * a diferenca e a mesma); nunca o esperado, que faria uma contagem
       * curta virar "bateu" no segundo recibo. Um valor novo no corpo vale
       * como recontagem, e ai o motivo e o do corpo.
       *
       * DE ONDE VEM O "ANTES" (Entregas V3 6.1): da revisao mais recente do
       * recibo — a unica que uma correcao de contagem (6.5) atualiza. Para a
       * corrida recolhida antes desta tabela, do JSON v1, lido como cabeca. Sem
       * correcao as duas fontes dizem o mesmo numero e o mesmo motivo.
       */
      const previous = readPreviousSummary(run.collectionSummary);
      const receiptHead: (ReceiptHead & { id: string }) | null =
        run.receiptSeq > 0
          ? await readReceiptHeadWithin(tx, {
              tenantId,
              branchId,
              runId,
              seq: run.receiptSeq,
            })
          : null;
      const priorHead: ReceiptHead | null =
        receiptHead ??
        (run.collectedAt ? headFromLegacySummary(run.collectionSummary) : null);
      const expectedCashCents = planned.collect.expectedCashCents ?? 0;
      const recounted = body.receivedCashCents !== undefined;
      const receivedCashCents =
        body.receivedCashCents ??
        // "Nada em especie" antes (NOT_APPLICABLE) e zero na mao, como o v1.
        (priorHead ? (priorHead.countedCashCents ?? 0) : undefined) ??
        expectedCashCents;
      const differenceCents = receivedCashCents - expectedCashCents;
      const note =
        body.note?.trim() ||
        (!recounted && priorHead ? priorHead.countReason : null) ||
        null;
      if (differenceCents !== 0 && !note) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_DIFFERENCE_UNRESOLVED',
          message:
            'O valor contado difere do esperado. Escreva o motivo da diferença para registrar o recolhimento.',
          expectedCashCents,
          receivedCashCents,
          differenceCents,
        });
      }

      /*
       * (d) DECIDIR ANTES DE ESCREVER: ha dinheiro da porta a acertar? Entao o
       * caixa precisa estar aberto — travado FOR SHARE, como na baixa unitaria,
       * para nenhum fechamento passar na frente. Sem caixa aberto NAO e erro:
       * o motoboy esta aqui, o retorno e registrado, e o acerto fica
       * explicitamente PENDENTE, sem gravar um unico pagamento. Tudo pre-pago
       * nao pede caixa nenhum: nao se cria recebimento em zero.
       */
      // `DOUBLE_PAID` (4.4) pede caixa quando baixa parte da conta ou quando
      // guarda custodia: os dois sao dinheiro na gaveta.
      const settleable = planned.plan.filter(
        (item) =>
          item.kind === 'CASH' ||
          item.kind === 'ELECTRONIC' ||
          (item.kind === 'DOUBLE_PAID' &&
            (item.parts.length > 0 || item.custodyCents > 0)) ||
          // 4.5: a parte recebida na porta tambem e dinheiro na gaveta.
          (item.kind === 'PARTIAL' && item.parts.length > 0),
      );
      let cashRegister: { id: string } | null = null;
      let registerClosed = false;
      if (settleable.length > 0) {
        cashRegister = await lockOpenCashRegisterForPayment(
          tx,
          tenantId,
          branchId,
        );
        if (!cashRegister) registerClosed = true;
      }
      /*
       * A PARADA NAO RECEBIDA (26/09/2026) nao pede caixa e nao se acerta: ela
       * fica entregue e devendo. As OUTRAS paradas se acertam normalmente — o
       * dinheiro delas entrou. A corrida fica pendente por ela, com a razao
       * propria, ate que a conta seja paga por outro caminho ou a parada seja
       * acertada na unidade (`refreshRunClosureWithin` fecha e limpa).
       * Caixa fechado vence: ai nada foi gravado e o proximo recolhimento
       * refaz tudo.
       */
      const notReceived = planned.plan.filter(
        (item) => item.kind === 'NOT_RECEIVED',
      );
      // PAY03 (4.5): recebida em parte tambem deixa a corrida pendente — a
      // conta segue aberta pelo resto. A precedencia e a do contrato: caixa
      // fechado > nao recebido > recebido em parte.
      const partialStops = planned.plan.filter(
        (item) => item.kind === 'PARTIAL',
      );
      const settlementPendingReason: SettlementPendingReason | null =
        registerClosed
          ? 'CASH_REGISTER_CLOSED'
          : notReceived.length > 0
            ? 'STOP_NOT_RECEIVED'
            : partialStops.length > 0
              ? 'STOP_PARTIALLY_RECEIVED'
              : null;

      const stopById = new Map(stops.map((stop) => [stop.id, stop]));
      // A entrada do plano de cada parada: e dela (e nao de outra leitura) que
      // o recibo tira a declaracao da porta que o plano usou.
      const inputById = new Map(
        inputs.map((input) => [input.deliveryId, input]),
      );

      /*
       * (d2) O ESTOQUE DA CORRIDA INTEIRA, TRAVADO UMA VEZ E EM ORDEM GLOBAL
       * (27/09/2026, R1-4). Cada baixa abaixo consome o estoque do SEU pedido
       * (ON_ITEM_DELIVERED na loja publica, ON_BILL_CLOSED no fechamento da
       * conta) e ordena as travas de ingrediente so dentro dela. Parada a
       * parada, a ordem total da corrida e a ordem da RUA, nao a do id: duas
       * corridas com ingredientes cruzados recolhidas ao mesmo tempo se
       * travavam em cruz (40P01) e o clique unico virava erro. Aqui, antes da
       * primeira baixa, os ingredientes de TODAS as paradas que vao baixar
       * nesta transacao sao travados de uma vez, pela ordem do estoque
       * (`compareIngredientLockOrder`), com a trava que o estoque ja usa. A
       * hierarquia fica conta -> entrega -> caixa -> ingredientes, e nenhuma
       * baixa pede trava nova de ingrediente fora de ordem. Nada e consumido
       * aqui: a baixa continua sendo a do nucleo unico, uma por parada.
       *
       * So as paradas que o laco vai baixar COM conta (`settleDeliveryWithin`):
       * a baixa do pago no aplicativo sem conta nao toca estoque, e com o
       * caixa fechado nada e baixado.
       */
      /*
       * (d1) AS PARADAS QUE JA ACONTECERAM E NAO CONCLUIRAM (V3). Desde a V3 o
       * "Entreguei" conclui e baixa na propria transacao; o que sobra aqui e
       * linha LEGADA (tocada antes da V3) ou pendencia de estoque. Elas entram
       * na pre-trava MESMO com o caixa fechado — sao recuperadas nesta
       * transacao, pelo nucleo, sem depender do dinheiro.
       */
      const physicalPending = await this.delivery.pendingPhysicalEffectsWithin(
        tx,
        tenantId,
        branchId,
        stops.map((stop) => stop.id),
      );
      const settledStockOrderIds = registerClosed
        ? []
        : planned.plan
            .filter(
              (item) =>
                item.kind === 'CASH' ||
                item.kind === 'ELECTRONIC' ||
                item.kind === 'PREPAID' ||
                item.kind === 'DOUBLE_PAID',
            )
            .map((item) => stopById.get(item.deliveryId))
            .filter((stop) => !!stop?.order?.bill?.id)
            .map((stop) => stop?.orderId)
            .filter((orderId): orderId is string => !!orderId);
      const stockOrderIds = [
        ...new Set([
          ...settledStockOrderIds,
          ...physicalPending.map((row) => row.orderId),
        ]),
      ];
      if (stockOrderIds.length > 0) {
        await this.delivery.lockSettlementStockWithin(tx, actor, stockOrderIds);
      }

      // (e) A BAIXA, PARADA A PARADA, pelo nucleo unico. A chave do comando so
      // vai na primeira parcela do primeiro recebimento (unique do razao); as
      // demais ficam amarradas pela transacao e pelo recibo na nota.
      const settledOutcomes: SettlementOutcome[] = [];
      const partnerSettled: Array<{
        id: string;
        courierId: string | null;
        runId: string | null;
      }> = [];
      const stopSummaries: CollectionSummaryJson['stops'] = [];
      // O mesmo retrato para a revisao do recibo, com TODAS as parcelas (D-D).
      const revisionStops: ReceiptRevisionStop[] = [];
      // As paradas cuja baixa passou pelo nucleo da conclusao fisica.
      const settledViaCore = new Set<string>();
      // A custodia e os conflitos de pagamento deste recolhimento (4.4).
      const custodyLines: Array<{
        deliveryId: string;
        incidentId: string;
        amountCents: number;
        cashMovementId: string;
      }> = [];
      const incidentNotices: IncidentNotice[] = [];
      // 4.5: o recebido em parte e a mercadoria que voltou, para o recibo.
      const partialLines: NonNullable<CollectionSummaryJson['partial']> = [];
      const goodsReturnedLines: NonNullable<
        CollectionSummaryJson['goodsReturned']
      > = [];
      const detachedStopIds: string[] = [];
      const incidentById = new Map(
        lockedIncidents.map((incident) => [incident.id, incident]),
      );
      const incidentsOfStop = (deliveryId: string) =>
        [...incidentById.values()].filter(
          (incident) => incident.deliveryId === deliveryId,
        );
      const keep = (row: IncidentRow) => {
        incidentById.set(row.id, row);
        incidentNotices.push(incidentNotice(row));
      };
      const resolutionOf = new Map(
        resolutions.map((entry) => [entry.deliveryId, entry]),
      );
      let keyUsed = false;
      for (const item of planned.plan) {
        const stop = stopById.get(item.deliveryId)!;
        let settledRow: {
          paymentStatus: string;
          amountReceivedCents: number | null;
          changeCents: number;
        } = stop;
        let settledNow = false;
        let paymentId: string | null = null;
        let paymentIds: string[] = [];
        let stopCashRegisterId: string | null = null;
        const settleHere =
          !registerClosed &&
          (item.kind === 'CASH' ||
            item.kind === 'ELECTRONIC' ||
            item.kind === 'PREPAID' ||
            item.kind === 'DOUBLE_PAID');
        if (settleHere) {
          const billId = stop.order?.bill?.id ?? null;
          if (billId) {
            const outcome = await this.delivery.settleDeliveryWithin(tx, {
              tenantId,
              branchId,
              deliveryId: stop.id,
              actor,
              now,
              input: planToInput(item.parts),
              idempotencyKeyId:
                !keyUsed && command.journaled ? command.commandId : null,
              billId,
              source: 'RUN_COLLECT',
              ingredientsPreLocked: true,
              cashRegister,
              paymentNote: `Recebido na entrega ${stop.code} · recolhimento ${command.commandId}`,
              refreshRun: false,
            });
            if (outcome.paymentId) keyUsed = true;
            settledViaCore.add(stop.id);
            settledOutcomes.push(outcome);
            settledRow = outcome.settled;
            paymentId = outcome.paymentId;
            paymentIds = outcome.paymentIds;
            stopCashRegisterId = outcome.cashRegisterId;
            // A PARADA FOI ACERTADA: o "nao recebido" e o "recebido em parte"
            // de qualquer tentativa dela fecham sozinhos (4.5, INC07). Ja
            // travadas no passo (b2).
            for (const row of await autoResolveStopIncidentsWithin(tx, {
              tenantId,
              branchId,
              deliveryId: stop.id,
              attemptNo: null,
              resolution: 'PAYMENT_SETTLED',
              actor: 'system:run-collect',
              now,
              kinds: ['PAYMENT_NOT_RECEIVED', 'PAYMENT_PARTIAL'],
            })) {
              keep(row);
            }
          } else {
            // Sem conta: so o pre-pago comprovado chega aqui (o resto e
            // `UNKNOWN` e ja foi recusado). Mesmo caminho da baixa unitaria
            // do pedido pago no aplicativo.
            const row = await this.delivery.settlePartnerPaidWithin(tx, {
              tenantId,
              branchId,
              deliveryId: stop.id,
              actor,
              now,
              input: {},
              refreshRun: false,
            });
            partnerSettled.push(row);
            settledRow = row;
          }
          settledNow = true;
          if (item.kind === 'DOUBLE_PAID') {
            /*
             * O CONFLITO DE PAGAMENTO (Entregas V3 4.4, PAY07, D3). A conta ja
             * foi baixada acima com o que ela ainda devia; o que a porta
             * recebeu a mais NAO vira venda. A ocorrencia `PAYMENT_CONFLICT`
             * (aberta aqui, ou a que a varredura ja abriu) e encaminhada ao
             * financeiro, e o dinheiro que sobrou entra na gaveta como
             * CUSTODIA, com o id dela na nota. Nenhum fato e apagado: a
             * declaracao e o pagamento online ficam os dois.
             */
            const conflict = await this.openPaymentConflictWithin(tx, {
              tenantId,
              branchId,
              stop,
              plan: item,
              actorId: actor.sub,
              receiptId: command.commandId,
              now,
            });
            incidentNotices.push(incidentNotice(conflict));
            if (item.custodyCents > 0 && cashRegister) {
              const movement = await this.delivery.recordDoorCustodyWithin(tx, {
                tenantId,
                branchId,
                cashRegisterId: cashRegister.id,
                amountCents: item.custodyCents,
                incidentId: conflict.id,
                deliveryId: stop.id,
                collectionReceiptId: command.commandId,
                createdBy: actor.sub,
              });
              custodyLines.push({
                deliveryId: stop.id,
                incidentId: conflict.id,
                amountCents: item.custodyCents,
                cashMovementId: movement.id,
              });
            }
          }
        }
        if (item.kind === 'PARTIAL' && !registerClosed) {
          /*
           * RECEBIDO EM PARTE (Entregas V3 4.5, PAY03 — mudanca de
           * comportamento financeiro): as partes ditas entram no razao pela
           * conta, que fica PARTIALLY_PAID; a parada fica sem `settledAt` e a
           * pendencia `PAYMENT_PARTIAL` leva o resto ao financeiro. Sem
           * desconto e sem receita pela diferenca.
           */
          const billId = stop.order?.bill?.id ?? null;
          let recordedIds: string[] = [];
          if (billId && item.parts.length > 0 && cashRegister) {
            const recorded = await this.delivery.settlePartialDoorPaymentWithin(
              tx,
              {
                tenantId,
                branchId,
                deliveryId: stop.id,
                billId,
                actor,
                parts: item.parts,
                cashRegisterId: cashRegister.id,
                idempotencyKeyId:
                  !keyUsed && command.journaled ? command.commandId : null,
                paymentNote: `Recebido em parte na entrega ${stop.code} · recolhimento ${command.commandId}`,
              },
            );
            if (recorded.paymentIds.length > 0) keyUsed = true;
            recordedIds = recorded.paymentIds;
            paymentIds = recorded.paymentIds;
            paymentId = recorded.paymentIds[0] ?? null;
            settledRow = recorded.row;
            stopCashRegisterId = cashRegister.id;
          }
          const received = item.parts.reduce(
            (sum, part) => sum + part.amountCents,
            0,
          );
          partialLines.push({
            deliveryId: stop.id,
            receivedCents:
              item.parts.length > 0
                ? received
                : (stop.amountReceivedCents ?? 0),
            openCents: Math.max(
              0,
              item.remainingCents - (item.parts.length > 0 ? received : 0),
            ),
            paymentIds: recordedIds,
          });
          const ensured = await ensurePaymentIncidentWithin(tx, {
            tenantId,
            branchId,
            deliveryId: stop.id,
            runId: stop.runId,
            attemptNo: stop.attemptNo,
            courierId: stop.courierId,
            kind: 'PAYMENT_PARTIAL',
            reportedBy: 'system:run-collect',
            data: {
              detectedBy: 'RUN_COLLECT',
              collectionReceiptId: command.commandId,
              receivedCents: received,
            },
            now,
          });
          if (ensured.opened) keep(ensured.incident);
        }
        if (item.kind === 'NOT_RECEIVED') {
          // A pendencia do "nao recebido" (do motoboy ou do operador) e uma
          // ocorrencia que o financeiro encontra (4.5, INC07).
          const ensured = await ensurePaymentIncidentWithin(tx, {
            tenantId,
            branchId,
            deliveryId: stop.id,
            runId: stop.runId,
            attemptNo: stop.attemptNo,
            courierId: stop.courierId,
            kind: 'PAYMENT_NOT_RECEIVED',
            reportedBy: 'system:run-collect',
            data: {
              detectedBy: 'RUN_COLLECT',
              collectionReceiptId: command.commandId,
              remainingCents: item.remainingCents,
            },
            now,
          });
          if (ensured.opened) keep(ensured.incident);
        }
        if (item.kind === 'GOODS_RETURN') {
          /*
           * A MERCADORIA VOLTOU (Entregas V3 4.5, §2.3, INC03). O operador
           * resolveu a ocorrencia aberta com "mercadoria voltou", ou a loja ja
           * tinha autorizado a volta: a comida chega na loja
           * (`RETURNED_TO_STORE`) e a parada vai para a fila como NOVA
           * tentativa. Nunca DELIVERED, nenhum estoque, nenhum dinheiro.
           */
          const touched: string[] = [];
          const inline =
            resolutionOf.get(stop.id)?.outcome === 'GOODS_RETURNED';
          for (const incident of incidentsOfStop(stop.id)) {
            const active = ['OPEN', 'IN_REVIEW', 'ROUTED'].includes(
              incident.status,
            );
            if (
              active &&
              inline &&
              incident.attemptNo === stop.attemptNo &&
              !(PAYMENT_INCIDENT_KINDS as readonly string[]).includes(
                incident.kind,
              )
            ) {
              keep(
                await transitionIncidentWithin(
                  tx,
                  incident,
                  { type: 'RESOLVE', resolution: 'RETURN_TO_STORE' },
                  {
                    actor: actor.sub,
                    now,
                    data: { goodsCustody: 'RETURNED_TO_STORE' },
                    entryData: {
                      goodsCustody: 'RETURNED_TO_STORE',
                      collectionReceiptId: command.commandId,
                    },
                  },
                ),
              );
              touched.push(incident.id);
            } else if (incident.goodsCustody === 'WITH_COURIER') {
              keep(
                await setIncidentCustodyWithin(
                  tx,
                  incident,
                  'RETURNED_TO_STORE',
                  now,
                ),
              );
              touched.push(incident.id);
            }
          }
          if (
            await this.delivery.detachStopForRetryWithin(tx, {
              tenantId,
              branchId,
              deliveryId: stop.id,
            })
          ) {
            detachedStopIds.push(stop.id);
          }
          goodsReturnedLines.push({
            deliveryId: stop.id,
            incidentIds: touched,
          });
        }
        if (item.kind === 'CANCELLED') {
          // Cancelada na rua: a comida que estava com o entregador chegou.
          for (const incident of incidentsOfStop(stop.id)) {
            if (incident.goodsCustody !== 'WITH_COURIER') continue;
            keep(
              await setIncidentCustodyWithin(
                tx,
                incident,
                'RETURNED_TO_STORE',
                now,
              ),
            );
          }
        }
        stopSummaries.push({
          deliveryId: stop.id,
          code: stop.code,
          kind: item.kind,
          remainingCents: item.remainingCents,
          parts: item.parts,
          declared: item.declared,
          declaredTenderedCents: item.declaredTenderedCents,
          settled: settledNow || item.kind === 'SETTLED',
          paymentStatus: settledRow.paymentStatus,
          receivedCents: settledRow.amountReceivedCents,
          changeCents: settledRow.changeCents,
          paymentId,
        });
        revisionStops.push({
          deliveryId: stop.id,
          code: stop.code,
          kind: item.kind,
          remainingCents: item.remainingCents,
          parts: item.parts.map((part) => ({ ...part })),
          declared: item.declared,
          declaredTenderedCents: item.declaredTenderedCents,
          settled: settledNow || item.kind === 'SETTLED',
          paymentStatus: settledRow.paymentStatus,
          receivedCents: settledRow.amountReceivedCents,
          changeCents: settledRow.changeCents,
          paymentIds: [...paymentIds],
          cashRegisterId: stopCashRegisterId,
          declaration: receiptDeclarationRefOf(
            inputById.get(stop.id)?.declaration,
          ),
        });
      }

      /*
       * (e2) A RECUPERACAO DO LEGADO (V3). Parada que ja aconteceu, ficou sem
       * conclusao e NAO vai passar pela baixa agora (caixa fechado, "nao
       * recebido", pre-paga sem conta): o MESMO nucleo, nesta transacao, com
       * os insumos ja pre-travados. Quando isto aplica alguma coisa, houve uma
       * lacuna — e o log diz qual.
       */
      const recoveredOutcomes: PhysicalEffectsOutcome[] = [];
      for (const row of physicalPending) {
        if (settledViaCore.has(row.deliveryId)) continue;
        const recovered = await this.delivery.physical.applyEffectsWithin(tx, {
          tenantId,
          branchId,
          deliveryId: row.deliveryId,
          actor: userDomainActor(actor),
          source: 'RUN_COLLECT',
          ingredientsPreLocked: true,
        });
        if (
          DeliveryPhysicalCompletion.changed(recovered) ||
          recovered.pending
        ) {
          this.logger.warn(
            JSON.stringify({
              event: 'delivery_physical_effects_recovered_on_collect',
              deliveryId: row.deliveryId,
              runId,
              evidence: row.evidence,
              concludedItems: recovered.concludedItemIds.length,
              consumedItems: recovered.consumedItemIds.length,
              pendingReason: recovered.pending?.reason ?? null,
            }),
          );
        }
        recoveredOutcomes.push(recovered);
      }

      /*
       * (f) O RETORNO: presenca da pessoa na loja, em toda parada entregue
       * ainda sem `returnedAt` (releitura porque a baixa acima subiu a versao
       * das paradas que acertou), e na corrida — preservando o relato do
       * motoboy: `courierReportedReturnAt` nao e tocado, e a origem registrada
       * e `COLLECT` porque quem VIU a pessoa foi o operador que recolheu. A
       * distancia da volta e o total percorrido de cada parada sao guardados
       * para a trilha (26/09/2026): sao o dinheiro do entregador, que paga por
       * quilometro, e o caminho unitario ja os registrava por parada.
       */
      const fresh = await tx.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          runId,
          status: 'DELIVERED',
          returnedAt: null,
        },
        select: {
          id: true,
          version: true,
          distanceMeters: true,
          returnDistanceMeters: true,
        },
      });
      const returnedStops: Array<{
        deliveryId: string;
        returnMeters: number;
        totalTravelMeters: number;
      }> = [];
      for (const stop of fresh) {
        const result = await registerStopReturnWithin(tx, {
          tenantId,
          branchId,
          delivery: stop,
          returnedAt: now,
        });
        if (result.updated) {
          returnedStops.push({
            deliveryId: stop.id,
            returnMeters: result.returnMeters,
            totalTravelMeters: result.totalTravelMeters,
          });
        }
      }
      const returnedStopIds = returnedStops.map((stop) => stop.deliveryId);
      const runReturnedNow = await markRunReturnedWithin(tx, {
        tenantId,
        branchId,
        runId,
        returnedAt: now,
        returnedBy: actor.sub,
        source: 'COLLECT',
      });
      const returnedAt = run.returnedAt ?? now;
      if (stops.length > 0) {
        await releaseCourierIfIdle(
          tx,
          tenantId,
          branchId,
          run.courierId,
          // Toda parada desta corrida ja voltou; qualquer id dela serve como
          // "fora esta" — o que sobrar contando e de OUTRA corrida do mesmo
          // entregador, e ai ele continua na rua.
          stops[0].id,
        );
      }

      // (g) A CORRIDA: recibo, especie recolhida, composicao, pendencia e
      // fechamento. Versao sobe UMA vez, por CAS na versao lida — se alguem
      // passou na frente apesar das travas, ninguem sobrescreve nada.
      // `collectedAt`/`collectedBy` sao first-write-wins, como `returnedAt`:
      // quem RECEBEU o motoboy foi quem recolheu da primeira vez; o acerto de
      // depois nao reescreve a hora em que a pessoa esteve na loja.
      const closed = settlementPendingReason === null;
      const collectedAt = run.collectedAt ?? now;
      const collectedBy = run.collectedAt ? run.collectedBy : actor.sub;
      const previousReceiptIds = readPreviousReceiptIds(run.collectionSummary);
      if (run.collectionReceiptId)
        previousReceiptIds.push(run.collectionReceiptId);
      const previousCollections = previous
        ? [
            ...previous.previousCollections,
            {
              receiptId: previous.receiptId,
              collectedAt: previous.collectedAt,
              collectedBy: previous.collectedBy,
              expectedCashCents: previous.expectedCashCents,
              receivedCashCents: previous.receivedCashCents,
              differenceCents: previous.differenceCents,
              note: previous.note,
              settlementPendingReason: previous.settlementPendingReason,
            },
          ]
        : [];
      const summary: CollectionSummaryJson = {
        schema: 1,
        receiptId: command.commandId,
        previousReceiptIds,
        previousCollections,
        runId,
        collectedAt: collectedAt.toISOString(),
        collectedBy,
        returnedAt: returnedAt.toISOString(),
        settlement: closed ? 'SETTLED' : 'PENDING',
        settlementPendingReason,
        summaryVersion: current.collect.summaryVersion,
        expectedCashCents,
        receivedCashCents,
        differenceCents,
        note,
        cashSalesCents: planned.collect.cashSalesCents,
        changeFundCents: planned.collect.changeFundCents,
        prepaidCents: planned.collect.prepaidCents,
        alreadySettledCents: planned.collect.alreadySettledCents,
        electronic: planned.collect.electronic,
        notReceived: notReceived.map((item) => ({
          deliveryId: item.deliveryId,
          remainingCents: item.remainingCents,
        })),
        partial: partialLines.map((line) => ({ ...line })),
        goodsReturned: goodsReturnedLines.map((line) => ({ ...line })),
        custodyCents: custodyLines.reduce(
          (sum, line) => sum + line.amountCents,
          0,
        ),
        custody: custodyLines.map((line) => ({ ...line })),
        stops: stopSummaries,
        closed,
        legacyMaterialized,
      };
      const stamped = await tx.deliveryRun.updateMany({
        where: { id: runId, tenantId, branchId, version: run.version },
        data: {
          collectedAt,
          collectedBy,
          collectedCashCents: receivedCashCents,
          collectionSummary: summary,
          collectionReceiptId: command.commandId,
          settlementPendingReason,
          closedAt: closed ? now : null,
          version: { increment: 1 },
          receiptSeq: { increment: 1 },
        },
      });
      if (stamped.count !== 1) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_VERSION_CONFLICT',
          message: 'Outro operador recolheu esta corrida ao mesmo tempo.',
          current,
        });
      }

      /*
       * (g2) O RECIBO GANHA UMA REVISAO, e a anterior fica como estava
       * (Entregas V3 6.1). Depois do CAS e so de acrescimo: ninguem mais trava
       * nada depois daqui. O id e o do comando — e por ele que a recuperacao de
       * uma resposta perdida acha o recibo DESTE gesto, mesmo depois de outro
       * recolhimento ter reescrito `collectionReceiptId`. O JSON v1 acima
       * continua sendo escrito (compatibilidade por uma versao, P1).
       */
      const count = collectCountOf({
        settlementOfPending: run.collectedAt !== null,
        recounted,
        expectedCashCents,
        receivedCashCents,
        priorCountedCashCents: priorHead
          ? priorHead.countedCashCents
          : undefined,
        note,
      });
      const paymentsWritten = settledOutcomes.some(
        (outcome) => outcome.paymentIds.length > 0,
      );
      await insertReceiptRevisionWithin(tx, {
        id: command.commandId,
        tenantId,
        branchId,
        runId,
        seq: run.receiptSeq + 1,
        kind: run.collectedAt ? 'SETTLEMENT' : 'COLLECT',
        supersedesId: receiptHead?.id ?? null,
        commandId: command.commandId,
        actorId: actor.sub,
        createdAt: now,
        columns: {
          settlement: summary.settlement,
          settlementPendingReason,
          expectedCashCents,
          ...count,
          cashSalesCents: planned.collect.cashSalesCents,
          changeFundCents: run.changeFundCents,
          prepaidCents: planned.collect.prepaidCents,
          electronicCents: planned.collect.electronic.reduce(
            (sum, entry) => sum + entry.cents,
            0,
          ),
          notReceivedCents: summary.notReceived.reduce(
            (sum, item) => sum + item.remainingCents,
            0,
          ),
          cashRegisterIds:
            cashRegister && paymentsWritten ? [cashRegister.id] : [],
          body: {
            schema: 2,
            collectedAt: summary.collectedAt,
            returnedAt: summary.returnedAt,
            summaryVersion: summary.summaryVersion,
            alreadySettledCents: summary.alreadySettledCents,
            electronic: planned.collect.electronic.map((entry) => ({
              ...entry,
            })),
            notReceived: summary.notReceived.map((entry) => ({ ...entry })),
            custody: custodyLines.map((line) => ({ ...line })),
            partial: partialLines.map((line) => ({ ...line })),
            goodsReturned: goodsReturnedLines.map((line) => ({ ...line })),
            stops: revisionStops,
            stopsChanged: [
              ...settledOutcomes.map((outcome) => outcome.settled.id),
              ...partnerSettled.map((row) => row.id),
            ],
            // A pendencia que ESTE acerto encerrou (nula se continua pendente).
            resolvedPendingReason:
              run.collectedAt && closed ? run.settlementPendingReason : null,
            closedByStopId: null,
            legacyMaterialized,
            supersedesLegacyReceiptId: receiptHead
              ? null
              : (run.collectionReceiptId ?? null),
          },
        },
      });

      // (h) A TRILHA, dentro da transacao: por parada baixada (a mesma linha
      // da baixa unitaria, com a corrida e o recibo), o retorno e o
      // recolhimento. Sem PII.
      for (const outcome of settledOutcomes) {
        await this.audit.createWithin(
          tx,
          this.delivery.settlementAuditEntry(
            tenantId,
            branchId,
            actor.sub,
            outcome,
            {
              via: 'RUN_COLLECT',
              collectionReceiptId: command.commandId,
            },
          ),
        );
      }
      for (const row of partnerSettled) {
        await this.audit.createWithin(
          tx,
          this.delivery.partnerSettlementAuditEntry(
            tenantId,
            branchId,
            actor.sub,
            row,
            {
              via: 'RUN_COLLECT',
              collectionReceiptId: command.commandId,
            },
          ),
        );
      }
      if (runReturnedNow) {
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: actor.sub,
          action: 'delivery.run.returned',
          entity: 'DeliveryRun',
          entityId: runId,
          metadata: {
            courierId: run.courierId,
            source: 'COLLECT',
            returnedStopIds,
            // Por parada, o que o caminho unitario grava em
            // `delivery.courier_returned`: a volta e o total percorrido.
            returnedStops,
            courierReportedReturnAt:
              run.courierReportedReturnAt?.toISOString() ?? null,
          },
        });
      }
      for (const line of partialLines) {
        // O RECEBIDO EM PARTE e dinheiro que entrou sem acertar a parada: a
        // trilha diz quanto, por quais pagamentos e quanto ficou devendo.
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: actor.sub,
          action: 'delivery.run.stop_partially_received',
          entity: 'DeliveryOrder',
          entityId: line.deliveryId,
          metadata: {
            runId,
            receiptId: command.commandId,
            code: stopById.get(line.deliveryId)?.code ?? null,
            receivedCents: line.receivedCents,
            openCents: line.openCents,
            paymentIds: line.paymentIds,
          },
        });
      }
      for (const line of goodsReturnedLines) {
        // A COMIDA VOLTOU e a parada foi para a fila: quem recebeu, quando e
        // quais ocorrencias fecharam.
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: actor.sub,
          action: 'delivery.run.goods_returned',
          entity: 'DeliveryOrder',
          entityId: line.deliveryId,
          metadata: {
            runId,
            receiptId: command.commandId,
            code: stopById.get(line.deliveryId)?.code ?? null,
            incidentIds: line.incidentIds,
            detached: detachedStopIds.includes(line.deliveryId),
          },
        });
      }
      for (const item of notReceived) {
        // A DECISAO "NADA FOI RECEBIDO" TEM DONO, HORA E MOTIVO DO SISTEMA:
        // uma parada entregue que segue devendo precisa de trilha propria,
        // porque e a unica prova de que ninguem inventou um recebimento.
        const stop = stopById.get(item.deliveryId)!;
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: actor.sub,
          action: 'delivery.run.stop_not_received',
          entity: 'DeliveryOrder',
          entityId: item.deliveryId,
          metadata: {
            runId,
            receiptId: command.commandId,
            code: stop.code,
            remainingCents: item.remainingCents,
            systemReason: item.unknownReason,
            declaredTenderedCents: item.declaredTenderedCents,
          },
        });
      }
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId: actor.sub,
        action: 'delivery.run.collected',
        entity: 'DeliveryRun',
        entityId: runId,
        metadata: {
          receiptId: command.commandId,
          courierId: run.courierId,
          settlement: summary.settlement,
          settlementPendingReason: summary.settlementPendingReason,
          expectedCashCents,
          receivedCashCents,
          differenceCents,
          cashSalesCents: summary.cashSalesCents,
          changeFundCents: summary.changeFundCents,
          prepaidCents: summary.prepaidCents,
          alreadySettledCents: summary.alreadySettledCents,
          electronicCents: summary.electronic.reduce(
            (sum, e) => sum + e.cents,
            0,
          ),
          notReceivedCents: summary.notReceived.reduce(
            (sum, item) => sum + item.remainingCents,
            0,
          ),
          stopCount: stops.length,
          settledCount: settledOutcomes.length + partnerSettled.length,
          notReceivedCount: notReceived.length,
          partialCount: partialLines.length,
          goodsReturnedCount: goodsReturnedLines.length,
          custodyCents: summary.custodyCents ?? 0,
          custodyCount: custodyLines.length,
          previousCollections: previousCollections.length,
          closed,
          legacyMaterialized,
          previousVersion: run.version,
          version: run.version + 1,
        },
      });
      if (differenceCents !== 0) {
        // A DIFERENCA E REGISTRADA, NUNCA AJUSTADA: a receita gravada e a das
        // paradas; o que faltou ou sobrou na contagem fica aqui, com o motivo.
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: actor.sub,
          action: 'delivery.run.difference',
          entity: 'DeliveryRun',
          entityId: runId,
          metadata: {
            receiptId: command.commandId,
            expectedCashCents,
            receivedCashCents,
            differenceCents,
            note,
          },
        });
      }

      return {
        summary,
        version: run.version + 1,
        // A revisao deste gesto no recibo: o aviso do caixa depois do commit.
        receipt: {
          runId,
          receiptId: command.commandId,
          seq: run.receiptSeq + 1,
        },
        settledOutcomes,
        recoveredOutcomes,
        settledStopIds: [
          ...settledOutcomes.map((outcome) => outcome.settled.id),
          ...partnerSettled.map((row) => row.id),
        ],
        returnedStopIds,
        detachedStopIds,
        custodyLines,
        cashRegisterId: cashRegister?.id ?? null,
        incidentNotices,
      };
    });

    // DEPOIS DO COMMIT: estoque e avisos, por parada e pela corrida.
    for (const settled of outcome.settledOutcomes) {
      await this.delivery.afterSettlementCommitted(
        tenantId,
        branchId,
        actor,
        settled,
      );
    }
    for (const recovered of outcome.recoveredOutcomes) {
      await this.delivery.physical.recordStockAudit(recovered);
      this.delivery.physical.announce(recovered);
    }
    for (const deliveryId of outcome.settledStopIds) {
      if (outcome.settledOutcomes.some((o) => o.settled.id === deliveryId))
        continue;
      this.delivery.announceStopTransition(
        tenantId,
        branchId,
        deliveryId,
        'settle',
      );
    }
    for (const deliveryId of outcome.returnedStopIds) {
      this.delivery.announceStopTransition(
        tenantId,
        branchId,
        deliveryId,
        'return',
      );
    }
    // A mercadoria que voltou: a parada esta de novo na fila (4.5).
    for (const deliveryId of outcome.detachedStopIds) {
      this.delivery.announceStopTransition(
        tenantId,
        branchId,
        deliveryId,
        'unassign',
      );
    }
    // A custodia e movimento de caixa: a gaveta que o caixa confere muda.
    if (outcome.custodyLines.length > 0 && outcome.cashRegisterId) {
      this.delivery.announceCustodyRecorded(
        tenantId,
        branchId,
        outcome.cashRegisterId,
        outcome.custodyLines.map((line) => line.cashMovementId),
      );
    }
    // O conflito de pagamento aberto ou repetido chega a Central (so ids).
    await this.incidents?.notify(
      { tenantId, branchId },
      outcome.incidentNotices,
    );
    this.delivery.announceRunUpdated(
      tenantId,
      branchId,
      outcome.summary.runId,
      outcome.version,
    );
    // O caixa (sala de `cash_register.view`) fica sabendo da revisao nova do
    // recibo — recolhimento ou acerto do pendente (Entregas V3 6.4).
    this.delivery.announceRunReceiptRevised(
      tenantId,
      branchId,
      outcome.receipt,
    );
    return this.collectResponse(outcome.summary);
  }

  // ======================================================================
  // Apoio
  // ======================================================================

  /**
   * O CONFLITO DE PAGAMENTO de uma parada `DOUBLE_PAID` (Entregas V3 4.4): abre
   * a ocorrencia `PAYMENT_CONFLICT` da tentativa (ou repete a que a varredura
   * ja abriu) e a encaminha ao financeiro (`ROUTE` para BILLS). Quem decide
   * entre estornar o online e devolver o dinheiro e o dono, no endpoint dele;
   * a ocorrencia so fecha com a prova (§2.5). A ocorrencia ja esta travada
   * pelo passo (b2); a abertura acontece sob a trava da entrega.
   */
  private async openPaymentConflictWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      stop: RunStopRow;
      plan: StopPlan;
      actorId: string;
      receiptId: string;
      now: Date;
    },
  ): Promise<IncidentRow> {
    const { stop, plan } = input;
    const declaration = declarationOfAttempt(
      stop.doorDeclarations,
      stop.attemptNo,
    );
    const actor = 'system:run-collect';
    const opened = await openIncidentWithin(tx, {
      tenantId: input.tenantId,
      branchId: input.branchId,
      deliveryId: stop.id,
      runId: stop.runId,
      attemptNo: stop.attemptNo,
      courierId: stop.courierId,
      kind: 'PAYMENT_CONFLICT',
      source: 'SYSTEM',
      reportedBy: actor,
      intentId: null,
      data: {
        detectedBy: 'RUN_COLLECT',
        collectionReceiptId: input.receiptId,
        collectedBy: input.actorId,
        declarationId: declaration?.id ?? null,
        remainingCents: plan.remainingCents,
        custodyCents: plan.custodyCents,
        electronicExcessCents: plan.electronicExcessCents,
      },
      now: input.now,
    });
    if (opened.incident.status === 'ROUTED') return opened.incident;
    return transitionIncidentWithin(
      tx,
      opened.incident,
      { type: 'ROUTE' },
      {
        actor,
        now: input.now,
        data: { routedTo: 'BILLS' },
        entryData: { routedTo: 'BILLS', collectionReceiptId: input.receiptId },
      },
    );
  }

  private parseKey(runKey: string) {
    const parsed = parseRunKey(runKey);
    if (!parsed) throw new BadRequestException('Chave de corrida inválida.');
    return parsed;
  }

  /**
   * O resumo que o operador viu nao e mais o do banco (hash das entradas ou
   * o numero do botao). O 409 carrega a corrida ATUAL para a tela redesenhar
   * com o numero novo em vez de mandar "tente de novo" no escuro.
   */
  private summaryChanged(current: DeliveryRunDto) {
    return new ConflictException({
      code: 'DELIVERY_RUN_SUMMARY_CHANGED',
      message:
        'O resumo do recolhimento mudou (pagamento na conta, declaração do entregador). Confira o valor atualizado antes de recolher.',
      current,
    });
  }

  private async readPersisted(
    client: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    branchId: string,
    runId: string,
  ): Promise<DeliveryRunDto> {
    const run = await client.deliveryRun.findFirst({
      where: { id: runId, tenantId, branchId },
      select: RUN_HEAD_SELECT,
    });
    if (!run) throw new NotFoundException('Corrida não encontrada');
    const stops = await client.deliveryOrder.findMany({
      where: { tenantId, branchId, runId },
      select: RUN_STOP_SELECT,
      orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
    });
    const tickets = await this.delivery.runTicketsByOrder(
      tenantId,
      branchId,
      stops.map((stop) => stop.orderId).filter((id): id is string => !!id),
      client,
    );
    const dto = buildDeliveryRunDto(
      { ...run, id: run.id },
      stops.map((stop) =>
        toRunStopInput(stop, stop.orderId ? tickets.get(stop.orderId) : null),
      ),
    );
    // O plano e a referencia (Entregas V3 5.3), no mesmo cliente (a
    // transacao do comando, quando houver): a mesma implementacao do painel.
    const progress = await readRunProgress(client, {
      tenantId,
      branchId,
      runId,
    });
    return progress
      ? { ...dto, plan: progress.plan, progress: progress.progress }
      : dto;
  }

  /**
   * A leitura FORA das travas que descobre o que travar. Ela nunca autoriza
   * nada: tudo e relido dentro da transacao, sob trava, antes de qualquer
   * decisao.
   */
  private async locateRun(
    tenantId: string,
    branchId: string,
    runKey: string,
  ): Promise<LocatedRun> {
    const parsed = this.parseKey(runKey);
    const stopSelect = {
      id: true,
      runId: true,
      courierId: true,
      dispatchedAt: true,
      order: { select: { bill: { select: { id: true } } } },
    } satisfies Prisma.DeliveryOrderSelect;
    if (parsed.kind === 'PERSISTED') {
      const run = await this.prisma.deliveryRun.findFirst({
        where: { id: parsed.runId, tenantId, branchId },
        select: {
          id: true,
          courierId: true,
          dispatchedAt: true,
          stops: { where: { tenantId, branchId }, select: stopSelect },
        },
      });
      if (!run) throw new NotFoundException('Corrida não encontrada');
      return {
        runId: run.id,
        courierId: run.courierId,
        dispatchedAt: run.dispatchedAt,
        stopIds: run.stops.map((stop) => stop.id),
        billIds: run.stops
          .map((stop) => stop.order?.bill?.id)
          .filter((id): id is string => !!id),
      };
    }
    const stops = await this.prisma.deliveryOrder.findMany({
      where: {
        tenantId,
        branchId,
        courierId: parsed.courierId,
        dispatchedAt: parsed.dispatchedAt,
      },
      select: stopSelect,
    });
    if (stops.length === 0)
      throw new NotFoundException('Corrida não encontrada');
    const runIds = [
      ...new Set(stops.map((stop) => stop.runId).filter(Boolean)),
    ];
    if (runIds.length === 1 && stops.every((stop) => stop.runId)) {
      // O grupo ja foi materializado por outro recolhimento: e a corrida dele.
      return this.locateRun(tenantId, branchId, runIds[0]!);
    }
    const legacy = stops.filter((stop) => !stop.runId);
    return {
      runId: null,
      courierId: parsed.courierId,
      dispatchedAt: parsed.dispatchedAt,
      stopIds: legacy.map((stop) => stop.id),
      billIds: legacy
        .map((stop) => stop.order?.bill?.id)
        .filter((id): id is string => !!id),
    };
  }

  private collectResponse(summary: CollectionSummaryJson): CollectRunResult {
    return {
      ok: true,
      receiptId: summary.receiptId,
      runId: summary.runId,
      collectedAt: summary.collectedAt,
      returnedAt: summary.returnedAt,
      settlement: summary.settlement,
      settlementPendingReason: summary.settlementPendingReason,
      cashCollectedCents: summary.receivedCashCents,
      // A regra do fundo devolvido mora no modulo puro do recibo (D-E): e a
      // mesma que reconstroi a resposta a partir de uma revisao.
      changeFundReturnedCents: changeFundReturnedCents({
        countedCashCents: summary.receivedCashCents,
        cashSalesCents: summary.cashSalesCents,
        changeFundCents: summary.changeFundCents,
      }),
      differenceCents: summary.differenceCents,
      closed: summary.closed,
      stops: summary.stops.map((stop) => ({
        deliveryId: stop.deliveryId,
        settled: stop.settled,
        paymentStatus: stop.paymentStatus,
        receivedCents: stop.receivedCents,
        changeCents: stop.changeCents,
      })),
    };
  }
}

/**
 * O plano de uma parada na linguagem da baixa unitaria: uma parcela vira o
 * campo escalar (que se ajusta ao saldo relido sob trava), varias viram a
 * lista. E `settlementParts`, a MESMA conferencia de dinheiro, quem valida.
 */
function planToInput(parts: readonly PlannedPart[]): CompleteDeliveryDto {
  if (parts.length === 0) return {};
  if (parts.length === 1) {
    const [part] = parts;
    return {
      paymentMethod: part.method,
      ...(part.method === 'CASH' ? { tenderedCents: part.tenderedCents } : {}),
    };
  }
  return {
    payments: parts.map((part) => ({
      method: part.method,
      amountCents: part.amountCents,
      tenderedCents: part.tenderedCents,
    })),
  };
}

function readPreviousReceiptIds(summary: Prisma.JsonValue | null): string[] {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
    return [];
  }
  const previous = (summary as Record<string, unknown>).previousReceiptIds;
  return Array.isArray(previous)
    ? previous.filter((value): value is string => typeof value === 'string')
    : [];
}

/**
 * O RECIBO ANTERIOR, quando a corrida ja foi recolhida uma vez (acerto
 * pendente). Le so o que o recolhimento repetido precisa: o contado, a
 * diferenca, o motivo e a lista de recolhimentos ainda mais antigos. Um JSON
 * fora do schema 1 (ou ausente) vale como "nao houve": o comando entao parte
 * do esperado, como no primeiro recolhimento.
 */
function readPreviousSummary(summary: Prisma.JsonValue | null): {
  receiptId: string;
  collectedAt: string;
  collectedBy: string | null;
  expectedCashCents: number;
  receivedCashCents: number;
  differenceCents: number;
  note: string | null;
  settlementPendingReason: string | null;
  previousCollections: PreviousCollection[];
} | null {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
    return null;
  }
  const raw = summary as Record<string, unknown>;
  if (raw.schema !== 1) return null;
  if (
    typeof raw.receiptId !== 'string' ||
    typeof raw.collectedAt !== 'string' ||
    typeof raw.receivedCashCents !== 'number' ||
    typeof raw.expectedCashCents !== 'number'
  ) {
    return null;
  }
  const previousCollections = Array.isArray(raw.previousCollections)
    ? (raw.previousCollections as PreviousCollection[])
    : [];
  return {
    receiptId: raw.receiptId,
    collectedAt: raw.collectedAt,
    collectedBy: typeof raw.collectedBy === 'string' ? raw.collectedBy : null,
    expectedCashCents: raw.expectedCashCents,
    receivedCashCents: raw.receivedCashCents,
    differenceCents:
      typeof raw.differenceCents === 'number'
        ? raw.differenceCents
        : raw.receivedCashCents - raw.expectedCashCents,
    note: typeof raw.note === 'string' ? raw.note : null,
    settlementPendingReason:
      typeof raw.settlementPendingReason === 'string'
        ? raw.settlementPendingReason
        : null,
    previousCollections,
  };
}

export type { RunHeadRow, RunStopRow, RunStopInput };
