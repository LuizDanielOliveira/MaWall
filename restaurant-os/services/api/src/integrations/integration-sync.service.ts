import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import {
  BillStatus,
  FiscalDocumentStatus,
  FiscalDocumentType,
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationReconciliationStatus,
  IntegrationRecordOperation,
  IntegrationSyncRunStatus,
  ProviderCommandStatus,
  ProviderCommandType,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  Prisma,
  type IntegrationConnection,
  type IntegrationSyncRun,
  type TenantLifecycleStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import {
  channelSyncIntervalSeconds,
  eventDeliveryMode,
  WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT,
  webhookFallbackIntervalSeconds,
  WEBHOOK_HEALTH_WINDOW_MS,
} from './channel-polling-cadence';
import {
  envReader,
  ninetyNineFoodProductionOpen,
  ninetyNineFoodProductionOpenFor,
} from './ninetynine-food-production';
import { NINETYNINE_FOOD_PROVIDER } from './adapters/ninetynine-food.protocol';
import {
  IFOOD_ORDERS_COMMANDS,
  IFOOD_MANAGEMENT_COMMANDS,
  type IfoodProductionModule,
} from './ifood-production-policy';
import { formatMoney, type Regionalization } from '@restaurant-os/money-core';
import { PrismaService } from '../database/prisma.service';
import { cancelDeliveryWithin } from '../delivery/cancel-delivery-within';
import { releaseOrderItemsWithin } from '../inventory/release-order-items';
import { CANCELLATION_REFUSED_ISSUE_TYPE } from './channel-cancellation-state';
import {
  descendingDateIdWhere,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import { RealtimeService } from '../realtime/realtime.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import { OPEN_POS_CORE_GATE, PosCoreGate } from '../commercial/pos-core.gate';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import { AdapterRegistryService } from './adapter-registry.service';
import {
  channelAccountBlock,
  CHANNEL_ACCOUNT_BLOCKED_ISSUE,
} from './channel-account-gate';
import {
  channelPollingBlock,
  channelPollingVerdict,
  channelStoreAutoCloseArmed,
  channelStoreClosureWindow,
  CHANNEL_STORE_CLOSED_ISSUE,
  CHANNEL_STORE_STILL_OPEN_ISSUE,
  planChannelStoreClosure,
  readChannelStoreClosure,
  type ChannelAccountBlocked,
  type ChannelStoreClosureRecord,
} from './channel-account-quiesce';
import type {
  CanonicalEntityType,
  CanonicalRecord,
} from './contracts/canonical-contract';
import { parseCanonicalRecord } from './contracts/canonical-contract';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type IntegrationAdapter,
} from './contracts/integration-adapter';
import {
  deriveCommandIdempotencyKey,
  isReplaySafe,
} from './provider-command-journal';
import { claimCatalogCommands } from './catalog-command-claim';
import {
  PARTNER_SIGNAL_COMMAND_TYPES,
  partnerSignalHeld,
} from './provider-command-enqueue';
import {
  expireCatalogClaims,
  reconcileCatalogCommands,
  recordCatalogAcceptance,
  writeCatalogOutcome,
} from './catalog-command-settlement';
import { electCatalogCommands } from './catalog-command-election';
import {
  dispatchProviderCommand,
  dispatchCatalogCommandBatch,
  dueProviderCommandsWhere,
  expiredProviderCommandClaimWhere,
  providerCommandOutcomeFields,
  type ProviderCommandRow,
  type ProviderCommandStore,
} from './provider-command-dispatch';
import {
  CATALOG_COMMAND_BATCH_LIMIT,
  catalogCommandBatchId,
  isCatalogBatchCommand,
  isCatalogMutationCommand,
} from './catalog-command-batch';
import {
  resolveAuthority,
  type AuthorityDecision,
} from './integration-authority';
import {
  effectAuthorityDecision,
  isConnectionLive,
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import {
  openChannelBillWithin,
  planChannelBill,
  type ChannelBillLine,
} from './channel-bill';
import {
  channelOrderPrepaid,
  computeChannelFinance,
  courierFromTimeline,
  describePartnerCancellation,
  extractChannelDisputeEvents,
  extractChannelLogisticsIdentity,
  extractChannelPartnerCreatedAt,
  extractChannelPaymentContext,
  extractChannelSchedule,
  extractLogisticsEvents,
  groupOrderStatusEventsByOrder,
  latestCancellationMetadata,
  preparationStartsInFuture,
  groupLogisticsEventsByOrder,
  mergeLogisticsTimeline,
  CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
  PARTNER_COMMITTED_STATUSES,
  PARTNER_CONCLUDED_STATUSES,
  planChannelOrderMaterialization,
  readChannelFinanceRates,
  resolveScheduledPreparationStart,
  type ChannelFinanceRates,
  type ChannelOrderFinance,
  type ChannelOrderPayload,
  type MaterializationPlan,
  type MissingProductMapping,
} from './channel-order-materializer';
import {
  autoCreateMissingProducts,
  autoCreateUnmappedProductsEnabled,
} from './channel-auto-products';
import {
  channelStationDetour,
  raiseChannelStationIssue,
  settleChannelStationIssues,
} from './channel-item-station';
import {
  channelStationRoute,
  findDefaultStation,
} from '../products/sale-availability';
import { CatalogReconciliationService } from './catalog-reconciliation.service';
import { registerImmediateCommandDrain } from './channel-availability.service';
import { ChannelFinanceReconciliationService } from './channel-finance-reconciliation.service';
import { ChannelLogisticsReporterService } from './channel-logistics-reporter.service';
import { ChannelOrderProgressService } from './channel-order-progress.service';
import { ChannelReviewsService } from './channel-reviews.service';
import { applyChannelDriverRequestEvents } from './channel-shipping.service';
import {
  autoAcceptEnabled,
  ChannelOrderReviewService,
} from './channel-order-review.service';
import { ChannelScheduledOrdersService } from './channel-scheduled-orders.service';
import {
  errorCode,
  IntegrationConnectionsService,
} from './integration-connections.service';
import {
  canonicalChecksum,
  maskFiscalAccessKey,
  sanitizeFiscalPayload,
  stableStringify,
} from './fiscal-projection';
import { INTEGRATION_RECORD_WINNER_ORDER_SQL } from './integration-record-winner';
import {
  channelOriginForProvider,
  isPartnerDelivery,
  partnerDeliveryLabel,
} from '../orders/channel-origin';
import {
  type ChannelScheduleFacts,
  readyClockColumns,
  readyClockForNewTickets,
} from '../kitchen/ready-clock-context';

export { stableStringify };

export interface StartSyncInput {
  tenantId: string;
  branchId: string;
  publicId: string;
  stream: string;
  trigger: string;
}

export interface IntegrationSyncProcessingLimits {
  pageSize: number;
  maxPages: number;
  maxItems: number;
  maxWallClockMs: number;
  pullTimeoutMs: number;
  leaseMs: number;
}

const DEFAULT_SYNC_LIMITS: IntegrationSyncProcessingLimits = {
  pageSize: 20,
  maxPages: 50,
  maxItems: 2_500,
  maxWallClockMs: 5 * 60_000,
  pullTimeoutMs: 45_000,
  leaseMs: 2 * 60_000,
};
const MAX_SYNC_ATTEMPTS = 5;
const WEBHOOK_HANDLE_TIMEOUT_MS = 30_000;
/**
 * Processador assincrono dos recibos de webhook (P1-4).
 *
 * Lease do processador: parser (ate WEBHOOK_HANDLE_TIMEOUT_MS) + persistencia
 * com folga. Vencido sem fechar o recibo, o proximo tick reivindica de novo —
 * e assim que um crash no meio do processamento se recupera.
 *
 * Reagendamento dos erros retryable (404 do detalhe, 5xx/429, timeout):
 * 1 s, 2 s, 4 s — o mesmo escalonamento do retry de 404 do polling. Na
 * quinta reivindicacao (1 da rota + 4 do processador) o recibo fica FAILED
 * e o polling, que nao confirma o evento ate ler o detalhe, resolve.
 */
const WEBHOOK_RECEIPT_PROCESS_LEASE_MS = WEBHOOK_HANDLE_TIMEOUT_MS + 30_000;
export const WEBHOOK_RECEIPT_RETRY_DELAYS_MS: readonly number[] = [
  1_000, 2_000, 4_000,
];
export const WEBHOOK_RECEIPT_MAX_ATTEMPTS =
  1 + WEBHOOK_RECEIPT_RETRY_DELAYS_MS.length + 1;
/** Recibos por tick. O tick e de 1 s e cada recibo custa um GET no parceiro. */
const WEBHOOK_RECEIPT_BATCH_SIZE = 10;
/**
 * Intervalo PROPRIO da varredura de escoamento, como os demais satelites do
 * ciclo. O job roda a cada segundo e a varredura toca todas as conexoes vivas:
 * na cadencia do job ela dobraria o custo de banco do ciclo sem comprar nada,
 * porque o SLA em jogo e de 8 minutos.
 */
const COMMAND_DRAIN_SWEEP_INTERVAL_MS = 5_000;

/*
 * ===========================================================================
 * WEBHOOK x POLLING — o recuo explicito (29/08/2026)
 * ===========================================================================
 * Ver `IntegrationSyncService.pollingIntervalSecondsFor` para a decisao
 * inteira. Aqui ficam so os numeros.
 */

/**
 * Quanto tempo sem NENHUM recibo de webhook para considerar o webhook doente
 * e devolver o polling a cadencia cheia.
 *
 * Tres minutos: o iFood emite KEEPALIVE, entao uma loja com webhook de pe
 * recebe algo bem antes disso mesmo sem pedido nenhum. Uma janela mais curta
 * ficaria oscilando entre as duas cadencias numa madrugada tranquila; uma
 * mais longa deixaria a loja depender por minutos de um endpoint morto.
 */
export {
  eventDeliveryMode,
  WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT,
  webhookFallbackIntervalSeconds,
  WEBHOOK_HEALTH_WINDOW_MS,
};

export const PROVIDER_WEBHOOK_LIMITS_BY_VERSION = {
  1: { maxRecords: 100 },
} as const;
export const CURRENT_PROVIDER_WEBHOOK_CONTRACT_VERSION = 1 as const;

/**
 * Eleicao das conexoes que ESCOAM comandos: a mesma de `enqueueDueConnections`.
 * PAUSED e DISCONNECTED sao decisao do operador; DEGRADED continua tendo
 * pedido para responder. Uma constante so, usada pela varredura e pelo
 * escoamento imediato (`drainConnectionNow`), para os dois nunca divergirem.
 */
const DRAINABLE_CONNECTION_WHERE: Prisma.IntegrationConnectionWhereInput = {
  status: {
    in: [
      IntegrationConnectionStatus.ACTIVE,
      IntegrationConnectionStatus.DEGRADED,
    ],
  },
};

const DRAINABLE_CONNECTION_SELECT = {
  id: true,
  tenantId: true,
  branchId: true,
  provider: true,
  adapterVersion: true,
  executionRevision: true,
  mode: true,
  secretRef: true,
  config: true,
} as const;

type DrainableConnection = Prisma.IntegrationConnectionGetPayload<{
  select: typeof DRAINABLE_CONNECTION_SELECT;
}>;

@Injectable()
export class IntegrationSyncService {
  /** Relogio da varredura de escoamento; ver COMMAND_DRAIN_SWEEP_INTERVAL_MS. */
  private lastCommandDrainSweepMs = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly entitlements: EntitlementsService,
    private readonly realtime: RealtimeService,
    // Opcionais NO FIM da lista: os specs constroem o servico com cinco
    // argumentos posicionais e continuam validos. Os dois jobs pegam carona
    // no ciclo do scheduler de integracao (processPending) em vez de ganhar
    // um scheduler proprio — mesmo padrao do enqueueDueConnections.
    @Optional()
    private readonly financeReconciliation?: ChannelFinanceReconciliationService,
    @Optional()
    private readonly logisticsReporter?: ChannelLogisticsReporterService,
    // Homologacao onda 1: agendados abrem cozinha pelo relogio (tick abaixo) e
    // o CFM de outro sistema promove o pedido local pelo MESMO pipeline do
    // aceite humano — sem o servico injetado, os dois degradam para "espera a
    // proxima varredura", nunca quebram a sincronizacao.
    @Optional()
    private readonly scheduledOrders?: ChannelScheduledOrdersService,
    @Optional()
    private readonly channelOrderReview?: ChannelOrderReviewService,
    // Onda 3: o espelho das AVALIACOES da loja no parceiro. Mesmo padrao dos
    // outros satelites — tick no fim de processPending, @Optional() aqui,
    // try/catch isolado la. Sem ele injetado nada quebra: a tela de
    // avaliacoes simplesmente nao recebe linhas novas.
    @Optional()
    private readonly channelReviews?: ChannelReviewsService,
    // Os dois passos do ciclo do pedido que nao tinham chamador
    // (START_PREPARATION e DISPATCH_ORDER). Mesmo padrao dos outros satelites —
    // tick no fim de processPending, @Optional() aqui, try/catch isolado la.
    @Optional()
    private readonly orderProgress?: ChannelOrderProgressService,
    // A conferencia do CARDAPIO contra o parceiro (preco, nome,
    // disponibilidade e item que so existe la). Mesmo padrao dos outros
    // satelites — tick no fim de processPending, @Optional() aqui, try/catch
    // isolado la. Sem ele injetado nada quebra: a tela de pendencias
    // simplesmente nao recebe divergencia de catalogo.
    @Optional()
    private readonly catalogReconciliation?: CatalogReconciliationService,
    /**
     * O EIXO COMERCIAL DO PORTAO DE CONTA DO CANAL (`channel-account-gate.ts`).
     *
     * Nao e `@Optional()` e nao e opcional por tipo: o `design:paramtypes`
     * continua declarando `PosCoreGate`, o Nest resolve o token de verdade
     * (`CommercialModule` ja o exporta, e este servico ja injeta o
     * `EntitlementsService` do mesmo modulo) e o boot explode se o provider
     * sumir — `grafo-de-injecao.spec.ts` monta o AppModule inteiro e e quem
     * prova isso. O valor padrao existe pelo mesmo motivo, palavra por
     * palavra, do `OPEN_POS_CORE_GATE`: os specs constroem este servico com
     * CINCO argumentos posicionais, e um parametro novo obrigatorio quebraria
     * suites que nada tem a ver com encerramento de conta.
     */
    private readonly posCoreGate: PosCoreGate = OPEN_POS_CORE_GATE,
    @Optional() private readonly config?: ConfigService,
    @Optional()
    private readonly productionGrants?: IfoodProductionGrantsService,
  ) {
    // O "86" da tela precisa refletir no parceiro em ate 2 s, e a varredura
    // roda a cada 5 s. Este servico e quem sabe escoar uma conexao; o de
    // disponibilidade (registrado em outros modulos, sem acesso a este) avisa
    // por esta funcao de processo quando acabou de enfileirar. Ver
    // `drainConnectionNow`.
    registerImmediateCommandDrain((connectionId, tenantId) =>
      this.drainConnectionNow(connectionId, tenantId),
    );
  }

  async start(input: StartSyncInput) {
    const connection = await this.connections.findScoped(
      input.tenantId,
      input.branchId,
      input.publicId,
    );
    this.connections.assertConnectionSecretScope(connection);
    this.connections.assertConnectionExecutionPolicy(connection);
    await this.assertEntitled(connection.tenantId, connection.provider);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    assertConnectionActiveForRequest(connection.status);
    const stream = normalizeStream(input.stream);
    await this.assertProductionOrders(connection, stream);
    assertAdapterStream(adapter, stream);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-sync:${connection.id}`}, 0)) IS NULL AS "locked"`,
      );
      const active = await tx.integrationSyncRun.findFirst({
        where: {
          connectionId: connection.id,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      if (active) {
        if (active.stream === stream) return active;
        throw new ConflictException({
          code: 'INTEGRATION_SYNC_ALREADY_RUNNING',
          message: 'Ja existe uma sincronizacao ativa para esta conexao.',
        });
      }
      const cursor = await tx.integrationSyncCursor.findUnique({
        where: {
          connectionId_stream: { connectionId: connection.id, stream },
        },
      });
      // "Sincronizar agora" logo depois de um polling NAO faz um segundo GET
      // dentro dos 30 s (P1-5): a execucao nasce agendada para `ultimo + 30 s`
      // e o scheduler a roda na hora. O botao continua "funcionando" — o
      // operador ve a execucao PENDING com o horario — sem virar infracao
      // de uso indevido no parceiro.
      const availableAt = scheduledAvailableAt(
        stream,
        await lastPollInstant(tx, connection.id, stream),
        new Date(),
      );
      return tx.integrationSyncRun.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          stream,
          trigger: input.trigger.slice(0, 80),
          adapterVersion: adapter.contractVersion,
          executionRevision: connection.executionRevision,
          status: IntegrationSyncRunStatus.PENDING,
          cursorBefore: cursor?.cursor,
          ...(availableAt ? { availableAt } : {}),
        },
      });
    });
  }

  async replay(input: StartSyncInput & { actorId: string; reason: string }) {
    const connection = await this.connections.findScoped(
      input.tenantId,
      input.branchId,
      input.publicId,
    );
    this.connections.assertConnectionSecretScope(connection);
    this.connections.assertConnectionExecutionPolicy(connection);
    await this.assertEntitled(connection.tenantId, connection.provider);
    assertConnectionActiveForRequest(connection.status);
    const stream = normalizeStream(input.stream);
    const reason = normalizeReplayReason(input.reason);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    assertAdapterStream(adapter, stream);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-sync:${connection.id}`}, 0)) IS NULL AS "locked"`,
      );
      const active = await tx.integrationSyncRun.findFirst({
        where: {
          connectionId: connection.id,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      if (active) {
        throw new ConflictException({
          code: 'INTEGRATION_REPLAY_ALREADY_RUNNING',
          message: 'Ja existe uma sincronizacao ativa para esta conexao.',
        });
      }
      const cursor = await tx.integrationSyncCursor.findUnique({
        where: {
          connectionId_stream: { connectionId: connection.id, stream },
        },
      });
      if (!cursor) {
        throw new ConflictException({
          code: 'INTEGRATION_REPLAY_CURSOR_MISSING',
          message:
            'Execute a sincronizacao inicial antes de solicitar um replay completo.',
        });
      }
      const reset = await tx.integrationSyncCursor.updateMany({
        where: {
          id: cursor.id,
          version: cursor.version,
          updatedAt: cursor.updatedAt,
        },
        data: {
          cursor: null,
          watermark: null,
          version: { increment: 1 },
        },
      });
      if (reset.count !== 1) {
        throw new ConflictException({
          code: 'INTEGRATION_REPLAY_CURSOR_CHANGED',
          message: 'O cursor mudou durante a preparacao do replay.',
        });
      }
      const run = await tx.integrationSyncRun.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          stream,
          trigger: `replay:user:${input.actorId}`.slice(0, 80),
          adapterVersion: adapter.contractVersion,
          executionRevision: connection.executionRevision,
          replayFromStart: true,
          status: IntegrationSyncRunStatus.PENDING,
          cursorBefore: cursor.cursor,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          userId: input.actorId,
          action: 'integration.sync.replay_requested',
          entity: 'IntegrationConnection',
          entityId: connection.id,
          before: {
            stream,
            cursor: cursor.cursor,
            cursorVersion: cursor.version,
          },
          after: {
            runId: run.id,
            cursor: null,
            cursorVersion: cursor.version + 1,
            adapterVersion: adapter.contractVersion,
          },
          metadata: { reason },
        },
      });
      return run;
    });
  }

  /**
   * Enfileira uma sincronizacao para cada conexao ativa cujo intervalo venceu.
   *
   * POR QUE ISTO EXISTE. `processPending` so CONSOME execucoes que ja existem;
   * ate aqui, quem as criava era o botao da tela. Isso significa que o pedido
   * do marketplace so aparecia quando alguem clicava — e no iFood tem
   * consequencia dupla: alem de o pedido nao chegar, a loja SAI DO AR. A
   * documentacao do parceiro condiciona o status online a um polling em no
   * maximo 30 segundos.
   *
   * O guard contra empilhamento e essencial: sem ele, um provedor lento
   * acumularia uma execucao por ciclo e a fila cresceria sem limite enquanto a
   * anterior ainda roda.
   *
   * 30/08/2026 — A CONTA CORTADA PAROU DE CUSTAR. Ate aqui esta varredura era
   * cega ao `lifecycleStatus`: um cliente suspenso a mao pela plataforma
   * continuava gastando 2.880 chamadas/dia do orcamento do APLICATIVO, que e
   * compartilhado por todos os clientes. O veredito, as tres saidas
   * (POLL/DRAIN/QUIESCE) e o porque de a recusa nao poder lancar estao em
   * `channel-account-quiesce.ts`.
   */
  async enqueueDueConnections(nowValue = new Date()) {
    if (this.isProduction() && !this.productionEnabled())
      return { enqueued: 0, connections: 0, quiesced: 0 };
    const intervalSeconds = channelSyncIntervalSeconds();

    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        status: {
          in: [
            IntegrationConnectionStatus.ACTIVE,
            IntegrationConnectionStatus.DEGRADED,
          ],
        },
      },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        provider: true,
        adapterVersion: true,
        executionRevision: true,
        // 29/08/2026: os dois campos que decidem se o polling RECUA — ver
        // `pollingIntervalSecondsFor`.
        webhookSecretRef: true,
        config: true,
        // 30/08/2026: os dois que faltavam para montar o `AdapterContext` de
        // um comando de fechar/reabrir loja sem uma segunda ida ao banco.
        mode: true,
        secretRef: true,
      },
    });

    // OS DOIS LOTES DO PORTAO DE QUIESCENCIA, fora do laco de proposito.
    //
    // Uma consulta por conexao a cada 30 s multiplicaria o custo de banco da
    // varredura pelo tamanho da frota para responder a mesma pergunta. As duas
    // sao escopadas aos tenants DESTE lote — nunca a tabela inteira.
    const lifecycleByTenant = await this.tenantLifecycleFor(connections);
    const closureByConnection = await this.storeClosuresFor(connections);

    let enqueued = 0;
    let quiesced = 0;
    for (const connection of connections) {
      if (
        this.isProduction() &&
        !(
          connection.provider === 'ifood' &&
          (await this.productionGrants?.hasGrant(connection))
        )
      )
        continue;
      const adapter = this.registry.get(connection.provider);
      // Sem stream nao ha o que sincronizar. Um adapter so de escrita nao deve
      // gerar execucao vazia a cada ciclo.
      const stream = adapter.streams[0];
      if (!stream) continue;
      // So webhook (99Food): o polling sairia vazio a cada ciclo.
      if (adapter.webhookOnly === true) continue;

      const block = channelPollingBlock(
        lifecycleByTenant.get(connection.tenantId),
      );
      const closedByUs = closureByConnection.get(connection.id) ?? null;
      // O passo de FECHAR A LOJA roda para toda conexao cuja conta esta
      // cortada, e o de REABRIR para toda conexao saudavel que nos fechamos —
      // ou seja, ele nao depende do veredito de polling. Uma conexao em modo
      // WEBHOOK continua recebendo pedido depois de silenciada, e e justamente
      // ela que mais precisa da loja fechada. Nunca derruba a varredura: uma
      // loja que nao fechou nao pode impedir as outras de sincronizar.
      if (!this.isProduction() && (block || closedByUs)) {
        await this.applyStoreClosure(connection, block, closedByUs, nowValue);
      }
      if (block) {
        const verdict = channelPollingVerdict(
          block,
          await this.channelWorkInFlight(connection),
        );
        if (verdict.action === 'QUIESCE') {
          quiesced += 1;
          continue;
        }
        // DRAIN: segue polando, com o custo assumido, ate o ultimo pedido em
        // voo receber seu terminal. Nenhum pedido NOVO vira venda — disso ja
        // cuida `channelAccountBlock`, dentro da transacao que grava.
        if (verdict.action === 'DRAIN') {
          accountQuiesceLogger.warn(
            `Polling mantido para conta bloqueada: tenant=${connection.tenantId} ` +
              `conexao=${connection.id} ` +
              `estado=${verdict.accountState ?? 'SEM_LINHA_DE_TENANT'} ` +
              `pedidos_em_voo=${verdict.inFlight}.`,
          );
        }
      }

      const inFlight = await this.prisma.integrationSyncRun.count({
        where: {
          connectionId: connection.id,
          stream,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
      });
      if (inFlight > 0) continue;

      // RECUO DO POLLING QUANDO O WEBHOOK ESTA DE PE (29/08/2026) — ver
      // `pollingIntervalSecondsFor`. Cadencia por CONEXAO, nao global.
      const connectionIntervalSeconds = await this.pollingIntervalSecondsFor(
        connection,
        stream,
        intervalSeconds,
        nowValue,
      );
      // Folga so no polling de eventos (`orders`): e o unico com piso.
      const dueBefore = new Date(
        nowValue.getTime() -
          connectionIntervalSeconds * 1_000 -
          (stream === 'orders' ? POLLING_SCHEDULE_MARGIN_MS : 0),
      );

      // O intervalo e medido do ULTIMO GET de polling (`lastPollAt`), nao do
      // `createdAt` da execucao: a execucao pode esperar na fila antes de
      // rodar, e uma retentativa faz um segundo GET com o mesmo `createdAt`
      // — nos dois casos o relogio antigo liberava um polling cedo demais.
      const lastPollAt = await lastPollInstant(
        this.prisma,
        connection.id,
        stream,
      );
      if (lastPollAt && lastPollAt > dueBefore) continue;

      await this.prisma.integrationSyncRun.create({
        data: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          stream,
          // Mesma convencao do disparo manual (`user:<id>`), para a auditoria
          // distinguir o que o operador pediu do que o relogio pediu.
          trigger: 'schedule:channel-poll',
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          availableAt: nowValue,
        },
      });
      enqueued += 1;
    }
    return { enqueued, connections: connections.length, quiesced };
  }

  /**
   * `tenantId -> lifecycleStatus` das conexoes deste lote, em UMA consulta.
   *
   * `Tenant` e modelo GLOBAL no contrato de isolamento (nao tem `tenantId`
   * proprio) e o `select` traz UMA coluna escalar alem do id — nenhuma relacao
   * entra na varredura. Conexao cujo tenant nao voltar fica FORA do mapa, e o
   * ausente vale POLL: ver a assimetria medida em `channelPollingBlock`.
   */
  private async tenantLifecycleFor(
    connections: ReadonlyArray<{ tenantId: string }>,
  ): Promise<Map<string, TenantLifecycleStatus>> {
    const tenantIds = [...new Set(connections.map((c) => c.tenantId))];
    if (tenantIds.length === 0) return new Map();
    const rows = await this.prisma.tenant.findMany({
      where: { id: { in: tenantIds } },
      select: { id: true, lifecycleStatus: true },
    });
    return new Map(rows.map((row) => [row.id, row.lifecycleStatus]));
  }

  /**
   * `connectionId -> pausa que NOS criamos`, em UMA consulta.
   *
   * A leitura vai pela chave unica `(connectionId, executionRevision,
   * issueKey)` com `connectionId` na frente, entao o `in` usa o indice em vez
   * de varrer a tabela de pendencias a cada 30 s. `tenantId` entra no filtro
   * porque este e um job de plataforma: cross-tenant de proposito, mas nunca
   * alem dos tenants do proprio lote.
   */
  private async storeClosuresFor(
    connections: ReadonlyArray<{ id: string; tenantId: string }>,
  ): Promise<Map<string, ChannelStoreClosureRecord>> {
    if (connections.length === 0) return new Map();
    const rows = await this.prisma.integrationReconciliationIssue.findMany({
      where: {
        tenantId: { in: [...new Set(connections.map((c) => c.tenantId))] },
        connectionId: { in: connections.map((c) => c.id) },
        issueKey: CHANNEL_STORE_CLOSED_ISSUE,
        status: IntegrationReconciliationStatus.OPEN,
      },
      select: { connectionId: true, actual: true },
    });
    const map = new Map<string, ChannelStoreClosureRecord>();
    for (const row of rows) {
      const record = readChannelStoreClosure(row.actual);
      if (record) map.set(row.connectionId, record);
    }
    return map;
  }

  /**
   * Pedidos JA materializados desta conexao que ainda esperam terminal.
   *
   * E o numero que separa DRAIN de QUIESCE, e ele so e perguntado para conta
   * ja bloqueada — conta saudavel nao paga esta consulta. `orderId != null` e
   * o que distingue "virou venda" de espelho puro; `materializedAt` seria o
   * campo intuitivo e o errado, porque ele fica preenchido para sempre,
   * inclusive depois de o pedido terminar.
   *
   * `REMOVED_BY_SOURCE` entra na lista de fora ao lado dos terminais, e ele
   * NAO e um terminal: e "a fonte apagou este registro". Um vinculo assim
   * nunca vai receber evento nenhum, e conta-lo como trabalho vivo prenderia a
   * conexao em DRAIN — polando para sempre uma conta cortada. O stream do
   * iFood e DELTA e nao produz DELETE (por isso `baselineStreams` e vazio),
   * entao hoje isto e defesa em profundidade para o proximo provedor.
   */
  private async channelWorkInFlight(connection: {
    id: string;
    tenantId: string;
  }): Promise<number> {
    return this.prisma.channelOrderLink.count({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        orderId: { not: null },
        externalStatus: {
          notIn: [...Object.keys(TERMINAL_ORDER_STATUS), 'REMOVED_BY_SOURCE'],
        },
      },
    });
  }

  /**
   * FECHAR (ou REABRIR) A LOJA NO PARCEIRO — item (A) de
   * `channel-account-quiesce.ts`.
   *
   * O plano e puro e mora la; aqui ficam so as tres coisas que tocam o mundo:
   * o kill switch, a chamada ao adapter e a pendencia. A ordem importa e e a
   * mesma de toda escrita no provedor nesta casa (ver `ChannelMerchantService`):
   * `COMMAND_PROVIDER` primeiro, efeito depois, registro por ultimo.
   *
   * NUNCA LANCA. Uma loja que nao fechou nao pode derrubar a varredura das
   * outras — e, principalmente, nao pode impedir o passo seguinte, que e parar
   * de gastar o orcamento compartilhado. A pendencia continua OPEN e a proxima
   * varredura tenta de novo.
   *
   * O CUSTO, CONTADO. Este passo roda so para conexao de conta cortada (ou que
   * nos fechamos), e gasta 2 leituras do kill switch mais 1 upsert por ciclo.
   * A conexao quiescente deixa de pagar as 3 consultas que pagava (contagem de
   * execucao em voo, ultimo polling, criacao do run), entao o custo LOCAL fica
   * praticamente igual — e o custo no PARCEIRO, que e o compartilhado entre
   * todos os clientes, vai a zero.
   *
   * A CHAMADA HTTP mora aqui dentro, no meio de uma varredura que precisa ser
   * rapida, e isso e um risco assumido e limitado: ela so acontece com a chave
   * ARMADA (desligada por padrao) e no maximo uma vez a cada 7 dias por conta
   * cortada, com o timeout e o disjuntor por host do proprio transporte.
   */
  private async applyStoreClosure(
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      provider: string;
      adapterVersion: number;
      executionRevision: number;
      mode: IntegrationConnection['mode'];
      secretRef: string | null;
      config: Prisma.JsonValue | null;
    },
    block: ChannelAccountBlocked | null,
    closedByUs: ChannelStoreClosureRecord | null,
    now: Date,
  ): Promise<void> {
    try {
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as StoreInterruptionCapable;
      const createInterruption = adapter.createInterruption?.bind(adapter);
      const deleteInterruption = adapter.deleteInterruption?.bind(adapter);
      const killSwitch = resolveKillSwitch(
        await loadKillSwitchInput(this.prisma, {
          tenantId: connection.tenantId,
          connectionId: connection.id,
        }),
        'COMMAND_PROVIDER',
      );
      const plan = planChannelStoreClosure({
        blocked: block !== null,
        armed: channelStoreAutoCloseArmed(process.env),
        mayCommandProvider: killSwitch.allowed,
        adapterSupportsInterruption: Boolean(
          createInterruption && deleteInterruption,
        ),
        closedByUs,
        nowMs: now.getTime(),
      });

      if (plan.action === 'NONE') return;

      if (plan.action === 'OFFER') {
        // A ACAO OFERECIDA, E O REGISTRO DE ELA NAO TER SIDO USADA. O upsert
        // mantem `firstSeenAt` (desde quando a loja continua aberta) e move
        // `lastSeenAt` (continua verdade agora) — os dois numeros que dizem ha
        // quanto tempo o consumidor esta pedindo comida que nao vai sair.
        await this.raiseStoreClosureIssue(connection, {
          issueKey: CHANNEL_STORE_STILL_OPEN_ISSUE,
          severity: 'CRITICAL',
          expected: { storeClosedAtPartner: true },
          actual: {
            accountState: block?.accountState ?? null,
            offeredAt: now.toISOString(),
            notClosedBecause: plan.reason,
            killSwitchReason: killSwitch.reason,
          },
        });
        return;
      }

      // O plano so devolve CLOSE/REOPEN quando `adapterSupportsInterruption`
      // era verdadeiro; a guarda existe para o compilador, nao para o fluxo.
      if (!createInterruption || !deleteInterruption) return;
      const context = this.connections.context(connection);
      if (plan.action === 'CLOSE') {
        const window = channelStoreClosureWindow(now.getTime(), plan.minutes);
        const created = await createInterruption(context, {
          description: plan.description,
          start: window.start,
          end: window.end,
        });
        const interruptionId =
          typeof created?.id === 'string' ? created.id : '';
        if (!interruptionId) {
          // 2xx sem id: a pausa PODE existir e nao temos como remove-la. Nao
          // gravamos registro nenhum — gravar um id vazio faria a reabertura
          // chamar o parceiro com lixo. A oferta volta a ficar de pe.
          throw new IntegrationAdapterError(
            'CHANNEL_STORE_CLOSURE_ID_ABSENT',
            'O parceiro aceitou a pausa sem devolver o id.',
          );
        }
        await this.raiseStoreClosureIssue(connection, {
          issueKey: CHANNEL_STORE_CLOSED_ISSUE,
          severity: 'WARNING',
          expected: { storeClosedAtPartner: true },
          actual: {
            interruptionId,
            expiresAtMs: window.expiresAtMs,
            accountState: block?.accountState ?? null,
            closedAt: window.start,
          },
        });
        await this.resolveStoreClosureIssue(
          connection,
          CHANNEL_STORE_STILL_OPEN_ISSUE,
          'Loja fechada no parceiro pela plataforma.',
          now,
        );
        accountQuiesceLogger.warn(
          `Loja fechada no parceiro por conta bloqueada: tenant=${connection.tenantId} ` +
            `conexao=${connection.id} pausa=${interruptionId} ate=${window.end}.`,
        );
        return;
      }

      // REOPEN. `removed:false` (404 do parceiro) tambem encerra o registro: a
      // pausa nossa ja nao existe, e manter a linha OPEN faria a proxima
      // varredura pedir de novo a remocao de algo que nao esta la — chamada
      // gasta num endpoint medido para confirmar o que o 404 ja disse.
      const outcome = await deleteInterruption(context, plan.interruptionId);
      const removed =
        outcome && typeof outcome === 'object' && 'removed' in outcome
          ? outcome.removed === true
          : true;
      await this.resolveStoreClosureIssue(
        connection,
        CHANNEL_STORE_CLOSED_ISSUE,
        removed
          ? 'Conta reativada: a pausa criada pela plataforma foi removida.'
          : 'Conta reativada: a pausa criada pela plataforma ja nao existia.',
        now,
      );
      accountQuiesceLogger.log(
        `Loja reaberta apos reativacao da conta: tenant=${connection.tenantId} ` +
          `conexao=${connection.id} pausa=${plan.interruptionId} removida=${removed}.`,
      );
    } catch (error) {
      accountQuiesceLogger.warn(
        `Fechamento/reabertura de loja nao concluido: tenant=${connection.tenantId} ` +
          `conexao=${connection.id} erro=${errorCode(error)}.`,
      );
    }
  }

  /** Pendencia de CONEXAO: sem `externalId`, sem `entityType`, sem pedido. */
  private async raiseStoreClosureIssue(
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      executionRevision: number;
    },
    input: {
      issueKey: string;
      severity: 'CRITICAL' | 'WARNING';
      expected: Prisma.InputJsonValue;
      actual: Prisma.InputJsonValue;
    },
  ): Promise<void> {
    await this.prisma.integrationReconciliationIssue.upsert({
      where: {
        connectionId_executionRevision_issueKey: {
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          issueKey: input.issueKey,
        },
      },
      create: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        executionRevision: connection.executionRevision,
        issueKey: input.issueKey,
        issueType: input.issueKey,
        severity: input.severity,
        expected: input.expected,
        actual: input.actual,
      },
      // `status` volta a OPEN de proposito: uma conta que foi reativada e
      // cortada de novo precisa da oferta de pe outra vez, e a linha e a
      // mesma (a chave unica e por conexao e revisao).
      update: {
        lastSeenAt: new Date(),
        actual: input.actual,
        status: IntegrationReconciliationStatus.OPEN,
        resolvedAt: null,
        resolutionNote: null,
      },
    });
  }

  private async resolveStoreClosureIssue(
    connection: { id: string; tenantId: string; executionRevision: number },
    issueKey: string,
    note: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.integrationReconciliationIssue.updateMany({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        executionRevision: connection.executionRevision,
        issueKey,
        status: IntegrationReconciliationStatus.OPEN,
      },
      data: {
        status: IntegrationReconciliationStatus.RESOLVED,
        resolvedAt: now,
        resolutionNote: note,
        resolvedBy: 'system:channel-account-quiesce',
      },
    });
  }

  /**
   * A CADENCIA DE POLLING DESTA CONEXAO (29/08/2026).
   *
   * ================= O PROBLEMA =================
   * Ate 29/08/2026 o polling rodava a 30 s para TODA conexao ativa, existisse
   * ou nao segredo de webhook. Com as duas frentes ligadas, o MESMO pedido era
   * lido pelas duas vias — e o assistente de homologacao do iFood nem sabe
   * testar esse desenho: o wizard escolhe Polling OU Webhook, um por vez, e a
   * propria documentacao manda validar o par manualmente ("complete o wizard
   * com Webhook, desligue o endpoint, valide que o Polling assume").
   *
   * ================= A DECISAO =================
   * O recuo e EXPLICITO, nunca automatico pela mera presenca de um segredo:
   *
   *   `config.ifoodEventDelivery = 'WEBHOOK'` -> o operador declarou que o
   *   webhook e a via primaria desta loja.
   *
   * POR QUE NAO AUTOMATICO. O comentario de `enqueueDueConnections` registra
   * um incidente real: a loja SAI DO AR para o consumidor quando o polling
   * para, porque o parceiro condiciona o estado online a ele. Esticar a
   * cadencia sozinho, em toda conexao que por acaso tenha um segredo de
   * webhook gravado, trocaria um risco de POLITICA por um risco de RECEITA.
   * Uma indisponibilidade de vitrine e pior que uma leitura a mais, e a troca
   * precisa ser uma decisao de quem opera a loja — que e tambem quem vai
   * declarar a via no formulario de homologacao.
   *
   * ================= O RECUO =================
   * Declarado o modo WEBHOOK, o polling NAO some — ele e o fallback legitimo,
   * e o proprio iFood reconhece o desenho. Ele passa a rodar na cadencia de
   * `CHANNEL_SYNC_WEBHOOK_FALLBACK_INTERVAL_SECONDS` (padrao 120 s), e VOLTA
   * SOZINHO para 30 s no instante em que o webhook fica quieto por mais de
   * `WEBHOOK_HEALTH_WINDOW_MS`. Isso e exatamente o teste manual que o portal
   * descreve, automatizado: desligue o endpoint e o polling assume em menos de
   * um ciclo.
   *
   * O piso NUNCA cai abaixo de 30 s (infracao de uso indevido) e o teto e 300 s.
   */
  private async pollingIntervalSecondsFor(
    connection: {
      id: string;
      tenantId: string;
      webhookSecretRef?: string | null;
      config?: Prisma.JsonValue | null;
    },
    stream: string,
    defaultIntervalSeconds: number,
    now: Date,
  ): Promise<number> {
    // So o stream de eventos tem essa dualidade; catalogo e fiscal nao.
    if (stream !== 'orders') return defaultIntervalSeconds;
    if (!connection.webhookSecretRef) return defaultIntervalSeconds;
    if (eventDeliveryMode(connection.config) !== 'WEBHOOK') {
      return defaultIntervalSeconds;
    }
    const healthySince = new Date(now.getTime() - WEBHOOK_HEALTH_WINDOW_MS);
    const recent = await this.prisma.integrationWebhookReceipt.findFirst({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        receivedAt: { gte: healthySince },
      },
      select: { id: true },
    });
    // Webhook mudo = webhook doente. O polling assume na cadencia normal sem
    // esperar ninguem perceber.
    if (!recent) return defaultIntervalSeconds;
    return Math.max(defaultIntervalSeconds, webhookFallbackIntervalSeconds());
  }

  /**
   * Escoa o diario de comandos de TODA conexao viva, independentemente de
   * qualquer sincronizacao ter dado certo.
   *
   * POR QUE ISTO EXISTE. Ate aqui o unico chamador de `drainProviderCommands`
   * ficava no fim do caminho de SUCESSO de `executeClaimed`. Ou seja: quando o
   * parceiro estava instavel — exatamente quando ha comando esperando — nada
   * saia. E um comando que nunca foi TENTADO nao e um comando que falhou: ele
   * fica PENDING com `attempts=0` e `nextAttemptAt=null`, invisivel a qualquer
   * contagem de FAILED. O ACCEPT_ORDER criado por webhook ou por auto-aceite
   * ficava assim ate o iFood cancelar o pedido por decurso, com a cozinha ja
   * produzindo.
   *
   * Cada conexao roda em try/catch proprio: parceiro de uma filial fora do ar
   * nao pode travar o escoamento das outras. De quebra, e por aqui que o reaper
   * de IN_FLIGHT orfao volta a rodar sem depender de um ciclo de sincronizacao
   * inteiro terminar bem — ele mora DENTRO do drain.
   */
  async drainDueConnections(nowValue = new Date()) {
    const connections = await this.prisma.integrationConnection.findMany({
      where: DRAINABLE_CONNECTION_WHERE,
      // Job de PLATAFORMA (cross-tenant de proposito, como enqueueDueConnections):
      // o tenantId sai na selecao e volta literal em toda escrita.
      select: { ...DRAINABLE_CONNECTION_SELECT, tenantId: true },
    });

    let drained = 0;
    for (const connection of connections) {
      try {
        await this.drainConnection(connection, nowValue);
        drained += 1;
      } catch {
        /* o diario preserva o comando; a proxima varredura tenta de novo */
      }
    }
    return { drained, connections: connections.length };
  }

  /**
   * Escoa UMA conexao agora, fora do relogio da varredura.
   *
   * Existe para o "86" da tela: pausar/reabrir um item enfileira o PATCH de
   * status no diario, e esperar a varredura de 5 s estoura os 2 s que a
   * homologacao do catalogo cobra entre a acao do operador e o reflexo no
   * parceiro. O intervalo global NAO muda — ele protege o banco; este caminho
   * so adianta o que a varredura faria de qualquer forma.
   *
   * Mesma eleicao, mesmas guardas e o MESMO `drainProviderCommands` da
   * varredura: kill switch fresco, claim por linha (`PENDING -> IN_FLIGHT`
   * condicional) e chave de idempotencia do diario. Correr em paralelo com a
   * varredura e seguro por isso — cada comando sai uma vez, seja por quem for.
   *
   * Nunca lanca: conexao que nao esta viva (ou que falhou) devolve `false` e o
   * comando continua PENDING para a varredura.
   */
  async drainConnectionNow(
    connectionId: string,
    tenantId: string,
    nowValue = new Date(),
  ): Promise<boolean> {
    if (
      this.prisma.deferAfterCommitIfActive?.(async () => {
        await this.drainConnectionNow(connectionId, tenantId);
      })
    )
      return false;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: { id: connectionId, tenantId, ...DRAINABLE_CONNECTION_WHERE },
      select: DRAINABLE_CONNECTION_SELECT,
    });
    if (!connection) return false;
    try {
      await this.drainConnection(connection, nowValue);
      return true;
    } catch {
      return false;
    }
  }

  /** O passo por conexao da varredura — lanca para o chamador decidir. */
  private async drainConnection(
    connection: DrainableConnection,
    nowValue: Date,
  ) {
    const productionModules: IfoodProductionModule[] = [];
    const ninetyNineOpen = ninetyNineFoodProductionOpenFor(
      connection.provider,
      this.envGet,
    );
    if (this.isProduction() && !ninetyNineOpen) {
      if (connection.provider !== 'ifood') return;
      const release = resolveReleaseCapabilitiesFrom(
        (key) => this.config?.get(key) ?? process.env[key],
      );
      for (const module of ['ORDERS', 'REVIEW', 'CATALOG'] as const) {
        if (
          (module === 'ORDERS'
            ? release.IFOOD_ORDERS_ENABLED
            : release.IFOOD_MANAGEMENT_ENABLED) &&
          (await this.productionGrants?.hasGrant(connection, undefined, module))
        )
          productionModules.push(module);
      }
      if (productionModules.length === 0) return;
    }
    await this.assertEntitled(connection.tenantId, connection.provider);
    this.connections.assertConnectionSecretScope(connection);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    await drainProviderCommands(
      this.prisma,
      adapter,
      this.connections.context(connection),
      connection,
      nowValue,
      productionModules,
    );
  }

  async processPending(limit = 10) {
    if (
      this.isProduction() &&
      !this.productionEnabled() &&
      !this.managementEnabled() &&
      !ninetyNineFoodProductionOpen(this.envGet)
    )
      return [];
    const take = Math.min(50, Math.max(1, limit));
    const processed: IntegrationSyncRun[] = [];
    for (
      let index = 0;
      index < take && (!this.isProduction() || this.productionEnabled());
      index += 1
    ) {
      const claim = await this.claimNextRun();
      if (!claim) break;
      processed.push(await this.executeClaimed(claim));
    }

    // Jobs satelites do canal, no MESMO ciclo do scheduler que ja chama este
    // metodo. Cada um controla o proprio intervalo e cada um e isolado por
    // try/catch: conciliacao financeira falhando nao pode atrasar pedido
    // chegando, e vice-versa.
    try {
      // PRIMEIRO, e em todo tick: recibos de webhook que ja responderam 202 e
      // esperam parser + persistencia (P1-4). E o caminho do pedido chegando
      // em tempo real — nada acima dele pode atrasa-lo.
      if (!this.isProduction() || ninetyNineFoodProductionOpen(this.envGet))
        await this.processWebhookReceipts();
    } catch {
      /* o proximo tick reencontra os recibos pelo lease vencido */
    }
    try {
      if (!this.isProduction())
        await this.financeReconciliation?.reconcileDueConnections();
    } catch {
      /* proxima varredura tenta de novo; a estimativa segue valendo */
    }
    try {
      if (!this.isProduction())
        await this.logisticsReporter?.reportRecentTransitions();
    } catch {
      /* o diario preserva o que ja foi enfileirado; o resto espera o ciclo */
    }
    try {
      // Agendados: abre as comandas cujos `preparationStartAt` venceram.
      // Idempotente por vinculo — repetir o tick nao duplica comanda.
      await this.scheduledOrders?.openDuePreparations();
    } catch {
      /* o proximo tick reavalia; o pedido segue SENT aguardando a hora */
    }
    try {
      // Pedido que entrou com a filial sem praca ativa: a praca voltou, a comanda
      // abre. Idempotente por item, e so olha conexao com pendencia aberta.
      await this.scheduledOrders?.openStrandedPreparations();
    } catch {
      /* o proximo tick reavalia; a pendencia e o alerta seguem abertos */
    }
    try {
      // Avaliacoes: espelha as novas e NUNCA sobrescreve resposta ja
      // escrita aqui. 403 (modulo Review nao habilitado no Portal) e 404
      // (caminho REST nao confirmado) sao paredes conhecidas — o servico
      // pula com motivo e loga uma vez, sem barulho a cada ciclo.
      if (!this.isProduction() || this.managementEnabled())
        await this.channelReviews?.syncDueConnections();
    } catch {
      /* a proxima varredura tenta de novo; nada do pedido depende disto */
    }
    // ORDEM IMPORTA entre estes dois: preparo antes de despacho. Cada upsert e
    // sua propria transacao, entao o `createdAt` do START_PREPARATION fica
    // estritamente antes do DISPATCH_ORDER quando as duas transicoes vencem no
    // mesmo tick — e o drain, que ordena por `createdAt`, os manda ao parceiro
    // na ordem em que a vida aconteceu.
    try {
      // Preparo: enfileira START_PREPARATION dos pedidos cuja comanda ja abriu
      // (ou que nao tem etapa de preparo) e cujo aceite ja consta confirmado.
      await this.orderProgress?.startPreparationForProducingOrders();
    } catch {
      /* o proximo ciclo reelege: a eleicao e por ausencia da linha no diario */
    }
    try {
      // Pronto para retirada: enfileira READY_TO_PICKUP dos pedidos de
      // retirada/salao do parceiro cuja producao terminou (obrigatorio em
      // TAKEOUT e DINE_IN; o botao do passe continua existindo e divide a
      // mesma chave).
      await this.orderProgress?.notifyReadyForPickupOrders();
    } catch {
      /* idem: a eleicao e por ausencia da linha no diario */
    }
    try {
      // Despacho: enfileira DISPATCH_ORDER das entregas com frota PROPRIA que
      // sairam. NAO substitui o REPORT_DISPATCHED da logistica reversa — modulo
      // diferente, gatilho diferente, chave diferente.
      await this.orderProgress?.dispatchDepartedOrders();
    } catch {
      /* idem: a janela de 24h cobre um ciclo perdido sem perder o despacho */
    }
    try {
      // Conferencia do cardapio: uma rodada por hora POR CONEXAO, e nao por
      // tick, porque `fetchPartnerCatalog` NAO passa pelo cache de 30 s do
      // adapter — puxar o catalogo inteiro a cada 5 s queimaria a cota do
      // parceiro para responder sempre a mesma pergunta.
      if (!this.isProduction())
        await this.catalogReconciliation?.reconcileDueConnections();
    } catch {
      /* idem: a proxima rodada reconfere */
    }
    // REDE DE SEGURANCA do escoamento, por ultimo de proposito: o que os
    // satelites acima acabaram de enfileirar sai NESTA varredura, e nao so na
    // seguinte. A chamada de dentro de `executeClaimed` continua sendo o
    // caminho rapido (mesmo ciclo do pedido que acabou de chegar); esta aqui e
    // a que garante escoamento quando a sincronizacao FALHA — que e justamente
    // quando ha comando parado.
    const sweepAtMs = Date.now();
    if (
      sweepAtMs - this.lastCommandDrainSweepMs >=
      COMMAND_DRAIN_SWEEP_INTERVAL_MS
    ) {
      // Marca ANTES de drenar: uma varredura que falha tambem consome a
      // janela, senao um erro repetido viraria martelo no banco a cada tick.
      this.lastCommandDrainSweepMs = sweepAtMs;
      try {
        await this.drainDueConnections();
      } catch {
        /* a proxima varredura reencontra tudo que continua PENDING */
      }
    }

    return processed;
  }

  private claimNextRun(): Promise<{
    run: IntegrationSyncRun;
    connection: IntegrationConnection;
    leaseToken: string;
    limits: IntegrationSyncProcessingLimits;
  } | null> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const productionRunScope = this.isProduction()
        ? Prisma.sql`AND "stream" = 'orders' AND EXISTS (
        SELECT 1 FROM "IntegrationConnection" source JOIN "IntegrationProductionGrant" grant_row
          ON grant_row."connectionId" = source."id" AND grant_row."tenantId" = source."tenantId" AND grant_row."branchId" = source."branchId"
        WHERE source."id" = "IntegrationSyncRun"."connectionId" AND source."provider" = 'ifood'
          AND source."status" IN ('ACTIVE', 'DEGRADED') AND source."executionRevision" = "IntegrationSyncRun"."executionRevision"
          AND grant_row."executionRevision" = source."executionRevision" AND grant_row."adapterVersion" = source."adapterVersion"
          AND grant_row."module" = 'ORDERS' AND grant_row."revokedAt" IS NULL AND grant_row."expiresAt" > ${now} AND grant_row."grantedAt" <= "IntegrationSyncRun"."createdAt"
      )`
        : Prisma.empty;
      const exhaustedCandidates = await tx.integrationSyncRun.findMany({
        where: {
          ...(this.isProduction()
            ? {
                stream: 'orders',
                connection: {
                  provider: 'ifood',
                  productionGrants: {
                    some: {
                      module: 'ORDERS',
                      revokedAt: null,
                      expiresAt: { gt: now },
                    },
                  },
                },
              }
            : {}),
          attempts: { gte: MAX_SYNC_ATTEMPTS },
          OR: [
            { status: IntegrationSyncRunStatus.PENDING },
            {
              status: IntegrationSyncRunStatus.RUNNING,
              OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
            },
          ],
        },
        distinct: ['connectionId'],
        select: { connectionId: true },
      });
      if (exhaustedCandidates.length > 0) {
        const candidateConnectionIds = exhaustedCandidates.map(
          ({ connectionId }) => connectionId,
        );
        await tx.$queryRaw(
          Prisma.sql`
            SELECT "id"
            FROM "IntegrationConnection"
            WHERE "id" IN (${Prisma.join(candidateConnectionIds)})
            ORDER BY "id" ASC
            FOR UPDATE
          `,
        );
        const exhausted = await tx.$queryRaw<
          Array<{ id: string; connectionId: string }>
        >(
          Prisma.sql`
            UPDATE "IntegrationSyncRun"
            SET "status" = 'FAILED'::"IntegrationSyncRunStatus",
                "errorCode" = 'INTEGRATION_SYNC_RETRY_EXHAUSTED',
                "errorMessage" = 'O lease expirou repetidamente e a execucao foi isolada.',
                "finishedAt" = ${now},
                "leaseToken" = NULL,
                "leaseUntil" = NULL,
                "updatedAt" = ${now}
            WHERE "attempts" >= ${MAX_SYNC_ATTEMPTS}
              ${productionRunScope}
              AND (
                "status" = 'PENDING'::"IntegrationSyncRunStatus"
                OR (
                  "status" = 'RUNNING'::"IntegrationSyncRunStatus"
                  AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now})
                )
              )
            RETURNING "id", "connectionId"
          `,
        );
        const exhaustedConnectionIds = [
          ...new Set(exhausted.map(({ connectionId }) => connectionId)),
        ];
        if (exhaustedConnectionIds.length > 0) {
          await tx.integrationExternalRecord.deleteMany({
            where: {
              syncRunId: { in: exhausted.map(({ id }) => id) },
              committedAt: null,
            },
          });
          await tx.integrationConnection.updateMany({
            where: {
              id: { in: exhaustedConnectionIds },
              status: {
                in: [
                  IntegrationConnectionStatus.ACTIVE,
                  IntegrationConnectionStatus.DEGRADED,
                ],
              },
            },
            data: {
              status: IntegrationConnectionStatus.DEGRADED,
              lastErrorCode: 'INTEGRATION_SYNC_RETRY_EXHAUSTED',
            },
          });
        }
      }
      const candidates = await tx.$queryRaw<
        Array<{
          id: string;
          connectionId: string;
          startedAt: Date | null;
        }>
      >(
        Prisma.sql`
          SELECT "id", "connectionId", "startedAt"
          FROM "IntegrationSyncRun"
          WHERE "attempts" < ${MAX_SYNC_ATTEMPTS}
            ${productionRunScope}
            AND (
              (
                "status" = 'PENDING'::"IntegrationSyncRunStatus"
                AND "availableAt" <= ${now}
              )
              OR (
                "status" = 'RUNNING'::"IntegrationSyncRunStatus"
                AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now})
              )
            )
          ORDER BY "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        `,
      );
      const candidate = candidates[0];
      if (!candidate) return null;
      const connection = await tx.integrationConnection.findUniqueOrThrow({
        where: { id: candidate.connectionId },
      });
      const limits = resolveSyncLimits(connection.config);
      const leaseToken = randomUUID();
      const run = await tx.integrationSyncRun.update({
        where: { id: candidate.id },
        data: {
          status: IntegrationSyncRunStatus.RUNNING,
          attempts: { increment: 1 },
          leaseToken,
          leaseUntil: new Date(now.getTime() + limits.leaseMs),
          startedAt: candidate.startedAt ?? now,
          finishedAt: null,
          errorCode: null,
          errorMessage: null,
          availableAt: now,
        },
      });
      return { run, connection, leaseToken, limits };
    });
  }

  private async executeClaimed(claim: {
    run: IntegrationSyncRun;
    connection: IntegrationConnection;
    leaseToken: string;
    limits: IntegrationSyncProcessingLimits;
  }) {
    const { run, connection, leaseToken, limits } = claim;
    const executionDeadline = Date.now() + limits.maxWallClockMs;
    let received = run.received;
    let persisted = run.persisted;
    let deduplicated = run.deduplicated;
    const cursor = await this.prisma.integrationSyncCursor.findUnique({
      where: {
        connectionId_stream: {
          connectionId: connection.id,
          stream: run.stream,
        },
      },
    });
    let nextCursor =
      run.pagesProcessed > 0
        ? run.cursorAfter
        : run.replayFromStart
          ? null
          : (cursor?.cursor ?? run.cursorBefore ?? null);
    try {
      await this.assertProductionOrders(connection, run.stream, run.createdAt);
      await this.assertEntitled(connection.tenantId, connection.provider);
      this.connections.assertConnectionSecretScope(connection);
      this.connections.assertConnectionExecutionPolicy(connection);
      assertConnectionActiveForExecution(connection.status);
      const adapter = this.registry.get(
        connection.provider,
        run.adapterVersion,
      );
      const streamContract = adapterStreamContract(adapter, run.stream);
      if (
        run.adapterVersion !== connection.adapterVersion ||
        run.adapterVersion !== adapter.contractVersion
      ) {
        throw new IntegrationAdapterError(
          'INTEGRATION_ADAPTER_VERSION_MISMATCH',
          'A execucao foi criada para outra versao do adapter.',
        );
      }
      if (run.executionRevision !== connection.executionRevision) {
        throw new IntegrationAdapterError(
          'INTEGRATION_CONNECTION_REVISION_MISMATCH',
          'A configuracao ou credencial mudou depois da criacao da execucao.',
        );
      }
      if (!run.sourceExhausted && run.pagesProcessed >= limits.maxPages) {
        throw new IntegrationAdapterError(
          'INTEGRATION_PAGE_GUARD_REACHED',
          'A sincronizacao excedeu o limite seguro de paginas.',
        );
      }
      /** Acks das paginas deste run, enviados so depois do commit final. */
      let partialReadCode: string | null = null;
      const pendingAcknowledgements: Array<{
        pageNumber: number;
        eventIds: string[];
      }> = [];
      // Pedidos JA VINCULADOS desta conexao (A-05): o adapter nao rele o
      // detalhe a cada evento de status deles — o status vem pelo evento.
      // Lido uma vez por run; a pagina que materializa um pedido novo nao
      // precisa do id dele aqui, porque o proximo run rele a lista.
      const knownExternalIds = await loadKnownExternalIds(
        this.prisma,
        connection,
      );
      for (
        let pageNumber = run.pagesProcessed;
        !run.sourceExhausted && pageNumber < limits.maxPages;
        pageNumber += 1
      ) {
        assertWithinDeadline(executionDeadline);
        // `markPoll`: este e o instante do GET de polling que o piso de 30 s
        // entre pollings mede (P1-5) — nao o `createdAt` da execucao.
        await renewRunLease(this.prisma, run.id, leaseToken, limits.leaseMs, {
          markPoll: true,
        });
        const previousCursor = nextCursor;
        // O prazo da pagina CANCELA a pagina (A-17): sem o sinal, a promessa
        // abandonada seguia dormindo e lendo por baixo do run seguinte.
        const pageAbort = new AbortController();
        const page = await withTimeout(
          adapter.pull(this.connections.context(connection), {
            stream: run.stream,
            cursor: previousCursor,
            limit: limits.pageSize,
            knownExternalIds,
            signal: pageAbort.signal,
          }),
          limits.pullTimeoutMs,
          'INTEGRATION_PULL_TIMEOUT',
          'O adapter excedeu o prazo de uma pagina.',
          () => pageAbort.abort(),
        );
        assertWithinDeadline(executionDeadline);
        // O instante em que o GET saiu DE FATO, quando o adapter sabe: a
        // marca de antes do `pull` chega cedo demais quando o token e buscado
        // antes do GET, e a proxima leitura saia antes dos 30 s.
        await renewRunLease(this.prisma, run.id, leaseToken, limits.leaseMs, {
          pollAt: pollInstantOf(page),
        });
        if (page.records.length > limits.pageSize) {
          throw new IntegrationAdapterError(
            'INTEGRATION_PAGE_LIMIT_EXCEEDED',
            'O adapter ultrapassou o limite solicitado.',
          );
        }
        const records = page.records.map(parseCanonicalRecord);
        const unexpectedEntity = records.find(
          (record) => !streamContract.entityTypes.includes(record.entityType),
        );
        if (unexpectedEntity) {
          throw new IntegrationAdapterError(
            'INTEGRATION_STREAM_ENTITY_TYPE_VIOLATION',
            `O stream ${run.stream} retornou ${unexpectedEntity.entityType}, fora do contrato.`,
          );
        }
        if (received + records.length > limits.maxItems) {
          throw new IntegrationAdapterError(
            'INTEGRATION_ITEM_GUARD_REACHED',
            'A sincronizacao excedeu o limite seguro de itens.',
          );
        }
        const outcome = await this.persistPage({
          connection,
          adapterVersion: run.adapterVersion,
          executionRevision: run.executionRevision,
          syncRunId: run.id,
          syncLeaseToken: leaseToken,
          syncLeaseMs: limits.leaseMs,
          stream: run.stream,
          records,
          nextCursor: page.nextCursor,
          watermark: page.watermark,
          // Eventos crus da pagina (DELIVERY do iFood): precisam estar
          // GRAVADOS no vinculo antes do ack logo abaixo — evento confirmado
          // nao volta, e perder um ASSIGN_DRIVER aqui deixaria a linha do
          // tempo vazia para sempre.
          channelEvents: (page as { channelEvents?: unknown }).channelEvents,
        });
        received += records.length;
        persisted += outcome.persisted;
        deduplicated += records.length - outcome.persisted;

        // Pedido cujo detalhe deu 404: o adapter ja decidiu NAO confirmar o
        // evento (volta no proximo polling). So o caso em que ele desistiu
        // (evento velho demais) vira pendencia — o PDV nunca viu o pedido e
        // alguem precisa conferir no Gestor de Pedidos.
        await this.recordUnavailableOrders(
          connection,
          run.executionRevision,
          (page as { unavailableOrders?: unknown }).unavailableOrders,
        );
        // Leitura parcial nao falha a execucao, mas tambem nao e loja saudavel:
        // sem isto, pedido sem ler nao aparecia em lugar nenhum fora do log.
        const partial = (page as { partialReadCode?: unknown }).partialReadCode;
        if (typeof partial === 'string') partialReadCode = partial;

        // Confirma DEPOIS do commit final, nunca antes. Ate 21/08/2026 o ack
        // saia aqui, entre a pagina staged e a transacao que a promove: uma
        // falha NAO retryable naquela transacao (revisao de conexao alterada,
        // conflito de entrega ja baixada, erro de banco) apagava os registros
        // staged do run inteiro — com o evento JA confirmado no parceiro, o
        // pedido sumia dos dois lados. Segurando o ack ate o commit, a mesma
        // falha deixa o evento voltar no proximo polling, que e a recuperacao
        // que o provedor oferece; o upsert idempotente absorve a reentrega.
        if (page.acknowledgeTokens?.length) {
          pendingAcknowledgements.push({
            pageNumber,
            eventIds: page.acknowledgeTokens,
          });
        }

        nextCursor = page.nextCursor;
        if (page.nextCursor === null) break;
        if (page.nextCursor === previousCursor) {
          throw new IntegrationAdapterError(
            'INTEGRATION_CURSOR_STALLED',
            'O adapter nao avancou o cursor.',
          );
        }
        if (pageNumber === limits.maxPages - 1) {
          throw new IntegrationAdapterError(
            'INTEGRATION_PAGE_GUARD_REACHED',
            'A sincronizacao excedeu o limite seguro de paginas.',
          );
        }
      }

      const now = new Date();
      const materializedOrderIds: string[] = [];
      const updatedOrderIds: string[] = [];
      // Pedidos DRAFT cujo CFM chegou de fora (Gestor de Pedidos, outro
      // sistema): a promocao roda DEPOIS do commit, pelo pipeline do aceite.
      const partnerConfirmedOrderIds: string[] = [];
      const productionGrantId = this.isProduction()
        ? await this.productionGrants?.acknowledgementGrantId(
            connection,
            run.createdAt,
          )
        : undefined;
      if (this.isProduction() && !productionGrantId)
        throw new IntegrationAdapterError(
          'IFOOD_PRODUCTION_GRANT_REQUIRED',
          'Autorizacao indisponivel.',
        );
      const result = await this.prisma.$transaction(async (tx) => {
        await assertConnectionRevision(
          tx,
          connection,
          run.adapterVersion,
          run.executionRevision,
        );
        if (
          productionGrantId &&
          !(await tx.integrationProductionGrant.findFirst({
            where: {
              id: productionGrantId,
              tenantId: connection.tenantId,
              branchId: connection.branchId,
              connectionId: connection.id,
              executionRevision: run.executionRevision,
              module: 'ORDERS',
              revokedAt: null,
              expiresAt: { gt: new Date() },
            },
            select: { id: true },
          }))
        )
          throw new IntegrationAdapterError(
            'IFOOD_PRODUCTION_GRANT_REQUIRED',
            'Autorizacao revogada antes do commit.',
          );
        const ownedRun = await assertRunOwned(tx, run.id, leaseToken);
        let tombstoned = run.tombstoned;
        if (
          streamContract.mode === 'SNAPSHOT' &&
          (run.replayFromStart || run.cursorBefore === null) &&
          ownedRun.pagesProcessed > 0 &&
          ownedRun.sourceExhausted
        ) {
          tombstoned += await stageSnapshotTombstones(tx, {
            connection,
            runId: run.id,
            stream: run.stream,
            adapterVersion: run.adapterVersion,
            executionRevision: run.executionRevision,
            entityTypes: streamContract.entityTypes,
            committedAt: now,
          });
        }
        const stagedIdentities = await tx.integrationExternalRecord.findMany({
          where: {
            connectionId: connection.id,
            syncRunId: run.id,
          },
          distinct: ['entityType', 'externalId'],
          select: { entityType: true, externalId: true },
        });
        await tx.integrationExternalRecord.updateMany({
          where: {
            connectionId: connection.id,
            syncRunId: run.id,
            committedAt: null,
          },
          data: { committedAt: now },
        });
        const winningFiscal = await winningRecordsForEntity(
          tx,
          connection,
          run.adapterVersion,
          run.executionRevision,
          IntegrationEntityType.FISCAL_DOCUMENT,
          stagedIdentities
            .filter(({ entityType }) => entityType === 'FISCAL_DOCUMENT')
            .map(({ externalId }) => externalId),
        );
        await materializeFiscalRecords(
          tx,
          connection,
          winningFiscal,
          run.adapterVersion,
          run.executionRevision,
          true,
        );
        await linkChannelOrders(
          tx,
          connection,
          await winningRecordsForEntity(
            tx,
            connection,
            run.adapterVersion,
            run.executionRevision,
            IntegrationEntityType.ORDER,
            stagedIdentities
              .filter(({ entityType }) => entityType === 'ORDER')
              .map(({ externalId }) => externalId),
          ),
          run.executionRevision,
          materializedOrderIds,
          updatedOrderIds,
          partnerConfirmedOrderIds,
          // Porta 1 de 2 do portao de conta: a corrida de polling.
          this.posCoreGate,
        );
        await archiveMappingsForWinningDeletes(tx, {
          connection,
          adapterVersion: run.adapterVersion,
          executionRevision: run.executionRevision,
          identities: stagedIdentities,
        });
        await tx.integrationSyncCursor.upsert({
          where: {
            connectionId_stream: {
              connectionId: connection.id,
              stream: run.stream,
            },
          },
          create: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            stream: run.stream,
            cursor: nextCursor,
            watermark: ownedRun.watermarkAfter,
            version: 1,
          },
          update: {
            cursor: nextCursor,
            watermark: ownedRun.watermarkAfter,
            version: { increment: 1 },
          },
        });
        const finished = await tx.integrationSyncRun.update({
          where: { id: run.id },
          data: {
            status: IntegrationSyncRunStatus.SUCCEEDED,
            received,
            persisted,
            deduplicated,
            tombstoned,
            cursorAfter: nextCursor,
            finishedAt: now,
            leaseToken: null,
            leaseUntil: null,
          },
        });
        await tx.integrationConnection.updateMany({
          where: {
            id: connection.id,
            adapterVersion: run.adapterVersion,
            executionRevision: run.executionRevision,
            status: {
              notIn: [
                IntegrationConnectionStatus.PAUSED,
                IntegrationConnectionStatus.DISCONNECTED,
              ],
            },
          },
          data: {
            status: partialReadCode
              ? IntegrationConnectionStatus.DEGRADED
              : IntegrationConnectionStatus.ACTIVE,
            lastSuccessfulSyncAt: now,
            lastErrorCode: partialReadCode,
          },
        });
        await confirmMerchantAuthorizationWithin(tx, connection, run, now);
        if (productionGrantId) {
          const configuredMerchant = (
            connection.config as Record<string, unknown> | null
          )?.merchantId;
          for (const ack of pendingAcknowledgements) {
            const idempotencyKey = `ack:${run.id}:${ack.pageNumber}`;
            await tx.providerCommandJournal.upsert({
              where: {
                connectionId_idempotencyKey: {
                  connectionId: connection.id,
                  idempotencyKey,
                },
              },
              create: {
                tenantId: connection.tenantId,
                branchId: connection.branchId,
                connectionId: connection.id,
                merchantRef:
                  typeof configuredMerchant === 'string'
                    ? configuredMerchant
                    : '',
                executionRevision: run.executionRevision,
                type: 'ACKNOWLEDGE_EVENTS',
                externalId: `sync:${run.id}`,
                idempotencyKey,
                payload: { eventIds: ack.eventIds, productionGrantId },
                requestedBy: 'committed-polling',
              },
              update: {},
            });
          }
        }
        return finished;
      });

      // Os dados estao COMMITADOS: agora o evento pode ser confirmado. A
      // falha do ack nao derruba a sincronizacao — o unico custo de nao
      // confirmar e reprocessar um evento que o upsert idempotente absorve.
      if (adapter.sendCommand && !this.isProduction()) {
        for (const ack of pendingAcknowledgements) {
          try {
            await adapter.sendCommand(this.connections.context(connection), {
              type: 'ACKNOWLEDGE_EVENTS',
              externalId: `sync:${run.id}`,
              idempotencyKey: `ack:${run.id}:${ack.pageNumber}`,
              payload: { eventIds: ack.eventIds },
            });
          } catch {
            /* reprocessar e barato; perder evento nao e */
          }
        }
      }

      // O pedido do marketplace acabou de existir: avisa as telas abertas.
      //
      // Este e o passo que faz o pedido do iFood aparecer sozinho, como o do
      // link publico. Sem ele o pedido esta gravado e correto, mas ninguem no
      // salao fica sabendo ate alguem recarregar a pagina — com o cliente ja
      // esperando do outro lado.
      this.announceMaterializedOrders(connection, materializedOrderIds);
      this.announceOrderUpdates(connection, updatedOrderIds);

      // CFM vindo do parceiro (sincronizacao de status da homologacao): o
      // pedido DRAFT local e promovido pelo MESMO pipeline do aceite humano —
      // depois do commit, porque acceptFromPartner abre a propria transacao.
      await this.promotePartnerConfirmed(connection, partnerConfirmedOrderIds);

      // AUTO-ACEITE (onda 2): conexao com `autoAcceptOrders` ligado confirma
      // sozinha o pedido recem-materializado, pelo MESMO pipeline do aceite
      // humano. DEPOIS do promotePartnerConfirmed de proposito — um pedido
      // que ja nasceu CFM no parceiro vira SENT ali e o auto-aceite desiste
      // em silencio, sem ecoar ACCEPT_ORDER. E ANTES do drain: o comando
      // enfileirado ja sai neste mesmo ciclo — e o SLA de 8min que esta em
      // jogo.
      await this.autoAcceptMaterializedOrders(connection, materializedOrderIds);

      // Comandos de saida, DEPOIS do commit. Dentro da transacao, uma chamada
      // de rede seguraria linhas do banco pelo tempo do provedor responder.
      //
      // Falha aqui nao invalida a sincronizacao: os dados ja estao gravados e
      // o diario preserva o comando com sua propria politica de retentativa.
      try {
        await drainProviderCommands(
          this.prisma,
          adapter,
          this.connections.context(connection),
          connection,
          new Date(),
        );
      } catch {
        /* o diario reagenda; o sync ja terminou com sucesso */
      }

      return result;
    } catch (error) {
      const code = errorCode(error);
      const message = safeErrorMessage(error);
      const retryable =
        error instanceof IntegrationAdapterError &&
        error.retryable &&
        run.attempts < MAX_SYNC_ATTEMPTS;
      await this.prisma.$transaction(async (tx) => {
        await lockConnectionRow(tx, connection);
        const failed = await tx.integrationSyncRun.updateMany({
          where: {
            id: run.id,
            status: IntegrationSyncRunStatus.RUNNING,
            leaseToken,
          },
          data: {
            status: retryable
              ? IntegrationSyncRunStatus.PENDING
              : IntegrationSyncRunStatus.FAILED,
            received,
            persisted: retryable ? persisted : 0,
            deduplicated,
            discarded: retryable ? run.discarded : persisted,
            errorCode: code,
            errorMessage: message,
            finishedAt: retryable ? null : new Date(),
            availableAt: retryable
              ? nextIntegrationRetryAt(run.id, run.attempts, run.stream)
              : new Date(),
            leaseToken: null,
            leaseUntil: null,
          },
        });
        if (!retryable && failed.count === 1) {
          await tx.integrationExternalRecord.deleteMany({
            where: {
              connectionId: connection.id,
              syncRunId: run.id,
              committedAt: null,
            },
          });
        }
        // Run que outro ja encerrou (grant reemitido) nao fala mais pela conexao.
        if (code !== 'INTEGRATION_SYNC_FENCED' && failed.count === 1) {
          await tx.integrationConnection.updateMany({
            where: {
              id: connection.id,
              adapterVersion: run.adapterVersion,
              executionRevision: run.executionRevision,
              status: {
                notIn: [
                  IntegrationConnectionStatus.PAUSED,
                  IntegrationConnectionStatus.DISCONNECTED,
                ],
              },
            },
            data: {
              status: IntegrationConnectionStatus.DEGRADED,
              lastErrorCode: code,
            },
          });
        }
      });
      return this.prisma.integrationSyncRun.findUniqueOrThrow({
        where: { id: run.id },
      });
    }
  }

  async receiveWebhook(input: {
    tenantId: string;
    branchId: string;
    publicId: string;
    providerEventId: string;
    headers: Record<string, string>;
    body: unknown;
    verifiedAdapterVersion: number;
    verifiedExecutionRevision: number;
    verifiedWebhookSecretRevision: number;
    /**
     * Porta por onde o evento entrou. `PARTNER` = rota publica do parceiro,
     * assinada com o segredo DELE; `PLATFORM` (padrao) = porta generica,
     * assinada com o nosso segredo rotacionado. O checklist de prontidao le
     * este campo: recibo da porta generica nao prova que a URL publica foi
     * cadastrada no Portal do parceiro.
     */
    source?: 'PARTNER' | 'PLATFORM';
    /**
     * `true` = 202 imediato com recibo duravel (P1-4): o claim grava o corpo
     * autenticado e os headers do allowlist na MESMA escrita do recibo e
     * devolve logo; quem roda o parser e a persistencia e o
     * `processWebhookReceipts` do tick do scheduler. `false` (padrao, o
     * caminho da porta generica) = claim sem payload e processamento
     * sincrono, como sempre foi.
     */
    defer?: boolean;
  }) {
    const connection = await this.connections.findScoped(
      input.tenantId,
      input.branchId,
      input.publicId,
    );
    // Em producao o webhook so vale para a 99Food com a chave propria; o
    // iFood de producao segue no polling, como sempre.
    if (
      this.isProduction() &&
      !ninetyNineFoodProductionOpenFor(connection.provider, this.envGet)
    )
      throw new ForbiddenException(
        'Webhook indisponivel neste piloto de Orders/Events.',
      );
    this.connections.assertConnectionSecretScope(connection);
    this.connections.assertConnectionExecutionPolicy(connection);
    if (
      connection.adapterVersion !== input.verifiedAdapterVersion ||
      connection.executionRevision !== input.verifiedExecutionRevision ||
      connection.webhookSecretRevision !== input.verifiedWebhookSecretRevision
    ) {
      throw new IntegrationAdapterError(
        'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
        'A fonte ou o segredo mudou depois da verificacao da assinatura.',
      );
    }
    await this.assertEntitled(connection.tenantId, connection.provider);
    assertConnectionActiveForRequest(connection.status);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    if (!adapter.handleWebhook) {
      throw new BadRequestException(
        'O provider nao oferece parser de webhook.',
      );
    }
    const eventId = input.providerEventId.trim();
    if (!eventId || eventId.length > 191) {
      throw new BadRequestException('Identificador do evento invalido.');
    }
    const claim = await this.claimWebhook({
      tenantId: input.tenantId,
      branchId: input.branchId,
      connectionId: connection.id,
      adapterVersion: connection.adapterVersion,
      executionRevision: connection.executionRevision,
      webhookSecretRevision: connection.webhookSecretRevision,
      providerEventId: eventId,
      bodyHash: checksum(input.body),
      source: input.source ?? 'PLATFORM',
      ...(input.defer
        ? { deferred: { payload: input.body, headers: input.headers } }
        : {}),
    });
    if (!claim.claimed) {
      return {
        duplicate: true,
        inFlight: claim.inFlight,
        // Recibo em voo COM payload e recuperavel depois de um crash: o
        // chamador pode confirmar a redelivery com 202 em vez de 503.
        durable: claim.durable,
        receiptId: claim.receiptId,
      };
    }
    if (input.defer) {
      // O recibo ja e duravel (payload gravado no claim). O que vem abaixo —
      // parser com GET no parceiro e persistencia — roda no processador.
      return { duplicate: false, deferred: true, receiptId: claim.receiptId };
    }

    try {
      const outcome = await this.executeWebhookReceipt({
        connection,
        adapter,
        receipt: { id: claim.receiptId, leaseToken: claim.leaseToken },
        providerEventId: eventId,
        headers: input.headers,
        body: input.body,
      });
      return { duplicate: false, receiptId: claim.receiptId, ...outcome };
    } catch (error) {
      await this.prisma.integrationWebhookReceipt.updateMany({
        where: {
          id: claim.receiptId,
          connectionId: connection.id,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          webhookSecretRevision: connection.webhookSecretRevision,
          leaseToken: claim.leaseToken,
        },
        data: {
          status: 'FAILED',
          errorCode: errorCode(error),
          leaseToken: null,
          leaseUntil: null,
        },
      });
      throw error;
    }
  }

  /**
   * Parser + persistencia de UM recibo de webhook, nos DOIS caminhos
   * (sincrono e processador assincrono). O recibo fecha PROCESSED dentro da
   * transacao da pagina, fenceado pelo lease; quem chama decide o que fazer
   * com o erro (o sincrono marca FAILED e propaga; o processador reagenda os
   * retryable e so depois marca FAILED).
   */
  private async executeWebhookReceipt(input: {
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      provider: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
      mode: IntegrationConnection['mode'];
      secretRef: string | null;
      config: Prisma.JsonValue | null;
    };
    adapter: IntegrationAdapter;
    receipt: { id: string; leaseToken: string };
    providerEventId: string;
    headers: Record<string, string>;
    body: unknown;
  }) {
    const { connection, adapter } = input;
    if (!adapter.handleWebhook) {
      throw new IntegrationAdapterError(
        'INTEGRATION_WEBHOOK_PARSER_MISSING',
        'O provider nao oferece parser de webhook.',
      );
    }
    const parsed = await withTimeout(
      adapter.handleWebhook(this.connections.context(connection), {
        providerEventId: input.providerEventId,
        headers: input.headers,
        body: input.body,
      }),
      WEBHOOK_HANDLE_TIMEOUT_MS,
      'INTEGRATION_WEBHOOK_TIMEOUT',
      'O parser do webhook excedeu o prazo seguro.',
    );
    // Forma rica (`{records, channelEvents}`) OU a lista antiga: adapter que
    // nao tem eventos de canal segue devolvendo so os registros.
    const records = parseProviderWebhookRecords(
      Array.isArray(parsed) ? parsed : parsed.records,
    );
    // Eventos CRUS do webhook — o mesmo canal do polling. Sem eles, todo
    // evento que nao e estado de pedido (HANDSHAKE_DISPUTE com prazo
    // correndo, ASSIGN_DRIVER, REQUEST_DRIVER_SUCCESS/FAILED) era descartado
    // em silencio e AINDA recebia 202, que o parceiro trata como
    // confirmacao definitiva: nunca reentregava.
    const channelEvents = Array.isArray(parsed)
      ? undefined
      : parsed.channelEvents;
    const allowedEntityTypes = new Set<CanonicalEntityType>(
      adapter.streamContracts.flatMap((contract) => [...contract.entityTypes]),
    );
    const unexpectedEntity = records.find(
      (record) => !allowedEntityTypes.has(record.entityType),
    );
    if (unexpectedEntity) {
      throw new IntegrationAdapterError(
        'INTEGRATION_WEBHOOK_ENTITY_TYPE_VIOLATION',
        `O webhook retornou ${unexpectedEntity.entityType}, fora do contrato do adapter.`,
      );
    }
    return this.persistPage({
      connection,
      adapterVersion: adapter.contractVersion,
      executionRevision: connection.executionRevision,
      syncRunId: null,
      webhookReceipt: {
        id: input.receipt.id,
        leaseToken: input.receipt.leaseToken,
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        webhookSecretRevision: connection.webhookSecretRevision,
      },
      stream: 'webhook',
      records,
      nextCursor: null,
      watermark: new Date().toISOString(),
      // GRAVADOS na mesma transacao da pagina que fecha o recibo: o que o
      // recibo diz PROCESSED esta no banco.
      channelEvents,
    });
  }

  /**
   * Processador ASSINCRONO dos recibos de webhook (P1-4).
   *
   * Consome os recibos PROCESSING que tem payload (os da rota do parceiro,
   * que ja responderam 202) e cujo lease venceu: o claim da rota nasce com o
   * lease JA VENCIDO (e a forma de dizer "pronto para processar" sem coluna
   * nova), o processador reivindica com um lease proprio e roda o parser +
   * a persistencia. Recibo SEM payload e legado do caminho sincrono e fica
   * de fora: nao ha o que processar.
   *
   * Erro retryable (404 do detalhe, 5xx/429 do parceiro, timeout) reagenda
   * pelo lease: 1 s, 2 s, 4 s. Esgotado, o recibo fica FAILED com o codigo
   * — o polling, que nao confirma o evento ate ler o detalhe, e quem resolve
   * (a doc do parceiro manda tratar o webhook como at-least-once e manter o
   * polling como fonte). Erro permanente fecha FAILED de imediato.
   *
   * Um recibo por vez, na ordem de chegada. Roda no tick do scheduler de
   * integracao (ver `processPending`), dentro do escopo de sistema do job.
   */
  async processWebhookReceipts(limit = WEBHOOK_RECEIPT_BATCH_SIZE) {
    // Producao: so recibos de conexao da 99Food, e so com a chave propria.
    const production = this.isProduction();
    if (production && !ninetyNineFoodProductionOpen(this.envGet))
      return { processed: 0 };
    const now = new Date();
    const due = await this.prisma.integrationWebhookReceipt.findMany({
      where: {
        status: 'PROCESSING',
        payload: { not: Prisma.DbNull },
        leaseUntil: { lte: now },
        ...(production
          ? { connection: { provider: NINETYNINE_FOOD_PROVIDER } }
          : {}),
      },
      orderBy: { receivedAt: 'asc' },
      take: Math.min(50, Math.max(1, limit)),
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        connectionId: true,
        adapterVersion: true,
        executionRevision: true,
        webhookSecretRevision: true,
        providerEventId: true,
        payload: true,
        headers: true,
      },
    });
    const processed: Array<{ id: string; outcome: string }> = [];
    for (const receipt of due) {
      const outcome = await this.processWebhookReceipt(receipt);
      if (outcome) processed.push({ id: receipt.id, outcome });
    }
    return processed;
  }

  private async processWebhookReceipt(receipt: {
    id: string;
    tenantId: string;
    branchId: string;
    connectionId: string;
    adapterVersion: number;
    executionRevision: number;
    webhookSecretRevision: number;
    providerEventId: string;
    payload: Prisma.JsonValue | null;
    headers: Prisma.JsonValue | null;
  }): Promise<string | null> {
    const leaseToken = randomUUID();
    const claimedAt = new Date();
    // Reivindicacao ATOMICA: so um processo leva o recibo, e o `attempts`
    // conta esta tentativa. Quem perde a corrida (count 0) simplesmente pula.
    const claimed = await this.prisma.integrationWebhookReceipt.updateMany({
      where: {
        id: receipt.id,
        tenantId: receipt.tenantId,
        status: 'PROCESSING',
        leaseUntil: { lte: claimedAt },
      },
      data: {
        leaseToken,
        leaseUntil: new Date(
          claimedAt.getTime() + WEBHOOK_RECEIPT_PROCESS_LEASE_MS,
        ),
        attempts: { increment: 1 },
      },
    });
    if (claimed.count !== 1) return null;
    const owned = await this.prisma.integrationWebhookReceipt.findFirst({
      where: { id: receipt.id, tenantId: receipt.tenantId, leaseToken },
      select: { attempts: true },
    });
    const attempts = owned?.attempts ?? WEBHOOK_RECEIPT_MAX_ATTEMPTS;

    try {
      const connection = await this.prisma.integrationConnection.findFirst({
        where: {
          id: receipt.connectionId,
          tenantId: receipt.tenantId,
          branchId: receipt.branchId,
        },
      });
      if (!connection) {
        throw new IntegrationAdapterError(
          'INTEGRATION_WEBHOOK_CONNECTION_MISSING',
          'A conexao do recibo nao existe mais.',
        );
      }
      // As revisoes do recibo sao as verificadas na assinatura. Conexao que
      // rotacionou adapter/execucao/segredo depois do 202 invalida o recibo —
      // o polling le o evento de novo sob a revisao nova.
      if (
        connection.adapterVersion !== receipt.adapterVersion ||
        connection.executionRevision !== receipt.executionRevision ||
        connection.webhookSecretRevision !== receipt.webhookSecretRevision
      ) {
        throw new IntegrationAdapterError(
          'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
          'A fonte ou o segredo mudou entre o 202 e o processamento.',
        );
      }
      this.connections.assertConnectionSecretScope(connection);
      this.connections.assertConnectionExecutionPolicy(connection);
      assertConnectionActiveForRequest(connection.status);
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      );
      await this.executeWebhookReceipt({
        connection,
        adapter,
        receipt: { id: receipt.id, leaseToken },
        providerEventId: receipt.providerEventId,
        headers: jsonStringRecord(receipt.headers),
        body: receipt.payload,
      });
      return 'PROCESSED';
    } catch (error) {
      const code = errorCode(error);
      const retryDelayMs = webhookReceiptRetryDelayMs(attempts, error);
      if (retryDelayMs !== null) {
        // Reagenda pelo lease, sem sair de PROCESSING: o proximo tick depois
        // do vencimento reivindica de novo. Payload fica.
        await this.prisma.integrationWebhookReceipt.updateMany({
          where: { id: receipt.id, tenantId: receipt.tenantId, leaseToken },
          data: {
            errorCode: code,
            leaseUntil: new Date(Date.now() + retryDelayMs),
          },
        });
        webhookReceiptLogger.warn(
          `Recibo de webhook ${receipt.id} (evento ${receipt.providerEventId}) reagendado em ${retryDelayMs} ms apos ${code} (tentativa ${attempts}).`,
        );
        return 'RESCHEDULED';
      }
      // Terminal: FAILED com o codigo, payload LIMPO (o recibo de longa vida
      // continua minimizado). Uma redelivery do parceiro reivindica de novo
      // com corpo fresco; sem redelivery, o polling resolve.
      await this.prisma.integrationWebhookReceipt.updateMany({
        where: { id: receipt.id, tenantId: receipt.tenantId, leaseToken },
        data: {
          status: 'FAILED',
          errorCode: code,
          leaseToken: null,
          leaseUntil: null,
          payload: Prisma.DbNull,
          headers: Prisma.DbNull,
        },
      });
      // So codigo e identificadores: corpo de webhook carrega dado de
      // cliente, e nao entra em log.
      webhookReceiptLogger.error(
        `Recibo de webhook ${receipt.id} (evento ${receipt.providerEventId}) falhou em definitivo: ${code} (tentativa ${attempts}); o polling resolve.`,
      );
      return 'FAILED';
    }
  }

  listRuns(tenantId: string, branchId: string, connectionId: string) {
    return this.prisma.integrationSyncRun.findMany({
      where: { tenantId, branchId, connectionId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  listRunsPage(
    tenantId: string,
    branchId: string,
    connectionId: string,
    request: PreparedCursorRequest,
  ) {
    return this.prisma.integrationSyncRun.findMany({
      where: {
        tenantId,
        branchId,
        connectionId,
        ...descendingDateIdWhere('createdAt', request),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
    });
  }

  listReceiptsPage(
    tenantId: string,
    branchId: string,
    connectionId: string,
    request: PreparedCursorRequest,
  ) {
    return this.prisma.integrationWebhookReceipt.findMany({
      where: {
        tenantId,
        branchId,
        connectionId,
        ...descendingDateIdWhere('receivedAt', request),
      },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      select: {
        id: true,
        providerEventId: true,
        source: true,
        status: true,
        attempts: true,
        errorCode: true,
        receivedAt: true,
        processedAt: true,
        updatedAt: true,
      },
    });
  }

  listCommandsPage(
    tenantId: string,
    branchId: string,
    connectionId: string,
    request: PreparedCursorRequest,
  ) {
    return this.prisma.providerCommandJournal.findMany({
      where: {
        tenantId,
        branchId,
        connectionId,
        ...descendingDateIdWhere('createdAt', request),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      // Payload e idempotencyKey ficam fora da listagem: detalhe bruto exige
      // autorizacao e redacao proprias, nao deve vazar no heartbeat do Hub.
      select: {
        id: true,
        merchantRef: true,
        externalId: true,
        type: true,
        status: true,
        attempts: true,
        maxAttempts: true,
        lastError: true,
        lastErrorAt: true,
        nextAttemptAt: true,
        providerRef: true,
        respondedAt: true,
        abandonReason: true,
        requestedBy: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  /** Leitor de configuracao para as chaves de producao por provedor. */
  private readonly envGet = (key: string): string | undefined =>
    this.config?.get<string>(key) ?? process.env[key];

  private isProduction() {
    return (
      (this.config?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production'
    );
  }

  private productionEnabled() {
    return resolveReleaseCapabilitiesFrom(
      (key) => this.config?.get(key) ?? process.env[key],
    ).IFOOD_ORDERS_ENABLED;
  }

  private managementEnabled() {
    return resolveReleaseCapabilitiesFrom(
      (key) => this.config?.get(key) ?? process.env[key],
    ).IFOOD_MANAGEMENT_ENABLED;
  }

  private async assertProductionOrders(
    connection: DrainableConnection,
    stream: string,
    workCreatedAt?: Date,
  ) {
    if (!this.isProduction()) return;
    if (
      !this.productionEnabled() ||
      connection.provider !== 'ifood' ||
      stream !== 'orders' ||
      !(await this.productionGrants?.hasGrant(connection, workCreatedAt))
    ) {
      throw new IntegrationAdapterError(
        'IFOOD_PRODUCTION_GRANT_REQUIRED',
        'Orders/Events exige autorizacao vigente para esta fonte.',
      );
    }
  }

  private async assertEntitled(tenantId: string, provider: string) {
    const capabilities = ['integrations.connections.max'];
    if (provider === 'nuvem-fiscal') capabilities.push('fiscal.mirror');
    const resolved = await this.entitlements.resolveMany(
      tenantId,
      capabilities,
    );
    const disabled = resolved.find((entry) => !entry.enabled);
    if (disabled) {
      throw new ForbiddenException({
        code: 'COMMERCIAL_CAPABILITY_DISABLED',
        message: `Capability contratual indisponivel: ${disabled.capability}.`,
        capability: disabled.capability,
      });
    }
  }

  private claimWebhook(input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    adapterVersion: number;
    executionRevision: number;
    webhookSecretRevision: number;
    providerEventId: string;
    bodyHash: string;
    source: 'PARTNER' | 'PLATFORM';
    /**
     * Presente = claim DURAVEL (P1-4): corpo autenticado e headers do
     * allowlist gravados na mesma escrita do recibo, e lease nascendo JA
     * VENCIDO — o sinal de "pronto" para o processador assincrono. Ausente =
     * claim legado, sem payload, com o lease de 10 min do caminho sincrono.
     */
    deferred?: { payload: unknown; headers: Record<string, string> };
  }): Promise<
    | { claimed: false; receiptId: string; inFlight: boolean; durable: boolean }
    | { claimed: true; receiptId: string; leaseToken: string }
  > {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.$queryRaw<
        Array<{
          adapterVersion: number;
          executionRevision: number;
          webhookSecretRevision: number;
        }>
      >(Prisma.sql`
        SELECT "adapterVersion", "executionRevision", "webhookSecretRevision"
        FROM "IntegrationConnection"
        WHERE "id" = ${input.connectionId}
          AND "tenantId" = ${input.tenantId}
          AND "branchId" = ${input.branchId}
        FOR UPDATE
      `);
      if (
        current[0]?.adapterVersion !== input.adapterVersion ||
        current[0]?.executionRevision !== input.executionRevision ||
        current[0]?.webhookSecretRevision !== input.webhookSecretRevision
      ) {
        throw new IntegrationAdapterError(
          'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
          'A fonte ou o segredo mudou antes da reivindicacao do evento.',
        );
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`webhook:${input.connectionId}:${input.adapterVersion}:${input.executionRevision}:${input.webhookSecretRevision}:${input.providerEventId}`}, 0)) IS NULL AS "locked"`,
      );
      const existing = await tx.integrationWebhookReceipt.findUnique({
        where: {
          connectionId_adapterVersion_executionRevision_webhookSecretRevision_providerEventId:
            {
              connectionId: input.connectionId,
              adapterVersion: input.adapterVersion,
              executionRevision: input.executionRevision,
              webhookSecretRevision: input.webhookSecretRevision,
              providerEventId: input.providerEventId,
            },
        },
      });
      if (existing && existing.bodyHash !== input.bodyHash) {
        throw new ConflictException({
          code: 'INTEGRATION_WEBHOOK_ID_REUSED',
          message: 'O mesmo event id foi reutilizado com outro conteudo.',
        });
      }
      const now = new Date();
      if (existing?.status === 'PROCESSED') {
        return {
          claimed: false as const,
          receiptId: existing.id,
          inFlight: false,
          durable: false,
        };
      }
      const existingDurable =
        existing?.status === 'PROCESSING' && existing.payload !== null;
      if (
        existing?.status === 'PROCESSING' &&
        ((existing.leaseUntil && existing.leaseUntil > now) ||
          // Recibo duravel esperando (ou sendo) processado: o processador e
          // o dono dele agora. Reivindicar de novo so inflaria `attempts` e
          // trocaria o token debaixo de quem esta processando.
          existingDurable)
      ) {
        return {
          claimed: false as const,
          receiptId: existing.id,
          inFlight: true,
          durable: existingDurable,
        };
      }
      const leaseToken = randomUUID();
      // Legado: lease de 10 min, porque o chamador processa em seguida.
      // Duravel: lease ja vencido — o processador reivindica no proximo tick.
      const leaseUntil = input.deferred
        ? now
        : new Date(now.getTime() + 10 * 60_000);
      const durableColumns = input.deferred
        ? {
            payload: jsonInput(input.deferred.payload),
            headers: input.deferred.headers as Prisma.InputJsonObject,
          }
        : {};
      const receipt = existing
        ? await tx.integrationWebhookReceipt.update({
            where: { id: existing.id },
            data: {
              status: 'PROCESSING',
              errorCode: null,
              leaseToken,
              leaseUntil,
              attempts: { increment: 1 },
              ...durableColumns,
            },
          })
        : await tx.integrationWebhookReceipt.create({
            data: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              connectionId: input.connectionId,
              adapterVersion: input.adapterVersion,
              executionRevision: input.executionRevision,
              webhookSecretRevision: input.webhookSecretRevision,
              providerEventId: input.providerEventId,
              bodyHash: input.bodyHash,
              source: input.source,
              status: 'PROCESSING',
              attempts: 1,
              leaseToken,
              leaseUntil,
              ...durableColumns,
            },
          });
      return { claimed: true as const, receiptId: receipt.id, leaseToken };
    });
  }

  /**
   * Pedidos cujo detalhe respondeu 404 no pull (consistencia eventual do
   * parceiro). O adapter segura o ack dos nao-expirados — eles voltam sozinhos
   * no proximo polling. Os EXPIRADOS (evento com mais de 10 min) foram
   * confirmados para nao inflar o polling por 8 h, e por isso viram pendencia
   * CRITICAL: e um pedido que o parceiro anunciou e o PDV nunca mostrou.
   *
   * Chave por pedido: o mesmo pedido reaparecendo nao abre dez pendencias.
   * Falha aqui nao derruba o sync — a pendencia e diagnostico, nao dado.
   */
  private async recordUnavailableOrders(
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      brandId?: string | null;
    },
    executionRevision: number,
    raw: unknown,
  ) {
    if (!Array.isArray(raw) || raw.length === 0) return;
    const now = new Date();
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as {
        orderId?: unknown;
        eventCode?: unknown;
        eventCreatedAt?: unknown;
        expired?: unknown;
        reason?: unknown;
      };
      if (typeof item.orderId !== 'string' || !item.orderId) continue;
      // 29/08/2026: o adapter passou a dizer POR QUE o detalhe nao veio. Ate
      // aqui as tres causas viravam o MESMO texto ("HTTP 404 por mais de 10
      // minutos"), inclusive quando nenhum 404 aconteceu — a pendencia mentia
      // o diagnostico justamente para quem ia resolve-la.
      const reason =
        item.reason === 'READ_BUDGET' || item.reason === 'TOO_OLD'
          ? item.reason
          : 'DETAIL_404';
      if (item.expired !== true) {
        unavailableOrderLogger.warn(
          `Detalhe do pedido ${item.orderId} indisponivel (404); evento ${String(item.eventCode ?? '?')} segurado para o proximo polling.`,
        );
        continue;
      }
      const issueKey = `ORDER_DETAIL_UNAVAILABLE:${item.orderId}`;
      try {
        await this.prisma.integrationReconciliationIssue.upsert({
          where: {
            connectionId_executionRevision_issueKey: {
              connectionId: connection.id,
              executionRevision,
              issueKey,
            },
          },
          create: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            executionRevision,
            issueKey,
            issueType: 'ORDER_DETAIL_UNAVAILABLE',
            severity: 'CRITICAL',
            entityType: IntegrationEntityType.ORDER,
            externalId: item.orderId,
            expected: {
              eventCode: String(item.eventCode ?? 'UNKNOWN'),
              eventCreatedAt:
                typeof item.eventCreatedAt === 'string'
                  ? item.eventCreatedAt
                  : null,
            },
            actual: {
              reason,
              detail: unavailableOrderDetail(reason),
              gaveUpAt: now.toISOString(),
            },
          },
          update: {
            lastSeenAt: now,
            actual: {
              reason,
              detail: unavailableOrderDetail(reason),
              gaveUpAt: now.toISOString(),
            },
          },
        });
      } catch (error) {
        unavailableOrderLogger.error(
          `Falha ao registrar pendencia do pedido ${item.orderId}: ${safeErrorMessage(error)}`,
        );
      }
    }
  }

  private async persistPage(input: {
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
    };
    adapterVersion: number;
    executionRevision: number;
    syncRunId: string | null;
    webhookReceipt?: {
      id: string;
      leaseToken: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    };
    syncLeaseToken?: string;
    syncLeaseMs?: number;
    stream: string;
    records: CanonicalRecord[];
    nextCursor: string | null;
    watermark?: string | null;
    /**
     * Eventos crus do polling anexados a pagina (iFood: DELIVERY events).
     * Aplicados ao `ChannelOrderLink` DENTRO da mesma transacao que persiste a
     * pagina — o chamador confirma (ack) a pagina logo depois, e evento
     * confirmado sem persistir e evento perdido para sempre.
     */
    channelEvents?: unknown;
  }) {
    const prepared = input.records.map((record) => prepareRecord(record));
    const materializedOrderIds: string[] = [];
    const updatedOrderIds: string[] = [];
    const partnerConfirmedOrderIds: string[] = [];
    const disputeAnnouncements: ChannelDisputeAnnouncement[] = [];
    /** Entregas cujo pedido de entregador do parceiro mudou de estado. */
    const driverRequestDeliveryIds: string[] = [];
    const outcome = await this.prisma.$transaction(async (tx) => {
      const committedAt = input.webhookReceipt ? new Date() : null;
      await assertConnectionRevision(
        tx,
        input.connection,
        input.adapterVersion,
        input.executionRevision,
        input.webhookReceipt?.webhookSecretRevision,
      );
      if (input.syncRunId) {
        if (!input.syncLeaseToken) {
          throw new IntegrationAdapterError(
            'INTEGRATION_SYNC_LEASE_REQUIRED',
            'Execucao sem token de lease.',
          );
        }
        await assertRunOwned(tx, input.syncRunId, input.syncLeaseToken);
      }
      const inserted = await tx.integrationExternalRecord.createMany({
        data: prepared.map(({ sanitized, digest }) => ({
          tenantId: input.connection.tenantId,
          branchId: input.connection.branchId,
          connectionId: input.connection.id,
          syncRunId: input.syncRunId,
          sourceStream: input.stream,
          entityType: sanitized.entityType,
          externalId: sanitized.externalId,
          reference: sanitized.reference,
          operation: sanitized.operation,
          adapterVersion: input.adapterVersion,
          executionRevision: input.executionRevision,
          schemaVersion: sanitized.schemaVersion,
          payload: sanitized.payload as Prisma.InputJsonValue,
          checksum: digest,
          sourceUpdatedAt: dateOrNull(sanitized.sourceUpdatedAt),
          committedAt,
        })),
        skipDuplicates: true,
      });

      if (input.webhookReceipt) {
        const fiscalExternalIds = prepared
          .filter(({ sanitized }) => sanitized.entityType === 'FISCAL_DOCUMENT')
          .map(({ sanitized }) => sanitized.externalId);
        const winningFiscal = await winningRecordsForEntity(
          tx,
          input.connection,
          input.adapterVersion,
          input.executionRevision,
          IntegrationEntityType.FISCAL_DOCUMENT,
          fiscalExternalIds,
        );
        await materializeFiscalRecords(
          tx,
          input.connection,
          winningFiscal,
          input.adapterVersion,
          input.executionRevision,
          true,
        );
        await linkChannelOrders(
          tx,
          input.connection,
          await winningRecordsForEntity(
            tx,
            input.connection,
            input.adapterVersion,
            input.executionRevision,
            IntegrationEntityType.ORDER,
            prepared
              .filter(({ sanitized }) => sanitized.entityType === 'ORDER')
              .map(({ sanitized }) => sanitized.externalId),
          ),
          input.executionRevision,
          materializedOrderIds,
          updatedOrderIds,
          partnerConfirmedOrderIds,
          // Porta 2 de 2 do portao de conta: o recibo de webhook do parceiro.
          this.posCoreGate,
        );
        await archiveMappingsForWinningDeletes(tx, {
          connection: input.connection,
          adapterVersion: input.adapterVersion,
          executionRevision: input.executionRevision,
          identities: prepared.map(({ sanitized }) => ({
            entityType: sanitized.entityType,
            externalId: sanitized.externalId,
          })),
        });
      }

      // A ponte dos eventos DELIVERY (contrato do item (1)/(6)): o adapter os
      // anexa a pagina porque eles nao viram registro canonico, e este e o
      // unico momento em que ainda nao foram confirmados no parceiro. Roda nos
      // DOIS caminhos (polling e webhook) e antes do checkpoint do lease.
      await applyChannelLogisticsEvents(
        tx,
        input.connection,
        input.channelEvents,
        updatedOrderIds,
      );

      // Status do pedido SEM registro (A-05): o adapter nao releu o detalhe
      // de pedido ja vinculado; o CFM/RTP/DSP/CON/CAN chega so pelo evento e
      // e aplicado aqui, antes do ack, com a mesma regra do caminho por
      // registro. DEPOIS dos eventos DELIVERY de proposito: o CAN le o
      // metadata da linha do tempo que acabou de ser gravada.
      await applyChannelOrderStatusEvents(
        tx,
        input.connection,
        input.channelEvents,
        {
          executionRevision: input.executionRevision,
          recordedExternalIds: new Set(
            prepared
              .filter(({ sanitized }) => sanitized.entityType === 'ORDER')
              .map(({ sanitized }) => sanitized.externalId),
          ),
        },
        updatedOrderIds,
        partnerConfirmedOrderIds,
      );

      // HANDSHAKE_DISPUTE/HANDSHAKE_SETTLEMENT vem no MESMO lote de eventos e
      // com o MESMO risco: o ack logo depois nao reentrega. A disputa tem
      // PRAZO (expiresAt) — perder o evento aqui e perder a defesa por
      // decurso, entao a gravacao acontece antes do checkpoint do lease.
      await applyChannelDisputeEvents(
        tx,
        input.connection,
        input.channelEvents,
        disputeAnnouncements,
      );

      // Sob Demanda (onda 3): REQUEST_DRIVER_SUCCESS/FAILED vem no MESMO lote
      // e correm o MESMO risco do ack. Sem gravar aqui, uma entrega ficaria em
      // REQUESTED para sempre depois de o entregador ja ter sido alocado — ou
      // o operador nunca saberia por que a corrida foi recusada.
      await applyChannelDriverRequestEvents(
        tx,
        input.connection,
        input.channelEvents,
        driverRequestDeliveryIds,
      );

      if (input.syncRunId && input.syncLeaseToken) {
        const renewed = await tx.integrationSyncRun.updateMany({
          where: {
            id: input.syncRunId,
            status: IntegrationSyncRunStatus.RUNNING,
            leaseToken: input.syncLeaseToken,
          },
          data: {
            received: { increment: prepared.length },
            persisted: { increment: inserted.count },
            deduplicated: { increment: prepared.length - inserted.count },
            cursorAfter: input.nextCursor,
            watermarkAfter: dateOrNull(input.watermark),
            pagesProcessed: { increment: 1 },
            sourceExhausted: input.nextCursor === null,
            leaseUntil: new Date(
              Date.now() + (input.syncLeaseMs ?? DEFAULT_SYNC_LIMITS.leaseMs),
            ),
          },
        });
        if (renewed.count !== 1) {
          throw new IntegrationAdapterError(
            'INTEGRATION_SYNC_FENCED',
            'A sincronizacao perdeu seu lease antes do checkpoint.',
          );
        }
      }
      if (input.webhookReceipt) {
        const completed = await tx.integrationWebhookReceipt.updateMany({
          where: {
            id: input.webhookReceipt.id,
            connectionId: input.connection.id,
            adapterVersion: input.webhookReceipt.adapterVersion,
            executionRevision: input.webhookReceipt.executionRevision,
            webhookSecretRevision: input.webhookReceipt.webhookSecretRevision,
            status: 'PROCESSING',
            leaseToken: input.webhookReceipt.leaseToken,
            leaseUntil: { gt: committedAt ?? new Date() },
          },
          data: {
            status: 'PROCESSED',
            processedAt: committedAt,
            leaseToken: null,
            leaseUntil: null,
            // O corpo ja virou registro/evento de canal: o recibo de longa
            // vida volta a ser so hash + desfecho (retencao minimizada).
            payload: Prisma.DbNull,
            headers: Prisma.DbNull,
          },
        });
        if (completed.count !== 1) {
          throw new IntegrationAdapterError(
            'INTEGRATION_WEBHOOK_FENCED',
            'O lease do webhook expirou antes da conclusao.',
          );
        }
      }
      return { persisted: inserted.count, received: prepared.length };
    });

    // Mesmo motivo do caminho de polling: so depois do commit.
    this.announceMaterializedOrders(input.connection, materializedOrderIds);
    this.announceOrderUpdates(input.connection, updatedOrderIds);
    this.announceChannelDisputes(input.connection, disputeAnnouncements);
    this.announceDriverRequests(input.connection, driverRequestDeliveryIds);
    await this.promotePartnerConfirmed(
      input.connection,
      partnerConfirmedOrderIds,
    );
    // Auto-aceite tambem no caminho do webhook — o pedido materializado por
    // webhook espera a MESMA confirmacao. Aqui nao ha drain no fim: o
    // ACCEPT_ORDER enfileirado sai no proximo ciclo do scheduler, pelo
    // `drainDueConnections` — que roda mesmo com a sincronizacao falhando.
    await this.autoAcceptMaterializedOrders(
      input.connection,
      materializedOrderIds,
    );
    return outcome;
  }

  /**
   * Disputa aberta ou resolvida: as telas precisam do prazo AGORA.
   *
   * `channel.dispute` e o evento que o roteador do front escuta para
   * invalidar ["channel-orders"] e ["channel-orders","disputes"]. POS-commit,
   * como todo realtime deste servico.
   */
  /**
   * Sob Demanda: a Central de Rotas precisa saber AGORA que o entregador foi
   * alocado (ou que a corrida foi recusada). POS-commit, como todo realtime
   * deste servico, e so com IDS no payload.
   */
  private announceDriverRequests(
    connection: { tenantId: string; branchId: string },
    deliveryOrderIds: readonly string[],
  ) {
    for (const deliveryOrderId of new Set(deliveryOrderIds)) {
      try {
        this.realtime.emitToBranch(
          connection.tenantId,
          connection.branchId,
          'delivery.updated',
          { deliveryOrderId, source: 'channel-shipping' },
        );
      } catch {
        /* o refetch periodico da tela cobre a perda do aviso */
      }
    }
  }

  private announceChannelDisputes(
    connection: { tenantId: string; branchId: string },
    disputes: readonly ChannelDisputeAnnouncement[],
  ) {
    for (const dispute of disputes) {
      try {
        this.realtime.emitToBranch(
          connection.tenantId,
          connection.branchId,
          'channel.dispute',
          { disputeId: dispute.disputeId, orderId: dispute.orderId },
        );
      } catch {
        /* o refetch periodico da tela cobre a perda do aviso */
      }
    }
  }

  /**
   * Promove pedidos DRAFT confirmados NO PARCEIRO (CFM de outro sistema).
   *
   * Roda DEPOIS do commit da sincronizacao porque `acceptFromPartner` abre a
   * propria transacao (tickets, estoque, rota). Falha de um pedido nao segura
   * os demais nem a sincronizacao.
   *
   * O RETRY e a VARREDURA, nao o polling: o evento CFM ja foi confirmado
   * (ack) na transacao da pagina e o parceiro NAO reentrega evento
   * confirmado — contar com "o proximo polling reencontra o CFM" seria
   * mentira. Por isso cada execucao tambem varre os vinculos cujo
   * `externalStatus` segue CFM/CONFIRMED com o pedido local ainda DRAFT e
   * tenta a promocao de novo (o metodo e idempotente).
   */
  private async promotePartnerConfirmed(
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      brandId?: string | null;
    },
    orderIds: readonly string[],
  ) {
    if (!this.channelOrderReview) return;
    let swept: readonly string[] = [];
    try {
      swept = await sweepPartnerConfirmedDraftOrders(this.prisma, connection);
    } catch {
      /* a varredura e rede de seguranca; os ids do run corrente seguem */
    }
    for (const orderId of new Set([...orderIds, ...swept])) {
      try {
        await this.channelOrderReview.acceptFromPartner({
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          orderId,
        });
      } catch {
        /* pedido ja revisado ou em disputa de corrida: o estado local vence */
      }
    }
  }

  /**
   * Aceite AUTOMATICO dos pedidos recem-materializados (onda 2).
   *
   * POS-commit sempre — acceptAutomatic abre a propria transacao — e nunca
   * derruba a sincronizacao: falha de um pedido (ou da leitura da config)
   * degrada para a fila humana de aceite, que continua existindo. O gate e a
   * config da conexao; no caminho do webhook ela nao vem no objeto e e lida
   * aqui (uma query por lote). O metodo revalida o toggle por dentro — este
   * check e so para nao carregar N pedidos de uma conexao com o aceite manual.
   *
   * O RETRY e a VARREDURA, como no `promotePartnerConfirmed`: os ids do run
   * so existem no ciclo em que o pedido materializou, e um pod reiniciado
   * entre o commit e este gancho deixaria o pedido DRAFT para sempre — ate o
   * iFood cancela-lo sozinho, com penalidade. Por isso a varredura roda a
   * cada ciclo, inclusive quando o lote esta vazio.
   */
  private async autoAcceptMaterializedOrders(
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      config?: Prisma.JsonValue | null;
    },
    orderIds: readonly string[],
  ) {
    if (!this.channelOrderReview) return;
    try {
      const config =
        connection.config !== undefined
          ? connection.config
          : ((
              await this.prisma.integrationConnection.findFirst({
                where: {
                  id: connection.id,
                  tenantId: connection.tenantId,
                  branchId: connection.branchId,
                },
                select: { config: true },
              })
            )?.config ?? null);
      if (!autoAcceptEnabled(config)) return;
      let swept: readonly string[] = [];
      try {
        swept = await sweepAutoAcceptDraftOrders(this.prisma, connection);
      } catch {
        /* a varredura e rede de seguranca; os ids do run corrente seguem */
      }
      for (const orderId of new Set([...orderIds, ...swept])) {
        try {
          await this.channelOrderReview.acceptAutomatic({
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            orderId,
          });
        } catch {
          /* pedido em corrida ou efeito local falhou: a fila humana cobre */
        }
      }
    } catch {
      /* config ilegivel neste instante: aceite manual continua valendo */
    }
  }

  /**
   * Anuncia pedidos de canal recem-criados para as telas abertas.
   *
   * `order.created` e o mesmo evento que o roteador de invalidacao do front ja
   * escuta para os pedidos internos — reusar o nome faz a lista de pedidos, a
   * cozinha e o bar se atualizarem sem nenhum codigo novo na tela.
   */
  private announceMaterializedOrders(
    connection: { tenantId: string; branchId: string },
    orderIds: readonly string[],
  ) {
    for (const orderId of orderIds) {
      // Falha de socket nao pode derrubar uma sincronizacao que ja gravou: o
      // pedido esta no banco e a tela ainda tem o polling de 5s como rede.
      try {
        this.realtime.emitToBranch(
          connection.tenantId,
          connection.branchId,
          'order.created',
          { orderId, source: 'channel' },
        );
      } catch {
        /* o refetch periodico da tela cobre a perda do aviso */
      }
    }
  }

  /**
   * Avisa as telas que a LOGISTICA de um pedido existente mudou (motoboy
   * alocado, linha do tempo avancou). `order.updated` de proposito: o roteador
   * de invalidacao do front ja invalida channel-orders em qualquer `order.*`,
   * entao nenhum codigo novo de tela e necessario. POS-commit, como o
   * `order.created` — dentro da transacao o dado ainda nao existe para
   * ninguem.
   */
  private announceOrderUpdates(
    connection: { tenantId: string; branchId: string },
    orderIds: readonly string[],
  ) {
    for (const orderId of orderIds) {
      try {
        this.realtime.emitToBranch(
          connection.tenantId,
          connection.branchId,
          'order.updated',
          { orderId, source: 'channel' },
        );
      } catch {
        /* o refetch periodico da tela cobre a perda do aviso */
      }
    }
  }
}

export async function renewRunLease(
  db: Pick<PrismaService, 'integrationSyncRun'>,
  runId: string,
  leaseToken: string,
  leaseMs: number,
  /**
   * `markPoll`: a renovacao que antecede o `pull` tambem carimba
   * `lastPollAt` — o instante do GET de polling que o piso de 30 s mede
   * (P1-5). Na mesma escrita do lease, sem uma ida extra ao banco.
   */
  options: { markPoll?: boolean; pollAt?: Date | null } = {},
) {
  const now = new Date();
  const lastPollAt = options.pollAt ?? (options.markPoll ? now : null);
  const renewed = await db.integrationSyncRun.updateMany({
    where: {
      id: runId,
      status: IntegrationSyncRunStatus.RUNNING,
      leaseToken,
      leaseUntil: { gt: now },
    },
    data: {
      leaseUntil: new Date(now.getTime() + leaseMs),
      ...(lastPollAt ? { lastPollAt } : {}),
    },
  });
  if (renewed.count !== 1) {
    throw new IntegrationAdapterError(
      'INTEGRATION_SYNC_FENCED',
      'A sincronizacao perdeu seu lease e nao pode continuar.',
    );
  }
}

/**
 * Piso entre dois GETs de polling da MESMA conexao (P1-5): o que o iFood
 * fiscaliza como "polling rapido demais". Vale para o stream `orders` (o
 * polling de eventos); snapshot de catalogo/fiscal nao tem essa regra.
 */
export const POLLING_MIN_INTERVAL_MS = 30_000;

/**
 * FOLGA DO AGENDAMENTO (09/11/2026). O piso de 30 s era cumprido NO LIMITE:
 * `lastPollAt` e gravado ANTES do GET e a proxima execucao saia aos 30,0 s.
 * Qualquer diferenca de latencia entre duas respostas (2 s numa, 0,3 s na
 * outra) virava intervalo de 28 s no medidor, e a rede tambem pode encurtar o
 * intervalo que o iFood mede do lado dele. Na conta da Caserita (3 lojas) isso
 * acendeu `POLLING_TOO_FAST` todo dia: 1 a 8 vezes por loja, minimo de 27 s.
 * O agendamento passa a esperar o piso + esta folga; o LIMIAR do medidor
 * continua em 30 s (`ifood-misuse-metrics.ts`).
 *
 * A folga cobre so o tremor da rede. O atraso GRANDE (buscar token novo antes
 * do GET: depois de cada implantacao e a cada vencimento, 1 a 3 s) e corrigido
 * na origem: o adapter devolve `polledAtMs`, o instante em que o GET saiu de
 * fato, e e ele que vira `lastPollAt` (ver `pollInstantOf`).
 */
export const POLLING_SCHEDULE_MARGIN_MS = 1_000;

/**
 * Instante do ULTIMO GET de polling desta conexao/stream, ou null.
 *
 * `lastPollAt` e a verdade; `startedAt` cobre execucoes anteriores a coluna
 * (o GET sai logo depois do claim); `createdAt` e o ultimo recurso. A
 * execucao mais recente por `createdAt` basta porque as execucoes de uma
 * conexao sao sequenciais (guard de empilhamento + lock consultivo).
 */
export async function lastPollInstant(
  db: Pick<PrismaService, 'integrationSyncRun'>,
  connectionId: string,
  stream: string,
): Promise<Date | null> {
  const recent = await db.integrationSyncRun.findFirst({
    where: { connectionId, stream },
    orderBy: { createdAt: 'desc' },
    select: { lastPollAt: true, startedAt: true, createdAt: true },
  });
  if (!recent) return null;
  return recent.lastPollAt ?? recent.startedAt ?? recent.createdAt;
}

/**
 * Quando uma execucao pedida AGORA pode rodar sem furar o piso do polling.
 * Null = ja pode (nunca pollou, ou o piso venceu, ou o stream nao tem piso).
 */
export function scheduledAvailableAt(
  stream: string,
  lastPollAt: Date | null,
  now: Date,
): Date | null {
  if (stream !== 'orders' || !lastPollAt) return null;
  const earliest =
    lastPollAt.getTime() + POLLING_MIN_INTERVAL_MS + POLLING_SCHEDULE_MARGIN_MS;
  return earliest > now.getTime() ? new Date(earliest) : null;
}

/**
 * Piso da retentativa do POLLING (stream `orders`). O iFood conta polling
 * mais rapido que 30 s como uso indevido, e a retentativa de um run falho
 * (~2 s com jitter) era justamente um segundo GET /events:polling dentro da
 * janela do primeiro — medido pela propria tela de uso indevido. Os outros
 * streams (snapshot de catalogo, fiscal) continuam com o backoff curto.
 */
/**
 * `polledAtMs` da pagina, quando o adapter informa (iFood: o instante do GET
 * de polling, depois do token). Valor fora de forma, ou no futuro, e
 * ignorado: a marca de antes do `pull` continua valendo.
 */
export function pollInstantOf(page: unknown, nowMs = Date.now()): Date | null {
  if (!page || typeof page !== 'object') return null;
  const value = (page as { polledAtMs?: unknown }).polledAtMs;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value <= 0 || value > nowMs) return null;
  return new Date(value);
}

export const POLLING_STREAM_RETRY_FLOOR_MS =
  POLLING_MIN_INTERVAL_MS + POLLING_SCHEDULE_MARGIN_MS;

export function integrationRetryDelayMs(
  runId: string,
  attempt: number,
  stream?: string | null,
) {
  const exponent = Math.max(0, Math.min(8, attempt - 1));
  const base = Math.min(60_000, 2_000 * 2 ** exponent);
  const bucket = Number.parseInt(
    canonicalChecksum(`${runId}:${attempt}`).slice(0, 8),
    16,
  );
  const jitter = 0.75 + (bucket / 0xffffffff) * 0.5;
  const delay = Math.max(1_000, Math.round(base * jitter));
  return stream === 'orders'
    ? Math.max(POLLING_STREAM_RETRY_FLOOR_MS, delay)
    : delay;
}

function nextIntegrationRetryAt(
  runId: string,
  attempt: number,
  stream?: string | null,
) {
  return new Date(Date.now() + integrationRetryDelayMs(runId, attempt, stream));
}

export function resolveSyncLimits(
  config: Prisma.JsonValue,
): IntegrationSyncProcessingLimits {
  const source =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : {};
  const pullTimeoutMs = boundedInteger(
    source.syncPullTimeoutMs,
    DEFAULT_SYNC_LIMITS.pullTimeoutMs,
    5_000,
    60_000,
  );
  const configuredLeaseMs = boundedInteger(
    source.syncLeaseMs,
    DEFAULT_SYNC_LIMITS.leaseMs,
    60_000,
    10 * 60_000,
  );
  return {
    pageSize: boundedInteger(
      source.syncPageSize,
      DEFAULT_SYNC_LIMITS.pageSize,
      1,
      100,
    ),
    maxPages: boundedInteger(
      source.syncMaxPages,
      DEFAULT_SYNC_LIMITS.maxPages,
      1,
      100,
    ),
    maxItems: boundedInteger(
      source.syncMaxItems,
      DEFAULT_SYNC_LIMITS.maxItems,
      1,
      5_000,
    ),
    maxWallClockMs: boundedInteger(
      source.syncMaxWallClockMs,
      DEFAULT_SYNC_LIMITS.maxWallClockMs,
      30_000,
      15 * 60_000,
    ),
    pullTimeoutMs,
    leaseMs: Math.max(configuredLeaseMs, pullTimeoutMs + 30_000),
  };
}

export function parseProviderWebhookRecords(value: unknown): CanonicalRecord[] {
  if (!Array.isArray(value)) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WEBHOOK_RECORDS_INVALID',
      'O parser do webhook retornou um lote invalido.',
    );
  }
  const limits =
    PROVIDER_WEBHOOK_LIMITS_BY_VERSION[
      CURRENT_PROVIDER_WEBHOOK_CONTRACT_VERSION
    ];
  if (value.length > limits.maxRecords) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WEBHOOK_RECORD_LIMIT_EXCEEDED',
      `O webhook v${CURRENT_PROVIDER_WEBHOOK_CONTRACT_VERSION} excedeu o limite de ${limits.maxRecords} registros.`,
    );
  }
  return value.map(parseCanonicalRecord);
}

function boundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  return Number.isSafeInteger(value)
    ? Math.min(maximum, Math.max(minimum, Number(value)))
    : fallback;
}

function assertWithinDeadline(deadline: number) {
  if (Date.now() >= deadline) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WALL_CLOCK_GUARD_REACHED',
      'A sincronizacao excedeu o prazo total seguro.',
    );
  }
}

/**
 * Corrida entre a operacao e o prazo. `onTimeout` dispara JUNTO com a
 * rejeicao: a promessa abandonada continuava rodando por baixo (os sleeps de
 * 404 do adapter e seus GETs), e e por esse gancho que o sync aborta o
 * `AbortSignal` da pagina para o adapter parar de verdade.
 */
export function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  code: string,
  message: string,
  onTimeout?: () => void,
) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        /* o cancelamento e cortesia; o timeout e o que conta */
      }
      reject(new IntegrationAdapterError(code, message, true));
    }, timeoutMs);
    timer.unref?.();
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function prepareRecord(original: CanonicalRecord) {
  if (
    original.operation === 'DELETE' &&
    dateOrNull(original.sourceUpdatedAt) === null
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_DELETE_TIMESTAMP_REQUIRED',
      'Registros removidos exigem sourceUpdatedAt para ordenacao deterministica.',
    );
  }
  const payload =
    original.entityType === 'FISCAL_DOCUMENT'
      ? sanitizeFiscalPayload(original.payload)
      : { ...original.payload };
  const sanitized: CanonicalRecord = { ...original, payload };
  return { original, sanitized, digest: checksum(sanitized) };
}

async function stageSnapshotTombstones(
  tx: Prisma.TransactionClient,
  input: {
    connection: { id: string; tenantId: string; branchId: string };
    runId: string;
    stream: string;
    adapterVersion: number;
    executionRevision: number;
    entityTypes: readonly CanonicalEntityType[];
    committedAt: Date;
  },
) {
  const entityTypes = input.entityTypes.map(
    (entityType) => Prisma.sql`${entityType}::"IntegrationEntityType"`,
  );
  const missing = await tx.$queryRaw<
    Array<{
      entityType: IntegrationEntityType;
      externalId: string;
      reference: string | null;
      schemaVersion: number;
      sourceUpdatedAt: Date | null;
    }>
  >(Prisma.sql`
    WITH current_records AS (
      SELECT DISTINCT ON (record."entityType", record."externalId")
        record."entityType",
        record."externalId",
        record."reference",
        record."schemaVersion",
        record."operation",
        record."sourceUpdatedAt"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."tenantId" = ${input.connection.tenantId}
        AND record."branchId" = ${input.connection.branchId}
        AND record."connectionId" = ${input.connection.id}
        AND record."adapterVersion" = ${input.adapterVersion}
        AND record."executionRevision" = ${input.executionRevision}
        AND record."committedAt" IS NOT NULL
        AND record."entityType" IN (${Prisma.join(entityTypes)})
      ORDER BY
        record."entityType" ASC,
        record."externalId" ASC,
        ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
    ), seen_in_run AS (
      SELECT DISTINCT record."entityType", record."externalId"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."connectionId" = ${input.connection.id}
        AND record."syncRunId" = ${input.runId}
        AND record."entityType" IN (${Prisma.join(entityTypes)})
    )
    SELECT
      current."entityType",
      current."externalId",
      current."reference",
      current."schemaVersion",
      current."sourceUpdatedAt"
    FROM current_records AS current
    LEFT JOIN seen_in_run AS seen
      ON seen."entityType" = current."entityType"
     AND seen."externalId" = current."externalId"
    WHERE current."operation" = 'UPSERT'::"IntegrationRecordOperation"
      AND seen."externalId" IS NULL
  `);
  if (missing.length === 0) return 0;
  const prepared = missing.map((record) => {
    const priorTime = record.sourceUpdatedAt?.getTime() ?? 0;
    const sourceUpdatedAt = new Date(
      Math.max(input.committedAt.getTime(), priorTime + 1),
    ).toISOString();
    return prepareRecord(
      parseCanonicalRecord({
        entityType: record.entityType,
        externalId: record.externalId,
        reference: record.reference ?? undefined,
        operation: 'DELETE',
        schemaVersion: record.schemaVersion,
        sourceUpdatedAt,
        payload: {
          reason: 'snapshot_absent',
          authoritativeRunId: input.runId,
        },
      }),
    );
  });
  const inserted = await tx.integrationExternalRecord.createMany({
    data: prepared.map(({ sanitized, digest }) => ({
      tenantId: input.connection.tenantId,
      branchId: input.connection.branchId,
      connectionId: input.connection.id,
      syncRunId: input.runId,
      sourceStream: input.stream,
      entityType: sanitized.entityType,
      externalId: sanitized.externalId,
      reference: sanitized.reference,
      operation: sanitized.operation,
      adapterVersion: input.adapterVersion,
      executionRevision: input.executionRevision,
      schemaVersion: sanitized.schemaVersion,
      payload: sanitized.payload as Prisma.InputJsonValue,
      checksum: digest,
      sourceUpdatedAt: dateOrNull(sanitized.sourceUpdatedAt),
      committedAt: null,
    })),
    skipDuplicates: true,
  });
  return inserted.count;
}

type MaterializedRecord = {
  record: CanonicalRecord;
  checksum: string;
};

/**
 * Registros vencedores de UM tipo de entidade.
 *
 * O `entityType` entra por parametro, e nao fixo no SQL, porque o nome antigo
 * (`winningFiscalRecords`) escondia um filtro `= 'FISCAL_DOCUMENT'` dentro da
 * consulta enquanto a assinatura parecia generica. Quem chamasse passando ids
 * de `ORDER` recebia lista vazia — sem erro, sem log, so nada acontecendo. Foi
 * exatamente esse silencio que deixou 23 pedidos do iFood espelhados sem gerar
 * um unico vinculo de canal.
 */
/**
 * Lease implicito do claim IN_FLIGHT: um comando marcado ha mais que isto sem
 * desfecho gravado e de um processo que MORREU entre o claim e a escrita
 * (crash/deploy no meio do POST). Sem devolver a PENDING ele ficaria
 * IN_FLIGHT para sempre — nenhum caminho o retoma — e um ACCEPT_ORDER preso
 * assim significa o iFood cancelando por decurso um pedido que a cozinha ja
 * produz. Reenviar e seguro: a `idempotencyKey` e estavel e o provedor
 * deduplica por ela.
 */
export const PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS = 5 * 60_000;

/**
 * De quanto em quanto o escoamento confere de novo o aviso ao parceiro
 * segurado por cancelamento aberto (trava 3 na saida, `partnerSignalHeld`).
 * Curto: com a negativa, o entregador e o cliente esperam no maximo isso a
 * mais que o ciclo de sempre.
 */
export const PARTNER_SIGNAL_HOLD_RECHECK_MS = 15_000;

/**
 * Voz do funil de comandos fora de uma instancia Nest: `drainProviderCommands`
 * e funcao exportada (os specs a chamam direto), entao o logger vive no
 * modulo, nao num service.
 */
const providerCommandDrainLogger = new Logger('ProviderCommandDrain');

/**
 * As duas escritas condicionais do passo por comando, sobre Prisma.
 *
 * A condicao e a garantia, nao um detalhe do `where`: o claim so vence a
 * partir de PENDING (dois drenadores => um envio) e o desfecho so e gravado
 * enquanto a linha estiver IN_FLIGHT (o evento do parceiro que fechou a linha
 * durante o POST vence o nosso desfecho). `count === 1` e o que transporta as
 * duas condicoes para quem chama.
 */
const ORDER_PROGRESS_COMMAND_TYPES: ProviderCommandType[] = [
  ProviderCommandType.ACCEPT_ORDER,
  ProviderCommandType.START_PREPARATION,
  ProviderCommandType.READY_TO_PICKUP,
  ProviderCommandType.DISPATCH_ORDER,
];

/**
 * Desfecho definitivo sem sucesso. Uma linha assim e reenviada por uma linha
 * MAIS NOVA do mesmo tipo e do mesmo pedido: o reenvio deliberado com
 * `attemptEpoch` (o "Avisar o iFood" depois de uma recusa). Sem isso o reenvio
 * ficava preso atras da propria recusa e o parceiro nunca ouvia.
 *
 * O reenvio HERDA O LUGAR DA RECUSA na fila (16/11/2026, H-2):
 * - ele nao espera o que nasceu entre a recusa e ele (o START_PREPARATION que
 *   a varredura enfileirou depois de um pronto recusado): antes os dois se
 *   seguravam para sempre, e nem o entregador nem o preparo saiam;
 * - o que nasceu entre a recusa e o reenvio espera o reenvio terminar
 *   SUCCEEDED e sai depois dele (antes ficava preso para sempre);
 * - a recusa sem reenvio, ou com o reenvio ainda sem SUCCEEDED, segue
 *   segurando quem vem depois, como sempre.
 */
const SUPERSEDABLE_PROGRESS_STATUSES: ProviderCommandStatus[] = [
  ProviderCommandStatus.REJECTED,
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.ABANDONED,
];

/**
 * Serialize the database claim, not the HTTP request. A row-level CAS prevents
 * duplicate sends of one command but does not stop another drainer claiming its
 * successor while the first request is in flight or waiting for retry.
 *
 * Keep the journal's existing createdAt/sequence order (including legacy rows),
 * and only couple progress commands for the same remote order. Cancellation,
 * acknowledgments, reviews and catalog commands retain their own policies.
 * A resend takes the place of the refusal it resends; a refused predecessor
 * stops holding once its resend has SUCCEEDED (`SUPERSEDABLE_PROGRESS_STATUSES`).
 */
async function claimOrderProgressCommand(
  prisma: PrismaService,
  tenantId: string,
  command: ProviderCommandRow,
  now: Date,
): Promise<boolean> {
  if (prisma.hasAmbientTransaction?.()) return false;
  return prisma.$transaction(async (tx) => {
    const first = await tx.providerCommandJournal.findFirst({
      where: { tenantId, id: command.id },
    });
    if (!first || !ORDER_PROGRESS_COMMAND_TYPES.includes(first.type))
      return false;
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "IntegrationConnection"
      WHERE "tenantId"=${tenantId} AND "branchId"=${first.branchId}
        AND "id"=${first.connectionId} FOR UPDATE
    `);
    if (!locked.length) return false;
    const connection = await tx.integrationConnection.findFirst({
      where: { tenantId, branchId: first.branchId, id: first.connectionId },
    });
    if (
      !connection ||
      (first.executionRevision !== null &&
        first.executionRevision !== connection.executionRevision)
    )
      return false;
    const config = connection.config;
    if (
      connection.provider === 'ifood' &&
      (!config ||
        typeof config !== 'object' ||
        Array.isArray(config) ||
        config.merchantId !== first.merchantRef)
    )
      return false;
    const gate = resolveKillSwitch(
      await loadKillSwitchInput(tx, {
        tenantId,
        connectionId: first.connectionId,
      }),
      'COMMAND_PROVIDER',
    );
    if (!gate.allowed) return false;
    const selected = await tx.providerCommandJournal.findFirst({
      where: {
        tenantId,
        branchId: first.branchId,
        connectionId: first.connectionId,
        merchantRef: first.merchantRef,
        id: command.id,
        type: command.type as ProviderCommandType,
        externalId: command.externalId,
        idempotencyKey: command.idempotencyKey,
        executionRevision: command.executionRevision,
        status: ProviderCommandStatus.PENDING,
        attempts: command.attempts,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
    });
    if (!selected) return false;
    const sameOrder = {
      branchId: selected.branchId,
      connectionId: selected.connectionId,
      merchantRef: selected.merchantRef,
      externalId: selected.externalId,
    };
    type JournalPlace = { createdAt: Date; sequence: bigint };
    const before = (place: JournalPlace) => [
      { createdAt: { lt: place.createdAt } },
      { createdAt: place.createdAt, sequence: { lt: place.sequence } },
    ];
    const after = (place: JournalPlace) => [
      { createdAt: { gt: place.createdAt } },
      { createdAt: place.createdAt, sequence: { gt: place.sequence } },
    ];
    // Uma chamada do pedido em voo antes do candidato segura sempre: duas
    // chamadas do mesmo pedido nunca correm juntas.
    const inFlight = await tx.providerCommandJournal.findFirst({
      where: {
        tenantId,
        ...sameOrder,
        id: { not: selected.id },
        type: { in: ORDER_PROGRESS_COMMAND_TYPES },
        status: ProviderCommandStatus.IN_FLIGHT,
        OR: before(selected),
      },
      select: { id: true },
    });
    if (inFlight) return false;
    // O lugar do candidato na fila. O reenvio herda o da recusa que ele
    // reenvia: anda para tras pelas linhas do MESMO tipo enquanto forem
    // recusas. Sem reenvio, o lugar e o do proprio candidato. Cada volta
    // recua uma linha, entao o laco termina.
    let place: JournalPlace = selected;
    for (;;) {
      const older = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId,
          ...sameOrder,
          id: { not: selected.id },
          type: selected.type,
          OR: before(place),
        },
        orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
        select: { status: true, createdAt: true, sequence: true },
      });
      if (!older || !SUPERSEDABLE_PROGRESS_STATUSES.includes(older.status))
        break;
      place = older;
    }
    // Quem esta antes desse lugar e nao terminou SUCCEEDED segura o
    // candidato, salvo a recusa cujo reenvio ja terminou SUCCEEDED (o reenvio
    // ocupou o lugar dela e passou). O que nasceu entre a recusa e o reenvio
    // fica depois do lugar herdado e nao segura o reenvio. Cada volta tira uma
    // linha do pedido, entao o laco termina.
    const settled: string[] = [];
    for (;;) {
      const predecessor = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId,
          ...sameOrder,
          id: { notIn: [selected.id, ...settled] },
          type: { in: ORDER_PROGRESS_COMMAND_TYPES },
          status: { not: ProviderCommandStatus.SUCCEEDED },
          OR: before(place),
        },
        select: {
          id: true,
          type: true,
          status: true,
          createdAt: true,
          sequence: true,
        },
      });
      if (!predecessor) break;
      if (!SUPERSEDABLE_PROGRESS_STATUSES.includes(predecessor.status))
        return false;
      const resent = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId,
          ...sameOrder,
          type: predecessor.type,
          status: ProviderCommandStatus.SUCCEEDED,
          OR: after(predecessor),
        },
        select: { id: true },
      });
      if (!resent) return false;
      settled.push(predecessor.id);
    }
    // TRAVA 3 NA SAIDA (16/11/2026, H1-1 e H2-5): o cancelamento aberto que
    // chegou depois da fila segura aqui o aviso ao parceiro (readyToPickup e
    // despacho), na hora de sair. Segurado nao e falha: a linha fica PENDING,
    // sem gastar tentativa, e sai da eleicao por um intervalo curto (avisos
    // segurados nao ocupam a pagina dos outros pedidos). A negativa do
    // cliente solta; o CAN do parceiro a abandona
    // (`reconcileJournalFromPartnerStatus`).
    if (
      PARTNER_SIGNAL_COMMAND_TYPES.includes(selected.type) &&
      (await partnerSignalHeld(
        tx,
        { tenantId, branchId: selected.branchId },
        selected,
        now,
      ))
    ) {
      await tx.providerCommandJournal.updateMany({
        where: {
          tenantId,
          branchId: selected.branchId,
          connectionId: selected.connectionId,
          id: selected.id,
          status: ProviderCommandStatus.PENDING,
          attempts: selected.attempts,
        },
        data: {
          nextAttemptAt: new Date(
            now.getTime() + PARTNER_SIGNAL_HOLD_RECHECK_MS,
          ),
        },
      });
      providerCommandDrainLogger.log(
        JSON.stringify({
          event: 'provider_command_held_by_cancellation',
          type: selected.type,
          commandId: selected.id,
          connectionId: selected.connectionId,
        }),
      );
      return false;
    }
    const claimed = await tx.providerCommandJournal.updateMany({
      where: {
        tenantId,
        branchId: selected.branchId,
        connectionId: selected.connectionId,
        id: selected.id,
        executionRevision: selected.executionRevision,
        status: ProviderCommandStatus.PENDING,
        attempts: selected.attempts,
      },
      data: { status: ProviderCommandStatus.IN_FLIGHT },
    });
    return claimed.count === 1;
  });
}

