import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  KitchenTicketStatus,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProductType,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { AddressSearchService } from '../delivery/address-search.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { AdapterRegistryService } from './adapter-registry.service';
import { DENY_CONSUMER_CANCELLATION_COMMAND } from './channel-consumer-cancellation';
import {
  autoAcceptEnabled,
  ChannelOrderReviewService,
  READY_NOT_READY_MESSAGE_MAX,
  readyNotReadyMessage,
} from './channel-order-review.service';
import type { IntegrationConnectionsService } from './integration-connections.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

/*
 * Tipos locais dos dubles: descrevem exatamente o que ESTA suite grava e le.
 * Tipar a fonte (harness/builders/mocks) e o que elimina os `any` — as
 * assercoes e a semantica dos testes ficam identicas.
 */
interface TestPolicy {
  authorityMode: string;
  ownsOrderLifecycle: boolean;
  ownsStockEffects: boolean;
  ownsKitchenTickets: boolean;
  ownsBilling: boolean;
  ownsFiscal: boolean;
}

interface TestConnection {
  authorityPolicies?: TestPolicy[];
  config?: Record<string, unknown>;
}

interface TestChannelLink {
  id?: string;
  connectionId: string;
  merchantRef: string;
  externalId: string;
  connection?: TestConnection;
  prepaid?: boolean;
  deliveryFeeCents?: number;
  orderTiming?: string;
  scheduledTo?: Date | null;
  preparationStartAt?: Date | null;
  deliveredBy?: string | null;
  pickupCode?: string | null;
  customerPhoneLocalizer?: string | null;
  courierName?: string | null;
  courierVehicleType?: string | null;
  courierPhotoUrl?: string | null;
  logisticsEvents?: Array<Record<string, unknown>>;
  externalStatus?: string;
}

interface TestOrderItem {
  id: string;
  kitchenStationId: string | null;
  quantity?: number;
  unitPriceCents?: number;
  stockConsumedAt?: Date | null;
  product?: { name: string };
  status?: string;
}

interface TestOrder {
  id: string;
  status: OrderStatus;
  origin: OrderOrigin;
  originRef: string;
  channelLink: TestChannelLink | null;
  items: TestOrderItem[];
  channel?: string;
  code?: string;
  customerName?: string;
  customerPhone?: string;
  totalCents?: number;
  delivery?: { id: string; status?: string } | null;
  kitchenTickets?: Array<{ id: string; status: string }>;
}

interface TestAdapter {
  supportedCommands?: string[];
  fetchCancellationReasons?: (...args: unknown[]) => Promise<unknown>;
  respondDispute?: (...args: unknown[]) => Promise<unknown>;
  fetchDeliveryTracking?: (...args: unknown[]) => Promise<unknown>;
  verifyDeliveryCode?: (...args: unknown[]) => Promise<unknown>;
}

interface DisputeRow {
  id: string;
  disputeId: string;
  connectionId: string;
  orderId: string;
  externalId: string;
  action: string;
  scenario: string;
  status: string;
  expiresAt: Date;
  payload?: Record<string, unknown>;
}

interface MirrorRecord {
  payload: Record<string, unknown>;
}

interface GeoCandidate {
  id: string;
  label: string;
  fullLabel: string;
  lat: number;
  lng: number;
}

interface OrderUpdateManyArgs {
  // `in` porque o cancelamento do pedido ACEITO aceita mais de um status de
  // partida (SENT, em preparo, pronto) — o CAS e sobre um conjunto.
  where: {
    status?: OrderStatus | { in: OrderStatus[] };
    [key: string]: unknown;
  };
  data: {
    status: OrderStatus;
    sentAt?: Date;
    cancelReason?: string;
    [key: string]: unknown;
  };
}

interface OrderFindManyArgs {
  select: { channelLink?: unknown; [key: string]: unknown };
  [key: string]: unknown;
}

interface AwaitingDbRow {
  id: string;
  code: string;
  createdAt: Date;
  items: unknown[];
  channelLink: {
    orderTiming: string;
    scheduledTo: Date;
    preparationStartAt: Date;
  } | null;
}

/**
 * Uma escrita no diario: `create` e a linha que ela gravou (o `create` do
 * upsert ou a linha do `data` do createMany).
 */
interface CommandUpsertArgs {
  create: {
    type: ProviderCommandType;
    idempotencyKey: string;
    payload?: unknown;
    status?: string;
    abandonReason?: string;
    [key: string]: unknown;
  };
  update?: Record<string, unknown>;
  skipDuplicates?: boolean;
  [key: string]: unknown;
}

/**
 * O diario com a chave unica (connectionId, idempotencyKey), como o banco
 * (H1-2 e H1-3, 16/11/2026): duas escritas na mesma chave guardam UMA linha.
 *
 * - `upsert` e o do Prisma com `update: {}`, que nao vira `ON CONFLICT`: um
 *   SELECT e depois um INSERT. O outro toque anda entre as duas idas, e o
 *   INSERT do segundo estoura P2002 (medido na conta de teste: [202, 500]).
 * - `createMany` com `skipDuplicates` e o `INSERT ... ON CONFLICT DO
 *   NOTHING`: uma ida so; a chave que ja existe devolve `count: 0`.
 */
function journalWithUniqueKey(commands: CommandUpsertArgs[]) {
  const keyOf = (row: Record<string, unknown>) =>
    `${String(row.connectionId)}:${String(row.idempotencyKey)}`;
  const taken = (key: string) =>
    commands.some((command) => keyOf(command.create) === key);
  const uniqueViolation = () =>
    new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`connectionId`,`idempotencyKey`)',
      { code: 'P2002', clientVersion: 'teste' },
    );
  // A outra transacao anda entre a ida ao banco e a volta.
  const otherTurn = () =>
    new Promise<void>((resolve) => setImmediate(() => resolve()));
  return {
    upsert: jest.fn(
      async (args: CommandUpsertArgs): Promise<Record<string, unknown>> => {
        const key = keyOf(args.create);
        const found = commands.find((command) => keyOf(command.create) === key);
        await otherTurn();
        if (found) return found.create;
        if (taken(key)) throw uniqueViolation();
        commands.push(args);
        return args.create;
      },
    ),
    createMany: jest.fn(
      async (args: {
        data: Array<CommandUpsertArgs['create']>;
        skipDuplicates?: boolean;
      }): Promise<{ count: number }> => {
        await otherTurn();
        let count = 0;
        for (const row of args.data) {
          if (taken(keyOf(row))) {
            if (!args.skipDuplicates) throw uniqueViolation();
            continue;
          }
          commands.push({ create: row, skipDuplicates: args.skipDuplicates });
          count += 1;
        }
        return { count };
      },
    ),
  };
}

interface DisputeUpdateArgs {
  where: {
    status?: string;
    expiresAt?: { lte: Date };
    [key: string]: unknown;
  };
  data: {
    status?: string;
    respondedBy?: string | null;
    respondedAt?: Date | null;
    resolution?: unknown;
    [key: string]: unknown;
  };
}

interface KitchenTicketRow {
  kitchenStationId: string;
  [key: string]: unknown;
}

interface KitchenTicketUpdateManyArgs {
  where: Record<string, unknown>;
  data: { status: string; [key: string]: unknown };
}

interface DeliveryUpdateManyArgs {
  where: Record<string, unknown>;
  data: { status: string; cancelReason?: string; [key: string]: unknown };
}

/** Corrida existente do pedido, para o cancelamento do pedido aceito. */
interface ExistingDelivery {
  id: string;
  status: string;
  courierId: string | null;
  settledAt: Date | null;
}

interface BillRow {
  orderId?: string;
  [key: string]: unknown;
}

interface BillItemRow {
  nameSnapshot: string;
  totalCents: number;
  [key: string]: unknown;
}

interface DeliveryRow {
  orderId?: string;
  promisedAt?: Date | null;
  [key: string]: unknown;
}

