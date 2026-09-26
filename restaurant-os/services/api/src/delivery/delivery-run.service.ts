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
  markRunReturnedWithin,
  registerStopReturnWithin,
} from './delivery-run-return';
import type {
  CollectDeliveryRunDto,
  CompleteDeliveryDto,
} from './delivery.dto';
import { DeliveryService, type SettlementOutcome } from './delivery.service';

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

export type CollectRunResult = {
  ok: true;
  receiptId: string;
  runId: string;
  collectedAt: string;
  returnedAt: string;
  settlement: 'SETTLED' | 'PENDING';
  settlementPendingReason: string | null;
  cashCollectedCents: number;
  changeFundReturnedCents: number;
  differenceCents: number;
  closed: boolean;
  stops: Array<{
    deliveryId: string;
    settled: boolean;
    paymentStatus: string;
    receivedCents: number | null;
    changeCents: number;
  }>;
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
  runId: string;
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
  stops: Array<{
    deliveryId: string;
    code: string;
    kind: StopPlan['kind'];
    remainingCents: number;
    parts: PlannedPart[];
    declared: boolean;
    settled: boolean;
    paymentStatus: string;
    receivedCents: number | null;
    changeCents: number;
    paymentId: string | null;
  }>;
  closed: boolean;
  legacyMaterialized: boolean;
};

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

  /** O recibo do recolhimento, para a tela e para quem conferir depois. */
  async receipt(tenantId: string, branchId: string, runKey: string) {
    const parsed = this.parseKey(runKey);
    if (parsed.kind === 'LEGACY') {
      // Um grupo legado, por definicao, nunca foi recolhido: o recolhimento o
      // materializa e a chave passa a ser o id persistido.
      throw new NotFoundException('Esta corrida ainda não foi recolhida');
    }
    const run = await this.prisma.deliveryRun.findFirst({
      where: { id: parsed.runId, tenantId, branchId },
      select: {
        id: true,
        collectedAt: true,
        collectedBy: true,
        collectionReceiptId: true,
        collectionSummary: true,
      },
    });
    if (!run) throw new NotFoundException('Corrida não encontrada');
    if (!run.collectedAt || !run.collectionReceiptId) {
      throw new NotFoundException('Esta corrida ainda não foi recolhida');
    }
    return {
      receiptId: run.collectionReceiptId,
      runId: run.id,
      collectedAt: run.collectedAt.toISOString(),
      collectedBy: run.collectedBy,
      summary: run.collectionSummary,
    };
  }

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
   * Retry com a MESMA chave depois de um commit cuja resposta se perdeu: a
   * corrida carrega o id do comando como recibo, e o recibo tem a composicao
   * inteira. Devolver o mesmo 200 e a unica saida que nao recusa o operador
   * nem recolhe duas vezes.
   */
  private async recoverCollect(
    tenantId: string,
    branchId: string,
    commandId: string,
  ): Promise<{ result: CollectRunResult } | null> {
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
      if (
        body.summaryVersion !== current.collect.summaryVersion ||
        body.expectedCashCents !== current.collect.expectedCashCents
      ) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_SUMMARY_CHANGED',
          message:
            'O resumo do recolhimento mudou (pagamento na conta, declaração do entregador). Confira o valor atualizado antes de recolher.',
          current,
        });
      }
      const pendingStops = current.collect.blockers
        .filter(
          (blocker) =>
            blocker.code === 'STOP_PENDING' || blocker.code === 'CODE_PENDING',
        )
        .map((blocker) => blocker.deliveryId)
        .filter((id): id is string => !!id);
      if (pendingStops.length > 0) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_STOPS_PENDING',
          message:
            'Ainda há parada em rota ou com código da porta pendente nesta corrida.',
          deliveryIds: [...new Set(pendingStops)],
        });
      }
      // Ja recolhida E acertada: outra chave nao recolhe de novo. A corrida
      // recolhida com acerto PENDENTE (caixa fechado) passa: e exatamente a
      // segunda chamada, com o caixa aberto, que acerta e fecha.
      if (run.collectedAt && run.settlementPendingReason === null) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_ALREADY_COLLECTED',
          message: 'Esta corrida já foi recolhida.',
          receiptId: run.collectionReceiptId,
        });
      }

      // O PLANO com as resolucoes do operador por cima do resumo. O que
      // continuar desconhecido e recusa, nao chute.
      const planned = buildCollectSummary(inputs, head, { resolutions });
      if (planned.collect.unknown.length > 0) {
        throw new BadRequestException({
          code: 'DELIVERY_RUN_PAYMENT_UNKNOWN',
          message:
            'Há parada com valor a receber e forma de pagamento desconhecida. Informe como o cliente pagou em cada uma.',
          deliveryIds: planned.collect.unknown.map((item) => item.deliveryId),
        });
      }
      const expectedCashCents = planned.collect.expectedCashCents ?? 0;
      const receivedCashCents = body.receivedCashCents ?? expectedCashCents;
      const differenceCents = receivedCashCents - expectedCashCents;
      const note = body.note?.trim() || null;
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
      const settleable = planned.plan.filter(
        (item) => item.kind === 'CASH' || item.kind === 'ELECTRONIC',
      );
      let cashRegister: { id: string } | null = null;
      let pending = false;
      if (settleable.length > 0) {
        cashRegister = await lockOpenCashRegisterForPayment(
          tx,
          tenantId,
          branchId,
        );
        if (!cashRegister) pending = true;
      }

      // (e) A BAIXA, PARADA A PARADA, pelo nucleo unico. A chave do comando so
      // vai na primeira parcela do primeiro recebimento (unique do razao); as
      // demais ficam amarradas pela transacao e pelo recibo na nota.
      const stopById = new Map(stops.map((stop) => [stop.id, stop]));
      const settledOutcomes: SettlementOutcome[] = [];
      const partnerSettled: Array<{
        id: string;
        courierId: string | null;
        runId: string | null;
      }> = [];
      const stopSummaries: CollectionSummaryJson['stops'] = [];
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
        const settleHere =
          !pending &&
          (item.kind === 'CASH' ||
            item.kind === 'ELECTRONIC' ||
            item.kind === 'PREPAID');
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
              orderOrigin: stop.order?.origin ?? null,
              cashRegister,
              paymentNote: `Recebido na entrega ${stop.code} · recolhimento ${command.commandId}`,
              refreshRun: false,
            });
            if (outcome.paymentId) keyUsed = true;
            settledOutcomes.push(outcome);
            settledRow = outcome.settled;
            paymentId = outcome.paymentId;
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
        }
        stopSummaries.push({
          deliveryId: stop.id,
          code: stop.code,
          kind: item.kind,
          remainingCents: item.remainingCents,
          parts: item.parts,
          declared: item.declared,
          settled: settledNow || item.kind === 'SETTLED',
          paymentStatus: settledRow.paymentStatus,
          receivedCents: settledRow.amountReceivedCents,
          changeCents: settledRow.changeCents,
          paymentId,
        });
      }

      /*
       * (f) O RETORNO: presenca da pessoa na loja, em toda parada entregue
       * ainda sem `returnedAt` (releitura porque a baixa acima subiu a versao
       * das paradas que acertou), e na corrida — preservando o relato do
       * motoboy: `courierReportedReturnAt` nao e tocado, e a origem registrada
       * e `COLLECT` porque quem VIU a pessoa foi o operador que recolheu.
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
      const returnedStopIds: string[] = [];
      for (const stop of fresh) {
        const result = await registerStopReturnWithin(tx, {
          tenantId,
          branchId,
          delivery: stop,
          returnedAt: now,
        });
        if (result.updated) returnedStopIds.push(stop.id);
      }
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
      const closed = !pending;
      const previousReceiptIds = readPreviousReceiptIds(run.collectionSummary);
      if (run.collectionReceiptId)
        previousReceiptIds.push(run.collectionReceiptId);
      const summary: CollectionSummaryJson = {
        schema: 1,
        receiptId: command.commandId,
        previousReceiptIds,
        runId,
        collectedAt: now.toISOString(),
        collectedBy: actor.sub,
        returnedAt: returnedAt.toISOString(),
        settlement: pending ? 'PENDING' : 'SETTLED',
        settlementPendingReason: pending ? 'CASH_REGISTER_CLOSED' : null,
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
        stops: stopSummaries,
        closed,
        legacyMaterialized,
      };
      const stamped = await tx.deliveryRun.updateMany({
        where: { id: runId, tenantId, branchId, version: run.version },
        data: {
          collectedAt: now,
          collectedBy: actor.sub,
          collectedCashCents: receivedCashCents,
          collectionSummary: summary,
          collectionReceiptId: command.commandId,
          settlementPendingReason: pending ? 'CASH_REGISTER_CLOSED' : null,
          closedAt: closed ? now : null,
          version: { increment: 1 },
        },
      });
      if (stamped.count !== 1) {
        throw new ConflictException({
          code: 'DELIVERY_RUN_VERSION_CONFLICT',
          message: 'Outro operador recolheu esta corrida ao mesmo tempo.',
          current,
        });
      }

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
            courierReportedReturnAt:
              run.courierReportedReturnAt?.toISOString() ?? null,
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
          stopCount: stops.length,
          settledCount: settledOutcomes.length + partnerSettled.length,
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
        settledOutcomes,
        settledStopIds: [
          ...settledOutcomes.map((outcome) => outcome.settled.id),
          ...partnerSettled.map((row) => row.id),
        ],
        returnedStopIds,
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
    this.delivery.announceRunUpdated(
      tenantId,
      branchId,
      outcome.summary.runId,
      outcome.version,
    );
    return this.collectResponse(outcome.summary);
  }

  // ======================================================================
  // Apoio
  // ======================================================================

  private parseKey(runKey: string) {
    const parsed = parseRunKey(runKey);
    if (!parsed) throw new BadRequestException('Chave de corrida inválida.');
    return parsed;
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
    return buildDeliveryRunDto(
      { ...run, id: run.id },
      stops.map((stop) =>
        toRunStopInput(stop, stop.orderId ? tickets.get(stop.orderId) : null),
      ),
    );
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
      changeFundReturnedCents: summary.changeFundCents,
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

export type { RunHeadRow, RunStopRow, RunStopInput };