export function prismaProviderCommandStore(
  prisma: PrismaService,
  tenantId: string,
  now = new Date(),
): ProviderCommandStore {
  return {
    async recordCatalogAcceptance(commands, receipts) {
      await recordCatalogAcceptance(prisma, tenantId, commands, receipts);
    },
    async claimBatch(commands) {
      return claimCatalogCommands(prisma, tenantId, commands, now);
    },
    async claim(command) {
      if (isCatalogMutationCommand(command.type))
        return claimCatalogCommands(prisma, tenantId, [command], now);
      if (
        ORDER_PROGRESS_COMMAND_TYPES.includes(
          command.type as ProviderCommandType,
        )
      )
        return claimOrderProgressCommand(prisma, tenantId, command, now);
      const claimed = await prisma.providerCommandJournal.updateMany({
        where: {
          id: command.id,
          tenantId,
          status: ProviderCommandStatus.PENDING,
          executionRevision: command.executionRevision,
        },
        data: { status: ProviderCommandStatus.IN_FLIGHT },
      });
      return claimed.count === 1;
    },
    async writeOutcome(command, transition, now, receipt) {
      if (isCatalogMutationCommand(command.type))
        return writeCatalogOutcome(
          prisma,
          tenantId,
          command,
          transition,
          now,
          receipt,
        );
      // O tenant literal custa nada e impede o update de alcancar diario de
      // outro cliente.
      const written = await prisma.providerCommandJournal.updateMany({
        where: {
          id: command.id,
          tenantId,
          status: ProviderCommandStatus.IN_FLIGHT,
          executionRevision: command.executionRevision,
        },
        data: providerCommandOutcomeFields(command, transition, now),
      });
      return written.count === 1;
    },
  };
}

