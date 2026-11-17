import { ForbiddenException, Logger } from '@nestjs/common';
import { captureIfoodFiscalSnapshot } from './adapters/ifood-fiscal-snapshot';
import { ifoodOrderFixture } from '../fiscal/emission/testing/ifood-order.fixture';
import {
  BillStatus,
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  PaymentMethod,
  TenantLifecycleStatus,
} from '@prisma/client';
import {
  POS_CORE_BLOCKED_CODE,
  type PosCoreGate,
} from '../commercial/pos-core.gate';
import { CHANNEL_ACCOUNT_BLOCKED_ISSUE } from './channel-account-gate';
import { resolveTenantRawSqlIntent } from '../database/tenant-guard.extension';
import {
  applyChannelDisputeEvents,
  applyChannelLogisticsEvents,
  applyChannelOrderStatusEvents,
  assertRunOwned,
  CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE,
  type ChannelDisputeAnnouncement,
  drainProviderCommands,
  incomingFiscalVersionWins,
  integrationRetryDelayMs,
  IntegrationSyncService,
  KNOWN_EXTERNAL_IDS_MAX,
  KNOWN_EXTERNAL_IDS_WINDOW_MS,
  lastPollInstant,
  linkChannelOrders,
  loadKnownExternalIds,
  parseProviderWebhookRecords,
  prismaProviderCommandStore,
  CONFIRMATION_ECHO_ISSUE_TYPE,
  eventDeliveryMode,
  hasPartnerConfirmationEcho,
  PARTNER_CONFIRMATION_ECHO_DEADLINE_MS,
  PARTNER_SIGNAL_HOLD_RECHECK_MS,
  POLLING_MIN_INTERVAL_MS,
  sweepConfirmationsWithoutEcho,
  WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT,
  webhookFallbackIntervalSeconds,
  POLLING_SCHEDULE_MARGIN_MS,
  POLLING_STREAM_RETRY_FLOOR_MS,
  PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS,
  PROVIDER_WEBHOOK_LIMITS_BY_VERSION,
  renewRunLease,
  resolveSyncLimits,
  scheduledAvailableAt,
  stableStringify,
  sweepPartnerConfirmedDraftOrders,
  WEBHOOK_RECEIPT_MAX_ATTEMPTS,
  webhookReceiptRetryDelayMs,
  withTimeout,
} from './integration-sync.service';
import {
  CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
  PARTNER_COMMITTED_STATUSES,
  PARTNER_CONCLUDED_STATUSES,
} from './channel-order-materializer';
import { IntegrationAdapterError } from './contracts/integration-adapter';

describe('IntegrationSyncService primitives', () => {
  it('produces stable checksums independent of object key insertion order', () => {
    expect(stableStringify({ b: 2, a: { y: 2, x: 1 } })).toBe(
      stableStringify({ a: { x: 1, y: 2 }, b: 2 }),
    );
  });

  it('never lets an older fiscal observation overwrite a newer mirror', () => {
    const newer = new Date('2026-07-14T12:00:00.000Z');
    const older = new Date('2026-07-14T11:59:59.000Z');
    expect(incomingFiscalVersionWins(newer, 'aaa', older, 'zzz')).toBe(false);
    expect(incomingFiscalVersionWins(older, 'zzz', newer, 'aaa')).toBe(true);
  });

  it('uses checksum as a deterministic tie breaker', () => {
    const time = new Date('2026-07-14T12:00:00.000Z');
    expect(incomingFiscalVersionWins(time, 'bbb', time, 'aaa')).toBe(false);
    expect(incomingFiscalVersionWins(time, 'aaa', time, 'bbb')).toBe(true);
  });

  it('renews only the lease still owned by the worker', async () => {
    let capturedUpdate: LeaseUpdateInput | undefined;
    const updateMany = jest.fn((input: LeaseUpdateInput) => {
      capturedUpdate = input;
      return Promise.resolve({ count: 1 });
    });
    await renewRunLease(
      { integrationSyncRun: { updateMany } } as never,
      'run-1',
      'lease-1',
      120_000,
    );
    expect(capturedUpdate?.where.id).toBe('run-1');
    expect(capturedUpdate?.where.leaseToken).toBe('lease-1');
    expect(capturedUpdate?.where.leaseUntil.gt).toBeInstanceOf(Date);
    expect(capturedUpdate?.data.leaseUntil).toBeInstanceOf(Date);
  });

  it('fences a slow worker after another worker owns or expires the lease', async () => {
    await expect(
      renewRunLease(
        {
          integrationSyncRun: {
            updateMany: jest.fn<Promise<{ count: number }>, unknown[]>(() =>
              Promise.resolve({ count: 0 }),
            ),
          },
        } as never,
        'run-1',
        'stale-lease',
        120_000,
      ),
    ).rejects.toMatchObject({ code: 'INTEGRATION_SYNC_FENCED' });

    await expect(
      assertRunOwned(
        {
          $queryRaw: jest.fn<Promise<Args[]>, unknown[]>(() =>
            Promise.resolve([
              {
                status: 'RUNNING',
                leaseToken: 'stale-lease',
                leaseUntil: new Date(Date.now() - 1),
              },
            ]),
          ),
        } as never,
        'run-1',
        'stale-lease',
      ),
    ).rejects.toMatchObject({ code: 'INTEGRATION_SYNC_FENCED' });
  });

  it('bounds operator-provided sync limits and keeps lease above pull timeout', () => {
    const limits = resolveSyncLimits({
      syncPageSize: 999,
      syncMaxPages: 999,
      syncMaxItems: 999_999,
      syncMaxWallClockMs: 99_999_999,
      syncPullTimeoutMs: 60_000,
      syncLeaseMs: 60_000,
    });
    expect(limits).toMatchObject({
      pageSize: 100,
      maxPages: 100,
      maxItems: 5_000,
      maxWallClockMs: 15 * 60_000,
      pullTimeoutMs: 60_000,
      leaseMs: 90_000,
    });
  });

  it('accepts exactly the versioned provider webhook fan-out limit', () => {
    const records = Array.from(
      { length: PROVIDER_WEBHOOK_LIMITS_BY_VERSION[1].maxRecords },
      (_, index) => canonicalProduct(index),
    );

    expect(parseProviderWebhookRecords(records)).toHaveLength(100);
  });

  it('rejects provider webhook fan-out above v1 before parsing records', () => {
    const records: unknown[] = Array.from({ length: 101 }, (_, index) =>
      canonicalProduct(index),
    );
    records[0] = { invalid: true };

    expectThrownCode(
      () => parseProviderWebhookRecords(records),
      'INTEGRATION_WEBHOOK_RECORD_LIMIT_EXCEEDED',
    );
  });
});

/**
 * ===================================================================
 * Dublês TIPADOS.
 * ===================================================================
 *
 * O atalho antigo era `Record<string, any>` em todo dublê de Prisma. Com ele,
 * `h.linkUpdates[0].data.courierName` compilava mesmo depois de o campo mudar
 * de nome — o teste continuava verde medindo `undefined === undefined` num
 * caminho que a producao ja tinha quebrado. Aqui cada sink declara a FORMA que
 * o teste le (`where`/`data`/`create`/`update` como mapas de `unknown`), o que
 * mantem a assercao intacta e devolve o aviso de compilacao quando a chamada
 * muda de formato.
 *
 * `unknown` no valor e proposital: `expect(...)` aceita `unknown` sem
 * afrouxar nada, e leitura ANINHADA passa por `asRecord`, que falha alto se o
 * campo deixou de ser objeto em vez de silenciar num `undefined`.
 */
type Args = Record<string, unknown>;
type UpdateArgs = { where: Args; data: Args };
type CreateArgs = { data: Args };
type UpsertArgs = { where: Args; create: Args; update: Args };
type FindArgs = { where?: Args; select?: Args };

function asRecord(value: unknown): Args {
  if (typeof value !== 'object' || value === null) {
    throw new Error(`esperava um objeto, veio ${String(value)}`);
  }
  return value as Args;
}

const CONNECTION = {
  id: 'conn-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
};

type PolicyRow = {
  authorityMode: string;
  ownsOrderLifecycle: boolean;
  ownsStockEffects: boolean;
  ownsKitchenTickets: boolean;
  ownsBilling: boolean;
  ownsFiscal: boolean;
};

/** Politica que CONCEDE o ciclo do pedido: o caso em que efeitos locais existem. */
const SOR_POLICY_ROW: PolicyRow = {
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: false,
  ownsKitchenTickets: true,
  ownsBilling: false,
  ownsFiscal: false,
};

/**
 * A MESMA politica com faturamento CONCEDIDO — a unica diferenca e
 * `ownsBilling`. Duas linhas que so diferem no flag em teste sao o que separa
 * "a conta nasce porque o dono concedeu" de "a conta nasce sempre".
 */
const BILLING_POLICY_ROW: PolicyRow = { ...SOR_POLICY_ROW, ownsBilling: true };

type LinkRow = {
  id: string;
  orderId: string | null;
  externalStatus?: string;
  materializedAt: Date | null;
  grossCents: number;
  deliveryFeeCents: number | null;
  commissionCents: number | null;
  commissionBpsApplied: number | null;
  netCents: number | null;
  prepaid: boolean;
  paymentFeeCents: number | null;
  paymentFeeBpsApplied: number | null;
  financeSource: string;
  logisticsEvents: unknown;
  courierName: string | null;
  courierVehicleType: string | null;
  courierPhotoUrl: string | null;
};

type DisputeRow = { id: string; status: string; resolution: unknown };
type ProductMappingRow = {
  externalId: string;
  externalNameKey: string | null;
  localEntityId: string;
};

function existingLink(overrides: Partial<LinkRow> = {}): LinkRow {
  return {
    id: 'link-1',
    orderId: 'order-1',
    materializedAt: new Date('2026-07-31T11:00:00.000Z'),
    grossCents: 10_000,
    deliveryFeeCents: null,
    commissionCents: 1_200,
    commissionBpsApplied: 1_200,
    netCents: 8_800,
    prepaid: false,
    paymentFeeCents: 0,
    paymentFeeBpsApplied: null,
    financeSource: 'ESTIMATE',
    logisticsEvents: null,
    courierName: null,
    courierVehicleType: null,
    courierPhotoUrl: null,
    ...overrides,
  };
}

function channelTx(
  options: {
    link?: LinkRow | null;
    policy?: PolicyRow | null;
    dispute?: DisputeRow | null;
    productMappings?: ProductMappingRow[];
    /** Vinculos que ficaram SEM pedido canonico (segunda passada). */
    pendingLinks?: Array<{ externalId: string; financeSource: string }>;
    /** Espelho mais recente que a segunda passada rele para materializar. */
    mirrorPayload?: Args | null;
    /**
     * Liquidacao do CAN: a conta do pedido (default: nenhuma), os itens com
     * baixa registrada e os que COMECARAM o preparo, e se o pedido local ja
     * estava CANCELLED (a casa pediu antes do CAN).
     */
    bill?: { id: string; status: string; paidCents: number } | null;
    consumedItems?: Array<{
      id: string;
      ingredientId: string;
      quantity: number;
    }>;
    startedItemIds?: string[];
    orderAlreadyCancelled?: boolean;
    /**
     * O degrau ADMINISTRATIVO da conta (`Tenant.lifecycleStatus`), lido pelo
     * portao de conta do canal. `undefined` = ACTIVE, que e o default da
     * coluna no schema e o unico estado em que os outros testes fazem sentido.
     * `null` = nao existe linha de `Tenant` (banco corrompido), que o portao
     * trata como fechado.
     */
    tenantLifecycle?: TenantLifecycleStatus | null;
  } = {},
) {
  const upserts: UpsertArgs[] = [];
  const billUpdates: UpdateArgs[] = [];
  const stockMovementCreates: CreateArgs[] = [];
  const ingredientUpdates: UpdateArgs[] = [];
  const issueUpserts: UpsertArgs[] = [];
  const linkUpdates: UpdateArgs[] = [];
  const linkCreates: CreateArgs[] = [];
  const orderUpdates: UpdateArgs[] = [];
  const ticketUpdates: UpdateArgs[] = [];
  const itemUpdates: UpdateArgs[] = [];
  const deliveryUpdates: UpdateArgs[] = [];
  const disputeCreates: CreateArgs[] = [];
  const disputeUpdates: UpdateArgs[] = [];
  const orderCreates: CreateArgs[] = [];
  const ticketCreates: CreateArgs[] = [];
  const commandUpserts: UpsertArgs[] = [];
  const journalUpdates: UpdateArgs[] = [];
  const billCreates: CreateArgs[] = [];
  const channelPaymentCreates: CreateArgs[] = [];
  const billItemCreates: Args[] = [];
  /** SQL cru da transacao, na ordem: os SAVEPOINTs de cada pedido (H-1). */
  const rawStatements: string[] = [];
  const tx = {
    $executeRaw: jest.fn((strings: TemplateStringsArray) => {
      rawStatements.push(strings.join('?').trim());
      return Promise.resolve(0);
    }),
    /*
     * O degrau administrativo da conta. Presente no duble mesmo nos casos que
     * nao o exercitam, pelo mesmo motivo escrito em `externalPaymentRecord`:
     * um duble sem o metodo faria o teste passar por um caminho MAIS CURTO que
     * a producao — aqui, por um `linkChannelOrders` que nunca perguntou se a
     * plataforma cortou o cliente.
     */
    tenant: {
      findUnique: jest.fn<
        Promise<{ lifecycleStatus: TenantLifecycleStatus } | null>,
        [FindArgs]
      >(() =>
        Promise.resolve(
          options.tenantLifecycle === null
            ? null
            : {
                lifecycleStatus:
                  options.tenantLifecycle ?? TenantLifecycleStatus.ACTIVE,
              },
        ),
      ),
    },
    branch: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          id: CONNECTION.branchId,
          tenantId: CONNECTION.tenantId,
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
        }),
      ),
    },
    integrationAuthorityPolicy: {
      findUnique: jest.fn<Promise<PolicyRow | null>, [FindArgs]>(() =>
        Promise.resolve(
          options.policy === undefined ? SOR_POLICY_ROW : options.policy,
        ),
      ),
    },
    integrationConnection: {
      // `status` entrou com o kill switch: a decisao de efeito da
      // materializacao agora exige conexao VIVA alem da matriz.
      findUnique: jest.fn<
        Promise<{ config: Args; status: string }>,
        [FindArgs]
      >(() =>
        Promise.resolve({
          config: { merchantId: 'merchant-1' },
          status: 'ACTIVE',
        }),
      ),
    },
    integrationMapping: {
      findMany: jest.fn<Promise<ProductMappingRow[]>, [FindArgs]>(() =>
        Promise.resolve(options.productMappings ?? []),
      ),
    },
    channelOrderLink: {
      findUnique: jest.fn<Promise<LinkRow | null>, [FindArgs]>(() =>
        Promise.resolve(
          options.link === undefined ? existingLink() : options.link,
        ),
      ),
      upsert: jest.fn((args: UpsertArgs) => {
        upserts.push(args);
        return Promise.resolve(args);
      }),
      update: jest.fn((args: UpdateArgs) => {
        linkUpdates.push(args);
        return Promise.resolve(args);
      }),
      create: jest.fn((args: CreateArgs) => {
        linkCreates.push(args);
        return Promise.resolve(args);
      }),
      findMany: jest.fn<Promise<unknown[]>, [FindArgs]>(() =>
        Promise.resolve(options.pendingLinks ?? []),
      ),
    },
    // Espelho que a SEGUNDA PASSADA rele: o vinculo pendente ficou preso
    // justamente porque o evento nao veio neste ciclo.
    integrationExternalRecord: {
      findFirst: jest.fn<Promise<{ payload: Args } | null>, [FindArgs]>(() =>
        Promise.resolve(
          options.mirrorPayload ? { payload: options.mirrorPayload } : null,
        ),
      ),
    },
    bill: {
      create: jest.fn((args: CreateArgs) => {
        billCreates.push(args);
        return Promise.resolve({ id: `bill-${billCreates.length}` });
      }),
      // A conta do pedido que o CAN liquida. `null` = pedido sem conta.
      findFirst: jest.fn(() => Promise.resolve(options.bill ?? null)),
      updateMany: jest.fn((args: UpdateArgs) => {
        billUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    billItem: {
      createMany: jest.fn((args: { data: Args[] }) => {
        for (const row of args.data) billItemCreates.push(row);
        return Promise.resolve({ count: args.data.length });
      }),
    },
    // A linha de pagamento do PRE-PAGO (29/08/2026). Presente no duble mesmo
    // nos casos que nao a exercitam: um duble sem o metodo faria o teste passar
    // por um caminho MAIS CURTO que a producao.
    externalPaymentRecord: {
      create: jest.fn((args: CreateArgs) => {
        channelPaymentCreates.push(args);
        return Promise.resolve({
          id: `payment-${channelPaymentCreates.length}`,
        });
      }),
    },
    // Devolucao ao estoque (release-order-items): a guarda de preparo le os
    // itens com carimbo, a devolucao le os com baixa e o razao por item.
    stockMovement: {
      findMany: jest.fn((args: FindArgs) => {
        const referenceId = (args.where as Args).referenceId as string;
        return Promise.resolve(
          (options.consumedItems ?? [])
            .filter((item) => item.id === referenceId)
            .map((item) => ({
              ingredientId: item.ingredientId,
              quantity: -item.quantity,
              unitCostCents: 100,
              totalCostCents: 100 * item.quantity,
            })),
        );
      }),
      findFirst: jest.fn(() => Promise.resolve(null)),
      create: jest.fn((args: CreateArgs) => {
        stockMovementCreates.push(args);
        return Promise.resolve({ id: `mv-${stockMovementCreates.length}` });
      }),
    },
    ingredient: {
      updateMany: jest.fn((args: UpdateArgs) => {
        ingredientUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    integrationReconciliationIssue: {
      upsert: jest.fn((args: UpsertArgs) => {
        issueUpserts.push(args);
        return Promise.resolve(args);
      }),
      updateMany: jest.fn(() => Promise.resolve({ count: 0 })),
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    order: {
      // O relogio do pronto (`kitchen/ready-clock-context.ts`) le o pedido na
      // mesma transacao que abre a comanda. Aqui o pedido nao e achado, e a
      // comanda nasce fora do relogio, com o `data` de sempre; o relogio de
      // verdade e provado no banco (`ready-clock-birth.integration.spec.ts`).
      findFirst: jest.fn(() => Promise.resolve(null)),
      updateMany: jest.fn((args: UpdateArgs) => {
        orderUpdates.push(args);
        // Pedido ja cancelado aqui: o CAS `status notIn [CANCELLED]` perde.
        return Promise.resolve({
          count: options.orderAlreadyCancelled ? 0 : 1,
        });
      }),
      create: jest.fn((args: CreateArgs) => {
        orderCreates.push(args);
        return Promise.resolve({ id: `order-new-${orderCreates.length}` });
      }),
    },
    orderItem: {
      create: jest.fn((args: CreateArgs) =>
        Promise.resolve({
          id: `item-${Math.random().toString(36).slice(2, 8)}`,
          kitchenStationId:
            (args.data.kitchenStationId as string | null | undefined) ?? null,
        }),
      ),
      // CAN do parceiro marca os itens como cancelados (tag no KDS).
      updateMany: jest.fn((args: UpdateArgs) => {
        itemUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
      // Leituras da liquidacao do CAN: com `OR` e a guarda de preparo (itens
      // que comecaram); com `stockConsumedAt` sao os itens com baixa; sem
      // nada e "todos os itens do pedido".
      findMany: jest.fn((args: FindArgs) => {
        const where = args.where ?? {};
        if (where.OR) {
          return Promise.resolve(
            (options.startedItemIds ?? []).map((id) => ({ id })),
          );
        }
        const consumed = (options.consumedItems ?? []).map(({ id }) => ({
          id,
        }));
        if (where.stockConsumedAt) return Promise.resolve(consumed);
        return Promise.resolve(
          consumed.length > 0 ? consumed : [{ id: 'item-1' }],
        );
      }),
    },
    auditLog: {
      create: jest.fn((args: CreateArgs) => Promise.resolve(args)),
    },
    // A praca padrao da filial: nenhum cenario deste harness precisa dela.
    kitchenStation: {
      findMany: jest.fn(() => Promise.resolve([])),
    },
    product: {
      findMany: jest.fn<
        Promise<
          Array<{ id: string; kitchenStationId: string | null; name: string }>
        >,
        [FindArgs]
      >(() =>
        Promise.resolve([
          {
            id: 'product-1',
            kitchenStationId: 'station-1',
            // O nome vem do produto LOCAL: `BillItem.nameSnapshot` congela o
            // que foi vendido, e nao o rotulo que o parceiro mandou.
            name: 'Produto local',
          },
        ]),
      ),
    },
    kitchenTicket: {
      updateMany: jest.fn((args: UpdateArgs) => {
        ticketUpdates.push(args);
        return Promise.resolve({ count: 2 });
      }),
      create: jest.fn((args: CreateArgs) => {
        ticketCreates.push(args);
        return Promise.resolve({ id: `ticket-${ticketCreates.length}` });
      }),
      // Guarda de preparo por comanda (READY/DELIVERED): nenhum cenario
      // deste harness chegou la.
      findMany: jest.fn(() => Promise.resolve([])),
    },
    kitchenTicketItem: {
      create: jest.fn((args: CreateArgs) => Promise.resolve(args)),
    },
    providerCommandJournal: {
      upsert: jest.fn((args: UpsertArgs) => {
        commandUpserts.push(args);
        return Promise.resolve(args);
      }),
      // Reconciliacao do diario pelo evento do parceiro (CFM/DSP/RTP/CAN):
      // nenhum cenario deste harness tem linha pendente, entao `count: 0`.
      updateMany: jest.fn((args: UpdateArgs) => {
        journalUpdates.push(args);
        return Promise.resolve({ count: 0 });
      }),
    },
    deliveryOrder: {
      updateMany: jest.fn((args: UpdateArgs) => {
        deliveryUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
      /*
       * A LEITURA que a propagacao do cancelamento faz primeiro (C3-c).
       *
       * `null` = este pedido de canal nao tem corrida, que e o caso da grande
       * maioria dos cenarios deste arquivo. Devolver `null` faz a propagacao
       * sair sem escrever — e e por isso que ela precisa existir mesmo aqui:
       * sem a porta, o fake explode e a pilha acusa o servico em vez do teste.
       */
      findFirst: jest.fn().mockResolvedValue(null),
    },
    channelOrderDispute: {
      findUnique: jest.fn<Promise<DisputeRow | null>, [FindArgs]>(() =>
        Promise.resolve(options.dispute === undefined ? null : options.dispute),
      ),
      create: jest.fn((args: CreateArgs) => {
        disputeCreates.push(args);
        return Promise.resolve(args.data);
      }),
      update: jest.fn((args: UpdateArgs) => {
        disputeUpdates.push(args);
        return Promise.resolve(args);
      }),
    },
  };
  return {
    tx,
    upserts,
    linkUpdates,
    linkCreates,
    orderUpdates,
    ticketUpdates,
    deliveryUpdates,
    disputeCreates,
    disputeUpdates,
    orderCreates,
    ticketCreates,
    commandUpserts,
    journalUpdates,
    itemUpdates,
    billCreates,
    channelPaymentCreates,
    billItemCreates,
    billUpdates,
    stockMovementCreates,
    ingredientUpdates,
    issueUpserts,
    rawStatements,
  };
}

function orderRecord(payload: Args) {
  return {
    record: {
      entityType: 'ORDER',
      externalId: 'ext-1',
      reference: 'ref-1',
      operation: 'UPSERT',
      schemaVersion: 1,
      payload,
    },
    checksum: 'sum-1',
  };
}

/** O que o teste le de `RealtimeService.emitToBranch`. */
type EmittedEvent = {
  tenantId: string;
  branchId: string | null | undefined;
  event: string;
  data: unknown;
};

function realtimeDouble() {
  const emitted: EmittedEvent[] = [];
  const emitToBranch = jest.fn<
    void,
    [string, string | null | undefined, string, unknown]
  >((tenantId, branchId, event, data) => {
    emitted.push({ tenantId, branchId, event, data });
  });
  return { emitted, realtime: { emitToBranch } };
}

/** Chaves de um evento emitido, para assercao sem `any` no meio do caminho. */
function emittedField(
  emitted: EmittedEvent[],
  event: string,
  field: string,
): unknown[] {
  return emitted
    .filter((entry) => entry.event === event)
    .map((entry) => asRecord(entry.data)[field]);
}

/**
 * `persistPage` e `promotePartnerConfirmed`/`autoAcceptMaterializedOrders` sao
 * privados. O teste os alcanca por um contrato local EXPLICITO em vez de por
 * `any`: assim a chamada continua checada e uma mudanca de formato aparece
 * aqui, e nao so em producao.
 */
type PersistPageInput = {
  connection: { id: string; tenantId: string; branchId: string };
  adapterVersion: number;
  executionRevision: number;
  syncRunId: string | null;
  stream: string;
  records: unknown[];
  nextCursor: string | null;
  channelEvents?: unknown;
};

type SyncPrivates = {
  persistPage(input: PersistPageInput): Promise<unknown>;
};

function privates(service: IntegrationSyncService): SyncPrivates {
  return service as unknown as SyncPrivates;
}

const ASSIGN_EVENT = {
  id: 'evt-1',
  code: 'ADR',
  fullCode: 'ASSIGN_DRIVER',
  orderId: 'ext-1',
  createdAt: '2026-07-31T12:00:00.000Z',
  metadata: {
    workerName: 'Maria Entregadora',
    workerVehicleType: 'MOTORCYCLE',
    workerPhotoUrl: 'https://cdn/foto.png',
  },
};

/**
 * A ponte polling -> vinculo (defeito critico: os eventos DELIVERY eram
 * confirmados no parceiro sem nunca alcancar `ChannelOrderLink.logisticsEvents`
 * — e evento confirmado nao reentrega, a perda era irreversivel).
 */
describe('applyChannelLogisticsEvents', () => {
  it('grava a timeline e o motoboy do ASSIGN_DRIVER no vinculo existente', async () => {
    const h = channelTx();
    const updatedSink: string[] = [];

    const applied = await applyChannelLogisticsEvents(
      h.tx as never,
      CONNECTION,
      [ASSIGN_EVENT],
      updatedSink,
    );

    expect(applied).toBe(1);
    expect(h.linkUpdates).toHaveLength(1);
    const { where, data } = h.linkUpdates[0];
    expect(where).toEqual({ id: 'link-1', tenantId: 'tenant-1' });
    expect(data.logisticsEvents).toEqual([
      {
        fullCode: 'ASSIGN_DRIVER',
        at: '2026-07-31T12:00:00.000Z',
        metadata: {
          workerName: 'Maria Entregadora',
          workerVehicleType: 'MOTORCYCLE',
          workerPhotoUrl: 'https://cdn/foto.png',
        },
      },
    ]);
    expect(data.courierName).toBe('Maria Entregadora');
    // Pedido ja materializado com logistica nova: quem chama emite
    // `order.updated` pos-commit.
    expect(updatedSink).toEqual(['order-1']);
  });

  it('evento antes do vinculo existir cria o vinculo-espelho minimo', async () => {
    const h = channelTx({ link: null, policy: null });

    await applyChannelLogisticsEvents(h.tx as never, CONNECTION, [
      ASSIGN_EVENT,
    ]);

    expect(h.linkCreates).toHaveLength(1);
    const { data } = h.linkCreates[0];
    expect(data.tenantId).toBe('tenant-1');
    expect(data.merchantRef).toBe('merchant-1');
    expect(data.externalId).toBe('ext-1');
    // O evento DELIVERY nao diz o estado do pedido.
    expect(data.externalStatus).toBe('UNKNOWN');
    expect(data.logisticsEvents).toHaveLength(1);
  });

  it('reentrega da mesma pagina nao gera escrita (dedupe por fullCode+at)', async () => {
    const h = channelTx({
      link: existingLink({
        logisticsEvents: [
          {
            fullCode: 'ASSIGN_DRIVER',
            at: '2026-07-31T12:00:00.000Z',
            metadata: {
              workerName: 'Maria Entregadora',
              workerVehicleType: 'MOTORCYCLE',
              workerPhotoUrl: 'https://cdn/foto.png',
            },
          },
        ],
        courierName: 'Maria Entregadora',
      }),
    });

    const applied = await applyChannelLogisticsEvents(
      h.tx as never,
      CONNECTION,
      [ASSIGN_EVENT],
    );

    expect(applied).toBe(0);
    expect(h.linkUpdates).toHaveLength(0);
  });
});

describe('persistPage liga page.channelEvents ao vinculo (antes do ack)', () => {
  it('persists fiscal source evidence unchanged and includes it in the canonical checksum', async () => {
    const h = channelTx({ link: null, policy: null });
    const rows: Args[] = [];
    const tx = {
      ...h.tx,
      $queryRaw: jest.fn(() =>
        Promise.resolve([
          {
            status: 'ACTIVE',
            adapterVersion: 1,
            executionRevision: 1,
            webhookSecretRevision: 1,
          },
        ]),
      ),
      integrationExternalRecord: {
        createMany: jest.fn((args: { data: Args[] }) => {
          rows.push(...args.data);
          return Promise.resolve({ count: args.data.length });
        }),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const service = new IntegrationSyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      realtimeDouble().realtime as never,
    );
    const raw = ifoodOrderFixture();
    const binding = { ...CONNECTION, connectionId: CONNECTION.id };
    const firstSnapshot = captureIfoodFiscalSnapshot(raw, binding);
    const persist = (snapshot: unknown) =>
      privates(service).persistPage({
        connection: CONNECTION,
        adapterVersion: 1,
        executionRevision: 1,
        syncRunId: null,
        stream: 'orders',
        records: [orderRecord({ fiscalContext: snapshot }).record],
        nextCursor: null,
      });
    await persist(firstSnapshot);
    expect(rows[0]).toMatchObject({
      tenantId: CONNECTION.tenantId,
      branchId: CONNECTION.branchId,
      connectionId: CONNECTION.id,
      payload: { fiscalContext: firstSnapshot },
    });
    // Poll pages are staged first; the final sync commit promotes them. Fiscal
    // loading deliberately excludes this uncommitted evidence.
    expect(rows[0].committedAt).toBeNull();
    expect(rows[0].checksum).toMatch(/^[a-f0-9]{64}$/u);
    raw.payments.methods[0].transaction.authorizationCode = 'CHANGED-EVIDENCE';
    await persist(captureIfoodFiscalSnapshot(raw, binding));
    expect(rows[1].checksum).not.toBe(rows[0].checksum);
  });

  it('os eventos DELIVERY da pagina chegam ao ChannelOrderLink e emitem order.updated', async () => {
    const h = channelTx();
    const tx = {
      ...h.tx,
      $queryRaw: jest.fn<Promise<Args[]>, unknown[]>(() =>
        Promise.resolve([
          {
            status: 'ACTIVE',
            adapterVersion: 1,
            executionRevision: 1,
            webhookSecretRevision: 1,
          },
        ]),
      ),
      integrationExternalRecord: {
        createMany: jest.fn<Promise<{ count: number }>, unknown[]>(() =>
          Promise.resolve({ count: 0 }),
        ),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const { emitted, realtime } = realtimeDouble();
    const service = new IntegrationSyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      realtime as never,
    );

    await privates(service).persistPage({
      connection: CONNECTION,
      adapterVersion: 1,
      executionRevision: 1,
      syncRunId: null,
      stream: 'orders',
      records: [],
      nextCursor: null,
      channelEvents: [ASSIGN_EVENT],
    });

    // Sem esta ponte, o ack da pagina drenava os eventos DELIVERY da fila do
    // iFood sem que nada os tivesse gravado — timeline vazia para sempre.
    expect(h.linkUpdates).toHaveLength(1);
    expect(h.linkUpdates[0].data.courierName).toBe('Maria Entregadora');
    expect(emittedField(emitted, 'order.updated', 'orderId')).toContain(
      'order-1',
    );
  });
});

describe('linkChannelOrders reflete status terminal do parceiro no pedido local', () => {
  it('CAN depois da materializacao cancela o pedido e as comandas abertas', async () => {
    const h = channelTx();
    const updatedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
      [],
      updatedSink,
    );

    expect(h.orderUpdates).toHaveLength(1);
    const { where, data } = h.orderUpdates[0];
    expect(where.id).toBe('order-1');
    expect(where.tenantId).toBe('tenant-1');
    // Terminal nao regride: entregue/cancelado nao volta.
    expect(where.status).toEqual({
      notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
    });
    expect(data.status).toBe(OrderStatus.CANCELLED);
    expect(data.cancelledAt).toBeInstanceOf(Date);
    expect(typeof data.cancelReason).toBe('string');
    // A cozinha para junto: comanda de venda cancelada nao produz.
    expect(h.ticketUpdates).toHaveLength(1);
    expect(h.ticketUpdates[0].data.status).toBe(KitchenTicketStatus.CANCELLED);
    // Os itens ganham a tag de cancelado (e o que o KDS e o relatorio leem)
    // e a trilha registra que quem cancelou foi o parceiro, sem usuario.
    expect(h.itemUpdates).toHaveLength(1);
    expect(h.itemUpdates[0].data).toMatchObject({
      status: 'CANCELLED',
      cancelReason: expect.stringMatching(/parceiro/i),
    });
    expect(h.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'channel_order.cancelled_by_partner',
          entityId: 'order-1',
          userId: null,
        }),
      }),
    );
    expect(updatedSink).toContain('order-1');
  });

  /*
   * INTEGRIDADE DO CANCELAMENTO (auditoria de 22/08/2026, P1): o CAN nao
   * pode deixar a conta "a receber" nem o insumo baixado para sempre — e nao
   * pode inventar estoque de um prato que ja foi para a chapa.
   */
  it('CAN cancela a conta do canal sem pagamento, na MESMA transacao e com tenant', async () => {
    const h = channelTx({
      bill: {
        id: 'bill-1',
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
      },
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
    );

    expect(h.billUpdates).toHaveLength(1);
    expect(h.billUpdates[0].where).toMatchObject({
      id: 'bill-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      paidCents: 0,
    });
    expect(h.billUpdates[0].data.status).toBe(BillStatus.CANCELLED);
    expect(h.issueUpserts).toHaveLength(0);
    // A auditoria LISTA o que foi feito: conta, estoque e comandas.
    const audit = (h.tx.auditLog.create as jest.Mock).mock.calls[0][0] as {
      data: { metadata: { effects: Args } };
    };
    expect(audit.data.metadata.effects).toMatchObject({
      bill: { effect: 'CANCELLED', billId: 'bill-1' },
      stock: { effect: 'NOTHING_TO_RELEASE' },
      ticketsCancelled: 2,
    });
  });

  it('CAN com conta JA PAGA nao cancela a conta: levanta BILL_NEEDS_REFUND (humano decide o estorno)', async () => {
    const h = channelTx({
      bill: { id: 'bill-1', status: BillStatus.PAID, paidCents: 5_000 },
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
    );

    expect(h.billUpdates).toHaveLength(0);
    expect(h.issueUpserts).toHaveLength(1);
    expect(h.issueUpserts[0].create).toMatchObject({
      tenantId: 'tenant-1',
      issueType: 'BILL_NEEDS_REFUND',
      severity: 'CRITICAL',
      localEntityType: 'Bill',
      localEntityId: 'bill-1',
      externalId: 'ext-1',
    });
  });

  it('CAN antes de qualquer preparo DEVOLVE o insumo baixado (inverso do movimento congelado)', async () => {
    const h = channelTx({
      consumedItems: [
        { id: 'item-1', ingredientId: 'ing-farinha', quantity: 0.5 },
      ],
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
    );

    expect(h.ingredientUpdates).toHaveLength(1);
    expect(h.ingredientUpdates[0].where).toMatchObject({
      id: 'ing-farinha',
      tenantId: 'tenant-1',
    });
    expect(h.stockMovementCreates).toHaveLength(1);
    expect(h.stockMovementCreates[0].data).toMatchObject({
      type: 'ADJUSTMENT',
      referenceType: 'ORDER_ITEM_RELEASE',
      referenceId: 'item-1',
      tenantId: 'tenant-1',
    });
    const audit = (h.tx.auditLog.create as jest.Mock).mock.calls[0][0] as {
      data: { metadata: { effects: { stock: Args } } };
    };
    expect(audit.data.metadata.effects.stock).toMatchObject({
      effect: 'RELEASED',
      lines: [{ orderItemId: 'item-1', ingredientId: 'ing-farinha' }],
    });
  });

  it('CAN com item JA EM PREPARO nao devolve nada — e a auditoria diz por que', async () => {
    const h = channelTx({
      consumedItems: [
        { id: 'item-1', ingredientId: 'ing-farinha', quantity: 0.5 },
      ],
      startedItemIds: ['item-1'],
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
    );

    expect(h.ingredientUpdates).toHaveLength(0);
    expect(h.stockMovementCreates).toHaveLength(0);
    const audit = (h.tx.auditLog.create as jest.Mock).mock.calls[0][0] as {
      data: { metadata: { effects: { stock: Args } } };
    };
    expect(audit.data.metadata.effects.stock).toEqual({
      effect: 'PREPARATION_STARTED',
      startedItemIds: ['item-1'],
    });
  });

  it('CAN sobre pedido JA cancelado aqui (a casa pediu) liquida conta e estoque com trilha propria', async () => {
    const h = channelTx({
      orderAlreadyCancelled: true,
      link: existingLink({ externalStatus: 'CONFIRMED' }),
      bill: {
        id: 'bill-1',
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
      },
      consumedItems: [
        { id: 'item-1', ingredientId: 'ing-farinha', quantity: 0.5 },
      ],
    });
    const updatedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
      [],
      updatedSink,
    );

    // Transicao perdida (ja estava CANCELLED): nem comanda nem item de novo.
    expect(h.ticketUpdates).toHaveLength(0);
    expect(h.itemUpdates).toHaveLength(0);
    // ...mas a liquidacao roda: conta cancelada e insumo de volta.
    expect(h.billUpdates).toHaveLength(1);
    expect(h.stockMovementCreates).toHaveLength(1);
    expect(h.tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'channel_order.cancellation_confirmed_by_partner',
          entityId: 'order-1',
        }),
      }),
    );
    // A tela sai de "cancelamento solicitado" para "cancelado pelo iFood".
    expect(updatedSink).toContain('order-1');
  });

  it('CAN reentregue sobre pedido ja liquidado nao escreve nem audita de novo', async () => {
    const h = channelTx({
      orderAlreadyCancelled: true,
      link: existingLink({ externalStatus: 'CANCELLED' }),
      bill: { id: 'bill-1', status: BillStatus.CANCELLED, paidCents: 0 },
    });
    const updatedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
      [],
      updatedSink,
    );

    expect(h.billUpdates).toHaveLength(0);
    expect(h.stockMovementCreates).toHaveLength(0);
    expect(h.tx.auditLog.create).not.toHaveBeenCalled();
    expect(updatedSink).toEqual([]);
  });

  it('CON conclui o pedido local e fecha a producao viva como ENTREGUE', async () => {
    const h = channelTx();

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONCLUDED' })] as never,
      1,
    );

    expect(h.orderUpdates).toHaveLength(1);
    expect(h.orderUpdates[0].data).toEqual({ status: OrderStatus.DELIVERED });
    // A COMANDA E O ITEM FECHAM JUNTO. Desde que o passe para em PRONTO para
    // pedido do iFood, o CON e o unico que conclui: sem isto a comanda ficava
    // READY para sempre — producao em aberto no `liveSnapshot` dos relatorios e
    // fora do historico do passe.
    expect(h.ticketUpdates).toHaveLength(1);
    expect(h.ticketUpdates[0].where).toEqual({
      orderId: 'order-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: {
        in: [
          KitchenTicketStatus.OPEN,
          KitchenTicketStatus.IN_PREPARATION,
          KitchenTicketStatus.READY,
        ],
      },
    });
    expect(h.ticketUpdates[0].data.status).toBe(KitchenTicketStatus.DELIVERED);
    expect(h.ticketUpdates[0].data.deliveredAt).toBeInstanceOf(Date);
    expect(h.itemUpdates).toHaveLength(1);
    expect(h.itemUpdates[0].data.status).toBe(OrderItemStatus.DELIVERED);
    expect(h.itemUpdates[0].data.deliveredAt).toBeInstanceOf(Date);
    // ENTREGUE, nao cancelado: nenhuma liquidacao de conta nem devolucao de
    // insumo — a comida saiu.
    expect(h.billUpdates).toHaveLength(0);
    expect(h.stockMovementCreates).toHaveLength(0);
  });

  it('CON reentregue sobre pedido ja terminal nao mexe em comanda nem item', async () => {
    // `orderAlreadyCancelled` aqui so faz o CAS do pedido PERDER
    // (`status notIn [DELIVERED, CANCELLED]`), que e o caso do pedido ja
    // entregue: a transicao acontece uma vez, e a producao fecha junto com ela.
    const h = channelTx({ orderAlreadyCancelled: true });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONCLUDED' })] as never,
      1,
    );

    expect(h.ticketUpdates).toHaveLength(0);
    expect(h.itemUpdates).toHaveLength(0);
  });

  it('status intermediario (CFM) NAO mexe no pedido local', async () => {
    const h = channelTx();

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONFIRMED' })] as never,
      1,
    );

    expect(h.orderUpdates).toHaveLength(0);
  });

  it('DEALLOCATED sem realocacao LIMPA o motoboy do vinculo', async () => {
    const h = channelTx({
      link: existingLink({
        logisticsEvents: [
          {
            fullCode: 'ASSIGN_DRIVER',
            at: '2026-07-31T12:00:00.000Z',
            metadata: { workerName: 'Joao' },
          },
        ],
        courierName: 'Joao',
      }),
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CONFIRMED',
          logisticsEvents: [
            {
              fullCode: 'DELIVERY_DRIVER_DEALLOCATED',
              at: '2026-07-31T12:05:00.000Z',
            },
          ],
        }),
      ] as never,
      1,
    );

    expect(h.upserts).toHaveLength(1);
    const update = h.upserts[0].update;
    // O campo e ZERADO, nao mantido: o Joao nao e mais o entregador.
    expect(update.courierName).toBeNull();
    expect(update.courierVehicleType).toBeNull();
    expect(update.courierPhotoUrl).toBeNull();
  });
});