interface LinkUpdateArgs {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

interface JournalUpdateManyArgs {
  where: Record<string, unknown>;
  data: { status: string; abandonReason?: string; [key: string]: unknown };
}

interface ItemUpdateManyArgs {
  where: { id?: string; status?: string; [key: string]: unknown };
  data: { status: string; [key: string]: unknown };
}

interface IssueUpdateManyArgs {
  where: Record<string, unknown>;
  data: { status: string; [key: string]: unknown };
}

/** Linha ACCEPT_/DENY_CONSUMER_CANCELLATION do diario (decisao da loja). */
interface ConsumerDecisionRow {
  id: string;
  type: string;
  status: string;
  createdAt: Date;
  lastError: string | null;
  abandonReason: string | null;
}

/** Linha REQUEST_CANCELLATION do diario, como o estado do cancelamento a le. */
interface CancellationCommandRow {
  id: string;
  status: string;
  payload: Record<string, unknown> | null;
  createdAt: Date;
  lastError: string | null;
  lastErrorAt: Date | null;
  respondedAt: Date | null;
  abandonReason: string | null;
}

interface AuditEntry {
  action: string;
  after: {
    delivery?: unknown;
    kitchenDeferredTo?: unknown;
    kitchenDeferSource?: unknown;
    cancellationCode?: unknown;
    actor?: unknown;
    reason?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

/** Politica que CONCEDE tudo: o caso em que os efeitos locais existem. */
const SOR_POLICY: TestPolicy = {
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: true,
  ownsKitchenTickets: true,
  ownsBilling: false,
  ownsFiscal: false,
};

const LINK: TestChannelLink = {
  connectionId: 'conn-1',
  merchantRef: 'merchant-1',
  externalId: 'ext-1',
  connection: { authorityPolicies: [SOR_POLICY] },
};

/** Uma comanda do pedido, como `channelDispatchReady` a conta. */
interface DispatchTicketRow {
  status: KitchenTicketStatus;
  /**
   * A praca da comanda, como o 409 do aviso de pronto a nomeia
   * (`liveStationNames`). Default: "Cozinha".
   */
  stationName?: string;
}

/** Uma linha do diario como o aviso de pronto a le (`loadReadySignalFacts`). */
interface ReadySignalJournalRow {
  id: string;
  type: ProviderCommandType;
  status: ProviderCommandStatus;
  createdAt: Date;
  lastError: string | null;
  abandonReason: string | null;
}

/** Um item do pedido, com o que `channelDispatchReady` filtra. */
interface DispatchItemRow {
  status: OrderItemStatus;
  kitchenStationId: string | null;
  productType: ProductType;
}

/** O escopo que toda contagem do despacho tem de levar: USER e 'order-1'. */
const DISPATCH_SCOPE: Record<string, string> = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  orderId: 'order-1',
};

/** Igualdade, `in`, `notIn` e `not` — o que as contagens do despacho usam. */
function matchesField(filter: unknown, value: string | null): boolean {
  if (filter === null || typeof filter === 'string') return filter === value;
  if (typeof filter !== 'object') {
    throw new Error(`dublê nao sabe ler o filtro ${JSON.stringify(filter)}`);
  }
  const ops = filter as Record<string, unknown>;
  for (const [op, operand] of Object.entries(ops)) {
    if (op === 'in' && Array.isArray(operand)) {
      if (!operand.includes(value)) return false;
    } else if (op === 'notIn' && Array.isArray(operand)) {
      if (operand.includes(value)) return false;
    } else if (op === 'not') {
      if (operand === value) return false;
    } else {
      throw new Error(`dublê nao sabe ler o operador ${op}`);
    }
  }
  return true;
}

/**
 * O `where` de uma contagem do despacho, lido sobre as linhas do duble como o
 * Postgres o leria. Exige o escopo do pedido (tenant, filial e pedido) e
 * RECUSA a chave que nao conhece: o duble que devolvia um numero fixo,
 * ignorando o `where`, deixava tirar o `orderId` da consulta sem nenhum teste
 * notar.
 */
function assertDispatchScope(model: string, where: Record<string, unknown>) {
  for (const [key, value] of Object.entries(DISPATCH_SCOPE)) {
    if (where[key] !== value) {
      throw new Error(
        `${model}.count do despacho sem o ${key} do pedido: ${JSON.stringify(where)}`,
      );
    }
  }
}

function filterDispatchTickets(
  rows: DispatchTicketRow[],
  where: Record<string, unknown>,
) {
  assertDispatchScope('kitchenTicket', where);
  for (const key of Object.keys(where)) {
    if (!(key in DISPATCH_SCOPE) && key !== 'status') {
      throw new Error(`dublê nao sabe ler kitchenTicket.${key}`);
    }
  }
  return rows.filter(
    (row) =>
      where.status === undefined || matchesField(where.status, row.status),
  );
}

function countDispatchTickets(
  rows: DispatchTicketRow[],
  where: Record<string, unknown>,
) {
  return filterDispatchTickets(rows, where).length;
}

function dispatchItemMatches(
  row: DispatchItemRow,
  where: Record<string, unknown>,
): boolean {
  for (const [key, filter] of Object.entries(where)) {
    if (key in DISPATCH_SCOPE) continue;
    if (key === 'status') {
      if (!matchesField(filter, row.status)) return false;
    } else if (key === 'kitchenStationId') {
      if (!matchesField(filter, row.kitchenStationId)) return false;
    } else if (key === 'product') {
      const product = filter as Record<string, unknown>;
      for (const productKey of Object.keys(product)) {
        if (productKey !== 'type') {
          throw new Error(`dublê nao sabe ler orderItem.product.${productKey}`);
        }
      }
      if (!matchesField(product.type, row.productType)) return false;
    } else if (key === 'OR' && Array.isArray(filter)) {
      const branches = filter as Array<Record<string, unknown>>;
      if (!branches.some((branch) => dispatchItemMatches(row, branch))) {
        return false;
      }
    } else {
      throw new Error(`dublê nao sabe ler orderItem.${key}`);
    }
  }
  return true;
}

function countDispatchItems(
  rows: DispatchItemRow[],
  where: Record<string, unknown>,
) {
  assertDispatchScope('orderItem', where);
  return rows.filter((row) => dispatchItemMatches(row, where)).length;
}

/** A linha ORDER da matriz, so para a conexao do pedido e no tenant dele. */
function policyOfOrderConnection(
  where: Record<string, unknown> | undefined,
  policy: TestPolicy | null,
) {
  const expected = {
    connectionId_entityType: { connectionId: 'conn-1', entityType: 'ORDER' },
    tenantId: 'tenant-1',
  };
  if (JSON.stringify(where) !== JSON.stringify(expected)) {
    throw new Error(
      `matriz lida fora da conexao do pedido: ${JSON.stringify(where)}`,
    );
  }
  return policy;
}

function buildHarness(
  order: TestOrder | null,
  options: {
    adapter?: TestAdapter;
    dispute?: DisputeRow | null;
    /** Status FRESCO que o kill switch le (default: viva). */
    connectionStatus?: string | null;
    /** Pracas ativas da filial (default: nenhuma, sem praca padrao). */
    activeStations?: Array<{
      id: string;
      name: string;
      type: string;
      sortOrder: number;
    }>;
    /** Praca que o dono desligou: o item dela desvia para a padrao. */
    inactiveStationIds?: string[];
    /** Linha ORDER da matriz que o kill switch le (default: concede comando). */
    killSwitchPolicy?: TestPolicy | null;
    /** Corrida JA existente do pedido (default: nenhuma). */
    delivery?: ExistingDelivery | null;
    /**
     * Linhas REQUEST_CANCELLATION do diario para o alvo (mais recente
     * primeiro), como `loadLatestCancellationCommands` as le.
     */
    cancellationCommands?: CancellationCommandRow[];
    /**
     * Tentativas de cancelamento da CONEXAO dentro da janela de 12 h, como a
     * cota do parceiro as le (`{payload, createdAt}`, ja filtradas por janela
     * e por status no Prisma real).
     */
    cancellationAttempts?: Array<{
      payload: Record<string, unknown> | null;
      createdAt: Date;
    }>;
    /** Decisoes da loja ao cancelamento pedido pelo CLIENTE, no diario. */
    consumerDecisions?: ConsumerDecisionRow[];
    /**
     * Ponto da FILIAL: o alfinete provisorio da corrida sem coordenada.
     * Default: filial sem ponto marcado (o caso que continua SKIP).
     */
    branchCoordinates?: { latitude: number; longitude: number } | null;
    /**
     * O que `channelDispatchReady` le para o pedido que ainda nao esta PRONTO
     * (15/11/2026): as comandas e os itens do pedido, como LINHAS que os
     * `count` do duble filtram pelo `where` (`countDispatchTickets`,
     * `countDispatchItems`), e a linha ORDER da matriz. Default: o pedido TEM
     * comanda em preparo — o caso do 6124.
     */
    dispatchFacts?: {
      /** Comandas do pedido. */
      tickets: DispatchTicketRow[];
      /** Itens do pedido. */
      items: DispatchItemRow[];
      /** Linha ORDER da matriz da conexao do pedido. */
      policy: TestPolicy | null;
    };
    /**
     * O diario do vinculo que o aviso de pronto le NA transacao
     * (`loadReadySignalFacts`, 15/11/2026): readyToPickup anteriores, o
     * aceite e os cancelamentos. A mais nova primeiro, como o `orderBy`.
     */
    readySignalJournal?: ReadySignalJournalRow[];
  } = {},
) {
  const dispatchFacts = options.dispatchFacts ?? {
    tickets: [{ status: KitchenTicketStatus.IN_PREPARATION }],
    items: [
      {
        status: OrderItemStatus.IN_PREPARATION,
        kitchenStationId: 'station-kitchen',
        productType: ProductType.SIMPLE,
      },
    ],
    policy: null,
  };
  const kitchenTickets: KitchenTicketRow[] = [];
  const journalUpdates: JournalUpdateManyArgs[] = [];
  const itemUpdates: ItemUpdateManyArgs[] = [];
  const issueUpdates: IssueUpdateManyArgs[] = [];
  const stationIssues: Array<Record<string, unknown>> = [];
  const ticketItems: Array<Record<string, unknown>> = [];
  const commands: CommandUpsertArgs[] = [];
  const updates: OrderUpdateManyArgs[] = [];
  const emitted: unknown[] = [];
  const audits: AuditEntry[] = [];
  const deliveries: DeliveryRow[] = [];
  const bills: BillRow[] = [];
  const billItems: BillItemRow[] = [];
  const channelPayments: Array<Record<string, unknown>> = [];
  const linkUpdates: LinkUpdateArgs[] = [];
  const disputeUpdates: DisputeUpdateArgs[] = [];
  const ticketUpdates: KitchenTicketUpdateManyArgs[] = [];
  const deliveryUpdates: DeliveryUpdateManyArgs[] = [];
  // Simula a linha no banco: `updateMany` condicionado ao status so acerta uma
  // linha se o estado ainda for o esperado, como o Postgres faria.
  let currentStatus: OrderStatus | null = order?.status ?? null;
  const statusMatches = (expected: OrderUpdateManyArgs['where']['status']) => {
    if (expected && typeof expected === 'object') {
      return currentStatus !== null && expected.in.includes(currentStatus);
    }
    return currentStatus === expected;
  };

  const tx = {
    order: {
      // O aviso de pronto le o pedido, o vinculo e a matriz NA transacao
      // (`loadReadySignalFacts`), sempre na conta e filial de USER.
      findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
        if (
          args.where.tenantId !== 'tenant-1' ||
          args.where.branchId !== 'branch-1'
        ) {
          throw new Error(
            `aviso de pronto leu o pedido fora do escopo: ${JSON.stringify(args.where)}`,
          );
        }
        return Promise.resolve(
          order ? { ...order, status: currentStatus } : null,
        );
      }),
      updateMany: jest.fn(({ where, data }: OrderUpdateManyArgs) => {
        if (!statusMatches(where.status)) {
          return Promise.resolve({ count: 0 });
        }
        currentStatus = data.status;
        updates.push({ where, data });
        return Promise.resolve({ count: 1 });
      }),
      findUniqueOrThrow: jest.fn(
        ({ select }: { select?: Record<string, unknown> }) => {
          if (select?.tenantId) {
            return Promise.resolve({
              tenantId: 'tenant-1',
              branchId: 'branch-1',
            });
          }
          return Promise.resolve({
            id: order?.id,
            code: 'P-1',
            status: currentStatus,
            origin: order?.origin,
          });
        },
      ),
    },
    kitchenTicket: {
      create: jest.fn(({ data }: { data: KitchenTicketRow }) => {
        kitchenTickets.push(data);
        return Promise.resolve({ id: `ticket-${kitchenTickets.length}` });
      }),
      // O cancelamento do pedido aceito derruba as comandas abertas em lote.
      updateMany: jest.fn((args: KitchenTicketUpdateManyArgs) => {
        ticketUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    // Liberacao do entregador quando a corrida cai (cancel-delivery-within).
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: {
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
    channelOrderLink: {
      updateMany: jest.fn((args: LinkUpdateArgs) => {
        linkUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    kitchenTicketItem: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        ticketItems.push(data);
        return Promise.resolve(data);
      }),
    },
    // A conta do canal (F11). Presente no duble mesmo nos testes que nao a
    // exercitam: um duble sem o metodo faria o teste passar por um caminho
    // MAIS CURTO que a producao — verde aqui, `TypeError` no primeiro aceite
    // de uma conexao com faturamento concedido.
    bill: {
      create: jest.fn(({ data }: { data: BillRow }) => {
        bills.push(data);
        return Promise.resolve({ id: `bill-${bills.length}` });
      }),
    },
    billItem: {
      createMany: jest.fn(({ data }: { data: BillItemRow[] }) => {
        billItems.push(...data);
        return Promise.resolve({ count: data.length });
      }),
    },
    // A linha de pagamento do PRE-PAGO (29/08/2026), presente pela mesma regra
    // declarada no comentario de `bill` acima: um duble sem o metodo faria o
    // teste passar por um caminho MAIS CURTO que a producao.
    externalPaymentRecord: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        channelPayments.push(data);
        return Promise.resolve({ id: `payment-${channelPayments.length}` });
      }),
    },
    integrationConnection: {
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({ tenantId: 'tenant-1', branchId: 'branch-1' }),
      ),
      findFirst: jest.fn(() => Promise.resolve({ executionRevision: 3 })),
    },
    deliveryOrder: {
      create: jest.fn(({ data }: { data: DeliveryRow }) => {
        deliveries.push(data);
        return Promise.resolve({ id: 'delivery-1' });
      }),
      // A porta da corrida para o cancelamento do pedido ACEITO: `null` e
      // "pedido sem corrida"; a linha, quando existe, decide entre cair e
      // travar (ja baixada). `count` zero = o entregador fica livre.
      findFirst: jest.fn(() => Promise.resolve(options.delivery ?? null)),
      updateMany: jest.fn((args: DeliveryUpdateManyArgs) => {
        deliveryUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
      count: jest.fn(() => Promise.resolve(0)),
      // O backfill do pedido que NASCE confirmado usa `createMany` com
      // `skipDuplicates`: entre a leitura e a escrita o aceite humano pode ter
      // criado a rota, e `DeliveryOrder.orderId` e unico.
      createMany: jest.fn(({ data }: { data: DeliveryRow[] }) => {
        for (const row of data) deliveries.push(row);
        return Promise.resolve({ count: data.length });
      }),
    },
    providerCommandJournal: {
      ...journalWithUniqueKey(commands),
      // Quantos REQUEST_CANCELLATION ja existem para o alvo: decide o
      // `attemptEpoch` do proximo (pedido reaberto e cancelado de novo).
      count: jest.fn(() =>
        Promise.resolve(options.cancellationCommands?.length ?? 0),
      ),
      // O "Reabrir" abandona a linha recusada.
      updateMany: jest.fn((args: JournalUpdateManyArgs) => {
        journalUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
      // O diario do vinculo para o aviso de pronto: so as linhas dos tipos
      // pedidos (`type.in`), e so com a conta, a filial e o alvo do vinculo.
      findMany: jest.fn(
        (args: {
          where: Record<string, unknown> & {
            type?: { in?: ProviderCommandType[] };
          };
        }) => {
          for (const [key, value] of Object.entries({
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            connectionId: 'conn-1',
            externalId: 'ext-1',
          })) {
            if (args.where[key] !== value) {
              throw new Error(
                `diario lido fora do vinculo (${key}): ${JSON.stringify(args.where)}`,
              );
            }
          }
          const types = args.where.type?.in ?? [];
          return Promise.resolve(
            (options.readySignalJournal ?? []).filter((row) =>
              types.includes(row.type),
            ),
          );
        },
      ),
    },
    orderItem: {
      updateMany: jest.fn((args: ItemUpdateManyArgs) => {
        itemUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
      // A praca e decidida na hora da comanda (`routeChannelOrderItems`).
      findMany: jest.fn(() =>
        Promise.resolve(
          (order?.items ?? []).map((item) => ({
            id: item.id,
            kitchenStationId: item.kitchenStationId,
            kitchenStation: item.kitchenStationId
              ? {
                  isActive: !options.inactiveStationIds?.includes(
                    item.kitchenStationId,
                  ),
                  name: item.kitchenStationId,
                }
              : null,
            product: {
              id: `product-${item.id}`,
              name: `Produto ${item.id}`,
              type: 'SIMPLE',
              kitchenStationId: null,
              kitchenStation: null,
            },
          })),
        ),
      ),
    },
    kitchenStation: {
      findMany: jest.fn(() => Promise.resolve(options.activeStations ?? [])),
    },
    integrationReconciliationIssue: {
      updateMany: jest.fn((args: IssueUpdateManyArgs) => {
        issueUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
      upsert: jest.fn((args: { create: Record<string, unknown> }) => {
        stationIssues.push(args.create);
        return Promise.resolve(args.create);
      }),
      findUnique: jest.fn(() => Promise.resolve(null)),
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
  };

  const prisma = {
    order: {
      // `kitchenTickets` sempre lista (como o Prisma devolve): o estado
      // anterior do cancelamento a percorre.
      findFirst: jest.fn(() =>
        Promise.resolve(order ? { kitchenTickets: [], ...order } : null),
      ),
      findMany: jest.fn<Promise<AwaitingDbRow[]>, [OrderFindManyArgs]>(() =>
        Promise.resolve([]),
      ),
    },
    integrationExternalRecord: {
      findFirst: jest.fn<Promise<MirrorRecord | null>, []>(() =>
        Promise.resolve(null),
      ),
    },
    // O que `channelDispatchReady` le FORA da transacao para o pedido que
    // ainda nao esta PRONTO (15/11/2026): comandas e itens do pedido,
    // filtrados pelo `where` como o banco faria. A `logistics` tambem le,
    // porque devolve `dispatchReady`.
    kitchenTicket: {
      count: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(countDispatchTickets(dispatchFacts.tickets, where)),
      ),
      // As pracas que faltam, para o 409 do aviso de pronto (S7): as MESMAS
      // linhas, pelo mesmo filtro.
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          filterDispatchTickets(dispatchFacts.tickets, where).map((row) => ({
            kitchenStation: { name: row.stationName ?? 'Cozinha' },
          })),
        ),
      ),
    },
    orderItem: {
      count: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(countDispatchItems(dispatchFacts.items, where)),
      ),
    },
    /*
     * O PREPARO MAXIMO DA FILIAL, lido pela promessa congelada (§A3/F5).
     *
     * Sem esta porta no falso, todo caso que cria rota morria em
     * `Cannot read properties of undefined (reading 'findFirst')` — e o
     * `isolatedModules` deste `ts-jest` nao acusa nada em compilacao. 40 min e
     * o `@default` da coluna: a deadline de um pedido imediato deste harness e
     * `agora + 40 min`, sem termo de rota (o canal nao mede rota).
     */
    branchSettings: {
      // `mockResolvedValue` e nao `async () => x`: um `async` sem `await` dentro
      // e uma violacao de `require-await`, e o orcamento de lint da casa conta
      // cada uma. O dublê responde a mesma coisa pelos dois caminhos.
      findFirst: jest.fn().mockResolvedValue({ publicStorePrepMinutesMax: 40 }),
    },
    channelOrderLink: {
      findFirst: jest.fn(() => Promise.resolve(order?.channelLink ?? null)),
    },
    // O diario lido FORA da transacao (estado do cancelamento na logistica e
    // no "Reabrir") e o nome de quem pediu.
    providerCommandJournal: {
      // Duas leituras compartilham o mock: REQUEST_CANCELLATION (estado do
      // cancelamento) e ACCEPT_/DENY_CONSUMER_CANCELLATION (decisao da loja).
      // O filtro por `type.in` e o que o Prisma real faria.
      findMany: jest.fn(
        (args?: { where?: { type?: unknown; createdAt?: unknown } }) => {
          const type = args?.where?.type;
          if (type && typeof type === 'object' && 'in' in type) {
            return Promise.resolve(options.consumerDecisions ?? []);
          }
          // A COTA le a janela (`createdAt: {gte}`) da conexao inteira; o
          // estado do cancelamento le a ultima linha POR PEDIDO. Sao consultas
          // diferentes no mesmo modelo, e o duble as separa pelo filtro.
          if (args?.where?.createdAt) {
            return Promise.resolve(options.cancellationAttempts ?? []);
          }
          return Promise.resolve(
            (options.cancellationCommands ?? []).map((row) => ({
              connectionId: 'conn-1',
              externalId: 'ext-1',
              ...row,
            })),
          );
        },
      ),
    },
    branch: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          options.branchCoordinates === undefined
            ? { latitude: null, longitude: null }
            : options.branchCoordinates,
        ),
      ),
    },
    user: {
      findFirst: jest.fn(() => Promise.resolve({ name: 'Maria Operadora' })),
    },
    channelOrderDispute: {
      findFirst: jest.fn(() => Promise.resolve(options.dispute ?? null)),
      findMany: jest.fn(() => Promise.resolve<DisputeRow[]>([])),
      updateMany: jest.fn((args: DisputeUpdateArgs) => {
        disputeUpdates.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    integrationConnection: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          options.adapter
            ? {
                id: 'conn-1',
                provider: 'ifood',
                adapterVersion: 1,
                secretRef: null,
                config: { merchantId: 'merchant-1' },
              }
            : null,
        ),
      ),
      // Leitura FRESCA do kill switch (status da conexao). Default: viva.
      findUnique: jest.fn(() =>
        Promise.resolve(
          options.connectionStatus === null
            ? null
            : { status: options.connectionStatus ?? 'ACTIVE' },
        ),
      ),
    },
    // Linha ORDER da matriz para o kill switch. Default: ASSISTED_WRITE, que
    // concede COMMAND_PROVIDER — os testes de disputa existentes seguem
    // valendo; os de bloqueio sobrescrevem por opcao. Com `dispatchFacts`, a
    // linha e a que o teste do "Saiu para entrega" declarou: `channelDispatchReady`
    // le a MESMA linha (conexao + ORDER) para saber se a cozinha abre comanda,
    // e o duble confere que a leitura e da conexao do pedido, no tenant.
    integrationAuthorityPolicy: {
      findUnique: jest.fn((args?: { where?: Record<string, unknown> }) =>
        Promise.resolve(
          options.dispatchFacts
            ? policyOfOrderConnection(args?.where, options.dispatchFacts.policy)
            : options.killSwitchPolicy === undefined
              ? {
                  authorityMode: 'ASSISTED_WRITE',
                  ownsOrderLifecycle: false,
                  ownsStockEffects: false,
                  ownsKitchenTickets: false,
                  ownsBilling: false,
                  ownsFiscal: false,
                }
              : options.killSwitchPolicy,
        ),
      ),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const realtime = {
    emitToBranch: jest.fn(
      (tenantId: string, branchId: string, event: string, data: unknown) => {
        emitted.push({ tenantId, branchId, event, data });
      },
    ),
  };
  const audit = {
    create: jest.fn((input: AuditEntry) => {
      audits.push(input);
      return Promise.resolve(input);
    }),
  };

  const stock = {
    consumeOrderItemsAtTiming: jest.fn<
      Promise<unknown[]>,
      [unknown, JwtPayload, string[], string]
    >(() => Promise.resolve([])),
  };
  const addressSearch = {
    search: jest.fn<Promise<GeoCandidate[]>, [string, unknown]>(() =>
      Promise.resolve([]),
    ),
  };
  const service = options.adapter
    ? new ChannelOrderReviewService(
        prisma as unknown as PrismaService,
        realtime as unknown as RealtimeService,
        audit as unknown as AuditLogService,
        stock as unknown as StockService,
        addressSearch as unknown as AddressSearchService,
        {
          context: jest.fn(() => ({ connectionId: 'conn-1', config: {} })),
        } as unknown as IntegrationConnectionsService,
        {
          get: jest.fn(() => options.adapter),
        } as unknown as AdapterRegistryService,
      )
    : new ChannelOrderReviewService(
        prisma as unknown as PrismaService,
        realtime as unknown as RealtimeService,
        audit as unknown as AuditLogService,
        stock as unknown as StockService,
        addressSearch as unknown as AddressSearchService,
      );
  return {
    service,
    prisma,
    tx,
    kitchenTickets,
    ticketItems,
    commands,
    updates,
    emitted,
    audits,
    stock,
    addressSearch,
    deliveries,
    bills,
    billItems,
    channelPayments,
    linkUpdates,
    disputeUpdates,
    ticketUpdates,
    deliveryUpdates,
    journalUpdates,
    itemUpdates,
    issueUpdates,
    stationIssues,
    status: () => currentStatus,
  };
}

function channelOrder(overrides: Partial<TestOrder> = {}): TestOrder {
  return {
    id: 'order-1',
    status: OrderStatus.DRAFT,
    origin: OrderOrigin.IFOOD,
    originRef: 'ext-1',
    channelLink: LINK,
    items: [
      {
        id: 'item-1',
        kitchenStationId: 'station-kitchen',
        quantity: 1,
        product: { name: 'Prato' },
      },
      {
        id: 'item-2',
        kitchenStationId: 'station-kitchen',
        quantity: 2,
        product: { name: 'Prato' },
      },
      {
        id: 'item-3',
        kitchenStationId: 'station-bar',
        quantity: 1,
        product: { name: 'Bebida' },
      },
    ],
    ...overrides,
  };
}

/**
 * F11 — o aceite tambem abre a CONTA quando a matriz concede faturamento.
 *
 * Sem isto, `writeChannelOrder` abriria conta so para o pedido que ja nasce
 * comprometido no parceiro, e o pedido que chega PLC (o caso comum: cliente
 * pede, alguem aqui aceita) continuaria sem conta — a mesma entrega
 * irrecebivel na porta, agora dependendo de QUEM confirmou primeiro.
 */
const BILLING_POLICY: TestPolicy = { ...SOR_POLICY, ownsBilling: true };

function billableChannelOrder(overrides: Partial<TestOrder> = {}): TestOrder {
  return channelOrder({
    channel: 'DELIVERY',
    totalCents: 5_000,
    channelLink: {
      ...LINK,
      // `prepaid: false` = ha o que receber na porta. E o unico caso que abre
      // conta; o pre-pago no marketplace nao tem forma de pagamento local.
      prepaid: false,
      deliveryFeeCents: 1_000,
      connection: { authorityPolicies: [BILLING_POLICY] },
    },
    items: [
      {
        id: 'item-1',
        kitchenStationId: 'station-kitchen',
        quantity: 2,
        unitPriceCents: 1_500,
        product: { name: 'Prato' },
      },
      {
        id: 'item-3',
        kitchenStationId: 'station-bar',
        quantity: 1,
        unitPriceCents: 1_000,
        product: { name: 'Bebida' },
      },
    ],
    ...overrides,
  });
}

describe('ChannelOrderReviewService — conta do pedido de canal', () => {
  it('SEM `ownsBilling` o aceite nao abre conta nenhuma', async () => {
    const h = buildHarness(channelOrder());

    await h.service.accept(USER, 'order-1');

    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.bills).toHaveLength(0);
  });

  it('COM `ownsBilling` o aceite humano abre UMA conta, na mesma transacao', async () => {
    const h = buildHarness(billableChannelOrder());

    await h.service.accept(USER, 'order-1');

    expect(h.bills).toHaveLength(1);
    expect(h.bills[0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
      totalCents: 5_000,
      subtotalCents: 5_000,
      discountCents: 0,
    });
    // Duas linhas de item + a taxa de entrega que o parceiro declarou.
    expect(h.billItems.map((row) => row.nameSnapshot)).toEqual([
      'Prato',
      'Bebida',
      'Taxa de entrega',
    ]);
    expect(
      h.billItems.reduce((total, row) => total + Number(row.totalCents), 0),
    ).toBe(5_000);
  });

  it('o CFM do parceiro abre a MESMA conta que o aceite humano', async () => {
    const h = buildHarness(billableChannelOrder());

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.bills).toHaveLength(1);
    expect(h.bills[0].orderId).toBe('order-1');
  });

  /*
   * RE-EXPRESSO EM 29/08/2026. Ate aqui este caso exigia `bills: []` — a regra
   * antiga, em que pre-pago de marketplace nao ganhava conta porque nao havia
   * `PaymentMethod` que significasse "recebido pelo marketplace".
   *
   * O enum ganhou o valor (`CHANNEL_PREPAID`) e a conta passa a nascer JA PAGA,
   * com a linha de pagamento junto. O medo que a regra antiga protegia continua
   * valendo e continua coberto — o que ele proibia era conta com SALDO EM
   * ABERTO, porque ai `completeDelivery` cobraria de novo na porta. Por isso a
   * assercao mudou de "nenhuma conta" para "conta sem nada a receber": e a
   * invariante que sempre importou, agora dita diretamente.
   *
   * A prova detalhada da linha de pagamento mora em `channel-bill.spec.ts`,
   * junto do codigo que a escreve; aqui basta que o aceite a produza.
   */
  it('PRE-PAGO no marketplace abre conta JA PAGA: nada a cobrar na porta', async () => {
    const h = buildHarness(
      billableChannelOrder({
        channelLink: {
          ...LINK,
          prepaid: true,
          deliveryFeeCents: 1_000,
          connection: { authorityPolicies: [BILLING_POLICY] },
        },
      }),
    );

    await h.service.accept(USER, 'order-1');

    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.bills).toHaveLength(1);
    // O saldo nasce zero. E ele que `completeDelivery` le para decidir se pede
    // dinheiro ao cliente na porta.
    expect(h.bills[0].paidCents).toBe(h.bills[0].totalCents);
    expect(h.channelPayments).toHaveLength(1);
  });
});

describe('ChannelOrderReviewService', () => {
  describe('accept', () => {
    it('promove o pedido, abre comanda por estacao e enfileira a confirmacao', async () => {
      const h = buildHarness(channelOrder());

      await h.service.accept(USER, 'order-1');

      expect(h.status()).toBe(OrderStatus.SENT);
      expect(h.updates[0].data.sentAt).toBeInstanceOf(Date);
      // Duas estacoes distintas => duas comandas. Uma so faria o item do bar
      // aparecer na tela da cozinha.
      expect(h.kitchenTickets).toHaveLength(2);
      expect(h.kitchenTickets.map((t) => t.kitchenStationId).sort()).toEqual([
        'station-bar',
        'station-kitchen',
      ]);
      expect(h.ticketItems).toHaveLength(3);
      expect(h.commands).toHaveLength(1);
      expect(h.commands[0].create.type).toBe(ProviderCommandType.ACCEPT_ORDER);
    });

    it('grava o pedido ANTES de enfileirar o comando para o parceiro', async () => {
      const h = buildHarness(channelOrder());
      const sequence: string[] = [];
      h.tx.order.updateMany.mockImplementation(() => {
        sequence.push('grava');
        return Promise.resolve({ count: 1 });
      });
      h.tx.providerCommandJournal.createMany.mockImplementation(() => {
        sequence.push('confirma-no-parceiro');
        return Promise.resolve({ count: 1 });
      });

      await h.service.accept(USER, 'order-1');

      // Confirmar no iFood primeiro assumiria com o cliente um pedido que a
      // casa pode nao ter conseguido gravar.
      expect(sequence).toEqual(['grava', 'confirma-no-parceiro']);
    });

    it('recusa o segundo aceite simultaneo em vez de abrir comanda duplicada', async () => {
      const h = buildHarness(channelOrder());
      await h.service.accept(USER, 'order-1');
      h.kitchenTickets.length = 0;

      // Segunda chamada le o mesmo estado DRAFT (leitura ja feita), mas o
      // update condicionado nao acha mais a linha.
      await expect(h.service.accept(USER, 'order-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(h.kitchenTickets).toHaveLength(0);
    });

    it('emite realtime para a filial depois de aceitar', async () => {
      const h = buildHarness(channelOrder());
      await h.service.accept(USER, 'order-1');
      expect(h.emitted).toEqual([
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          event: 'order.sent',
          data: { orderId: 'order-1' },
        },
      ]);
    });

    it('item sem estacao abre comanda na praca padrao, e o item grava a praca', async () => {
      const h = buildHarness(
        channelOrder({ items: [{ id: 'item-1', kitchenStationId: null }] }),
        {
          activeStations: [
            { id: 'st-bar', name: 'Bar', type: 'BAR', sortOrder: 0 },
            { id: 'st-coz', name: 'Cozinha', type: 'KITCHEN', sortOrder: 9 },
          ],
        },
      );
      await h.service.accept(USER, 'order-1');
      expect(h.kitchenTickets.map((t) => t.kitchenStationId)).toEqual([
        'st-coz',
      ]);
      expect(h.itemUpdates).toEqual([
        expect.objectContaining({
          where: expect.objectContaining({ id: 'item-1' }) as unknown,
          data: { kitchenStationId: 'st-coz' },
        }),
      ]);
      // Falta de cadastro nao vira pendencia: o painel ja mostra no produto.
      expect(h.stationIssues).toHaveLength(0);
    });

    it('praca inativa desvia para a padrao e deixa pendencia', async () => {
      const h = buildHarness(channelOrder(), {
        activeStations: [
          { id: 'st-coz', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
        ],
        inactiveStationIds: ['station-bar'],
      });
      await h.service.accept(USER, 'order-1');
      expect(h.kitchenTickets.map((t) => t.kitchenStationId).sort()).toEqual([
        'st-coz',
        'station-kitchen',
      ]);
      expect(h.stationIssues).toEqual([
        expect.objectContaining({
          issueType: 'CHANNEL_ORDER_STATION_DIVERTED',
          severity: 'WARNING',
          executionRevision: 3,
          actual: expect.objectContaining({
            items: [
              expect.objectContaining({
                kind: 'DIVERTED',
                fromStationId: 'station-bar',
                toStationId: 'st-coz',
                toStationName: 'Cozinha',
              }),
            ],
          }) as unknown,
        }),
      ]);
    });

    it('filial sem nenhuma praca ativa: sem comanda possivel, com pendencia critica', async () => {
      const h = buildHarness(
        channelOrder({ items: [{ id: 'item-1', kitchenStationId: null }] }),
      );
      await h.service.accept(USER, 'order-1');
      expect(h.kitchenTickets).toHaveLength(0);
      expect(h.stationIssues).toEqual([
        expect.objectContaining({
          issueType: 'CHANNEL_ORDER_WITHOUT_STATION',
          severity: 'CRITICAL',
        }),
      ]);
    });

    it('a pendencia e por produto, e a da conexao e uma so', async () => {
      const h = buildHarness(channelOrder(), {
        activeStations: [
          { id: 'st-coz', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
        ],
        inactiveStationIds: ['station-bar'],
      });
      await h.service.accept(USER, 'order-1');
      expect(h.stationIssues.map((issue) => issue.issueKey)).toEqual([
        expect.stringMatching(/^CHANNEL_ORDER_STATION_DIVERTED:product-/),
      ]);

      const semPraca = buildHarness(
        channelOrder({ items: [{ id: 'item-1', kitchenStationId: null }] }),
      );
      await semPraca.service.accept(USER, 'order-1');
      expect(semPraca.stationIssues.map((issue) => issue.issueKey)).toEqual([
        expect.stringMatching(/^CHANNEL_ORDER_WITHOUT_STATION:/),
      ]);
    });

    it('item sem desvio fecha a pendencia velha do proprio produto', async () => {
      const h = buildHarness(channelOrder());
      await h.service.accept(USER, 'order-1');
      expect(h.issueUpdates).toEqual([
        expect.objectContaining({
          where: expect.objectContaining({
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            issueKey: {
              in: expect.arrayContaining([
                expect.stringMatching(
                  /^CHANNEL_ORDER_STATION_DIVERTED:product-/,
                ),
              ]) as unknown,
            },
          }) as unknown,
          data: expect.objectContaining({ status: 'RESOLVED' }) as unknown,
        }),
      ]);
    });

    it('aceita pedido de canal sem vinculo sem enfileirar comando', async () => {
      const h = buildHarness(channelOrder({ channelLink: null }));
      await h.service.accept(USER, 'order-1');
      expect(h.status()).toBe(OrderStatus.SENT);
      expect(h.commands).toHaveLength(0);
    });

    it('rejeita pedido interno', async () => {
      const h = buildHarness(
        channelOrder({ origin: OrderOrigin.INTERNAL, channelLink: null }),
      );
      await expect(h.service.accept(USER, 'order-1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejeita pedido que ja saiu do rascunho', async () => {
      const h = buildHarness(channelOrder({ status: OrderStatus.SENT }));
      await expect(h.service.accept(USER, 'order-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rejeita pedido inexistente', async () => {
      const h = buildHarness(null);
      await expect(h.service.accept(USER, 'order-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('exige filial ativa', async () => {
      const h = buildHarness(channelOrder());
      await expect(
        h.service.accept({ ...USER, branchId: null }, 'order-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('busca o pedido dentro do escopo do tenant e da filial', async () => {
      const h = buildHarness(channelOrder());
      await h.service.accept(USER, 'order-1');
      expect(h.prisma.order.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'order-1', tenantId: 'tenant-1', branchId: 'branch-1' },
        }),
      );
    });

    it('usa chave de idempotencia estavel para o comando', async () => {
      const first = buildHarness(channelOrder());
      await first.service.accept(USER, 'order-1');
      const second = buildHarness(channelOrder());
      await second.service.accept(USER, 'order-1');

      expect(first.commands[0].create.idempotencyKey).toBe(
        second.commands[0].create.idempotencyKey,
      );
      // `ON CONFLICT DO NOTHING` — reenfileirar confirmaria de novo um pedido
      // ja aceito.
      expect(first.commands[0].skipDuplicates).toBe(true);
    });
  });

  describe('reject', () => {
    it('cancela o pedido com o motivo e registra a intencao no diario', async () => {
      const h = buildHarness(channelOrder());

      await h.service.reject(USER, 'order-1', 'Sem ingrediente');

      expect(h.status()).toBe(OrderStatus.CANCELLED);
      expect(h.updates[0].data.cancelReason).toBe('Sem ingrediente');
      expect(h.commands[0].create.type).toBe(
        ProviderCommandType.REQUEST_CANCELLATION,
      );
      expect(h.commands[0].create.payload).toEqual({
        reason: 'Sem ingrediente',
      });
      expect(h.kitchenTickets).toHaveLength(0);
    });

    it('exige motivo', async () => {
      const h = buildHarness(channelOrder());
      await expect(
        h.service.reject(USER, 'order-1', '  '),
      ).rejects.toBeInstanceOf(BadRequestException);
      // Nada gravado: recusa sem motivo nao pode cancelar pela metade.
      expect(h.updates).toHaveLength(0);
      expect(h.commands).toHaveLength(0);
    });

    it('registra a recusa na auditoria com o motivo', async () => {
      const h = buildHarness(channelOrder());
      await h.service.reject(USER, 'order-1', 'Fora da area');
      expect(h.audits[0]).toMatchObject({
        action: 'channel_order.rejected',
        entityId: 'order-1',
        userId: 'user-1',
        after: { reason: 'Fora da area' },
      });
    });

    it('recusa o segundo cancelamento simultaneo', async () => {
      const h = buildHarness(channelOrder());
      await h.service.reject(USER, 'order-1', 'Sem ingrediente');
      await expect(
        h.service.reject(USER, 'order-1', 'Sem ingrediente'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});

describe('baixa de estoque no aceite', () => {
  const policy = (over: Partial<TestPolicy> = {}) => ({
    connection: { authorityPolicies: [{ ...SOR_POLICY, ...over }] },
  });

  it('baixa os itens quando a matriz concede estoque', async () => {
    const h = buildHarness(channelOrder());
    await h.service.accept(USER, 'order-1');

    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledTimes(1);
    const [, user, itemIds, event] =
      h.stock.consumeOrderItemsAtTiming.mock.calls[0];
    expect(user).toBe(USER);
    expect(itemIds).toEqual(['item-1', 'item-2', 'item-3']);
    // O aceite promove o pedido a SENT; esse e o evento correspondente.
    expect(event).toBe('ON_ORDER_SENT');
  });

  it('baixa DENTRO da transacao do aceite', async () => {
    const h = buildHarness(channelOrder());
    await h.service.accept(USER, 'order-1');
    // Fora da transacao, um erro na baixa deixaria o pedido aceito com estoque
    // intacto — e ninguem saberia qual dos dois e a verdade.
    const [txPassed] = h.stock.consumeOrderItemsAtTiming.mock.calls[0];
    expect(txPassed).toBe(h.tx);
  });

  it('NAO baixa quando a matriz nao concede estoque', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: { ...LINK, ...policy({ ownsStockEffects: false }) },
      }),
    );
    await h.service.accept(USER, 'order-1');
    // O marketplace segue dono do estoque: baixar aqui contaria a venda duas
    // vezes, uma de cada lado.
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(h.status()).toBe(OrderStatus.SENT);
  });

  it('NAO baixa em modo espelho, mesmo com o flag ligado', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: {
          ...LINK,
          ...policy({ authorityMode: 'CONTROL_PLANE_READ' }),
        },
      }),
    );
    await h.service.accept(USER, 'order-1');
    // Em espelho os flags nao valem. Ler `ownsStockEffects` cru aqui teria
    // baixado estoque de uma conexao que so observa.
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
  });

  it('NAO baixa quando a politica e incoerente', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: {
          ...LINK,
          ...policy({ ownsOrderLifecycle: false, ownsStockEffects: true }),
        },
      }),
    );
    await h.service.accept(USER, 'order-1');
    // Estoque sem ciclo do pedido e movimento orfao: venda que nao existe.
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
  });

  it('NAO baixa quando nao ha politica carregada', async () => {
    const h = buildHarness(channelOrder({ channelLink: null }));
    await h.service.accept(USER, 'order-1');
    // Ausencia de politica nunca vira permissao.
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
  });

  it('recusar nao baixa estoque', async () => {
    const h = buildHarness(channelOrder());
    await h.service.reject(USER, 'order-1', 'Item em falta');
    // Pedido recusado nunca foi produzido.
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
  });
});

describe('pedido de canal que NASCEU confirmado (acceptFromPartner fora do DRAFT)', () => {
  /**
   * O lojista confirma no app do Gestor de Pedidos antes do nosso polling: a
   * pagina traz CFM, a materializacao cria o pedido ja em SENT e ele NUNCA
   * passa por aceite nenhum. As comandas abrem — mas a entrega na Central de
   * Rotas e a baixa de estoque so existem dentro dos `accept*`, todos
   * condicionados a DRAFT. O resultado era o pior caso possivel: comida
   * saindo da cozinha e nada para despachar, com o estoque contando insumo
   * ja consumido.
   */
  const MIRROR = {
    payload: {
      status: 'CONFIRMED',
      deliveredBy: 'MERCHANT',
      deliveryAddress: {
        formatted: 'Rua Teste, 123',
        neighborhood: 'Centro',
        latitude: -23.55,
        longitude: -46.63,
      },
      deliveryFeeCents: 500,
    },
  };

  const bornConfirmed = (over: Partial<TestOrder> = {}) =>
    channelOrder({
      status: OrderStatus.SENT,
      channel: 'DELIVERY',
      code: '1234',
      customerName: 'Luiz',
      customerPhone: '11999990000',
      totalCents: 2700,
      delivery: null,
      items: [
        {
          id: 'item-1',
          kitchenStationId: 'station-kitchen',
          quantity: 1,
          stockConsumedAt: null,
          product: { name: 'Prato' },
        },
      ],
      ...over,
    });

  it('completa a rota e a baixa de estoque que o aceite nunca aplicou', async () => {
    const h = buildHarness(bornConfirmed());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    const result = await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    // Nada foi PROMOVIDO (ele ja estava SENT) — o retorno segue null.
    expect(result).toBeNull();
    // Mas a entrega existe agora.
    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0]).toMatchObject({
      orderId: 'order-1',
      addressLine: 'Rua Teste, 123',
      status: 'PENDING',
    });
    // E o estoque foi baixado, com os itens que ainda nao tinham marca.
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      ['item-1'],
      'ON_ORDER_SENT',
    );
    expect(h.audits.at(-1)?.action).toBe('channel_order.effects_backfilled');
  });

  it('pedido que JA tem rota e estoque baixado nao gasta geocodificacao nem escreve nada', async () => {
    // Idempotencia: a varredura roda a cada ciclo de polling. Sem os gates de
    // `delivery` e `stockConsumedAt`, o mesmo pedido seria geocodificado
    // repetidamente e a auditoria encheria de linhas sem efeito.
    const h = buildHarness(
      bornConfirmed({
        delivery: { id: 'delivery-1' },
        items: [
          {
            id: 'item-1',
            kitchenStationId: 'station-kitchen',
            quantity: 1,
            stockConsumedAt: new Date('2026-08-01T10:00:00.000Z'),
            product: { name: 'Prato' },
          },
        ],
      }),
    );
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.deliveries).toHaveLength(0);
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(h.prisma.integrationExternalRecord.findFirst).not.toHaveBeenCalled();
    expect(h.audits).toHaveLength(0);
  });

  it('pedido CANCELADO nao ganha rota nenhuma', async () => {
    const h = buildHarness(bornConfirmed({ status: OrderStatus.CANCELLED }));
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.deliveries).toHaveLength(0);
  });

  it('pedido CANCELADO tambem nao baixa estoque', async () => {
    // Insumo de uma venda que nao aconteceu: baixar aqui inverteria o erro.
    const h = buildHarness(bornConfirmed({ status: OrderStatus.CANCELLED }));
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
  });

  /**
   * INT-IFOOD-002 — o pedido que nasceu ENTREGUE (CON/CONCLUDED na mesma
   * pagina do PLC). Ate 02/09/2026 DELIVERED saia deste backfill junto com
   * CANCELLED; a razao ("terminal nao ganha rota") vale para a ROTA e so para
   * ela, e o mesmo `return` levava embora a baixa de estoque do insumo que
   * saiu da casa de verdade.
   */
  it('pedido ENTREGUE baixa o estoque, porque a comida saiu de verdade', async () => {
    const h = buildHarness(bornConfirmed({ status: OrderStatus.DELIVERED }));
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      ['item-1'],
      'ON_ORDER_SENT',
    );
  });