/** Pedido anunciado pelo parceiro cujo detalhe nao pode ser lido (404). */
const unavailableOrderLogger = new Logger('ChannelOrderDetailUnavailable');

/**
 * Contexto PROPRIO para a recusa por conta bloqueada.
 *
 * Separado dos outros de proposito: esta linha nao e defeito de integracao
 * nenhum — e a plataforma recusando trabalho novo para uma conta que ela
 * mesma cortou. Misturada com `ChannelOrderDetailUnavailable`, ela viraria
 * ruido de parceiro no painel de quem investiga a saude do iFood.
 */
const accountBlockLogger = new Logger('ChannelOrderAccountBlocked');
/**
 * O outro lado da mesma moeda: a CORRIDA parando (ou sendo mantida) por causa
 * do estado da conta, e a loja sendo fechada ou reaberta no parceiro.
 *
 * Canal proprio, e nao o `accountBlockLogger`: aquele fala de UM pedido que
 * nao virou venda e este fala da CONEXAO inteira. Quem investiga "por que a
 * loja parou de receber" e quem investiga "por que este pedido sumiu" abrem
 * paineis diferentes.
 */
const accountQuiesceLogger = new Logger('ChannelAccountQuiesce');
/** Processador assincrono dos recibos de webhook (P1-4). */
const webhookReceiptLogger = new Logger('IntegrationWebhookReceipts');