interface LeaseUpdateInput {
  where: {
    id: string;
    leaseToken: string;
    leaseUntil: { gt: Date };
  };
  data: { leaseUntil: Date };
}

function expectThrownCode(
  operation: () => unknown,
  expectedCode: string,
): void {
  try {
    operation();
  } catch (error: unknown) {
    if (!hasCode(error)) throw error;
    expect(error.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected operation to throw ${expectedCode}`);
}

function hasCode(value: unknown): value is { code: unknown } {
  return typeof value === 'object' && value !== null && 'code' in value;
}

function canonicalProduct(index: number) {
  return {
    entityType: 'PRODUCT',
    externalId: `product-${index}`,
    operation: 'UPSERT',
    schemaVersion: 1,
    payload: { name: `Produto ${index}` },
  };
}

/**
 * =====================================================================
 * Homologacao onda 1 — sincronizacao de status, agendados e disputas.
 * =====================================================================
 */
describe('linkChannelOrders — CFM do parceiro e DSP (homologacao onda 1)', () => {
  it('CFM em link ja materializado COLETA o pedido para promocao pos-commit, sem escrever status', async () => {
    const h = channelTx();
    const partnerConfirmedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONFIRMED' })] as never,
      1,
      [],
      [],
      partnerConfirmedSink,
    );

    // O evento NAO muda status aqui dentro (gotcha do repo): quem promove e
    // acceptFromPartner, DEPOIS do commit, pelo pipeline do aceite.
    expect(h.orderUpdates).toHaveLength(0);
    expect(partnerConfirmedSink).toEqual(['order-1']);
  });

  /**
   * O evento do parceiro e a PROVA que o diario esperava. Sem isto, um
   * ACCEPT_ORDER que voltou 409 (analista confirmou no Gestor de Pedidos um
   * segundo antes) ficava REJECTED e travava START_PREPARATION e DISPATCH
   * daquele pedido para sempre.
   */
  describe('reconciliacao do diario pelo evento do parceiro', () => {
    it('CFM fecha ACCEPT_ORDER pendente/falhado/rejeitado como SUCCEEDED, sem tocar IN_FLIGHT', async () => {
      const h = channelTx();
      await linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [orderRecord({ status: 'CONFIRMED' })] as never,
        1,
        [],
        [],
        [],
      );
      const accept = h.journalUpdates.find(
        (entry) => entry.where.type === 'ACCEPT_ORDER',
      );
      expect(accept).toBeDefined();
      expect(accept?.where).toMatchObject({
        connectionId: 'conn-1',
        externalId: 'ext-1',
        status: { in: ['PENDING', 'FAILED', 'REJECTED'] },
      });
      expect(accept?.data).toMatchObject({
        status: 'SUCCEEDED',
        providerRef: 'partner-event:CONFIRMED',
        lastError: null,
      });
    });

    it('DSP do parceiro grava a linha DISPATCH_ORDER como partner-sync para a varredura nao ecoar um despacho', async () => {
      const h = channelTx();
      await linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [orderRecord({ status: 'DISPATCHED' })] as never,
        1,
        [],
        [],
      );
      const partnerLine = h.commandUpserts.find(
        (entry) => entry.create?.requestedBy === 'partner-sync',
      );
      expect(partnerLine?.create).toMatchObject({
        type: 'DISPATCH_ORDER',
        status: 'SUCCEEDED',
        externalId: 'ext-1',
      });
      expect(partnerLine?.update).toEqual({});
    });

    it('CAN abandona os comandos do ciclo de vida que ainda nao sairam (sem efeito possivel)', async () => {
      const h = channelTx();
      await linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [orderRecord({ status: 'CANCELLED' })] as never,
        1,
        [],
        [],
      );
      const abandon = h.journalUpdates.find(
        (entry) => entry.data?.status === 'ABANDONED',
      );
      expect(abandon?.where).toMatchObject({
        externalId: 'ext-1',
        type: {
          in: [
            'ACCEPT_ORDER',
            'START_PREPARATION',
            'READY_TO_PICKUP',
            'DISPATCH_ORDER',
          ],
        },
      });
      expect(abandon?.data.abandonReason).toMatch(/cancelado no parceiro/i);
    });
  });

  it('DSP marca dispatchedAt da rota local se nulo (updateMany condicionado)', async () => {
    const h = channelTx();
    const updatedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'DISPATCHED' })] as never,
      1,
      [],
      updatedSink,
    );

    expect(h.deliveryUpdates).toHaveLength(1);
    const { where, data } = h.deliveryUpdates[0];
    expect(where).toMatchObject({
      orderId: 'order-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      dispatchedAt: null,
    });
    expect(data.dispatchedAt).toBeInstanceOf(Date);
    expect(updatedSink).toContain('order-1');
  });

  it('agendamento e exibicao obrigatoria congelam no vinculo (create e update)', async () => {
    const h = channelTx();

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CONFIRMED',
          orderTiming: 'SCHEDULED',
          scheduledTo: '2026-08-01T19:00:00.000Z',
          preparationStartAt: '2026-08-01T18:20:00.000Z',
          customerDocument: '12345678901',
          paymentMethodsDetail: [
            {
              method: 'CREDIT',
              brand: 'VISA',
              prepaid: true,
              changeForCents: null,
            },
          ],
          benefits: [
            { valueCents: 500, sponsor: 'IFOOD', description: 'Cupom' },
          ],
        }),
      ] as never,
      1,
    );

    expect(h.upserts).toHaveLength(1);
    for (const side of [h.upserts[0].create, h.upserts[0].update]) {
      expect(side.orderTiming).toBe('SCHEDULED');
      expect(side.scheduledTo).toBeInstanceOf(Date);
      expect(side.preparationStartAt).toBeInstanceOf(Date);
      expect(side.customerDocument).toBe('12345678901');
      expect(side.paymentContext).toEqual({
        methods: [
          {
            method: 'CREDIT',
            brand: 'VISA',
            prepaid: true,
            changeForCents: null,
          },
        ],
      });
      expect(side.benefits).toEqual([
        { valueCents: 500, sponsor: 'IFOOD', description: 'Cupom' },
      ]);
    }
  });

  it('payload sem os campos novos NAO apaga o que um ciclo anterior congelou', async () => {
    const h = channelTx();

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONFIRMED' })] as never,
      1,
    );

    const update = h.upserts[0].update;
    expect('orderTiming' in update).toBe(false);
    expect('scheduledTo' in update).toBe(false);
    expect('preparationStartAt' in update).toBe(false);
    expect('customerDocument' in update).toBe(false);
    expect('paymentContext' in update).toBe(false);
    expect('benefits' in update).toBe(false);
  });

  it('agendado que chega confirmado materializa SEM abrir comanda (abre na hora, pelo tick)', async () => {
    const futuro = new Date(Date.now() + 60 * 60_000).toISOString();
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CONFIRMED',
          orderTiming: 'SCHEDULED',
          preparationStartAt: futuro,
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2500,
            },
          ],
          totalCents: 2500,
        }),
      ] as never,
      1,
    );

    // A venda existe (compromisso assumido)...
    expect(h.orderCreates).toHaveLength(1);
    // ...mas a COZINHA nao abre antes da hora: quem abre e o scheduler.
    expect(h.ticketCreates).toHaveLength(0);
  });

  /**
   * Pedido que nasce CONFIRMADO no parceiro (Gestor de Pedidos, analista da
   * homologacao) ja foi aceito la. Ate 22/08/2026 a materializacao enfileirava
   * um ACCEPT_ORDER de verdade e o drain mandava um segundo POST /confirm —
   * o sandbox tolera, producao responde 409 e travava preparo/despacho.
   */
  it('pedido que nasce confirmado registra o aceite como feito pelo parceiro, sem enviar POST /confirm', async () => {
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CONFIRMED',
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2500,
            },
          ],
          totalCents: 2500,
        }),
      ] as never,
      1,
    );

    const accept = h.commandUpserts.find(
      (entry) => entry.create?.type === 'ACCEPT_ORDER',
    );
    expect(accept?.create).toMatchObject({
      requestedBy: 'materializacao-de-canal',
      status: 'SUCCEEDED',
      providerRef: 'partner-confirmed-before-materialization',
    });
    expect(accept?.create.respondedAt).toBeInstanceOf(Date);
  });

  it('imediato confirmado abre comanda normalmente (o gate e SO do agendado)', async () => {
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CONFIRMED',
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2500,
            },
          ],
          totalCents: 2500,
        }),
      ] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(h.ticketCreates).toHaveLength(1);
  });
});

describe('receiveWebhook leva os eventos CRUS para a mesma transacao da pagina', () => {
  /**
   * O caminho do WEBHOOK descartava em silencio TODO evento que nao vira
   * registro canonico — e ainda dava ack definitivo.
   *
   * `persistPage` era chamado SEM `channelEvents`, entao as tres pontes
   * (logistica, disputa, Sob Demanda) recebiam `undefined` e gravavam zero
   * linhas; o recibo fechava PROCESSED e o controller respondia 202, que o
   * iFood trata como confirmacao definitiva e NUNCA reentrega. Um
   * HANDSHAKE_DISPUTE com 20 minutos de prazo sumia sem rastro, e passado o
   * prazo o parceiro resolvia sozinho contra a loja.
   *
   * No polling o mesmo lote sempre chegou integro — por isso o defeito so
   * aparecia com a frente do webhook LIGADA, que e o modo que ela existe
   * para habilitar.
   */
  type WebhookAdapter = {
    contractVersion: number;
    streamContracts: Array<{ stream: string; entityTypes: string[] }>;
    handleWebhook: jest.Mock<Promise<unknown>, unknown[]>;
  };

  type ConnectionScope = {
    id: string;
    tenantId: string;
    branchId: string;
    provider: string;
    adapterVersion: number;
    executionRevision: number;
    webhookSecretRevision: number;
    status: string;
  };

  type WebhookHarness = Pick<IntegrationSyncService, 'receiveWebhook'> & {
    connections: {
      findScoped: jest.Mock<Promise<ConnectionScope>, unknown[]>;
      assertConnectionSecretScope: jest.Mock<void, unknown[]>;
      assertConnectionExecutionPolicy: jest.Mock<void, unknown[]>;
      context: jest.Mock<{ connectionId: string }, unknown[]>;
    };
    registry: { get: jest.Mock<WebhookAdapter, unknown[]> };
    assertEntitled: jest.Mock<Promise<undefined>, unknown[]>;
    claimWebhook: jest.Mock<
      Promise<{ claimed: boolean; receiptId: string; leaseToken: string }>,
      unknown[]
    >;
    persistPage: jest.Mock<
      Promise<{ persisted: number; received: number }>,
      [PersistPageInput]
    >;
  };

  function webhookService(
    handleWebhook: jest.Mock<Promise<unknown>, unknown[]>,
  ) {
    const connection: ConnectionScope = {
      ...CONNECTION,
      provider: 'ifood',
      adapterVersion: 1,
      executionRevision: 1,
      webhookSecretRevision: 1,
      status: 'ACTIVE',
    };
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as WebhookHarness;
    service.connections = {
      findScoped: jest.fn<Promise<ConnectionScope>, unknown[]>(() =>
        Promise.resolve(connection),
      ),
      assertConnectionSecretScope: jest.fn<void, unknown[]>(),
      assertConnectionExecutionPolicy: jest.fn<void, unknown[]>(),
      context: jest.fn<{ connectionId: string }, unknown[]>(() => ({
        connectionId: connection.id,
      })),
    };
    service.registry = {
      get: jest.fn<WebhookAdapter, unknown[]>(() => ({
        contractVersion: 1,
        streamContracts: [{ stream: 'orders', entityTypes: ['ORDER'] }],
        handleWebhook,
      })),
    };
    service.assertEntitled = jest.fn<Promise<undefined>, unknown[]>(() =>
      Promise.resolve(undefined),
    );
    service.claimWebhook = jest.fn(() =>
      Promise.resolve({
        claimed: true,
        receiptId: 'receipt-1',
        leaseToken: 'lease-1',
      }),
    );
    service.persistPage = jest.fn<
      Promise<{ persisted: number; received: number }>,
      [PersistPageInput]
    >(() => Promise.resolve({ persisted: 0, received: 0 }));
    return { service, connection };
  }

  const input = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicId: 'public-1',
    providerEventId: 'evt-1',
    headers: {},
    body: {},
    verifiedAdapterVersion: 1,
    verifiedExecutionRevision: 1,
    verifiedWebhookSecretRevision: 1,
  };

  it('o HANDSHAKE_DISPUTE chega a persistPage mesmo sem virar registro', async () => {
    const disputeEvent = {
      id: 'evt-1',
      fullCode: 'HANDSHAKE_DISPUTE',
      orderId: 'ext-4711',
      createdAt: '2026-08-01T19:00:00.000Z',
      metadata: { disputeId: 'd-9f3a', expiresAt: '2026-08-01T19:20:00.000Z' },
    };
    const handleWebhook = jest.fn<Promise<unknown>, unknown[]>(() =>
      Promise.resolve({ records: [], channelEvents: [disputeEvent] }),
    );
    const { service } = webhookService(handleWebhook);

    await service.receiveWebhook(input);

    expect(service.persistPage).toHaveBeenCalledWith(
      expect.objectContaining({
        stream: 'webhook',
        records: [],
        channelEvents: [disputeEvent],
      }),
    );
  });

  it('adapter antigo (devolve so a lista) continua funcionando', async () => {
    const handleWebhook = jest.fn<Promise<unknown>, unknown[]>(() =>
      Promise.resolve([]),
    );
    const { service } = webhookService(handleWebhook);

    await service.receiveWebhook(input);

    expect(service.persistPage).toHaveBeenCalledWith(
      expect.objectContaining({ records: [], channelEvents: undefined }),
    );
  });

  it('com `defer` o claim leva corpo + headers e devolve ANTES do parser (P1-4)', async () => {
    // O 202 da rota do parceiro sai depois desta chamada. Se o parser (GET
    // do detalhe no iFood) rodasse aqui, o 202 voltaria a depender do
    // parceiro responder em 2 s.
    const handleWebhook = jest.fn<Promise<unknown>, unknown[]>(() =>
      Promise.resolve({ records: [], channelEvents: [] }),
    );
    const { service } = webhookService(handleWebhook);
    const body = { id: 'evt-1', code: 'PLC', orderId: 'order-1' };

    await expect(
      service.receiveWebhook({
        ...input,
        body,
        headers: { 'x-ifood-event-type': 'PLACED' },
        source: 'PARTNER',
        defer: true,
      }),
    ).resolves.toEqual({
      duplicate: false,
      deferred: true,
      receiptId: 'receipt-1',
    });

    expect(service.claimWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'PARTNER',
        deferred: {
          payload: body,
          headers: { 'x-ifood-event-type': 'PLACED' },
        },
      }),
    );
    expect(handleWebhook).not.toHaveBeenCalled();
    expect(service.persistPage).not.toHaveBeenCalled();
  });

  it('sem `defer` o claim segue sem payload e o parser roda na hora (porta generica)', async () => {
    const handleWebhook = jest.fn<Promise<unknown>, unknown[]>(() =>
      Promise.resolve([]),
    );
    const { service } = webhookService(handleWebhook);

    await service.receiveWebhook(input);

    expect(service.claimWebhook).toHaveBeenCalledWith(
      expect.not.objectContaining({ deferred: expect.anything() }),
    );
    expect(handleWebhook).toHaveBeenCalledTimes(1);
  });
});

describe('webhookReceiptRetryDelayMs: escalonamento do processador (P1-4/W7)', () => {
  const retryable = new IntegrationAdapterError(
    'IFOOD_ORDER_DETAIL_UNAVAILABLE',
    'x',
    true,
  );
  const permanent = new IntegrationAdapterError('IFOOD_ORDER_INVALID', 'x');

  it('1 s, 2 s, 4 s a partir da primeira tentativa do processador, depois desiste', () => {
    // attempts=1 e o claim da rota; o processador ve 2 na primeira falha.
    expect(webhookReceiptRetryDelayMs(2, retryable)).toBe(1_000);
    expect(webhookReceiptRetryDelayMs(3, retryable)).toBe(2_000);
    expect(webhookReceiptRetryDelayMs(4, retryable)).toBe(4_000);
    expect(
      webhookReceiptRetryDelayMs(WEBHOOK_RECEIPT_MAX_ATTEMPTS, retryable),
    ).toBeNull();
    expect(webhookReceiptRetryDelayMs(99, retryable)).toBeNull();
  });

  it('erro permanente (ou que nao e do adapter) nao e reagendado', () => {
    expect(webhookReceiptRetryDelayMs(2, permanent)).toBeNull();
    expect(webhookReceiptRetryDelayMs(2, new Error('boom'))).toBeNull();
  });

  it('o timeout do parser e retryable (withTimeout lanca IntegrationAdapterError retryable)', async () => {
    const error = await withTimeout(
      new Promise(() => {}),
      1,
      'INTEGRATION_WEBHOOK_TIMEOUT',
      'x',
    ).catch((caught: unknown) => caught);
    expect(webhookReceiptRetryDelayMs(2, error)).toBe(1_000);
  });
});

describe('pedido de canal que NASCE confirmado entra no pipeline de aceite', () => {
  it('o coletor recebe o orderId RECEM-criado, nao so o do vinculo anterior', async () => {
    // `existing` e o vinculo lido ANTES do upsert. Um pedido cujo PRIMEIRO
    // evento visto ja e CFM (o lojista confirmou no app do Gestor de Pedidos
    // antes do nosso polling) materializa com orderId NOVO e nunca era
    // empurrado para `acceptFromPartner`. Como ele nasce SENT (STATUS_MAP
    // CFM->SENT), a varredura de DRAFT tambem nao o alcancava: ficava para
    // sempre sem entrega na Central de Rotas e sem baixa de estoque — comida
    // saindo da cozinha sem nada para despachar.
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });
    const partnerConfirmedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CFM',
          totalCents: 2_500,
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2_500,
            },
          ],
        }),
      ] as never,
      1,
      undefined,
      undefined,
      partnerConfirmedSink,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(partnerConfirmedSink).toEqual(['order-new-1']);
  });

  /**
   * F12 — o pedido DESTRAVADO TARDE.
   *
   * Enquanto o vinculo esperava o operador mapear o produto, o parceiro andou:
   * o espelho mais recente ja esta em RTP/DSP. Quando o mapeamento chega, a
   * segunda passada materializa o pedido JA em SENT — e `materializedSink`
   * sozinho leva a `acceptAutomatic`, que desiste em `status !== DRAFT`. Sem o
   * coletor de comprometidos, a comanda abre, a cozinha produz, e o estoque e
   * a `DeliveryOrder` nunca acontecem: entrega invisivel na Central de Rotas e
   * inventario fechando errado.
   */
  it.each(['RTP', 'DSP'])(
    'vinculo destravado TARDE (%s) entra no pipeline de aceite, nao so no de materializacao',
    async (partnerStatus) => {
      const h = channelTx({
        // Nenhum pedido novo na pagina: e o ciclo normal depois que o operador
        // corrigiu o mapeamento e clicou sincronizar.
        pendingLinks: [{ externalId: 'ext-preso', financeSource: 'ESTIMATE' }],
        mirrorPayload: {
          status: partnerStatus,
          totalCents: 3_000,
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 3_000,
            },
          ],
        },
        productMappings: [
          {
            externalId: 'SKU-1',
            externalNameKey: null,
            localEntityId: 'product-1',
          },
        ],
      });
      const materializedSink: string[] = [];
      const partnerConfirmedSink: string[] = [];

      await linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [],
        1,
        materializedSink,
        undefined,
        partnerConfirmedSink,
      );

      expect(h.orderCreates).toHaveLength(1);
      expect(materializedSink).toEqual(['order-new-1']);
      expect(partnerConfirmedSink).toEqual(['order-new-1']);
    },
  );

  it('vinculo destravado que continua AGUARDANDO ACEITE (PLC) fica so na fila humana', async () => {
    // O contrapeso do teste acima: empurrar TODO pedido materializado para o
    // pipeline de aceite promoveria sozinho um pedido que ninguem aceitou —
    // producao e baixa de estoque de uma venda que o restaurante ainda pode
    // recusar.
    const h = channelTx({
      pendingLinks: [{ externalId: 'ext-preso', financeSource: 'ESTIMATE' }],
      mirrorPayload: {
        status: 'PLC',
        totalCents: 3_000,
        items: [
          {
            externalRef: 'SKU-1',
            name: 'Prato',
            quantity: 1,
            unitPriceCents: 3_000,
          },
        ],
      },
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });
    const materializedSink: string[] = [];
    const partnerConfirmedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [],
      1,
      materializedSink,
      undefined,
      partnerConfirmedSink,
    );

    expect(materializedSink).toEqual(['order-new-1']);
    expect(partnerConfirmedSink).toEqual([]);
  });

  it('pedido que NASCE em RTP na pagina tambem entra — o coletor nao e so do CFM', async () => {
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });
    const partnerConfirmedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'RTP',
          totalCents: 2_500,
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2_500,
            },
          ],
        }),
      ] as never,
      1,
      undefined,
      undefined,
      partnerConfirmedSink,
    );

    // UMA vez, nao duas: o coletor da materializacao e o do CFM nao podem
    // empurrar o mesmo id — duas fontes para o mesmo fato e como uma delas
    // envelhece sem ninguem perceber.
    expect(partnerConfirmedSink).toEqual(['order-new-1']);
  });
});

describe('sweepPartnerConfirmedDraftOrders — a rede de seguranca do F12', () => {
  it('varre TODO status que o parceiro ja comprometeu, nao so CFM/CONFIRMED', async () => {
    // O gancho pos-commit e a unica chance do pedido destravado tarde; um pod
    // reiniciado no meio dela o deixava sem estoque e sem rota para sempre,
    // porque o vinculo guarda o ULTIMO status visto (RTP/DSP) e nunca mais o
    // CFM que ja passou.
    const findMany = jest.fn(() => Promise.resolve([{ orderId: 'order-1' }]));
    const prisma = { channelOrderLink: { findMany } };

    const swept = await sweepPartnerConfirmedDraftOrders(prisma as never, {
      id: 'conn-1',
      tenantId: 'tenant-1',
    });

    expect(swept).toEqual(['order-1']);
    const args = findMany.mock.calls[0][0] as unknown as {
      where: { externalStatus: { in: string[] }; tenantId: string };
    };
    expect(args.where.tenantId).toBe('tenant-1');
    expect(args.where.externalStatus.in).toEqual(
      expect.arrayContaining(['CFM', 'CONFIRMED', 'RTP', 'DSP', 'SPS']),
    );
    // Derivado do STATUS_MAP, nunca de uma segunda lista escrita a mao.
    expect(args.where.externalStatus.in).toEqual([
      ...PARTNER_COMMITTED_STATUSES,
      ...PARTNER_CONCLUDED_STATUSES,
    ]);
  });

  it('alcanca tambem o pedido que NASCEU CONCLUIDO (CON/CONCLUDED)', async () => {
    // `PARTNER_COMMITTED_STATUSES` so junta os codigos que viram SENT, entao
    // CON ficava de fora POR CONSTRUCAO: o pedido nascia DELIVERED, nunca
    // esteve DRAFT nem vivo, e nenhuma varredura o reencontrava — o insumo
    // ficava no inventario para sempre.
    const findMany = jest.fn(() => Promise.resolve([{ orderId: 'order-9' }]));
    const prisma = { channelOrderLink: { findMany } };

    await sweepPartnerConfirmedDraftOrders(prisma as never, {
      id: 'conn-1',
      tenantId: 'tenant-1',
    });

    const args = findMany.mock.calls[0][0] as unknown as {
      where: {
        externalStatus: { in: string[] };
        order: { OR: Array<Record<string, unknown>> };
      };
    };
    expect(args.where.externalStatus.in).toEqual(
      expect.arrayContaining(['CON', 'CONCLUDED']),
    );
    // Rota nao se cria para pedido entregue; o que falta e a baixa de estoque.
    expect(args.where.order.OR).toEqual(
      expect.arrayContaining([
        {
          status: OrderStatus.DELIVERED,
          items: { some: { stockConsumedAt: null } },
        },
      ]),
    );
  });
});

/**
 * =====================================================================
 * INT-IFOOD-002 — o pedido que chega JA CONCLUIDO.
 * =====================================================================
 *
 * Com PLC+CFM+CON na mesma pagina de eventos o `pull` deduplica com "o ultimo
 * evento vence" e o detalhe chega CON. O `STATUS_MAP` o materializa DELIVERED
 * e `plan.awaitingAcceptance` — o UNICO portao antes da comanda — e falso,
 * porque CON nao aguarda aceite. Ate 02/09/2026 o resultado era uma comanda
 * IN_PREPARATION de um prato que o cliente ja tinha comido.
 */
describe('linkChannelOrders — pedido que nasce CONCLUIDO', () => {
  const CONCLUIDO_A_RECEBER = {
    status: 'CON',
    totalCents: 4_000,
    // `pendingCents > 0`: dinheiro que so seria recebido NA PORTA de uma
    // entrega que ja aconteceu — ninguem vai busca-lo.
    pendingCents: 4_000,
    deliveryFeeCents: 1_000,
    items: [
      {
        externalRef: 'SKU-1',
        name: 'Prato',
        quantity: 1,
        unitPriceCents: 3_000,
      },
    ],
  };

  const MAPPINGS = [
    { externalId: 'SKU-1', externalNameKey: null, localEntityId: 'product-1' },
  ];

  it('NAO abre comanda de um prato que o cliente ja comeu', async () => {
    // `SOR_POLICY_ROW` concede `ownsKitchenTickets`: a comanda so nao nasce
    // porque o pedido nasceu entregue, e nao por falta de autoridade.
    const h = channelTx({ link: null, productMappings: MAPPINGS });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(CONCLUIDO_A_RECEBER)] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(h.orderCreates[0].data.status).toBe(OrderStatus.DELIVERED);
    expect(h.ticketCreates).toHaveLength(0);
  });

  it('abre pendencia de reconciliacao CRITICA para o dinheiro a receber', async () => {
    // Liquidar a conta sozinho seria dar por recebido um valor que talvez o
    // marketplace nunca repasse. O codigo abre a pendencia e para.
    const h = channelTx({ link: null, productMappings: MAPPINGS });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(CONCLUIDO_A_RECEBER)] as never,
      1,
    );

    const issue = h.issueUpserts.find(
      (entry) => entry.create.issueType === CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
    );
    expect(issue).toBeDefined();
    expect(issue?.create.severity).toBe('CRITICAL');
    expect(issue?.create.localEntityId).toBe('order-new-1');
  });

  it('pre-pago abre a MESMA pendencia como WARNING (so conferir)', async () => {
    // `pendingCents === 0`: o marketplace ja recebeu do cliente e a conta
    // nasce PAID. Ha o que conferir, nao ha dinheiro perdido na porta.
    const h = channelTx({ link: null, productMappings: MAPPINGS });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ ...CONCLUIDO_A_RECEBER, pendingCents: 0 })] as never,
      1,
    );

    const issue = h.issueUpserts.find(
      (entry) => entry.create.issueType === CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
    );
    expect(issue?.create.severity).toBe('WARNING');
  });

  it('pedido que NAO nasce concluido segue abrindo comanda e sem pendencia', async () => {
    // A guarda e do caso CON, e so dele: um CFM continua exatamente como era.
    const h = channelTx({ link: null, productMappings: MAPPINGS });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ ...CONCLUIDO_A_RECEBER, status: 'CFM' })] as never,
      1,
    );

    expect(h.ticketCreates.length).toBeGreaterThan(0);
    expect(
      h.issueUpserts.some(
        (entry) =>
          entry.create.issueType === CHANNEL_ORDER_BORN_CONCLUDED_ISSUE,
      ),
    ).toBe(false);
  });
});

/**
 * =====================================================================
 * F11 — a venda do canal vira CONTA (o consumidor de `mayCreateBilling`).
 * =====================================================================
 */
describe('linkChannelOrders — conta do pedido de canal', () => {
  const RECEBIVEL = {
    status: 'CFM',
    totalCents: 4_000,
    // `pendingCents > 0`: o cliente paga na porta. E o caso que quebrava —
    // `completeDelivery` recusa a baixa de uma entrega sem conta vinculada.
    pendingCents: 4_000,
    deliveryFeeCents: 1_000,
    items: [
      {
        externalRef: 'SKU-1',
        name: 'Prato',
        quantity: 1,
        unitPriceCents: 3_000,
      },
    ],
  };

  const MAPPINGS = [
    { externalId: 'SKU-1', externalNameKey: null, localEntityId: 'product-1' },
  ];

  it('SEM `ownsBilling` nenhuma conta nasce — o espelho continua espelho', async () => {
    const h = channelTx({ link: null, productMappings: MAPPINGS });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(RECEBIVEL)] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(h.billCreates).toHaveLength(0);
    expect(h.billItemCreates).toHaveLength(0);
  });

  it('COM `ownsBilling` nasce UMA conta, com as duas invariantes fechadas', async () => {
    const h = channelTx({
      link: null,
      policy: BILLING_POLICY_ROW,
      productMappings: MAPPINGS,
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(RECEBIVEL)] as never,
      1,
    );

    expect(h.billCreates).toHaveLength(1);
    const conta = h.billCreates[0].data;
    expect(conta.tenantId).toBe('tenant-1');
    expect(conta.branchId).toBe('branch-1');
    expect(conta.orderId).toBe('order-new-1');
    expect(conta.status).toBe(BillStatus.PAYMENT_REQUESTED);
    // total = subtotal + taxa de servico - desconto (a formula que
    // `recalculateBill` recomputa e que o laudo `bills_integrity` confere).
    expect(conta.totalCents).toBe(4_000);
    expect(conta.subtotalCents).toBe(4_000);
    expect(conta.serviceFeeCents).toBe(0);
    expect(conta.discountCents).toBe(0);
    // subtotal = SOMA das linhas: item + taxa de entrega.
    const linhas = h.billItemCreates;
    expect(linhas).toHaveLength(2);
    expect(
      linhas.reduce((total, linha) => total + Number(linha.totalCents), 0),
    ).toBe(4_000);
    expect(linhas.map((linha) => linha.nameSnapshot)).toEqual([
      'Produto local',
      'Taxa de entrega',
    ]);
    // Escopo do tenant em TODA linha filha: uma conta com item de outro
    // cliente e o pior tipo de vazamento, porque parece dinheiro legitimo.
    expect(linhas.every((linha) => linha.tenantId === 'tenant-1')).toBe(true);
  });

  /*
   * RE-EXPRESSO EM 29/08/2026, pelo mesmo motivo do caso gemeo em
   * `channel-order-review.service.spec.ts`: `PaymentMethod.CHANNEL_PREPAID`
   * passou a existir e o pre-pago ganha conta JA PAGA, com a linha de pagamento
   * na mesma transacao.
   *
   * O que a regra antiga protegia continua protegido — o perigo nunca foi a
   * conta existir, foi ela nascer com SALDO EM ABERTO e fazer `completeDelivery`
   * cobrar na porta um dinheiro que o aplicativo ja cobrou. A assercao passou a
   * dizer isso diretamente.
   */
  it('PRE-PAGO no marketplace ganha conta JA PAGA, com a linha do repasse', async () => {
    const h = channelTx({
      link: null,
      policy: BILLING_POLICY_ROW,
      productMappings: MAPPINGS,
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ ...RECEBIVEL, pendingCents: 0 })] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(h.billCreates).toHaveLength(1);
    const conta = h.billCreates[0].data;
    expect(conta.paidCents).toBe(conta.totalCents);
    expect(h.channelPaymentCreates).toHaveLength(1);
    expect(h.channelPaymentCreates[0].data.method).toBe(
      PaymentMethod.CHANNEL_PREPAID,
    );
  });

  it('pedido SEM `pendingCents` (o parceiro nao disse) tambem nao ganha conta', async () => {
    const h = channelTx({
      link: null,
      policy: BILLING_POLICY_ROW,
      productMappings: MAPPINGS,
    });
    const semPendente: Args = { ...RECEBIVEL };
    delete semPendente.pendingCents;

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(semPendente)] as never,
      1,
    );

    expect(h.billCreates).toHaveLength(0);
  });

  it('materializes a fully subsidized order with an empty consumer receivable, never a fake payment', async () => {
    const h = channelTx({
      link: null,
      policy: BILLING_POLICY_ROW,
      productMappings: MAPPINGS,
    });
    const raw = ifoodOrderFixture();
    raw.id = 'ext-1';
    raw.items[0].unitPrice = 30;
    raw.items[0].totalPrice = 30;
    raw.total = {
      subTotal: 30,
      deliveryFee: 10,
      additionalFees: 0,
      benefits: 40,
      orderAmount: 0,
    };
    raw.benefits = [
      {
        target: 'CART',
        value: 30,
        sponsorshipValues: [{ name: 'IFOOD', value: 30 }],
      },
      {
        target: 'DELIVERY_FEE',
        value: 10,
        sponsorshipValues: [{ name: 'IFOOD', value: 10 }],
      },
    ];
    raw.payments.prepaid = 0;
    raw.payments.methods = [];
    const payload = {
      ...RECEBIVEL,
      totalCents: 0,
      pendingCents: 0,
      fiscalContext: captureIfoodFiscalSnapshot(raw, {
        ...CONNECTION,
        connectionId: CONNECTION.id,
      }),
    };
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(payload)] as never,
      1,
    );
    expect(h.billCreates).toHaveLength(1);
    expect(h.billCreates[0].data).toMatchObject({
      status: BillStatus.PAID,
      subtotalCents: 3000,
      discountCents: 3000,
      totalCents: 0,
      paidCents: 0,
    });
    expect(h.channelPaymentCreates).toHaveLength(0);
  });

  it('pedido AGUARDANDO ACEITE (PLC) nao ganha conta: a venda ainda pode ser recusada', async () => {
    const h = channelTx({
      link: null,
      policy: BILLING_POLICY_ROW,
      productMappings: MAPPINGS,
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ ...RECEBIVEL, status: 'PLC' })] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(h.billCreates).toHaveLength(0);
  });

  it('REPLAY do mesmo evento nao cria uma segunda conta', async () => {
    // O vinculo ja tem `orderId`: a materializacao nao roda de novo, e e ela
    // que abre a conta. `Bill.orderId` unico e o segundo cinto no banco.
    const h = channelTx({ policy: BILLING_POLICY_ROW });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(RECEBIVEL)] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(0);
    expect(h.billCreates).toHaveLength(0);
    expect(h.upserts[0].update.materializedAt).toEqual(
      existingLink().materializedAt,
    );
  });
});

describe('agendado SEM preparationStartDateTime na materializacao', () => {
  /**
   * O campo e OPCIONAL no payload do parceiro. Os TRES caminhos de aceite ja
   * caiam para a janela de entrega (`resolveScheduledPreparationStart`); so a
   * materializacao usava o campo CRU. Consequencia: pedido confirmado fora do
   * nosso sistema (status CFM na primeira leitura) abria comanda AGORA para
   * uma entrega prometida para amanha as 20h — violacao literal do criterio
   * de homologacao "nunca iniciar o preparo antes da hora" — e ainda deixava
   * `preparationStartAt` NULL no vinculo, o que tirava o pedido do tick de
   * agendados e liberava o botao "Avisar que esta pronto".
   */
  const amanha = () =>
    new Date(Date.now() + 26 * 60 * 60 * 1_000).toISOString();

  function scheduledPayload(): Args {
    return {
      status: 'CONFIRMED',
      displayId: '#77',
      totalCents: 5_000,
      orderTiming: 'SCHEDULED',
      scheduledTo: amanha(),
      // preparationStartAt AUSENTE de proposito.
      preparationStartAt: null,
      items: [
        {
          externalRef: 'SKU-1',
          name: 'Pizza',
          quantity: 1,
          unitPriceCents: 5_000,
        },
      ],
    };
  }

  it('nao abre comanda agora e GRAVA a hora resolvida no vinculo', async () => {
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord(scheduledPayload())] as never,
      1,
    );

    // A venda existe (o parceiro ja confirmou)...
    expect(h.orderCreates).toHaveLength(1);
    // ...mas a comanda NAO abre: o tick de agendados abre na hora certa.
    expect(h.ticketCreates).toHaveLength(0);
    // E o vinculo guarda a hora RESOLVIDA — com NULL ali, o tick nunca
    // elegeria o pedido e ele ficaria sem comanda para sempre, com o botao
    // "Avisar que esta pronto" liberado ~24h antes do combinado.
    const patch: Args = h.upserts[0]?.update ?? {};
    expect(patch.preparationStartAt).toBeInstanceOf(Date);
    expect(patch.orderTiming).toBe('SCHEDULED');
  });
});

describe('applyChannelDisputeEvents (Plataforma de Negociacao)', () => {
  const DISPUTE_EVENT = {
    id: 'evt-9',
    code: 'HSD',
    fullCode: 'HANDSHAKE_DISPUTE',
    orderId: 'ext-1',
    createdAt: '2026-07-31T12:00:00.000Z',
    metadata: {
      disputeId: 'disp-1',
      action: 'ACCEPT_OR_REJECT',
      expiresAt: '2026-07-31T12:10:00.000Z',
      handshakeType: 'AFTER_DELIVERY',
    },
  };

  it('HANDSHAKE_DISPUTE abre a disputa OPEN ligada ao pedido local e anuncia', async () => {
    const h = channelTx();
    const announcements: ChannelDisputeAnnouncement[] = [];

    const applied = await applyChannelDisputeEvents(
      h.tx as never,
      CONNECTION,
      [DISPUTE_EVENT],
      announcements,
    );

    expect(applied).toBe(1);
    expect(h.disputeCreates).toHaveLength(1);
    const created = h.disputeCreates[0].data;
    expect(created).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      orderId: 'order-1',
      externalId: 'ext-1',
      disputeId: 'disp-1',
      action: 'ACCEPT_OR_REJECT',
      scenario: 'AFTER_DELIVERY',
      status: 'OPEN',
    });
    expect(created.expiresAt).toBeInstanceOf(Date);
    // Metadata integral preservado como evidencia.
    expect(asRecord(asRecord(created.payload).metadata).disputeId).toBe(
      'disp-1',
    );
    // Quem emite 'channel.dispute' e o chamador, POS-commit.
    expect(announcements).toEqual([
      { disputeId: 'disp-1', orderId: 'order-1' },
    ]);
  });

  it('reentrega da MESMA disputa nao reabre nem reanuncia (status intocado)', async () => {
    const h = channelTx({
      dispute: { id: 'row-1', status: 'ACCEPTED', resolution: null },
    });
    const announcements: ChannelDisputeAnnouncement[] = [];

    await applyChannelDisputeEvents(
      h.tx as never,
      CONNECTION,
      [DISPUTE_EVENT],
      announcements,
    );

    expect(h.disputeCreates).toHaveLength(0);
    expect(h.disputeUpdates).toHaveLength(1);
    // Refresca evidencia/prazo, NUNCA o status: reabrir apagaria a resposta.
    expect('status' in h.disputeUpdates[0].data).toBe(false);
    expect(announcements).toHaveLength(0);
  });

  it('HANDSHAKE_SETTLEMENT resolve para SETTLED preservando a resposta anterior', async () => {
    const h = channelTx({
      dispute: {
        id: 'row-1',
        status: 'ACCEPTED',
        resolution: { response: { kind: 'ACCEPT' } },
      },
    });
    const announcements: ChannelDisputeAnnouncement[] = [];

    await applyChannelDisputeEvents(
      h.tx as never,
      CONNECTION,
      [
        {
          ...DISPUTE_EVENT,
          fullCode: 'HANDSHAKE_SETTLEMENT',
          metadata: { disputeId: 'disp-1', status: 'SETTLED_OK' },
        },
      ],
      announcements,
    );

    expect(h.disputeUpdates).toHaveLength(1);
    const { where, data } = h.disputeUpdates[0];
    expect(where).toEqual({ id: 'row-1', tenantId: 'tenant-1' });
    expect(data.status).toBe('SETTLED');
    // Settlement de disputa JA respondida: a resposta fica, a resolucao entra.
    const resolution = asRecord(data.resolution);
    expect(resolution.response).toEqual({ kind: 'ACCEPT' });
    expect(resolution.settlement).toEqual({
      disputeId: 'disp-1',
      status: 'SETTLED_OK',
    });
    expect(announcements).toHaveLength(1);
  });
});

describe('a disputa e lida pela chave da CONEXAO, nunca pelo disputeId global', () => {
  it('findUnique usa connectionId_disputeId — dois tenants no mesmo merchant nao colidem', async () => {
    // Com a chave global, a leitura escopada por tenant devolvia null para o
    // SEGUNDO tenant que recebesse a mesma disputa do mesmo merchant de
    // sandbox; o `create` estourava P2002 DENTRO da transacao da pagina, a
    // pagina inteira revertia e o run ia a FAILED. Como nada era confirmado,
    // o evento voltava em todo polling e a sincronizacao travava em loop.
    const h = channelTx();

    await applyChannelDisputeEvents(
      h.tx as never,
      CONNECTION,
      [
        {
          id: 'evt-9',
          fullCode: 'HANDSHAKE_DISPUTE',
          orderId: 'ext-1',
          createdAt: '2026-07-31T12:00:00.000Z',
          metadata: { disputeId: 'd-9f3a', expiresAt: '2026-07-31T12:20:00Z' },
        },
      ],
      [],
    );

    const lookup = h.tx.channelOrderDispute.findUnique.mock.calls.at(0)?.at(0);
    const where = lookup?.where;
    expect(where?.tenantId).toBe('tenant-1');
    expect(asRecord(where?.connectionId_disputeId)).toEqual({
      connectionId: 'conn-1',
      disputeId: 'd-9f3a',
    });
  });
});

describe('CANCELLATION_REQUEST_FAILED chega a timeline do vinculo', () => {
  it('o evento entra em logisticsEvents e o pedido materializado emite order.updated', async () => {
    const h = channelTx();
    const updatedSink: string[] = [];

    const applied = await applyChannelLogisticsEvents(
      h.tx as never,
      CONNECTION,
      [
        {
          id: 'evt-c1',
          code: 'CRF',
          fullCode: 'CANCELLATION_REQUEST_FAILED',
          orderId: 'ext-1',
          createdAt: '2026-07-31T13:00:00.000Z',
          metadata: null,
        },
      ],
      updatedSink,
    );

    // A recusa LOCAL nao reverte (nenhum order.updateMany): o operador ve na
    // linha do tempo que o parceiro nao aceitou o cancelamento.
    expect(applied).toBe(1);
    expect(h.orderUpdates).toHaveLength(0);
    expect(h.linkUpdates).toHaveLength(1);
    expect(h.linkUpdates[0].data.logisticsEvents).toEqual([
      {
        fullCode: 'CANCELLATION_REQUEST_FAILED',
        at: '2026-07-31T13:00:00.000Z',
      },
    ]);
    expect(updatedSink).toEqual(['order-1']);
  });
});

/**
 * O diario de comandos nao pode ter buraco sem saida: IN_FLIGHT e um CLAIM,
 * nao um estado terminal — um processo que morre (deploy do Railway) entre o
 * claim e a escrita do desfecho deixava o comando IN_FLIGHT para sempre, e um
 * ACCEPT_ORDER preso assim significa o iFood cancelando por decurso um pedido
 * que a cozinha ja produz.
 */
describe('drainProviderCommands: lease do claim IN_FLIGHT', () => {
  const CONN = { id: 'conn-1', tenantId: 'tenant-1' };

  function drainHarness() {
    const requeues: UpdateArgs[] = [];
    const prisma = {
      $queryRaw: jest.fn(() => Promise.resolve([])),
      // O kill switch le status + politica ANTES de qualquer envio: o
      // harness responde "viva e com autoridade" para os cenarios de lease.
      integrationConnection: {
        findUnique: jest.fn<Promise<{ status: string }>, [FindArgs]>(() =>
          Promise.resolve({ status: 'ACTIVE' }),
        ),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn<Promise<PolicyRow>, [FindArgs]>(() =>
          Promise.resolve(SOR_POLICY_ROW),
        ),
      },
      providerCommandJournal: {
        updateMany: jest.fn((args: UpdateArgs) => {
          requeues.push(args);
          return Promise.resolve({ count: 1 });
        }),
        findMany: jest.fn<Promise<Args[]>, [FindArgs]>(() =>
          Promise.resolve([]),
        ),
        update: jest.fn<Promise<Args>, [UpdateArgs]>(() => Promise.resolve({})),
      },
    };
    const adapter = {
      supportedCommands: ['ACCEPT_ORDER'],
      sendCommand: jest.fn<Promise<{ kind: string }>, unknown[]>(() =>
        Promise.resolve({ kind: 'SUCCESS' }),
      ),
    };
    return { prisma, adapter, requeues };
  }

  it('retém como FAILED o aceite com claim expirado e efeito desconhecido, ANTES de drenar', async () => {
    const h = drainHarness();
    const now = new Date('2026-07-31T12:00:00.000Z');

    await drainProviderCommands(
      h.prisma as never,
      h.adapter as never,
      {} as never,
      CONN,
      now,
    );

    // O reaper e a PRIMEIRA escrita do drain.
    expect(h.requeues[0]).toEqual({
      where: {
        tenantId: 'tenant-1',
        connectionId: 'conn-1',
        status: 'IN_FLIGHT',
        // FILTRADO PELOS TIPOS QUE ESTE ADAPTER ENVIA, igual a eleicao logo
        // depois. O reaper so recupera claims DELE, e ha `IN_FLIGHT` no diario
        // que nunca foi claim nenhum: o recibo que a publicacao de catalogo
        // grava antes do POST de secao. Rebaixa-lo a PENDING apagaria a duvida
        // que ele guarda, e a publicacao seguinte leria "nada foi criado la".
        type: { in: ['ACCEPT_ORDER'] },
        updatedAt: {
          lt: new Date(now.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
        },
      },
      data: {
        status: 'FAILED',
        lastError: 'PROVIDER_COMMAND_OUTCOME_UNKNOWN_AFTER_CLAIM_EXPIRY',
        lastErrorAt: now,
        nextAttemptAt: null,
      },
    });
    // A duvida fica preservada ANTES da eleicao: lease expirado nao prova
    // que o parceiro deixou de receber o aceite.
    const requeueOrder =
      h.prisma.providerCommandJournal.updateMany.mock.invocationCallOrder[0];
    const electionOrder =
      h.prisma.providerCommandJournal.findMany.mock.invocationCallOrder[0];
    expect(requeueOrder).toBeLessThan(electionOrder);
  });

  it('adapter sem comandos suportados: drain silencioso, sem reaper orfao', async () => {
    const h = drainHarness();
    await drainProviderCommands(
      h.prisma as never,
      {
        supportedCommands: [],
        sendCommand: jest.fn<Promise<{ kind: string }>, unknown[]>(),
      } as never,
      {} as never,
      CONN,
      new Date(),
    );
    expect(h.prisma.providerCommandJournal.updateMany).not.toHaveBeenCalled();
  });

  it('limits production queue election to approved modules and never replays a live Review response', async () => {
    const h = drainHarness();
    const now = new Date();
    const adapter = {
      ...h.adapter,
      provider: 'ifood',
      supportedCommands: [
        'ACCEPT_ORDER',
        'ANSWER_REVIEW',
        'PAUSE_CATALOG_ITEM',
      ],
    };
    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {
        ifoodProductionExecution: true,
        executionRevision: 3,
        config: { merchantId: 'merchant' },
      } as never,
      CONN,
      now,
      ['REVIEW'],
    );
    expect(h.requeues[0]).toMatchObject({
      where: {
        tenantId: 'tenant-1',
        connectionId: 'conn-1',
        type: 'ANSWER_REVIEW',
        status: 'IN_FLIGHT',
        payload: { path: ['via'], equals: 'live' },
      },
      data: {
        status: 'FAILED',
        lastError: 'IFOOD_REVIEW_LIVE_OUTCOME_UNKNOWN',
      },
    });
    expect(h.requeues[1]).toMatchObject({
      where: {
        type: { in: ['ANSWER_REVIEW'] },
        executionRevision: 3,
        merchantRef: 'merchant',
        AND: [expect.any(Object)],
      },
      data: { status: 'PENDING' },
    });
    expect(
      h.prisma.providerCommandJournal.findMany.mock.calls[0]?.[0],
    ).toMatchObject({
      where: {
        type: { in: ['ANSWER_REVIEW'] },
        executionRevision: 3,
        merchantRef: 'merchant',
        AND: [expect.any(Object)],
      },
    });
    expect(adapter.sendCommand).not.toHaveBeenCalled();
  });
});

/**
 * O CENARIO QUE MOTIVOU O DIARIO, ponta a ponta e com o diario de verdade
 * mudando de estado entre as passagens.
 *
 * A prova do nivel da decisao vive em `provider-command-journal.spec.ts`. Aqui
 * a pergunta e outra e so o drain responde: depois de um comando aceito pelo
 * parceiro cuja resposta se perdeu, a PROXIMA passagem do escoamento ainda
 * alcanca aquele comando? O defeito real nunca foi a funcao de transicao
 * isolada — foi o laco que relia o diario e disparava de novo.
 */
describe('drainProviderCommands: timeout depois do parceiro aceitar', () => {
  const CONN = { id: 'conn-1', tenantId: 'tenant-1' };

  type JournalRow = {
    id: string;
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    executionRevision: number | null;
    status: string;
    type: string;
    externalId: string;
    idempotencyKey: string;
    attempts: number;
    maxAttempts: number;
    payload: unknown;
    providerRef: string | null;
    lastError: string | null;
    lastErrorAt: Date | null;
    nextAttemptAt: Date | null;
    respondedAt: Date | null;
    createdAt: Date;
    sequence: bigint;
    updatedAt: Date;
  };

  function row(overrides: Partial<JournalRow> = {}): JournalRow {
    return {
      id: 'cmd-1',
      tenantId: CONN.tenantId,
      branchId: 'branch-1',
      connectionId: CONN.id,
      merchantRef: 'merchant-1',
      executionRevision: null,
      status: 'PENDING',
      type: 'DISPATCH_ORDER',
      externalId: 'order-1',
      idempotencyKey: 'chave-estavel-1',
      attempts: 0,
      maxAttempts: 5,
      payload: null,
      providerRef: null,
      lastError: null,
      lastErrorAt: null,
      nextAttemptAt: null,
      respondedAt: null,
      createdAt: new Date('2026-07-31T11:00:00.000Z'),
      sequence: 1n,
      updatedAt: new Date('2026-07-31T11:00:00.000Z'),
      ...overrides,
    };
  }

  /** O vinculo como a trava 3 na saida o le (`partnerSignalHeld`). */
  type StoredLink = {
    connectionId: string;
    externalId: string;
    externalStatus: string;
    logisticsEvents: Array<{ fullCode: string; at: string }>;
  };

  /**
   * Diario com ESTADO: `findMany` reavalia a linha a cada passagem, que e a
   * unica forma de a segunda chamada ao drain contar alguma coisa.
   *
   * `link.current` e o vinculo do pedido (mutavel entre passagens): so volta
   * quando a linha do tempo tem o pedido do cliente, como o `array_contains`.
   */
  function journalHarness(seed: JournalRow, stored: StoredLink | null = null) {
    const rows = [seed];
    const link = { current: stored };
    const client = {
      channelOrderLink: {
        findFirst: jest.fn(() =>
          Promise.resolve(
            link.current?.logisticsEvents.some(
              (event) => event.fullCode === 'CONSUMER_CANCELLATION_REQUESTED',
            )
              ? link.current
              : null,
          ),
        ),
      },
      $queryRaw: jest.fn((query: { strings: readonly string[] }) =>
        Promise.resolve(
          query.strings.join('').includes('SELECT cmd."id"')
            ? rows.map(({ id }) => ({ id }))
            : [{ id: CONN.id }],
        ),
      ),
      integrationConnection: {
        findUnique: jest.fn(() => Promise.resolve({ status: 'ACTIVE' })),
        findFirst: jest.fn((args: FindArgs) =>
          Promise.resolve(
            args.where?.id === CONN.id &&
              args.where.tenantId === CONN.tenantId &&
              args.where.branchId === seed.branchId
              ? {
                  ...CONN,
                  branchId: seed.branchId,
                  provider: 'ifood',
                  status: 'ACTIVE',
                  executionRevision: 1,
                  config: { merchantId: seed.merchantRef },
                }
              : null,
          ),
        ),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn(() => Promise.resolve(SOR_POLICY_ROW)),
      },
      providerCommandJournal: {
        count: jest.fn(() => Promise.resolve(0)),
        findFirst: jest.fn((args: FindArgs) => {
          const where = args.where ?? {};
          // Este harness tem UMA linha; nao existe predecessor distinto.
          // A concorrencia entre linhas e provada pela suite PostgreSQL.
          if (typeof where.id !== 'string') return Promise.resolve(null);
          return Promise.resolve(
            rows.find((item) => {
              const matchesIdentity = (
                [
                  'id',
                  'tenantId',
                  'branchId',
                  'connectionId',
                  'merchantRef',
                  'executionRevision',
                  'type',
                  'externalId',
                  'idempotencyKey',
                  'status',
                  'attempts',
                ] as const
              ).every(
                (field) =>
                  where[field] === undefined || item[field] === where[field],
              );
              const due = where.OR as
                Array<{ nextAttemptAt: null | { lte: Date } }> | undefined;
              return (
                matchesIdentity &&
                (!due ||
                  due.some(({ nextAttemptAt }) =>
                    nextAttemptAt === null
                      ? item.nextAttemptAt === null
                      : item.nextAttemptAt !== null &&
                        item.nextAttemptAt <= nextAttemptAt.lte,
                  ))
              );
            }) ?? null,
          );
        }),
        updateMany: jest.fn((args: UpdateArgs) => {
          // O reaper (status IN_FLIGHT + updatedAt antigo) e o claim (id +
          // status PENDING) entram pelo mesmo metodo; o filtro os separa.
          const where = args.where;
          const target = rows.filter((item) => {
            if (where.id && item.id !== where.id) return false;
            if (where.status && item.status !== where.status) return false;
            const type = where.type as string | { in: string[] } | undefined;
            if (
              type &&
              (typeof type === 'string'
                ? item.type !== type
                : !type.in.includes(item.type))
            )
              return false;
            if (where.updatedAt) {
              const bound = (where.updatedAt as { lt: Date }).lt;
              if (item.updatedAt.getTime() >= bound.getTime()) return false;
            }
            return true;
          });
          for (const item of target) {
            Object.assign(item, args.data);
          }
          return Promise.resolve({ count: target.length });
        }),
        findMany: jest.fn((args: FindArgs) => {
          const where = (args.where ?? {}) as Args & {
            type?: string | { in: string[] };
            OR?: Array<{ nextAttemptAt: null | { lte: Date } }>;
          };
          const now = where.OR?.[1]?.nextAttemptAt as { lte: Date } | undefined;
          return Promise.resolve(
            rows.filter((item) => {
              if (item.status !== where.status) return false;
              if (
                where.type &&
                (typeof where.type === 'string'
                  ? item.type !== where.type
                  : !where.type.in.includes(item.type))
              ) {
                return false;
              }
              if (!item.nextAttemptAt) return true;
              return !!now && item.nextAttemptAt.getTime() <= now.lte.getTime();
            }),
          );
        }),
        update: jest.fn((args: UpdateArgs) => {
          const target = rows.find((item) => item.id === args.where.id);
          if (target) Object.assign(target, args.data);
          return Promise.resolve(target ?? {});
        }),
      },
    };
    const prisma = {
      ...client,
      $transaction: jest.fn(
        (callback: (tx: typeof client) => Promise<unknown>) => callback(client),
      ),
    };
    return { prisma, rows, link };
  }

  const first = new Date('2026-07-31T12:00:00.000Z');
  /** Bem depois de qualquer backoff: nada aqui falha por espera. */
  const later = new Date('2026-07-31T13:00:00.000Z');

  it('claim orfao de despacho vira UNKNOWN sem novo envio, mesmo depois de outro ciclo', async () => {
    const h = journalHarness(row({ status: 'IN_FLIGHT' }));
    const adapter = {
      supportedCommands: ['DISPATCH_ORDER'],
      sendCommand: jest.fn(() => Promise.resolve({ kind: 'SUCCESS' })),
    };
    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      first,
    );
    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      later,
    );
    expect(adapter.sendCommand).not.toHaveBeenCalled();
    expect(h.rows[0]).toMatchObject({
      status: 'FAILED',
      lastError: 'PROVIDER_COMMAND_OUTCOME_UNKNOWN_AFTER_CLAIM_EXPIRY',
      lastErrorAt: first,
      nextAttemptAt: null,
      respondedAt: null,
      idempotencyKey: 'chave-estavel-1',
    });
  });

  it('claim orfao de ACK replay-safe volta a PENDING e pode concluir no mesmo ciclo', async () => {
    const h = journalHarness(
      row({ status: 'IN_FLIGHT', type: 'ACKNOWLEDGE_EVENTS' }),
    );
    const adapter = {
      supportedCommands: ['ACKNOWLEDGE_EVENTS'],
      sendCommand: jest.fn(() =>
        Promise.resolve({ kind: 'SUCCESS', providerRef: 'ack-events' }),
      ),
    };
    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      first,
    );
    expect(adapter.sendCommand).toHaveBeenCalledTimes(1);
    expect(h.rows[0]).toMatchObject({
      status: 'SUCCEEDED',
      providerRef: 'ack-events',
      lastError: null,
    });
    expect(h.prisma.providerCommandJournal.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: CONN.tenantId,
        connectionId: CONN.id,
        status: 'IN_FLIGHT',
        type: { in: ['ACKNOWLEDGE_EVENTS'] },
        updatedAt: {
          lt: new Date(first.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
        },
      },
      data: { status: 'PENDING' },
    });
  });

  it('nao reexecuta no parceiro o comando cuja resposta se perdeu', async () => {
    const h = journalHarness(row());
    /** O que o parceiro efetivamente aplicou, do lado de la. */
    const partnerEffects: string[] = [];
    const adapter = {
      supportedCommands: ['DISPATCH_ORDER'],
      sendCommand: jest.fn(async (_context: unknown, command: Args) => {
        // O PARCEIRO ACEITA — o efeito acontece do outro lado.
        partnerEffects.push(String(command.type));
        // ...e a resposta se perde no caminho de volta. Timeout nao e recusa:
        // o adapter nao marca `neverDispatched`, entao o desfecho e UNKNOWN.
        throw new Error('socket hang up');
      }),
    };

    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      first,
    );
    // O sistema tenta de novo: nova passagem do escoamento, relendo o diario.
    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      later,
    );

    // A AFIRMACAO QUE IMPORTA: o parceiro despachou UMA vez.
    expect(partnerEffects).toEqual(['DISPATCH_ORDER']);
    expect(adapter.sendCommand).toHaveBeenCalledTimes(1);

    // E o recibo convergiu para um estado que nao se repete sozinho e nao
    // finge conclusao: nem SUCCEEDED (nao sabemos), nem PENDING (dispararia
    // de novo), nem REJECTED (afirmaria que o parceiro recusou).
    expect(h.rows[0].status).toBe('FAILED');
    expect(h.rows[0].nextAttemptAt).toBeNull();
    expect(h.rows[0].respondedAt).toBeNull();
    expect(h.rows[0].lastError).toContain('socket hang up');
    // A chave nao muda: uma reemissao deliberada e uma decisao humana com
    // `attemptEpoch`, nunca um efeito colateral da retentativa.
    expect(h.rows[0].idempotencyKey).toBe('chave-estavel-1');
  });

  /**
   * A METADE QUE IMPEDE A TROCA RUIM. Parar em toda duvida trocaria pedido
   * duplicado por pedido perdido, que e pior: aqui o parceiro recusou na porta
   * (503), o comando comprovadamente nao chegou, e ele TEM de sair depois.
   */
  it('ainda entrega o comando que o parceiro recusou na porta', async () => {
    const h = journalHarness(row());
    const partnerEffects: string[] = [];
    const adapter = {
      supportedCommands: ['DISPATCH_ORDER'],
      sendCommand: jest.fn((_context: unknown, command: Args) => {
        if (adapter.sendCommand.mock.calls.length === 1) {
          // 5xx: recusa na porta. Nada foi aplicado do outro lado.
          return Promise.resolve({ kind: 'TRANSIENT', error: 'HTTP 503' });
        }
        partnerEffects.push(String(command.type));
        return Promise.resolve({ kind: 'SUCCESS', providerRef: 'ack-1' });
      }),
    };

    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      first,
    );
    expect(h.rows[0].status).toBe('PENDING');
    expect(h.rows[0].nextAttemptAt).not.toBeNull();

    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      later,
    );

    expect(adapter.sendCommand).toHaveBeenCalledTimes(2);
    expect(partnerEffects).toEqual(['DISPATCH_ORDER']);
    expect(h.rows[0].status).toBe('SUCCEEDED');
    expect(h.rows[0].providerRef).toBe('ack-1');
  });

  // All six catalog mutations now stop at the first unknown async effect;
  // catalog-command-batch.spec and its PG suite prove settlement and ordering.

  /*
   * REQUEST_CANCELLATION recusado pelo parceiro nao pode ser mudo: o pedido
   * esta CANCELLED aqui e VIVO la. O drain abre a pendencia CRITICAL com o
   * motivo do parceiro — e o "Reabrir pedido" da tela le exatamente ela.
   */
  it('REQUEST_CANCELLATION rejeitado (4xx) abre CANCELLATION_REFUSED_BY_PARTNER com o motivo', async () => {
    const h = journalHarness(
      row({
        type: 'REQUEST_CANCELLATION',
        payload: {
          code: '501',
          description: 'Acabou',
          orderId: 'order-local-1',
        },
      }),
    );
    const issueUpserts: UpsertArgs[] = [];
    const prisma = {
      ...h.prisma,
      integrationReconciliationIssue: {
        upsert: jest.fn((args: UpsertArgs) => {
          issueUpserts.push(args);
          return Promise.resolve(args);
        }),
      },
    };
    const adapter = {
      supportedCommands: ['REQUEST_CANCELLATION'],
      sendCommand: jest.fn(() =>
        Promise.resolve({
          kind: 'PERMANENT',
          error: 'HTTP 400: cancellation window expired',
        }),
      ),
    };

    await drainProviderCommands(
      prisma as never,
      adapter as never,
      {} as never,
      CONN,
      first,
    );

    expect(h.rows[0].status).toBe('REJECTED');
    expect(issueUpserts).toHaveLength(1);
    expect(issueUpserts[0].create).toMatchObject({
      tenantId: 'tenant-1',
      issueType: 'CANCELLATION_REFUSED_BY_PARTNER',
      severity: 'CRITICAL',
      externalId: 'order-1',
      localEntityId: 'order-local-1',
      actual: {
        commandStatus: 'REJECTED',
        partnerReason: 'HTTP 400: cancellation window expired',
      },
    });
    // A pendencia REABRE se ja existia resolvida (uma segunda recusa).
    expect(issueUpserts[0].update).toMatchObject({
      status: 'OPEN',
      resolvedAt: null,
    });
  });

  it('outro comando rejeitado NAO abre a pendencia de cancelamento', async () => {
    const h = journalHarness(row({ type: 'DISPATCH_ORDER' }));
    const upsert = jest.fn();
    const prisma = {
      ...h.prisma,
      integrationReconciliationIssue: { upsert },
    };
    await drainProviderCommands(
      prisma as never,
      {
        supportedCommands: ['DISPATCH_ORDER'],
        sendCommand: jest.fn(() =>
          Promise.resolve({ kind: 'PERMANENT', error: 'HTTP 409' }),
        ),
      } as never,
      {} as never,
      CONN,
      first,
    );
    expect(h.rows[0].status).toBe('REJECTED');
    expect(upsert).not.toHaveBeenCalled();
  });

  /**
   * TRAVA 3 NA SAIDA (H1-1 da conta de teste local, 16/11/2026): o
   * readyToPickup entrou na fila pelo toque e o pedido de cancelamento do
   * cliente chegou pelo polling ANTES do escoamento. Antes, 5 de 5 sairam de
   * 85 a 202 ms depois de a API gravar o CONSUMER_CANCELLATION_REQUESTED.
   */
  it('o readyToPickup na fila nao sai com o pedido de cancelamento do cliente aberto; a negativa do parceiro solta', async () => {
    const requested = {
      fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
      at: '2026-07-31T11:59:00.000Z',
    };
    const h = journalHarness(row({ type: 'READY_TO_PICKUP' }), {
      connectionId: CONN.id,
      externalId: 'order-1',
      externalStatus: 'CONFIRMED',
      logisticsEvents: [requested],
    });
    const adapter = {
      supportedCommands: ['READY_TO_PICKUP'],
      sendCommand: jest.fn(() =>
        Promise.resolve({ kind: 'SUCCESS', providerRef: 'rtp-1' }),
      ),
    };

    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      first,
    );

    expect(adapter.sendCommand).not.toHaveBeenCalled();
    // Segurado nao e falha: PENDING, sem tentativa gasta, conferido de novo
    // depois do intervalo.
    expect(h.rows[0]).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date(first.getTime() + PARTNER_SIGNAL_HOLD_RECHECK_MS),
    });

    h.link.current = {
      connectionId: CONN.id,
      externalId: 'order-1',
      externalStatus: 'CONFIRMED',
      logisticsEvents: [
        requested,
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-07-31T12:00:30.000Z',
        },
      ],
    };
    await drainProviderCommands(
      h.prisma as never,
      adapter as never,
      {} as never,
      CONN,
      later,
    );

    expect(adapter.sendCommand).toHaveBeenCalledTimes(1);
    expect(h.rows[0]).toMatchObject({
      status: 'SUCCEEDED',
      providerRef: 'rtp-1',
    });
  });
});

/**
 * O escoamento NAO pode depender de a sincronizacao dar certo. O unico
 * chamador do drain vivia no fim do caminho de sucesso: com o provedor
 * instavel — exatamente quando ha comando esperando — nada saia, e o comando
 * nunca tentado ficava PENDING com attempts=0, invisivel a qualquer contagem
 * de falha, ate o iFood cancelar o pedido por decurso.
 */
describe('drainDueConnections: escoamento desacoplado do sucesso do sync', () => {
  type ConnectionRow = {
    id: string;
    tenantId: string;
    branchId: string;
    provider: string;
    adapterVersion: number;
    mode: string;
    secretRef: string | null;
    config: unknown;
  };

  type AdapterDouble = {
    supportedCommands: string[];
    sendCommand: jest.Mock<Promise<{ kind: string }>, unknown[]>;
  };

  type DrainPrisma = {
    $queryRaw: jest.Mock<Promise<never[]>, unknown[]>;
    integrationConnection: {
      findMany: jest.Mock<Promise<ConnectionRow[]>, [FindArgs]>;
      findUnique: jest.Mock<Promise<{ status: string }>, [FindArgs]>;
    };
    integrationAuthorityPolicy: {
      findUnique: jest.Mock<Promise<PolicyRow>, [FindArgs]>;
    };
    providerCommandJournal: {
      updateMany: jest.Mock<Promise<{ count: number }>, [UpdateArgs]>;
      findMany: jest.Mock<Promise<Args[]>, [FindArgs]>;
      update: jest.Mock<Promise<Args>, [UpdateArgs]>;
    };
  };

  type DrainHarness = Pick<IntegrationSyncService, 'drainDueConnections'> & {
    prisma: DrainPrisma;
    entitlements: { resolveMany: jest.Mock<Promise<unknown[]>, unknown[]> };
    connections: {
      assertConnectionSecretScope: jest.Mock<void, unknown[]>;
      context: jest.Mock<Args, unknown[]>;
    };
    registry: { get: jest.Mock<AdapterDouble, [string]> };
  };

  const CONNECTION_TEMPLATE = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    adapterVersion: 1,
    mode: 'READ_ONLY',
    secretRef: null,
    config: null,
  };

  function adapterDouble(): AdapterDouble {
    return {
      supportedCommands: ['ACCEPT_ORDER'],
      sendCommand: jest.fn<Promise<{ kind: string }>, unknown[]>(),
    };
  }

  function harness(connections: ConnectionRow[]) {
    // Os ramos do reaper separam efeitos incertos de comandos replay-safe.
    // O ramo FAILED do ACCEPT_ORDER conta as conexoes efetivamente drenadas.
    const reaped: UpdateArgs[] = [];
    const prisma: DrainPrisma = {
      $queryRaw: jest.fn(() => Promise.resolve([])),
      integrationConnection: {
        findMany: jest.fn<Promise<ConnectionRow[]>, [FindArgs]>(() =>
          Promise.resolve(connections),
        ),
        // Leitura fresca do kill switch dentro do drain: viva por padrao.
        findUnique: jest.fn<Promise<{ status: string }>, [FindArgs]>(() =>
          Promise.resolve({ status: 'ACTIVE' }),
        ),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn<Promise<PolicyRow>, [FindArgs]>(() =>
          Promise.resolve(SOR_POLICY_ROW),
        ),
      },
      providerCommandJournal: {
        updateMany: jest.fn((args: UpdateArgs) => {
          reaped.push(args);
          return Promise.resolve({ count: 0 });
        }),
        findMany: jest.fn<Promise<Args[]>, [FindArgs]>(() =>
          Promise.resolve([]),
        ),
        update: jest.fn<Promise<Args>, [UpdateArgs]>(() => Promise.resolve({})),
      },
    };
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as DrainHarness;
    service.prisma = prisma;
    service.entitlements = {
      resolveMany: jest.fn<Promise<unknown[]>, unknown[]>(() =>
        Promise.resolve([]),
      ),
    };
    service.connections = {
      assertConnectionSecretScope: jest.fn<void, unknown[]>(),
      context: jest.fn<Args, unknown[]>(() => ({})),
    };
    service.registry = {
      get: jest.fn<AdapterDouble, [string]>(() => adapterDouble()),
    };
    return { service, prisma, reaped };
  }

  it('drena toda conexao viva e isola a que explode', async () => {
    const h = harness([
      { ...CONNECTION_TEMPLATE, id: 'conn-1', provider: 'ifood' },
      { ...CONNECTION_TEMPLATE, id: 'conn-2', provider: 'provedor-sumido' },
      { ...CONNECTION_TEMPLATE, id: 'conn-3', provider: 'ifood' },
    ]);
    h.service.registry.get = jest.fn<AdapterDouble, [string]>(
      (provider: string) => {
        if (provider === 'provedor-sumido') throw new Error('adapter ausente');
        return adapterDouble();
      },
    );

    await expect(h.service.drainDueConnections(new Date())).resolves.toEqual({
      drained: 2,
      connections: 3,
    });
    // A terceira so e drenada porque a segunda ficou contida no proprio
    // try/catch: parceiro de uma filial fora do ar nao pode travar as outras.
    expect(
      h.reaped
        .filter((call) => call.data.status === 'FAILED')
        .map((call) => ({
          connectionId: call.where.connectionId,
          type: call.where.type,
          lastError: call.data.lastError,
        })),
    ).toEqual([
      {
        connectionId: 'conn-1',
        type: { in: ['ACCEPT_ORDER'] },
        lastError: 'PROVIDER_COMMAND_OUTCOME_UNKNOWN_AFTER_CLAIM_EXPIRY',
      },
      {
        connectionId: 'conn-3',
        type: { in: ['ACCEPT_ORDER'] },
        lastError: 'PROVIDER_COMMAND_OUTCOME_UNKNOWN_AFTER_CLAIM_EXPIRY',
      },
    ]);
  });

  it('elege as mesmas conexoes do polling: PAUSED e DISCONNECTED ficam de fora', async () => {
    const h = harness([]);

    await h.service.drainDueConnections(new Date());

    expect(h.prisma.integrationConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: { in: ['ACTIVE', 'DEGRADED'] } },
      }),
    );
  });

  it('roda no ciclo mesmo quando a execucao do sync termina em falha', async () => {
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as ProcessPendingHarness;
    // O harness pula o construtor, entao o relogio da varredura vem a mao.
    service.lastCommandDrainSweepMs = 0;
    service.claimNextRun = jest
      .fn<Promise<ClaimedRun | null>, unknown[]>()
      .mockResolvedValueOnce({ run: { id: 'run-1' } })
      .mockResolvedValue(null);
    service.executeClaimed = jest.fn<Promise<{ status: string }>, unknown[]>(
      () => Promise.resolve({ status: 'FAILED' }),
    );
    service.drainDueConnections = jest.fn<Promise<DrainOutcome>, unknown[]>(
      () => Promise.resolve({ drained: 1, connections: 1 }),
    );

    await expect(service.processPending(2)).resolves.toEqual([
      { status: 'FAILED' },
    ]);

    expect(service.drainDueConnections).toHaveBeenCalledTimes(1);
  });

  it('tem intervalo proprio: o job roda a cada segundo, a varredura nao', async () => {
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as ProcessPendingHarness;
    service.lastCommandDrainSweepMs = 0;
    service.claimNextRun = jest.fn<Promise<ClaimedRun | null>, unknown[]>(() =>
      Promise.resolve(null),
    );
    service.drainDueConnections = jest.fn<Promise<DrainOutcome>, unknown[]>(
      () => Promise.resolve({ drained: 0, connections: 0 }),
    );

    await service.processPending(1);
    await service.processPending(1);

    // Varrer TODA conexao viva a cada tick dobraria o custo de banco do ciclo
    // para adiantar segundos num SLA de oito minutos.
    expect(service.drainDueConnections).toHaveBeenCalledTimes(1);
  });

  it('drain quebrado nao derruba o ciclo', async () => {
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as ProcessPendingHarness;
    service.lastCommandDrainSweepMs = 0;
    service.claimNextRun = jest.fn<Promise<ClaimedRun | null>, unknown[]>(() =>
      Promise.resolve(null),
    );
    service.drainDueConnections = jest.fn<Promise<DrainOutcome>, unknown[]>(
      () => Promise.reject(new Error('banco fora')),
    );

    await expect(service.processPending(1)).resolves.toEqual([]);
  });
});

type ClaimedRun = { run: { id: string } };
type DrainOutcome = { drained: number; connections: number };

type ProcessPendingHarness = Pick<IntegrationSyncService, 'processPending'> & {
  lastCommandDrainSweepMs: number;
  claimNextRun: jest.Mock<Promise<ClaimedRun | null>, unknown[]>;
  executeClaimed?: jest.Mock<Promise<{ status: string }>, unknown[]>;
  drainDueConnections: jest.Mock<Promise<DrainOutcome>, unknown[]>;
};

/**
 * O CFM ack'd NUNCA volta no polling (o iFood nao reentrega evento
 * confirmado): se a promocao falhar depois do commit da pagina, so a
 * VARREDURA reencontra o pedido — sem ela, o docblock prometia um retry que
 * nao existia e o pedido ficava DRAFT com o parceiro ja confirmado.
 */
describe('promotePartnerConfirmed: varredura dos CFM deixados para tras', () => {
  type AcceptInput = { tenantId: string; branchId: string; orderId: string };
  type LinkOrderRow = { orderId: string | null };

  type PromoteHarness = {
    prisma: {
      channelOrderLink: {
        findMany: jest.Mock<Promise<LinkOrderRow[]>, [FindArgs]>;
      };
    };
    channelOrderReview: {
      acceptFromPartner: jest.Mock<Promise<null>, [AcceptInput]>;
    };
    promotePartnerConfirmed(
      connection: { id: string; tenantId: string; branchId: string },
      orderIds: readonly string[],
    ): Promise<void>;
  };

  it('promove tambem os links ainda CFM com pedido DRAFT, alem dos ids do run', async () => {
    const acceptFromPartner = jest.fn<Promise<null>, [AcceptInput]>(() =>
      Promise.resolve(null),
    );
    const findMany = jest.fn<Promise<LinkOrderRow[]>, [FindArgs]>(() =>
      Promise.resolve([{ orderId: 'order-esquecido' }]),
    );
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as PromoteHarness;
    service.prisma = { channelOrderLink: { findMany } };
    service.channelOrderReview = { acceptFromPartner };

    await service.promotePartnerConfirmed(
      { id: 'conn-1', tenantId: 'tenant-1', branchId: 'branch-1' },
      ['order-do-run'],
    );

    // A consulta e escopada por tenant + conexao e mira DOIS buracos:
    // (1) externalStatus confirmado com pedido local ainda DRAFT; e
    // (2) o pedido que NASCEU confirmado — materializou direto em SENT porque
    //     o lojista confirmou no app antes do nosso polling — e por isso nunca
    //     passou por aceite nenhum: sem entrega na Central de Rotas e sem
    //     baixa de estoque, que so existem dentro dos `accept*`. Filtrar so
    //     DRAFT deixava esse pedido de fora para sempre.
    const sweep = findMany.mock.calls.at(0)?.at(0);
    const where = sweep?.where;
    expect(where?.tenantId).toBe('tenant-1');
    expect(where?.connectionId).toBe('conn-1');
    const confirmedStatuses: unknown = asRecord(where?.externalStatus).in;
    if (!Array.isArray(confirmedStatuses)) {
      throw new Error('Expected confirmed status list.');
    }
    const confirmedStatusList: unknown[] = confirmedStatuses;
    expect(confirmedStatusList).toContain('CFM');
    expect(confirmedStatusList).toContain('CONFIRMED');
    const order = asRecord(where?.order);
    const alternatives: unknown = order.OR;
    if (!Array.isArray(alternatives)) {
      throw new Error('Expected confirmed-order sweep alternatives.');
    }
    const alternativeList = alternatives as unknown[];
    expect(alternativeList).toContainEqual({ status: OrderStatus.DRAFT });
    const sentDelivery = alternativeList.find(
      (alternative) =>
        typeof alternative === 'object' &&
        alternative !== null &&
        (alternative as Record<string, unknown>).channel === 'DELIVERY',
    );
    const sentDeliveryRecord = asRecord(sentDelivery);
    expect(sentDeliveryRecord.delivery).toEqual({ is: null });
    const sentStatuses: unknown = asRecord(sentDeliveryRecord.status).in;
    if (!Array.isArray(sentStatuses)) {
      throw new Error('Expected sent delivery status list.');
    }
    const sentStatusList: unknown[] = sentStatuses;
    expect(sentStatusList).toContain(OrderStatus.SENT);
    const promoted = acceptFromPartner.mock.calls.map(([call]) => call.orderId);
    expect(promoted.sort()).toEqual(['order-do-run', 'order-esquecido']);
  });

  it('varredura fora do ar nao derruba a promocao dos ids do run', async () => {
    const acceptFromPartner = jest.fn<Promise<null>, [AcceptInput]>(() =>
      Promise.resolve(null),
    );
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as PromoteHarness;
    service.prisma = {
      channelOrderLink: {
        findMany: jest.fn<Promise<LinkOrderRow[]>, [FindArgs]>(() =>
          Promise.reject(new Error('db indisponivel')),
        ),
      },
    };
    service.channelOrderReview = { acceptFromPartner };

    await service.promotePartnerConfirmed(
      { id: 'conn-1', tenantId: 'tenant-1', branchId: 'branch-1' },
      ['order-do-run'],
    );

    expect(acceptFromPartner).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-do-run',
    });
  });
});
/**
 * O gancho do AUTO-ACEITE roda POS-commit da materializacao e e a ponte entre
 * "o pedido do iFood existe aqui" e "o iFood ja sabe que a casa aceitou".
 *
 * As duas regras que o protegem: falha dele NUNCA derruba a sincronizacao (o
 * pedido ja esta gravado; sem aceite automatico sobra a fila humana, que
 * continua existindo) e o gate e a config da CONEXAO — nunca um parametro de
 * quem chamou.
 */
describe('autoAcceptMaterializedOrders (gancho pos-commit do aceite automatico)', () => {
  type AcceptInput = { tenantId: string; branchId: string; orderId: string };
  type LinkOrderRow = { orderId: string | null };
  type ConnectionConfig = { id: string; tenantId: string; branchId: string } & {
    config?: unknown;
  };

  type AutoAcceptHarness = {
    prisma: {
      integrationConnection: {
        findFirst: jest.Mock<Promise<{ config: unknown } | null>, [FindArgs]>;
      };
      channelOrderLink: {
        findMany: jest.Mock<Promise<LinkOrderRow[]>, [FindArgs]>;
      };
    };
    channelOrderReview: {
      acceptAutomatic: jest.Mock<Promise<null>, [AcceptInput]>;
    };
    autoAcceptMaterializedOrders(
      connection: ConnectionConfig,
      orderIds: readonly string[],
    ): Promise<void>;
  };

  function subject(
    options: {
      acceptAutomatic?: jest.Mock<Promise<null>, [AcceptInput]>;
      findFirst?: jest.Mock<Promise<{ config: unknown } | null>, [FindArgs]>;
      findManyLinks?: jest.Mock<Promise<LinkOrderRow[]>, [FindArgs]>;
    } = {},
  ) {
    const acceptAutomatic =
      options.acceptAutomatic ??
      jest.fn<Promise<null>, [AcceptInput]>(() => Promise.resolve(null));
    const findFirst =
      options.findFirst ??
      jest.fn<Promise<{ config: unknown } | null>, [FindArgs]>(() =>
        Promise.resolve({ config: { autoAcceptOrders: true } }),
      );
    const findManyLinks =
      options.findManyLinks ??
      jest.fn<Promise<LinkOrderRow[]>, [FindArgs]>(() => Promise.resolve([]));
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as AutoAcceptHarness;
    service.prisma = {
      integrationConnection: { findFirst },
      channelOrderLink: { findMany: findManyLinks },
    };
    service.channelOrderReview = { acceptAutomatic };
    return { service, acceptAutomatic, findFirst, findManyLinks };
  }

  it('com o toggle ligado, confirma cada pedido recem-materializado', async () => {
    const { service, acceptAutomatic, findFirst } = subject();

    await service.autoAcceptMaterializedOrders(
      { ...CONNECTION, config: { autoAcceptOrders: true } },
      ['order-1', 'order-2'],
    );

    expect(acceptAutomatic.mock.calls.map(([call]) => call.orderId)).toEqual([
      'order-1',
      'order-2',
    ]);
    expect(acceptAutomatic).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });
    // Config ja veio no objeto da conexao: nenhuma ida extra ao banco.
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('com o toggle desligado, nenhum pedido e tocado', async () => {
    const { service, acceptAutomatic } = subject();

    await service.autoAcceptMaterializedOrders(
      { ...CONNECTION, config: { merchantId: 'merchant-1' } },
      ['order-1'],
    );

    // A fila humana de aceite e o comportamento padrao — este e o caso da
    // maioria das conexoes.
    expect(acceptAutomatic).not.toHaveBeenCalled();
  });

  it('sem a config no objeto (caminho do webhook) le do banco, escopado por tenant e filial', async () => {
    const { service, acceptAutomatic, findFirst } = subject();

    await service.autoAcceptMaterializedOrders(CONNECTION, ['order-1']);

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'conn-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
        },
        select: { config: true },
      }),
    );
    // Uma query por LOTE, nao por pedido.
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(acceptAutomatic).toHaveBeenCalledTimes(1);
  });

  it('falha de um pedido nao interrompe os outros nem propaga excecao', async () => {
    const acceptAutomatic = jest.fn<Promise<null>, [AcceptInput]>((input) =>
      input.orderId === 'order-1'
        ? Promise.reject(new Error('efeito local falhou'))
        : Promise.resolve(null),
    );
    const { service } = subject({ acceptAutomatic });

    await expect(
      service.autoAcceptMaterializedOrders(
        { ...CONNECTION, config: { autoAcceptOrders: true } },
        ['order-1', 'order-2'],
      ),
    ).resolves.toBeUndefined();

    // O segundo pedido nao pode pagar pelo erro do primeiro — e a sincronizacao
    // inteira (paginas, cursores, ack) nao pode cair por causa de nenhum deles.
    expect(acceptAutomatic.mock.calls.map(([call]) => call.orderId)).toEqual([
      'order-1',
      'order-2',
    ]);
  });

  it('config ilegivel neste instante degrada para o aceite manual, sem derrubar o sync', async () => {
    const findFirst = jest.fn<Promise<{ config: unknown } | null>, [FindArgs]>(
      () => Promise.reject(new Error('db indisponivel')),
    );
    const { service, acceptAutomatic } = subject({ findFirst });

    await expect(
      service.autoAcceptMaterializedOrders(CONNECTION, ['order-1']),
    ).resolves.toBeUndefined();
    expect(acceptAutomatic).not.toHaveBeenCalled();
  });

  it('VARRE os DRAFT deixados para tras, mesmo com o lote vazio', async () => {
    // O gancho so recebe os ids do ciclo em que o pedido materializou. Um pod
    // reiniciado (ou um deadlock na baixa de estoque) nos milissegundos
    // seguintes ao commit deixava o pedido DRAFT para sempre — e oito minutos
    // depois o iFood o cancela sozinho, com penalidade para a loja.
    const findManyLinks = jest.fn<Promise<LinkOrderRow[]>, [FindArgs]>(() =>
      Promise.resolve([{ orderId: 'order-perdido' }, { orderId: null }]),
    );
    const { service, acceptAutomatic } = subject({ findManyLinks });

    await service.autoAcceptMaterializedOrders(
      { ...CONNECTION, config: { autoAcceptOrders: true } },
      [],
    );

    expect(acceptAutomatic).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-perdido',
    });
    const sweep = findManyLinks.mock.calls.at(0)?.at(0);
    expect(sweep?.where?.tenantId).toBe('tenant-1');
    expect(sweep?.where?.connectionId).toBe('conn-1');
  });

  it('a varredura nao repete o pedido que ja veio no lote', async () => {
    const findManyLinks = jest.fn<Promise<LinkOrderRow[]>, [FindArgs]>(() =>
      Promise.resolve([{ orderId: 'order-1' }]),
    );
    const { service, acceptAutomatic } = subject({ findManyLinks });

    await service.autoAcceptMaterializedOrders(
      { ...CONNECTION, config: { autoAcceptOrders: true } },
      ['order-1'],
    );

    expect(acceptAutomatic).toHaveBeenCalledTimes(1);
  });

  it('varredura quebrada nao impede o aceite dos pedidos do run', async () => {
    const findManyLinks = jest.fn<Promise<LinkOrderRow[]>, [FindArgs]>(() =>
      Promise.reject(new Error('db indisponivel')),
    );
    const { service, acceptAutomatic } = subject({ findManyLinks });

    await expect(
      service.autoAcceptMaterializedOrders(
        { ...CONNECTION, config: { autoAcceptOrders: true } },
        ['order-1'],
      ),
    ).resolves.toBeUndefined();
    expect(acceptAutomatic).toHaveBeenCalledTimes(1);
  });

  it('com o toggle desligado, nem a varredura roda', async () => {
    const { service, findManyLinks, acceptAutomatic } = subject();

    await service.autoAcceptMaterializedOrders(
      { ...CONNECTION, config: { merchantId: 'merchant-1' } },
      [],
    );

    expect(findManyLinks).not.toHaveBeenCalled();
    expect(acceptAutomatic).not.toHaveBeenCalled();
  });
});

describe('onda 3: espelho de avaliacoes e Sob Demanda no ciclo do scheduler', () => {
  type JobMock = jest.Mock<Promise<void>, unknown[]>;

  type TickerHarness = Pick<IntegrationSyncService, 'processPending'> & {
    lastCommandDrainSweepMs?: number;
    claimNextRun: jest.Mock<Promise<null>, unknown[]>;
    financeReconciliation: { reconcileDueConnections: JobMock };
    logisticsReporter: { reportRecentTransitions: JobMock };
    scheduledOrders: { openDuePreparations: JobMock };
    channelReviews: { syncDueConnections: JobMock };
    orderProgress?: {
      startPreparationForProducingOrders: JobMock;
      dispatchDepartedOrders: JobMock;
    };
  };

  type TickerOverrides = Partial<Omit<TickerHarness, 'processPending'>>;

  function jobMock(): JobMock {
    return jest.fn<Promise<void>, unknown[]>(() => Promise.resolve());
  }

  function ticker(overrides: TickerOverrides = {}): TickerHarness {
    const service = Object.create(
      IntegrationSyncService.prototype,
    ) as TickerHarness;
    // `processPending` so consome execucoes existentes; sem nenhuma, ele cai
    // direto nos jobs satelites — que e o que este bloco mede.
    service.claimNextRun = jest.fn<Promise<null>, unknown[]>(() =>
      Promise.resolve(null),
    );
    service.financeReconciliation = { reconcileDueConnections: jobMock() };
    service.logisticsReporter = { reportRecentTransitions: jobMock() };
    service.scheduledOrders = { openDuePreparations: jobMock() };
    service.channelReviews = { syncDueConnections: jobMock() };
    Object.assign(service, overrides);
    return service;
  }

  it('o tick de avaliacoes roda no fim de processPending', async () => {
    const service = ticker();

    await service.processPending(1);

    expect(service.channelReviews.syncDueConnections).toHaveBeenCalledTimes(1);
  });

  it('avaliacao quebrada nao derruba o ciclo nem os outros satelites', async () => {
    const service = ticker({
      channelReviews: {
        syncDueConnections: jest.fn<Promise<void>, unknown[]>(() =>
          Promise.reject(new Error('parceiro fora do ar')),
        ),
      },
    });

    await expect(service.processPending(1)).resolves.toEqual([]);
    // O agendado roda ANTES do de avaliacoes: provar que ele aconteceu mostra
    // que a excecao ficou contida no proprio try/catch.
    expect(service.scheduledOrders.openDuePreparations).toHaveBeenCalledTimes(
      1,
    );
  });

  it('sem o servico injetado o ciclo segue (dependencia @Optional())', async () => {
    const service = ticker({ channelReviews: undefined });

    await expect(service.processPending(1)).resolves.toEqual([]);
  });

  /**
   * START_PREPARATION e DISPATCH_ORDER existiam no adapter e em
   * `supportedCommands` sem UM chamador em todo o `src` — o `/dispatch` do
   * modulo Order e um dos passos que a homologacao testa. Se as duas varreduras
   * sairem do ciclo do scheduler, os dois voltam a nunca acontecer.
   */
  it('as varreduras de progresso rodam no ciclo, preparo ANTES de despacho', async () => {
    const ordem: string[] = [];
    const service = ticker({
      orderProgress: {
        startPreparationForProducingOrders: jest.fn<Promise<void>, unknown[]>(
          () => {
            ordem.push('preparo');
            return Promise.resolve();
          },
        ),
        dispatchDepartedOrders: jest.fn<Promise<void>, unknown[]>(() => {
          ordem.push('despacho');
          return Promise.resolve();
        }),
      },
    });

    await service.processPending(1);

    // A ordem define o `createdAt` das duas linhas no diario, e o drain manda
    // ao parceiro por `createdAt`: invertida, o despacho sairia antes do
    // inicio de preparo.
    expect(ordem).toEqual(['preparo', 'despacho']);
  });

  it('varredura de progresso quebrada nao derruba o ciclo', async () => {
    const dispatchDepartedOrders = jobMock();
    const service = ticker({
      orderProgress: {
        startPreparationForProducingOrders: jest.fn<Promise<void>, unknown[]>(
          () => Promise.reject(new Error('banco fora')),
        ),
        dispatchDepartedOrders,
      },
    });

    await expect(service.processPending(1)).resolves.toEqual([]);
    expect(dispatchDepartedOrders).toHaveBeenCalledTimes(1);
  });

  it('REQUEST_DRIVER_SUCCESS da pagina vira ASSIGNED e emite delivery.updated', async () => {
    const driverUpdates: UpdateArgs[] = [];
    const tx = {
      $queryRaw: jest.fn<Promise<Args[]>, unknown[]>(() =>
        Promise.resolve([
          {
            status: 'ACTIVE',
            adapterVersion: 1,
            executionRevision: 1,
            webhookSecretRevision: 1,
          },
        ]),
      ),
      integrationExternalRecord: {
        createMany: jest.fn<Promise<{ count: number }>, unknown[]>(() =>
          Promise.resolve({ count: 0 }),
        ),
      },
      integrationConnection: {
        findUnique: jest.fn<Promise<{ config: Args }>, [FindArgs]>(() =>
          Promise.resolve({ config: { merchantId: 'merchant-1' } }),
        ),
      },
      channelOrderLink: {
        findUnique: jest.fn<Promise<LinkRow | null>, [FindArgs]>(() =>
          Promise.resolve(null),
        ),
        create: jest.fn((args: CreateArgs) => Promise.resolve(args)),
        findMany: jest.fn<Promise<LinkRow[]>, [FindArgs]>(() =>
          Promise.resolve([]),
        ),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn<Promise<PolicyRow | null>, [FindArgs]>(() =>
          Promise.resolve(null),
        ),
      },
      channelOrderDispute: {
        findUnique: jest.fn<Promise<DisputeRow | null>, [FindArgs]>(() =>
          Promise.resolve(null),
        ),
        create: jest.fn((args: CreateArgs) => Promise.resolve(args)),
      },
      channelDriverRequest: {
        updateMany: jest.fn((args: UpdateArgs) => {
          driverUpdates.push(args);
          return Promise.resolve({ count: 1 });
        }),
        findMany: jest.fn<
          Promise<Array<{ deliveryOrderId: string }>>,
          [FindArgs]
        >(() => Promise.resolve([{ deliveryOrderId: 'delivery-1' }])),
      },
    };
    const prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const { emitted, realtime } = realtimeDouble();
    const service = new IntegrationSyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      realtime as never,
    );

    await privates(service).persistPage({
      connection: CONNECTION,
      adapterVersion: 1,
      executionRevision: 1,
      syncRunId: null,
      stream: 'orders',
      records: [],
      nextCursor: null,
      channelEvents: [
        { fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: 'ifood-order-1' },
      ],
    });

    // Roda ANTES do ack da pagina: o parceiro nao reentrega evento
    // confirmado, e perder este deixaria a entrega presa em REQUESTED.
    expect(driverUpdates[0].where).toMatchObject({
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
      externalOrderId: 'ifood-order-1',
      status: 'REQUESTED',
    });
    expect(driverUpdates[0].data.status).toBe('ASSIGNED');
    expect(
      emittedField(emitted, 'delivery.updated', 'deliveryOrderId'),
    ).toContain('delivery-1');
  });
});

/**
 * A-07: a retentativa de um run FALHO do polling saia em ~2 s — um segundo
 * GET /events:polling dentro da janela de 30 s do primeiro, que o iFood conta
 * como uso indevido. O stream `orders` ganha piso de 30 s; os outros streams
 * (snapshot de catalogo/fiscal) mantem o backoff curto.
 */
describe('integrationRetryDelayMs — piso do polling (A-07)', () => {
  it('stream orders: nunca abaixo de 30 s, mesmo na primeira tentativa', () => {
    for (const attempt of [1, 2, 3]) {
      expect(
        integrationRetryDelayMs('run-1', attempt, 'orders'),
      ).toBeGreaterThanOrEqual(POLLING_STREAM_RETRY_FLOOR_MS);
    }
  });

  it('outros streams e sem stream: backoff curto de sempre (~2 s na 1a tentativa)', () => {
    expect(integrationRetryDelayMs('run-1', 1, 'products')).toBeLessThan(
      POLLING_STREAM_RETRY_FLOOR_MS,
    );
    expect(integrationRetryDelayMs('run-1', 1)).toBeLessThan(
      POLLING_STREAM_RETRY_FLOOR_MS,
    );
    expect(integrationRetryDelayMs('run-1', 1, 'products')).toBe(
      integrationRetryDelayMs('run-1', 1),
    );
  });

  it('o backoff longo continua vencendo o piso (tentativas altas > 30 s)', () => {
    expect(integrationRetryDelayMs('run-1', 8, 'orders')).toBeGreaterThan(
      POLLING_STREAM_RETRY_FLOOR_MS,
    );
  });
});

/**
 * P1-5: o piso de 30 s entre pollings e medido do ULTIMO GET de polling, nao
 * do `createdAt` da execucao; e "Sincronizar agora" dentro da janela AGENDA
 * em vez de furar.
 */
describe('piso do polling medido no GET (P1-5)', () => {
  const T0 = new Date('2026-08-22T12:00:00.000Z');

  it('scheduledAvailableAt: dentro dos 30 s agenda para ultimo + 30 s; fora, ou outro stream, roda ja', () => {
    const lastPoll = new Date(T0.getTime() - 10_000);
    expect(scheduledAvailableAt('orders', lastPoll, T0)).toEqual(
      new Date(
        lastPoll.getTime() +
          POLLING_MIN_INTERVAL_MS +
          POLLING_SCHEDULE_MARGIN_MS,
      ),
    );
    expect(
      scheduledAvailableAt('orders', new Date(T0.getTime() - 33_000), T0),
    ).toBeNull();
    expect(scheduledAvailableAt('orders', null, T0)).toBeNull();
    expect(scheduledAvailableAt('products', lastPoll, T0)).toBeNull();
  });

  it('lastPollInstant prefere lastPollAt, depois startedAt, depois createdAt', async () => {
    const row = {
      lastPollAt: new Date('2026-08-22T12:00:30.000Z'),
      startedAt: new Date('2026-08-22T12:00:10.000Z'),
      createdAt: new Date('2026-08-22T12:00:00.000Z'),
    };
    const db = (value: Partial<typeof row> | null) => ({
      integrationSyncRun: {
        findFirst: jest.fn(() => Promise.resolve(value)),
      },
    });
    await expect(
      lastPollInstant(db(row) as never, 'conn-1', 'orders'),
    ).resolves.toEqual(row.lastPollAt);
    await expect(
      lastPollInstant(
        db({ ...row, lastPollAt: null }) as never,
        'conn-1',
        'orders',
      ),
    ).resolves.toEqual(row.startedAt);
    await expect(
      lastPollInstant(
        db({ ...row, lastPollAt: null, startedAt: null }) as never,
        'conn-1',
        'orders',
      ),
    ).resolves.toEqual(row.createdAt);
    await expect(
      lastPollInstant(db(null) as never, 'conn-1', 'orders'),
    ).resolves.toBeNull();
  });

  it('renewRunLease com markPoll carimba lastPollAt na mesma escrita do lease', async () => {
    const updateMany = jest.fn(() => Promise.resolve({ count: 1 }));
    await renewRunLease(
      { integrationSyncRun: { updateMany } } as never,
      'run-1',
      'lease',
      10_000,
      { markPoll: true },
    );
    const data = asRecord(asRecord(updateMany.mock.calls[0][0]).data);
    expect(data.lastPollAt).toBeInstanceOf(Date);
    expect(data.leaseUntil).toBeInstanceOf(Date);
    // Sem a opcao, a renovacao continua a de sempre (so o lease).
    updateMany.mockClear();
    await renewRunLease(
      { integrationSyncRun: { updateMany } } as never,
      'run-1',
      'lease',
      10_000,
    );
    expect(
      asRecord(asRecord(updateMany.mock.calls[0][0]).data).lastPollAt,
    ).toBeUndefined();
  });

  it('enqueueDueConnections: run criado ha 40 s mas que POLLOU ha 10 s NAO enfileira; pollado ha 31 s enfileira', async () => {
    const now = new Date('2026-08-22T12:01:00.000Z');
    const creates: CreateArgs[] = [];
    function harness(lastPollAt: Date) {
      const service = Object.create(IntegrationSyncService.prototype) as Pick<
        IntegrationSyncService,
        'enqueueDueConnections'
      > & { prisma: unknown; registry: unknown };
      service.prisma = {
        // 30/08/2026: conta saudavel e nenhuma pausa nossa — o mundo que este
        // teste sempre mediu, agora dito em voz alta.
        tenant: {
          findMany: jest.fn(() =>
            Promise.resolve([
              { id: 'tenant-1', lifecycleStatus: TenantLifecycleStatus.ACTIVE },
            ]),
          ),
        },
        integrationReconciliationIssue: {
          findMany: jest.fn(() => Promise.resolve([])),
        },
        integrationConnection: {
          findMany: jest.fn(() =>
            Promise.resolve([
              {
                id: 'conn-1',
                tenantId: 'tenant-1',
                branchId: 'branch-1',
                provider: 'ifood',
                adapterVersion: 1,
                executionRevision: 1,
              },
            ]),
          ),
        },
        integrationSyncRun: {
          count: jest.fn(() => Promise.resolve(0)),
          findFirst: jest.fn(() =>
            Promise.resolve({
              // Criado ha 40 s (o relogio antigo liberaria), mas o GET foi
              // em `lastPollAt`.
              createdAt: new Date(now.getTime() - 40_000),
              startedAt: new Date(now.getTime() - 39_000),
              lastPollAt,
            }),
          ),
          create: jest.fn((args: CreateArgs) => {
            creates.push(args);
            return Promise.resolve(args);
          }),
        },
      };
      service.registry = { get: () => ({ streams: ['orders'] }) };
      return service;
    }
    await expect(
      harness(new Date(now.getTime() - 10_000)).enqueueDueConnections(now),
    ).resolves.toEqual({ enqueued: 0, connections: 1, quiesced: 0 });
    expect(creates).toHaveLength(0);
    await expect(
      harness(new Date(now.getTime() - 33_000)).enqueueDueConnections(now),
    ).resolves.toEqual({ enqueued: 1, connections: 1, quiesced: 0 });
    expect(creates[0].data).toMatchObject({
      connectionId: 'conn-1',
      trigger: 'schedule:channel-poll',
    });

    // Adapter so de webhook (99Food): mesmo vencido, nada de polling vazio.
    const webhookOnly = harness(new Date(now.getTime() - 60_000));
    (webhookOnly as { registry: unknown }).registry = {
      get: () => ({ streams: ['orders'], webhookOnly: true }),
    };
    const before = creates.length;
    await expect(webhookOnly.enqueueDueConnections(now)).resolves.toEqual({
      enqueued: 0,
      connections: 1,
      quiesced: 0,
    });
    expect(creates).toHaveLength(before);
  });
});

/**
 * A-12: RTP do parceiro (Gestor de Pedidos marcou "pronto") grava a linha
 * READY_TO_PICKUP como partner-sync — como o DSP ja fazia — para a varredura
 * de "pronto" nao ecoar um POST /readyToPickup que volta 4xx.
 */
describe('RTP do parceiro no diario (A-12)', () => {
  it('READY grava READY_TO_PICKUP SUCCEEDED como partner-sync, sem reabrir se ja existir', async () => {
    const h = channelTx();
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'READY' })] as never,
      1,
      [],
      [],
    );
    const partnerLine = h.commandUpserts.find(
      (entry) => entry.create?.requestedBy === 'partner-sync',
    );
    expect(partnerLine?.create).toMatchObject({
      type: 'READY_TO_PICKUP',
      status: 'SUCCEEDED',
      externalId: 'ext-1',
      providerRef: 'partner-event:READY',
    });
    expect(partnerLine?.update).toEqual({});
    // E fecha a linha nossa pendente/falhada/rejeitada do mesmo comando.
    const closed = h.journalUpdates.find(
      (entry) =>
        entry.data?.status === 'SUCCEEDED' &&
        entry.where.type === 'READY_TO_PICKUP',
    );
    expect(closed?.where).toMatchObject({ type: 'READY_TO_PICKUP' });
    // A prova do parceiro tambem fecha preparo incerto, inclusive o envio
    // ainda em voo, cujo desfecho tardio nao pode vencer a prova recebida.
    const preparation = h.journalUpdates.find(
      (entry) => entry.where.type === 'START_PREPARATION',
    );
    expect(preparation?.where).toEqual({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'ext-1',
      type: 'START_PREPARATION',
      status: { in: ['PENDING', 'IN_FLIGHT', 'FAILED', 'REJECTED'] },
    });
    const respondedAt = preparation?.data.respondedAt;
    expect(respondedAt).toBeInstanceOf(Date);
    expect(preparation?.data).toEqual({
      status: 'SUCCEEDED',
      providerRef: 'partner-event:READY',
      respondedAt,
      nextAttemptAt: null,
      lastError: null,
    });
  });
});

/**
 * A-10: o CAN chega com metadata (origem, codigo, motivo) que ate 22/08/2026
 * era descartado; o motivo do cancelamento do pedido passa a compor esses
 * dados em vez da frase fixa.
 */
describe('motivo do CAN composto do metadata (A-10)', () => {
  it('pelo REGISTRO: le o CANCELLED da linha do tempo do vinculo', async () => {
    const h = channelTx({
      link: existingLink({
        logisticsEvents: [
          {
            fullCode: 'CANCELLED',
            at: '2026-08-22T12:00:00.000Z',
            metadata: {
              CANCEL_ORIGIN: 'CONSUMER',
              CANCEL_CODE: '501',
              CANCEL_REASON: 'Cliente desistiu',
            },
          },
        ],
      }),
    });
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
      [],
      [],
    );
    const cancelled = h.orderUpdates.find(
      (entry) => entry.data.status === OrderStatus.CANCELLED,
    );
    expect(cancelled?.data.cancelReason).toBe(
      'Cancelado no canal pelo parceiro (origem: CONSUMER, codigo 501): Cliente desistiu',
    );
    // Os itens recebem o MESMO motivo.
    expect(h.itemUpdates[0]?.data.cancelReason).toBe(
      cancelled?.data.cancelReason,
    );
  });

  it('sem metadata na linha do tempo: a frase fixa de sempre', async () => {
    const h = channelTx();
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
      [],
      [],
    );
    const cancelled = h.orderUpdates.find(
      (entry) => entry.data.status === OrderStatus.CANCELLED,
    );
    expect(cancelled?.data.cancelReason).toBe(
      'Cancelado no canal pelo parceiro.',
    );
  });
});

/**
 * A-05 (lado do sync): o status que chega SO pelo evento — o adapter nao
 * releu o detalhe de um pedido ja vinculado — e aplicado ao vinculo com a
 * mesma regra do caminho por registro.
 */
describe('applyChannelOrderStatusEvents (status sem registro, A-05)', () => {
  const CAN_EVENT = {
    id: 'ev-can',
    code: 'CAN',
    fullCode: 'CANCELLED',
    orderId: 'ext-1',
    createdAt: '2026-08-22T12:00:00.000Z',
    metadata: { CANCEL_ORIGIN: 'IFOOD', CANCEL_REASON: 'Loja fechada' },
  };

  it('CAN de pedido vinculado cancela o pedido local com o motivo do evento e atualiza o status externo', async () => {
    const h = channelTx({
      link: existingLink({ externalStatus: 'CONFIRMED' }),
    });
    const updated: string[] = [];
    const applied = await applyChannelOrderStatusEvents(
      h.tx as never,
      CONNECTION,
      [CAN_EVENT],
      { executionRevision: 1, recordedExternalIds: new Set() },
      updated,
      [],
    );
    expect(applied).toBe(1);
    expect(h.linkUpdates[0]).toMatchObject({
      where: { id: 'link-1', tenantId: 'tenant-1' },
      data: { externalStatus: 'CANCELLED' },
    });
    const cancelled = h.orderUpdates.find(
      (entry) => entry.data.status === OrderStatus.CANCELLED,
    );
    expect(cancelled?.where).toMatchObject({
      id: 'order-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    expect(cancelled?.data.cancelReason).toBe(
      'Cancelado no canal pelo parceiro (origem: IFOOD): Loja fechada',
    );
    expect(h.ticketUpdates).toHaveLength(1);
    expect(updated).toContain('order-1');
  });

  it('CFM de pedido vinculado COLETA para a promocao pos-commit e fecha o ACCEPT_ORDER no diario', async () => {
    const h = channelTx({ link: existingLink({ externalStatus: 'PLACED' }) });
    const partnerConfirmed: string[] = [];
    await applyChannelOrderStatusEvents(
      h.tx as never,
      CONNECTION,
      [{ id: 'ev-cfm', code: 'CFM', fullCode: 'CONFIRMED', orderId: 'ext-1' }],
      { executionRevision: 1, recordedExternalIds: new Set() },
      [],
      partnerConfirmed,
    );
    expect(partnerConfirmed).toEqual(['order-1']);
    expect(h.orderUpdates).toHaveLength(0);
    expect(
      h.journalUpdates.find((entry) => entry.data?.status === 'SUCCEEDED')
        ?.where,
    ).toMatchObject({ type: 'ACCEPT_ORDER', externalId: 'ext-1' });
  });

  it('pedido COM registro na mesma pagina fica de fora (o caminho por registro cobre)', async () => {
    const h = channelTx();
    const applied = await applyChannelOrderStatusEvents(
      h.tx as never,
      CONNECTION,
      [CAN_EVENT],
      { executionRevision: 1, recordedExternalIds: new Set(['ext-1']) },
    );
    expect(applied).toBe(0);
    expect(h.orderUpdates).toHaveLength(0);
    expect(h.linkUpdates).toHaveLength(0);
  });

  it('vinculo sem pedido local, PLC e evento DELIVERY: nada a aplicar', async () => {
    const h = channelTx({ link: existingLink({ orderId: null }) });
    const applied = await applyChannelOrderStatusEvents(
      h.tx as never,
      CONNECTION,
      [
        CAN_EVENT,
        { id: 'ev-plc', code: 'PLC', orderId: 'ext-2' },
        {
          id: 'ev-adr',
          code: 'ADR',
          fullCode: 'ASSIGN_DRIVER',
          orderId: 'ext-1',
        },
      ],
      { executionRevision: 1, recordedExternalIds: new Set() },
    );
    expect(applied).toBe(0);
    expect(h.orderUpdates).toHaveLength(0);
  });

  it('loadKnownExternalIds: so vinculos COM pedido, da conexao e do tenant, na janela', async () => {
    const findMany = jest.fn(() =>
      Promise.resolve([{ externalId: 'ext-1' }, { externalId: 'ext-2' }]),
    );
    const known = await loadKnownExternalIds(
      { channelOrderLink: { findMany } } as never,
      { id: 'conn-1', tenantId: 'tenant-1' },
      new Date('2026-08-22T12:00:00.000Z'),
    );
    expect([...known]).toEqual(['ext-1', 'ext-2']);
    const args = asRecord(findMany.mock.calls[0][0]);
    expect(args.where).toMatchObject({
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
      orderId: { not: null },
      lastSeenAt: {
        gte: new Date(
          Date.parse('2026-08-22T12:00:00.000Z') - KNOWN_EXTERNAL_IDS_WINDOW_MS,
        ),
      },
    });
    expect(args.take).toBe(KNOWN_EXTERNAL_IDS_MAX);
  });
});

/** A-06: o relogio do parceiro congela no vinculo na materializacao. */
describe('partnerCreatedAt congela no vinculo (A-06)', () => {
  it('payload.createdAt vira partnerCreatedAt no create e no update do vinculo', async () => {
    const h = channelTx({ link: null, productMappings: [] });
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'CONFIRMED',
          createdAt: '2026-08-22T11:59:30Z',
          items: [],
        }),
      ] as never,
      1,
      [],
      [],
    );
    const expected = new Date('2026-08-22T11:59:30.000Z');
    expect(h.upserts[0].create.partnerCreatedAt).toEqual(expected);
    expect(h.upserts[0].update.partnerCreatedAt).toEqual(expected);
  });

  it('payload sem createdAt NAO apaga o que um ciclo anterior congelou', async () => {
    const h = channelTx();
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONFIRMED' })] as never,
      1,
      [],
      [],
    );
    expect('partnerCreatedAt' in h.upserts[0].update).toBe(false);
  });
});

/**
 * A-09: o ack so pode sair DEPOIS do commit final. Ate 21/08/2026 ele saia
 * entre a pagina staged e a transacao que a promove — e uma falha nessa
 * transacao perdia o pedido dos dois lados (evento confirmado no parceiro,
 * registros staged apagados aqui).
 */
describe('executeClaimed: commit antes do ack (A-09)', () => {
  type Timeline = string[];

  function harness(options: { failFinalCommit: boolean }) {
    const timeline: Timeline = [];
    let transactions = 0;
    const queryRaw = jest.fn((query: unknown) => {
      const sql = query as { sql?: string; strings?: string[] };
      const text = [sql?.sql ?? '', ...(sql?.strings ?? [])].join(' ');
      if (text.includes('FROM "IntegrationConnection"')) {
        return Promise.resolve([
          {
            id: 'conn-1',
            status: 'ACTIVE',
            adapterVersion: 1,
            executionRevision: 1,
            webhookSecretRevision: 1,
          },
        ]);
      }
      if (text.includes('FROM "IntegrationSyncRun"')) {
        return Promise.resolve([
          {
            status: 'RUNNING',
            leaseToken: 'lease-1',
            leaseUntil: new Date(Date.now() + 60_000),
            pagesProcessed: 1,
            sourceExhausted: true,
            watermarkAfter: null,
          },
        ]);
      }
      return Promise.resolve([]);
    });
    const count1 = () => Promise.resolve({ count: 1 });
    const count0 = () => Promise.resolve({ count: 0 });
    const tx = {
      $queryRaw: queryRaw,
      integrationSyncRun: {
        updateMany: jest.fn(count1),
        update: jest.fn((args: UpdateArgs) =>
          Promise.resolve({ id: 'run-1', ...args.data }),
        ),
        findUniqueOrThrow: jest.fn(() =>
          Promise.resolve({ id: 'run-1', status: 'FAILED' }),
        ),
      },
      integrationExternalRecord: {
        createMany: jest.fn(count0),
        findMany: jest.fn(() => Promise.resolve([])),
        updateMany: jest.fn(count0),
        deleteMany: jest.fn(count0),
      },
      integrationSyncCursor: {
        findUnique: jest.fn(() => Promise.resolve(null)),
        upsert: jest.fn(() => Promise.resolve({})),
      },
      integrationConnection: {
        updateMany: jest.fn(count1),
        findUnique: jest.fn(() =>
          Promise.resolve({ config: {}, status: 'ACTIVE' }),
        ),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn(() => Promise.resolve(SOR_POLICY_ROW)),
      },
      integrationMapping: { findMany: jest.fn(() => Promise.resolve([])) },
      channelOrderLink: { findMany: jest.fn(() => Promise.resolve([])) },
      // O portao de conta do canal le o degrau administrativo DENTRO da
      // transacao da pagina. Este duble e a prova de que a corrida de polling
      // passa mesmo por ele: sem o metodo, a transacao explodia e este harness
      // (que so queria medir a ordem do ack) ficava vermelho.
      tenant: {
        findUnique: jest.fn(() =>
          Promise.resolve({ lifecycleStatus: TenantLifecycleStatus.ACTIVE }),
        ),
      },
    };
    const prisma = {
      ...tx,
      $transaction: jest.fn(
        async (fn: (client: unknown) => Promise<unknown>) => {
          transactions += 1;
          // 1a transacao = pagina (persistPage); 2a = commit final.
          if (options.failFinalCommit && transactions === 2) {
            timeline.push('commit:failed');
            throw new Error('deadlock detected');
          }
          const result = await fn(tx);
          timeline.push(`transaction:${transactions}`);
          return result;
        },
      ),
    };
    const sendCommand = jest.fn((_: unknown, command: { type: string }) => {
      timeline.push(`ack:${command.type}`);
      return Promise.resolve({ kind: 'SUCCESS' });
    });
    const adapter = {
      provider: 'ifood',
      contractVersion: 1,
      mode: 'READ_ONLY',
      streams: ['orders'],
      baselineStreams: [],
      streamContracts: [
        { stream: 'orders', mode: 'DELTA', entityTypes: ['ORDER'] },
      ],
      supportedCommands: [],
      pull: jest.fn(() =>
        Promise.resolve({
          records: [],
          nextCursor: null,
          watermark: null,
          acknowledgeTokens: ['ev-1', 'ev-2'],
          channelEvents: [],
        }),
      ),
      sendCommand,
    };
    const service = Object.create(IntegrationSyncService.prototype) as {
      executeClaimed(claim: unknown): Promise<unknown>;
      prisma: unknown;
      entitlements: unknown;
      connections: unknown;
      registry: unknown;
      realtime: unknown;
    };
    service.prisma = prisma;
    service.entitlements = { resolveMany: () => Promise.resolve([]) };
    service.connections = {
      assertConnectionSecretScope: () => undefined,
      assertConnectionExecutionPolicy: () => undefined,
      context: () => ({}),
    };
    service.registry = { get: () => adapter };
    service.realtime = { emitToBranch: () => undefined };
    const connection = {
      id: 'conn-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'ifood',
      adapterVersion: 1,
      executionRevision: 1,
      status: 'ACTIVE',
      config: {},
      secretRef: null,
    };
    const run = {
      id: 'run-1',
      stream: 'orders',
      adapterVersion: 1,
      executionRevision: 1,
      attempts: 1,
      pagesProcessed: 0,
      sourceExhausted: false,
      replayFromStart: false,
      cursorBefore: null,
      cursorAfter: null,
      received: 0,
      persisted: 0,
      deduplicated: 0,
      discarded: 0,
      tombstoned: 0,
    };
    const claim = {
      run,
      connection,
      leaseToken: 'lease-1',
      limits: resolveSyncLimits({}),
    };
    return { service, claim, timeline, sendCommand, prisma, adapter };
  }

  it('sucesso: ACKNOWLEDGE_EVENTS sai DEPOIS do $transaction final, com os tokens da pagina', async () => {
    const h = harness({ failFinalCommit: false });
    await h.service.executeClaimed(h.claim);
    expect(h.timeline).toEqual([
      'transaction:1',
      'transaction:2',
      'ack:ACKNOWLEDGE_EVENTS',
    ]);
    expect(h.sendCommand).toHaveBeenCalledTimes(1);
    expect(h.sendCommand.mock.calls[0][1]).toMatchObject({
      type: 'ACKNOWLEDGE_EVENTS',
      idempotencyKey: 'ack:run-1:0',
      payload: { eventIds: ['ev-1', 'ev-2'] },
    });
    // A pagina pediu o pull com a lista de conhecidos e o sinal (A-05/A-17).
    const pullRequest = asRecord(h.adapter.pull.mock.calls[0][1]);
    expect(pullRequest.knownExternalIds).toBeInstanceOf(Set);
    expect(pullRequest.signal).toBeInstanceOf(AbortSignal);
  });

  it('transacao final falha: o ack NUNCA sai e o run e marcado sem confirmar nada no parceiro', async () => {
    const h = harness({ failFinalCommit: true });
    await h.service.executeClaimed(h.claim);
    expect(h.sendCommand).not.toHaveBeenCalled();
    expect(h.timeline).toEqual([
      'transaction:1',
      'commit:failed',
      // A 3a transacao e a do catch (marca o run); nenhum ack entre elas.
      'transaction:3',
    ]);
  });
});

/** A-17: o timeout da pagina dispara o cancelamento ANTES de rejeitar. */
describe('withTimeout cancela a operacao (A-17)', () => {
  it('chama onTimeout e rejeita com o codigo; operacao que termina antes nao cancela', async () => {
    const onTimeout = jest.fn();
    await expect(
      withTimeout(
        new Promise(() => undefined),
        5,
        'X_TIMEOUT',
        'prazo',
        onTimeout,
      ),
    ).rejects.toMatchObject({ code: 'X_TIMEOUT', retryable: true });
    expect(onTimeout).toHaveBeenCalledTimes(1);

    const quick = jest.fn();
    await expect(
      withTimeout(Promise.resolve('ok'), 50, 'X_TIMEOUT', 'prazo', quick),
    ).resolves.toBe('ok');
    expect(quick).not.toHaveBeenCalled();
  });
});

/**
 * A-08 (lado do sync): o PLC de Totem (DINE_IN) materializa ja em SENT, entra
 * no coletor do aceite vindo do parceiro e NAO enfileira ACCEPT_ORDER — a
 * linha do diario nasce SUCCEEDED, como a de todo pedido que nasce
 * confirmado. Sem DRAFT, a tela nao tem "Aceitar" para mostrar.
 */
describe('Totem (DINE_IN) com PLC isolado na pagina (A-08)', () => {
  it('nasce SENT, abre comanda, coleta para acceptFromPartner e nao enfileira ACCEPT_ORDER', async () => {
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });
    const materialized: string[] = [];
    const partnerConfirmed: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'PLACED',
          orderType: 'DINE_IN',
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2500,
            },
          ],
          totalCents: 2500,
        }),
      ] as never,
      1,
      materialized,
      [],
      partnerConfirmed,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(h.orderCreates[0].data).toMatchObject({
      channel: 'DINE_IN',
      status: OrderStatus.SENT,
    });
    expect(h.ticketCreates).toHaveLength(1);
    expect(partnerConfirmed).toEqual(materialized);
    const accept = h.commandUpserts.find(
      (entry) => entry.create?.type === 'ACCEPT_ORDER',
    );
    expect(accept?.create.status).toBe('SUCCEEDED');
    expect(
      h.commandUpserts.some((entry) => entry.create?.status === 'PENDING'),
    ).toBe(false);
  });

  it('PLC de DELIVERY segue DRAFT, sem comanda, fora do coletor do parceiro (controle)', async () => {
    const h = channelTx({
      link: null,
      productMappings: [
        {
          externalId: 'SKU-1',
          externalNameKey: null,
          localEntityId: 'product-1',
        },
      ],
    });
    const partnerConfirmed: string[] = [];
    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        orderRecord({
          status: 'PLACED',
          orderType: 'DELIVERY',
          items: [
            {
              externalRef: 'SKU-1',
              name: 'Prato',
              quantity: 1,
              unitPriceCents: 2500,
            },
          ],
          totalCents: 2500,
        }),
      ] as never,
      1,
      [],
      [],
      partnerConfirmed,
    );
    expect(h.orderCreates[0].data).toMatchObject({ status: OrderStatus.DRAFT });
    expect(h.ticketCreates).toHaveLength(0);
    expect(partnerConfirmed).toEqual([]);
  });
});

/**
 * H-1 (16/11/2026): o pedido de SALAO do iFood nunca virava venda e derrubava a
 * sincronizacao da loja inteira.
 *
 * Medido na conta de teste local (6 reproducoes): toda corrida ficava FAILED
 * com "violates check constraint Bill_origin_check", o evento nunca recebia
 * ack, a falha voltava a cada ~32 s, os pedidos SEGUINTES do merchant tambem
 * nao viravam venda e o log nao tinha uma linha de erro.
 */
describe('H-1: pedido de salao do iFood e falha isolada por pedido', () => {
  const MAPPINGS = [
    { externalId: 'SKU-1', externalNameKey: null, localEntityId: 'product-1' },
  ];
  const ITEMS = [
    { externalRef: 'SKU-1', name: 'Prato', quantity: 1, unitPriceCents: 2500 },
  ];
  const FAILED_ISSUE_PREFIX = `${CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE}:`;

  function recordOf(externalId: string, payload: Args) {
    const base = orderRecord(payload);
    return { ...base, record: { ...base.record, externalId } };
  }

  /**
   * `Bill_origin_check` (migration 20260710160000_omnichannel_finance_couriers)
   * copiada do banco para o duble: conta DINE_IN so com mesa e sem pedido;
   * fora do salao, so com pedido e sem mesa. Sem ela o duble aceitaria a conta
   * que o Postgres recusa, e o teste passaria pelo caminho que a producao nao
   * tem.
   */
  function enforceBillOriginCheck(h: ReturnType<typeof channelTx>) {
    h.tx.bill.create.mockImplementation((args: CreateArgs) => {
      const { data } = args;
      const withTable = data.tableSessionId != null;
      const withOrder = data.orderId != null;
      const respects =
        data.channel === 'DINE_IN'
          ? withTable && !withOrder
          : !withTable && withOrder;
      if (!respects) {
        return Promise.reject(
          Object.assign(
            new Error(
              'new row for relation "Bill" violates check constraint "Bill_origin_check"',
            ),
            { code: 'P2039' },
          ),
        );
      }
      h.billCreates.push(args);
      return Promise.resolve({ id: `bill-${h.billCreates.length}` });
    });
  }

  let errorLog: jest.SpyInstance;
  beforeEach(() => {
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => errorLog.mockRestore());

  it.each(['INDOOR', 'DINE_IN'])(
    'salao do iFood (%s) vira pedido, comanda e conta SEM mesa',
    async (orderType) => {
      const h = channelTx({
        link: null,
        policy: BILLING_POLICY_ROW,
        productMappings: MAPPINGS,
      });
      enforceBillOriginCheck(h);
      const materialized: string[] = [];

      await linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [
          orderRecord({
            status: 'CFM',
            orderType,
            items: ITEMS,
            totalCents: 2500,
            pendingCents: 0,
          }),
        ] as never,
        1,
        materialized,
      );

      // O PEDIDO continua de salao: e o canal que faz o pronto obrigatorio sair
      // para o iFood e que tira o pedido da Central de Rotas.
      expect(h.orderCreates).toHaveLength(1);
      expect(h.orderCreates[0].data.channel).toBe('DINE_IN');
      expect(h.ticketCreates).toHaveLength(1);
      expect(materialized).toEqual(['order-new-1']);
      // A CONTA nasce do pedido, sem mesa — e por isso nao pode ser DINE_IN.
      expect(h.billCreates).toHaveLength(1);
      const conta = h.billCreates[0].data;
      expect(conta.tableSessionId).toBeNull();
      expect(conta.orderId).toBe('order-new-1');
      // Balcao: venda presencial sem mesa (ver `channelBillChannel`).
      expect(conta.channel).toBe('COUNTER');
      expect(conta.status).toBe(BillStatus.PAID);
      expect(
        h.issueUpserts.some((issue) =>
          String(issue.create.issueKey).startsWith(FAILED_ISSUE_PREFIX),
        ),
      ).toBe(false);
      expect(errorLog).not.toHaveBeenCalled();
    },
  );

  it('a falha de UM pedido nao trava os outros do merchant: volta ao SAVEPOINT, loga e abre pendencia', async () => {
    const h = channelTx({
      link: null,
      productMappings: MAPPINGS,
      // A segunda passada acha o vinculo que acabou de falhar: nao pode
      // tentar de novo na mesma transacao.
      pendingLinks: [{ externalId: 'ext-quebra', financeSource: 'ESTIMATE' }],
      mirrorPayload: { status: 'CFM', items: ITEMS, totalCents: 2500 },
    });
    h.tx.order.create.mockImplementation((args: CreateArgs) => {
      if (args.data.originRef === 'ext-quebra') {
        return Promise.reject(
          Object.assign(new Error('erro de banco\n  em\n  varias linhas'), {
            code: 'P2004',
          }),
        );
      }
      h.orderCreates.push(args);
      return Promise.resolve({ id: `order-new-${h.orderCreates.length}` });
    });
    const materialized: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        // O pedido que quebra vem PRIMEIRO: o que vem depois e o que travava.
        recordOf('ext-quebra', {
          status: 'CFM',
          items: ITEMS,
          totalCents: 2500,
        }),
        recordOf('ext-ok', { status: 'CFM', items: ITEMS, totalCents: 2500 }),
      ] as never,
      1,
      materialized,
    );

    // O pedido seguinte do mesmo merchant vira venda.
    expect(h.orderCreates).toHaveLength(1);
    expect(h.orderCreates[0].data.originRef).toBe('ext-ok');
    expect(materialized).toEqual(['order-new-1']);
    // O que quebrou volta ao ponto anterior A ELE e fica como espelho sem
    // pedido — a segunda passada o pega no proximo ciclo.
    expect(h.rawStatements).toEqual([
      'SAVEPOINT channel_order_materialization',
      'ROLLBACK TO SAVEPOINT channel_order_materialization',
      'RELEASE SAVEPOINT channel_order_materialization',
      'SAVEPOINT channel_order_materialization',
      'RELEASE SAVEPOINT channel_order_materialization',
    ]);
    // O webhook do parceiro chega em TenantScope: o guard de tenant precisa
    // aceitar cada um destes comandos ali, senao NENHUM pedido do webhook
    // vira venda (medido no banco real em 16/11/2026).
    for (const sql of h.rawStatements) {
      expect(
        resolveTenantRawSqlIntent('$executeRawUnsafe', [sql], 'tenant-1'),
      ).toBe('savepoint');
    }
    const espelho = h.upserts.find(
      (upsert) =>
        asRecord(asRecord(upsert.where).connectionId_merchantRef_externalId)
          .externalId === 'ext-quebra',
    );
    expect(espelho?.create.orderId).toBeNull();
    expect(h.tx.order.create).toHaveBeenCalledTimes(2);
    expect(h.linkUpdates).toHaveLength(0);
    // Pendencia CRITICAL na Central de Integracoes, com o codigo do erro.
    const pendencia = h.issueUpserts.find(
      (issue) => issue.create.issueKey === `${FAILED_ISSUE_PREFIX}ext-quebra`,
    );
    expect(pendencia?.create).toMatchObject({
      issueType: CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE,
      severity: 'CRITICAL',
      externalId: 'ext-quebra',
    });
    expect(asRecord(pendencia?.create.actual).errorCode).toBe('P2004');
    // E uma linha de erro no log, em UMA linha, com o pedido e o codigo.
    expect(errorLog).toHaveBeenCalledTimes(1);
    const linha = String((errorLog.mock.calls as unknown[][])[0][0]);
    expect(linha).toContain('pedido_externo=ext-quebra');
    expect(linha).toContain('codigo=P2004');
    expect(linha).not.toContain('\n');
  });

  it('segunda passada: um vinculo que nao grava nao prende os outros', async () => {
    const h = channelTx({
      link: null,
      productMappings: MAPPINGS,
      pendingLinks: [
        { externalId: 'ext-preso-1', financeSource: 'ESTIMATE' },
        { externalId: 'ext-preso-2', financeSource: 'ESTIMATE' },
      ],
      mirrorPayload: { status: 'CFM', items: ITEMS, totalCents: 2500 },
    });
    h.tx.order.create.mockImplementation((args: CreateArgs) => {
      if (args.data.originRef === 'ext-preso-1') {
        return Promise.reject(
          Object.assign(new Error('boom'), { code: 'P2003' }),
        );
      }
      h.orderCreates.push(args);
      return Promise.resolve({ id: `order-new-${h.orderCreates.length}` });
    });

    await linkChannelOrders(h.tx as never, CONNECTION, [], 1);

    expect(h.linkUpdates).toHaveLength(1);
    expect(
      asRecord(
        asRecord(h.linkUpdates[0].where).connectionId_merchantRef_externalId,
      ).externalId,
    ).toBe('ext-preso-2');
    expect(h.linkUpdates[0].data.orderId).toBe('order-new-1');
    expect(errorLog).toHaveBeenCalledTimes(1);
  });

  it('quando o pedido enfim vira venda, a pendencia de falha fecha sozinha', async () => {
    const h = channelTx({ link: null, productMappings: MAPPINGS });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [
        recordOf('ext-1', { status: 'CFM', items: ITEMS, totalCents: 2500 }),
      ] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(1);
    const fechamentos = (
      h.tx.integrationReconciliationIssue.updateMany.mock
        .calls as unknown as Array<[UpdateArgs]>
    ).filter(([args]) => args.where.issueKey === `${FAILED_ISSUE_PREFIX}ext-1`);
    expect(fechamentos).toHaveLength(1);
    expect(fechamentos[0][0].data).toMatchObject({ status: 'RESOLVED' });
  });

  it('transacao morta (o SAVEPOINT nao volta): o erro ORIGINAL sobe, como antes', async () => {
    const h = channelTx({ link: null, productMappings: MAPPINGS });
    const original = Object.assign(new Error('Transaction already closed'), {
      code: 'P2028',
    });
    h.tx.order.create.mockImplementation(() => Promise.reject(original));
    h.tx.$executeRaw.mockImplementation((strings: TemplateStringsArray) =>
      strings.join('?').includes('ROLLBACK')
        ? Promise.reject(new Error('current transaction is aborted'))
        : Promise.resolve(0),
    );

    await expect(
      linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [
          orderRecord({ status: 'CFM', items: ITEMS, totalCents: 2500 }),
        ] as never,
        1,
      ),
    ).rejects.toBe(original);
    expect(errorLog).not.toHaveBeenCalled();
  });
});

/**
 * P1-5 (botao): "Sincronizar agora" logo depois de um polling nao pode virar
 * um segundo GET dentro dos 30 s. A execucao nasce PENDING com `availableAt`
 * = ultimo polling + 30 s; fora da janela, nasce para rodar ja.
 */
describe('start(): "Sincronizar agora" respeita o piso do polling (P1-5)', () => {
  function harness(lastPollAt: Date | null) {
    const creates: CreateArgs[] = [];
    const tx = {
      $queryRaw: jest.fn(() => Promise.resolve([{ locked: true }])),
      integrationSyncRun: {
        findFirst: jest.fn((args: FindArgs) => {
          // 1a leitura: execucao ativa (nenhuma); 2a: a ultima, para o piso.
          const where = args.where ?? {};
          if (where.status) return Promise.resolve(null);
          return Promise.resolve(
            lastPollAt
              ? { lastPollAt, startedAt: null, createdAt: lastPollAt }
              : null,
          );
        }),
        create: jest.fn((args: CreateArgs) => {
          creates.push(args);
          return Promise.resolve({ id: 'run-new', ...args.data });
        }),
      },
      integrationSyncCursor: {
        findUnique: jest.fn(() => Promise.resolve(null)),
      },
    };
    const connection = {
      id: 'conn-1',
      publicId: 'pub-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'ifood',
      adapterVersion: 1,
      executionRevision: 3,
      status: 'ACTIVE',
      secretRef: null,
      config: {},
    };
    const service = new IntegrationSyncService(
      {
        $transaction: jest.fn((fn: (client: unknown) => Promise<unknown>) =>
          fn(tx),
        ),
      } as never,
      {
        findScoped: jest.fn(() => Promise.resolve(connection)),
        assertConnectionSecretScope: jest.fn(),
        assertConnectionExecutionPolicy: jest.fn(),
      } as never,
      {
        get: () => ({
          contractVersion: 1,
          streams: ['orders'],
          streamContracts: [
            { stream: 'orders', mode: 'DELTA', entityTypes: ['ORDER'] },
          ],
        }),
      } as never,
      { resolveMany: () => Promise.resolve([]) } as never,
      { emitToBranch: jest.fn() } as never,
    );
    return { service, creates };
  }
  const input = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicId: 'pub-1',
    stream: 'orders',
    trigger: 'user:op-1',
  };

  it('polling ha 10 s: a execucao nasce agendada para ultimo + 30 s + folga', async () => {
    const lastPollAt = new Date(Date.now() - 10_000);
    const h = harness(lastPollAt);
    await h.service.start(input);
    expect(h.creates).toHaveLength(1);
    expect(h.creates[0].data.availableAt).toEqual(
      new Date(
        lastPollAt.getTime() +
          POLLING_MIN_INTERVAL_MS +
          POLLING_SCHEDULE_MARGIN_MS,
      ),
    );
    expect(h.creates[0].data).toMatchObject({
      status: 'PENDING',
      trigger: 'user:op-1',
    });
  });

  it('polling ha 45 s (ou nunca): nasce para rodar ja (sem availableAt explicito)', async () => {
    const stale = harness(new Date(Date.now() - 45_000));
    await stale.service.start(input);
    expect('availableAt' in stale.creates[0].data).toBe(false);
    const never = harness(null);
    await never.service.start(input);
    expect('availableAt' in never.creates[0].data).toBe(false);
  });
});

/*
 * =============================================================================
 * TAREFA 4 (29/08/2026) — WEBHOOK E POLLING LIGADOS AO MESMO TEMPO
 * =============================================================================
 *
 * O assistente de homologacao do iFood nao sabe testar webhook COM polling de
 * fallback: o wizard escolhe um por vez. E, com os dois na cadencia cheia, o
 * mesmo pedido era lido pelas duas vias. O recuo e EXPLICITO — ver
 * `pollingIntervalSecondsFor`.
 */
describe('29/08 - recuo do polling quando o webhook e a via primaria', () => {
  it('a via de eventos so e WEBHOOK quando o operador declarou', () => {
    expect(eventDeliveryMode(null)).toBe('POLLING');
    expect(eventDeliveryMode({})).toBe('POLLING');
    expect(eventDeliveryMode({ ifoodEventDelivery: 'webhook' })).toBe(
      'WEBHOOK',
    );
    expect(eventDeliveryMode({ ifoodEventDelivery: 'WEBHOOK' })).toBe(
      'WEBHOOK',
    );
    // Valor desconhecido cai na via que nao depende da rede publica.
    expect(eventDeliveryMode({ ifoodEventDelivery: 'CARRIER_PIGEON' })).toBe(
      'POLLING',
    );
    expect(eventDeliveryMode(['WEBHOOK'] as never)).toBe('POLLING');
  });

  it('a cadencia de fallback respeita o piso de 30 s e o teto de 300 s', () => {
    expect(webhookFallbackIntervalSeconds({})).toBe(
      WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT,
    );
    expect(
      webhookFallbackIntervalSeconds({
        CHANNEL_SYNC_WEBHOOK_FALLBACK_INTERVAL_SECONDS: '5',
      }),
    ).toBe(30);
    expect(
      webhookFallbackIntervalSeconds({
        CHANNEL_SYNC_WEBHOOK_FALLBACK_INTERVAL_SECONDS: '9000',
      }),
    ).toBe(300);
    expect(
      webhookFallbackIntervalSeconds({
        CHANNEL_SYNC_WEBHOOK_FALLBACK_INTERVAL_SECONDS: 'nao-e-numero',
      }),
    ).toBe(WEBHOOK_FALLBACK_INTERVAL_SECONDS_DEFAULT);
  });

  /**
   * As tres formas que o passo de fechar/reabrir a loja produz, declaradas em
   * vez de `any`: sem elas cada `expect(...create.issueType)` do bloco (A)
   * seria um acesso inseguro, e a catraca de lint da API conta por REGRA.
   */
  type IssueUpsertArgs = {
    create: {
      issueType: string;
      severity: string;
      tenantId: string;
      externalId?: string;
      actual: Record<string, unknown>;
    };
  };
  type IssueResolveArgs = { where: { issueKey: string } };
  type InterruptionInput = {
    description: string;
    start: string;
    end: string;
  };

  function enqueueHarness(input: {
    lastPollAt: Date;
    config: unknown;
    webhookSecretRef: string | null;
    recentReceipt: boolean;
    /*
     * 30/08/2026 — o estado da CONTA entrou na varredura. Os defaults abaixo
     * descrevem uma conta saudavel de provedor sem instrumento de pausa: e
     * exatamente o mundo que os testes de recuo do webhook ja mediam, entao
     * eles continuam medindo a mesma coisa.
     */
    lifecycleStatus?: TenantLifecycleStatus;
    inFlightOrders?: number;
    closure?: { interruptionId: string; expiresAtMs: number } | null;
    adapterPausesStore?: boolean;
    connectionStatus?: IntegrationConnectionStatus;
    /**
     * `undefined` = a matriz de autoridade concede escrita no provedor;
     * `null` = linha ausente, que e o default FAIL-CLOSED de `resolveAuthority`
     * ("sem decisao explicita, espelha").
     */
    authorityMode?: IntegrationAuthorityMode | null;
  }) {
    const creates: CreateArgs[] = [];
    const receiptFindFirst = jest.fn(() =>
      Promise.resolve(input.recentReceipt ? { id: 'receipt-1' } : null),
    );
    const issueUpserts: IssueUpsertArgs[] = [];
    const issueResolves: IssueResolveArgs[] = [];
    const interruptionsCreated: InterruptionInput[] = [];
    const interruptionsDeleted: string[] = [];
    const linkCount = jest.fn(() => Promise.resolve(input.inFlightOrders ?? 0));
    const tenantFindMany = jest.fn(() =>
      Promise.resolve([
        {
          id: 'tenant-1',
          lifecycleStatus:
            input.lifecycleStatus ?? TenantLifecycleStatus.ACTIVE,
        },
      ]),
    );
    const service = Object.create(IntegrationSyncService.prototype) as Pick<
      IntegrationSyncService,
      'enqueueDueConnections'
    > & { prisma: unknown; registry: unknown; connections: unknown };
    service.prisma = {
      tenant: { findMany: tenantFindMany },
      channelOrderLink: { count: linkCount },
      integrationReconciliationIssue: {
        findMany: jest.fn(() =>
          Promise.resolve(
            input.closure
              ? [{ connectionId: 'conn-1', actual: input.closure }]
              : [],
          ),
        ),
        upsert: jest.fn((args: IssueUpsertArgs) => {
          issueUpserts.push(args);
          return Promise.resolve(args);
        }),
        updateMany: jest.fn((args: IssueResolveArgs) => {
          issueResolves.push(args);
          return Promise.resolve({ count: 1 });
        }),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn(() =>
          Promise.resolve(
            input.authorityMode === null
              ? null
              : {
                  authorityMode:
                    input.authorityMode ??
                    IntegrationAuthorityMode.ASSISTED_WRITE,
                  ownsOrderLifecycle: false,
                  ownsStockEffects: false,
                  ownsKitchenTickets: false,
                  ownsBilling: false,
                  ownsFiscal: false,
                },
          ),
        ),
      },
      integrationConnection: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            status:
              input.connectionStatus ?? IntegrationConnectionStatus.ACTIVE,
          }),
        ),
        findMany: jest.fn(() =>
          Promise.resolve([
            {
              id: 'conn-1',
              tenantId: 'tenant-1',
              branchId: 'branch-1',
              provider: 'ifood',
              adapterVersion: 1,
              executionRevision: 1,
              webhookSecretRef: input.webhookSecretRef,
              config: input.config,
              mode: 'LIVE',
              secretRef: 'secret://ifood/conn-1',
            },
          ]),
        ),
      },
      integrationWebhookReceipt: { findFirst: receiptFindFirst },
      integrationSyncRun: {
        count: jest.fn(() => Promise.resolve(0)),
        findFirst: jest.fn(() =>
          Promise.resolve({
            createdAt: input.lastPollAt,
            startedAt: input.lastPollAt,
            lastPollAt: input.lastPollAt,
          }),
        ),
        create: jest.fn((args: CreateArgs) => {
          creates.push(args);
          return Promise.resolve(args);
        }),
      },
    };
    const adapter: Record<string, unknown> = { streams: ['orders'] };
    if (input.adapterPausesStore) {
      adapter.createInterruption = (
        _context: unknown,
        payload: InterruptionInput,
      ) => {
        interruptionsCreated.push(payload);
        return Promise.resolve({ id: 'pausa-1' });
      };
      adapter.deleteInterruption = (_context: unknown, id: string) => {
        interruptionsDeleted.push(id);
        return Promise.resolve({ removed: true });
      };
    }
    service.registry = { get: () => adapter };
    service.connections = { context: () => ({ connectionId: 'conn-1' }) };
    return {
      service,
      creates,
      receiptFindFirst,
      issueUpserts,
      issueResolves,
      interruptionsCreated,
      interruptionsDeleted,
      linkCount,
      tenantFindMany,
    };
  }

  const NOW = new Date('2026-08-29T12:00:00.000Z');
  /** 60 s desde o ultimo polling: passa do teto de 30 s, nao do de 120 s. */
  const POLLED_60S_AGO = new Date(NOW.getTime() - 60_000);

  it('webhook DECLARADO e saudavel: o polling RECUA (nao enfileira aos 60 s)', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_60S_AGO,
      config: { ifoodEventDelivery: 'WEBHOOK' },
      webhookSecretRef: 'secret://ifood/webhook',
      recentReceipt: true,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 0,
      connections: 1,
      quiesced: 0,
    });
    expect(h.creates).toHaveLength(0);
    // A saude do webhook e medida por RECIBO recente, nao por configuracao.
    expect(h.receiptFindFirst).toHaveBeenCalledTimes(1);
  });

  it('webhook declarado mas MUDO: o polling assume na cadencia cheia', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_60S_AGO,
      config: { ifoodEventDelivery: 'WEBHOOK' },
      webhookSecretRef: 'secret://ifood/webhook',
      recentReceipt: false,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 1,
      connections: 1,
      quiesced: 0,
    });
    // E EXATAMENTE o teste manual que o portal descreve ("desligue o endpoint
    // e valide que o Polling assume"), so que automatico e sem ninguem olhando.
    expect(h.creates).toHaveLength(1);
  });

  it('segredo de webhook gravado NAO basta: sem declaracao, a cadencia e a de sempre', async () => {
    // Recuar sozinho trocaria um risco de POLITICA por um de RECEITA: a loja
    // sai do ar para o consumidor quando o polling para.
    const h = enqueueHarness({
      lastPollAt: POLLED_60S_AGO,
      config: {},
      webhookSecretRef: 'secret://ifood/webhook',
      recentReceipt: true,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 1,
      connections: 1,
      quiesced: 0,
    });
    expect(h.receiptFindFirst).not.toHaveBeenCalled();
  });

  it('declaracao WEBHOOK sem segredo gravado tambem nao recua', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_60S_AGO,
      config: { ifoodEventDelivery: 'WEBHOOK' },
      webhookSecretRef: null,
      recentReceipt: true,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 1,
      connections: 1,
      quiesced: 0,
    });
    expect(h.receiptFindFirst).not.toHaveBeenCalled();
  });

  it('mesmo recuado, o polling NAO some: passados 123 s ele roda', async () => {
    const h = enqueueHarness({
      lastPollAt: new Date(NOW.getTime() - 123_000),
      config: { ifoodEventDelivery: 'WEBHOOK' },
      webhookSecretRef: 'secret://ifood/webhook',
      recentReceipt: true,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 1,
      connections: 1,
      quiesced: 0,
    });
  });

  /*
   * ===========================================================================
   * 30/08/2026 — (B) A CONTA CORTADA PAROU DE CUSTAR
   * ===========================================================================
   *
   * O orcamento de requisicoes do iFood e do APLICATIVO (Client ID) e e
   * compartilhado por TODOS os clientes da plataforma. Ate aqui esta varredura
   * era cega ao `lifecycleStatus`: um cliente suspenso a mao queimava 2.880
   * chamadas/dia do orcamento de quem nao devia nada.
   *
   * A recusa nao podia lancar — `executeClaimed` marca FAILED e rebaixa a
   * conexao para DEGRADED — entao a decisao mora AQUI, antes de existir
   * execucao: sem run, sem conexao rebaixada e sem uma chamada ao parceiro.
   */
  const POLLED_33S_AGO = new Date(NOW.getTime() - 33_000);

  it('CONTROLE: conta ACTIVE enfileira normalmente (o fixture nao e um beco sem saida)', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_33S_AGO,
      config: {},
      webhookSecretRef: null,
      recentReceipt: false,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 1,
      connections: 1,
      quiesced: 0,
    });
    // Conta saudavel nao paga a consulta de pedidos em voo.
    expect(h.linkCount).not.toHaveBeenCalled();
  });

  it('conta SUSPENDED sem pedido em voo: o polling PARA e nenhuma chamada e gasta', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_33S_AGO,
      config: {},
      webhookSecretRef: null,
      recentReceipt: false,
      lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
      inFlightOrders: 0,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 0,
      connections: 1,
      quiesced: 1,
    });
    // Nenhuma execucao: nem PENDING para rodar, nem FAILED para investigar.
    expect(h.creates).toHaveLength(0);
  });

  it.each([
    [TenantLifecycleStatus.INACTIVE],
    [TenantLifecycleStatus.ANONYMIZED],
  ])('degrau %s tambem silencia a corrida', async (lifecycleStatus) => {
    const h = enqueueHarness({
      lastPollAt: POLLED_33S_AGO,
      config: {},
      webhookSecretRef: null,
      recentReceipt: false,
      lifecycleStatus,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 0,
      connections: 1,
      quiesced: 1,
    });
  });

  /*
   * "Recusa o NOVO, nunca abandona o que ja existe." O polling e o canal por
   * onde chegam CAN, CON e CFM dos pedidos JA materializados. Parar com pedido
   * em voo deixaria a conta aberta, o insumo fora do estoque e o estorno sem
   * abrir — e nada disso apareceria como erro em lugar nenhum.
   */
  it('conta SUSPENDED COM pedido em voo: o polling CONTINUA ate o ultimo terminar', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_33S_AGO,
      config: {},
      webhookSecretRef: null,
      recentReceipt: false,
      lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
      inFlightOrders: 2,
    });
    await expect(h.service.enqueueDueConnections(NOW)).resolves.toEqual({
      enqueued: 1,
      connections: 1,
      quiesced: 0,
    });
    expect(h.creates).toHaveLength(1);
  });

  it('a contagem de pedidos em voo e escopada por tenant e ignora o que ja terminou', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_33S_AGO,
      config: {},
      webhookSecretRef: null,
      recentReceipt: false,
      lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
    });
    await h.service.enqueueDueConnections(NOW);
    expect(h.linkCount).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        connectionId: 'conn-1',
        // `orderId != null` distingue "virou venda" de espelho puro;
        // `materializedAt` seria o campo intuitivo e o errado — ele fica
        // preenchido para sempre, inclusive depois de o pedido terminar.
        orderId: { not: null },
        // `REMOVED_BY_SOURCE` sai junto dos terminais sem ser um: vinculo que a
        // fonte apagou nunca recebera evento, e conta-lo prenderia a conexao em
        // DRAIN — polando para sempre uma conta cortada.
        externalStatus: {
          notIn: ['CON', 'CONCLUDED', 'CAN', 'CANCELLED', 'REMOVED_BY_SOURCE'],
        },
      },
    });
  });

  it('o estado da conta e lido em UM lote, e nao uma consulta por conexao', async () => {
    const h = enqueueHarness({
      lastPollAt: POLLED_33S_AGO,
      config: {},
      webhookSecretRef: null,
      recentReceipt: false,
    });
    await h.service.enqueueDueConnections(NOW);
    expect(h.tenantFindMany).toHaveBeenCalledTimes(1);
    expect(h.tenantFindMany).toHaveBeenCalledWith({
      where: { id: { in: ['tenant-1'] } },
      select: { id: true, lifecycleStatus: true },
    });
  });

  /*
   * ===========================================================================
   * 30/08/2026 — (A) A LOJA CONTINUA ABERTA NO PARCEIRO
   * ===========================================================================
   *
   * Parar de polar NAO e o instrumento: numa conexao que declarou
   * `ifoodEventDelivery = 'WEBHOOK'` o estado online nao depende do nosso
   * polling, e o pedido continua chegando depois do silencio. Fechar a loja
   * precisa da INTERRUPCAO — que e uma acao para fora, sobre a receita de
   * outra pessoa.
   */
  describe('(A) fechar a loja no parceiro', () => {
    const CHAVE = 'CHANNEL_ACCOUNT_AUTO_CLOSE_STORE';
    const original = process.env[CHAVE];
    afterEach(() => {
      if (original === undefined) delete process.env[CHAVE];
      else process.env[CHAVE] = original;
    });

    function contaCortada(extra: Record<string, unknown> = {}) {
      return enqueueHarness({
        lastPollAt: POLLED_33S_AGO,
        config: {},
        webhookSecretRef: null,
        recentReceipt: false,
        lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
        adapterPausesStore: true,
        ...extra,
      });
    }

    it('por PADRAO a acao e OFERECIDA: pendencia gravada, parceiro intocado', async () => {
      delete process.env[CHAVE];
      const h = contaCortada();
      await h.service.enqueueDueConnections(NOW);

      // NADA saiu para o parceiro.
      expect(h.interruptionsCreated).toHaveLength(0);
      expect(h.interruptionsDeleted).toHaveLength(0);
      // E o registro de que a acao existe e NAO foi usada.
      expect(h.issueUpserts).toHaveLength(1);
      const pendencia = h.issueUpserts[0].create;
      expect(pendencia.issueType).toBe('CHANNEL_STORE_STILL_OPEN');
      expect(pendencia.severity).toBe('CRITICAL');
      expect(pendencia.tenantId).toBe('tenant-1');
      // Pendencia de CONEXAO: nao ha pedido nenhum para nomear.
      expect(pendencia.externalId).toBeUndefined();
      expect(pendencia.actual.notClosedBecause).toBe('NOT_ARMED');
      expect(pendencia.actual.accountState).toBe('SUSPENDED');
    });

    it('CONTROLE: conta saudavel nao oferece nem fecha nada', async () => {
      delete process.env[CHAVE];
      const h = enqueueHarness({
        lastPollAt: POLLED_33S_AGO,
        config: {},
        webhookSecretRef: null,
        recentReceipt: false,
        adapterPausesStore: true,
      });
      await h.service.enqueueDueConnections(NOW);
      expect(h.issueUpserts).toHaveLength(0);
      expect(h.interruptionsCreated).toHaveLength(0);
    });

    it('a string "false" NAO arma o automatico', async () => {
      process.env[CHAVE] = 'false';
      const h = contaCortada();
      await h.service.enqueueDueConnections(NOW);
      expect(h.interruptionsCreated).toHaveLength(0);
      expect(h.issueUpserts[0].create.issueType).toBe(
        'CHANNEL_STORE_STILL_OPEN',
      );
    });

    it('com a chave ARMADA a loja e fechada, e o id da pausa fica gravado', async () => {
      process.env[CHAVE] = 'true';
      const h = contaCortada();
      await h.service.enqueueDueConnections(NOW);

      expect(h.interruptionsCreated).toHaveLength(1);
      const pausa = h.interruptionsCreated[0];
      expect(pausa.start).toBe(NOW.toISOString());
      // 7 dias: o TETO do parceiro, escolhido por aritmetica de politica — e a
      // janela que produz MENOS escritas no endpoint medido `interruptions`.
      expect(Date.parse(pausa.end) - NOW.getTime()).toBe(10_080 * 60_000);
      // O motivo fica visivel no Portal do Parceiro e nao conta a vida
      // comercial do cliente: e a proibicao (3) do portao de conta.
      expect(pausa.description).not.toMatch(/suspens|assinatur/i);

      const registro = h.issueUpserts.find(
        (u) => u.create.issueType === 'CHANNEL_STORE_CLOSED_BY_PLATFORM',
      );
      expect(registro?.create.actual.interruptionId).toBe('pausa-1');
      expect(registro?.create.actual.expiresAtMs).toBe(
        NOW.getTime() + 10_080 * 60_000,
      );
      // A oferta deixa de estar de pe: a acao foi usada.
      expect(
        h.issueResolves.some(
          (r) => r.where.issueKey === 'CHANNEL_STORE_STILL_OPEN',
        ),
      ).toBe(true);
    });

    /*
     * A LOJA E DO OPERADOR. Se ele (ou o suporte do parceiro) remover a nossa
     * pausa, NAO re-fechamos dentro da janela: um laco de POST contra um
     * DELETE humano seria escrita recorrente num endpoint que a politica mede
     * em 2% — contra o APLICATIVO inteiro, de todos os clientes.
     */
    it('ja fechamos e a janela vale: nao re-fecha, nem armado', async () => {
      process.env[CHAVE] = 'true';
      const h = contaCortada({
        closure: {
          interruptionId: 'pausa-1',
          expiresAtMs: NOW.getTime() + 60_000,
        },
      });
      await h.service.enqueueDueConnections(NOW);
      expect(h.interruptionsCreated).toHaveLength(0);
      expect(h.issueUpserts).toHaveLength(0);
    });

    it('janela vencida: renova a pausa (o parceiro so aceita 7 dias)', async () => {
      process.env[CHAVE] = 'true';
      const h = contaCortada({
        closure: { interruptionId: 'pausa-1', expiresAtMs: NOW.getTime() - 1 },
      });
      await h.service.enqueueDueConnections(NOW);
      expect(h.interruptionsCreated).toHaveLength(1);
    });

    it('conexao PAUSADA pelo operador: volta a oferecer, sem tocar o parceiro', async () => {
      process.env[CHAVE] = 'true';
      const h = contaCortada({
        connectionStatus: IntegrationConnectionStatus.PAUSED,
      });
      await h.service.enqueueDueConnections(NOW);
      expect(h.interruptionsCreated).toHaveLength(0);
      expect(h.issueUpserts[0].create.actual.notClosedBecause).toBe(
        'PROVIDER_COMMANDS_BLOCKED',
      );
    });

    /*
     * O fechamento passa pelo MESMO kill switch de toda escrita no provedor
     * (`ChannelMerchantService.createInterruption` assere `COMMAND_PROVIDER`
     * antes de pausar a loja). Matriz sem linha e o default fail-closed de
     * `resolveAuthority`: "sem decisao explicita, espelha".
     */
    it('matriz de autoridade em modo espelho tambem barra o fechamento', async () => {
      process.env[CHAVE] = 'true';
      const h = contaCortada({ authorityMode: null });
      await h.service.enqueueDueConnections(NOW);
      expect(h.interruptionsCreated).toHaveLength(0);
      expect(h.issueUpserts[0].create.actual.notClosedBecause).toBe(
        'PROVIDER_COMMANDS_BLOCKED',
      );
    });

    it('provedor sem instrumento de pausa nao gera nem oferta', async () => {
      process.env[CHAVE] = 'true';
      const h = contaCortada({ adapterPausesStore: false });
      await h.service.enqueueDueConnections(NOW);
      expect(h.issueUpserts).toHaveLength(0);
    });

    /*
     * A VOLTA E OBRIGATORIA E NAO DEPENDE DA CHAVE. `SUSPENDED` reverte com um
     * clique; um caminho de ida sem volta seria pior que o buraco atual.
     */
    it('conta reativada: a pausa que criamos e removida, mesmo com a chave desligada', async () => {
      delete process.env[CHAVE];
      const h = enqueueHarness({
        lastPollAt: POLLED_33S_AGO,
        config: {},
        webhookSecretRef: null,
        recentReceipt: false,
        adapterPausesStore: true,
        closure: {
          interruptionId: 'pausa-1',
          expiresAtMs: NOW.getTime() + 60_000,
        },
      });
      await h.service.enqueueDueConnections(NOW);
      expect(h.interruptionsDeleted).toEqual(['pausa-1']);
      expect(
        h.issueResolves.some(
          (r) => r.where.issueKey === 'CHANNEL_STORE_CLOSED_BY_PLATFORM',
        ),
      ).toBe(true);
      // E a loja volta a sincronizar no mesmo ciclo.
      expect(h.creates).toHaveLength(1);
    });
  });
});

/*
 * =============================================================================
 * TAREFA 5 (29/08/2026) — A CONFIRMACAO QUE RESPONDE 202 E NUNCA VOLTA
 * =============================================================================
 *
 * "A confirmacao retorna 202. O pedido so e efetivamente confirmado quando o
 * EVENTO de confirmacao aparece no polling." Nos acertavamos em nao tratar o
 * 202 como confirmacao — mas ninguem vigiava o evento que nunca chega.
 */
describe('29/08 - vigia da confirmacao sem eco', () => {
  const CONNECTION = {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };
  const NOW = new Date('2026-08-29T12:00:00.000Z');
  const CONFIRMED_AT = new Date(
    NOW.getTime() - PARTNER_CONFIRMATION_ECHO_DEADLINE_MS - 60_000,
  );

  it('so os status que PROVAM o eco contam como eco', () => {
    expect(hasPartnerConfirmationEcho('CONFIRMED')).toBe(true);
    expect(hasPartnerConfirmationEcho('DISPATCHED')).toBe(true);
    // Cancelado depois de confirmado tambem e eco: o parceiro reconheceu o
    // pedido e seguiu. O que se persegue e o SILENCIO.
    expect(hasPartnerConfirmationEcho('CANCELLED')).toBe(true);
    expect(hasPartnerConfirmationEcho('PLACED')).toBe(false);
    expect(hasPartnerConfirmationEcho('')).toBe(false);
    expect(hasPartnerConfirmationEcho(null)).toBe(false);
  });

  function echoHarness(
    link: { externalStatus: string; orderId: string } | null,
  ) {
    const upserts: UpsertArgs[] = [];
    const updates: UpdateArgs[] = [];
    const prisma = {
      providerCommandJournal: {
        findMany: jest.fn(() =>
          Promise.resolve([
            {
              id: 'cmd-1',
              tenantId: CONNECTION.tenantId,
              branchId: CONNECTION.branchId,
              connectionId: CONNECTION.id,
              merchantRef: 'merchant-1',
              externalId: 'pedido-mudo',
              respondedAt: CONFIRMED_AT,
              providerRef: 'confirm:pedido-mudo',
            },
          ]),
        ),
      },
      channelOrderLink: {
        findUnique: jest.fn(() => Promise.resolve(link)),
      },
      integrationReconciliationIssue: {
        upsert: jest.fn((args: UpsertArgs) => {
          upserts.push(args);
          return Promise.resolve({});
        }),
        updateMany: jest.fn((args: UpdateArgs) => {
          updates.push(args);
          return Promise.resolve({ count: 1 });
        }),
      },
    };
    return { prisma, upserts, updates };
  }

  it('confirmado ha mais do que o prazo e ainda PLACED la: abre pendencia CRITICAL', async () => {
    const h = echoHarness({ externalStatus: 'PLACED', orderId: 'order-local' });
    const result = await sweepConfirmationsWithoutEcho(
      h.prisma as never,
      CONNECTION,
      NOW,
    );
    expect(result).toMatchObject({ checked: 1, opened: 1, resolved: 0 });
    expect(h.upserts).toHaveLength(1);
    const created = asRecord(asRecord(h.upserts[0]).create);
    expect(created.issueType).toBe(CONFIRMATION_ECHO_ISSUE_TYPE);
    expect(created.severity).toBe('CRITICAL');
    expect(created.externalId).toBe('pedido-mudo');
    expect(created.localEntityId).toBe('order-local');
    expect(asRecord(created.actual)).toMatchObject({
      partnerStatus: 'PLACED',
      commandStatus: 'SUCCEEDED',
      providerRef: 'confirm:pedido-mudo',
    });
    // A chave e do PEDIDO: o mesmo silencio nao abre dez pendencias.
    expect(
      asRecord(
        asRecord(asRecord(h.upserts[0]).where)
          .connectionId_executionRevision_issueKey,
      ).issueKey,
    ).toBe(`${CONFIRMATION_ECHO_ISSUE_TYPE}:pedido-mudo`);
  });

  it('sem vinculo nenhum tambem e silencio (o pedido nem chegou a existir aqui)', async () => {
    const h = echoHarness(null);
    await expect(
      sweepConfirmationsWithoutEcho(h.prisma as never, CONNECTION, NOW),
    ).resolves.toMatchObject({ opened: 1 });
    expect(
      asRecord(asRecord(asRecord(h.upserts[0]).create).actual).partnerStatus,
    ).toBe('SEM VINCULO');
  });

  it('eco que chegou atrasado RESOLVE a pendencia — vigia que so acende vira ruido', async () => {
    const h = echoHarness({
      externalStatus: 'CONFIRMED',
      orderId: 'order-local',
    });
    const result = await sweepConfirmationsWithoutEcho(
      h.prisma as never,
      CONNECTION,
      NOW,
    );
    expect(result).toMatchObject({ opened: 0, resolved: 1 });
    expect(h.upserts).toHaveLength(0);
    expect(asRecord(asRecord(h.updates[0]).data).status).toBe('RESOLVED');
  });

  it('a eleicao e tenant-scoped e so pega ACCEPT_ORDER que JA respondeu', async () => {
    const h = echoHarness({ externalStatus: 'PLACED', orderId: 'order-local' });
    await sweepConfirmationsWithoutEcho(h.prisma as never, CONNECTION, NOW);
    const where = asRecord(
      asRecord(h.prisma.providerCommandJournal.findMany.mock.calls[0][0]).where,
    );
    expect(where.tenantId).toBe('tenant-1');
    expect(where.connectionId).toBe('conn-1');
    expect(where.type).toBe('ACCEPT_ORDER');
    expect(where.status).toBe('SUCCEEDED');
    // O prazo e medido do `respondedAt`: um comando que acabou de sair nao
    // pode ser cobrado de eco no mesmo instante.
    expect(asRecord(where.respondedAt).lte).toEqual(
      new Date(NOW.getTime() - PARTNER_CONFIRMATION_ECHO_DEADLINE_MS),
    );
  });
});

/**
 * O PORTAO DE CONTA DO CANAL (`channel-account-gate.ts`).
 *
 * O buraco que estas provas fecham estava CONFESSADO por escrito em
 * `orders.controller.ts` ("canais (iFood) continuam abrindo pedido com a
 * assinatura bloqueada") e em `schema.prisma` ("um 'suspenso' que entra no
 * sistema nao esta suspenso"). A medicao de 30/08/2026 confirmava a letra:
 * `lifecycleStatus` nao aparecia UMA VEZ em `integrations/`.
 *
 * Cada teste abaixo foi rodado ANTES contra o defeito real (removendo a
 * checagem do portao no `linkChannelOrders`) e reprovou; o controle
 * `conta saudavel` e quem prova que a recusa vem do estado da conta, e nao de
 * um fixture que nunca materializaria coisa alguma.
 */
describe('portao de conta do canal recusa pedido NOVO e nao abandona o antigo', () => {
  const MAPEADO = [
    { externalId: 'SKU-1', externalNameKey: null, localEntityId: 'product-1' },
  ];

  /** Pedido que o consumidor acabou de fazer no marketplace. */
  function pedidoNovo() {
    return orderRecord({
      status: 'PLACED',
      totalCents: 2_500,
      items: [
        {
          externalRef: 'SKU-1',
          name: 'Prato',
          quantity: 1,
          unitPriceCents: 2_500,
        },
      ],
    });
  }

  /** `PosCoreGate` que recusa por CONTRATO — o corpo exato do portao real. */
  function portaoComercialFechado(): PosCoreGate {
    return {
      assertCanStartWithin: jest.fn(() =>
        Promise.reject(
          new ForbiddenException({
            code: POS_CORE_BLOCKED_CODE,
            message: 'Nao da para abrir um pedido novo.',
            capability: 'pos.core',
            operation: 'ORDER_OPEN',
          }),
        ),
      ),
    } as unknown as PosCoreGate;
  }

  /*
   * O CONTROLE. Sem ele os testes de recusa seriam tautologia: um fixture sem
   * mapeamento de produto tambem produz zero pedidos, e por outro motivo.
   */
  it('conta saudavel materializa o MESMO pedido (o fixture nao e um beco sem saida)', async () => {
    const h = channelTx({ link: null, productMappings: MAPEADO });
    const materializedSink: string[] = [];

    const resultado = await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [pedidoNovo()] as never,
      1,
      materializedSink,
    );

    expect(h.orderCreates).toHaveLength(1);
    expect(materializedSink).toEqual(['order-new-1']);
    expect(resultado.materialized).toBe(1);
    expect(h.issueUpserts).toHaveLength(0);
  });

  it('conta SUSPENDED pela plataforma nao vira venda — e o espelho continua inteiro', async () => {
    const h = channelTx({
      link: null,
      productMappings: MAPEADO,
      tenantLifecycle: TenantLifecycleStatus.SUSPENDED,
    });
    const materializedSink: string[] = [];
    const partnerConfirmedSink: string[] = [];

    const resultado = await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [pedidoNovo()] as never,
      1,
      materializedSink,
      undefined,
      partnerConfirmedSink,
    );

    // Nada COMECA: sem venda, sem comanda, sem conta.
    expect(h.orderCreates).toHaveLength(0);
    expect(h.ticketCreates).toHaveLength(0);
    expect(h.billCreates).toHaveLength(0);
    expect(resultado.materialized).toBe(0);
    // Sem id no sink, `autoAcceptMaterializedOrders` nao tem o que CONFIRMAR
    // no parceiro: a loja parada para de prometer comida ao consumidor.
    expect(materializedSink).toHaveLength(0);
    expect(partnerConfirmedSink).toHaveLength(0);
    // Nenhum comando sai para o parceiro — nem cancelamento. Pedido que ja
    // existe com dinheiro dentro nao e destruido por causa de assinatura.
    expect(h.commandUpserts).toHaveLength(0);

    // O ESPELHO CONTINUA: o pedido do consumidor fica gravado por inteiro, e
    // o vinculo nasce sem `orderId` — que e exatamente o que a segunda passada
    // procura no dia da regularizacao.
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0].create.externalStatus).toBe('PLACED');
    expect(h.upserts[0].create.orderId).toBeNull();
    expect(h.upserts[0].create.grossCents).toBe(2_500);

    // A pendencia nomeia QUAL pedido ficou de fora, e por qual eixo.
    expect(h.issueUpserts).toHaveLength(1);
    const pendencia = h.issueUpserts[0].create;
    expect(pendencia.issueType).toBe(CHANNEL_ACCOUNT_BLOCKED_ISSUE);
    expect(pendencia.severity).toBe('CRITICAL');
    expect(pendencia.externalId).toBe('ext-1');
    expect(pendencia.tenantId).toBe('tenant-1');
    expect(asRecord(pendencia.actual).axis).toBe('PLATFORM');
    expect(asRecord(pendencia.actual).accountState).toBe('SUSPENDED');

    // A LEITURA do portao, e nao so o efeito dela: UMA linha, pelo id do
    // tenant da conexao, e UMA coluna escalar. `select` largo aqui traria
    // relacao para dentro da transacao de sincronizacao sem nenhum ganho, e
    // ler por outro criterio decidiria pela conta errada.
    expect(h.tx.tenant.findUnique).toHaveBeenCalledTimes(1);
    expect(h.tx.tenant.findUnique).toHaveBeenCalledWith({
      where: { id: 'tenant-1' },
      select: { lifecycleStatus: true },
    });
  });

  /*
   * A ESCADA INTEIRA, e o banco corrompido junto. O portao NAO tem mapa
   * proprio de degraus: ele deriva de `tenantAccountState`. Este teste e o que
   * prova que um degrau novo no enum fecha o canal sozinho.
   */
  it.each([
    [TenantLifecycleStatus.SUSPENDED, 'SUSPENDED'],
    [TenantLifecycleStatus.INACTIVE, 'INACTIVE'],
    [TenantLifecycleStatus.ANONYMIZED, 'ANONYMIZED'],
  ])('degrau %s fecha o canal', async (lifecycle, estado) => {
    const h = channelTx({
      link: null,
      productMappings: MAPEADO,
      tenantLifecycle: lifecycle,
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [pedidoNovo()] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(0);
    expect(asRecord(h.issueUpserts[0].create.actual).accountState).toBe(estado);
  });

  it('sem linha de Tenant o portao falha FECHADO', async () => {
    const h = channelTx({
      link: null,
      productMappings: MAPEADO,
      tenantLifecycle: null,
    });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [pedidoNovo()] as never,
      1,
    );

    expect(h.orderCreates).toHaveLength(0);
    expect(asRecord(h.issueUpserts[0].create.actual).accountState).toBeNull();
  });

  /*
   * O EIXO COMERCIAL E UMA CHAMADA, NAO UMA COPIA: o teste injeta o portao do
   * balcao recusando e cobra a MESMA recusa aqui. O canal nao pode aceitar o
   * que o balcao ja recusou.
   */
  it('pos.core bloqueada recusa o pedido do canal, com o eixo COMERCIAL no diagnostico', async () => {
    const h = channelTx({ link: null, productMappings: MAPEADO });

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [pedidoNovo()] as never,
      1,
      undefined,
      undefined,
      undefined,
      portaoComercialFechado(),
    );

    expect(h.orderCreates).toHaveLength(0);
    expect(h.issueUpserts).toHaveLength(1);
    expect(asRecord(h.issueUpserts[0].create.actual).axis).toBe('SUBSCRIPTION');
    // O estado comercial NAO viaja: quem responde pela fatura e o portao do
    // balcao, e o motivo dele fala com o operador, nunca com o parceiro.
    expect(asRecord(h.issueUpserts[0].create.actual).accountState).toBeNull();
  });

  it('falha que NAO e bloqueio de contrato atravessa, em vez de virar "conta cortada"', async () => {
    const h = channelTx({ link: null, productMappings: MAPEADO });
    const portaoQuebrado = {
      assertCanStartWithin: jest.fn(() =>
        Promise.reject(new Error('banco fora do ar')),
      ),
    } as unknown as PosCoreGate;

    await expect(
      linkChannelOrders(
        h.tx as never,
        CONNECTION,
        [pedidoNovo()] as never,
        1,
        undefined,
        undefined,
        undefined,
        portaoQuebrado,
      ),
    ).rejects.toThrow('banco fora do ar');

    // Engolir o erro como "loja bloqueada" pararia de materializar pedido de
    // cliente saudavel, e o sintoma chegaria longe da causa.
    expect(h.issueUpserts).toHaveLength(0);
  });

  /*
   * A SEGUNDA METADE DA DOUTRINA: recusar o NOVO, nunca abandonar o que ja
   * existe com dinheiro dentro. Conta cortada, pedido JA materializado, e o
   * CAN do parceiro chegando — a liquidacao tem de acontecer inteira.
   */
  it('pedido JA materializado continua terminando: o CAN cancela conta e comandas mesmo com a conta cortada', async () => {
    const h = channelTx({
      tenantLifecycle: TenantLifecycleStatus.SUSPENDED,
      bill: {
        id: 'bill-1',
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
      },
    });
    const updatedSink: string[] = [];

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CANCELLED' })] as never,
      1,
      [],
      updatedSink,
    );

    expect(h.orderUpdates).toHaveLength(1);
    expect(h.orderUpdates[0].data.status).toBe(OrderStatus.CANCELLED);
    expect(h.ticketUpdates[0].data.status).toBe(KitchenTicketStatus.CANCELLED);
    expect(h.billUpdates[0].data.status).toBe(BillStatus.CANCELLED);
    // Nenhuma pendencia de conta bloqueada: nao ha pedido NOVO nesta pagina.
    expect(h.issueUpserts).toHaveLength(0);
  });

  it('a segunda passada tambem para: vinculo pendente nao materializa com a conta cortada', async () => {
    const h = channelTx({
      tenantLifecycle: TenantLifecycleStatus.SUSPENDED,
      pendingLinks: [{ externalId: 'ext-preso', financeSource: 'ESTIMATE' }],
      mirrorPayload: {
        status: 'CFM',
        totalCents: 3_000,
        items: [
          {
            externalRef: 'SKU-1',
            name: 'Prato',
            quantity: 1,
            unitPriceCents: 3_000,
          },
        ],
      },
      productMappings: MAPEADO,
    });
    const materializedSink: string[] = [];

    await linkChannelOrders(h.tx as never, CONNECTION, [], 1, materializedSink);

    // Materializar aqui seria abrir venda nova por outra porta — e a leitura
    // dos pendentes nem chega a acontecer.
    expect(h.orderCreates).toHaveLength(0);
    expect(materializedSink).toHaveLength(0);
    expect(h.tx.channelOrderLink.findMany).not.toHaveBeenCalled();
  });
});

/**
 * H-2 (conta de teste local, 16/11/2026): o pronto do iFood confirmado logo
 * depois do aceite, ANTES de a varredura enfileirar o START_PREPARATION, com o
 * readyToPickup recusado (4xx). O diario ficava READY_TO_PICKUP REJECTED,
 * START_PREPARATION PENDING e o reenvio do "Avisar o iFood" PENDING: o START
 * esperava o reenvio (mais novo que ele) e o reenvio esperava o START. Nenhum
 * dos dois saia, para sempre.
 *
 * O claim de verdade (`prismaProviderCommandStore(...).claim`) sobre um diario
 * em memoria que avalia o `where` do Prisma (igualdade, in/notIn/not,
 * lt/lte/gt/gte, OR e AND) e o `orderBy`.
 */
describe('claim de progresso do pedido: o reenvio herda o lugar da recusa (H-2)', () => {
  type Row = {
    id: string;
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    executionRevision: number | null;
    status: string;
    type: string;
    externalId: string;
    idempotencyKey: string;
    attempts: number;
    maxAttempts: number;
    providerRef: string | null;
    nextAttemptAt: Date | null;
    createdAt: Date;
    sequence: bigint;
  };
  type Where = Record<string, unknown>;
  type Order = Array<Record<string, 'asc' | 'desc'>>;
  const BASE = new Date('2026-11-16T08:00:00.000Z');

  function journalRow(seq: number, type: string, status: string): Row {
    return {
      id: `cmd-${seq}`,
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      executionRevision: null,
      status,
      type,
      externalId: 'pedido-ifood-1',
      idempotencyKey: `chave-${seq}`,
      attempts: 0,
      maxAttempts: 5,
      providerRef: null,
      nextAttemptAt: null,
      createdAt: new Date(BASE.getTime() + seq * 1_000),
      sequence: BigInt(seq),
    };
  }

  const comparable = (value: unknown): unknown =>
    value instanceof Date ? value.getTime() : value;
  const numeric = (value: unknown): number =>
    value instanceof Date ? value.getTime() : Number(value);

  function matches(where: Where, row: Row): boolean {
    return Object.entries(where).every(([key, condition]) => {
      if (key === 'OR')
        return (condition as Where[]).some((part) => matches(part, row));
      if (key === 'AND')
        return (condition as Where[]).every((part) => matches(part, row));
      const actual = (row as unknown as Record<string, unknown>)[key];
      if (
        condition === null ||
        typeof condition !== 'object' ||
        condition instanceof Date
      )
        return comparable(actual) === comparable(condition);
      return Object.entries(condition as Where).every(([op, operand]) => {
        if (op === 'in')
          return (operand as unknown[]).map(comparable).includes(actual);
        if (op === 'notIn')
          return !(operand as unknown[]).map(comparable).includes(actual);
        if (op === 'not') return comparable(actual) !== comparable(operand);
        if (actual === null || operand === null) return false;
        if (op === 'lt') return numeric(actual) < numeric(operand);
        if (op === 'lte') return numeric(actual) <= numeric(operand);
        if (op === 'gt') return numeric(actual) > numeric(operand);
        if (op === 'gte') return numeric(actual) >= numeric(operand);
        throw new Error(`operador sem suporte no diario de teste: ${op}`);
      });
    });
  }

  function journal(rows: Row[]) {
    const client = {
      // A trava 3 na saida (H1-1) le o vinculo do readyToPickup antes do
      // claim: aqui nenhum pedido tem cancelamento aberto.
      channelOrderLink: { findFirst: jest.fn(() => Promise.resolve(null)) },
      $queryRaw: jest.fn(() => Promise.resolve([{ id: 'conn-1' }])),
      integrationConnection: {
        findFirst: jest.fn(() =>
          Promise.resolve({
            id: 'conn-1',
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            provider: 'ifood',
            status: 'ACTIVE',
            executionRevision: 1,
            config: { merchantId: 'merchant-1' },
          }),
        ),
        findUnique: jest.fn(() => Promise.resolve({ status: 'ACTIVE' })),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn(() => Promise.resolve(SOR_POLICY_ROW)),
      },
      providerCommandJournal: {
        findFirst: jest.fn((args: { where?: Where; orderBy?: Order }) => {
          const found = rows.filter((row) => matches(args.where ?? {}, row));
          for (const order of [...(args.orderBy ?? [])].reverse()) {
            const [field, direction] = Object.entries(order)[0];
            found.sort((a, b) => {
              const delta =
                numeric((a as unknown as Record<string, unknown>)[field]) -
                numeric((b as unknown as Record<string, unknown>)[field]);
              return direction === 'desc' ? -delta : delta;
            });
          }
          return Promise.resolve(found[0] ?? null);
        }),
        updateMany: jest.fn((args: { where: Where; data: Partial<Row> }) => {
          const target = rows.filter((row) => matches(args.where, row));
          for (const row of target) Object.assign(row, args.data);
          return Promise.resolve({ count: target.length });
        }),
      },
    };
    const prisma = {
      ...client,
      $transaction: jest.fn(
        (callback: (tx: typeof client) => Promise<unknown>) => callback(client),
      ),
    };
    const byId = (id: string) => {
      const row = rows.find((item) => item.id === id);
      if (!row) throw new Error(`linha ${id} fora do diario de teste`);
      return row;
    };
    return {
      claim: (id: string) =>
        prismaProviderCommandStore(
          prisma as never,
          'tenant-1',
          new Date('2026-11-16T09:00:00.000Z'),
        ).claim({ ...byId(id) } as never),
      status: (id: string) => byId(id).status,
      set: (id: string, status: string) => {
        byId(id).status = status;
      },
    };
  }

  it('o reenvio sai antes do START_PREPARATION nascido depois da recusa, e o START sai depois do reenvio', async () => {
    const h = journal([
      journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
      journalRow(2, 'READY_TO_PICKUP', 'REJECTED'),
      journalRow(3, 'START_PREPARATION', 'PENDING'),
      journalRow(4, 'READY_TO_PICKUP', 'PENDING'),
    ]);

    // O START nasceu depois da recusa: espera o reenvio.
    await expect(h.claim('cmd-3')).resolves.toBe(false);
    // O reenvio ocupa o lugar da recusa e nao espera o START.
    await expect(h.claim('cmd-4')).resolves.toBe(true);
    expect(h.status('cmd-4')).toBe('IN_FLIGHT');
    // Em voo, o reenvio segura o START.
    await expect(h.claim('cmd-3')).resolves.toBe(false);
    h.set('cmd-4', 'SUCCEEDED');
    await expect(h.claim('cmd-3')).resolves.toBe(true);
  });

  it('a recusa sem reenvio segue segurando quem vem depois', async () => {
    const h = journal([
      journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
      journalRow(2, 'READY_TO_PICKUP', 'REJECTED'),
      journalRow(3, 'START_PREPARATION', 'PENDING'),
    ]);

    await expect(h.claim('cmd-3')).resolves.toBe(false);
    expect(h.status('cmd-3')).toBe('PENDING');
  });

  it('o reenvio recusado de novo nao solta o START; o terceiro envio herda o lugar da primeira recusa', async () => {
    const h = journal([
      journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
      journalRow(2, 'READY_TO_PICKUP', 'REJECTED'),
      journalRow(3, 'START_PREPARATION', 'PENDING'),
      journalRow(4, 'READY_TO_PICKUP', 'REJECTED'),
      journalRow(5, 'READY_TO_PICKUP', 'PENDING'),
    ]);

    await expect(h.claim('cmd-3')).resolves.toBe(false);
    await expect(h.claim('cmd-5')).resolves.toBe(true);
  });

  it('chamada em voo do mesmo pedido segura o reenvio', async () => {
    const h = journal([
      journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
      journalRow(2, 'READY_TO_PICKUP', 'REJECTED'),
      journalRow(3, 'START_PREPARATION', 'IN_FLIGHT'),
      journalRow(4, 'READY_TO_PICKUP', 'PENDING'),
    ]);

    await expect(h.claim('cmd-4')).resolves.toBe(false);
    expect(h.status('cmd-4')).toBe('PENDING');
  });

  it('o que veio antes da recusa e nao terminou segura o reenvio', async () => {
    const h = journal([
      journalRow(1, 'ACCEPT_ORDER', 'PENDING'),
      journalRow(2, 'READY_TO_PICKUP', 'REJECTED'),
      journalRow(4, 'READY_TO_PICKUP', 'PENDING'),
    ]);

    await expect(h.claim('cmd-4')).resolves.toBe(false);
  });
});

/**
 * TRAVA 3 NA SAIDA (H1-1 e H2-5 da conta de teste local, 16/11/2026).
 *
 * O confirmar, o botao e as varreduras olham o cancelamento na hora de
 * ENFILEIRAR. O pedido de cancelamento do cliente que o polling grava entre a
 * fila e o envio (de 1 a 5 s, medido) saia junto: 5 de 5 readyToPickup
 * chegaram ao iFood falso DEPOIS de a API gravar o
 * CONSUMER_CANCELLATION_REQUESTED, e a 99Food recebeu o /order/ready do
 * despacho com o cancelamento PENDING. O claim confere de novo, na transacao
 * dele, antes de cada aviso ao parceiro (readyToPickup e despacho).
 *
 * O claim de verdade sobre um diario em memoria que avalia o `where` do
 * Prisma (igualdade, in/notIn/not, lt/lte/gt/gte, OR e AND) e o `orderBy`,
 * mais o vinculo com a linha do tempo.
 */
describe('claim de progresso do pedido: cancelamento aberto segura o aviso ao parceiro na saida (trava 3)', () => {
  type Row = {
    id: string;
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    executionRevision: number | null;
    status: string;
    type: string;
    externalId: string;
    idempotencyKey: string;
    attempts: number;
    maxAttempts: number;
    nextAttemptAt: Date | null;
    createdAt: Date;
    sequence: bigint;
    lastError: string | null;
    abandonReason: string | null;
  };
  type StoredLink = {
    connectionId: string;
    externalId: string;
    externalStatus: string;
    logisticsEvents: Array<{ fullCode: string; at: string }>;
  };
  type Where = Record<string, unknown>;
  type LinkWhere = Where & {
    logisticsEvents?: { array_contains?: Array<{ fullCode: string }> };
  };
  type Order = Array<Record<string, 'asc' | 'desc'>>;
  const BASE = new Date('2026-11-16T08:00:00.000Z');
  const NOW = new Date('2026-11-16T09:00:00.000Z');
  const REQUESTED = {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: '2026-11-16T08:59:58.000Z',
  };

  function journalRow(seq: number, type: string, status: string): Row {
    return {
      id: `cmd-${seq}`,
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      executionRevision: null,
      status,
      type,
      externalId: 'pedido-ifood-1',
      idempotencyKey: `chave-${seq}`,
      attempts: 0,
      maxAttempts: 5,
      nextAttemptAt: null,
      createdAt: new Date(BASE.getTime() + seq * 1_000),
      sequence: BigInt(seq),
      lastError: null,
      abandonReason: null,
    };
  }

  function storedLink(
    logisticsEvents: StoredLink['logisticsEvents'],
  ): StoredLink {
    return {
      connectionId: 'conn-1',
      externalId: 'pedido-ifood-1',
      externalStatus: 'CONFIRMED',
      logisticsEvents,
    };
  }

  const comparable = (value: unknown): unknown =>
    value instanceof Date ? value.getTime() : value;
  const numeric = (value: unknown): number =>
    value instanceof Date ? value.getTime() : Number(value);

  function matches(where: Where, row: Row): boolean {
    return Object.entries(where).every(([key, condition]) => {
      if (key === 'OR')
        return (condition as Where[]).some((part) => matches(part, row));
      if (key === 'AND')
        return (condition as Where[]).every((part) => matches(part, row));
      const actual = (row as unknown as Record<string, unknown>)[key];
      if (
        condition === null ||
        typeof condition !== 'object' ||
        condition instanceof Date
      )
        return comparable(actual) === comparable(condition);
      return Object.entries(condition as Where).every(([op, operand]) => {
        if (op === 'in')
          return (operand as unknown[]).map(comparable).includes(actual);
        if (op === 'notIn')
          return !(operand as unknown[]).map(comparable).includes(actual);
        if (op === 'not') return comparable(actual) !== comparable(operand);
        if (actual === null || operand === null) return false;
        if (op === 'lt') return numeric(actual) < numeric(operand);
        if (op === 'lte') return numeric(actual) <= numeric(operand);
        if (op === 'gt') return numeric(actual) > numeric(operand);
        if (op === 'gte') return numeric(actual) >= numeric(operand);
        throw new Error(`operador sem suporte no diario de teste: ${op}`);
      });
    });
  }

  function sorted(found: Row[], orderBy: Order | undefined): Row[] {
    for (const order of [...(orderBy ?? [])].reverse()) {
      const [field, direction] = Object.entries(order)[0];
      found.sort((a, b) => {
        const delta =
          numeric((a as unknown as Record<string, unknown>)[field]) -
          numeric((b as unknown as Record<string, unknown>)[field]);
        return direction === 'desc' ? -delta : delta;
      });
    }
    return found;
  }

  function journal(rows: Row[], link: StoredLink | null = null) {
    const linkFindFirst = jest.fn((args: { where: LinkWhere }) => {
      const wanted = args.where.logisticsEvents?.array_contains ?? [];
      const has =
        link !== null &&
        wanted.every((entry) =>
          link.logisticsEvents.some(
            (event) => event.fullCode === entry.fullCode,
          ),
        );
      return Promise.resolve(has ? link : null);
    });
    const client = {
      channelOrderLink: { findFirst: linkFindFirst },
      $queryRaw: jest.fn(() => Promise.resolve([{ id: 'conn-1' }])),
      integrationConnection: {
        findFirst: jest.fn(() =>
          Promise.resolve({
            id: 'conn-1',
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            provider: 'ifood',
            status: 'ACTIVE',
            executionRevision: 1,
            config: { merchantId: 'merchant-1' },
          }),
        ),
        findUnique: jest.fn(() => Promise.resolve({ status: 'ACTIVE' })),
      },
      integrationAuthorityPolicy: {
        findUnique: jest.fn(() => Promise.resolve(SOR_POLICY_ROW)),
      },
      providerCommandJournal: {
        findFirst: jest.fn((args: { where?: Where; orderBy?: Order }) =>
          Promise.resolve(
            sorted(
              rows.filter((row) => matches(args.where ?? {}, row)),
              args.orderBy,
            )[0] ?? null,
          ),
        ),
        findMany: jest.fn((args: { where?: Where; orderBy?: Order }) =>
          Promise.resolve(
            sorted(
              rows.filter((row) => matches(args.where ?? {}, row)),
              args.orderBy,
            ),
          ),
        ),
        updateMany: jest.fn((args: { where: Where; data: Partial<Row> }) => {
          const target = rows.filter((row) => matches(args.where, row));
          for (const row of target) Object.assign(row, args.data);
          return Promise.resolve({ count: target.length });
        }),
      },
    };
    const prisma = {
      ...client,
      $transaction: jest.fn(
        (callback: (tx: typeof client) => Promise<unknown>) => callback(client),
      ),
    };
    const byId = (id: string) => {
      const row = rows.find((item) => item.id === id);
      if (!row) throw new Error(`linha ${id} fora do diario de teste`);
      return row;
    };
    return {
      linkFindFirst,
      claim: (id: string) =>
        prismaProviderCommandStore(prisma as never, 'tenant-1', NOW).claim({
          ...byId(id),
        } as never),
      row: byId,
    };
  }

  /** O pedido ja aceito e em preparo, com o readyToPickup na fila. */
  const readyQueued = () => [
    journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
    journalRow(2, 'START_PREPARATION', 'SUCCEEDED'),
    journalRow(3, 'READY_TO_PICKUP', 'PENDING'),
  ];

  it('o cliente pediu cancelamento depois da fila: o readyToPickup fica PENDING, sem gastar tentativa, e volta a ser conferido depois do intervalo', async () => {
    const h = journal(readyQueued(), storedLink([REQUESTED]));

    await expect(h.claim('cmd-3')).resolves.toBe(false);
    expect(h.row('cmd-3')).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: new Date(NOW.getTime() + PARTNER_SIGNAL_HOLD_RECHECK_MS),
    });
    // O vinculo e lido pela chave do pedido externo, com conta e filial, e so
    // volta quando a linha do tempo tem o pedido do cliente.
    expect(h.linkFindFirst.mock.calls[0][0].where).toEqual({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'pedido-ifood-1',
      logisticsEvents: {
        array_contains: [{ fullCode: 'CONSUMER_CANCELLATION_REQUESTED' }],
      },
    });
  });

  it('a 99Food: o despacho (o mesmo /order/ready) tambem fica segurado', async () => {
    const h = journal(
      [
        journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
        journalRow(2, 'START_PREPARATION', 'SUCCEEDED'),
        journalRow(3, 'DISPATCH_ORDER', 'PENDING'),
      ],
      storedLink([REQUESTED]),
    );

    await expect(h.claim('cmd-3')).resolves.toBe(false);
    expect(h.row('cmd-3').status).toBe('PENDING');
  });

  it.each(['PENDING', 'IN_FLIGHT'])(
    'nosso REQUEST_CANCELLATION em %s segura o readyToPickup',
    async (status) => {
      const h = journal([
        ...readyQueued(),
        journalRow(4, 'REQUEST_CANCELLATION', status),
      ]);

      await expect(h.claim('cmd-3')).resolves.toBe(false);
      expect(h.row('cmd-3').status).toBe('PENDING');
    },
  );

  it('a loja aceitou o cancelamento do cliente: segura', async () => {
    const h = journal(
      [
        ...readyQueued(),
        {
          ...journalRow(4, 'ACCEPT_CONSUMER_CANCELLATION', 'SUCCEEDED'),
          createdAt: new Date('2026-11-16T08:59:59.000Z'),
        },
      ],
      storedLink([REQUESTED]),
    );

    await expect(h.claim('cmd-3')).resolves.toBe(false);
  });

  it('a loja negou o cancelamento do cliente: o readyToPickup sai', async () => {
    const h = journal(
      [
        ...readyQueued(),
        {
          ...journalRow(4, 'DENY_CONSUMER_CANCELLATION', 'SUCCEEDED'),
          createdAt: new Date('2026-11-16T08:59:59.000Z'),
        },
      ],
      storedLink([REQUESTED]),
    );

    await expect(h.claim('cmd-3')).resolves.toBe(true);
    expect(h.row('cmd-3').status).toBe('IN_FLIGHT');
  });

  /**
   * A negativa ainda na fila nao chegou ao parceiro: o escoamento manda na
   * ordem do diario, e o readyToPickup (mais velho) sairia ANTES dela, com o
   * pedido do cliente ainda aberto la. Na saida, so a negativa entregue solta.
   */
  it.each(['PENDING', 'IN_FLIGHT'])(
    'a negativa da loja ainda %s: o readyToPickup espera ela chegar ao parceiro',
    async (status) => {
      const h = journal(
        [
          ...readyQueued(),
          {
            ...journalRow(4, 'DENY_CONSUMER_CANCELLATION', status),
            createdAt: new Date('2026-11-16T08:59:59.000Z'),
          },
        ],
        storedLink([REQUESTED]),
      );

      await expect(h.claim('cmd-3')).resolves.toBe(false);
      expect(h.row('cmd-3').status).toBe('PENDING');
    },
  );

  it('o parceiro publicou a negativa: o readyToPickup sai', async () => {
    const h = journal(
      readyQueued(),
      storedLink([
        REQUESTED,
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-11-16T08:59:59.000Z',
        },
      ]),
    );

    await expect(h.claim('cmd-3')).resolves.toBe(true);
  });

  it('o preparo nao avisa pronto nem saida: sai mesmo com o pedido do cliente aberto', async () => {
    const h = journal(
      [
        journalRow(1, 'ACCEPT_ORDER', 'SUCCEEDED'),
        journalRow(2, 'START_PREPARATION', 'PENDING'),
      ],
      storedLink([REQUESTED]),
    );

    await expect(h.claim('cmd-2')).resolves.toBe(true);
    expect(h.linkFindFirst).not.toHaveBeenCalled();
  });

  it('sem pedido do cliente nem cancelamento nosso: o readyToPickup sai, como antes', async () => {
    const h = journal(readyQueued(), storedLink([]));

    await expect(h.claim('cmd-3')).resolves.toBe(true);
    expect(h.row('cmd-3')).toMatchObject({
      status: 'IN_FLIGHT',
      nextAttemptAt: null,
    });
  });
});