  it('pedido ENTREGUE nao ganha rota: ninguem vai levar o que ja foi levado', async () => {
    const h = buildHarness(bornConfirmed({ status: OrderStatus.DELIVERED }));
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.deliveries).toHaveLength(0);
    // Nem gasta a leitura do espelho que so serve para geocodificar.
    expect(h.prisma.integrationExternalRecord.findFirst).not.toHaveBeenCalled();
  });

  /**
   * O PASSE PAROU DE CONCLUIR PEDIDO DO iFOOD (homologacao, 11/09/2026).
   *
   * Ate aqui o "Entregue ao salao" era, na pratica, o gatilho de
   * ON_ITEM_DELIVERED — o momento PADRAO da filial — tambem para o pedido do
   * iFood. Agora o passe para em PRONTO e quem conclui e o CON, e o CON cai nesta
   * varredura (terceiro ramo: DELIVERED com item sem baixa). Se ela so baixasse
   * ON_ORDER_SENT, o item congelado em ON_ITEM_DELIVERED nunca casaria o evento:
   * o insumo ficaria no inventario e o pedido voltaria a cada ciclo para sempre,
   * ocupando o teto de 50 da varredura.
   */
  it('pedido ENTREGUE pelo parceiro baixa tambem os momentos que a cozinha nao dispara mais', async () => {
    const h = buildHarness(bornConfirmed({ status: OrderStatus.DELIVERED }));

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    for (const momento of [
      'ON_ORDER_SENT',
      'ON_ITEM_READY',
      'ON_ITEM_DELIVERED',
    ]) {
      expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        ['item-1'],
        momento,
      );
    }
  });

  it('pedido ainda VIVO nao baixa pronto nem entregue: esses momentos ainda nao aconteceram', async () => {
    const h = buildHarness(bornConfirmed());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    for (const momento of ['ON_ITEM_READY', 'ON_ITEM_DELIVERED']) {
      expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        momento,
      );
    }
  });

  it('pedido ENTREGUE com estoque ja baixado nao escreve nada', async () => {
    const h = buildHarness(
      bornConfirmed({
        status: OrderStatus.DELIVERED,
        items: [
          {
            id: 'item-1',
            kitchenStationId: 'station-kitchen',
            quantity: 1,
            stockConsumedAt: new Date('2026-09-02T10:00:00.000Z'),
            product: { name: 'Prato' },
          },
        ],
      }),
    );
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR);

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(h.audits).toHaveLength(0);
  });
});

describe('rota de entrega no aceite', () => {
  const MIRROR = (over: Record<string, unknown> = {}): MirrorRecord => ({
    payload: {
      status: 'PLACED',
      deliveredBy: 'MERCHANT',
      deliveryAddress: {
        formatted: 'Rua Teste, 123',
        neighborhood: 'Centro',
        latitude: -23.55,
        longitude: -46.63,
      },
      deliveryFeeCents: 500,
      ...over,
    },
  });
  const deliveryOrder = (over: Partial<TestOrder> = {}) =>
    channelOrder({
      channel: 'DELIVERY',
      code: '1234',
      customerName: 'Luiz',
      customerPhone: '11999990000',
      totalCents: 2700,
      ...over,
    });

  it('cria a entrega com a coordenada do payload, na mesma transacao', async () => {
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR());

    await h.service.accept(USER, 'order-1');

    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0]).toMatchObject({
      orderId: 'order-1',
      addressLine: 'Rua Teste, 123',
      neighborhood: 'Centro',
      latitude: -23.55,
      longitude: -46.63,
      deliveryFeeCents: 500,
      totalCents: 2700,
      customerName: 'Luiz',
    });
    // Payload com coordenada nao gasta geocodificacao.
    expect(h.addressSearch.search).not.toHaveBeenCalled();
  });

  it('AGENDADO: a entrega herda a hora prometida (promisedAt), nunca so o placedAt', async () => {
    // O adiamento da producao valia SO para a comanda. A entrega nascia
    // PENDING com `placedAt` = hora do aceite e nada dizia que era de
    // amanha as 20h: a Central de Rotas oferecia despachar 34 horas antes da
    // janela, e o backlog da Sinapse (que mede pelo `placedAt` da PENDING
    // mais antiga) anunciava "a mais antiga ha 600 min" sobre um atraso
    // inexistente.
    const scheduledTo = new Date(Date.now() + 26 * 60 * 60 * 1_000);
    const h = buildHarness(
      deliveryOrder({
        channelLink: {
          ...LINK,
          orderTiming: 'SCHEDULED',
          scheduledTo,
          preparationStartAt: null,
        },
      }),
    );
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR());

    await h.service.accept(USER, 'order-1');

    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0].promisedAt).toEqual(scheduledTo);
  });

  it('IMEDIATO: promisedAt fica null — prometer o que ninguem prometeu e pior que nao saber', async () => {
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR());

    await h.service.accept(USER, 'order-1');

    expect(h.deliveries[0].promisedAt).toBeNull();
  });

  it('NAO roteia entrega do entregador do iFood', async () => {
    // O motoboy e do parceiro: nenhuma concorrente roteia entregador alheio.
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(
      MIRROR({ deliveredBy: 'IFOOD' }),
    );
    await h.service.accept(USER, 'order-1');
    expect(h.deliveries).toHaveLength(0);
    expect(h.status()).toBe(OrderStatus.SENT);
  });

  it('geocodifica quando o payload vem sem coordenada (sandbox manda 0,0)', async () => {
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(
      MIRROR({
        deliveryAddress: {
          formatted: 'Rua Teste, 123',
          neighborhood: 'Centro',
          latitude: 0,
          longitude: 0,
        },
      }),
    );
    h.addressSearch.search.mockResolvedValue([
      { id: 'c1', label: 'x', fullLabel: 'x', lat: -23.5, lng: -46.6 },
    ]);

    await h.service.accept(USER, 'order-1');

    expect(h.addressSearch.search).toHaveBeenCalledWith(
      'Rua Teste, 123, Centro',
      null,
    );
    expect(h.deliveries[0]).toMatchObject({
      latitude: -23.5,
      longitude: -46.6,
    });
  });

  it('geocodificacao sem resultado NAO derruba o aceite (filial SEM ponto: sem corrida)', async () => {
    // A cozinha vem primeiro; a rota e consequencia. O motivo vai a auditoria.
    // Filial sem o proprio ponto marcado nao tem onde alfinetar a corrida.
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(
      MIRROR({ deliveryAddress: { formatted: 'Rua Teste, 123' } }),
    );
    h.addressSearch.search.mockResolvedValue([]);

    await h.service.accept(USER, 'order-1');

    expect(h.deliveries).toHaveLength(0);
    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.audits[0].after.delivery).toEqual({
      created: false,
      reason: 'NO_COORDINATES',
    });
  });

  it('A-03: endereco sem coordenada + filial COM ponto = corrida nasce alfinetada na filial, marcada NO_COORDINATES', async () => {
    // Antes: pedido aceito, cozinha produzindo e NENHUMA corrida — a Central
    // de Rotas nao listava e ninguem despachava. A corrida precisa existir
    // (lat/lng sao NOT NULL): o ponto da filial e o alfinete provisorio e o
    // marcador diz que ele nao e do cliente.
    const h = buildHarness(deliveryOrder(), {
      branchCoordinates: { latitude: -23.56, longitude: -46.65 },
    });
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(
      MIRROR({ deliveryAddress: { formatted: 'Rua Sem Mapa, 9' } }),
    );
    h.addressSearch.search.mockResolvedValue([]);

    await h.service.accept(USER, 'order-1');

    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0]).toMatchObject({
      orderId: 'order-1',
      addressLine: 'Rua Sem Mapa, 9',
      latitude: -23.56,
      longitude: -46.65,
      routeSource: 'NO_COORDINATES',
      status: 'PENDING',
    });
    expect(h.audits[0].after.delivery).toEqual({
      created: true,
      source: 'NO_COORDINATES',
    });
  });

  it('geocodificador FORA do ar tambem nao derruba o aceite', async () => {
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(
      MIRROR({ deliveryAddress: { formatted: 'Rua Teste, 123' } }),
    );
    h.addressSearch.search.mockRejectedValue(new Error('rede fora'));
    await h.service.accept(USER, 'order-1');
    expect(h.deliveries).toHaveLength(0);
    expect(h.status()).toBe(OrderStatus.SENT);
  });

  it('pedido que nao e entrega nem le o espelho', async () => {
    const h = buildHarness(deliveryOrder({ channel: 'TAKEAWAY' }));
    await h.service.accept(USER, 'order-1');
    expect(h.prisma.integrationExternalRecord.findFirst).not.toHaveBeenCalled();
    expect(h.deliveries).toHaveLength(0);
  });

  it('auditoria registra a origem da coordenada quando cria', async () => {
    const h = buildHarness(deliveryOrder());
    h.prisma.integrationExternalRecord.findFirst.mockResolvedValue(MIRROR());
    await h.service.accept(USER, 'order-1');
    expect(h.audits[0].after.delivery).toEqual({
      created: true,
      source: 'PAYLOAD',
    });
  });
});

/**
 * Logistica do canal: os contratos que ja quebraram entre o adapter e o core.
 * O adapter DEVOLVE o estado "nao alocado" (404 e estado, nao erro) — o core
 * precisa reconhecer o VALOR, nao so o throw; e confirmar entrega com codigo
 * do cliente e operacao da ENTREGA PROPRIA, nunca da logistica do parceiro.
 */