/**
 * As duas escritas de merchant que o fechamento usa, tipadas localmente.
 *
 * Duck-typing como em `ChannelMerchantService`, e pelo mesmo motivo: os metodos
 * de merchant nao estao no tipo `IntegrationAdapter`, e um provedor que nao os
 * tenha nao pode ser um erro de compilacao — ele so nao oferece o instrumento
 * (`ADAPTER_UNSUPPORTED` no plano).
 */
type StoreInterruptionCapable = {
  createInterruption?: (
    context: AdapterContext,
    input: { description: string; start: string; end: string },
  ) => Promise<{ id: string }>;
  deleteInterruption?: (
    context: AdapterContext,
    id: string,
  ) => Promise<void | { removed?: boolean }>;
};

/**
 * Corpo do evento -> coluna JSON do recibo. `null`/`undefined` viram JSON
 * null (distinto do DbNull, que e "sem payload" = recibo legado); o resto
 * ja e JSON porque veio do parser do corpo da requisicao.
 */
function jsonInput(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === null || value === undefined) return Prisma.JsonNull;
  return value;
}

/**
 * Headers gravados no recibo (JSON) -> mapa de strings para o parser. So o
 * allowlist do controller chega aqui; qualquer outra forma vira vazio.
 */
function jsonStringRecord(
  value: Prisma.JsonValue | null,
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * Quanto esperar antes de reprocessar um recibo que falhou, ou `null` para
 * desistir (FAILED). So erro RETRYABLE do adapter (404 do detalhe, 5xx/429,
 * timeout do parser) e reagendado; o resto e permanente. `attempts` conta
 * o claim da rota (1) mais cada reivindicacao do processador — a primeira
 * falha do processador ve 2 e espera 1 s, depois 2 s, depois 4 s; na quinta
 * reivindicacao o recibo fica para o polling.
 */
export function webhookReceiptRetryDelayMs(
  attempts: number,
  error: unknown,
): number | null {
  const retryable =
    error instanceof IntegrationAdapterError && error.retryable === true;
  if (!retryable) return null;
  if (attempts >= WEBHOOK_RECEIPT_MAX_ATTEMPTS) return null;
  const index = Math.max(0, attempts - 2);
  return WEBHOOK_RECEIPT_RETRY_DELAYS_MS[
    Math.min(index, WEBHOOK_RECEIPT_RETRY_DELAYS_MS.length - 1)
  ];
}

/**
 * Envia os comandos devidos e registra o desfecho.
 *
 * Roda FORA da transacao de sincronizacao: uma chamada de rede dentro dela
 * seguraria linhas do banco pelo tempo do provedor responder.
 *
 * Cada comando e marcado `IN_FLIGHT` antes do envio e so por quem conseguiu a
 * transicao a partir de `PENDING` — dois processos drenando a fila nao mandam
 * o mesmo comando duas vezes. O claim tem LEASE: IN_FLIGHT antigo demais
 * (processo morto no meio do envio) volta a PENDING no inicio de cada drain.
 */
// Missing `via` is a legacy queued response; SQL NULL must not accidentally
// remove it from election. Live responses have their own synchronous CAS.
const queuedReviewCommandWhere: Prisma.ProviderCommandJournalWhereInput = {
  OR: [
    { type: { not: ProviderCommandType.ANSWER_REVIEW } },
    { payload: { path: ['via'], equals: Prisma.AnyNull } },
    { payload: { path: ['via'], not: 'live' } },
  ],
};

export async function drainProviderCommands(
  prisma: PrismaService,
  adapter: IntegrationAdapter,
  context: AdapterContext,
  connection: { id: string; tenantId: string },
  now: Date,
  productionModules: readonly IfoodProductionModule[] = ['ORDERS'],
): Promise<void> {
  if (
    prisma.deferAfterCommitIfActive?.(() =>
      drainProviderCommands(
        prisma,
        adapter,
        context,
        connection,
        new Date(),
        productionModules,
      ),
    )
  )
    return;
  if (!adapter.sendCommand) return;
  // 99Food em producao com a chave propria: todos os comandos dela saem, sem
  // as regras de modulo do iFood (que nao se aplicam a ela).
  const ninetyNineOpen = ninetyNineFoodProductionOpenFor(
    adapter.provider,
    envReader,
  );
  const productionExecution =
    !ninetyNineOpen &&
    (process.env.NODE_ENV === 'production' ||
      context.ifoodProductionExecution === true);
  if (productionExecution && adapter.provider !== 'ifood') return;
  if (productionExecution && !Number.isSafeInteger(context.executionRevision))
    return;
  const supported = (adapter.supportedCommands ?? []).filter(
    (command) =>
      !productionExecution ||
      (productionModules.includes('ORDERS') &&
        IFOOD_ORDERS_COMMANDS.has(command)) ||
      (IFOOD_MANAGEMENT_COMMANDS.has(command) &&
        productionModules.includes(
          command === 'ANSWER_REVIEW' ? 'REVIEW' : 'CATALOG',
        )),
  );
  if (supported.length === 0) return;
  // KILL SWITCH (INT-KERNEL-001), ANTES de qualquer envio — e com leitura
  // FRESCA de status e politica, nao com a fotografia da eleicao. O drain e o
  // funil unico de TODO comando enfileirado (aceite, preparo, despacho,
  // cancelamento), entao e aqui que um pause do operador ou um rebaixamento
  // da matriz para modo espelho precisa vencer na hora. Sem esta linha, o
  // rebaixamento congelava so os comandos FUTUROS: o que ja estava PENDING
  // saia para o parceiro mesmo com o dono achando que tinha desligado tudo.
  //
  // Bloqueado NAO e falha: os comandos ficam intactos no diario (PENDING,
  // attempts inalterados) e o proximo drain apos o resume os envia. Nem o
  // reaper roda — devolver IN_FLIGHT a PENDING durante um pause so faria o
  // comando parecer elegivel para um envio que nao vai acontecer.
  const gate = resolveKillSwitch(
    await loadKillSwitchInput(prisma, {
      tenantId: connection.tenantId,
      connectionId: connection.id,
    }),
    'COMMAND_PROVIDER',
  );
  if (!gate.allowed) {
    // Represado NAO pode ser mudo. O caso que exige o aviso nao e o pause
    // deliberado (o operador sabe o que segurou) — e a conexao migrada SEM
    // linha na matriz de autoridade: o default restritivo congela ate o "86"
    // de catalogo para sempre, PENDING sem 409, sem exaustao de attempts e
    // sem nenhuma tela reportando. A metrica de idade de comando devido
    // (IntegrationObservabilityService) denuncia QUE algo parou; esta linha
    // diz POR QUE, com o motivo auditavel do kill switch. Runbook: conexao
    // sem politica precisa de linha ASSISTED_WRITE/SOR para comandos sairem.
    const held = await prisma.providerCommandJournal.count({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        status: ProviderCommandStatus.PENDING,
        type: { in: [...supported] },
      },
    });
    if (held > 0) {
      providerCommandDrainLogger.warn(
        `Comandos represados por autoridade na conexao ${connection.id}: ${held} PENDING segurados (capability COMMAND_PROVIDER, motivo ${gate.reason}).`,
      );
    }
    return;
  }

  // An expired claim proves loss of ownership, not absence of a remote effect.
  // Only replay-safe commands return to PENDING. Other orphaned sends keep an
  // explicit unknown outcome until a partner event proves their result.
  // `updatedAt` is the claim clock; the conditional writes never reopen a
  // command whose result has already been committed.
  //
  // FILTRADO PELOS TIPOS QUE ESTE ADAPTER ENVIA, exatamente como a eleicao logo
  // abaixo: o reaper existe para recuperar os claims DELE, e uma linha de tipo
  // que ele nunca envia nunca foi reivindicada aqui. Sem esse filtro, o
  // `IN_FLIGHT` que a publicacao de catalogo grava como RECIBO antes do POST
  // (`CREATE_CATALOG_CATEGORY`, escrita sincrona, fora de `supportedCommands`)
  // seria rebaixado a PENDING depois de 5 minutos — e PENDING e justamente o
  // estado que a publicacao seguinte le como "nada foi criado la", criando a
  // mesma secao de novo. O recibo perderia a duvida que ele existe para guardar.
  if (supported.includes(ProviderCommandType.ANSWER_REVIEW))
    await prisma.providerCommandJournal.updateMany({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        status: ProviderCommandStatus.IN_FLIGHT,
        type: ProviderCommandType.ANSWER_REVIEW,
        payload: { path: ['via'], equals: 'live' },
        updatedAt: {
          lt: new Date(now.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
        },
      },
      data: {
        status: ProviderCommandStatus.FAILED,
        lastError: 'IFOOD_REVIEW_LIVE_OUTCOME_UNKNOWN',
        lastErrorAt: now,
      },
    });
  const confirmationRequired = supported.filter(
    (type) => !isCatalogMutationCommand(type) && !isReplaySafe(type),
  );
  if (confirmationRequired.length) {
    await prisma.providerCommandJournal.updateMany({
      where: {
        ...expiredProviderCommandClaimWhere(
          {
            tenantId: connection.tenantId,
            connectionId: connection.id,
            ...(productionExecution && adapter.provider === 'ifood'
              ? {
                  executionRevision: context.executionRevision,
                  merchantRef:
                    typeof context.config.merchantId === 'string'
                      ? context.config.merchantId
                      : '',
                }
              : {}),
          },
          confirmationRequired,
          new Date(now.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
        ),
      },
      data: {
        status: ProviderCommandStatus.FAILED,
        lastError: 'PROVIDER_COMMAND_OUTCOME_UNKNOWN_AFTER_CLAIM_EXPIRY',
        lastErrorAt: now,
        nextAttemptAt: null,
      },
    });
  }
  await prisma.providerCommandJournal.updateMany({
    // O escopo vai LITERAL no argumento, e nao pela variavel `scope`: a catraca
    // `check-tenant-query-scoping` le o texto do argumento, e where montado por
    // construtor esconderia dela o `tenantId` que o construtor de fato aplica.
    // Query tenant-scoped tem de PARECER tenant-scoped para quem audita.
    where: {
      ...expiredProviderCommandClaimWhere(
        {
          tenantId: connection.tenantId,
          connectionId: connection.id,
          ...(productionExecution && adapter.provider === 'ifood'
            ? {
                executionRevision: context.executionRevision,
                merchantRef:
                  typeof context.config.merchantId === 'string'
                    ? context.config.merchantId
                    : '',
              }
            : {}),
        },
        supported.filter(
          (type) => !isCatalogMutationCommand(type) && isReplaySafe(type),
        ),
        new Date(now.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
      ),
      ...(supported.includes(ProviderCommandType.ANSWER_REVIEW)
        ? { AND: [queuedReviewCommandWhere] }
        : {}),
    },
    data: { status: ProviderCommandStatus.PENDING },
  });

  if (supported.some(isCatalogMutationCommand)) {
    await expireCatalogClaims(
      prisma,
      context,
      now,
      new Date(now.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
    );
    await reconcileCatalogCommands(prisma, adapter, context, now);
  }

  const progressTypes = supported.filter((type) =>
    ORDER_PROGRESS_COMMAND_TYPES.includes(type),
  );
  // Exclude held successors before LIMIT. Otherwise twenty old held orders
  // can occupy the entire page forever and starve unrelated new orders.
  const eligibleProgress = progressTypes.length
    ? await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT cmd."id" FROM "ProviderCommandJournal" cmd
        WHERE cmd."tenantId"=${connection.tenantId}
          AND cmd."connectionId"=${connection.id}
          AND cmd."status"='PENDING'::"ProviderCommandStatus"
          AND cmd."type"::text IN (${Prisma.join(progressTypes)})
          AND COALESCE(cmd."nextAttemptAt", ${now})<=${now}
          ${
            productionExecution && adapter.provider === 'ifood'
              ? Prisma.sql`AND cmd."executionRevision"=${context.executionRevision}
                AND cmd."merchantRef"=${typeof context.config.merchantId === 'string' ? context.config.merchantId : ''}`
              : Prisma.empty
          }
          AND NOT EXISTS (
            SELECT 1 FROM "ProviderCommandJournal" predecessor
            WHERE predecessor."tenantId"=cmd."tenantId"
              AND predecessor."branchId"=cmd."branchId"
              AND predecessor."connectionId"=cmd."connectionId"
              AND predecessor."merchantRef"=cmd."merchantRef"
              AND predecessor."externalId"=cmd."externalId"
              AND predecessor."type"::text IN (${Prisma.join(ORDER_PROGRESS_COMMAND_TYPES)})
              AND predecessor."status"<>'SUCCEEDED'::"ProviderCommandStatus"
              AND NOT (predecessor."status"='PENDING'::"ProviderCommandStatus"
                AND COALESCE(predecessor."nextAttemptAt", ${now})<=${now}
                AND predecessor."type"::text IN (${Prisma.join(progressTypes)})
                ${
                  productionExecution && adapter.provider === 'ifood'
                    ? Prisma.sql`AND predecessor."executionRevision" IS NOT DISTINCT FROM ${context.executionRevision}`
                    : Prisma.empty
                })
              AND NOT (predecessor."status"::text IN (${Prisma.join(SUPERSEDABLE_PROGRESS_STATUSES)})
                AND EXISTS (
                  SELECT 1 FROM "ProviderCommandJournal" retry
                  WHERE retry."tenantId"=predecessor."tenantId"
                    AND retry."branchId"=predecessor."branchId"
                    AND retry."connectionId"=predecessor."connectionId"
                    AND retry."merchantRef"=predecessor."merchantRef"
                    AND retry."externalId"=predecessor."externalId"
                    AND retry."type"=predecessor."type"
                    AND (retry."createdAt", retry."sequence") > (predecessor."createdAt", predecessor."sequence")
                    AND (retry."createdAt", retry."sequence") <= (cmd."createdAt", cmd."sequence")
                ))
              -- A recusa cujo reenvio ja terminou SUCCEEDED nao segura mais
              -- ninguem, nem o que nasceu antes do reenvio (H-2).
              AND NOT (predecessor."status"::text IN (${Prisma.join(SUPERSEDABLE_PROGRESS_STATUSES)})
                AND EXISTS (
                  SELECT 1 FROM "ProviderCommandJournal" resent
                  WHERE resent."tenantId"=predecessor."tenantId"
                    AND resent."branchId"=predecessor."branchId"
                    AND resent."connectionId"=predecessor."connectionId"
                    AND resent."merchantRef"=predecessor."merchantRef"
                    AND resent."externalId"=predecessor."externalId"
                    AND resent."type"=predecessor."type"
                    AND resent."status"='SUCCEEDED'::"ProviderCommandStatus"
                    AND (resent."createdAt", resent."sequence") > (predecessor."createdAt", predecessor."sequence")
                ))
              -- O reenvio herda o lugar da recusa: o que esta depois da
              -- recusa mais velha da corrente de recusas do mesmo tipo do
              -- candidato nao o segura, salvo chamada em voo (H-2).
              AND NOT (predecessor."status"<>'IN_FLIGHT'::"ProviderCommandStatus"
                AND EXISTS (
                  SELECT 1 FROM "ProviderCommandJournal" anchor
                  WHERE anchor."tenantId"=cmd."tenantId"
                    AND anchor."branchId"=cmd."branchId"
                    AND anchor."connectionId"=cmd."connectionId"
                    AND anchor."merchantRef"=cmd."merchantRef"
                    AND anchor."externalId"=cmd."externalId"
                    AND anchor."type"=cmd."type"
                    AND anchor."status"::text IN (${Prisma.join(SUPERSEDABLE_PROGRESS_STATUSES)})
                    AND (anchor."createdAt", anchor."sequence") <= (predecessor."createdAt", predecessor."sequence")
                    AND NOT EXISTS (
                      SELECT 1 FROM "ProviderCommandJournal" gap
                      WHERE gap."tenantId"=cmd."tenantId"
                        AND gap."branchId"=cmd."branchId"
                        AND gap."connectionId"=cmd."connectionId"
                        AND gap."merchantRef"=cmd."merchantRef"
                        AND gap."externalId"=cmd."externalId"
                        AND gap."type"=cmd."type"
                        AND NOT (gap."status"::text IN (${Prisma.join(SUPERSEDABLE_PROGRESS_STATUSES)}))
                        AND (gap."createdAt", gap."sequence") > (anchor."createdAt", anchor."sequence")
                        AND (gap."createdAt", gap."sequence") < (cmd."createdAt", cmd."sequence")
                    )
                ))
              AND (predecessor."createdAt", predecessor."sequence") < (cmd."createdAt", cmd."sequence")
          )
        ORDER BY cmd."createdAt" ASC, cmd."sequence" ASC
        LIMIT 20
      `)
    : [];
  const due = await prisma.providerCommandJournal.findMany({
    where: {
      ...dueProviderCommandsWhere(
        {
          tenantId: connection.tenantId,
          connectionId: connection.id,
          ...(productionExecution && adapter.provider === 'ifood'
            ? {
                executionRevision: context.executionRevision,
                merchantRef:
                  typeof context.config.merchantId === 'string'
                    ? context.config.merchantId
                    : '',
              }
            : {}),
        },
        supported.filter((type) => !isCatalogMutationCommand(type)),
        now,
      ),
      AND: [
        ...(supported.includes(ProviderCommandType.ANSWER_REVIEW)
          ? [queuedReviewCommandWhere]
          : []),
        ...(progressTypes.length
          ? [
              {
                OR: [
                  { type: { notIn: ORDER_PROGRESS_COMMAND_TYPES } },
                  { id: { in: eligibleProgress.map((row) => row.id) } },
                ],
              },
            ]
          : []),
      ],
    },
    // `createdAt` tem precisao de milissegundo: preparo e despacho do mesmo
    // pedido nascem em transacoes separadas no mesmo tick e podem colidir no
    // mesmo instante. `sequence` (BIGSERIAL) e a ordem de chegada no banco e
    // desempata; `createdAt` continua primeiro porque as linhas anteriores a
    // coluna receberam numero na varredura do rewrite, nao por data.
    orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
    take: 20,
  });
  due.push(
    ...(await electCatalogCommands(
      prisma,
      {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        ...(productionExecution && adapter.provider === 'ifood'
          ? {
              executionRevision: context.executionRevision,
              merchantRef:
                typeof context.config.merchantId === 'string'
                  ? context.config.merchantId
                  : '',
            }
          : {}),
      },
      supported,
      now,
    )),
  );

  // O passo por comando (claim -> envio -> escrita condicional) mora em
  // `provider-command-dispatch.ts` sobre uma PORTA de persistencia. Aqui fica
  // so o laco do lote e o que exige o banco: a pendencia de cancelamento.
  const store = prismaProviderCommandStore(prisma, connection.tenantId, now);
  const visitedCatalogBatches = new Set<string>();
  for (const command of due) {
    if (
      command.type === ProviderCommandType.ANSWER_REVIEW &&
      command.payload &&
      typeof command.payload === 'object' &&
      !Array.isArray(command.payload) &&
      command.payload.via === 'live'
    )
      continue;
    if (
      adapter.provider === 'ifood' &&
      productionExecution &&
      (command.executionRevision !== context.executionRevision ||
        command.merchantRef !== context.config.merchantId)
    )
      continue;
    const catalogBatchId = catalogCommandBatchId(command.payload);
    if (catalogBatchId && isCatalogBatchCommand(command.type)) {
      // Never degrade a requested batch into N single calls, even when an
      // old adapter is temporarily running alongside the new producer.
      if (!adapter.sendCatalogBatch) continue;
      const groupKey = JSON.stringify([
        catalogBatchId,
        command.type,
        command.branchId,
        command.merchantRef,
        command.executionRevision,
      ]);
      if (visitedCatalogBatches.has(groupKey)) continue;
      visitedCatalogBatches.add(groupKey);
      // The ordinary drain page has 20 rows. Fetch the entire committed
      // batch independently, rather than silently splitting a 100-item edit.
      const batch = await prisma.providerCommandJournal.findMany({
        where: {
          tenantId: connection.tenantId,
          branchId: command.branchId,
          connectionId: connection.id,
          merchantRef: command.merchantRef,
          executionRevision: command.executionRevision,
          type: command.type,
          status: {
            in: [
              ProviderCommandStatus.PENDING,
              ProviderCommandStatus.IN_FLIGHT,
            ],
          },
          payload: { path: ['catalogBatchId'], equals: catalogBatchId },
        },
        orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
        take: CATALOG_COMMAND_BATCH_LIMIT + 1,
      });
      if (!batch.length) continue;
      if (
        batch.some(
          (row) =>
            row.status !== ProviderCommandStatus.PENDING ||
            (row.nextAttemptAt && row.nextAttemptAt > now),
        )
      )
        continue;
      if (batch.length > CATALOG_COMMAND_BATCH_LIMIT) {
        providerCommandDrainLogger.error(
          `Catalog batch ${catalogBatchId} exceeds the internal limit; held without dispatch.`,
        );
        continue;
      }
      const freshGate = resolveKillSwitch(
        await loadKillSwitchInput(prisma, {
          tenantId: connection.tenantId,
          connectionId: connection.id,
        }),
        'COMMAND_PROVIDER',
      );
      if (!freshGate.allowed) return;
      await dispatchCatalogCommandBatch({
        adapter,
        context,
        commands: batch,
        store,
        now,
      });
      continue;
    }
    const result = await dispatchProviderCommand({
      adapter,
      context,
      command,
      store,
      now,
    });
    if (result.kind === 'NOT_CLAIMED') continue;
    if (result.kind === 'UNSUPPORTED') {
      // So alcancavel se a eleicao acima parar de filtrar por tipo: a guarda e
      // defesa em profundidade, e nao pode ser muda quando disparar.
      providerCommandDrainLogger.warn(
        `Comando ${command.type} nao declarado pelo adapter ${adapter.provider} na conexao ${connection.id}: recusado antes do envio.`,
      );
      continue;
    }
    const transition = result.transition;

    // CANCELAMENTO QUE O PARCEIRO NAO ACEITOU (ou nao confirmou) NAO PODE SER
    // MUDO. O pedido esta CANCELLED aqui e VIVO no iFood: a cozinha parou, o
    // cliente espera e a loja e penalizada. A pendencia CRITICAL e o alerta
    // operacional (mesmo motor de ORDER_DETAIL_UNAVAILABLE), com o motivo do
    // parceiro — e e ela que a tela do pedido le para oferecer "Reabrir".
    if (
      command.type === ProviderCommandType.REQUEST_CANCELLATION &&
      (transition.status === ProviderCommandStatus.FAILED ||
        transition.status === ProviderCommandStatus.REJECTED)
    ) {
      try {
        await raiseCancellationRefusedIssue(prisma, command, {
          status: transition.status,
          error: transition.lastError ?? 'sem detalhe do parceiro',
          now,
        });
      } catch (error) {
        providerCommandDrainLogger.error(
          `Falha ao registrar pendencia de cancelamento recusado (${command.externalId}): ${safeErrorMessage(error)}`,
        );
      }
    }
  }

  // A VIGIA DA CONFIRMACAO QUE NAO VOLTA (29/08/2026). Roda no mesmo passo do
  // escoamento e depois dele: um comando que acabou de sair nao pode ser
  // cobrado de eco no mesmo instante.
  try {
    await sweepConfirmationsWithoutEcho(prisma, connection, now);
  } catch (error) {
    providerCommandDrainLogger.error(
      `Falha na vigia de confirmacao sem eco na conexao ${connection.id}: ${safeErrorMessage(error)}`,
    );
  }
}

/*
 * ===========================================================================
 * TAREFA 5 — A CONFIRMACAO QUE RESPONDE 202 E NUNCA VOLTA (29/08/2026)
 * ===========================================================================
 *
 * Melhores Praticas do iFood: "Confirmacao assincrona: a confirmacao retorna
 * status 202. O pedido so e efetivamente confirmado quando o EVENTO de
 * confirmacao aparece no polling."
 *
 * Nos ja acertavamos a primeira metade: `postOrderAction` devolve SUCCESS no
 * 202 e o pedido local so e promovido quando o CFM chega
 * (`promotePartnerConfirmed`). O QUE NINGUEM VIGIAVA ERA A SEGUNDA: se o
 * comando responde 202 e o evento NUNCA aparece, o pedido fica pendente aqui,
 * PLACED la, e nenhum alerta dispara.
 *
 * POR QUE O ALERTA EXISTENTE NAO PEGA. A sonda de observabilidade
 * (`IntegrationObservabilityService`) mede duas coisas: comando PENDING velho
 * (`oldestDueCommandAgeSeconds`) e comando FAILED (`unconfirmedCommands`).
 * Este caso nao e nenhum dos dois — a linha esta SUCCEEDED, com `providerRef`,
 * e para a sonda o comando "deu certo". O silencio e do outro lado.
 *
 * O que esta vigia faz: para cada ACCEPT_ORDER SUCCEEDED ha mais de
 * `PARTNER_CONFIRMATION_ECHO_DEADLINE_MS`, confere o `externalStatus` do
 * vinculo. Se ele ainda esta em PLACED (ou vazio), abre a pendencia
 * `PARTNER_CONFIRMATION_WITHOUT_ECHO`. Se o eco chegou, RESOLVE a pendencia
 * que porventura tenha aberto — vigia que so acende nunca e desligada por
 * ninguem e vira ruido.
 */

/**
 * O texto humano de `ORDER_DETAIL_UNAVAILABLE`, por causa (29/08/2026).
 *
 * As tres levam ao mesmo lugar — pedido anunciado pelo parceiro que o PDV nao
 * mostrou — mas exigem acoes DIFERENTES de quem resolve, e por isso nao podem
 * dividir a mesma frase.
 */
function unavailableOrderDetail(
  reason: 'DETAIL_404' | 'READ_BUDGET' | 'TOO_OLD',
): string {
  if (reason === 'READ_BUDGET') {
    return 'orcamento de 10 leituras do mesmo pedido esgotado (politica de uso indevido do iFood); o evento foi confirmado e a leitura parou aqui';
  }
  if (reason === 'TOO_OLD') {
    return 'pedido fora da janela de 8 horas apos o horario de entrega; a politica do iFood proibe consultar ou atualizar o pedido a partir daqui';
  }
  return 'HTTP 404 por mais de 10 minutos; evento confirmado e descartado';
}

/** Tipo da pendencia que o motor de alertas deve consumir. */
export const CONFIRMATION_ECHO_ISSUE_TYPE = 'PARTNER_CONFIRMATION_WITHOUT_ECHO';

/**
 * Quanto esperar pelo eco antes de acender.
 *
 * Cinco minutos = dez pollings de 30 s. O SLA de aceite do iFood e de 8
 * minutos e ja foi cumprido quando o 202 voltou; o que se mede aqui e o
 * silencio DEPOIS disso. Menos que isso acenderia por uma janela de polling
 * perdida; mais que isso deixaria o pedido divergente por meia hora.
 */
export const PARTNER_CONFIRMATION_ECHO_DEADLINE_MS = 5 * 60_000;

/** Alem disto o caso e velho demais para ser novidade — nao se varre eterno. */
const PARTNER_CONFIRMATION_ECHO_LOOKBACK_MS = 24 * 60 * 60_000;

/**
 * Status de vinculo que PROVAM que o eco chegou. Qualquer coisa fora daqui
 * (PLACED, string vazia) e ausencia de eco.
 *
 * CANCELLED entra de proposito: cancelado depois de confirmado tambem e eco —
 * o parceiro reconheceu o pedido e seguiu adiante. O que se persegue e o
 * SILENCIO, nao o desfecho infeliz.
 */
const CONFIRMATION_ECHO_STATUSES = new Set([
  'CONFIRMED',
  'READY',
  'DISPATCHED',
  'CONCLUDED',
  'CANCELLED',
]);

export function hasPartnerConfirmationEcho(
  externalStatus: string | null | undefined,
): boolean {
  return CONFIRMATION_ECHO_STATUSES.has((externalStatus ?? '').toUpperCase());
}

export async function sweepConfirmationsWithoutEcho(
  prisma: PrismaService,
  connection: { id: string; tenantId: string; branchId?: string },
  now: Date,
): Promise<{ checked: number; opened: number; resolved: number }> {
  const confirmedBefore = new Date(
    now.getTime() - PARTNER_CONFIRMATION_ECHO_DEADLINE_MS,
  );
  const notOlderThan = new Date(
    now.getTime() - PARTNER_CONFIRMATION_ECHO_LOOKBACK_MS,
  );
  const commands = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      type: ProviderCommandType.ACCEPT_ORDER,
      status: ProviderCommandStatus.SUCCEEDED,
      respondedAt: { lte: confirmedBefore, gte: notOlderThan },
    },
    select: {
      id: true,
      tenantId: true,
      branchId: true,
      connectionId: true,
      merchantRef: true,
      externalId: true,
      respondedAt: true,
      providerRef: true,
    },
    orderBy: { respondedAt: 'asc' },
    take: 50,
  });
  let opened = 0;
  let resolved = 0;
  for (const command of commands) {
    const link = await prisma.channelOrderLink.findUnique({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: command.connectionId,
          merchantRef: command.merchantRef,
          externalId: command.externalId,
        },
        tenantId: command.tenantId,
      },
      select: { externalStatus: true, orderId: true },
    });
    const issueKey = `${CONFIRMATION_ECHO_ISSUE_TYPE}:${command.externalId}`;
    if (link && hasPartnerConfirmationEcho(link.externalStatus)) {
      // O eco chegou (mesmo que atrasado): fecha o que estiver aberto. Uma
      // vigia que so acende acaba desligada na marra por quem opera.
      const closed = await prisma.integrationReconciliationIssue.updateMany({
        where: {
          tenantId: command.tenantId,
          connectionId: command.connectionId,
          issueKey,
          status: IntegrationReconciliationStatus.OPEN,
        },
        data: {
          status: IntegrationReconciliationStatus.RESOLVED,
          resolvedAt: now,
          resolutionNote: `Eco de confirmacao chegou: vinculo em ${link.externalStatus}.`,
        },
      });
      resolved += closed.count;
      continue;
    }
    const silentForMs =
      now.getTime() - (command.respondedAt?.getTime() ?? now.getTime());
    await prisma.integrationReconciliationIssue.upsert({
      where: {
        connectionId_executionRevision_issueKey: {
          connectionId: command.connectionId,
          // Revisao fixa em 1 pelo MESMO motivo de
          // `raiseCancellationRefusedIssue`: a pendencia e do PEDIDO e precisa
          // ser encontrada por chave estavel, nao por revisao de sincronizacao.
          executionRevision: 1,
          issueKey,
        },
      },
      create: {
        tenantId: command.tenantId,
        branchId: command.branchId,
        connectionId: command.connectionId,
        executionRevision: 1,
        issueKey,
        issueType: CONFIRMATION_ECHO_ISSUE_TYPE,
        // CRITICAL: o pedido esta confirmado AQUI e PLACED la. A cozinha esta
        // produzindo algo que o parceiro ainda pode cancelar por decurso.
        severity: 'CRITICAL',
        entityType: IntegrationEntityType.ORDER,
        externalId: command.externalId,
        localEntityType: 'Order',
        localEntityId: link?.orderId ?? null,
        expected: { partnerStatus: 'CONFIRMED', via: 'evento CFM do polling' },
        actual: {
          partnerStatus: link?.externalStatus ?? 'SEM VINCULO',
          commandStatus: 'SUCCEEDED',
          providerRef: command.providerRef,
          confirmedAt: command.respondedAt?.toISOString() ?? null,
          silentForSeconds: Math.floor(silentForMs / 1_000),
        },
      },
      update: {
        lastSeenAt: now,
        status: IntegrationReconciliationStatus.OPEN,
        actual: {
          partnerStatus: link?.externalStatus ?? 'SEM VINCULO',
          commandStatus: 'SUCCEEDED',
          providerRef: command.providerRef,
          confirmedAt: command.respondedAt?.toISOString() ?? null,
          silentForSeconds: Math.floor(silentForMs / 1_000),
        },
      },
    });
    opened += 1;
  }
  if (opened > 0) {
    providerCommandDrainLogger.warn(
      `Confirmacao sem eco na conexao ${connection.id}: ${opened} pedido(s) confirmados ha mais de ${Math.floor(PARTNER_CONFIRMATION_ECHO_DEADLINE_MS / 1_000)}s sem evento CFM do parceiro.`,
    );
  }
  return { checked: commands.length, opened, resolved };
}

/**
 * Pendencia `CANCELLATION_REFUSED_BY_PARTNER`, uma por pedido externo.
 *
 * `executionRevision` fixo em 1 de proposito: o drain nao carrega a revisao
 * da conexao, e a pendencia e do PEDIDO — ela precisa ser encontrada (e
 * resolvida pelo "Reabrir") pela chave estavel (tipo, pedido), nao por
 * revisao de sincronizacao.
 */
async function raiseCancellationRefusedIssue(
  prisma: Pick<PrismaService, 'integrationReconciliationIssue'>,
  command: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    externalId: string;
    payload: Prisma.JsonValue | null;
  },
  outcome: { status: ProviderCommandStatus; error: string; now: Date },
) {
  const payload =
    command.payload && typeof command.payload === 'object'
      ? (command.payload as Record<string, unknown>)
      : {};
  const orderId = typeof payload.orderId === 'string' ? payload.orderId : null;
  const issueKey = `${CANCELLATION_REFUSED_ISSUE_TYPE}:${command.externalId}`;
  const actual = {
    orderId,
    commandStatus: outcome.status,
    partnerReason: outcome.error,
    at: outcome.now.toISOString(),
  };
  await prisma.integrationReconciliationIssue.upsert({
    where: {
      connectionId_executionRevision_issueKey: {
        connectionId: command.connectionId,
        executionRevision: 1,
        issueKey,
      },
    },
    create: {
      tenantId: command.tenantId,
      branchId: command.branchId,
      connectionId: command.connectionId,
      executionRevision: 1,
      issueKey,
      issueType: CANCELLATION_REFUSED_ISSUE_TYPE,
      severity: 'CRITICAL',
      entityType: IntegrationEntityType.ORDER,
      externalId: command.externalId,
      localEntityType: 'Order',
      localEntityId: orderId,
      expected: { partnerStatus: 'CANCELLED' },
      actual,
    },
    update: {
      lastSeenAt: outcome.now,
      status: 'OPEN',
      resolvedAt: null,
      actual,
    },
  });
}

async function winningRecordsForEntity(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  adapterVersion: number,
  executionRevision: number,
  entityType: IntegrationEntityType,
  values: string[],
): Promise<MaterializedRecord[]> {
  const externalIds = [...new Set(values)];
  if (externalIds.length === 0) return [];
  const records = await tx.$queryRaw<
    Array<{
      entityType: IntegrationEntityType;
      externalId: string;
      reference: string | null;
      operation: IntegrationRecordOperation;
      schemaVersion: number;
      payload: Prisma.JsonValue;
      checksum: string;
      sourceUpdatedAt: Date | null;
    }>
  >(Prisma.sql`
    SELECT DISTINCT ON (record."entityType", record."externalId")
      record."entityType",
      record."externalId",
      record."reference",
      record."operation",
      record."schemaVersion",
      record."payload",
      record."checksum",
      record."sourceUpdatedAt"
    FROM "IntegrationExternalRecord" AS record
    WHERE record."tenantId" = ${connection.tenantId}
      AND record."branchId" = ${connection.branchId}
      AND record."connectionId" = ${connection.id}
      AND record."adapterVersion" = ${adapterVersion}
      AND record."executionRevision" = ${executionRevision}
      AND record."committedAt" IS NOT NULL
      AND record."entityType" = ${entityType}::"IntegrationEntityType"
      AND record."externalId" IN (${Prisma.join(externalIds)})
    ORDER BY
      record."entityType" ASC,
      record."externalId" ASC,
      ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
  `);
  return records.map((record) => ({
    record: parseCanonicalRecord({
      entityType: record.entityType,
      externalId: record.externalId,
      reference: record.reference ?? undefined,
      operation:
        record.operation === IntegrationRecordOperation.DELETE
          ? 'DELETE'
          : 'UPSERT',
      schemaVersion: record.schemaVersion,
      payload: record.payload as Record<string, unknown>,
      sourceUpdatedAt: record.sourceUpdatedAt?.toISOString(),
    }),
    checksum: record.checksum,
  }));
}

export async function archiveMappingsForWinningDeletes(
  tx: Prisma.TransactionClient,
  input: {
    connection: { id: string; tenantId: string; branchId: string };
    adapterVersion: number;
    executionRevision: number;
    identities: Array<{
      entityType: CanonicalEntityType | IntegrationEntityType;
      externalId: string;
    }>;
  },
) {
  const identities = [
    ...new Map(
      input.identities.map((identity) => [
        `${identity.entityType}:${identity.externalId}`,
        identity,
      ]),
    ).values(),
  ];
  if (identities.length === 0) return 0;
  const identityFilters = identities.map(
    ({ entityType, externalId }) => Prisma.sql`(
      record."entityType" = ${entityType}::"IntegrationEntityType"
      AND record."externalId" = ${externalId}
    )`,
  );
  return tx.$executeRaw(Prisma.sql`
    WITH winners AS (
      SELECT DISTINCT ON (record."entityType", record."externalId")
        record."entityType",
        record."externalId",
        record."operation",
        record."payload",
        record."committedAt"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."tenantId" = ${input.connection.tenantId}
        AND record."branchId" = ${input.connection.branchId}
        AND record."connectionId" = ${input.connection.id}
        AND record."adapterVersion" = ${input.adapterVersion}
        AND record."executionRevision" = ${input.executionRevision}
        AND record."committedAt" IS NOT NULL
        AND (${Prisma.join(identityFilters, ' OR ')})
      ORDER BY
        record."entityType" ASC,
        record."externalId" ASC,
        ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
    )
    UPDATE "IntegrationMapping" AS mapping
    SET "archivedAt" = winner."committedAt",
        "archivedBy" = NULL,
        "archiveReason" = CASE
          WHEN winner."payload" ->> 'reason' = 'snapshot_absent'
            THEN 'source_snapshot_tombstone'
          ELSE 'source_delete'
        END,
        "updatedAt" = winner."committedAt"
    FROM winners AS winner
    WHERE winner."operation" = 'DELETE'::"IntegrationRecordOperation"
      AND mapping."tenantId" = ${input.connection.tenantId}
      AND mapping."branchId" = ${input.connection.branchId}
      AND mapping."connectionId" = ${input.connection.id}
      AND mapping."executionRevision" = ${input.executionRevision}
      AND mapping."archivedAt" IS NULL
      AND mapping."externalEntityType" = winner."entityType"
      AND mapping."externalId" = winner."externalId"
  `);
}

/** `merchantId` do config da conexao, com o id da conexao como reserva. */
function merchantRefFromConfig(config: unknown, connectionId: string): string {
  const source = (config ?? {}) as Record<string, unknown>;
  return typeof source.merchantId === 'string' && source.merchantId.trim()
    ? source.merchantId.trim()
    : connectionId;
}

/**
 * Aplica os eventos DELIVERY crus do polling (`page.channelEvents`) ao
 * `ChannelOrderLink` — a ponte que faltava entre o adapter e o vinculo.
 *
 * Por que aqui, e nao no payload do pedido: os eventos DELIVERY nao sao
 * estado de pedido (nao viram registro canonico) e o detalhe do pedido no
 * iFood nao os carrega. O adapter os anexa a pagina, e esta funcao roda na
 * MESMA transacao que persiste a pagina, ANTES do ack — o iFood nao reentrega
 * evento confirmado, entao gravar depois do ack seria correr contra a perda.
 *
 * Evento de pedido ainda sem vinculo cria um vinculo-espelho minimo
 * (`externalStatus: 'UNKNOWN'`): o proximo ciclo de pedido o completa. Nao
 * criar descartaria um ASSIGN_DRIVER que chegou antes do PLC ser processado.
 *
 * Retorna os pedidos ja materializados cuja logistica mudou tambem via
 * `updatedSink` (quem emite `order.updated` e o chamador, pos-commit).
 */
export async function applyChannelLogisticsEvents(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  rawEvents: unknown,
  updatedSink?: string[],
) {
  const byOrder = groupLogisticsEventsByOrder(rawEvents);
  if (byOrder.size === 0) return 0;

  const scope = await tx.integrationConnection.findUnique({
    where: { id: connection.id, tenantId: connection.tenantId },
    select: { config: true },
  });
  const merchantRef = merchantRefFromConfig(scope?.config, connection.id);

  // Politica lida so quando um vinculo novo precisar nascer (lazy): o caso
  // comum e o vinculo ja existir.
  let authorityMode: IntegrationAuthorityMode | null = null;

  let applied = 0;
  for (const [externalId, events] of byOrder) {
    const existing = await tx.channelOrderLink.findUnique({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: connection.id,
          merchantRef,
          externalId,
        },
        tenantId: connection.tenantId,
      },
      select: {
        id: true,
        orderId: true,
        logisticsEvents: true,
        courierName: true,
      },
    });
    const merged = mergeLogisticsTimeline(
      existing?.logisticsEvents ?? null,
      events,
    );
    const courier = courierFromTimeline(merged.timeline);
    const courierName = courier?.name ?? null;
    const courierChanged = courierName !== (existing?.courierName ?? null);
    if (existing && !merged.changed && !courierChanged) continue;

    const logisticsData = {
      ...(merged.changed
        ? {
            logisticsEvents:
              merged.timeline as unknown as Prisma.InputJsonValue,
          }
        : {}),
      ...(courierChanged
        ? {
            courierName,
            courierVehicleType: courier?.vehicleType ?? null,
            courierPhotoUrl: courier?.photoUrl ?? null,
          }
        : {}),
    };

    if (existing) {
      await tx.channelOrderLink.update({
        where: { id: existing.id, tenantId: connection.tenantId },
        data: logisticsData,
      });
      if (existing.orderId) updatedSink?.push(existing.orderId);
    } else {
      if (authorityMode === null) {
        const policy = await tx.integrationAuthorityPolicy.findUnique({
          where: {
            connectionId_entityType: {
              connectionId: connection.id,
              entityType: 'ORDER',
            },
            tenantId: connection.tenantId,
          },
        });
        authorityMode = resolveAuthority(policy).mode;
      }
      await tx.channelOrderLink.create({
        data: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          merchantRef,
          externalId,
          // O evento DELIVERY nao diz o estado do PEDIDO: 'UNKNOWN' e honesto
          // e o proximo evento de ciclo de vida (nao confirmado) o corrige.
          externalStatus: 'UNKNOWN',
          authorityMode,
          sourceChecksum: '',
          lastSeenAt: new Date(),
          ...logisticsData,
        },
      });
    }
    applied += 1;
  }
  return applied;
}

/**
 * Janela e teto dos `externalId`s "conhecidos" passados ao adapter (A-05).
 *
 * Um pedido do iFood vive horas, nao dias: 48 h cobrem o agendado de amanha
 * com folga. O teto impede que uma conexao de alto volume mande milhares de
 * ids por run — pedido fora da lista so volta ao comportamento antigo (rele
 * o detalhe), nunca se perde.
 */
export const KNOWN_EXTERNAL_IDS_WINDOW_MS = 48 * 60 * 60_000;
export const KNOWN_EXTERNAL_IDS_MAX = 2_000;

/**
 * `externalId`s dos pedidos desta conexao que JA tem pedido local.
 *
 * So com `orderId`: vinculo sem pedido (mapeamento pendente, materializacao
 * que falhou) continua relendo o detalhe, porque o espelho precisa do corpo
 * mais recente para materializar quando o mapeamento for resolvido.
 */
export async function loadKnownExternalIds(
  prisma: Pick<PrismaService, 'channelOrderLink'>,
  connection: { id: string; tenantId: string },
  now = new Date(),
): Promise<ReadonlySet<string>> {
  const links = await prisma.channelOrderLink.findMany({
    where: {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      orderId: { not: null },
      lastSeenAt: {
        gte: new Date(now.getTime() - KNOWN_EXTERNAL_IDS_WINDOW_MS),
      },
    },
    select: { externalId: true },
    orderBy: { lastSeenAt: 'desc' },
    take: KNOWN_EXTERNAL_IDS_MAX,
  });
  return new Set(links.map((link) => link.externalId));
}

/**
 * Aplica os eventos de STATUS do pedido (PLC/CFM/RTP/DSP/CON/CAN) que
 * chegaram SEM registro canonico — o caminho por evento do A-05.
 *
 * O adapter deixou de reler o detalhe de pedido ja vinculado a cada evento
 * de status (orcamento de 10 leituras por pedido do iFood). O status passa a
 * chegar so em `page.channelEvents`, e esta funcao o aplica ao vinculo com a
 * MESMA regra do caminho por registro (`applyPartnerOrderStatus`): terminal,
 * CFM para promocao, DSP na rota, diario.
 *
 * So vinculo JA MATERIALIZADO (`orderId`): sem pedido local nao ha o que
 * aplicar, e o adapter tambem nao pulou a leitura desses. Pedido com registro
 * NESTA pagina fica de fora — o caminho por registro o cobre, e aplicar duas
 * vezes seria ruido (idempotente, mas ruido).
 *
 * Roda na MESMA transacao que persiste a pagina, antes do ack: evento
 * confirmado nao volta.
 */
export async function applyChannelOrderStatusEvents(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  rawEvents: unknown,
  input: {
    executionRevision: number;
    /** `externalId`s que JA tem registro nesta pagina (caminho por registro). */
    recordedExternalIds: ReadonlySet<string>;
  },
  updatedSink?: string[],
  partnerConfirmedSink?: string[],
) {
  const byOrder = groupOrderStatusEventsByOrder(rawEvents);
  if (byOrder.size === 0) return 0;

  const [policy, scope] = await Promise.all([
    tx.integrationAuthorityPolicy.findUnique({
      where: {
        connectionId_entityType: {
          connectionId: connection.id,
          entityType: 'ORDER',
        },
        tenantId: connection.tenantId,
      },
    }),
    tx.integrationConnection.findUnique({
      where: { id: connection.id, tenantId: connection.tenantId },
      select: { config: true, status: true },
    }),
  ]);
  const decision = effectAuthorityDecision({
    status: scope?.status ?? null,
    policy,
  });
  const merchantRef = merchantRefFromConfig(scope?.config, connection.id);
  const now = new Date();

  let applied = 0;
  for (const [externalId, event] of byOrder) {
    if (input.recordedExternalIds.has(externalId)) continue;
    // PLC sem registro e pedido novo cujo detalhe nao veio (404 segurado):
    // nao ha vinculo materializado para aplicar nada.
    if (event.code === 'PLC') continue;
    const existing = await tx.channelOrderLink.findUnique({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: connection.id,
          merchantRef,
          externalId,
        },
        tenantId: connection.tenantId,
      },
      select: { id: true, orderId: true, externalStatus: true },
    });
    if (!existing?.orderId) continue;

    // O vinculo registra o status mais recente do parceiro, como faria o
    // upsert do caminho por registro.
    await tx.channelOrderLink.update({
      where: { id: existing.id, tenantId: connection.tenantId },
      data: { externalStatus: event.externalStatus, lastSeenAt: now },
    });
    await applyPartnerOrderStatus(
      tx,
      connection,
      {
        existing: {
          orderId: existing.orderId,
          externalStatus: existing.externalStatus,
        },
        externalId,
        externalStatus: event.externalStatus,
        merchantRef,
        decision,
        executionRevision: input.executionRevision,
        cancellation: event.metadata ?? null,
        now,
      },
      updatedSink,
      partnerConfirmedSink,
    );
    if (existing.externalStatus !== event.externalStatus) {
      updatedSink?.push(existing.orderId);
    }
    applied += 1;
  }
  return applied;
}

/**
 * Status terminal do PARCEIRO -> status canonico do pedido local.
 *
 * So os terminais: os intermediarios (CFM/RTP/DSP) sao do fluxo de producao
 * local e sobrescreve-los a cada polling brigaria com a cozinha.
 */
const TERMINAL_ORDER_STATUS: Record<string, OrderStatus> = {
  CON: OrderStatus.DELIVERED,
  CONCLUDED: OrderStatus.DELIVERED,
  CAN: OrderStatus.CANCELLED,
  CANCELLED: OrderStatus.CANCELLED,
};

/**
 * Confirmacao vinda DO PARCEIRO (criterio de homologacao "sincronizacao de
 * status"): quando o Gestor de Pedidos confirma, a nossa fila reflete. NAO e
 * status terminal — a promocao do DRAFT roda pos-commit pelo pipeline do
 * aceite (acceptFromPartner), nunca por escrita direta de status aqui.
 */
const PARTNER_CONFIRMED_STATUS = new Set(['CFM', 'CONFIRMED']);

/**
 * Vinculos confirmados NO PARCEIRO cujo pedido local continua DRAFT — os
 * candidatos a promocao que uma falha transitoria (deadlock, timeout) deixou
 * para tras. Como o CFM ack'd nunca volta no polling, e esta varredura, rodada
 * a cada sync, que faz a promessa de retry do promotePartnerConfirmed ser
 * verdadeira.
 */
/**
 * Janela da varredura do aceite automatico. O iFood cancela sozinho, com
 * penalidade, o pedido nao confirmado em ~8 minutos: uma hora cobre com folga
 * qualquer restart de pod ou deadlock passageiro. Alem disso o pedido e caso
 * para GENTE — aceitar sozinho um pedido de tres horas atras, que o cliente ja
 * desistiu, seria pior que nao aceitar.
 */
export const AUTO_ACCEPT_SWEEP_WINDOW_MS = 60 * 60_000;

/**
 * Pedidos de canal JA materializados que continuam DRAFT numa conexao com
 * aceite automatico ligado.
 *
 * O gancho pos-commit so recebe os ids do ciclo em que o pedido materializou;
 * qualquer falha entre o commit e ele (restart de pod, deadlock na baixa de
 * estoque) deixava o pedido DRAFT para sempre, porque nenhum ciclo posterior o
 * reencontrava — e a fila humana, num cliente que ligou o aceite automatico
 * justamente para nao ter fila humana, nao e rede de seguranca nenhuma. Esta
 * varredura e o mesmo remendo que `sweepPartnerConfirmedDraftOrders` faz para
 * o CFM, pela mesma razao.
 */
export async function sweepAutoAcceptDraftOrders(
  prisma: Pick<PrismaService, 'channelOrderLink'>,
  connection: { id: string; tenantId: string },
  now = new Date(),
): Promise<string[]> {
  const links = await prisma.channelOrderLink.findMany({
    where: {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      orderId: { not: null },
      order: {
        status: OrderStatus.DRAFT,
        origin: { not: OrderOrigin.INTERNAL },
        createdAt: {
          gte: new Date(now.getTime() - AUTO_ACCEPT_SWEEP_WINDOW_MS),
        },
      },
    },
    select: { orderId: true },
    // Mesmo teto defensivo da outra varredura: o que sobrar entra na proxima.
    take: 50,
  });
  return links.flatMap((link) => (link.orderId ? [link.orderId] : []));
}

/**
 * Pedidos confirmados NO PARCEIRO que ainda precisam do pipeline de aceite.
 *
 * TRES casos, nao um:
 *
 * 1. o pedido local ainda esta DRAFT (o CFM chegou depois da materializacao) —
 *    falta a promocao inteira;
 * 2. o pedido NASCEU confirmado (o lojista confirmou no app antes do nosso
 *    polling, o detalhe veio com CFM e a materializacao o criou ja em SENT) e
 *    por isso NUNCA passou por aceite nenhum: a comanda abriu, mas a entrega
 *    na Central de Rotas e a baixa de estoque — que so existem dentro dos
 *    `accept*` — nunca aconteceram. Filtrar so DRAFT deixava esse pedido de
 *    fora para sempre; e
 * 3. o pedido NASCEU CONCLUIDO (PLC+CFM+CON na mesma pagina de eventos, o
 *    detalhe chega CON e a materializacao o cria DELIVERED). Ele nunca esteve
 *    DRAFT nem vivo, entao nem o filtro (1) nem o (2) o alcancavam — e como o
 *    ack impede a reentrega do evento, NENHUMA varredura posterior o
 *    reencontrava: o inventario fechava errado para sempre.
 *
 * O segundo caso se reconhece pela AUSENCIA de rota (`delivery: { is: null }`)
 * num pedido de canal ainda vivo; o terceiro, pela baixa de estoque que ainda
 * falta num pedido entregue. `acceptFromPartner` e idempotente nos tres: ele
 * completa o que falta e nao refaz o que ja existe.
 *
 * O FILTRO E `PARTNER_COMMITTED_STATUSES`, nao CFM/CONFIRMED. Filtrar so o
 * codigo do "confirmar" deixava de fora o pedido que o operador destravou
 * TARDE: enquanto o vinculo esperava mapeamento de produto, o parceiro andou
 * para RTP/DSP, e o vinculo guarda o ULTIMO status visto, nunca mais o CFM que
 * ja passou. Esse pedido materializa em SENT, o gancho pos-commit e a unica
 * chance que ele tem — e um pod reiniciado no meio dessa chance o deixava sem
 * estoque e sem rota para sempre, porque nenhuma varredura posterior o
 * reencontrava. Rede de seguranca que nao cobre o caso que a produz nao e rede.
 */
export async function sweepPartnerConfirmedDraftOrders(
  prisma: Pick<PrismaService, 'channelOrderLink'>,
  connection: { id: string; tenantId: string },
): Promise<string[]> {
  const links = await prisma.channelOrderLink.findMany({
    where: {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      externalStatus: {
        in: [...PARTNER_COMMITTED_STATUSES, ...PARTNER_CONCLUDED_STATUSES],
      },
      orderId: { not: null },
      order: {
        origin: { not: OrderOrigin.INTERNAL },
        OR: [
          { status: OrderStatus.DRAFT },
          {
            // Nascido confirmado: vivo, de entrega e sem rota nenhuma.
            status: {
              in: [
                OrderStatus.SENT,
                OrderStatus.IN_PREPARATION,
                OrderStatus.PARTIALLY_READY,
                OrderStatus.READY,
              ],
            },
            channel: OrderChannel.DELIVERY,
            delivery: { is: null },
          },
          {
            // TERCEIRO caso: nascido JA CONCLUIDO (CON/CONCLUDED na mesma
            // pagina do PLC). Ele nunca esteve DRAFT nem vivo, entao os dois
            // ramos acima passam ao largo dele — e nenhuma varredura o
            // reencontrava. Rota nao se cria para pedido entregue; o que falta
            // e a BAIXA DE ESTOQUE, e e ela que este ramo procura. Quando nao
            // ha item pendente, o pedido some do resultado sozinho.
            status: OrderStatus.DELIVERED,
            items: { some: { stockConsumedAt: null } },
          },
        ],
      },
    },
    select: { orderId: true },
    // Teto defensivo: uma fila historica gigante nao pode segurar o sync —
    // o que sobrar entra na proxima varredura.
    take: 50,
  });
  return links.flatMap((link) => (link.orderId ? [link.orderId] : []));
}

/** Despacho no parceiro: reflete `dispatchedAt` na rota local, se houver. */
const PARTNER_DISPATCHED_STATUS = new Set(['DSP', 'DISPATCHED']);

/** O que o realtime de disputa precisa anunciar depois do commit. */
export type ChannelDisputeAnnouncement = {
  disputeId: string;
  orderId: string | null;
};

/**
 * Aplica os eventos HANDSHAKE (Plataforma de Negociacao) do polling.
 *
 * HANDSHAKE_DISPUTE abre (upsert idempotente por `disputeId`) e
 * HANDSHAKE_SETTLEMENT resolve — inclusive disputa ja respondida: a resolucao
 * e do parceiro, e sobrescrever o nosso status com SETTLED e exatamente o que
 * "resolvida" significa. Reentrega do MESMO evento nao reabre nada: o upsert
 * de disputa nunca toca `status` no update.
 *
 * Mesma transacao da pagina, ANTES do ack — o iFood nao reentrega evento
 * confirmado, e uma disputa perdida aqui e derrota por decurso de prazo.
 */
export async function applyChannelDisputeEvents(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  rawEvents: unknown,
  announcements?: ChannelDisputeAnnouncement[],
) {
  const events = extractChannelDisputeEvents(rawEvents);
  if (events.length === 0) return 0;

  const scope = await tx.integrationConnection.findUnique({
    where: { id: connection.id, tenantId: connection.tenantId },
    select: { config: true },
  });
  const merchantRef = merchantRefFromConfig(scope?.config, connection.id);

  let applied = 0;
  for (const event of events) {
    // O pedido local, quando o vinculo ja materializou: e ele que liga a
    // disputa ao painel do pedido.
    const link = await tx.channelOrderLink.findUnique({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: connection.id,
          merchantRef,
          externalId: event.externalOrderId,
        },
        tenantId: connection.tenantId,
      },
      select: { orderId: true },
    });
    const orderId = link?.orderId ?? null;

    // Leitura pela MESMA chave do indice unico (conexao + disputa), nao pelo
    // `disputeId` sozinho: com a chave global, uma disputa do MESMO merchant
    // ja gravada por outro tenant devolvia null aqui, o `create` abaixo
    // estourava P2002 e derrubava a transacao da pagina inteira — o run ia a
    // FAILED e, como nada foi confirmado, o evento voltava em todo polling.
    const existing = await tx.channelOrderDispute.findUnique({
      where: {
        connectionId_disputeId: {
          connectionId: connection.id,
          disputeId: event.disputeId,
        },
        tenantId: connection.tenantId,
      },
      select: { id: true, status: true, resolution: true },
    });

    const evidence = {
      orderId: event.externalOrderId,
      at: event.at,
      metadata: event.metadata,
    } as unknown as Prisma.InputJsonValue;

    if (event.kind === 'DISPUTE') {
      if (existing) {
        // Reentrega ou atualizacao da mesma disputa: refresca a evidencia e o
        // prazo, NUNCA o status — reabrir uma disputa ja respondida apagaria
        // a resposta do operador.
        await tx.channelOrderDispute.update({
          where: { id: existing.id, tenantId: connection.tenantId },
          data: {
            ...(event.action ? { action: event.action } : {}),
            ...(event.scenario ? { scenario: event.scenario } : {}),
            ...(event.expiresAt ? { expiresAt: event.expiresAt } : {}),
            ...(orderId ? { orderId } : {}),
            payload: evidence,
          },
        });
      } else {
        await tx.channelOrderDispute.create({
          data: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            orderId,
            externalId: event.externalOrderId,
            disputeId: event.disputeId,
            action: event.action,
            scenario: event.scenario,
            expiresAt: event.expiresAt,
            status: 'OPEN',
            payload: evidence,
          },
        });
        announcements?.push({ disputeId: event.disputeId, orderId });
      }
      applied += 1;
      continue;
    }

    // SETTLEMENT. Pode chegar para disputa ja respondida (ou nunca vista, se
    // a historia chegou fora de ordem): a resolucao do parceiro fecha o caso.
    if (existing) {
      const priorResolution =
        existing.resolution &&
        typeof existing.resolution === 'object' &&
        !Array.isArray(existing.resolution)
          ? (existing.resolution as Record<string, unknown>)
          : {};
      await tx.channelOrderDispute.update({
        where: { id: existing.id, tenantId: connection.tenantId },
        data: {
          status: 'SETTLED',
          resolution: {
            ...priorResolution,
            settlement: event.metadata,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } else {
      await tx.channelOrderDispute.create({
        data: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          orderId,
          externalId: event.externalOrderId,
          disputeId: event.disputeId,
          action: event.action,
          scenario: event.scenario,
          expiresAt: event.expiresAt,
          status: 'SETTLED',
          payload: evidence,
          resolution: {
            settlement: event.metadata,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }
    announcements?.push({ disputeId: event.disputeId, orderId });
    applied += 1;
  }
  return applied;
}

/**
 * Registra a proveniencia de cada pedido de canal e aplica a matriz de
 * autoridade.
 *
 * O espelho e incondicional: saber que o pedido X do merchant Y existe e
 * leitura, nao efeito, e perder essa proveniencia faria o proximo polling
 * tratar um pedido ja visto como novo. O que a matriz decide e o passo
 * seguinte — se este pedido vira `Order` canonico com baixa de estoque,
 * comanda e conta, ou se esses efeitos continuam do PDV externo.
 */
export async function linkChannelOrders(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  records: MaterializedRecord[],
  // A revisao vem do run, nunca fixa. Toda linha filha precisa bater com a
  // revisao corrente da conexao — um valor arbitrario aqui era recusado com
  // "child execution revision does not match connection" e derrubava a
  // sincronizacao inteira no meio.
  executionRevision: number,
  // Coletor dos pedidos que ESTA transacao criou.
  //
  // Nao emite realtime daqui: dentro da transacao o pedido ainda nao existe
  // para ninguem, e um rollback deixaria a tela buscando um pedido que nunca
  // foi gravado. Quem avisa e o chamador, depois do commit.
  materializedSink?: string[],
  // Coletor dos pedidos JA materializados cuja logistica mudou (motoboy,
  // linha do tempo). Mesma regra do sink acima: quem emite `order.updated` e
  // o chamador, depois do commit.
  updatedSink?: string[],
  // Coletor dos pedidos DRAFT cujo CFM chegou DO PARCEIRO. A promocao nao
  // acontece aqui dentro (gotcha: evento nao muda status em handler de
  // evento) — o chamador roda `acceptFromPartner` DEPOIS do commit, pelo
  // mesmo pipeline do aceite humano.
  partnerConfirmedSink?: string[],
  /**
   * O eixo COMERCIAL do portao de conta (`channel-account-gate.ts`).
   *
   * O eixo ADMINISTRATIVO — o unico que estava aberto quando isto foi escrito,
   * e o que a confissao do `orders.controller.ts` nomeia — nao vem por
   * parametro nenhum: ele e lido do `tx` logo abaixo e nao ha como um chamador
   * esquece-lo. O padrao permissivo aqui alcanca so o eixo comercial, que ja
   * tem um portao mais largo na porta de entrada (`assertEntitled`, nas duas
   * portas) e cujo default segue a mesma doutrina do `OPEN_POS_CORE_GATE`:
   * trinta e oito chamadas de spec constroem esta funcao por posicao.
   */
  posCoreGate: PosCoreGate = OPEN_POS_CORE_GATE,
) {
  const orders = records.filter(({ record }) => record.entityType === 'ORDER');
  // SEM retorno antecipado quando a pagina vem vazia.
  //
  // Depois que o ack passou a funcionar, o ciclo NORMAL nao traz pedido novo —
  // e e exatamente esse o momento em que o operador acabou de mapear o produto
  // que faltava e clica sincronizar de novo. Sair aqui tornava a segunda
  // passada inalcancavel justamente quando ela era necessaria: o pedido ficava
  // preso em espelho para sempre, com o mapeamento ja correto.

  const [policy, scope] = await Promise.all([
    tx.integrationAuthorityPolicy.findUnique({
      where: {
        connectionId_entityType: {
          connectionId: connection.id,
          entityType: 'ORDER',
        },
        tenantId: connection.tenantId,
      },
    }),
    tx.integrationConnection.findUnique({
      where: { id: connection.id, tenantId: connection.tenantId },
      select: { config: true, status: true, provider: true },
    }),
  ]);
  // A decisao de efeito passa pelo kill switch, nao pela matriz crua: alem da
  // autoridade, o STATUS da conexao (lido nesta mesma transacao) precisa estar
  // vivo. `persistPage` ja re-verifica o status com lock, entao em condicoes
  // normais as duas checagens concordam — mas quem decide efeito e ESTA linha,
  // e ela nao pode depender de outro caminho ter rodado antes.
  const decision = effectAuthorityDecision({
    status: scope?.status ?? null,
    policy,
  });

  // O merchant vem da conexao, nao do payload: o parceiro nao repete o proprio
  // identificador em cada pedido, e e ele que torna o `externalId` unico.
  const config = (scope?.config ?? {}) as Record<string, unknown>;
  const merchantRef = merchantRefFromConfig(config, connection.id);
  // A origem da venda vem do PROVIDER da conexao. Para o iFood (e para
  // qualquer provider que `channelOriginForProvider` nao conheca) o valor e o
  // `IFOOD` que este arquivo sempre gravou; so a conexao 99Food muda.
  const orderOrigin = channelOriginForProvider(scope?.provider);

  // Taxas configuradas da conexao, lidas UMA vez por ciclo. Sao ESTIMATIVAS
  // (a comissao real so existe via Financial v3, que exige homologacao
  // propria) e serao CONGELADAS por pedido: o que muda daqui para frente nao
  // reescreve o que ja foi vendido.
  const rates = readChannelFinanceRates(config);

  const now = new Date();

  /*
   * O PORTAO DE CONTA DO CANAL — a metade do buraco confessado que faltava.
   *
   * Ele mora AQUI, e nao na porta do webhook nem no inicio da corrida de
   * polling, por dois motivos que se somam:
   *
   *   (a) este e o UNICO ponto por onde um pedido do parceiro vira venda
   *       nossa, e os DOIS caminhos passam por ele — a corrida de polling e o
   *       recibo de webhook chamam esta mesma funcao. Um portao aqui fecha as
   *       duas portas com uma decisao so;
   *   (b) ele fica DENTRO da transacao que grava. Ler o contrato com o mesmo
   *       `tx` da escrita e o que impede que uma suspensao gravada entre a
   *       checagem e o INSERT deixe passar o pedido que a propria transacao ja
   *       deveria recusar — a mesma razao que existe em
   *       `PosCoreGate.assertCanStartWithin`.
   *
   * O veredito e um VALOR, nunca uma excecao: ver as tres proibicoes no
   * cabecalho de `channel-account-gate.ts`. Erro que nao e bloqueio de
   * contrato continua atravessando e derrubando o ciclo, como sempre.
   */
  const accountBlock = await channelAccountBlock(
    tx,
    connection.tenantId,
    posCoreGate,
    now,
  );
  /**
   * COMECAR trabalho novo. Nao confundir com `decision.mayMaterializeOrder`,
   * que continua governando TERMINAR o que ja existe (status terminal do
   * parceiro, CAN, conta, estoque, disputa) — e que este portao nao toca.
   */
  const mayOpenNewOrders =
    decision.mayMaterializeOrder && accountBlock === null;

  // Mapeamentos de produto vigentes desta conexao. Carregados de uma vez: um
  // SELECT por item transformaria um pedido de 20 linhas em 20 idas ao banco
  // dentro da transacao de sincronizacao.
  const productMappings = mayOpenNewOrders
    ? await loadProductMappings(tx, connection)
    : new Map<string, string>();

  let materialized = 0;
  /** Pedidos cuja gravacao falhou NESTE ciclo (ver `writeChannelOrderIsolated`). */
  const failedThisCycle = new Set<string>();
  for (const { record, checksum } of orders) {
    const payload = record.payload ?? {};
    const externalStatus =
      typeof payload.status === 'string' && payload.status.trim()
        ? payload.status.trim().slice(0, 191)
        : 'UNKNOWN';

    let orderId: string | null = null;
    let materializedAt: Date | null = null;
    let materializedNow = false;

    // Vinculo atual, lido ANTES do upsert por dois motivos: decidir se o
    // pedido ja virou venda (recriar duplicaria a venda) e saber se o
    // financeiro ja foi congelado — congelado nao se recalcula em
    // sincronizacao, senao mudar a comissao configurada reescreveria a margem
    // de pedidos passados.
    const existing = await tx.channelOrderLink.findUnique({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: connection.id,
          merchantRef,
          externalId: record.externalId,
        },
        tenantId: connection.tenantId,
      },
      select: {
        orderId: true,
        // O status externo ANTERIOR: e por ele que o CAN sobre um pedido ja
        // cancelado aqui (a casa pediu) sabe se e novidade ou reentrega.
        externalStatus: true,
        materializedAt: true,
        grossCents: true,
        deliveryFeeCents: true,
        commissionCents: true,
        commissionBpsApplied: true,
        netCents: true,
        prepaid: true,
        paymentFeeCents: true,
        paymentFeeBpsApplied: true,
        financeSource: true,
        logisticsEvents: true,
        courierName: true,
        courierVehicleType: true,
        courierPhotoUrl: true,
      },
    });

    // Agendamento lido ANTES da materializacao: e ele que decide se a cozinha
    // abre agora, e a mesma leitura alimenta o `homologationPatch` la embaixo.
    const schedule =
      record.operation === 'DELETE' ? null : extractChannelSchedule(payload);
    // A MESMA regra dos tres caminhos de aceite: quando o parceiro OMITE o
    // `preparationStartDateTime` (campo opcional) num pedido
    // `orderTiming: SCHEDULED`, a janela de entrega manda. Usar o campo cru
    // aqui fazia `deferKitchen` virar false e a comanda abrir NA HORA para um
    // pedido prometido para amanha — violacao literal do criterio de
    // homologacao "nunca iniciar o preparo antes da hora".
    const resolvedPreparationStart = resolveScheduledPreparationStart(schedule);

    if (decision.mayMaterializeOrder && record.operation !== 'DELETE') {
      // Ja materializado: NAO refaz. O polling do iFood reentrega o mesmo
      // pedido a cada ciclo enquanto nao houver ack, e recriar produziria uma
      // segunda venda com a mesma origem.
      if (existing?.orderId) {
        orderId = existing.orderId;
        materializedAt = existing.materializedAt;
      } else if (accountBlock) {
        /*
         * A CONTA ESTA CORTADA E ESTE PEDIDO E NOVO: ele nao vira venda.
         *
         * A recusa e por PEDIDO, e nao por ciclo, porque a pendencia precisa
         * carregar QUAL pedido ficou de fora — "a conta esta suspensa" sem a
         * lista nao deixa ninguem reconstruir o estrago depois.
         *
         * O QUE CONTINUA ACONTECENDO LOGO ABAIXO, e e o ponto todo: o
         * `channelOrderLink.upsert` grava o espelho INTEIRO deste pedido
         * (status externo, financeiro, logistica, agendamento). Nada e
         * destruido e nada e escondido do parceiro. No dia em que a conta for
         * regularizada, a SEGUNDA PASSADA encontra este vinculo sem
         * `orderId` e o materializa — o mesmo resgate que ja existe para o
         * pedido preso por falta de mapeamento de produto.
         *
         * O QUE NAO ACONTECE: nenhum id entra no `materializedSink`, entao o
         * `autoAcceptMaterializedOrders` nao tem o que confirmar no parceiro.
         * Uma loja que nao pode produzir para de prometer comida ao
         * consumidor final sem uma linha nova no caminho de aceite.
         */
        accountBlockLogger.warn(
          `Pedido de canal recusado por conta bloqueada: tenant=${connection.tenantId} ` +
            `conexao=${connection.id} pedido_externo=${record.externalId} ` +
            `eixo=${accountBlock.axis} ` +
            // `accountState` nulo quer dizer coisas DIFERENTES nos dois eixos:
            // no administrativo e "nao existe linha de Tenant"; no comercial e
            // "quem decidiu foi o PosCoreGate, e o motivo dele fica com ele".
            // Um rotulo so para os dois mandaria quem investiga procurar banco
            // corrompido onde havia apenas assinatura bloqueada.
            `estado=${
              accountBlock.accountState ??
              (accountBlock.axis === 'PLATFORM'
                ? 'SEM_LINHA_DE_TENANT'
                : 'DECIDIDO_PELO_PORTAO_COMERCIAL')
            }.`,
        );
        await raiseChannelOrderIssue(tx, connection, {
          issueType: CHANNEL_ACCOUNT_BLOCKED_ISSUE,
          // CRITICAL porque ha um consumidor final esperando comida do outro
          // lado, e porque o conserto nao esta dentro do restaurante: ou a
          // plataforma reabre a conta, ou alguem precisa fechar a loja no
          // parceiro para que o pedido pare de chegar.
          severity: 'CRITICAL',
          externalId: record.externalId,
          orderId: null,
          localEntityId: null,
          executionRevision,
          expected: { materialized: true },
          // Diagnostico INTERNO. Ele nunca sai numa resposta HTTP para o
          // parceiro — ver a proibicao (3) do portao.
          actual: {
            reason: CHANNEL_ACCOUNT_BLOCKED_ISSUE,
            axis: accountBlock.axis,
            accountState: accountBlock.accountState,
            refusedAt: now.toISOString(),
          },
        });
      } else {
        let outcome = planChannelOrderMaterialization(payload, productMappings);
        // ITEM SEM VINCULO NAO RETEM MAIS O PEDIDO (08/11/2026): cria o
        // produto com o nome e o preco do iFood, grava o vinculo e replaneja.
        // Ver `channel-auto-products.ts`. So o caminho do pedido que CHEGA
        // agora: a segunda passada (vinculos antigos, possivelmente ja
        // cancelados no parceiro sem o CAN ter chegado) continua esperando o
        // vinculo manual, para nao abrir pedido velho na fila.
        if (
          outcome.kind === 'MAPPING_REQUIRED' &&
          autoCreateUnmappedProductsEnabled(config)
        ) {
          // Sem condicao no que voltou: mesmo sem criar nada, a releitura dos
          // vinculos depois da trava pode ter achado o que faltava.
          await autoCreateMissingProducts(tx, connection, {
            missing: outcome.missing,
            executionRevision,
            externalOrderId: record.externalId,
            productMappings,
          });
          outcome = planChannelOrderMaterialization(payload, productMappings);
        }
        if (outcome.kind === 'PLANNED') {
          // ISOLADO (H-1): a falha deste pedido nao derruba os outros do lote.
          // Falhou = segue como espelho sem `orderId`, com pendencia aberta, e
          // a segunda passada tenta de novo no proximo ciclo.
          orderId = await writeChannelOrderIsolated(tx, connection, {
            plan: outcome.plan,
            fiscalSnapshot: record.payload.fiscalContext,
            decision,
            externalId: record.externalId,
            merchantRef,
            executionRevision,
            origin: orderOrigin,
            // Agendado que chega ja confirmado NAO abre cozinha antes da
            // hora: quem abre e o tick do scheduler quando o relogio chegar.
            // Valor RESOLVIDO (com fallback para a janela de entrega), nunca
            // o campo cru do parceiro.
            preparationStartAt: resolvedPreparationStart,
            // O prazo do agendado na comanda que nascer aqui (pronto pelo
            // tempo): o vinculo so ganha o `orderId` depois.
            schedule,
          });
          if (!orderId) {
            // Ja tentou NESTE ciclo: a segunda passada nao repete a mesma
            // falha na mesma transacao (nem a mesma linha de log duas vezes).
            failedThisCycle.add(record.externalId);
          } else {
            materializedAt = now;
            materializedNow = true;
            materializedSink?.push(orderId);
            // NASCEU COMPROMETIDO NO PARCEIRO: o pipeline de aceite tambem
            // precisa dele.
            //
            // `materializedSink` sozinho leva a `autoAcceptMaterializedOrders`,
            // e os tres `accept*` desistem em `status !== DRAFT` — que e
            // exatamente o estado com que este pedido nasce. Sem esta linha,
            // comanda abre, cozinha produz, e a baixa de estoque e a
            // `DeliveryOrder` (que so existem dentro dos `accept*`) NUNCA
            // acontecem: a entrega nao aparece na Central de Rotas e o
            // inventario fecha errado no fim do mes, longe demais da causa.
            if (!outcome.plan.awaitingAcceptance) {
              partnerConfirmedSink?.push(orderId);
            }
          }
        } else if (outcome.kind === 'MAPPING_REQUIRED') {
          // Pendencia de PRODUTO, nao de pedido: o pedido do marketplace nasce
          // la e nao tem par local para "mapear". O que falta e dizer qual
          // produto daqui corresponde ao item de la.
          await raiseProductMappingIssues(tx, connection, {
            externalOrderId: record.externalId,
            missing: outcome.missing,
            executionRevision,
          });
        }
        // `SKIPPED` e `UNUSABLE` seguem so como espelho, de proposito: pedido
        // cancelado na origem ou payload inutilizavel nao deve virar venda.
      }
    }

    // Financeiro ESTIMADO do pedido, congelado no vinculo. DELETE nao carrega
    // payload financeiro — nao ha o que calcular sobre um pedido removido.
    const finance: ChannelOrderFinance | null =
      record.operation === 'DELETE'
        ? null
        : computeChannelFinance(payload, rates);
    // "Congelado" = qualquer coluna financeira ja preenchida. So se recalcula
    // quando o pedido acabou de materializar (o congelamento e DESTE momento,
    // com a configuracao DESTE momento) ou quando o vinculo nunca teve
    // financeiro — links criados antes destas colunas existirem.
    const financeFrozen =
      existing != null &&
      (existing.grossCents !== null ||
        existing.deliveryFeeCents !== null ||
        existing.commissionCents !== null ||
        existing.commissionBpsApplied !== null ||
        existing.netCents !== null ||
        existing.prepaid !== null ||
        existing.paymentFeeCents !== null ||
        existing.paymentFeeBpsApplied !== null ||
        existing.financeSource !== null);
    // Financeiro CONCILIADO no parceiro e a verdade final: a estimativa da
    // sincronizacao NUNCA o sobrescreve — nem quando o pedido rematerializa.
    const partnerReconciled = existing?.financeSource === 'PARTNER';

    // Logistica do payload canonico (item (1) do contrato) + linha do tempo
    // dos eventos DELIVERY. Eventos DELIVERY NUNCA mudam o status do pedido:
    // eles so enriquecem o vinculo — quem muda status e o ciclo PLC/CFM/....
    const identity =
      record.operation === 'DELETE'
        ? null
        : extractChannelLogisticsIdentity(payload);
    const merged = mergeLogisticsTimeline(
      existing?.logisticsEvents ?? null,
      record.operation === 'DELETE' ? [] : extractLogisticsEvents(payload),
    );
    const courier = courierFromTimeline(merged.timeline);
    // A comparacao inclui a LIMPEZA: DELIVERY_DRIVER_DEALLOCATED sem novo
    // ASSIGN_DRIVER produz courier null, e o vinculo precisa ZERAR os campos
    // — manter o motoboy antigo mandaria o balcao entregar a sacola a quem
    // nao e mais o entregador do pedido.
    const courierName = courier?.name ?? null;
    const courierChanged = courierName !== (existing?.courierName ?? null);

    // Agendamento + exibicao obrigatoria (homologacao onda 1), congelados no
    // vinculo como a identidade logistica: so escreve o que o payload TROUXE —
    // campo ausente nunca apaga o que um ciclo anterior gravou. (`schedule` e
    // lido la em cima, antes da materializacao, porque a mesma leitura decide
    // se a cozinha abre agora.)
    const paymentDetail =
      record.operation === 'DELETE'
        ? null
        : extractChannelPaymentContext(payload);
    const partnerCreatedAt =
      record.operation === 'DELETE'
        ? null
        : extractChannelPartnerCreatedAt(payload);
    const homologationPatch = {
      ...(schedule?.orderTiming ? { orderTiming: schedule.orderTiming } : {}),
      ...(schedule?.scheduledTo ? { scheduledTo: schedule.scheduledTo } : {}),
      // Relogio do PARCEIRO (A-06): o SLA de aceite conta daqui, nao do
      // `createdAt` local que nasce ate 30 s depois, no polling.
      ...(partnerCreatedAt ? { partnerCreatedAt } : {}),
      // Valor RESOLVIDO, nao o campo cru: um SCHEDULED sem
      // `preparationStartDateTime` deixava a coluna NULL, e o tick de
      // agendados so elege vinculo com ela preenchida — o pedido ficava sem
      // comanda para sempre e o guard de `notifyReady` liberava avisar o
      // cliente ~24h antes do combinado.
      ...(resolvedPreparationStart
        ? { preparationStartAt: resolvedPreparationStart }
        : {}),
      ...(paymentDetail?.customerDocument
        ? { customerDocument: paymentDetail.customerDocument }
        : {}),
      ...(paymentDetail?.paymentContext
        ? {
            paymentContext:
              paymentDetail.paymentContext as unknown as Prisma.InputJsonValue,
          }
        : {}),
      ...(paymentDetail?.benefits
        ? {
            benefits:
              paymentDetail.benefits as unknown as Prisma.InputJsonValue,
          }
        : {}),
    };

    const logisticsPatch = {
      ...(identity?.pickupCode ? { pickupCode: identity.pickupCode } : {}),
      ...(identity?.customerPhoneLocalizer
        ? { customerPhoneLocalizer: identity.customerPhoneLocalizer }
        : {}),
      ...(identity?.deliveredBy ? { deliveredBy: identity.deliveredBy } : {}),
      ...(merged.changed
        ? {
            logisticsEvents:
              merged.timeline as unknown as Prisma.InputJsonValue,
          }
        : {}),
      ...(courierChanged
        ? {
            courierName,
            courierVehicleType: courier?.vehicleType ?? null,
            courierPhotoUrl: courier?.photoUrl ?? null,
          }
        : {}),
    };

    await tx.channelOrderLink.upsert({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: connection.id,
          merchantRef,
          externalId: record.externalId,
        },
      },
      // DELETE do lado do parceiro nao apaga o vinculo: a proveniencia
      // sobrevive ao pedido, senao o proximo polling o veria como novo.
      create: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        merchantRef,
        externalId: record.externalId,
        externalStatus:
          record.operation === 'DELETE' ? 'REMOVED_BY_SOURCE' : externalStatus,
        authorityMode: decision.mode,
        sourceChecksum: checksum,
        lastSeenAt: now,
        orderId,
        materializedAt,
        ...(finance ?? {}),
        ...logisticsPatch,
        ...homologationPatch,
      },
      update: {
        externalStatus:
          record.operation === 'DELETE' ? 'REMOVED_BY_SOURCE' : externalStatus,
        authorityMode: decision.mode,
        sourceChecksum: checksum,
        lastSeenAt: now,
        // `orderId` so avanca de nulo para um id. Nunca volta: perder o vinculo
        // de um pedido ja materializado faria o ciclo seguinte cria-lo de novo.
        ...(orderId ? { orderId, materializedAt } : {}),
        ...(finance && !partnerReconciled && (materializedNow || !financeFrozen)
          ? finance
          : {}),
        ...logisticsPatch,
        ...homologationPatch,
      },
    });
    // Status do parceiro aplicado ao pedido JA materializado (terminal,
    // CFM, DSP) e ao diario. A MESMA funcao atende o caminho por EVENTO
    // (A-05: pedido vinculado cujo status veio sem registro).
    if (existing && record.operation !== 'DELETE') {
      await applyPartnerOrderStatus(
        tx,
        connection,
        {
          existing: {
            orderId: existing.orderId,
            externalStatus: existing.externalStatus,
          },
          externalId: record.externalId,
          externalStatus,
          merchantRef,
          decision,
          executionRevision,
          // Origem/motivo do CAN: o detalhe do pedido nao os traz; ficam
          // na linha do tempo do vinculo, gravada pelo polling.
          cancellation: latestCancellationMetadata(merged.timeline),
          now,
        },
        updatedSink,
        partnerConfirmedSink,
      );
    }
    if (orderId) materialized += 1;
    // Logistica mudou num pedido que JA existia: as telas abertas precisam
    // saber. Pedido recem-criado ja recebe `order.created` — avisar de novo
    // seria eco.
    if ((merged.changed || courierChanged) && orderId && !materializedNow) {
      updatedSink?.push(orderId);
    }
  }

  // SEGUNDA PASSADA: pedidos ja espelhados que continuam sem pedido canonico.
  //
  // Sem ela, corrigir um mapeamento nao resolve nada do que ja chegou: o
  // evento so aparece uma vez (o ack impede a reentrega), entao o pedido que
  // falhou por falta de produto ficaria preso em espelho para sempre e a
  // unica saida seria o cliente refazer o pedido no marketplace.
  //
  // O gatilho e a proxima sincronizacao, que e exatamente quando o operador
  // acabou de mapear o produto que faltava.
  //
  // `mayOpenNewOrders`, e nao `decision.mayMaterializeOrder`: esta passada
  // tambem CRIA pedido canonico, entao ela e "comecar" pelos mesmos criterios.
  // E ela e o caminho de volta do portao — o vinculo recusado hoje fica aqui
  // esperando, e materializa sozinho no ciclo seguinte a regularizacao.
  if (mayOpenNewOrders) {
    materialized += await materializePendingLinks(
      tx,
      connection,
      {
        merchantRef,
        decision,
        productMappings,
        rates,
        executionRevision,
        origin: orderOrigin,
        failedThisCycle,
      },
      materializedSink,
      partnerConfirmedSink,
    );
  }

  return { linked: orders.length, materialized };
}

/**
 * Tenta materializar vinculos que ficaram sem pedido canonico.
 *
 * Le o espelho mais recente de cada vinculo pendente em vez do payload do run,
 * porque o motivo do vinculo estar pendente e justamente nao ter vindo neste
 * ciclo.
 */
async function materializePendingLinks(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: {
    merchantRef: string;
    decision: AuthorityDecision;
    productMappings: ReadonlyMap<string, string>;
    /** Taxas configuradas da conexao — congeladas no link ao materializar. */
    rates: ChannelFinanceRates;
    /** Revisao de execucao do run — a chave da pendencia de reconciliacao. */
    executionRevision: number;
    /** Origem da venda (do provider da conexao). Ausente = `IFOOD`. */
    origin?: OrderOrigin;
    /**
     * Pedidos que a primeira passada JA tentou gravar neste ciclo e falharam.
     * Repetir aqui so repetiria o mesmo erro na mesma transacao.
     */
    failedThisCycle?: ReadonlySet<string>;
  },
  materializedSink?: string[],
  // Mesmo coletor do caminho principal, pelo mesmo motivo — e aqui ele importa
  // MAIS: este e o caminho do vinculo que ficou preso por falta de mapeamento.
  // Quando o operador finalmente mapeia o produto, o parceiro ja avancou para
  // RTP/DSP, e o pedido materializa direto em SENT. Sem este coletor ele
  // nascia com comanda e sem NADA do que mora nos `accept*`: estoque intacto e
  // sem `DeliveryOrder`. Ninguem descobria ate o cliente ligar perguntando da
  // entrega que nunca apareceu na Central de Rotas.
  partnerConfirmedSink?: string[],
) {
  const pending = await tx.channelOrderLink.findMany({
    where: {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      merchantRef: input.merchantRef,
      orderId: null,
      // Removido na origem nao volta a ser venda.
      externalStatus: { not: 'REMOVED_BY_SOURCE' },
    },
    select: { externalId: true, financeSource: true },
    // Teto por ciclo: uma conexao com milhares de pendencias nao pode
    // transformar uma sincronizacao rotineira numa transacao gigante.
    take: 50,
  });
  if (pending.length === 0) return 0;

  let materialized = 0;
  for (const link of pending) {
    if (input.failedThisCycle?.has(link.externalId)) continue;
    const mirror = await tx.integrationExternalRecord.findFirst({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        entityType: IntegrationEntityType.ORDER,
        externalId: link.externalId,
        operation: IntegrationRecordOperation.UPSERT,
        committedAt: { not: null },
      },
      orderBy: { committedAt: 'desc' },
      select: { payload: true },
    });
    if (!mirror?.payload) continue;

    const outcome = planChannelOrderMaterialization(
      mirror.payload as ChannelOrderPayload,
      input.productMappings,
    );
    if (outcome.kind !== 'PLANNED') continue;

    const schedule = extractChannelSchedule(
      mirror.payload as ChannelOrderPayload,
    );
    // Mesmo resolvedor dos tres caminhos de aceite: SCHEDULED sem
    // `preparationStartDateTime` cai para a janela de entrega.
    const resolvedPreparationStart = resolveScheduledPreparationStart(schedule);
    const paymentDetail = extractChannelPaymentContext(
      mirror.payload as ChannelOrderPayload,
    );
    const partnerCreatedAt = extractChannelPartnerCreatedAt(
      mirror.payload as ChannelOrderPayload,
    );
    // ISOLADO (H-1), como na primeira passada: um vinculo que nao grava nao
    // pode prender os outros 49 do teto nem derrubar a sincronizacao inteira.
    const orderId = await writeChannelOrderIsolated(tx, connection, {
      plan: outcome.plan,
      fiscalSnapshot: (mirror.payload as Record<string, unknown>).fiscalContext,
      decision: input.decision,
      externalId: link.externalId,
      merchantRef: input.merchantRef,
      executionRevision: input.executionRevision,
      origin: input.origin,
      // Mesmo gate do caminho principal: agendado nao abre cozinha cedo.
      preparationStartAt: resolvedPreparationStart,
      // E o mesmo prazo do agendado na comanda (pronto pelo tempo).
      schedule,
    });
    if (!orderId) continue;
    await tx.channelOrderLink.update({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId: connection.id,
          merchantRef: input.merchantRef,
          externalId: link.externalId,
        },
        tenantId: connection.tenantId,
      },
      data: {
        orderId,
        materializedAt: new Date(),
        // O congelamento financeiro e o da MATERIALIZACAO: o pedido so agora
        // virou venda, entao a comissao valida e a configurada agora — nao a
        // que existia quando o espelho chegou sem mapeamento. Excecao: link
        // JA conciliado no parceiro (PARTNER) guarda a verdade final e a
        // estimativa nao o toca.
        ...(link.financeSource === 'PARTNER'
          ? {}
          : computeChannelFinance(
              mirror.payload as ChannelOrderPayload,
              input.rates,
            )),
        // Agendamento + exibicao obrigatoria congelados na materializacao,
        // como no caminho principal: so o que o espelho trouxe.
        ...(schedule.orderTiming ? { orderTiming: schedule.orderTiming } : {}),
        ...(schedule.scheduledTo ? { scheduledTo: schedule.scheduledTo } : {}),
        // Relogio do parceiro (A-06), como no caminho principal.
        ...(partnerCreatedAt ? { partnerCreatedAt } : {}),
        // Valor RESOLVIDO: coluna NULL num agendado deixaria o tick de
        // agendados sem candidato e o pedido sem comanda para sempre.
        ...(resolvedPreparationStart
          ? { preparationStartAt: resolvedPreparationStart }
          : {}),
        ...(paymentDetail.customerDocument
          ? { customerDocument: paymentDetail.customerDocument }
          : {}),
        ...(paymentDetail.paymentContext
          ? {
              paymentContext: paymentDetail.paymentContext,
            }
          : {}),
        ...(paymentDetail.benefits
          ? {
              benefits: paymentDetail.benefits,
            }
          : {}),
      },
    });
    materialized += 1;
    materializedSink?.push(orderId);
    if (!outcome.plan.awaitingAcceptance) {
      partnerConfirmedSink?.push(orderId);
    }
  }
  return materialized;
}

/**
 * Nota operacional do pedido de canal.
 *
 * Reune o que o entregador e o caixa precisam saber e que nao cabe em nenhum
 * campo do `Order`: para onde vai, o que ja foi pago e quanto ainda se recebe.
 * A ordem e deliberada — endereco primeiro, dinheiro depois — porque e a ordem
 * em que a pessoa na operacao lê.
 */
export function buildChannelFulfillmentNote(
  plan: MaterializationPlan,
  regionalization: Regionalization,
): string | null {
  const linhas: string[] = [];
  const { delivery } = plan;

  if (delivery.addressLine) {
    const complemento = [delivery.complement, delivery.neighborhood]
      .filter(Boolean)
      .join(' · ');
    linhas.push(
      `Entrega: ${delivery.addressLine}${complemento ? ` (${complemento})` : ''}`,
    );
  }
  // Ponto de referencia em linha propria: e o que o entregador le na porta
  // ("portao azul, ao lado da padaria"). Ate 22/08/2026 o adapter lia o
  // campo e o plano o descartava — a informacao existia e nao chegava a rua.
  if (delivery.reference) linhas.push(`Ref.: ${delivery.reference}`);
  if (delivery.observations) linhas.push(`Obs.: ${delivery.observations}`);
  // Observacao do PEDIDO (extraInfo), em linha PROPRIA e com prefixo proprio:
  // e para a loja ("sem talher", "cortar em 8"), nao para o entregador, e o
  // leitor (`readChannelFulfillmentNote`) separa as duas pelo prefixo.
  if (plan.orderObservations) {
    linhas.push(`Obs. do pedido: ${plan.orderObservations}`);
  }
  if (isPartnerDelivery(delivery.deliveredBy)) {
    // Distincao operacional: nao adianta despachar entregador proprio.
    linhas.push(
      `Logistica do parceiro — entregador do ${partnerDeliveryLabel(delivery.deliveredBy)}.`,
    );
  }
  if (delivery.feeCents !== null) {
    linhas.push(
      `Taxa de entrega: ${formatMoney(delivery.feeCents, regionalization, { whitespace: 'ascii' })}`,
    );
  }
  // Taxa de servico/embalagem do parceiro: entra na conta dele, e nomeada
  // aqui para nao sobrar como "divergencia" na linha de baixo.
  if (delivery.additionalFeesCents) {
    linhas.push(
      `Taxas adicionais do parceiro: ${formatMoney(delivery.additionalFeesCents, regionalization, { whitespace: 'ascii' })}`,
    );
  }
  if (delivery.pendingCents !== null) {
    linhas.push(
      delivery.pendingCents === 0
        ? 'Pago no aplicativo — NAO cobrar na entrega.'
        : `A receber na entrega: ${formatMoney(delivery.pendingCents, regionalization, { whitespace: 'ascii' })}`,
    );
  }
  if (plan.totalDivergenceCents) {
    linhas.push(
      `Divergencia de ${formatMoney(plan.totalDivergenceCents, regionalization, { whitespace: 'ascii' })} entre o total do parceiro e a soma dos itens.`,
    );
  }
  return linhas.length > 0 ? linhas.join('\n') : null;
}

/**
 * `externalRef` do produto no parceiro -> id do produto local.
 *
 * Le apenas mapeamentos VIVOS (`archivedAt` nulo): um vinculo arquivado foi
 * desfeito de proposito, e reaproveita-lo silenciosamente ligaria o pedido ao
 * produto que alguem removeu justamente por estar errado.
 *
 * Exportada para a prova de banco dos vinculos do piloto
 * (`integration-product-links.integration.spec.ts`): a linha gravada pela tela
 * tem de ser achada por ESTA leitura, nao por uma copia dela.
 */
export async function loadProductMappings(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
) {
  const rows = await tx.integrationMapping.findMany({
    where: {
      connectionId: connection.id,
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      externalEntityType: IntegrationEntityType.PRODUCT,
      localEntityType: 'Product',
      archivedAt: null,
    },
    select: { externalId: true, externalNameKey: true, localEntityId: true },
  });

  // O NOME entra primeiro e o CODIGO sobrescreve. Onde os dois existem e
  // apontam para produtos diferentes, o codigo e a decisao mais especifica.
  const byKey = new Map<string, string>();
  for (const row of rows) {
    if (row.externalNameKey) byKey.set(row.externalNameKey, row.localEntityId);
  }
  for (const row of rows) byKey.set(row.externalId, row.localEntityId);
  return byKey;
}

/**
 * Abre uma pendencia por PRODUTO nao mapeado.
 *
 * A pendencia aponta o produto, nao o pedido: um pedido de marketplace nasce
 * no parceiro e nao tem par local para "mapear". Resolver no nivel do produto
 * tambem desbloqueia todos os pedidos futuros que usem o mesmo item, em vez de
 * exigir uma decisao por pedido.
 */
/**
 * Evento de status do parceiro -> comando NOSSO que ele prova. Um CFM no
 * polling significa que o pedido esta confirmado la, nao importa se foi o
 * nosso POST /confirm, o Gestor de Pedidos ou o analista da homologacao.
 */
const PARTNER_STATUS_PROVES_COMMAND: Record<string, ProviderCommandType> = {
  CFM: ProviderCommandType.ACCEPT_ORDER,
  CONFIRMED: ProviderCommandType.ACCEPT_ORDER,
  RTP: ProviderCommandType.READY_TO_PICKUP,
  READY_TO_PICKUP: ProviderCommandType.READY_TO_PICKUP,
  // `READY` e como o adapter NORMALIZA o RTP em `payload.status`
  // (STATUS_BY_CODE) — e o que chega aqui como `externalStatus`. Sem esta
  // linha o RTP do parceiro nunca fechava o READY_TO_PICKUP do diario
  // (A-12): a tabela so conhecia o codigo curto e o fullCode.
  READY: ProviderCommandType.READY_TO_PICKUP,
  DSP: ProviderCommandType.DISPATCH_ORDER,
  DISPATCHED: ProviderCommandType.DISPATCH_ORDER,
};

/** Comandos do ciclo de vida que um CAN do parceiro torna sem sentido. */
const LIFECYCLE_COMMANDS_CLOSED_BY_CANCEL: ProviderCommandType[] = [
  ProviderCommandType.ACCEPT_ORDER,
  ProviderCommandType.START_PREPARATION,
  ProviderCommandType.READY_TO_PICKUP,
  ProviderCommandType.DISPATCH_ORDER,
];

/**
 * Fecha o diario com a VERDADE do parceiro.
 *
 * O diario so conhecia o desfecho do proprio POST. Quando o parceiro ja tinha
 * aplicado o efeito por outro caminho (Gestor de Pedidos, analista da
 * homologacao, nosso POST anterior cuja resposta se perdeu), o POST voltava
 * 409 -> REJECTED, e as varreduras de progresso — que exigem ACCEPT_ORDER
 * SUCCEEDED — travavam START_PREPARATION e DISPATCH daquele pedido para
 * sempre. O evento do polling e a reconciliacao durável que o
 * `requiresReconciliation` pedia e ninguem fazia.
 *
 * Linhas IN_FLIGHT ficam de fora de proposito: o drain fecha a sua so se ela
 * ainda estiver IN_FLIGHT, entao a ordem entre os dois nao importa — quem
 * chegar primeiro escreve, e a prova do parceiro nunca e sobrescrita.
 *
 * DSP sem linha nossa ganha uma linha SUCCEEDED `partner-sync`: a varredura
 * de despacho consulta o diario para nao despachar duas vezes, e sem a linha
 * ela ecoaria um POST /dispatch de volta para um pedido que o parceiro ja
 * despachou (4xx, REJECTED, ruido na homologacao).
 */
async function reconcileJournalFromPartnerStatus(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    externalId: string;
  },
  externalStatus: string,
  now: Date,
) {
  const target = {
    connectionId: scope.connectionId,
    merchantRef: scope.merchantRef,
    externalId: scope.externalId,
  };
  const proves = PARTNER_STATUS_PROVES_COMMAND[externalStatus];
  if (proves) {
    if (
      proves === ProviderCommandType.READY_TO_PICKUP ||
      proves === ProviderCommandType.DISPATCH_ORDER
    ) {
      // A committed partner event proves the order has already passed
      // preparation. It does not claim our POST caused that state. Include
      // IN_FLIGHT so a late timeout/409 cannot overwrite this evidence: the
      // dispatch outcome CAS only writes while its row remains IN_FLIGHT.
      await tx.providerCommandJournal.updateMany({
        where: {
          ...target,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          type: ProviderCommandType.START_PREPARATION,
          status: {
            in: [
              ProviderCommandStatus.PENDING,
              ProviderCommandStatus.IN_FLIGHT,
              ProviderCommandStatus.FAILED,
              ProviderCommandStatus.REJECTED,
            ],
          },
        },
        data: {
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: `partner-event:${externalStatus}`,
          respondedAt: now,
          nextAttemptAt: null,
          lastError: null,
        },
      });
    }
    await tx.providerCommandJournal.updateMany({
      where: {
        ...target,
        tenantId: scope.tenantId,
        type: proves,
        status: {
          in: [
            ProviderCommandStatus.PENDING,
            ProviderCommandStatus.FAILED,
            ProviderCommandStatus.REJECTED,
          ],
        },
      },
      data: {
        status: ProviderCommandStatus.SUCCEEDED,
        providerRef: `partner-event:${externalStatus}`,
        respondedAt: now,
        nextAttemptAt: null,
        lastError: null,
      },
    });
    // RTP tambem (A-12): a varredura de "pronto" consulta o diario para nao
    // ecoar um POST /readyToPickup num pedido que o parceiro (ou o Gestor de
    // Pedidos) ja marcou pronto — sem a linha, o eco voltava 4xx e virava
    // REJECTED ruidoso na homologacao, igual ao caso do despacho.
    if (
      proves === ProviderCommandType.DISPATCH_ORDER ||
      proves === ProviderCommandType.READY_TO_PICKUP
    ) {
      const idempotencyKey = deriveCommandIdempotencyKey({
        ...target,
        type: proves,
      });
      await tx.providerCommandJournal.upsert({
        where: {
          connectionId_idempotencyKey: {
            connectionId: scope.connectionId,
            idempotencyKey,
          },
        },
        create: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          ...target,
          type: proves,
          idempotencyKey,
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: `partner-event:${externalStatus}`,
          respondedAt: now,
          requestedBy: 'partner-sync',
        },
        update: {},
      });
    }
    return;
  }
  if (TERMINAL_ORDER_STATUS[externalStatus] === OrderStatus.CANCELLED) {
    await tx.providerCommandJournal.updateMany({
      where: {
        ...target,
        tenantId: scope.tenantId,
        type: { in: LIFECYCLE_COMMANDS_CLOSED_BY_CANCEL },
        status: {
          in: [
            ProviderCommandStatus.PENDING,
            ProviderCommandStatus.FAILED,
            ProviderCommandStatus.REJECTED,
          ],
        },
      },
      data: {
        status: ProviderCommandStatus.ABANDONED,
        abandonReason: 'Pedido cancelado no parceiro; comando sem efeito.',
        nextAttemptAt: null,
        respondedAt: now,
      },
    });
  }
}

/** O que o vinculo precisa saber do pedido local para aplicar um status. */
type PartnerOrderStatusInput = {
  existing: { orderId: string | null; externalStatus: string };
  externalId: string;
  /** Status externo normalizado (CONFIRMED, CANCELLED, ...). */
  externalStatus: string;
  merchantRef: string;
  decision: AuthorityDecision;
  executionRevision: number;
  /** Metadata enxuto do CAN (CANCEL_ORIGIN/CODE/REASON...), quando houver. */
  cancellation: Record<string, string> | null;
  now: Date;
};

/**
 * Aplica um status do PARCEIRO a um vinculo que ja existe.
 *
 * Extraido de `linkChannelOrders` (A-05) para servir a DOIS caminhos com a
 * mesma regra: o registro (detalhe do pedido relido) e o EVENTO de status
 * sem registro — o adapter deixou de reler o detalhe de pedido ja vinculado
 * a cada CFM/RTP/DSP/CON/CAN, e o status passou a chegar so pelo evento.
 *
 * O que faz: terminal (CAN/CON) no pedido, comandas e corrida; liquidacao do
 * CAN; coleta do CFM para a promocao pos-commit; DSP na rota; e a
 * reconciliacao do diario. O motivo do cancelamento (A-10) e composto do
 * metadata do CAN quando ele existe — ate 22/08/2026 era a frase fixa.
 */
export async function applyPartnerOrderStatus(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: PartnerOrderStatusInput,
  updatedSink?: string[],
  partnerConfirmedSink?: string[],
) {
  const { existing, externalStatus, merchantRef, decision, now } = input;
  const { executionRevision } = input;
  const cancelReason = describePartnerCancellation(input.cancellation);
  // Status TERMINAL do parceiro refletido no pedido JA materializado.
  //
  // O cancelamento pelo app do cliente (CAN) e a conclusao (CON) chegam
  // como evento DEPOIS da materializacao — e para vinculo com `orderId` a
  // materializacao nao roda de novo. Sem este passo o pedido local ficava
  // SENT para sempre: cozinha produzindo venda cancelada e a Central de
  // Pedidos com pendencia fantasma.
  const terminalStatus = TERMINAL_ORDER_STATUS[externalStatus];
  if (decision.mayMaterializeOrder && existing.orderId && terminalStatus) {
    const transitioned = await tx.order.updateMany({
      where: {
        id: existing.orderId,
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        // Terminal nao regride nem repete: pedido ja entregue ou cancelado
        // fica como esta (idempotente por construcao).
        status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
      },
      data:
        terminalStatus === OrderStatus.CANCELLED
          ? {
              status: OrderStatus.CANCELLED,
              cancelledAt: now,
              cancelReason,
            }
          : { status: OrderStatus.DELIVERED },
    });
    // Pedido encerrado sai da conta de quem esta sem comanda. So o CANCELADO leva
    // a pendencia de desvio junto: num CON a praca continua desligada e o item
    // continua a venda no parceiro, e e isso que aquela pendencia diz.
    if (transitioned.count === 1) {
      await settleChannelStationIssues(
        tx,
        {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
        },
        terminalStatus === OrderStatus.CANCELLED
          ? { endedOrderId: existing.orderId }
          : {},
      );
    }
    // O CAN tem efeitos em DUAS camadas, e elas nao nascem juntas:
    //
    // 1. a TRANSICAO (pedido/comandas/itens/corrida) so acontece uma vez,
    //    quando o pedido ainda estava vivo aqui — `transitioned.count`;
    // 2. a LIQUIDACAO (conta e estoque) precisa rodar TAMBEM quando o
    //    pedido ja estava CANCELLED localmente, porque foi a casa que pediu
    //    o cancelamento (`cancelAccepted`) e o CAN e o parceiro CONFIRMANDO.
    //    Ate 22/08/2026 esse caminho nao tocava em nada: a conta ficava
    //    PAYMENT_REQUESTED para sempre e o insumo baixado nunca voltava.
    //
    // A liquidacao e idempotente por construcao (CAS de status na conta;
    // chave unica do movimento no estoque), entao o evento reentregue nao
    // dobra nada — e a auditoria so e escrita quando algo de fato mudou.
    let cancellationEffects: PartnerCancellationEffects | null = null;
    if (terminalStatus === OrderStatus.CANCELLED) {
      // Guarda dos itens ANTES de marca-los CANCELLED: a devolucao ao
      // estoque decide pelos carimbos, que sobrevivem; o status nao.
      const ticketsCancelled =
        transitioned.count === 1
          ? // A cozinha para junto: comanda aberta de venda cancelada e
            // producao que ninguem vai servir.
            (
              await tx.kitchenTicket.updateMany({
                where: {
                  orderId: existing.orderId,
                  tenantId: connection.tenantId,
                  branchId: connection.branchId,
                  status: {
                    in: [
                      KitchenTicketStatus.OPEN,
                      KitchenTicketStatus.IN_PREPARATION,
                      KitchenTicketStatus.READY,
                    ],
                  },
                },
                data: { status: KitchenTicketStatus.CANCELLED },
              })
            ).count
          : 0;
      cancellationEffects = await settlePartnerCancellation(tx, connection, {
        orderId: existing.orderId,
        externalId: input.externalId,
        executionRevision,
        now,
      });
      cancellationEffects.ticketsCancelled = ticketsCancelled;
    }
    if (transitioned.count === 1) {
      if (terminalStatus === OrderStatus.CANCELLED) {
        // Os ITENS tambem: o KDS filtra comanda por status, mas e a tag de
        // item cancelado que a cozinha ve e o relatorio conta. Sem isto a
        // comanda sumia da tela sem dizer por que — e o analista da
        // homologacao pergunta exatamente "como o PDV mostra o
        // cancelamento vindo do cliente".
        await tx.orderItem.updateMany({
          where: {
            orderId: existing.orderId,
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            status: { notIn: [OrderItemStatus.CANCELLED] },
            cancelledAt: null,
          },
          data: {
            status: OrderItemStatus.CANCELLED,
            cancelledAt: now,
            cancelReason,
          },
        });
        // Trilha: quem cancelou foi o parceiro, sem usuario local. A
        // auditoria e o que permite responder "quando e por quem" numa
        // contestacao de cliente — e LISTA o que o CAN fez com a conta, o
        // estoque e as comandas, porque e isso que o caixa pergunta depois.
        await tx.auditLog.create({
          data: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            userId: null,
            action: 'channel_order.cancelled_by_partner',
            entity: 'Order',
            entityId: existing.orderId,
            before: { status: 'ACTIVE' },
            after: { status: OrderStatus.CANCELLED },
            metadata: {
              connectionId: connection.id,
              externalId: input.externalId,
              externalStatus,
              effects: cancellationEffects as unknown as Prisma.InputJsonValue,
            },
          },
        });
        /*
         * E A CORRIDA TAMBEM (C3(c) do plano do link publico).
         *
         * A comanda ja parava; a entrega nao. O pedido cancelado no parceiro
         * deixava `DeliveryOrder` preso em PENDING/ASSIGNED contando em
         * `stats.pending` e em `awaitingSettlement` para sempre — e o
         * entregador saindo para um endereco onde ninguem espera mais nada.
         *
         * `cancelledById: null` de proposito: aqui nao ha operador da casa,
         * quem cancelou foi o parceiro. O MOTIVO e obrigatorio e e ele que
         * explica a corrida que sumiu.
         *
         * Corrida ja baixada LANCA: o parceiro dizer "cancelado" depois de a
         * mercadoria ter sido entregue e recebida e uma divergencia que
         * precisa de humano, nao de um update silencioso. Ate 21/08/2026 o
         * lancamento abortava a transacao INTEIRA da pagina — e, com o ack
         * segurado ate o commit, o mesmo evento voltaria a cada polling
         * derrubando todos os outros pedidos da conexao junto. A divergencia
         * continua exigindo humano: ela vira pendencia CRITICAL por pedido,
         * e a pagina segue.
         */
        try {
          await cancelDeliveryWithin(
            tx,
            {
              tenantId: connection.tenantId,
              branchId: connection.branchId,
              orderId: existing.orderId,
            },
            {
              reason: cancelReason,
              cancelledById: null,
            },
          );
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          await raiseTerminalDivergenceIssue(tx, connection, {
            externalId: input.externalId,
            orderId: existing.orderId,
            executionRevision,
            partnerStatus: 'CANCELLED',
            detail: safeErrorMessage(error),
          });
        }
      } else {
        /*
         * CON: A PRODUCAO VIVA FECHA COMO ENTREGUE, junto com o pedido.
         *
         * Ate 11/09/2026 o CON so trocava o `Order.status`: quem fechava
         * comanda e item era o "Entregue ao salao" do passe. Desde que o passe
         * para em PRONTO para pedido do iFood (`pass-release-policy.ts`), o CON
         * e o unico que conclui — e sem este passo a comanda ficava READY para
         * sempre, contando como producao em aberto no `liveSnapshot` dos
         * relatorios e fora do historico do passe, que so lista DELIVERED.
         *
         * TODA a producao viva, e nao so a pronta, como no ramo do CAN: o
         * parceiro concluiu, a comida saiu, e uma comanda que a cozinha nem
         * chegou a marcar pronta nao volta a ser trabalho. `readyAt` fica como
         * esta — o que nunca foi pronto nao ganha carimbo inventado.
         *
         * Estoque NAO e aqui: a varredura do pedido concluido
         * (`channel-order-review`) baixa ON_ITEM_READY e ON_ITEM_DELIVERED pelo
         * carimbo `stockConsumedAt`, que sobrevive a este status.
         */
        await tx.kitchenTicket.updateMany({
          where: {
            orderId: existing.orderId,
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            status: {
              in: [
                KitchenTicketStatus.OPEN,
                KitchenTicketStatus.IN_PREPARATION,
                KitchenTicketStatus.READY,
              ],
            },
          },
          data: { status: KitchenTicketStatus.DELIVERED, deliveredAt: now },
        });
        await tx.orderItem.updateMany({
          where: {
            orderId: existing.orderId,
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            status: {
              in: [
                OrderItemStatus.QUEUED,
                OrderItemStatus.SENT,
                OrderItemStatus.IN_PREPARATION,
                OrderItemStatus.READY,
              ],
            },
          },
          data: { status: OrderItemStatus.DELIVERED, deliveredAt: now },
        });
      }
      updatedSink?.push(existing.orderId);
    } else if (cancellationEffects) {
      // O pedido JA estava cancelado aqui (a casa pediu, via
      // REQUEST_CANCELLATION) e o CAN e o parceiro confirmando: a conta e o
      // estoque sao liquidados agora, com trilha propria — e a tela sai de
      // "cancelamento solicitado" para "cancelado pelo iFood".
      if (cancellationEffects.changed) {
        await tx.auditLog.create({
          data: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            userId: null,
            action: 'channel_order.cancellation_confirmed_by_partner',
            entity: 'Order',
            entityId: existing.orderId,
            before: { status: OrderStatus.CANCELLED },
            after: { status: OrderStatus.CANCELLED },
            metadata: {
              connectionId: connection.id,
              externalId: input.externalId,
              externalStatus,
              effects: cancellationEffects,
            },
          },
        });
      }
      // `order.updated` so quando algo mudou de fato (liquidacao ou o
      // proprio status externo): o evento reentregue nao acorda a tela.
      if (
        cancellationEffects.changed ||
        existing.externalStatus !== externalStatus
      ) {
        updatedSink?.push(existing.orderId);
      }
    }
  }

  // CFM de fora (Gestor de Pedidos, outro sistema): a fila local reflete.
  // Aqui SO se coleta o candidato — a promocao roda pos-commit pelo
  // pipeline do aceite (acceptFromPartner), que confere o DRAFT sozinho e
  // absorve a corrida com o aceite humano em silencio.
  //
  // So o vinculo que JA existia (`existing.orderId`): o pedido que acabou
  // de materializar entra no coletor la em cima, no proprio ponto da
  // materializacao, e por um criterio MAIS LARGO (todo plano que nao aguarda
  // aceite, nao so CFM). Coletar os dois aqui empurraria o mesmo id duas
  // vezes; `promotePartnerConfirmed` deduplica, mas duas fontes para o mesmo
  // fato e a forma como uma das duas envelhece sem ninguem perceber.
  if (
    decision.mayMaterializeOrder &&
    existing.orderId &&
    PARTNER_CONFIRMED_STATUS.has(externalStatus)
  ) {
    partnerConfirmedSink?.push(existing.orderId);
  }

  // DSP no parceiro: a rota local (se houver) marca a saida. `updateMany`
  // condicionado a `dispatchedAt` nulo — idempotente, e sem rota nada e
  // criado: despachar nao inventa entrega que o aceite nao criou.
  if (
    decision.mayMaterializeOrder &&
    existing.orderId &&
    PARTNER_DISPATCHED_STATUS.has(externalStatus)
  ) {
    const marked = await tx.deliveryOrder.updateMany({
      where: {
        orderId: existing.orderId,
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        dispatchedAt: null,
      },
      data: { dispatchedAt: now },
    });
    if (marked.count === 1) updatedSink?.push(existing.orderId);
  }

  // O evento do parceiro e a PROVA que o diario esperava. Sem isto, um
  // ACCEPT_ORDER que voltou 409 (o analista confirmou no Gestor de Pedidos
  // um segundo antes) ficava REJECTED e travava START_PREPARATION e
  // DISPATCH daquele pedido para sempre, com o pedido confirmado de fato.
  await reconcileJournalFromPartnerStatus(
    tx,
    {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      merchantRef,
      externalId: input.externalId,
    },
    externalStatus,
    now,
  );
}

/**
 * O parceiro declarou um estado terminal que o pedido local nao pode mais
 * assumir (ex.: CANCELLED depois de a entrega ter sido baixada e recebida).
 * Nao e erro de sistema: e uma divergencia que precisa de humano (estorno?
 * contestacao?). Uma pendencia por pedido; reentrega do evento so renova
 * `lastSeenAt`.
 */
async function raiseTerminalDivergenceIssue(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: {
    externalId: string;
    orderId: string;
    executionRevision: number;
    partnerStatus: string;
    detail: string;
  },
) {
  const issueKey = `ORDER_TERMINAL_DIVERGENCE:${input.externalId}`;
  const actual = {
    orderId: input.orderId,
    partnerStatus: input.partnerStatus,
    detail: input.detail,
  };
  await tx.integrationReconciliationIssue.upsert({
    where: {
      connectionId_executionRevision_issueKey: {
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        issueKey,
      },
    },
    create: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      executionRevision: input.executionRevision,
      issueKey,
      issueType: 'ORDER_TERMINAL_DIVERGENCE',
      severity: 'CRITICAL',
      entityType: IntegrationEntityType.ORDER,
      externalId: input.externalId,
      localEntityType: 'Order',
      localEntityId: input.orderId,
      expected: { partnerStatus: input.partnerStatus },
      actual,
    },
    update: { lastSeenAt: new Date(), actual },
  });
}

/**
 * Pendencia por PEDIDO, generica: uma por (tipo, pedido externo); reentrega
 * do evento so renova `lastSeenAt` e o `actual`. E a mesma forma de
 * `raiseTerminalDivergenceIssue` e de `ORDER_DETAIL_UNAVAILABLE`, que e o
 * motor de alerta operacional que a Central de Integracoes ja mostra.
 */
async function raiseChannelOrderIssue(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: {
    issueType: string;
    severity: 'CRITICAL' | 'WARNING';
    externalId: string;
    orderId: string | null;
    localEntityType?: string;
    localEntityId?: string | null;
    executionRevision: number;
    expected: Prisma.InputJsonValue;
    actual: Prisma.InputJsonValue;
  },
) {
  const issueKey = `${input.issueType}:${input.externalId}`;
  await tx.integrationReconciliationIssue.upsert({
    where: {
      connectionId_executionRevision_issueKey: {
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        issueKey,
      },
    },
    create: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      executionRevision: input.executionRevision,
      issueKey,
      issueType: input.issueType,
      severity: input.severity,
      entityType: IntegrationEntityType.ORDER,
      externalId: input.externalId,
      localEntityType: input.localEntityType ?? 'Order',
      localEntityId: input.localEntityId ?? input.orderId,
      expected: input.expected,
      actual: input.actual,
    },
    update: { lastSeenAt: new Date(), actual: input.actual },
  });
}

/** O que o CAN do parceiro fez com a conta e o estoque — vai para a auditoria. */
export type PartnerCancellationEffects = {
  bill:
    | { effect: 'NONE' }
    | { effect: 'ALREADY_CANCELLED'; billId: string }
    | { effect: 'CANCELLED'; billId: string; status: string }
    | {
        effect: 'NEEDS_REFUND';
        billId: string;
        status: string;
        paidCents: number;
      };
  stock:
    | { effect: 'NOTHING_TO_RELEASE' }
    | {
        effect: 'RELEASED';
        lines: Array<{
          orderItemId: string;
          ingredientId: string;
          quantity: number;
          movementId: string;
        }>;
        alreadyReleased: string[];
      }
    | { effect: 'PREPARATION_STARTED'; startedItemIds: string[] };
  ticketsCancelled: number;
  /** Algo foi ESCRITO nesta passagem (conta cancelada ou insumo devolvido). */
  changed: boolean;
};

/**
 * LIQUIDA a conta e o estoque de um pedido que o parceiro cancelou.
 *
 * (a) CONTA. A conta do canal nasce `PAYMENT_REQUESTED` (a receber na
 *     porta) e sem pagamento. Com o pedido cancelado ela vira CANCELLED na
 *     mesma transacao — senao fica "a receber" para sempre, contando no
 *     caixa uma venda que nao existe. Conta com pagamento registrado NAO e
 *     cancelada: dinheiro que entrou precisa de estorno, e estorno e decisao
 *     humana — vira pendencia CRITICAL `BILL_NEEDS_REFUND`.
 *
 * (b) ESTOQUE. So volta quando NENHUM item comecou o preparo; pedido em
 *     preparo e desperdicio, nao estoque, e isso fica registrado no
 *     `effects` da auditoria em vez de sumir. Ver `release-order-items.ts`.
 *
 * Idempotente: a conta so transiciona por CAS de status, e a devolucao e
 * protegida pela chave unica do movimento. `changed` diz se ESTA passagem
 * escreveu algo — e o que decide se ha auditoria a gravar.
 */
async function settlePartnerCancellation(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: {
    orderId: string;
    externalId: string;
    executionRevision: number;
    now: Date;
  },
): Promise<PartnerCancellationEffects> {
  const scope = {
    tenantId: connection.tenantId,
    branchId: connection.branchId,
  };
  let changed = false;

  let billEffect: PartnerCancellationEffects['bill'] = { effect: 'NONE' };
  const bill = await tx.bill.findFirst({
    where: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      orderId: input.orderId,
    },
    select: { id: true, status: true, paidCents: true },
  });
  if (bill) {
    const unpaidOpen =
      (bill.status === BillStatus.OPEN ||
        bill.status === BillStatus.PAYMENT_REQUESTED) &&
      bill.paidCents === 0;
    if (bill.status === BillStatus.CANCELLED) {
      billEffect = { effect: 'ALREADY_CANCELLED', billId: bill.id };
    } else if (unpaidOpen) {
      const cancelled = await tx.bill.updateMany({
        where: {
          id: bill.id,
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          status: { in: [BillStatus.OPEN, BillStatus.PAYMENT_REQUESTED] },
          paidCents: 0,
        },
        data: {
          status: BillStatus.CANCELLED,
          closedAt: input.now,
          closedBy: null,
        },
      });
      if (cancelled.count === 1) {
        changed = true;
        billEffect = {
          effect: 'CANCELLED',
          billId: bill.id,
          status: bill.status,
        };
      } else {
        // Perdeu a corrida para um pagamento que entrou agora: cai no caso
        // de estorno na proxima passagem (o evento continua reentregue ate o
        // commit; aqui so nao se finge que cancelou).
        billEffect = {
          effect: 'NEEDS_REFUND',
          billId: bill.id,
          status: bill.status,
          paidCents: bill.paidCents,
        };
      }
    } else {
      billEffect = {
        effect: 'NEEDS_REFUND',
        billId: bill.id,
        status: bill.status,
        paidCents: bill.paidCents,
      };
    }
    if (billEffect.effect === 'NEEDS_REFUND') {
      await raiseChannelOrderIssue(tx, connection, {
        issueType: 'BILL_NEEDS_REFUND',
        severity: 'CRITICAL',
        externalId: input.externalId,
        orderId: input.orderId,
        localEntityType: 'Bill',
        localEntityId: bill.id,
        executionRevision: input.executionRevision,
        expected: { billStatus: BillStatus.CANCELLED, paidCents: 0 },
        actual: {
          orderId: input.orderId,
          billStatus: bill.status,
          paidCents: bill.paidCents,
          detail:
            'Pedido cancelado no parceiro com pagamento registrado na conta; ' +
            'estorno e decisao humana.',
        },
      });
    }
  }

  const items = await tx.orderItem.findMany({
    where: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      orderId: input.orderId,
    },
    select: { id: true },
  });
  const release = await releaseOrderItemsWithin(
    tx,
    { ...scope, orderId: input.orderId },
    items.map((item) => item.id),
    'Devolucao ao estoque: pedido cancelado no canal pelo parceiro.',
  );
  let stockEffect: PartnerCancellationEffects['stock'];
  if (release.outcome === 'RELEASED') {
    if (release.lines.length > 0) changed = true;
    stockEffect = {
      effect: 'RELEASED',
      lines: release.lines,
      alreadyReleased: release.alreadyReleased,
    };
  } else if (release.outcome === 'PREPARATION_STARTED') {
    stockEffect = {
      effect: 'PREPARATION_STARTED',
      startedItemIds: release.startedItemIds,
    };
  } else {
    stockEffect = { effect: 'NOTHING_TO_RELEASE' };
  }

  return { bill: billEffect, stock: stockEffect, ticketsCancelled: 0, changed };
}

export async function raiseProductMappingIssues(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: {
    externalOrderId: string;
    missing: MissingProductMapping[];
    executionRevision: number;
  },
) {
  for (const item of input.missing) {
    const externalId = item.externalRef ?? `sem-referencia:${item.name}`;
    // A chave e do PRODUTO, sem o pedido: dez pedidos com o mesmo item sem
    // mapeamento devem abrir UMA pendencia, nao dez. O pedido que revelou a
    // falta fica no corpo, como evidencia.
    const issueKey = `PRODUCT_MAPPING_MISSING:${externalId}`;
    await tx.integrationReconciliationIssue.upsert({
      where: {
        connectionId_executionRevision_issueKey: {
          connectionId: connection.id,
          executionRevision: input.executionRevision,
          issueKey,
        },
      },
      create: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        issueKey,
        issueType: 'MAPPING_MISSING',
        severity: 'WARNING',
        entityType: IntegrationEntityType.PRODUCT,
        externalId,
        expected: {
          productName: item.name,
          // Sem referencia externa o parceiro nao expos SKU no item; mapear
          // por nome e fragil e precisa ser decisao humana consciente.
          mappableByReference: Boolean(item.externalRef),
        },
        actual: {
          externalOrderId: input.externalOrderId,
          quantity: item.quantity,
        },
      },
      update: {
        lastSeenAt: new Date(),
        actual: {
          externalOrderId: input.externalOrderId,
          quantity: item.quantity,
        },
      },
    });
    // PEDIDO RETIDO DE NOVO REABRE A PENDENCIA (25/09/2026). Vincular o item
    // resolve a pendencia; desfazer o vinculo nao a reabre. Sem isto, o
    // proximo pedido com o item fica retido, mas a pendencia continua
    // RESOLVED: some da lista de retidos da tela de preparo e do alerta da
    // central, e o iFood cancela em 8 minutos sem ninguem ver. Esta funcao so
    // roda com o pedido retido (MAPPING_REQUIRED), entao reabrir e o estado
    // verdadeiro, inclusive para IGNORED. ACKNOWLEDGED fica como esta: ja e
    // pendencia viva, e quem reconheceu nao perde a marca.
    await tx.integrationReconciliationIssue.updateMany({
      where: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        issueKey,
        status: {
          in: [
            IntegrationReconciliationStatus.RESOLVED,
            IntegrationReconciliationStatus.IGNORED,
          ],
        },
      },
      data: {
        status: IntegrationReconciliationStatus.OPEN,
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
      },
    });
  }
}

/**
 * Pendencia do pedido do parceiro que NAO virou venda porque a GRAVACAO falhou
 * (erro de banco, regra violada), e nao por falta de vinculo ou de conta.
 */
export const CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE =
  'CHANNEL_ORDER_MATERIALIZATION_FAILED';

/**
 * Canal proprio: "este pedido do parceiro nao virou venda por erro" e o que
 * quem investiga um pedido sumido procura, separado do ruido de parceiro.
 */
const channelOrderMaterializationLogger = new Logger(
  'ChannelOrderMaterialization',
);

/**
 * `writeChannelOrder` ISOLADO: a falha de UM pedido nao derruba o lote.
 *
 * ===== O QUE ACONTECIA ATE 16/11/2026 (H-1) =====
 *
 * Todo pedido da pagina e gravado na MESMA transacao da sincronizacao. Um
 * erro de banco em um deles (o pedido de salao do iFood violava
 * `Bill_origin_check`) abortava a transacao inteira: a corrida ficava FAILED,
 * o evento nunca recebia ack, voltava no polling seguinte e falhava de novo a
 * cada ~32 s — e os pedidos SEGUINTES do mesmo merchant nao viravam venda,
 * porque viajavam no mesmo lote condenado. O log nao tinha uma linha: a falha
 * so existia na `IntegrationSyncRun`.
 *
 * ===== O QUE ACONTECE AGORA =====
 *
 * Cada pedido grava dentro de um SAVEPOINT. Se a gravacao falha, o banco volta
 * ao ponto anterior A ESTE pedido (nada dele fica pela metade: sem pedido sem
 * itens, sem comanda orfa, sem conta sem pedido), o erro vai para o log e para
 * uma pendencia CRITICAL na Central de Integracoes, e o lote segue. O vinculo
 * do pedido continua sendo gravado SEM `orderId` pelo chamador, entao a
 * segunda passada (`materializePendingLinks`) tenta de novo no proximo ciclo —
 * o mesmo resgate do pedido retido por falta de produto. Quando ele enfim
 * vira venda, a pendencia fecha sozinha: uma vigia que so acende acaba
 * desligada na marra por quem opera.
 *
 * Se nem o retorno ao SAVEPOINT funciona, a transacao inteira morreu (prazo,
 * conexao perdida): nao ha pedido a isolar, e o erro ORIGINAL sobe como antes.
 *
 * @returns o id do pedido criado, ou null quando a gravacao falhou.
 */
async function writeChannelOrderIsolated(
  tx: Prisma.TransactionClient,
  connection: Parameters<typeof writeChannelOrder>[1],
  input: Parameters<typeof writeChannelOrder>[2],
): Promise<string | null> {
  await tx.$executeRaw`SAVEPOINT channel_order_materialization`;
  let orderId: string;
  try {
    orderId = await writeChannelOrder(tx, connection, input);
  } catch (error) {
    try {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT channel_order_materialization`;
      await tx.$executeRaw`RELEASE SAVEPOINT channel_order_materialization`;
    } catch {
      throw error;
    }
    const code = errorCode(error);
    // Uma linha so: a mensagem do Prisma traz quebras de linha e o painel de
    // log quebraria o registro em varios.
    const message = safeErrorMessage(error).replace(/\s+/g, ' ').trim();
    channelOrderMaterializationLogger.error(
      `Pedido de canal nao virou venda: tenant=${connection.tenantId} ` +
        `conexao=${connection.id} pedido_externo=${input.externalId} ` +
        `canal=${input.plan.order.channel} codigo=${code} erro=${message}`,
    );
    await raiseChannelOrderIssue(tx, connection, {
      issueType: CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE,
      // Ha um cliente esperando comida que a cozinha daqui nao recebeu.
      severity: 'CRITICAL',
      externalId: input.externalId,
      orderId: null,
      localEntityId: null,
      executionRevision: input.executionRevision,
      expected: { materialized: true },
      actual: {
        reason: CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE,
        channel: input.plan.order.channel,
        errorCode: code,
        errorMessage: message,
        failedAt: new Date().toISOString(),
      },
    });
    return null;
  }
  await tx.$executeRaw`RELEASE SAVEPOINT channel_order_materialization`;
  await tx.integrationReconciliationIssue.updateMany({
    where: {
      tenantId: connection.tenantId,
      connectionId: connection.id,
      issueKey: `${CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE}:${input.externalId}`,
      status: {
        in: [
          IntegrationReconciliationStatus.OPEN,
          IntegrationReconciliationStatus.ACKNOWLEDGED,
        ],
      },
    },
    data: {
      status: IntegrationReconciliationStatus.RESOLVED,
      resolvedAt: new Date(),
      resolutionNote: 'O pedido virou venda numa sincronizacao seguinte.',
    },
  });
  return orderId;
}

/**
 * Grava o pedido canonico e os efeitos que a matriz de autoridade concede.
 *
 * Cada efeito e verificado separadamente porque a posse e granular: um
 * restaurante pode querer o pedido visivel na cozinha sem que o Restaurant OS
 * assuma o faturamento, que continua no marketplace.
 */
async function writeChannelOrder(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  input: {
    plan: MaterializationPlan;
    decision: AuthorityDecision;
    fiscalSnapshot?: unknown;
    externalId: string;
    merchantRef: string;
    /** Revisao de execucao do run — a chave da pendencia de reconciliacao. */
    executionRevision: number;
    /** Origem da venda. Ausente = `IFOOD`, o valor historico. */
    origin?: OrderOrigin;
    /**
     * Momento de COMECAR o preparo (pedido agendado). No futuro => a comanda
     * NAO abre agora: o tick de channel-scheduled-orders abre na hora certa.
     * Null/passado => comportamento imediato de sempre.
     */
    preparationStartAt?: Date | null;
    /**
     * Agendamento do payload (`extractChannelSchedule`). O vinculo so recebe
     * o `orderId` DEPOIS desta funcao, entao a comanda que nasce aqui le o
     * agendado daqui, pela mesma regra do vinculo
     * (`kitchen/ready-clock-context.ts#channelScheduledDeadlineAt`).
     */
    schedule?: ChannelScheduleFacts | null;
  },
) {
  const { plan, decision } = input;
  /*
   * ===== O PEDIDO QUE NASCE JA CONCLUIDO (INT-IFOOD-002) =====
   *
   * TERCEIRO caso, ao lado de "aguarda aceite" e "nasce confirmado". Com
   * PLC+CFM+CON na mesma pagina de eventos o `pull` deduplica com "o ultimo
   * evento vence", o detalhe chega CON e o `STATUS_MAP` o materializa
   * DELIVERED — um pedido que o cliente ja comeu.
   *
   * `plan.awaitingAcceptance` era o UNICO portao antes de abrir a comanda, e
   * CON nao aguarda aceite: a cozinha recebia um KitchenTicket
   * IN_PREPARATION de um prato entregue e produzia o insumo pela SEGUNDA vez.
   * Ler tambem `plan.order.status` fecha isso sem lista paralela nenhuma — o
   * status ja vem do mesmo `STATUS_MAP`.
   */
  const bornConcluded = plan.order.status === OrderStatus.DELIVERED;
  // A estacao vem do PRODUTO local, nao do parceiro: e o cardapio daqui que
  // sabe se um item sai da cozinha ou do bar. Uma leitura so para todos os
  // produtos do pedido.
  const [products, regionalization, defaultStation] = await Promise.all([
    tx.product.findMany({
      where: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        id: { in: [...new Set(plan.items.map((item) => item.productId))] },
      },
      // `name` entra junto com a estacao (mesma leitura, uma coluna a mais)
      // porque `BillItem.nameSnapshot` e SNAPSHOT: renomear o produto no cardapio
      // nao pode reescrever o que a conta de ontem dizia que foi vendido.
      select: {
        id: true,
        kitchenStationId: true,
        name: true,
        type: true,
        kitchenStation: { select: { isActive: true, name: true } },
      },
    }),
    readBranchRegionalization(tx, {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
    }),
    findDefaultStation(tx, {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
    }),
  ]);
  /*
   * O PEDIDO NUNCA E RECUSADO: ITEM SEM PRACA VAI PARA A PADRAO E A COMANDA ABRE.
   *
   * Ate 04/11/2026 o item sem praca entrava sem comanda e a cozinha nao ficava
   * sabendo. A regra mora em `channelStationRoute`.
   *
   * ONDE A MATRIZ NEGA COMANDA (espelho puro, PDV externo) o item segue com a
   * praca do cadastro, como sempre foi: a padrao existe para a cozinha DAQUI
   * receber o pedido, e aqui nenhuma comanda vai abrir. Dar praca ao item tiraria
   * o pedido do ramo "sem etapa de preparo" de `channel-order-progress`, e o
   * `startPreparation` nunca sairia.
   */
  const routeByProduct = new Map(
    decision.mayCreateKitchenTickets
      ? products.map((product) => [
          product.id,
          channelStationRoute(product, defaultStation),
        ])
      : [],
  );
  const stationByProduct = new Map(
    products.map((product) => {
      const route = routeByProduct.get(product.id);
      return [product.id, route ? route.stationId : product.kitchenStationId];
    }),
  );
  const nameByProduct = new Map(
    products.map((product) => [product.id, product.name]),
  );

  const order = await tx.order.create({
    data: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      brandId: connection.brandId ?? null,
      channel: plan.order.channel,
      // Origem COMERCIAL, separada da forma de atendimento. `originRef` guarda
      // o identificador do parceiro: e por ele que se casa este pedido com o
      // painel do iFood quando houver divergencia.
      origin: input.origin ?? OrderOrigin.IFOOD,
      originRef: input.externalId,
      code: plan.order.code,
      customerName: plan.order.customerName,
      customerPhone: plan.order.customerPhone,
      status: plan.order.status,
      subtotalCents: plan.order.subtotalCents,
      totalCents: plan.order.totalCents,
      // Autoria da integracao, nao de um operador. Atribuir a uma pessoa faria
      // a auditoria apontar alguem que nunca tocou neste pedido.
      createdBy: `integration:${connection.id}`,
      sentAt: new Date(),
      // Endereco e condicao de pagamento vao para a nota do pedido porque
      // `Order` nao tem onde guarda-los, e `DeliveryOrder` exige coordenada
      // nao-nula — que o parceiro nem sempre manda. Sem isto, um pedido de
      // entrega chegaria sem dizer PARA ONDE, e a informacao existia no
      // payload.
      fulfillmentNote: buildChannelFulfillmentNote(plan, regionalization),
    },
    select: { id: true },
  });

  // Itens criados SEPARADAMENTE, e nao aninhados no pedido.
  //
  // `OrderItem` referencia produto e pedido por chave COMPOSTA
  // (tenantId, branchId, ...). Num create aninhado o Prisma monta o input sem
  // os escalares de relacao e recusa `productId` ao lado de `tenantId`, o que
  // derrubava a materializacao inteira com "Invalid tx.order.create()". Criar
  // um a um usa o input irrestrito, onde as chaves compostas sao explicitas.
  const createdItems: Array<{ id: string; kitchenStationId: string | null }> =
    [];
  const billLines: ChannelBillLine[] = [];
  for (const item of plan.items) {
    const created = await tx.orderItem.create({
      data: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        orderId: order.id,
        productId: item.productId,
        kitchenStationId: stationByProduct.get(item.productId) ?? null,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        status: item.status,
        notes: item.notes,
        sentAt: new Date(),
      },
      select: { id: true, kitchenStationId: true },
    });
    createdItems.push(created);
    billLines.push({
      orderItemId: created.id,
      // O produto veio do mapeamento, entao o nome existe; o fallback cobre a
      // corrida em que alguem apagou o produto entre a leitura e agora — uma
      // linha sem nome quebraria a conta inteira por causa de um rotulo.
      nameSnapshot: nameByProduct.get(item.productId) ?? 'Item do canal',
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
    });
  }

  // A pendencia nasce na CHEGADA, inclusive do pedido que ainda aguarda aceite:
  // quem vai decidir o aceite ja pode saber para onde a comanda vai. Pedido que
  // nasceu concluido nao abre comanda, entao nao ha o que registrar.
  if (!bornConcluded) {
    await raiseChannelStationIssue(tx, connection, {
      externalId: input.externalId,
      orderId: order.id,
      executionRevision: input.executionRevision,
      detours: products.flatMap((product) => {
        const route = routeByProduct.get(product.id);
        const detour = route
          ? channelStationDetour(product, route, defaultStation)
          : null;
        return detour ? [detour] : [];
      }),
    });
  }

  // Comanda e confirmacao sao consequencia do ACEITE, nao da chegada. Enquanto
  // o pedido aguarda decisao, abrir comanda mandaria a cozinha produzir algo
  // que o restaurante ainda pode recusar, e confirmar no parceiro assumiria o
  // compromisso sem ninguem ter olhado.
  if (plan.awaitingAcceptance) return order.id;

  // Agendado confirmado: a venda existe, o compromisso existe — a COZINHA
  // ainda nao. Abrir comanda agora faria o prato ficar pronto horas antes da
  // janela prometida; quem abre e o tick do scheduler na hora certa. O
  // comando de confirmacao (abaixo) segue normal: confirmar cedo e correto,
  // preparar cedo nao.
  const deferKitchen = preparationStartsInFuture(
    input.preparationStartAt ?? null,
  );

  // A CONTA — o consumidor que faltava para `mayCreateBilling`.
  //
  // Sem a concessao nada muda: `MIRROR_ONLY` continua espelho e o faturamento
  // segue no marketplace. Com ela, a venda do canal deixa de ser a unica que
  // nao vira conta — e, mais concreto que o relatorio, a entrega desse pedido
  // deixa de ser irrecebivel na porta (`DeliveryService.completeDelivery`
  // recusa a baixa quando o pedido nao tem conta vinculada).
  //
  // A comanda tem `deferKitchen` porque preparar cedo estraga comida; a conta
  // NAO tem, e de proposito: o compromisso financeiro do agendado nasce com o
  // aceite, e adiar a conta junto com a cozinha tiraria do fechamento do dia
  // uma venda que ja e certa.
  if (decision.mayCreateBilling) {
    await openChannelBillWithin(tx, connection, {
      orderId: order.id,
      channel: plan.order.channel,
      prepaid: channelOrderPrepaid(plan.delivery.pendingCents),
      ifoodSource: {
        connectionId: connection.id,
        externalId: input.externalId,
        merchantRef: input.merchantRef,
        snapshot: input.fiscalSnapshot,
      },
      plan: planChannelBill({
        items: billLines,
        deliveryFeeCents: plan.delivery.feeCents,
        orderTotalCents: plan.order.totalCents,
      }),
    });
  }

  if (decision.mayCreateKitchenTickets && !deferKitchen && !bornConcluded) {
    // Quem saiu sem desvio agora fecha a pendencia velha do proprio produto.
    await settleChannelStationIssues(
      tx,
      {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
      },
      {
        clearedProductIds: products
          .filter((product) => {
            const route = routeByProduct.get(product.id);
            return (
              route && !channelStationDetour(product, route, defaultStation)
            );
          })
          .map((product) => product.id),
      },
    );
    // Uma comanda POR ESTACAO, como no envio manual: comanda pertence a uma
    // estacao, e juntar bar e cozinha num ticket so faria o item aparecer na
    // tela errada. Item sem estacao nao gera comanda: e servico, ou a filial
    // nao tem nenhuma praca ativa (ver a pendencia logo acima).
    const byStation = new Map<string, string[]>();
    for (const item of createdItems) {
      if (!item.kitchenStationId) continue;
      const list = byStation.get(item.kitchenStationId) ?? [];
      list.push(item.id);
      byStation.set(item.kitchenStationId, list);
    }

    // PRONTO PELO TEMPO: um instante so para o lote, e o relogio congelado
    // em cada comanda. O agendado vem do payload (`input.schedule`), porque
    // o vinculo ainda nao aponta para este pedido nesta transacao.
    const startedAt = new Date();
    const clocks = await readyClockForNewTickets(
      tx,
      { tenantId: connection.tenantId, branchId: connection.branchId },
      order.id,
      [...byStation].map(([kitchenStationId, orderItemIds]) => ({
        kitchenStationId,
        orderItemIds,
      })),
      startedAt,
      { channelSchedule: input.schedule ?? null },
    );

    for (const [kitchenStationId, orderItemIds] of byStation) {
      const ticket = await tx.kitchenTicket.create({
        data: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          orderId: order.id,
          kitchenStationId,
          // Ja em preparo: o parceiro so entrega o pedido depois de confirmado,
          // entao nascer OPEN faria a cozinha ver um item "novo" que na verdade
          // ja esta rodando contra o prazo do marketplace.
          status: KitchenTicketStatus.IN_PREPARATION,
          startedAt,
          ...readyClockColumns(clocks.get(kitchenStationId)),
        },
        select: { id: true },
      });
      for (const orderItemId of orderItemIds) {
        await tx.kitchenTicketItem.create({
          data: { kitchenTicketId: ticket.id, orderItemId },
        });
      }
    }
  }

  // CONFIRMACAO no parceiro — registrada como JA FEITA, sem enviar nada.
  //
  // Este ponto so e alcancado por pedido que NAO aguarda aceite (o `return`
  // acima cuida do PLACED): ele nasceu CFM/RTP/DSP/CON no parceiro, ou seja,
  // alguem ja confirmou la (Gestor de Pedidos, analista da homologacao,
  // nosso POST anterior). Ate 22/08/2026 o diario enfileirava um ACCEPT_ORDER
  // de verdade aqui e o drain mandava um segundo POST /confirm — o sandbox
  // tolera, producao responde 409. A linha SUCCEEDED existe pelo mesmo motivo
  // de sempre: as varreduras de preparo/despacho exigem o aceite no diario
  // antes de seguir, e o aceite humano/automatico desiste em `status !==
  // DRAFT`. Gravada na MESMA transacao que criou o pedido, como antes.
  if (decision.mayCommandProvider) {
    const idempotencyKey = deriveCommandIdempotencyKey({
      connectionId: connection.id,
      merchantRef: input.merchantRef,
      externalId: input.externalId,
      type: ProviderCommandType.ACCEPT_ORDER,
    });
    await tx.providerCommandJournal.upsert({
      where: {
        connectionId_idempotencyKey: {
          connectionId: connection.id,
          idempotencyKey,
        },
      },
      create: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        merchantRef: input.merchantRef,
        externalId: input.externalId,
        type: ProviderCommandType.ACCEPT_ORDER,
        idempotencyKey,
        requestedBy: 'materializacao-de-canal',
        status: ProviderCommandStatus.SUCCEEDED,
        providerRef: 'partner-confirmed-before-materialization',
        respondedAt: new Date(),
      },
      // Ja existe: nao reabre. Reenfileirar confirmaria de novo um pedido que
      // o parceiro ja aceitou.
      update: {},
    });
  }

  /*
   * ===== O DINHEIRO DO PEDIDO QUE NASCEU CONCLUIDO =====
   *
   * O que o codigo resolve sozinho: nao abre comanda (acima) e, pela varredura
   * de recuperacao, deixa a baixa de ESTOQUE acontecer — o insumo saiu de
   * verdade, e nao baixa-lo faz o inventario fechar errado todo mes, longe da
   * causa. O estoque continua sob a MESMA autoridade de sempre
   * (`mayApplyStockEffects`): nada de poder novo, so o fim de uma exclusao por
   * status.
   *
   * O que o codigo NAO faz sozinho: mexer no dinheiro. A conta ja nasceu
   * acima, e num pedido "a receber" ela nasce PAYMENT_REQUESTED esperando uma
   * baixa na porta que nunca vai existir — ninguem entrega um pedido ja
   * entregue. Fecha-la aqui seria dar por recebido um valor que talvez o
   * marketplace nunca repasse, e liquidar dinheiro sem humano e a decisao mais
   * cara que este arquivo poderia tomar sozinho. Por isso a saida e uma
   * PENDENCIA por pedido, no mesmo motor de alerta que a Central de
   * Integracoes ja mostra, com a severidade dizendo se ha valor em risco.
   */
  if (bornConcluded) {
    const prepaid = channelOrderPrepaid(plan.delivery.pendingCents);
    await raiseChannelOrderIssue(tx, connection, {
      issueType: CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
      // Pre-pago, o marketplace ja recebeu do cliente e a conta nasceu PAID: a
      // pendencia e para CONFERIR. A receber (ou sem informacao de pagamento)
      // ha dinheiro que ninguem vai buscar na porta.
      severity: prepaid === true ? 'WARNING' : 'CRITICAL',
      externalId: input.externalId,
      orderId: order.id,
      executionRevision: input.executionRevision,
      expected: { kitchenTickets: false, humanReview: true },
      actual: {
        reason: CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
        localStatus: plan.order.status,
        prepaid,
        totalCents: plan.order.totalCents,
        billOpened: decision.mayCreateBilling,
      },
    });
  }

  return order.id;
}