describe('logistica do canal (tracking e confirmacao de entrega)', () => {
  function logisticsHarness(options: {
    link: TestChannelLink;
    adapter?: TestAdapter;
  }) {
    const prisma = {
      channelOrderLink: {
        findFirst: jest.fn(() => Promise.resolve(options.link)),
      },
      integrationConnection: {
        findFirst: jest.fn(() =>
          Promise.resolve({
            id: 'conn-1',
            provider: 'ifood',
            adapterVersion: 1,
            secretRef: null,
            config: { merchantId: 'merchant-1' },
          }),
        ),
      },
    };
    const registry = { get: jest.fn(() => options.adapter ?? {}) };
    const connections = {
      context: jest.fn(() => ({ connectionId: 'conn-1', config: {} })),
    };
    const service = new ChannelOrderReviewService(
      prisma as unknown as PrismaService,
      { emitToBranch: jest.fn() } as unknown as RealtimeService,
      { create: jest.fn() } as unknown as AuditLogService,
      {} as unknown as StockService,
      {} as unknown as AddressSearchService,
      connections as unknown as IntegrationConnectionsService,
      registry as unknown as AdapterRegistryService,
    );
    return { service, prisma, registry };
  }

  function ifoodLink(
    overrides: Partial<TestChannelLink> = {},
  ): TestChannelLink {
    return {
      id: 'link-1',
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'ext-1',
      pickupCode: null,
      customerPhoneLocalizer: null,
      deliveredBy: 'IFOOD',
      courierName: null,
      courierVehicleType: null,
      courierPhotoUrl: null,
      logisticsEvents: [
        { fullCode: 'ASSIGN_DRIVER', at: '2026-07-31T12:00:00.000Z' },
      ],
      ...overrides,
    };
  }

  it('estado "nao alocado" DEVOLVIDO pelo adapter vira resposta tipada, nunca {}', async () => {
    // O adapter retorna {unavailable, reason} no 404 (TrackNotFound e estado);
    // projetar so os campos de posicao achataria isto para `{}` — que o front
    // le como sucesso sem coordenada e quebra o painel.
    const fetchDeliveryTracking = jest.fn(() =>
      Promise.resolve({ unavailable: true, reason: 'NOT_ALLOCATED' }),
    );
    const h = logisticsHarness({
      link: ifoodLink(),
      adapter: { fetchDeliveryTracking },
    });

    await expect(h.service.tracking(USER, 'order-1')).resolves.toEqual({
      unavailable: true,
      reason: 'NOT_ALLOCATED',
    });
    expect(fetchDeliveryTracking).toHaveBeenCalled();
  });

  it('2xx com coordenada nula passa o null adiante (0,0 zerado pelo adapter)', async () => {
    const h = logisticsHarness({
      link: ifoodLink(),
      adapter: {
        fetchDeliveryTracking: jest.fn(() =>
          Promise.resolve({
            unavailable: false,
            latitude: null,
            longitude: null,
            expectedDelivery: '2026-07-31T13:00:00.000Z',
            trackDate: null,
            pickupEtaStart: null,
            deliveryEtaEnd: null,
          }),
        ),
      },
    });

    await expect(h.service.tracking(USER, 'order-1')).resolves.toEqual({
      latitude: null,
      longitude: null,
      expectedDelivery: '2026-07-31T13:00:00.000Z',
      trackDate: null,
      pickupEtaStart: null,
      deliveryEtaEnd: null,
    });
  });

  it('verify-delivery-code recusa pedido com logistica do IFOOD sem chamar o parceiro', async () => {
    // Apos o sucesso o iFood CONCLUI o pedido: confirmar daqui uma entrega do
    // parceiro concluiria a operacao de outra frota.
    const verifyDeliveryCode = jest.fn(() => Promise.resolve({ valid: true }));
    const h = logisticsHarness({
      link: ifoodLink(),
      adapter: { verifyDeliveryCode },
    });

    await expect(
      h.service.verifyDeliveryCode(USER, 'order-1', '1234'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(verifyDeliveryCode).not.toHaveBeenCalled();
  });

  it('deliveredBy ausente conta como entrega propria: confirmacao segue ao parceiro', async () => {
    const verifyDeliveryCode = jest.fn(() => Promise.resolve({ valid: true }));
    const h = logisticsHarness({
      link: ifoodLink({ deliveredBy: null }),
      adapter: { verifyDeliveryCode },
    });

    await expect(
      h.service.verifyDeliveryCode(USER, 'order-1', '1234'),
    ).resolves.toEqual({ valid: true });
    expect(verifyDeliveryCode).toHaveBeenCalled();
  });
});

/**
 * =====================================================================
 * Homologacao onda 1 — CFM do parceiro, agendados, recusa com codigo,
 * disputas e readyToPickup.
 * =====================================================================
 */
describe('acceptFromPartner (CFM vindo do parceiro)', () => {
  const SCOPE = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    orderId: 'order-1',
  };

  it('promove o DRAFT pelo pipeline do aceite SEM devolver ACCEPT_ORDER', async () => {
    const h = buildHarness(channelOrder());

    const promoted = await h.service.acceptFromPartner(SCOPE);

    expect(promoted).not.toBeNull();
    expect(h.status()).toBe(OrderStatus.SENT);
    // MESMO pipeline: comanda por estacao abre como no aceite humano...
    expect(h.kitchenTickets).toHaveLength(2);
    // ...mas NENHUM comando volta ao parceiro: foi ELE quem confirmou, e
    // ecoar ACCEPT_ORDER confirmaria o mesmo pedido duas vezes.
    expect(h.commands).toHaveLength(0);
  });

  it('pedido ja revisado: conflito idempotente SILENCIOSO (null, sem excecao)', async () => {
    const h = buildHarness(channelOrder({ status: OrderStatus.SENT }));

    await expect(h.service.acceptFromPartner(SCOPE)).resolves.toBeNull();
    expect(h.kitchenTickets).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('corrida com o aceite humano: updateMany sem linha => desiste sem erro', async () => {
    const h = buildHarness(channelOrder());
    // Simula o humano vencendo entre a leitura e a transacao.
    h.tx.order.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(h.service.acceptFromPartner(SCOPE)).resolves.toBeNull();
    expect(h.kitchenTickets).toHaveLength(0);
  });

  it('audita como PARTNER_SYNC, nunca como uma pessoa', async () => {
    const h = buildHarness(channelOrder());
    await h.service.acceptFromPartner(SCOPE);
    expect(h.audits[0]).toMatchObject({
      action: 'channel_order.accepted_from_partner',
      userId: null,
      after: expect.objectContaining({ actor: 'PARTNER_SYNC' }) as unknown,
    });
  });

  it('emite order.sent para as telas depois de promover', async () => {
    const h = buildHarness(channelOrder());
    await h.service.acceptFromPartner(SCOPE);
    expect(h.emitted).toEqual([
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        event: 'order.sent',
        data: { orderId: 'order-1' },
      },
    ]);
  });

  it('baixa estoque com o MESMO gate de autoridade do aceite humano', async () => {
    const h = buildHarness(channelOrder());
    await h.service.acceptFromPartner(SCOPE);
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledTimes(1);
    const [, actor] = h.stock.consumeOrderItemsAtTiming.mock.calls[0];
    expect(actor).toMatchObject({
      sub: 'PARTNER_SYNC',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
  });
});

describe('pedido AGENDADO: aceitar nao abre cozinha antes da hora', () => {
  const scheduledLink = (preparationStartAt: Date) => ({
    ...LINK,
    orderTiming: 'SCHEDULED',
    scheduledTo: new Date(preparationStartAt.getTime() + 40 * 60_000),
    preparationStartAt,
  });

  it('accept humano com preparationStartAt FUTURO grava SENT sem comanda', async () => {
    const futuro = new Date(Date.now() + 60 * 60_000);
    const h = buildHarness(
      channelOrder({ channelLink: scheduledLink(futuro) }),
    );

    await h.service.accept(USER, 'order-1');

    expect(h.status()).toBe(OrderStatus.SENT);
    // A cozinha NAO abre: quem abre e o tick de channel-scheduled-orders.
    expect(h.kitchenTickets).toHaveLength(0);
    // O adiamento e auditavel — "aceitei e nao apareceu" e o comportamento certo.
    expect(h.audits[0].after.kitchenDeferredTo).toBe(futuro.toISOString());
    // A confirmacao ao parceiro segue normal: confirmar cedo e correto,
    // preparar cedo nao.
    expect(h.commands[0].create.type).toBe(ProviderCommandType.ACCEPT_ORDER);
  });

  it('preparationStartAt no PASSADO abre comanda imediatamente', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: scheduledLink(new Date(Date.now() - 60_000)),
      }),
    );
    await h.service.accept(USER, 'order-1');
    expect(h.kitchenTickets).toHaveLength(2);
  });

  it('acceptFromPartner respeita o mesmo gate do agendado', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: scheduledLink(new Date(Date.now() + 60 * 60_000)),
      }),
    );
    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });
    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.kitchenTickets).toHaveLength(0);
  });
});

describe('recusa com codigo do catalogo do parceiro', () => {
  const cancellableAdapter = (over: Partial<TestAdapter> = {}) => ({
    supportedCommands: ['ACCEPT_ORDER', 'REQUEST_CANCELLATION'],
    fetchCancellationReasons: jest.fn(() =>
      Promise.resolve([
        { code: '501', description: 'Problemas de sistema' },
        { code: '506', description: 'Fora da area de entrega' },
      ]),
    ),
    ...over,
  });

  it('com codigo: o diario recebe {code, description} — o contrato do adapter', async () => {
    const h = buildHarness(channelOrder(), { adapter: cancellableAdapter() });

    await h.service.reject(USER, 'order-1', 'Fora da area', '506');

    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(h.commands[0].create.type).toBe(
      ProviderCommandType.REQUEST_CANCELLATION,
    );
    expect(h.commands[0].create.payload).toEqual({
      code: '506',
      description: 'Fora da area',
    });
    expect(h.audits[0].after.cancellationCode).toBe('506');
  });

  it('conexao que SUPORTA cancelamento exige o codigo (400 explicando)', async () => {
    const h = buildHarness(channelOrder(), { adapter: cancellableAdapter() });

    await expect(
      h.service.reject(USER, 'order-1', 'Sem ingrediente'),
    ).rejects.toBeInstanceOf(BadRequestException);
    // NADA gravado: recusa local sem chance de chegar ao parceiro e o pior
    // dos mundos — o cliente segue esperando comida que ninguem vai fazer.
    expect(h.updates).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
  });

  /**
   * A COTA VALE PARA A RECUSA TAMBEM: ela enfileira o MESMO
   * REQUEST_CANCELLATION e gasta a mesma cota do parceiro. Recusar com um
   * codigo esgotado deixaria o rascunho recusado aqui e vivo no iFood.
   */
  it('recusa com o codigo ESGOTADO: 409 antes de qualquer efeito local', async () => {
    const h = buildHarness(channelOrder(), {
      adapter: cancellableAdapter(),
      cancellationAttempts: Array.from({ length: 5 }, (_, index) => ({
        payload: { code: '506', description: 'x' },
        createdAt: new Date(Date.now() - (index + 1) * 60 * 60 * 1_000),
      })),
    });

    await expect(
      h.service.reject(USER, 'order-1', 'Fora da area', '506'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CANCELLATION_QUOTA_EXHAUSTED' },
    });
    expect(h.updates).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
  });

  it('sem adapter disponivel, a recusa segue sem codigo (intencao no diario)', async () => {
    const h = buildHarness(channelOrder());
    await h.service.reject(USER, 'order-1', 'Sem ingrediente');
    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(h.commands[0].create.payload).toEqual({ reason: 'Sem ingrediente' });
  });

  it('cancellation-reasons vem AO VIVO do adapter (nunca hardcode)', async () => {
    const adapter = cancellableAdapter();
    const h = buildHarness(channelOrder(), { adapter });

    const reasons = await h.service.cancellationReasons(USER, 'order-1');

    expect(adapter.fetchCancellationReasons).toHaveBeenCalledWith(
      expect.anything(),
      'ext-1',
    );
    expect(reasons).toEqual([
      {
        code: '501',
        description: 'Problemas de sistema',
        quota: {
          code: '501',
          used: 0,
          remaining: 5,
          exhausted: false,
          warning: false,
          maxPerCode: 5,
          resetsAt: null,
        },
      },
      {
        code: '506',
        description: 'Fora da area de entrega',
        quota: {
          code: '506',
          used: 0,
          remaining: 5,
          exhausted: false,
          warning: false,
          maxPerCode: 5,
          resetsAt: null,
        },
      },
    ]);
  });

  /**
   * O MOTIVO CHEGA COM A COTA (03/09/2026). O iFood ignora a partir do sexto
   * cancelamento com o MESMO codigo em 12 h. Sem este numero na lista, o
   * operador escolhia no escuro e descobria o teto quando o pedido continuava
   * vivo no parceiro; com ele, da para trocar de motivo ANTES.
   */
  it('cada motivo vem com a cota do parceiro: quanto usou, quanto resta, quando volta', async () => {
    const h = buildHarness(channelOrder(), {
      adapter: cancellableAdapter(),
      cancellationAttempts: [
        // Quatro no 501 (faixa de AVISO) e cinco no 506 (ESGOTADO).
        ...Array.from({ length: 4 }, (_, index) => ({
          payload: { code: '501', description: 'x' },
          createdAt: new Date(Date.now() - (index + 1) * 60 * 60 * 1_000),
        })),
        ...Array.from({ length: 5 }, (_, index) => ({
          payload: { code: '506', description: 'x' },
          createdAt: new Date(Date.now() - (index + 1) * 60 * 60 * 1_000),
        })),
      ],
    });

    const reasons = await h.service.cancellationReasons(USER, 'order-1');

    expect(reasons[0].quota).toMatchObject({
      used: 4,
      remaining: 1,
      warning: true,
      exhausted: false,
    });
    expect(reasons[1].quota).toMatchObject({
      used: 5,
      remaining: 0,
      // Esgotado NAO e aviso: a tela troca o rotulo por bloqueio.
      warning: false,
      exhausted: true,
    });
    // A cota volta a subir 12 h depois da tentativa mais antiga que ainda
    // conta — a tela precisa do horario para dizer ate quando.
    expect(typeof reasons[1].quota.resetsAt).toBe('string');
  });

  it('adapter sem o metodo: lista vazia (mesmo criterio que dispensa o codigo)', async () => {
    const h = buildHarness(channelOrder(), {
      adapter: { supportedCommands: ['ACCEPT_ORDER'] },
    });
    await expect(
      h.service.cancellationReasons(USER, 'order-1'),
    ).resolves.toEqual([]);
  });

  it('erro do parceiro vira 400 exibivel, nunca 500 cru', async () => {
    const h = buildHarness(channelOrder(), {
      adapter: cancellableAdapter({
        fetchCancellationReasons: jest.fn(() =>
          Promise.reject(
            Object.assign(new Error('nope'), {
              code: 'IFOOD_CANCELLATION_REASONS_FAILED',
            }),
          ),
        ),
      }),
    });
    await expect(
      h.service.cancellationReasons(USER, 'order-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

/**
 * O passo "confirmar -> cancelar" da homologacao. Ate aqui o pedido ACEITO
 * so tinha o cancelamento generico (local): a cozinha parava e o iFood seguia
 * com o pedido vivo. O que esta suite prende: o codigo do catalogo e exigido
 * com a MESMA regra da recusa, tudo local cai na MESMA transacao, e a
 * intencao chega ao diario com o contrato do adapter.
 */
describe('cancelamento do pedido ACEITO com aviso ao parceiro (cancelAccepted)', () => {
  const cancellableAdapter = (over: Partial<TestAdapter> = {}) => ({
    supportedCommands: ['ACCEPT_ORDER', 'REQUEST_CANCELLATION'],
    ...over,
  });
  const acceptedOrder = (status: OrderStatus = OrderStatus.IN_PREPARATION) =>
    channelOrder({ status });

  it('exige o codigo do catalogo quando a conexao suporta cancelamento (400, nada gravado)', async () => {
    const h = buildHarness(acceptedOrder(), { adapter: cancellableAdapter() });

    await expect(
      h.service.cancelAccepted(USER, 'order-1', { reason: 'Acabou o item' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CANCELLATION_CODE_REQUIRED' },
    });
    expect(h.updates).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
    expect(h.ticketUpdates).toHaveLength(0);
    expect(h.status()).toBe(OrderStatus.IN_PREPARATION);
  });

  /**
   * A COTA DE CANCELAMENTOS DO IFOOD — 03/09/2026.
   *
   * A doc do parceiro: no maximo 5 eventos por usuario e por CODIGO de
   * cancelamento a cada 12 h (`CANCELLATION_REQUESTED` e
   * `CANCELLATION_REQUEST_FAILED`). Da sexta em diante a tentativa e
   * IGNORADA — nao volta erro util, simplesmente some. Ate aqui o sistema
   * nao contava nada: numa noite ruim a loja batia o teto com o mesmo
   * codigo, o pedido ficava CANCELLED aqui, VIVO no iFood, o cliente
   * esperando, e a loja ainda levava a punicao do cancelamento tardio.
   */
  const tentativas = (quantas: number, code = '501') =>
    Array.from({ length: quantas }, (_, index) => ({
      payload: { code, description: 'Acabou o item' },
      createdAt: new Date(Date.now() - (index + 1) * 60 * 60 * 1_000),
    }));

  it('codigo com a cota ESGOTADA: 409 e NADA muda — nem cozinha, nem diario', async () => {
    const h = buildHarness(acceptedOrder(), {
      adapter: cancellableAdapter(),
      cancellationAttempts: tentativas(5),
    });

    await expect(
      h.service.cancelAccepted(USER, 'order-1', {
        reason: 'Acabou o item',
        cancellationCode: '501',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_CANCELLATION_QUOTA_EXHAUSTED',
        cancellationCode: '501',
        used: 5,
        maxPerCode: 5,
      },
    });
    // O pedido continua em preparo: cancelar aqui e deixar vivo la e o pior
    // dos mundos, e e exatamente o que a trava impede.
    expect(h.status()).toBe(OrderStatus.IN_PREPARATION);
    expect(h.updates).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
    expect(h.ticketUpdates).toHaveLength(0);
  });

  it('a cota e POR CODIGO: outro motivo do catalogo passa na hora', async () => {
    const h = buildHarness(acceptedOrder(), {
      adapter: cancellableAdapter(),
      cancellationAttempts: tentativas(5),
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item',
      cancellationCode: '502',
    });

    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(h.commands[0].create.payload).toMatchObject({ code: '502' });
  });

  it('a faixa de AVISO (4 de 5) nao bloqueia: ainda cabe uma tentativa', async () => {
    const h = buildHarness(acceptedOrder(), {
      adapter: cancellableAdapter(),
      cancellationAttempts: tentativas(4),
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item',
      cancellationCode: '501',
    });

    expect(h.status()).toBe(OrderStatus.CANCELLED);
  });

  it('a contagem le a JANELA de 12 h e ignora a linha ABANDONED (nunca virou requisicao)', async () => {
    const h = buildHarness(acceptedOrder(), {
      adapter: cancellableAdapter(),
      cancellationAttempts: tentativas(1),
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item',
      cancellationCode: '501',
    });

    const call = h.prisma.providerCommandJournal.findMany.mock.calls.find(
      (args) => Boolean(args[0]?.where?.createdAt),
    );
    expect(call?.[0].where).toMatchObject({
      connectionId: 'conn-1',
      type: ProviderCommandType.REQUEST_CANCELLATION,
      status: { not: ProviderCommandStatus.ABANDONED },
    });
    const gte = call?.[0].where?.createdAt?.gte as Date;
    expect(Date.now() - gte.getTime()).toBeCloseTo(12 * 60 * 60 * 1_000, -3);
  });

  it('sem suporte do adapter ao comando, a cota nao se aplica (nada sai daqui)', async () => {
    const h = buildHarness(acceptedOrder(), {
      adapter: { supportedCommands: ['ACCEPT_ORDER'] },
      cancellationAttempts: tentativas(5),
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item',
      cancellationCode: '501',
    });

    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(h.commands[0].create.status).toBe(ProviderCommandStatus.ABANDONED);
  });

  it('exige motivo, como a recusa', async () => {
    const h = buildHarness(acceptedOrder(), { adapter: cancellableAdapter() });
    await expect(
      h.service.cancelAccepted(USER, 'order-1', {
        reason: '  ',
        cancellationCode: '501',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.updates).toHaveLength(0);
  });

  it('DRAFT: 409 mandando usar a recusa — rascunho se recusa, nao se cancela', async () => {
    const h = buildHarness(acceptedOrder(OrderStatus.DRAFT), {
      adapter: cancellableAdapter(),
    });
    await expect(
      h.service.cancelAccepted(USER, 'order-1', {
        reason: 'Acabou o item',
        cancellationCode: '501',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CANCEL_USE_REJECT' },
    });
    expect(h.updates).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
  });

  it.each([OrderStatus.CANCELLED, OrderStatus.DELIVERED])(
    'status terminal %s: 409 sem tocar em nada',
    async (status) => {
      const h = buildHarness(acceptedOrder(status), {
        adapter: cancellableAdapter(),
      });
      await expect(
        h.service.cancelAccepted(USER, 'order-1', {
          reason: 'Acabou o item',
          cancellationCode: '501',
        }),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_CANCEL_ORDER_TERMINAL' },
      });
      expect(h.updates).toHaveLength(0);
      expect(h.commands).toHaveLength(0);
    },
  );

  it('pedido sem vinculo com o iFood: 400 — o cancelamento e o generico', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.SENT,
        origin: OrderOrigin.PUBLIC_LINK,
        channelLink: null,
      }),
    );
    await expect(
      h.service.cancelAccepted(USER, 'order-1', { reason: 'Acabou o item' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CANCEL_NOT_PARTNER_ORDER' },
    });
    expect(h.updates).toHaveLength(0);
  });

  it('grava CANCELLED, derruba as comandas abertas e enfileira {code, description} na MESMA transacao', async () => {
    const h = buildHarness(acceptedOrder(), { adapter: cancellableAdapter() });

    const result = await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item principal',
      cancellationCode: '501',
    });

    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(result).toMatchObject({
      id: 'order-1',
      status: OrderStatus.CANCELLED,
    });
    expect(h.updates[0].data.cancelReason).toBe('Acabou o item principal');
    // CAS sobre o CONJUNTO de status cancelaveis — nunca um update cego, e
    // nunca alcancando o rascunho (esse e da recusa).
    const cas = h.updates[0].where.status as { in: OrderStatus[] };
    expect(cas.in).toEqual(
      expect.arrayContaining([
        OrderStatus.SENT,
        OrderStatus.IN_PREPARATION,
        OrderStatus.READY,
      ]),
    );
    expect(cas.in).not.toContain(OrderStatus.DRAFT);
    // Comandas abertas caem, escopadas por tenant/filial.
    expect(h.ticketUpdates).toHaveLength(1);
    expect(h.ticketUpdates[0].where).toMatchObject({
      orderId: 'order-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    expect(h.ticketUpdates[0].data.status).toBe('CANCELLED');
    // Diario com o contrato do adapter.
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe(
      ProviderCommandType.REQUEST_CANCELLATION,
    );
    // O contrato do adapter ({code, description}) continua intacto; o resto
    // do payload e para a linha do tempo e para o "Reabrir".
    expect(h.commands[0].create.payload).toMatchObject({
      code: '501',
      description: 'Acabou o item principal',
      orderId: 'order-1',
      requestedBy: 'user-1',
    });
    expect(h.commands[0].create.status).toBeUndefined();
    // Tudo dentro de UMA transacao.
    expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('guarda o ESTADO ANTERIOR (pedido, itens, comandas, corrida) no payload do comando', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.IN_PREPARATION,
        items: [
          {
            id: 'item-1',
            kitchenStationId: 's1',
            quantity: 1,
            product: { name: 'P' },
            status: 'SENT',
          },
          {
            id: 'item-2',
            kitchenStationId: 's1',
            quantity: 1,
            product: { name: 'P' },
            status: 'IN_PREPARATION',
          },
        ],
        kitchenTickets: [{ id: 'ticket-1', status: 'IN_PREPARATION' }],
        delivery: { id: 'delivery-9', status: 'ASSIGNED' },
      }),
      {
        adapter: cancellableAdapter(),
        delivery: {
          id: 'delivery-9',
          status: 'ASSIGNED',
          courierId: null,
          settledAt: null,
        },
      },
    );

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou',
      cancellationCode: '501',
    });

    const payload = h.commands[0].create.payload as Record<string, unknown>;
    expect(payload.previousState).toEqual({
      orderStatus: OrderStatus.IN_PREPARATION,
      items: [
        { id: 'item-1', status: 'SENT' },
        { id: 'item-2', status: 'IN_PREPARATION' },
      ],
      tickets: [{ id: 'ticket-1', status: 'IN_PREPARATION' }],
      delivery: { id: 'delivery-9', status: 'ASSIGNED' },
    });
    expect(typeof payload.requestedAt).toBe('string');
  });

  it('pedido reaberto e cancelado DE NOVO ganha chave nova no diario (attemptEpoch)', async () => {
    const abandoned: CancellationCommandRow = {
      id: 'cmd-1',
      status: 'ABANDONED',
      payload: null,
      createdAt: new Date('2026-08-22T12:00:00.000Z'),
      lastError: 'HTTP 400',
      lastErrorAt: null,
      respondedAt: null,
      abandonReason: 'Pedido reaberto pelo operador',
    };
    const fresh = buildHarness(acceptedOrder(), {
      adapter: cancellableAdapter(),
    });
    const again = buildHarness(acceptedOrder(), {
      adapter: cancellableAdapter(),
      cancellationCommands: [abandoned],
    });
    await fresh.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou',
      cancellationCode: '501',
    });
    await again.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou',
      cancellationCode: '501',
    });
    expect(again.commands[0].create.idempotencyKey).not.toBe(
      fresh.commands[0].create.idempotencyKey,
    );
  });

  it('a corrida cai junto, na mesma transacao, e a Central e avisada DEPOIS', async () => {
    const h = buildHarness(acceptedOrder(OrderStatus.READY), {
      adapter: cancellableAdapter(),
      delivery: {
        id: 'delivery-9',
        status: 'ASSIGNED',
        courierId: 'courier-1',
        settledAt: null,
      },
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Cliente desistiu',
      cancellationCode: '506',
    });

    expect(h.deliveryUpdates).toHaveLength(1);
    expect(h.deliveryUpdates[0].data).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Cliente desistiu',
      cancelledById: 'user-1',
    });
    expect(h.emitted).toContainEqual(
      expect.objectContaining({
        event: 'delivery.updated',
        data: { deliveryOrderId: 'delivery-9', transition: 'cancel' },
      }),
    );
  });

  it('corrida JA BAIXADA: 409 proprio e NADA commita (o updateMany do pedido reverte junto)', async () => {
    const h = buildHarness(acceptedOrder(OrderStatus.READY), {
      adapter: cancellableAdapter(),
      delivery: {
        id: 'delivery-9',
        status: 'DELIVERED',
        courierId: 'courier-1',
        settledAt: new Date(),
      },
    });

    await expect(
      h.service.cancelAccepted(USER, 'order-1', {
        reason: 'Cliente desistiu',
        cancellationCode: '506',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CANCEL_DELIVERY_SETTLED' },
    });
    // O comando NAO chegou a ser enfileirado: a excecao saiu antes dele, e a
    // transacao real reverteria o pedido e as comandas junto.
    expect(h.commands).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('auditoria: channel_order.cancelled com usuario, motivo, codigo e referencia do parceiro', async () => {
    const h = buildHarness(acceptedOrder(OrderStatus.SENT), {
      adapter: cancellableAdapter(),
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Fora da area',
      cancellationCode: '506',
    });

    expect(h.audits[0]).toMatchObject({
      action: 'channel_order.cancelled',
      entity: 'Order',
      entityId: 'order-1',
      userId: 'user-1',
      after: {
        reason: 'Fora da area',
        cancellationCode: '506',
        originRef: 'ext-1',
        externalId: 'ext-1',
        previousStatus: OrderStatus.SENT,
      },
    });
    expect(h.emitted).toContainEqual(
      expect.objectContaining({
        event: 'order.cancelled',
        data: { orderId: 'order-1' },
      }),
    );
  });

  it('segundo cancelamento simultaneo: 409 sem enfileirar de novo', async () => {
    const h = buildHarness(acceptedOrder(), { adapter: cancellableAdapter() });
    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item',
      cancellationCode: '501',
    });
    // A leitura do harness devolve o pedido original (IN_PREPARATION), mas o
    // CAS do updateMany ve o status atual (CANCELLED) e afeta zero linhas.
    await expect(
      h.service.cancelAccepted(USER, 'order-1', {
        reason: 'Acabou o item',
        cancellationCode: '501',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CANCEL_ORDER_CHANGED' },
    });
    expect(h.commands).toHaveLength(1);
  });

  it('adapter conhecido SEM suporte ao comando: cancela localmente e o diario nasce ABANDONED', async () => {
    const h = buildHarness(acceptedOrder(), {
      adapter: { supportedCommands: ['ACCEPT_ORDER'] },
    });

    await h.service.cancelAccepted(USER, 'order-1', {
      reason: 'Acabou o item',
    });

    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(h.commands[0].create.status).toBe('ABANDONED');
    expect(h.commands[0].create.payload).toMatchObject({
      reason: 'Acabou o item',
    });
  });
});

describe('disputas (Plataforma de Negociacao)', () => {
  const openDispute = (over: Partial<DisputeRow> = {}): DisputeRow => ({
    id: 'row-1',
    disputeId: 'disp-1',
    connectionId: 'conn-1',
    orderId: 'order-1',
    externalId: 'ext-1',
    action: 'ACCEPT_OR_REJECT',
    scenario: 'AFTER_DELIVERY',
    status: 'OPEN',
    expiresAt: new Date(Date.now() + 5 * 60_000),
    ...over,
  });

  it('responder ACCEPT reivindica ANTES da rede, grava ANTES do realtime e audita', async () => {
    const sequence: string[] = [];
    const respondDispute = jest.fn(() => {
      sequence.push('adapter');
      return Promise.resolve({ ok: true });
    });
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
    });
    h.prisma.channelOrderDispute.updateMany.mockImplementation(({ data }) => {
      // O claim escreve respondedBy sem status; a gravacao final tem status.
      sequence.push(data.status ? 'grava' : 'claim');
      return Promise.resolve({ count: 1 });
    });
    const originalEmit = h.emitted;
    h.service['realtime'].emitToBranch = jest.fn((...args: unknown[]) => {
      sequence.push('realtime');
      originalEmit.push(args);
    });

    const outcome = await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ACCEPT',
    });

    expect(outcome).toEqual({ disputeId: 'disp-1', status: 'ACCEPTED' });
    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ACCEPT',
    });
    // CLAIM antes da rede (dois operadores nao POSTam juntos ao parceiro) e
    // gravacao ANTES do realtime: quem invalidar ja ve o estado novo.
    expect(sequence).toEqual(['claim', 'adapter', 'grava', 'realtime']);
  });

  it('segundo operador com a resposta em voo: 409 SEM gastar a chamada do parceiro', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
    });
    // O claim condicionado (`respondedBy: null`) nao acha linha: alguem ja
    // esta respondendo.
    h.prisma.channelOrderDispute.updateMany.mockResolvedValueOnce({
      count: 0,
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(respondDispute).not.toHaveBeenCalled();
  });

  it('expirada => 409 SEM chamar o adapter (e marca EXPIRED)', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute({ expiresAt: new Date(Date.now() - 1_000) }),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(respondDispute).not.toHaveBeenCalled();
    expect(h.disputeUpdates[0].data).toEqual({ status: 'EXPIRED' });
  });

  /**
   * Responder disputa e ESCRITA no provedor com dinheiro na ponta (aceitar =
   * reembolsar). O kill switch unico vale aqui como nas escritas de merchant:
   * quem "desligou tudo" pelo pause desligou TAMBEM o caminho do reembolso.
   */
  it('conexao PAUSED: 409 INTEGRATION_EFFECT_BLOCKED sem claim e sem rede', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
      connectionStatus: 'PAUSED',
    });

    const attempt = h.service.respondDispute(USER, 'disp-1', {
      kind: 'ACCEPT',
    });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await attempt.catch((error: ConflictException) => {
      expect(error.getResponse()).toMatchObject({
        code: 'INTEGRATION_EFFECT_BLOCKED',
        capability: 'COMMAND_PROVIDER',
        reason: 'kill_switch_connection_paused',
      });
    });
    expect(respondDispute).not.toHaveBeenCalled();
    // Nem claim, nem gravacao: a disputa fica exatamente como estava.
    expect(h.disputeUpdates).toHaveLength(0);
  });

  it('matriz sem linha (default restritivo): disputa tambem recusa com 409', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
      killSwitchPolicy: null,
    });

    const attempt = h.service.respondDispute(USER, 'disp-1', {
      kind: 'ACCEPT',
    });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await attempt.catch((error: ConflictException) => {
      expect(error.getResponse()).toMatchObject({
        code: 'INTEGRATION_EFFECT_BLOCKED',
        reason: 'authority_policy_absent',
      });
    });
    expect(respondDispute).not.toHaveBeenCalled();
  });

  /**
   * O beco sem saida que existia: a tela mandava {type, amountCents}/{type,
   * minutes} e o adapter lancava ANTES da rede por falta de `alternativeId` —
   * que so existe no metadata do HANDSHAKE_DISPUTE, guardado no payload da
   * disputa. A traducao e do SERVICO: resolve o id e converte centavos e
   * minutos para o dialeto do parceiro.
   */
  it('ALTERNATIVE REFUND canonico vira {alternativeId, amount} do parceiro', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute({
        payload: {
          orderId: 'ext-1',
          at: '2026-07-31T18:00:00Z',
          metadata: {
            alternatives: [{ id: 'alt-9', type: 'REFUND' }],
          },
        },
      }),
    });

    await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ALTERNATIVE',
      body: { type: 'REFUND', amountCents: 1234 },
    });

    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ALTERNATIVE',
      // Centavos INTEIROS convertidos por aritmetica inteira: 1234 -> '12.34'.
      body: {
        alternativeId: 'alt-9',
        type: 'REFUND',
        amount: { value: '12.34' },
      },
    });
  });

  it('ALTERNATIVE ADDITIONAL_TIME canonico vira {alternativeId, metadata} do parceiro', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute({
        payload: {
          orderId: 'ext-1',
          at: '2026-07-31T18:00:00Z',
          metadata: {
            alternatives: [{ id: 'alt-2', type: 'ADDITIONAL_TIME' }],
          },
        },
      }),
    });

    await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ALTERNATIVE',
      body: { type: 'ADDITIONAL_TIME', minutes: 15 },
    });

    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ALTERNATIVE',
      body: {
        alternativeId: 'alt-2',
        type: 'ADDITIONAL_TIME',
        metadata: { ADDITIONAL_TIME_VALUE: '15' },
      },
    });
  });

  it('A-02: reembolso ACIMA do maximo publicado na alternativa e 400 SEM gastar rede', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute({
        payload: {
          orderId: 'ext-1',
          at: '2026-07-31T18:00:00Z',
          metadata: {
            alternatives: [
              {
                id: 'alt-9',
                type: 'REFUND',
                metadata: { maxAmount: { value: '20.00', currency: 'BRL' } },
              },
            ],
          },
        },
      }),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', {
        kind: 'ALTERNATIVE',
        body: { type: 'REFUND', amountCents: 2001 },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_DISPUTE_REFUND_ABOVE_MAX',
        maxAmountCents: 2000,
      },
    });
    expect(respondDispute).not.toHaveBeenCalled();

    // No teto, passa — e vai com o id da alternativa.
    await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ALTERNATIVE',
      body: { type: 'REFUND', amountCents: 2000 },
    });
    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ALTERNATIVE',
      body: {
        alternativeId: 'alt-9',
        type: 'REFUND',
        amount: { value: '20.00' },
      },
    });
  });

  /**
   * O ACEITE COM MOTIVO — 03/09/2026.
   *
   * A doc do accept exige `reason` (um dos codigos de
   * `metadata.acceptCancellationReasons`) quando o evento traz a lista. O
   * servico serializava `{ kind: 'ACCEPT' }` sem corpo SEMPRE, entao nessas
   * disputas o parceiro devolvia 400 DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT: o
   * operador lia "o parceiro nao aceitou a resposta", tentava de novo, o
   * prazo escoava e o `timeoutAction` decidia sozinho — com reembolso na
   * ponta. Falhar AQUI, antes do claim e da rede, e a mesma regra que o
   * REJECT ja cumpria.
   */
  const disputeWithAcceptReasons = () =>
    openDispute({
      payload: {
        orderId: 'ext-1',
        at: '2026-07-31T18:00:00Z',
        metadata: {
          timeoutAction: 'REJECT_CANCELLATION',
          acceptCancellationReasons: ['HIGH_STORE_DEMAND', 'OTHER_REASONS'],
        },
      },
    });

  it('ACCEPT sem motivo, com a lista do parceiro no evento: 400 SEM gastar rede', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: disputeWithAcceptReasons(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_DISPUTE_ACCEPT_REASON_REQUIRED' },
    });
    expect(respondDispute).not.toHaveBeenCalled();
  });

  it('ACCEPT com motivo FORA da lista do parceiro tambem para antes da rede', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: disputeWithAcceptReasons(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', {
        kind: 'ACCEPT',
        body: { reason: 'MOTIVO_INVENTADO' },
      }),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_DISPUTE_ACCEPT_REASON_NOT_ALLOWED' },
    });
    expect(respondDispute).not.toHaveBeenCalled();
  });

  it('ACCEPT com motivo da lista vai com {reason, detailReason} ao parceiro', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: disputeWithAcceptReasons(),
    });

    await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ACCEPT',
      body: {
        reason: ' high_store_demand ',
        detailReason: 'Fila de 40 minutos na cozinha',
      },
    });

    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ACCEPT',
      body: {
        reason: 'HIGH_STORE_DEMAND',
        detailReason: 'Fila de 40 minutos na cozinha',
      },
    });
  });

  it('sem lista no evento o aceite segue SEM corpo (a doc so exige quando ha lista)', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
    });

    await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ACCEPT',
      body: { reason: 'QUALQUER_COISA' },
    });

    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ACCEPT',
    });
  });

  /**
   * O ALERTA DE COTA CHEGA ANTES DO FORMULARIO. A logistica e o que o painel
   * do pedido le ao abrir: se algum codigo ja esta na faixa de aviso ou
   * esgotado, o operador ve isso antes de clicar em "Cancelar" — e nao
   * depois, quando o pedido ja ficou vivo no iFood.
   */
  it('a logistica avisa a cota no vermelho e cala sobre o que esta folgado', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.IN_PREPARATION }),
      {
        cancellationAttempts: [
          ...Array.from({ length: 5 }, (_, index) => ({
            payload: { code: '506', description: 'x' },
            createdAt: new Date(Date.now() - (index + 1) * 60 * 60 * 1_000),
          })),
          // Um unico uso do 501: nao e assunto de alerta e nao viaja.
          { payload: { code: '501' }, createdAt: new Date(Date.now() - 1_000) },
        ],
      },
    );

    const logistics = await h.service.logistics(USER, 'order-1');

    expect(logistics.cancellationQuota).toEqual([
      expect.objectContaining({
        code: '506',
        used: 5,
        remaining: 0,
        exhausted: true,
      }),
    ]);
  });

  it('a logistica expoe os MOTIVOS de aceite e o timeoutAction do evento', async () => {
    const row = disputeWithAcceptReasons();
    const h = buildHarness(channelOrder({ status: OrderStatus.DELIVERED }), {
      dispute: row,
    });

    const logistics = await h.service.logistics(USER, 'order-1');

    expect(logistics.dispute).toMatchObject({
      acceptReasons: ['HIGH_STORE_DEMAND', 'OTHER_REASONS'],
      timeoutAction: 'REJECT_CANCELLATION',
    });
  });

  it('A-02: a logistica expoe as ALTERNATIVAS da disputa com limites — a tela monta um botao por alternativa', async () => {
    const row = openDispute({
      payload: {
        orderId: 'ext-1',
        at: '2026-07-31T18:00:00Z',
        metadata: {
          alternatives: [
            {
              id: 'alt-9',
              type: 'REFUND',
              metadata: { maxAmount: { value: '20.00' } },
            },
            {
              id: 'alt-2',
              type: 'ADDITIONAL_TIME',
              metadata: { allowedsAdditionalTime: ['5', '10'] },
            },
          ],
        },
      },
    });
    const h = buildHarness(channelOrder({ status: OrderStatus.DELIVERED }), {
      dispute: row,
    });

    const logistics = await h.service.logistics(USER, 'order-1');

    expect(logistics.dispute).toEqual({
      disputeId: 'disp-1',
      action: 'ACCEPT_OR_REJECT',
      scenario: 'AFTER_DELIVERY',
      expiresAt: row.expiresAt,
      acceptReasons: [],
      timeoutAction: null,
      alternatives: [
        {
          id: 'alt-9',
          type: 'REFUND',
          maxAmountCents: 2000,
          allowedAmountsCents: null,
          allowedMinutes: null,
        },
        {
          id: 'alt-2',
          type: 'ADDITIONAL_TIME',
          maxAmountCents: null,
          allowedAmountsCents: null,
          allowedMinutes: [5, 10],
        },
      ],
    });
  });

  it('contraproposta sem alternativa correspondente: 400 SEM gastar rede nem claim', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      // Payload sem alternatives: o parceiro nao ofereceu contraproposta.
      dispute: openDispute(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', {
        kind: 'ALTERNATIVE',
        body: { type: 'REFUND', amountCents: 1000 },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(respondDispute).not.toHaveBeenCalled();
    expect(h.disputeUpdates).toHaveLength(0);
  });

  it('ALTERNATIVE ja no dialeto do parceiro (com alternativeId) passa integro', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
    });

    await h.service.respondDispute(USER, 'disp-1', {
      kind: 'ALTERNATIVE',
      body: {
        alternativeId: 'alt-7',
        type: 'REFUND',
        amount: { value: '12.00' },
      },
    });

    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'ALTERNATIVE',
      body: {
        alternativeId: 'alt-7',
        type: 'REFUND',
        amount: { value: '12.00' },
      },
    });
  });

  /**
   * A sonda provou que o reject sem {reason} volta 400
   * DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT: o motivo coletado na tela precisa
   * chegar INTEGRO ao adapter — descarta-lo tornava rejeitar impossivel e
   * toda disputa contestavel virava derrota por decurso de prazo.
   */
  it('REJECT carrega o motivo do operador ate o adapter', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
    });

    const outcome = await h.service.respondDispute(USER, 'disp-1', {
      kind: 'REJECT',
      body: { reason: 'Pedido saiu completo e no prazo' },
    });

    expect(outcome).toEqual({ disputeId: 'disp-1', status: 'REJECTED' });
    expect(respondDispute).toHaveBeenCalledWith(expect.anything(), 'disp-1', {
      kind: 'REJECT',
      body: { reason: 'Pedido saiu completo e no prazo' },
    });
  });

  it('REJECT sem motivo: 400 explicavel SEM gastar a chamada do parceiro', async () => {
    const respondDispute = jest.fn(() => Promise.resolve({ ok: true }));
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute },
      dispute: openDispute(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'REJECT' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(respondDispute).not.toHaveBeenCalled();
    expect(h.disputeUpdates).toHaveLength(0);
  });

  it('recusa PROVADA (4xx, retryable=false) devolve o claim para nova tentativa', async () => {
    const h = buildHarness(channelOrder(), {
      adapter: {
        respondDispute: jest.fn(() =>
          Promise.reject(
            Object.assign(new Error('x'), {
              code: 'IFOOD_DISPUTE_RESPOND_FAILED',
              // 4xx do parceiro: a proposta comprovadamente NAO valeu.
              retryable: false,
            }),
          ),
        ),
      },
      dispute: openDispute(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Nenhuma escrita de STATUS: a disputa continua aberta dentro do prazo —
    // e o cadeado (respondedBy) e devolvido para a proxima tentativa.
    expect(h.disputeUpdates.some((update) => update.data.status)).toBe(false);
    expect(h.disputeUpdates.at(-1)?.data).toEqual({
      respondedBy: null,
      respondedAt: null,
    });
  });

  it('resposta NAO CONFIRMADA (timeout/5xx) MANTEM o claim e nao manda tentar de novo', async () => {
    // A diferenca que decide tudo: um timeout nao diz que a proposta falhou —
    // ela pode ter chegado e valido no parceiro. Devolver o claim aqui
    // convidava o operador a reenviar; o parceiro devolvia 400 ("alternativa
    // ja respondida") e a tela afirmava "o parceiro recusou" sobre uma
    // proposta que VALEU, deixando a disputa presa em OPEN local para sempre.
    const h = buildHarness(channelOrder(), {
      adapter: {
        respondDispute: jest.fn(() =>
          Promise.reject(
            Object.assign(new Error('socket hang up'), {
              code: 'IFOOD_DISPUTE_RESPOND_TIMEOUT',
              retryable: true,
            }),
          ),
        ),
      },
      dispute: openDispute(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CHANNEL_DISPUTE_RESPONSE_UNCONFIRMED',
      }) as unknown,
    });
    // O claim NAO volta: nada de `respondedBy: null` em lugar nenhum.
    expect(
      h.disputeUpdates.some((update) => update.data.respondedBy === null),
    ).toBe(false);
    // E o motivo fica gravado na evidencia, com a disputa ainda OPEN.
    const noted = h.disputeUpdates.at(-1);
    expect(noted?.where).toMatchObject({ status: 'OPEN' });
    expect(noted?.data.resolution).toMatchObject({
      unconfirmed: expect.objectContaining({
        reason: 'IFOOD_DISPUTE_RESPOND_TIMEOUT',
      }) as unknown,
    });
  });

  it('erro SEM tipo (rede crua) tambem e "nao confirmado", nunca recusa', async () => {
    // `partnerDefinitelyRefused` pergunta ao contrario de proposito: so
    // `retryable === false` prova recusa. Erro sem tipo cai no lado seguro.
    const h = buildHarness(channelOrder(), {
      adapter: {
        respondDispute: jest.fn(() => Promise.reject(new Error('ECONNRESET'))),
      },
      dispute: openDispute(),
    });

    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CHANNEL_DISPUTE_RESPONSE_UNCONFIRMED',
      }) as unknown,
    });
    expect(
      h.disputeUpdates.some((update) => update.data.respondedBy === null),
    ).toBe(false);
  });

  it('ja respondida => 409', async () => {
    const h = buildHarness(channelOrder(), {
      adapter: { respondDispute: jest.fn() },
      dispute: openDispute({ status: 'ACCEPTED' }),
    });
    await expect(
      h.service.respondDispute(USER, 'disp-1', { kind: 'ACCEPT' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('readyToPickup (avisar que esta pronto)', () => {
  /** Uma linha do diario do vinculo, para o aviso de pronto ler. */
  const journalRow = (
    status: ProviderCommandStatus,
    minute: number,
    type: ProviderCommandType = ProviderCommandType.READY_TO_PICKUP,
  ): ReadySignalJournalRow => ({
    id: `cmd-${type}-${minute}`,
    type,
    status,
    createdAt: new Date(Date.UTC(2026, 10, 15, 14, minute)),
    lastError: null,
    abandonReason: null,
  });
  /** Entrega com entregador do iFood: o aviso de coleta que o botao manda. */
  const courierLink: TestChannelLink = { ...LINK, deliveredBy: 'IFOOD' };
  const readyKey = (attemptEpoch?: number) =>
    deriveCommandIdempotencyKey({
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'ext-1',
      type: ProviderCommandType.READY_TO_PICKUP,
      ...(attemptEpoch ? { attemptEpoch } : {}),
    });

  it('entrega PRONTA com entregador do iFood enfileira READY_TO_PICKUP no diario', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'DELIVERY',
        channelLink: courierLink,
      }),
    );

    await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
      resent: false,
    });
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe(ProviderCommandType.READY_TO_PICKUP);
    // A chave de sempre: a varredura e o confirmar do pronto calculam a
    // mesma, e os tres nunca mandam dois.
    expect(h.commands[0].create.idempotencyKey).toBe(readyKey());
    expect(h.commands[0].create.requestedBy).toBe('revisao-de-canal');
    expect(h.audits[0].action).toBe('channel_order.ready_to_pickup');
    expect(h.audits[0]).not.toHaveProperty('metadata');
  });

  it('retirada PRONTA enfileira', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.READY, channel: 'TAKEAWAY' }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
      resent: false,
    });
    expect(h.commands).toHaveLength(1);
  });

  it('PDV externo sem comanda aqui: a cozinha nao passa por este sistema, e o aviso sai', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.SENT, channel: 'TAKEAWAY' }),
      {
        dispatchFacts: {
          tickets: [],
          items: [
            {
              status: OrderItemStatus.SENT,
              kitchenStationId: 'station-kitchen',
              productType: ProductType.SIMPLE,
            },
          ],
          policy: { ...SOR_POLICY, ownsKitchenTickets: false },
        },
      },
    );
    await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
      resent: false,
    });
    expect(h.commands).toHaveLength(1);
  });

  /**
   * O BURACO DO AVISO MANUAL (S7): ate 15/11/2026 o botao aceitava pedido em
   * preparo, e o parceiro chamava o cliente para uma comida que a cozinha nao
   * tinha terminado. Em todo status de cozinha antes de PRONTO, nada sai, e a
   * frase diz quais pracas faltam (so as que ainda tem comanda viva).
   */
  it.each([
    OrderStatus.SENT,
    OrderStatus.IN_PREPARATION,
    OrderStatus.PARTIALLY_READY,
  ])(
    'pedido %s com comanda viva: 409 CHANNEL_READY_NOT_READY com as pracas, nada enfileirado',
    async (status) => {
      const h = buildHarness(channelOrder({ status, channel: 'TAKEAWAY' }), {
        dispatchFacts: {
          tickets: [
            {
              status: KitchenTicketStatus.IN_PREPARATION,
              stationName: 'Cozinha',
            },
            { status: KitchenTicketStatus.OPEN, stationName: 'Bar' },
            {
              status: KitchenTicketStatus.IN_PREPARATION,
              stationName: 'Cozinha',
            },
            { status: KitchenTicketStatus.READY, stationName: 'Sobremesa' },
          ],
          items: [
            {
              status: OrderItemStatus.IN_PREPARATION,
              kitchenStationId: 'station-kitchen',
              productType: ProductType.SIMPLE,
            },
          ],
          policy: SOR_POLICY,
        },
      });
      await expect(
        h.service.notifyReady(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: {
          code: 'CHANNEL_READY_NOT_READY',
          message: 'Falta Cozinha e Bar marcar pronto antes de avisar o iFood.',
          details: { stations: ['Cozinha', 'Bar'] },
        },
      });
      expect(h.commands).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    },
  );

  it('99Food em preparo: a frase diz "a 99Food"', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.IN_PREPARATION,
        channel: 'TAKEAWAY',
        origin: OrderOrigin.NINETYNINE_FOOD,
      }),
      {
        dispatchFacts: {
          tickets: [
            { status: KitchenTicketStatus.IN_PREPARATION, stationName: 'Bar' },
          ],
          items: [],
          policy: SOR_POLICY,
        },
      },
    );
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_READY_NOT_READY',
        message: 'Falta Bar marcar pronto antes de avisar a 99Food.',
        details: { stations: ['Bar'] },
      },
    });
    expect(h.commands).toHaveLength(0);
  });

  it('em preparo sem comanda viva (a comanda ainda nao nasceu): a frase generica', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.SENT, channel: 'TAKEAWAY' }),
      {
        dispatchFacts: {
          tickets: [],
          items: [
            {
              status: OrderItemStatus.SENT,
              kitchenStationId: 'station-kitchen',
              productType: ProductType.SIMPLE,
            },
          ],
          policy: SOR_POLICY,
        },
      },
    );
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_READY_NOT_READY',
        message: 'Falta uma praça marcar pronto antes de avisar o iFood.',
        details: { stations: [] },
      },
    });
    expect(h.commands).toHaveLength(0);
  });

  it.each(['MERCHANT', null])(
    'entrega com motoboy da loja (deliveredBy %s): 409 CHANNEL_READY_OWN_FLEET, nada enfileirado',
    async (deliveredBy) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.READY,
          channel: 'DELIVERY',
          channelLink: { ...LINK, deliveredBy },
        }),
      );
      await expect(
        h.service.notifyReady(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: {
          code: 'CHANNEL_READY_OWN_FLEET',
          message: 'Entrega própria: o aviso sai quando a corrida sai.',
        },
      });
      expect(h.commands).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    },
  );

  it('99Food com entregador dela: o botao avisa (o confirmar nunca avisa sozinho)', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'DELIVERY',
        origin: OrderOrigin.NINETYNINE_FOOD,
        channelLink: { ...LINK, deliveredBy: '99FOOD' },
      }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
      resent: false,
    });
    expect(h.commands).toHaveLength(1);
  });

  const consumerRequested = {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: '2026-11-15T14:00:00.000Z',
  };

  it('o cliente pediu cancelamento: 409 CHANNEL_READY_CANCEL_PENDING, nada enfileirado', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'TAKEAWAY',
        channelLink: {
          ...LINK,
          externalStatus: 'CONFIRMED',
          logisticsEvents: [consumerRequested],
        },
      }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_READY_CANCEL_PENDING',
        message: 'Há pedido de cancelamento: responda antes de avisar.',
      },
    });
    expect(h.commands).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it.each([ProviderCommandStatus.PENDING, ProviderCommandStatus.IN_FLIGHT])(
    'nosso REQUEST_CANCELLATION %s: 409 CHANNEL_READY_CANCEL_PENDING',
    async (status) => {
      const h = buildHarness(
        channelOrder({ status: OrderStatus.READY, channel: 'TAKEAWAY' }),
        {
          readySignalJournal: [
            journalRow(status, 10, ProviderCommandType.REQUEST_CANCELLATION),
          ],
        },
      );
      await expect(
        h.service.notifyReady(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_READY_CANCEL_PENDING' },
      });
      expect(h.commands).toHaveLength(0);
    },
  );

  it('o pedido do cliente NEGADO pelo parceiro solta o aviso', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'TAKEAWAY',
        channelLink: {
          ...LINK,
          externalStatus: 'CONFIRMED',
          logisticsEvents: [
            consumerRequested,
            {
              fullCode: 'CONSUMER_CANCELLATION_DENIED',
              at: '2026-11-15T14:05:00.000Z',
            },
          ],
        },
      }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
      resent: false,
    });
    expect(h.commands).toHaveLength(1);
  });

  /**
   * O FALSO SUCESSO DO REENVIO: com a linha recusada no diario, o upsert de
   * `update: {}` achava a linha velha e nao escrevia nada, e o botao dizia
   * "avisado". Agora a recusa definitiva ganha uma linha NOVA, com o epoch da
   * contagem, e a auditoria diz que foi reenvio.
   */
  it.each([
    ProviderCommandStatus.REJECTED,
    ProviderCommandStatus.FAILED,
    ProviderCommandStatus.ABANDONED,
  ])(
    'a ultima linha %s: linha NOVA com epoch e auditoria do reenvio',
    async (status) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.READY,
          channel: 'DELIVERY',
          channelLink: courierLink,
        }),
        {
          readySignalJournal: [
            journalRow(status, 30),
            journalRow(ProviderCommandStatus.REJECTED, 10),
          ],
        },
      );
      await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
        enqueued: true,
        resent: true,
      });
      expect(h.commands).toHaveLength(1);
      expect(h.commands[0].create.idempotencyKey).toBe(readyKey(2));
      expect(h.commands[0].create.idempotencyKey).not.toBe(readyKey());
      expect(h.audits[0].metadata).toEqual({ resent: true });
    },
  );

  // H4a-4 (16/11/2026): "enfileirado" so com aviso na fila. Ja valeu: o 202
  // diz `enqueued: false`, e a trilha nao ganha linha em nome de quem tocou.
  it.each([
    [ProviderCommandStatus.PENDING, true],
    [ProviderCommandStatus.IN_FLIGHT, true],
    [ProviderCommandStatus.SUCCEEDED, false],
  ])(
    'a ultima linha %s: nenhuma linha nova (ja na fila ou ja valeu), enqueued %s',
    async (status, enqueued) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.READY,
          channel: 'DELIVERY',
          channelLink: courierLink,
        }),
        { readySignalJournal: [journalRow(status, 30)] },
      );
      await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
        enqueued,
        resent: false,
      });
      expect(h.commands).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    },
  );

  /**
   * DOIS APARELHOS NO "AVISAR O iFOOD" AO MESMO TEMPO (H1-2 e H1-3,
   * 16/11/2026). Medido na conta de teste: [202 resent=true, 500] no reenvio
   * depois da recusa e [202, 500] no primeiro aviso, com P2002 na chave do
   * diario; com quatro toques, duas respostas diziam `resent: true` para UMA
   * linha nova, e a trilha tinha uma linha por toque. Agora todos respondem
   * 202, o diario guarda uma linha, so quem a gravou diz reenvio e a trilha
   * tem uma linha por aviso que de fato entrou no diario.
   */
  const readyTrail = (h: ReturnType<typeof buildHarness>) =>
    h.audits.filter(
      (entry) => entry.action === 'channel_order.ready_to_pickup',
    );

  it.each([2, 4])(
    'reenvio depois da recusa com %i toques ao mesmo tempo: todos 202, UMA linha nova e um so diz reenvio',
    async (taps) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.READY,
          channel: 'DELIVERY',
          channelLink: courierLink,
        }),
        {
          readySignalJournal: [journalRow(ProviderCommandStatus.REJECTED, 30)],
        },
      );
      const results = await Promise.all(
        Array.from({ length: taps }, () =>
          h.service.notifyReady(USER, 'order-1'),
        ),
      );
      expect(results.every((result) => result.enqueued === true)).toBe(true);
      expect(results.filter((result) => result.resent === true)).toHaveLength(
        1,
      );
      expect(h.commands).toHaveLength(1);
      expect(h.commands[0].create.idempotencyKey).toBe(readyKey(1));
      expect(readyTrail(h)).toHaveLength(1);
      expect(readyTrail(h)[0].metadata).toEqual({ resent: true });
    },
  );

  it('primeiro aviso em dois aparelhos ao mesmo tempo (sem linha ainda): os dois 202 e UMA linha', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.READY, channel: 'TAKEAWAY' }),
    );
    const results = await Promise.all([
      h.service.notifyReady(USER, 'order-1'),
      h.service.notifyReady(USER, 'order-1'),
    ]);
    expect(results).toEqual([
      { enqueued: true, resent: false },
      { enqueued: true, resent: false },
    ]);
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.idempotencyKey).toBe(readyKey());
    expect(readyTrail(h)).toHaveLength(1);
    expect(readyTrail(h)[0]).not.toHaveProperty('metadata');
  });

  it.each(['RTP', 'READY_TO_PICKUP', 'READY'])(
    'o parceiro ja publicou %s: nada (sem linha e sem reenvio)',
    async (externalStatus) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.READY,
          channel: 'TAKEAWAY',
          channelLink: { ...LINK, externalStatus },
        }),
        {
          readySignalJournal: [journalRow(ProviderCommandStatus.REJECTED, 30)],
        },
      );
      await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
        enqueued: false,
        resent: false,
      });
      expect(h.commands).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    },
  );

  /**
   * H4a-4 (16/11/2026, medido na conta de teste): a varredura ja tinha
   * mandado o readyToPickup (SUCCEEDED, vinculo READY) e garcom, bar e
   * gerente tocaram "Avisar o iFood": 3 respostas `{ enqueued: true }` e 3
   * linhas `channel_order.ready_to_pickup` na trilha, em nome de quem tocou,
   * com 1 readyToPickup so no falso. Nenhum toque enfileira, nenhum diz que
   * enfileirou, e a trilha fica vazia.
   */
  it('parceiro ja avisado pela varredura: tres papeis tocam Avisar, nenhum 202 diz enfileirado e a trilha fica vazia', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'TAKEAWAY',
        channelLink: { ...LINK, externalStatus: 'READY' },
      }),
      {
        readySignalJournal: [journalRow(ProviderCommandStatus.SUCCEEDED, 30)],
      },
    );
    const results = [];
    for (const sub of ['garcom-1', 'bar-1', 'gerente-1']) {
      results.push(await h.service.notifyReady({ ...USER, sub }, 'order-1'));
    }
    expect(results).toEqual([
      { enqueued: false, resent: false },
      { enqueued: false, resent: false },
      { enqueued: false, resent: false },
    ]);
    expect(h.commands).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('canal sem readyToPickup no parceiro (ex.: COUNTER): 409, nada enfileirado', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.SENT, channel: 'COUNTER' }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(h.commands).toHaveLength(0);
  });

  it('pedido ainda DRAFT nao avisa: aceite vem primeiro', async () => {
    const h = buildHarness(channelOrder({ channel: 'DELIVERY' }));
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(h.commands).toHaveLength(0);
  });

  it('pedido sem vinculo de canal: 404', async () => {
    const h = buildHarness(channelOrder({ channelLink: null }));
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  /**
   * A regra do agendado vale NO SERVIDOR: o gate da UI degrada aberto quando
   * a query de logistics falha, e "pronto" antes da janela e a mesma violacao
   * de homologacao que abrir a cozinha cedo.
   */
  it('agendado com preparo FUTURO: 409 e nada enfileirado', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.SENT,
        channel: 'TAKEAWAY',
        channelLink: {
          ...LINK,
          preparationStartAt: new Date(Date.now() + 60 * 60_000),
        },
      }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).rejects.toMatchObject({
      response: { code: 'CHANNEL_READY_BEFORE_PREPARATION' },
    });
    expect(h.commands).toHaveLength(0);
  });

  it('agendado cuja hora JA chegou, com a cozinha pronta, avisa normalmente', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'TAKEAWAY',
        channelLink: {
          ...LINK,
          preparationStartAt: new Date(Date.now() - 60_000),
        },
      }),
    );
    await expect(h.service.notifyReady(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
      resent: false,
    });
  });
});