async function materializeFiscalRecords(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  records: MaterializedRecord[],
  adapterVersion: number,
  executionRevision: number,
  authoritativeSnapshot: boolean,
) {
  for (const entry of records) {
    if (entry.record.entityType !== 'FISCAL_DOCUMENT') continue;
    if (entry.record.operation === 'DELETE') {
      await tx.fiscalDocumentMirror.deleteMany({
        where: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          externalId: entry.record.externalId,
        },
      });
      continue;
    }
    await upsertFiscalMirror(
      tx,
      connection,
      entry.record,
      entry.checksum,
      adapterVersion,
      executionRevision,
      authoritativeSnapshot,
    );
  }
}

async function upsertFiscalMirror(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  record: CanonicalRecord,
  sourceChecksum: string,
  adapterVersion: number,
  executionRevision: number,
  authoritativeSnapshot: boolean,
) {
  const payload = record.payload;
  const accessKey =
    typeof payload.accessKey === 'string' ? payload.accessKey : null;
  const accessKeyHash = accessKey
    ? canonicalChecksum(accessKey)
    : nullableString(payload.accessKeyHash);
  const accessKeyMasked = accessKey
    ? maskFiscalAccessKey(accessKey)
    : nullableString(payload.accessKeyMasked);
  const sourceUpdatedAt = dateOrNull(record.sourceUpdatedAt);
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal:${connection.id}:${record.externalId}`}, 0)) IS NULL AS "locked"`,
  );
  const existing = await tx.fiscalDocumentMirror.findUnique({
    where: {
      connectionId_externalId: {
        connectionId: connection.id,
        externalId: record.externalId,
      },
      // Filtro extra alem da chave: o espelho fiscal de outro tenant nunca e
      // alcancavel, mesmo que a conexao venha de uma leitura refatorada.
      tenantId: connection.tenantId,
    },
    select: {
      id: true,
      adapterVersion: true,
      executionRevision: true,
      sourceUpdatedAt: true,
      sourceChecksum: true,
    },
  });
  if (
    existing &&
    !incomingFiscalVersionWins(
      existing.sourceUpdatedAt,
      existing.sourceChecksum,
      sourceUpdatedAt,
      sourceChecksum,
      existing.adapterVersion,
      adapterVersion,
      existing.executionRevision,
      executionRevision,
      authoritativeSnapshot,
    )
  ) {
    return;
  }
  const data = {
    adapterVersion,
    executionRevision,
    reference: record.reference,
    type: fiscalType(payload.type),
    status: fiscalStatus(payload.status),
    environment: stringOr(payload.environment, 'fixture'),
    accessKeyHash,
    accessKeyMasked,
    series: nullableString(payload.series),
    number: nullableString(payload.number),
    totalCents: safeInteger(payload.totalCents),
    issuedAt: dateOrNull(payload.issuedAt),
    cancelledAt: dateOrNull(payload.cancelledAt),
    sourceUpdatedAt,
    sourceChecksum,
    lastSyncedAt: new Date(),
  };
  if (existing) {
    await tx.fiscalDocumentMirror.update({
      where: { id: existing.id, tenantId: connection.tenantId },
      data,
    });
  } else {
    await tx.fiscalDocumentMirror.create({
      data: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        externalId: record.externalId,
        ...data,
      },
    });
  }
}