describe('readyNotReadyMessage (a frase do 409 do aviso de pronto)', () => {
  it('uma praca, duas pracas e o artigo do parceiro', () => {
    expect(readyNotReadyMessage(['Cozinha'], 'o iFood')).toBe(
      'Falta Cozinha marcar pronto antes de avisar o iFood.',
    );
    expect(readyNotReadyMessage(['Cozinha', 'Bar'], 'a 99Food')).toBe(
      'Falta Cozinha e Bar marcar pronto antes de avisar a 99Food.',
    );
  });

  it('sem praca conhecida, a frase generica', () => {
    expect(readyNotReadyMessage([], 'o iFood')).toBe(
      'Falta uma praça marcar pronto antes de avisar o iFood.',
    );
  });

  it('acima do teto de 80 caracteres, a frase generica (cabe sempre)', () => {
    const long = readyNotReadyMessage(
      ['Cozinha quente', 'Bar de drinques', 'Confeitaria'],
      'a 99Food',
    );
    expect(long).toBe(
      'Falta uma praça marcar pronto antes de avisar a 99Food.',
    );
    expect(long.length).toBeLessThanOrEqual(READY_NOT_READY_MESSAGE_MAX);
  });
});

/**
 * `readySignalReady` (S7): a regra (a) do aviso de pronto, entregue a tela
 * pela logistica, para o "Avisar" nunca aparecer onde o servidor recusaria.
 */
describe('logistica: readySignalReady', () => {
  it.each<[string, OrderStatus, boolean]>([
    ['TAKEAWAY', OrderStatus.IN_PREPARATION, false],
    ['TAKEAWAY', OrderStatus.READY, true],
    ['DINE_IN', OrderStatus.READY, true],
    ['DELIVERY', OrderStatus.IN_PREPARATION, false],
    ['DELIVERY', OrderStatus.READY, true],
    ['COUNTER', OrderStatus.READY, false],
  ])('%s %s: %s', async (channel, status, ready) => {
    const h = buildHarness(channelOrder({ status, channel }));
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.readySignalReady).toBe(ready);
    // Na entrega e a mesma resposta do "Saiu para entrega".
    if (channel === 'DELIVERY') {
      expect(logistics.dispatchReady).toBe(ready);
    } else {
      expect(logistics.dispatchReady).toBe(false);
    }
  });
});

/**
 * "Saiu para entrega" (dispatch do modulo Order) — a porta MANUAL do passo que
 * a homologacao testa e que nao tinha chamador nenhum no `src`.
 *
 * Nao confundir com o `REPORT_DISPATCHED` da logistica reversa: aquele
 * (modulo Logistics, `goingToDestination`) alimenta o rastreio do cliente com o
 * movimento do nosso entregador e continua saindo pela varredura de logistica.
 */
/**
 * A-04 (auditoria Order, 22/08/2026): CONSUMER_CANCELLATION_REQUESTED sem
 * resposta. A loja precisa aceitar ou negar ANTES do prazo; sem isto o
 * parceiro decide sozinho e a loja e penalizada.
 */