export function incomingFiscalVersionWins(
  existingUpdatedAt: Date | null,
  existingChecksum: string,
  incomingUpdatedAt: Date | null,
  incomingChecksum: string,
  existingAdapterVersion = 1,
  incomingAdapterVersion = 1,
  existingExecutionRevision = 1,
  incomingExecutionRevision = 1,
  authoritativeSnapshot = false,
) {
  if (incomingExecutionRevision !== existingExecutionRevision) {
    // The caller holds the connection row and proved that the incoming
    // revision is current. A new source/configuration always replaces the
    // prior projection, including deliberate rollback to an older adapter.
    return true;
  }
  if (incomingAdapterVersion !== existingAdapterVersion) {
    // executeClaimed already proved that the incoming version is the current
    // connection contract. Replacing here also permits a controlled rollback.
    return true;
  }
  if (authoritativeSnapshot) return true;
  const existingTime = existingUpdatedAt?.getTime() ?? 0;
  const incomingTime = incomingUpdatedAt?.getTime() ?? 0;
  if (incomingTime !== existingTime) return incomingTime > existingTime;
  if (!existingUpdatedAt && !incomingUpdatedAt) return true;
  return incomingChecksum > existingChecksum;
}

export async function assertRunOwned(
  tx: Prisma.TransactionClient,
  runId: string,
  leaseToken: string,
) {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      leaseToken: string | null;
      leaseUntil: Date | null;
      pagesProcessed: number;
      sourceExhausted: boolean;
      watermarkAfter: Date | null;
    }>
  >(
    Prisma.sql`SELECT "status"::text AS "status", "leaseToken", "leaseUntil", "pagesProcessed", "sourceExhausted", "watermarkAfter" FROM "IntegrationSyncRun" WHERE "id" = ${runId} FOR UPDATE`,
  );
  const run = rows[0];
  if (
    run?.status !== IntegrationSyncRunStatus.RUNNING ||
    run.leaseToken !== leaseToken ||
    !run.leaseUntil ||
    run.leaseUntil <= new Date()
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_SYNC_FENCED',
      'A sincronizacao perdeu seu lease e nao pode mais gravar.',
    );
  }
  return run;
}