describe('cancelamento pedido pelo CLIENTE (decideConsumerCancellation)', () => {
  const REQUESTED = {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: '2026-08-22T12:00:00.000Z',
    metadata: { CANCEL_REASON: 'Pedi errado', CANCEL_CODE: '902' },
  };
  const requestedOrder = (
    events: Array<Record<string, unknown>> = [REQUESTED],
    status: OrderStatus = OrderStatus.IN_PREPARATION,
  ) =>
    channelOrder({
      status,
      channel: 'DELIVERY',
      channelLink: {
        ...LINK,
        externalStatus: 'CONFIRMED',
        logisticsEvents: events,
      },
    });

  it('a logistica expoe o pedido PENDENTE com motivo/codigo e os botoes liberados', async () => {
    const h = buildHarness(requestedOrder());
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.consumerCancellation).toMatchObject({
      state: 'PENDING',
      requestedAt: REQUESTED.at,
      reason: 'Pedi errado',
      code: '902',
      expiresAt: null,
      canDecide: true,
    });
  });

  it('ACEITAR enfileira ACCEPT_CONSUMER_CANCELLATION com a intencao no payload e audita', async () => {
    const h = buildHarness(requestedOrder());

    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'ACCEPT'),
    ).resolves.toEqual({ enqueued: true, decision: 'ACCEPT' });

    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe('ACCEPT_CONSUMER_CANCELLATION');
    expect(h.commands[0].create.payload).toMatchObject({
      decision: 'ACCEPT',
      requestedBy: 'user-1',
      consumerRequestedAt: REQUESTED.at,
      consumerReason: 'Pedi errado',
      consumerCode: '902',
    });
    // O efeito LOCAL nao acontece aqui: quem cancela e o CAN do parceiro.
    expect(h.status()).toBe(OrderStatus.IN_PREPARATION);
    expect(h.audits[0].action).toBe(
      'channel_order.consumer_cancellation_accepted',
    );
    expect(h.emitted).toEqual([
      expect.objectContaining({
        event: 'order.updated',
        data: { orderId: 'order-1', reason: 'CONSUMER_CANCELLATION_DECIDED' },
      }),
    ]);
  });

  it('NEGAR enfileira DENY_CONSUMER_CANCELLATION', async () => {
    const h = buildHarness(requestedOrder());
    await h.service.decideConsumerCancellation(USER, 'order-1', 'DENY');
    expect(h.commands[0].create.type).toBe('DENY_CONSUMER_CANCELLATION');
    expect(h.audits[0].action).toBe(
      'channel_order.consumer_cancellation_denied',
    );
  });

  it('sem pedido do cliente na linha do tempo: 409 e nada enfileirado', async () => {
    const h = buildHarness(requestedOrder([]));
    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'ACCEPT'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_CONSUMER_CANCELLATION_NOT_REQUESTED' },
    });
    expect(h.commands).toHaveLength(0);
  });

  it('ja decidido (decisao no diario): 409 AQUI, antes de gastar a chamada para ouvir o 409 de la', async () => {
    const h = buildHarness(requestedOrder(), {
      consumerDecisions: [
        {
          id: 'cmd-1',
          type: 'DENY_CONSUMER_CANCELLATION',
          status: 'PENDING',
          createdAt: new Date('2026-08-22T12:01:00.000Z'),
          lastError: null,
          abandonReason: null,
        },
      ],
    });
    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'ACCEPT'),
    ).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_CONSUMER_CANCELLATION_ALREADY_DECIDED',
        state: 'DECISION_SENT',
      },
    });
    expect(h.commands).toHaveLength(0);
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.consumerCancellation).toMatchObject({
      state: 'DECISION_SENT',
      decision: 'DENY',
      canDecide: false,
    });
  });

  it('o parceiro ja publicou o desfecho (DENIED): 409 e o estado e DENIED', async () => {
    const h = buildHarness(
      requestedOrder([
        REQUESTED,
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-08-22T12:03:00.000Z',
        },
      ]),
    );
    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'DENY'),
    ).rejects.toMatchObject({
      response: { state: 'DENIED' },
    });
  });

  /**
   * H2-1 (16/11/2026): a 99Food reenvia o orderCancelApply com o MESMO
   * apply_id a cada 2 minutos. O lembrete de um pedido ja negado nao reabre
   * o card, e um pedido NOVO do cliente (apply_id novo) ganha uma resposta
   * de verdade: a chave do diario e por tipo e pedido, e sem o epoch a
   * segunda negativa respondia 202 sem gravar linha nem chamar a 99Food.
   */
  const APPLY = {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: '2026-11-16T15:38:08.000Z',
    metadata: { CANCEL_REASON: 'Cliente desistiu', CANCEL_CODE: '711195' },
  };
  const denySent = {
    id: 'cmd-deny-1',
    type: 'DENY_CONSUMER_CANCELLATION',
    status: 'SUCCEEDED',
    createdAt: new Date('2026-11-16T15:38:09.591Z'),
    lastError: null,
    abandonReason: null,
  };
  const consumerDenyKey = (attemptEpoch?: number) =>
    deriveCommandIdempotencyKey({
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'ext-1',
      type: DENY_CONSUMER_CANCELLATION_COMMAND,
      ...(attemptEpoch ? { attemptEpoch } : {}),
    });

  it('H2-1: o lembrete (mesmo apply_id) depois da negativa nao reabre: 409 e nada enfileirado', async () => {
    const h = buildHarness(
      requestedOrder([APPLY, { ...APPLY, at: '2026-11-16T15:38:14.000Z' }]),
      { consumerDecisions: [denySent] },
    );
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.consumerCancellation).toMatchObject({
      state: 'DECISION_SENT',
      decision: 'DENY',
      requestedAt: APPLY.at,
      canDecide: false,
    });
    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'DENY'),
    ).rejects.toMatchObject({
      response: {
        code: 'CHANNEL_CONSUMER_CANCELLATION_ALREADY_DECIDED',
        state: 'DECISION_SENT',
      },
    });
    expect(h.commands).toHaveLength(0);
  });

  it('H2-1: pedido NOVO (apply_id novo) depois da negativa: a nova negativa ganha chave nova no diario', async () => {
    const h = buildHarness(
      requestedOrder([
        APPLY,
        {
          ...APPLY,
          at: '2026-11-16T15:38:14.000Z',
          metadata: { ...APPLY.metadata, CANCEL_CODE: '711196' },
        },
      ]),
      { consumerDecisions: [denySent] },
    );
    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'DENY'),
    ).resolves.toEqual({ enqueued: true, decision: 'DENY' });
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe('DENY_CONSUMER_CANCELLATION');
    expect(h.commands[0].create.payload).toMatchObject({
      consumerCode: '711196',
      consumerRequestedAt: '2026-11-16T15:38:14.000Z',
    });
    const key = h.commands[0].create.idempotencyKey;
    expect(key === consumerDenyKey(1)).toBe(true);
    expect(key === consumerDenyKey()).toBe(false);
  });

  it('H2-1: a primeira resposta ao primeiro pedido segue com a chave de sempre (epoch 0)', async () => {
    const h = buildHarness(requestedOrder([APPLY]));
    await h.service.decideConsumerCancellation(USER, 'order-1', 'DENY');
    expect(h.commands[0].create.idempotencyKey === consumerDenyKey()).toBe(
      true,
    );
  });

  /**
   * H2-2 (16/11/2026), o iFood: o parceiro publicou o DENIED e o cliente
   * pediu DE NOVO (o iFood repete o codigo do motivo). Medido na conta de
   * teste: o segundo Negar respondia 202 sem linha nova, o iFood falso ouviu
   * um denyCancellation so e o pronto ficou HELD. A negativa nova ganha o
   * epoch 1, e dois aparelhos negando juntos guardam UMA linha, sem 500.
   */
  it('H2-2: iFood, segundo pedido depois do DENIED publicado: o Negar grava linha nova, e dois toques juntos guardam UMA', async () => {
    const h = buildHarness(
      requestedOrder([
        REQUESTED,
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-08-22T12:03:00.000Z',
        },
        { ...REQUESTED, at: '2026-08-22T12:10:00.000Z' },
      ]),
      {
        consumerDecisions: [
          {
            id: 'cmd-1',
            type: 'DENY_CONSUMER_CANCELLATION',
            status: 'SUCCEEDED',
            createdAt: new Date('2026-08-22T12:01:00.000Z'),
            lastError: null,
            abandonReason: null,
          },
        ],
      },
    );
    const results = await Promise.all([
      h.service.decideConsumerCancellation(USER, 'order-1', 'DENY'),
      h.service.decideConsumerCancellation(USER, 'order-1', 'DENY'),
    ]);
    expect(results).toEqual([
      { enqueued: true, decision: 'DENY' },
      { enqueued: true, decision: 'DENY' },
    ]);
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.idempotencyKey === consumerDenyKey(1)).toBe(
      true,
    );
    expect(h.commands[0].create.payload).toMatchObject({
      consumerRequestedAt: '2026-08-22T12:10:00.000Z',
      consumerCode: '902',
    });
  });

  it('pedido sem vinculo de canal: 404', async () => {
    const h = buildHarness(channelOrder({ channelLink: null }));
    await expect(
      h.service.decideConsumerCancellation(USER, 'order-1', 'ACCEPT'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('dispatch (saiu para entrega, frota propria)', () => {
  it('pedido de entrega PRONTO enfileira DISPATCH_ORDER com {deliveredBy: MERCHANT}', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.READY, channel: 'DELIVERY' }),
    );

    await expect(h.service.notifyDispatched(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
    });
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe(ProviderCommandType.DISPATCH_ORDER);
    expect(h.commands[0].create.payload).toEqual({ deliveredBy: 'MERCHANT' });
    expect(h.audits[0].action).toBe('channel_order.dispatched');
  });

  /**
   * O PEDIDO 6124 (Caserita, 14/11/2026): despachado no iFood ainda EM
   * PREPARO. O vinculo virou DISPATCHED, a comanda sumiu do passe e a Central
   * recusou a saida. A ordem e pronto, depois despacho — em todo status de
   * cozinha antes de PRONTO.
   */
  it.each([
    OrderStatus.SENT,
    OrderStatus.IN_PREPARATION,
    OrderStatus.PARTIALLY_READY,
  ])(
    'pedido %s (ainda na cozinha): 409 CHANNEL_DISPATCH_NOT_READY e nada enfileirado',
    async (status) => {
      const h = buildHarness(channelOrder({ status, channel: 'DELIVERY' }));
      await expect(
        h.service.notifyDispatched(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
      });
      expect(h.commands).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    },
  );

  it('entrega do PARCEIRO: 409 — quem despacha e ele', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'DELIVERY',
        channelLink: { ...LINK, deliveredBy: 'IFOOD' },
      }),
    );
    await expect(
      h.service.notifyDispatched(USER, 'order-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.commands).toHaveLength(0);
  });

  it('deliveredBy ausente conta como frota propria (o payload nem sempre traz)', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.READY, channel: 'DELIVERY' }),
    );
    await expect(h.service.notifyDispatched(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
    });
  });

  it('TAKEOUT nao despacha: usa o aviso de pronto', async () => {
    // PRONTO de proposito: com o pedido na cozinha, a recusa de "nao esta
    // pronto" encobriria a guarda de retirada e o teste passaria sem ela.
    const h = buildHarness(
      channelOrder({ status: OrderStatus.READY, channel: 'TAKEAWAY' }),
    );
    await expect(
      h.service.notifyDispatched(USER, 'order-1'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_DISPATCH_NOT_DELIVERY' },
    });
    expect(h.commands).toHaveLength(0);
  });

  /**
   * A COZINHA AINDA TEM ALGO A FAZER NESTE PEDIDO? (revisao de 15/11/2026).
   * A regra unica (`channelDispatchReady`) contra cada forma de pedido que
   * ainda nao esta PRONTO, nas duas pontas que a leem: a porta
   * (`notifyDispatched`) e a tela (`logistics().dispatchReady`).
   *
   * - 6124: pizza na praca e comanda EM PREPARO. Nao sai.
   * - Misto: a pizza ficou pronta e o servico sem praca segue SENT (nunca tem
   *   comanda). Pedido parado em PARTIALLY_READY pela regra antiga do
   *   recalculo, como os que ja estao assim no banco. Sai.
   * - Encalhado: item que nao e SERVICE, sem praca so porque a filial esta sem
   *   nenhuma ativa, sem comanda. A varredura abre a comanda quando a praca
   *   volta; despachado antes, a cozinha nunca receberia. Nao sai.
   * - So servico sem praca: nada passa pela cozinha. Sai.
   * - Cozinha no PDV externo: a conexao nao abre comanda aqui e nao ha
   *   comanda. Sai.
   * - Agendado: item na praca, comanda ainda nao nasceu. Nao sai.
   */
  const pizzaNaPraca = (status: OrderItemStatus): DispatchItemRow => ({
    status,
    kitchenStationId: 'station-kitchen',
    productType: ProductType.SIMPLE,
  });
  const servicoSemPraca: DispatchItemRow = {
    status: OrderItemStatus.SENT,
    kitchenStationId: null,
    productType: ProductType.SERVICE,
  };
  const dispatchCases: Array<{
    caso: string;
    status: OrderStatus;
    facts: NonNullable<Parameters<typeof buildHarness>[1]>['dispatchFacts'];
    ready: boolean;
  }> = [
    {
      caso: '6124: pizza na praca com a comanda em preparo',
      status: OrderStatus.IN_PREPARATION,
      facts: {
        tickets: [{ status: KitchenTicketStatus.IN_PREPARATION }],
        items: [pizzaNaPraca(OrderItemStatus.IN_PREPARATION)],
        policy: SOR_POLICY,
      },
      ready: false,
    },
    {
      caso: 'misto: pizza pronta e servico sem praca ainda SENT',
      status: OrderStatus.PARTIALLY_READY,
      facts: {
        tickets: [{ status: KitchenTicketStatus.READY }],
        items: [pizzaNaPraca(OrderItemStatus.READY), servicoSemPraca],
        policy: SOR_POLICY,
      },
      ready: true,
    },
    {
      caso: 'encalhado: item que nao e SERVICE sem praca e sem comanda',
      status: OrderStatus.SENT,
      facts: {
        tickets: [],
        items: [
          {
            status: OrderItemStatus.SENT,
            kitchenStationId: null,
            productType: ProductType.SIMPLE,
          },
          servicoSemPraca,
        ],
        policy: SOR_POLICY,
      },
      ready: false,
    },
    {
      caso: 'so servico sem praca: nada passa pela cozinha',
      status: OrderStatus.SENT,
      facts: { tickets: [], items: [servicoSemPraca], policy: SOR_POLICY },
      ready: true,
    },
    {
      caso: 'cozinha no PDV externo: a conexao nao abre comanda, nenhuma comanda',
      status: OrderStatus.SENT,
      facts: {
        tickets: [],
        items: [
          pizzaNaPraca(OrderItemStatus.SENT),
          pizzaNaPraca(OrderItemStatus.SENT),
        ],
        policy: { ...SOR_POLICY, ownsKitchenTickets: false },
      },
      ready: true,
    },
    {
      caso: 'agendado: item na praca e conexao que abre comanda, comanda ainda nao nasceu',
      status: OrderStatus.SENT,
      facts: {
        tickets: [],
        items: [pizzaNaPraca(OrderItemStatus.SENT)],
        policy: SOR_POLICY,
      },
      ready: false,
    },
    // As duas clausulas que so decidem sozinhas (revisao de 15/11/2026):
    // sem estes casos, tirar a trava da comanda em preparo ou o ramo da praca
    // passava em todos os testes.
    {
      caso: 'comanda ainda em preparo com os itens ja prontos (dado legado)',
      status: OrderStatus.IN_PREPARATION,
      facts: {
        tickets: [{ status: KitchenTicketStatus.IN_PREPARATION }],
        items: [pizzaNaPraca(OrderItemStatus.READY)],
        policy: SOR_POLICY,
      },
      ready: false,
    },
    {
      caso: 'servico COM praca por fazer, comanda ainda nao nasceu',
      status: OrderStatus.SENT,
      facts: {
        tickets: [],
        items: [
          {
            status: OrderItemStatus.SENT,
            kitchenStationId: 'station-kitchen',
            productType: ProductType.SERVICE,
          },
        ],
        policy: SOR_POLICY,
      },
      ready: false,
    },
  ];

  it.each(dispatchCases)(
    '$caso: a porta responde pela regra unica',
    async ({ status, facts, ready }) => {
      const h = buildHarness(channelOrder({ status, channel: 'DELIVERY' }), {
        dispatchFacts: facts,
      });
      if (ready) {
        await expect(
          h.service.notifyDispatched(USER, 'order-1'),
        ).resolves.toEqual({ enqueued: true });
        expect(h.commands).toHaveLength(1);
        expect(h.commands[0].create.type).toBe(
          ProviderCommandType.DISPATCH_ORDER,
        );
      } else {
        await expect(
          h.service.notifyDispatched(USER, 'order-1'),
        ).rejects.toMatchObject({
          response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
        });
        expect(h.commands).toHaveLength(0);
        expect(h.audits).toHaveLength(0);
      }
    },
  );

  it.each(dispatchCases)(
    '$caso: a tela le a mesma resposta (dispatchReady)',
    async ({ status, facts, ready }) => {
      const h = buildHarness(channelOrder({ status, channel: 'DELIVERY' }), {
        dispatchFacts: facts,
      });
      const logistics = await h.service.logistics(USER, 'order-1');
      expect(logistics.dispatchReady).toBe(ready);
    },
  );

  it('toda leitura da regra leva o tenant, a filial e o pedido', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.SENT, channel: 'DELIVERY' }),
      {
        dispatchFacts: {
          tickets: [],
          items: [pizzaNaPraca(OrderItemStatus.SENT)],
          policy: SOR_POLICY,
        },
      },
    );
    await expect(
      h.service.notifyDispatched(USER, 'order-1'),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
    });
    const counts = [
      ...h.prisma.kitchenTicket.count.mock.calls,
      ...h.prisma.orderItem.count.mock.calls,
    ] as unknown as Array<[{ where: Record<string, unknown> }]>;
    // Comandas em preparo, itens por fazer e comandas de qualquer status.
    expect(counts).toHaveLength(3);
    for (const [{ where }] of counts) {
      expect(where).toMatchObject(DISPATCH_SCOPE);
    }
    expect(h.prisma.integrationAuthorityPolicy.findUnique).toHaveBeenCalledWith(
      {
        where: {
          connectionId_entityType: {
            connectionId: 'conn-1',
            entityType: 'ORDER',
          },
          tenantId: 'tenant-1',
        },
      },
    );
  });

  it('pedido ainda DRAFT nao despacha: aceite vem primeiro', async () => {
    const h = buildHarness(channelOrder({ channel: 'DELIVERY' }));
    await expect(
      h.service.notifyDispatched(USER, 'order-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.commands).toHaveLength(0);
  });

  it('pedido sem vinculo de canal: 404', async () => {
    const h = buildHarness(channelOrder({ channelLink: null }));
    await expect(
      h.service.notifyDispatched(USER, 'order-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('agendado com preparo FUTURO: 409 e nada enfileirado', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'DELIVERY',
        channelLink: {
          ...LINK,
          preparationStartAt: new Date(Date.now() + 60 * 60_000),
        },
      }),
    );
    await expect(
      h.service.notifyDispatched(USER, 'order-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.commands).toHaveLength(0);
  });

  /**
   * O PEDIDO 6374 (homologacao do iFood, 11/09/2026): a cozinha tocou
   * "Entregue ao salao" e o pedido virou DELIVERED aqui sem despacho nenhum. O
   * servidor sempre aceitou despachar esse pedido — quem escondia o botao era
   * a tela. Esta trava garante que a volta do botao encontra o servidor
   * aceitando.
   */
  it('pedido DELIVERED aqui, sem despacho, ainda enfileira DISPATCH_ORDER', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.DELIVERED,
        channel: 'DELIVERY',
        channelLink: { ...LINK, externalStatus: 'CONFIRMED' },
      }),
    );

    await expect(h.service.notifyDispatched(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
    });
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe(ProviderCommandType.DISPATCH_ORDER);
  });

  /**
   * A outra metade da volta do botao. Com a tela aceitando pedido DELIVERED,
   * um vinculo que o PARCEIRO ja encerrou (CON/CAN) nao pode receber despacho:
   * seria um comando para pedido concluido, e o erro do parceiro entra na
   * metrica de uso indevido.
   */
  it.each(['CONCLUDED', 'CON', 'CANCELLED', 'CAN'])(
    'o parceiro ja publicou %s: 409 CHANNEL_DISPATCH_ALREADY_CONCLUDED e nada enfileirado',
    async (externalStatus) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.DELIVERED,
          channel: 'DELIVERY',
          channelLink: { ...LINK, externalStatus },
        }),
      );

      await expect(
        h.service.notifyDispatched(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_DISPATCH_ALREADY_CONCLUDED' },
      });
      expect(h.commands).toHaveLength(0);
    },
  );

  /**
   * TRAVA 3 NO DESPACHO (H2-5 da conta de teste local, 16/11/2026): com o
   * pedido de cancelamento do cliente aberto, o despacho respondia 202 e a
   * 99Food falsa recebia o /order/ready (que na 99Food e a saida) com o
   * cancelamento PENDING; o iFood falso recebia o dispatch com o CCR aberto.
   * Nada avisa o parceiro com cancelamento aberto: responder antes.
   */
  const dispatchRequested = {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: '2026-11-16T13:10:00.000Z',
  };

  it.each([OrderOrigin.IFOOD, OrderOrigin.NINETYNINE_FOOD])(
    '%s: o cliente pediu cancelamento: 409 CHANNEL_DISPATCH_CANCEL_PENDING, nada no diario',
    async (origin) => {
      const h = buildHarness(
        channelOrder({
          status: OrderStatus.READY,
          channel: 'DELIVERY',
          origin,
          channelLink: {
            ...LINK,
            externalStatus: 'CONFIRMED',
            logisticsEvents: [dispatchRequested],
          },
        }),
      );
      await expect(
        h.service.notifyDispatched(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: {
          code: 'CHANNEL_DISPATCH_CANCEL_PENDING',
          message: 'Há pedido de cancelamento: responda antes de despachar.',
        },
      });
      expect(h.commands).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    },
  );

  it.each([ProviderCommandStatus.PENDING, ProviderCommandStatus.IN_FLIGHT])(
    'nosso REQUEST_CANCELLATION %s: 409 CHANNEL_DISPATCH_CANCEL_PENDING',
    async (status) => {
      const h = buildHarness(
        channelOrder({ status: OrderStatus.READY, channel: 'DELIVERY' }),
        {
          readySignalJournal: [
            {
              id: 'cmd-cancelamento',
              type: ProviderCommandType.REQUEST_CANCELLATION,
              status,
              createdAt: new Date('2026-11-16T13:10:00.000Z'),
              lastError: null,
              abandonReason: null,
            },
          ],
        },
      );
      await expect(
        h.service.notifyDispatched(USER, 'order-1'),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_DISPATCH_CANCEL_PENDING' },
      });
      expect(h.commands).toHaveLength(0);
    },
  );

  it('o pedido do cliente NEGADO pelo parceiro solta o despacho', async () => {
    const h = buildHarness(
      channelOrder({
        status: OrderStatus.READY,
        channel: 'DELIVERY',
        channelLink: {
          ...LINK,
          externalStatus: 'CONFIRMED',
          logisticsEvents: [
            dispatchRequested,
            {
              fullCode: 'CONSUMER_CANCELLATION_DENIED',
              at: '2026-11-16T13:12:00.000Z',
            },
          ],
        },
      }),
    );
    await expect(h.service.notifyDispatched(USER, 'order-1')).resolves.toEqual({
      enqueued: true,
    });
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe(ProviderCommandType.DISPATCH_ORDER);
  });
});

describe('fila de aceite (listAwaiting) com agendamento', () => {
  it('devolve orderTiming/scheduledTo do vinculo no NIVEL RAIZ — o chip AGENDADO le daqui', async () => {
    const h = buildHarness(null);
    const scheduledTo = new Date('2026-08-01T19:30:00.000Z');
    const preparationStartAt = new Date('2026-08-01T19:10:00.000Z');
    h.prisma.order.findMany.mockResolvedValue([
      {
        id: 'order-1',
        code: 'P-1',
        createdAt: new Date(),
        items: [],
        channelLink: {
          orderTiming: 'SCHEDULED',
          scheduledTo,
          preparationStartAt,
        },
      },
      // Link publico: sem vinculo — ausencia NUNCA vira chip.
      {
        id: 'order-2',
        code: 'P-2',
        createdAt: new Date(),
        items: [],
        channelLink: null,
      },
    ]);

    const rows = await h.service.listAwaiting(USER);

    expect(rows[0]).toMatchObject({
      id: 'order-1',
      orderTiming: 'SCHEDULED',
      scheduledTo,
      preparationStartAt,
      // Relogio do parceiro (A-06): ausente no vinculo = null, nunca o local.
      partnerCreatedAt: null,
    });
    // O objeto de vinculo NAO vaza cru — a fila consome o shape achatado.
    expect((rows[0] as Record<string, unknown>).channelLink).toBeUndefined();
    expect(rows[1]).toMatchObject({
      orderTiming: null,
      scheduledTo: null,
      partnerCreatedAt: null,
    });
    // E o select PEDE o vinculo: select do Prisma e excludente — sem esta
    // linha a resposta nunca carregaria os campos e o chip seria codigo morto.
    const select = h.prisma.order.findMany.mock.calls[0][0].select;
    expect(select.channelLink.select).toMatchObject({
      orderTiming: true,
      scheduledTo: true,
      preparationStartAt: true,
      partnerCreatedAt: true,
      // Exibicao obrigatoria na chamada de aceite (localizador, coleta,
      // bandeira/troco, cupom, CPF) — mesma leitura, sem consulta extra.
      pickupCode: true,
      customerPhoneLocalizer: true,
      customerDocument: true,
      paymentContext: true,
      benefits: true,
    });
  });

  it('achata no nivel raiz as observacoes da ENTREGA (da nota) e os campos de exibicao obrigatoria do vinculo', async () => {
    const h = buildHarness(null);
    h.prisma.order.findMany.mockResolvedValue([
      {
        id: 'order-1',
        code: '3683',
        createdAt: new Date(),
        fulfillmentNote:
          'Entrega: Rua A, 1\nObs.: Deixar na portaria\nNão tocar a campainha\nPago no aplicativo — NAO cobrar na entrega.',
        items: [],
        channelLink: {
          orderTiming: 'IMMEDIATE',
          scheduledTo: null,
          preparationStartAt: null,
          partnerCreatedAt: new Date('2026-08-22T11:59:30.000Z'),
          pickupCode: '9876',
          customerPhoneLocalizer: '12345678',
          customerDocument: '12345678901',
          paymentContext: {
            methods: [
              {
                method: 'CASH',
                brand: null,
                prepaid: false,
                changeForCents: 5000,
              },
            ],
          },
          benefits: [{ valueCents: 500, sponsor: 'IFOOD', description: null }],
        },
      },
      {
        id: 'order-2',
        code: 'P-2',
        createdAt: new Date(),
        fulfillmentNote: null,
        items: [],
        channelLink: null,
      },
    ]);

    const rows = await h.service.listAwaiting(USER);

    expect(rows[0]).toMatchObject({
      // Multilinha preservada: a observacao do cliente nao e cortada no \n.
      deliveryObservations: 'Deixar na portaria\nNão tocar a campainha',
      // Relogio do parceiro no NIVEL RAIZ: o cronometro da chamada le daqui.
      partnerCreatedAt: new Date('2026-08-22T11:59:30.000Z'),
      pickupCode: '9876',
      customerPhoneLocalizer: '12345678',
      customerDocument: '12345678901',
      payment: {
        methods: [
          { method: 'CASH', brand: null, prepaid: false, changeForCents: 5000 },
        ],
      },
      benefits: [{ valueCents: 500, sponsor: 'IFOOD', description: null }],
    });
    expect(rows[1]).toMatchObject({
      deliveryObservations: null,
      pickupCode: null,
      customerPhoneLocalizer: null,
      customerDocument: null,
      payment: null,
      benefits: null,
    });
  });
});

describe('matriz de autoridade e a COMANDA no aceite', () => {
  const noTicketsLink = {
    ...LINK,
    connection: {
      authorityPolicies: [{ ...SOR_POLICY, ownsKitchenTickets: false }],
    },
  };

  it('accept humano NAO abre comanda quando a matriz nega ownsKitchenTickets', async () => {
    const h = buildHarness(channelOrder({ channelLink: noTicketsLink }));

    await h.service.accept(USER, 'order-1');

    expect(h.status()).toBe(OrderStatus.SENT);
    // A comanda e do PDV externo: abrir aqui produziria em DOBRO — exatamente
    // o que a matriz existe para impedir (writeChannelOrder e o tick ja
    // gateiam; o aceite era a unica porta sem o gate).
    expect(h.kitchenTickets).toHaveLength(0);
  });

  it('acceptFromPartner respeita o mesmo gate de comanda', async () => {
    const h = buildHarness(channelOrder({ channelLink: noTicketsLink }));

    await h.service.acceptFromPartner({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      orderId: 'order-1',
    });

    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.kitchenTickets).toHaveLength(0);
  });
});