async function lockConnectionRow(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
) {
  return tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "IntegrationConnection"
    WHERE "id" = ${connection.id}
      AND "tenantId" = ${connection.tenantId}
      AND "branchId" = ${connection.branchId}
    FOR UPDATE
  `);
}

/**
 * ===== A LOJA AUTORIZOU O APP: CONFIRMADO PELA PRIMEIRA LEITURA (26/09/2026) =====
 *
 * Sem o modulo Merchant, o app de producao nao lista a loja; o grant entra
 * com a dispensa da sonda (`merchantProbeWaiverAt`) e a posse fica atestada
 * por evidencia humana. A unica prova que o PARCEIRO da e esta: o
 * `GET events:polling` da loja respondeu 200 ou 204 — um 403 teria derrubado
 * o run antes de chegar aqui (IFOOD_MERCHANT_NOT_AUTHORIZED, DEGRADED).
 *
 * Gravado UMA vez por conexao (o `where` exige null, entao repetir e no-op) e
 * so sob grant vivo com dispensa desta revisao; conexao sem dispensa nunca
 * ganha a coluna, porque a posse dela veio da lista de merchants.
 */
async function confirmMerchantAuthorizationWithin(
  tx: Prisma.TransactionClient,
  connection: IntegrationConnection,
  run: Pick<IntegrationSyncRun, 'stream' | 'executionRevision'>,
  now: Date,
) {
  if (
    connection.provider !== 'ifood' ||
    run.stream !== 'orders' ||
    connection.merchantAuthorizationConfirmedAt !== null
  )
    return;
  const waived = await tx.integrationProductionGrant.findFirst({
    where: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      provider: 'ifood',
      executionRevision: run.executionRevision,
      module: 'ORDERS',
      revokedAt: null,
      expiresAt: { gt: now },
      merchantProbeWaiverAt: { not: null },
    },
    select: { id: true },
  });
  if (!waived) return;
  await tx.integrationConnection.updateMany({
    where: {
      id: connection.id,
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      executionRevision: run.executionRevision,
      merchantAuthorizationConfirmedAt: null,
    },
    data: { merchantAuthorizationConfirmedAt: now },
  });
}

async function assertConnectionRevision(
  tx: Prisma.TransactionClient,
  connection: {
    id: string;
    tenantId: string;
    branchId: string;
    brandId?: string | null;
  },
  adapterVersion: number,
  executionRevision: number,
  webhookSecretRevision?: number,
) {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    }>
  >(
    Prisma.sql`
      SELECT "status"::text AS "status", "adapterVersion", "executionRevision", "webhookSecretRevision"
      FROM "IntegrationConnection"
      WHERE "id" = ${connection.id}
        AND "tenantId" = ${connection.tenantId}
        AND "branchId" = ${connection.branchId}
      FOR UPDATE
    `,
  );
  const current = rows[0];
  if (!current) {
    throw new IntegrationAdapterError(
      'INTEGRATION_CONNECTION_NOT_FOUND',
      'A conexao deixou de existir antes da persistencia.',
    );
  }
  assertConnectionActiveForExecution(
    current.status as IntegrationConnectionStatus,
  );
  if (
    current.adapterVersion !== adapterVersion ||
    current.executionRevision !== executionRevision
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_CONNECTION_REVISION_MISMATCH',
      'A versao, configuracao ou credencial mudou durante a execucao.',
    );
  }
  if (
    webhookSecretRevision !== undefined &&
    current.webhookSecretRevision !== webhookSecretRevision
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
      'O segredo do webhook mudou durante o processamento.',
    );
  }
}

function isConnectionActive(status: IntegrationConnectionStatus) {
  // Delegado ao kill switch: "conexao viva" tem UMA definicao no sistema
  // (integration-kill-switch.ts), compartilhada com o webhook e o drain.
  return isConnectionLive(status);
}

function assertConnectionActiveForRequest(status: IntegrationConnectionStatus) {
  if (!isConnectionActive(status)) {
    throw new ConflictException({
      code: 'INTEGRATION_CONNECTION_INACTIVE',
      message: 'A integracao precisa estar ativa antes desta operacao.',
    });
  }
}

function assertConnectionActiveForExecution(
  status: IntegrationConnectionStatus,
) {
  if (!isConnectionActive(status)) {
    throw new IntegrationAdapterError(
      'INTEGRATION_CONNECTION_INACTIVE',
      'A conexao foi pausada, desconectada ou ainda nao foi ativada.',
    );
  }
}

function fiscalType(value: unknown) {
  return value === 'NFE' ? FiscalDocumentType.NFE : FiscalDocumentType.NFCE;
}

function fiscalStatus(value: unknown) {
  return Object.values(FiscalDocumentStatus).includes(
    value as FiscalDocumentStatus,
  )
    ? (value as FiscalDocumentStatus)
    : FiscalDocumentStatus.UNKNOWN;
}

function checksum(value: unknown) {
  return canonicalChecksum(value);
}

function normalizeStream(value: string) {
  const stream = value.trim();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(stream)) {
    throw new BadRequestException('Stream de integracao invalido.');
  }
  return stream;
}

function assertAdapterStream(adapter: IntegrationAdapter, stream: string) {
  adapterStreamContract(adapter, stream);
}

function adapterStreamContract(adapter: IntegrationAdapter, stream: string) {
  const contract = adapter.streamContracts.find(
    (candidate) => candidate.stream === stream,
  );
  if (contract) return contract;
  throw new BadRequestException({
    code: 'INTEGRATION_STREAM_UNSUPPORTED',
    message: `Stream ${stream} nao suportado por ${adapter.provider}.`,
    supportedStreams: [...adapter.streams],
  });
}

function normalizeReplayReason(value: string) {
  const reason = value.trim();
  if (reason.length < 12 || reason.length > 500) {
    throw new BadRequestException(
      'Informe uma justificativa de replay entre 12 e 500 caracteres.',
    );
  }
  return reason;
}

function safeErrorMessage(error: unknown) {
  const message =
    error instanceof Error ? error.message : 'Falha inesperada na integracao.';
  return message.slice(0, 500);
}

function dateOrNull(value: unknown) {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function nullableString(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function stringOr(value: unknown, fallback: string) {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function safeInteger(value: unknown) {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : null;
}