describe('disputas vencidas na listagem', () => {
  it('listDisputes marca EXPIRED as vencidas ANTES de listar — badge nunca conta prazo morto', async () => {
    const h = buildHarness(channelOrder());

    await h.service.listDisputes(USER);

    expect(h.disputeUpdates).toHaveLength(1);
    expect(h.disputeUpdates[0].where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: 'OPEN',
    });
    expect(h.disputeUpdates[0].where.expiresAt).toEqual({
      lte: expect.any(Date) as unknown,
    });
    expect(h.disputeUpdates[0].data).toEqual({ status: 'EXPIRED' });
    expect(h.prisma.channelOrderDispute.findMany).toHaveBeenCalled();
  });
});

describe('recusa quando o adapter NAO suporta REQUEST_CANCELLATION', () => {
  it('a intencao nasce ABANDONED com motivo — nunca um PENDING que nenhum drain elege', async () => {
    const h = buildHarness(channelOrder(), {
      // Adapter CONHECIDO sem o comando: o drain filtra por suportados e a
      // linha PENDING ficaria invisivel para sempre, com o pedido VIVO la.
      adapter: { supportedCommands: ['ACCEPT_ORDER'] },
    });

    await h.service.reject(USER, 'order-1', 'Sem ingrediente');

    expect(h.status()).toBe(OrderStatus.CANCELLED);
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.status).toBe('ABANDONED');
    expect(h.commands[0].create.abandonReason).toContain(
      'REQUEST_CANCELLATION',
    );
  });
});
/**
 * AUTO-ACEITE (onda 2): o que Saipos/Anota AI fazem e o que evita o
 * cancelamento automatico com penalidade do iFood aos 8 minutos.
 *
 * O contrato inteiro cabe em tres frases: MESMO pipeline do aceite humano,
 * ACCEPT_ORDER volta ao parceiro (ao contrario do CFM, aqui quem decidiu fomos
 * nos) e conflito e SILENCIOSO (null, nunca excecao) — o hook pos-commit do
 * sync reentrega, e um automatismo que grita a cada corrida com o humano seria
 * um alarme falso por pedido.
 */
describe('acceptAutomatic (aceite automatico da conexao)', () => {
  const SCOPE = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    orderId: 'order-1',
  };

  const autoLink = (
    overrides: Partial<TestChannelLink> = {},
  ): TestChannelLink => ({
    ...LINK,
    connection: {
      ...LINK.connection,
      config: { merchantId: 'merchant-1', autoAcceptOrders: true },
    },
    ...overrides,
  });

  it('confirma sozinho pelo pipeline do aceite humano E devolve ACCEPT_ORDER', async () => {
    const h = buildHarness(channelOrder({ channelLink: autoLink() }));

    const promoted = await h.service.acceptAutomatic(SCOPE);

    expect(promoted).not.toBeNull();
    expect(h.status()).toBe(OrderStatus.SENT);
    // Pipeline identico: comanda por estacao, como no aceite humano.
    expect(h.kitchenTickets).toHaveLength(2);
    // A DIFERENCA para o acceptFromPartner: o parceiro ainda espera a
    // confirmacao, entao o comando VOLTA.
    expect(h.commands).toHaveLength(1);
    expect(h.commands[0].create.type).toBe(ProviderCommandType.ACCEPT_ORDER);
  });

  it('grava o pedido ANTES de enfileirar a confirmacao ao parceiro', async () => {
    const h = buildHarness(channelOrder({ channelLink: autoLink() }));
    const sequence: string[] = [];
    h.tx.order.updateMany.mockImplementation(() => {
      sequence.push('grava');
      return Promise.resolve({ count: 1 });
    });
    h.tx.providerCommandJournal.createMany.mockImplementation(() => {
      sequence.push('confirma-no-parceiro');
      return Promise.resolve({ count: 1 });
    });

    await h.service.acceptAutomatic(SCOPE);

    expect(sequence).toEqual(['grava', 'confirma-no-parceiro']);
  });

  it('sem o toggle na config da conexao NAO faz nada (gate revalidado aqui dentro)', async () => {
    const h = buildHarness(channelOrder());

    await expect(h.service.acceptAutomatic(SCOPE)).resolves.toBeNull();
    // O hook do sync ja checou a config, mas entre a materializacao e esta
    // chamada o dono pode ter desligado o toggle: quem manda e a config do
    // pedido, nao o parametro de quem chamou.
    expect(h.status()).toBe(OrderStatus.DRAFT);
    expect(h.commands).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('toggle truthy que nao e booleano tambem NAO liga', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: autoLink({
          connection: {
            ...LINK.connection,
            config: { autoAcceptOrders: 'true' },
          },
        }),
      }),
    );

    // Config e Json livre: aceitar "true"/1 seria generosidade no lugar
    // errado — o efeito e confirmar pedido com cliente do outro lado.
    await expect(h.service.acceptAutomatic(SCOPE)).resolves.toBeNull();
    expect(h.status()).toBe(OrderStatus.DRAFT);
  });

  it('pedido ja revisado: conflito idempotente SILENCIOSO (null, sem excecao)', async () => {
    const h = buildHarness(
      channelOrder({ status: OrderStatus.SENT, channelLink: autoLink() }),
    );

    await expect(h.service.acceptAutomatic(SCOPE)).resolves.toBeNull();
    expect(h.kitchenTickets).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('corrida com o aceite humano: updateMany sem linha => desiste sem erro', async () => {
    const h = buildHarness(channelOrder({ channelLink: autoLink() }));
    h.tx.order.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(h.service.acceptAutomatic(SCOPE)).resolves.toBeNull();
    // Nada de comanda duplicada, estoque baixado duas vezes ou ACCEPT_ORDER
    // repetido: o humano venceu e o resultado final e o mesmo pedido aceito.
    expect(h.kitchenTickets).toHaveLength(0);
    expect(h.commands).toHaveLength(0);
    expect(h.stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    expect(h.audits).toHaveLength(0);
  });

  it('audita como AUTO_ACCEPT com userId null', async () => {
    const h = buildHarness(channelOrder({ channelLink: autoLink() }));
    await h.service.acceptAutomatic(SCOPE);
    expect(h.audits[0]).toMatchObject({
      action: 'channel_order.accepted_automatically',
      // Atribuir a uma pessoa faria a auditoria apontar quem nunca viu este
      // pedido.
      userId: null,
      after: expect.objectContaining({ actor: 'AUTO_ACCEPT' }) as unknown,
    });
  });

  it('baixa estoque com o MESMO gate de autoridade, sob o ator sintetico', async () => {
    const h = buildHarness(channelOrder({ channelLink: autoLink() }));
    await h.service.acceptAutomatic(SCOPE);
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledTimes(1);
    const [, actor] = h.stock.consumeOrderItemsAtTiming.mock.calls[0];
    expect(actor).toMatchObject({
      sub: 'AUTO_ACCEPT',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
  });

  it('agendado: confirma no parceiro SEM abrir a cozinha antes da hora', async () => {
    const futuro = new Date(Date.now() + 60 * 60_000);
    const h = buildHarness(
      channelOrder({
        channelLink: autoLink({
          orderTiming: 'SCHEDULED',
          scheduledTo: new Date(futuro.getTime() + 40 * 60_000),
          preparationStartAt: futuro,
        }),
      }),
    );

    await h.service.acceptAutomatic(SCOPE);

    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.kitchenTickets).toHaveLength(0);
    expect(h.audits[0].after.kitchenDeferredTo).toBe(futuro.toISOString());
    // Confirmar cedo e correto; preparar cedo nao.
    expect(h.commands[0].create.type).toBe(ProviderCommandType.ACCEPT_ORDER);
  });

  it('agendado SEM preparationStartAt no payload nao vira preparo imediato', async () => {
    // `preparationStartDateTime` e opcional no payload do iFood. Como
    // `preparationStartsInFuture(null)` significa "pedido imediato", o
    // automatismo mandava a cozinha produzir HOJE — e baixava o estoque — um
    // pedido prometido para amanha as 20h, sem ninguem no circuito para ver.
    const amanha = new Date(Date.now() + 26 * 60 * 60_000);
    const h = buildHarness(
      channelOrder({
        channelLink: autoLink({
          orderTiming: 'SCHEDULED',
          scheduledTo: amanha,
          preparationStartAt: null,
        }),
      }),
    );

    await h.service.acceptAutomatic(SCOPE);

    expect(h.status()).toBe(OrderStatus.SENT);
    expect(h.kitchenTickets).toHaveLength(0);
    // A hora DERIVADA e gravada no vinculo: o tick dos agendados so elege
    // vinculo com `preparationStartAt` preenchido — adiar sem gravar deixaria
    // o pedido sem comanda para sempre, que e pior que produzir cedo.
    expect(h.linkUpdates).toHaveLength(1);
    expect(h.linkUpdates[0]).toMatchObject({
      where: { orderId: 'order-1', tenantId: 'tenant-1' },
      data: { preparationStartAt: amanha },
    });
    expect(h.audits[0].after).toMatchObject({
      kitchenDeferredTo: amanha.toISOString(),
      kitchenDeferSource: 'SCHEDULED_WINDOW',
    });
    // O estoque tambem nao pode baixar hoje pelo prato de amanha.
    expect(h.stock.consumeOrderItemsAtTiming).toHaveBeenCalledTimes(1);
  });

  it('agendado com a janela JA vencida produz na hora (e nao grava hora nenhuma)', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: autoLink({
          orderTiming: 'SCHEDULED',
          scheduledTo: new Date(Date.now() - 60_000),
          preparationStartAt: null,
        }),
      }),
    );

    await h.service.acceptAutomatic(SCOPE);

    // Segurar a comanda de um agendado cuja hora ja passou so atrasaria mais.
    expect(h.kitchenTickets).toHaveLength(2);
    expect(h.linkUpdates).toHaveLength(0);
  });

  it('IMMEDIATE com scheduledTo futuro continua imediato', async () => {
    const h = buildHarness(
      channelOrder({
        channelLink: autoLink({
          orderTiming: 'IMMEDIATE',
          scheduledTo: new Date(Date.now() + 60 * 60_000),
          preparationStartAt: null,
        }),
      }),
    );
    await h.service.acceptAutomatic(SCOPE);
    expect(h.kitchenTickets).toHaveLength(2);
  });

  it('pedido interno e pedido sem vinculo ficam de fora', async () => {
    const interno = buildHarness(
      channelOrder({ origin: OrderOrigin.INTERNAL, channelLink: autoLink() }),
    );
    await expect(interno.service.acceptAutomatic(SCOPE)).resolves.toBeNull();

    // Sem vinculo nao ha parceiro esperando confirmacao — nem config de onde
    // ler o mandato.
    const semVinculo = buildHarness(channelOrder({ channelLink: null }));
    await expect(semVinculo.service.acceptAutomatic(SCOPE)).resolves.toBeNull();
    expect(semVinculo.status()).toBe(OrderStatus.DRAFT);
  });

  it('pedido inexistente: null, sem excecao', async () => {
    const h = buildHarness(null);
    await expect(h.service.acceptAutomatic(SCOPE)).resolves.toBeNull();
  });

  it('emite order.sent e le o pedido dentro do escopo do tenant e da filial', async () => {
    const h = buildHarness(channelOrder({ channelLink: autoLink() }));
    await h.service.acceptAutomatic(SCOPE);
    expect(h.emitted).toEqual([
      {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        event: 'order.sent',
        data: { orderId: 'order-1' },
      },
    ]);
    expect(h.prisma.order.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenantId: 'tenant-1', branchId: 'branch-1' },
      }),
    );
  });

  it('usa a MESMA chave de idempotencia do aceite humano', async () => {
    const humano = buildHarness(channelOrder({ channelLink: autoLink() }));
    await humano.service.accept(USER, 'order-1');
    const automatico = buildHarness(channelOrder({ channelLink: autoLink() }));
    await automatico.service.acceptAutomatic(SCOPE);

    // Se as chaves divergissem, humano e automatismo enfileirariam DOIS
    // ACCEPT_ORDER para o mesmo pedido quando corressem juntos.
    expect(automatico.commands[0].create.idempotencyKey).toBe(
      humano.commands[0].create.idempotencyKey,
    );
    expect(automatico.commands[0].skipDuplicates).toBe(true);
  });
});

describe('autoAcceptEnabled (leitura do toggle da conexao)', () => {
  it('somente o booleano true liga o automatismo', () => {
    expect(autoAcceptEnabled({ autoAcceptOrders: true })).toBe(true);
    expect(autoAcceptEnabled({ autoAcceptOrders: false })).toBe(false);
    expect(autoAcceptEnabled({ autoAcceptOrders: 'true' })).toBe(false);
    expect(autoAcceptEnabled({ autoAcceptOrders: 1 })).toBe(false);
    expect(autoAcceptEnabled({ merchantId: 'merchant-1' })).toBe(false);
    expect(autoAcceptEnabled(null)).toBe(false);
    expect(autoAcceptEnabled([{ autoAcceptOrders: true }] as never)).toBe(
      false,
    );
  });
});

/**
 * ESTADO HONESTO DO CANCELAMENTO (auditoria de 22/08/2026, P1).
 *
 * `cancelAccepted` cancela aqui na hora e o veredito do parceiro chega depois.
 * A logistica do pedido expoe `cancellation` (solicitado / cancelado pelo
 * parceiro / recusado / nao confirmado) e a linha do tempo ganha os eventos
 * sinteticos; o "Reabrir pedido" devolve o estado guardado no payload — e so
 * quando o parceiro NAO cancelou.
 */
describe('estado do cancelamento na logistica e "Reabrir pedido" (reopen)', () => {
  const PREVIOUS = {
    orderStatus: OrderStatus.IN_PREPARATION,
    items: [
      { id: 'item-1', status: 'SENT' },
      { id: 'item-2', status: 'CANCELLED' },
    ],
    tickets: [{ id: 'ticket-1', status: 'IN_PREPARATION' }],
    delivery: { id: 'delivery-9', status: 'ASSIGNED' },
  };
  const command = (
    overrides: Partial<CancellationCommandRow> = {},
  ): CancellationCommandRow => ({
    id: 'cmd-1',
    status: 'PENDING',
    payload: {
      code: '501',
      description: 'Acabou o item',
      orderId: 'order-1',
      requestedBy: 'user-1',
      requestedAt: '2026-08-22T12:00:00.000Z',
      previousState: PREVIOUS,
    },
    createdAt: new Date('2026-08-22T12:00:00.000Z'),
    lastError: null,
    lastErrorAt: null,
    respondedAt: null,
    abandonReason: null,
    ...overrides,
  });
  const cancelledOrder = (link: Partial<TestChannelLink> = {}) =>
    channelOrder({
      status: OrderStatus.CANCELLED,
      channelLink: { ...LINK, ...link },
    });

  it('REQUEST_CANCELLATION pendente: "solicitado", com quem pediu e motivo, e evento sintetico na timeline', async () => {
    const h = buildHarness(cancelledOrder({ logisticsEvents: [] }), {
      cancellationCommands: [command()],
    });

    const logistics = await h.service.logistics(USER, 'order-1');

    expect(logistics.cancellation).toMatchObject({
      state: 'REQUESTED',
      commandStatus: 'PENDING',
      requestedBy: 'user-1',
      requestedByName: 'Maria Operadora',
      reason: 'Acabou o item',
      cancellationCode: '501',
      canReopen: false,
    });
    expect(logistics.timeline).toEqual([
      { fullCode: 'CANCELLATION_REQUESTED', at: '2026-08-22T12:00:00.000Z' },
    ]);
  });

  it('CAN no vinculo vence tudo: "cancelado pelo parceiro" e nada de reabrir', async () => {
    const h = buildHarness(cancelledOrder({ externalStatus: 'CANCELLED' }), {
      cancellationCommands: [command({ status: 'REJECTED' })],
    });
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.cancellation?.state).toBe('CANCELLED_BY_PARTNER');
    expect(logistics.cancellation?.canReopen).toBe(false);
    await expect(h.service.reopen(USER, 'order-1')).rejects.toMatchObject({
      response: { code: 'CHANNEL_REOPEN_PARTNER_CANCELLED' },
    });
    expect(h.updates).toHaveLength(0);
  });

  it('REJECTED (4xx): "recusado" com o motivo do parceiro, evento sintetico de recusa e reabrir liberado', async () => {
    const h = buildHarness(cancelledOrder({ logisticsEvents: [] }), {
      cancellationCommands: [
        command({
          status: 'REJECTED',
          lastError: 'HTTP 400: cancellation window expired',
          lastErrorAt: new Date('2026-08-22T12:00:05.000Z'),
        }),
      ],
    });
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.cancellation).toMatchObject({
      state: 'REFUSED_BY_PARTNER',
      partnerReason: 'HTTP 400: cancellation window expired',
      canReopen: true,
    });
    expect(logistics.timeline.map((event) => event.fullCode)).toEqual([
      'CANCELLATION_REQUESTED',
      'CANCELLATION_REQUEST_FAILED',
    ]);
  });

  it('FAILED (efeito desconhecido) e "nao confirmado", nao "recusado" — e tambem reabre', async () => {
    const h = buildHarness(cancelledOrder(), {
      cancellationCommands: [
        command({ status: 'FAILED', lastError: 'socket hang up' }),
      ],
    });
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.cancellation).toMatchObject({
      state: 'UNCONFIRMED_BY_PARTNER',
      partnerReason: 'socket hang up',
      canReopen: true,
    });
  });

  it('202 aceito e CANCELLATION_REQUEST_FAILED do parceiro depois: recusado, sem duplicar o evento', async () => {
    const h = buildHarness(
      cancelledOrder({
        logisticsEvents: [
          {
            fullCode: 'CANCELLATION_REQUEST_FAILED',
            at: '2026-08-22T12:03:00.000Z',
          },
        ],
      }),
      { cancellationCommands: [command({ status: 'SUCCEEDED' })] },
    );
    const logistics = await h.service.logistics(USER, 'order-1');
    expect(logistics.cancellation?.state).toBe('REFUSED_BY_PARTNER');
    expect(logistics.cancellation?.canReopen).toBe(true);
    expect(
      logistics.timeline.filter(
        (event) => event.fullCode === 'CANCELLATION_REQUEST_FAILED',
      ),
    ).toHaveLength(1);
  });

  it('pedido vivo ou cancelado sem diario: sem bloco de cancelamento', async () => {
    const alive = buildHarness(channelOrder({ status: OrderStatus.SENT }), {
      cancellationCommands: [command()],
    });
    expect(
      (await alive.service.logistics(USER, 'order-1')).cancellation,
    ).toBeNull();
    const local = buildHarness(cancelledOrder());
    expect(
      (await local.service.logistics(USER, 'order-1')).cancellation,
    ).toBeNull();
  });

  it('reopen devolve pedido, itens, comandas e corrida ao estado anterior, abandona a linha e fecha a pendencia', async () => {
    const h = buildHarness(cancelledOrder(), {
      cancellationCommands: [
        command({ status: 'REJECTED', lastError: 'HTTP 400' }),
      ],
    });

    const result = await h.service.reopen(USER, 'order-1');

    expect(result).toMatchObject({
      id: 'order-1',
      status: OrderStatus.IN_PREPARATION,
    });
    expect(h.status()).toBe(OrderStatus.IN_PREPARATION);
    // CAS: so sai de CANCELLED.
    expect(h.updates[0].where.status).toBe(OrderStatus.CANCELLED);
    expect(h.updates[0].data).toMatchObject({
      status: OrderStatus.IN_PREPARATION,
      cancelledAt: null,
    });
    // Itens: o que era SENT volta a SENT; o que JA era CANCELLED fica.
    expect(h.itemUpdates).toHaveLength(1);
    expect(h.itemUpdates[0].where).toMatchObject({
      id: 'item-1',
      tenantId: 'tenant-1',
      status: 'CANCELLED',
    });
    expect(h.itemUpdates[0].data.status).toBe('SENT');
    expect(h.ticketUpdates).toHaveLength(1);
    expect(h.ticketUpdates[0].data.status).toBe('IN_PREPARATION');
    // Corrida volta a PENDING sem entregador: re-atribuir e da Central.
    expect(h.deliveryUpdates).toHaveLength(1);
    expect(h.deliveryUpdates[0].data).toMatchObject({
      status: 'PENDING',
      courierId: null,
    });
    // Diario: a linha recusada vira ABANDONED com motivo humano.
    expect(h.journalUpdates).toHaveLength(1);
    expect(h.journalUpdates[0].data.status).toBe('ABANDONED');
    expect(h.journalUpdates[0].data.abandonReason).toMatch(/reaberto/i);
    // Pendencia do alerta resolvida.
    expect(h.issueUpdates).toHaveLength(1);
    expect(h.issueUpdates[0].where).toMatchObject({
      tenantId: 'tenant-1',
      issueType: 'CANCELLATION_REFUSED_BY_PARTNER',
      externalId: 'ext-1',
    });
    expect(h.issueUpdates[0].data.status).toBe('RESOLVED');
    // Auditoria e tempo real.
    expect(h.audits[0].action).toBe('channel_order.reopened');
    expect(h.audits[0].after).toMatchObject({
      status: OrderStatus.IN_PREPARATION,
      partnerReason: 'HTTP 400',
      itemsRestored: 1,
      ticketsRestored: 1,
      deliveryRestored: true,
    });
    expect(h.emitted).toContainEqual(
      expect.objectContaining({ event: 'order.updated' }),
    );
  });

  it('reopen recusa pedido vivo, cancelamento ainda pendente e payload sem estado anterior', async () => {
    const alive = buildHarness(channelOrder({ status: OrderStatus.SENT }));
    await expect(alive.service.reopen(USER, 'order-1')).rejects.toMatchObject({
      response: { code: 'CHANNEL_REOPEN_NOT_CANCELLED' },
    });

    const pending = buildHarness(cancelledOrder(), {
      cancellationCommands: [command()],
    });
    await expect(pending.service.reopen(USER, 'order-1')).rejects.toMatchObject(
      {
        response: { code: 'CHANNEL_REOPEN_NOT_REFUSED' },
      },
    );

    const noState = buildHarness(cancelledOrder(), {
      cancellationCommands: [
        command({ status: 'REJECTED', payload: { code: '501' } }),
      ],
    });
    await expect(noState.service.reopen(USER, 'order-1')).rejects.toMatchObject(
      {
        response: { code: 'CHANNEL_REOPEN_NOT_REFUSED' },
      },
    );
    expect(noState.updates).toHaveLength(0);
  });
});
