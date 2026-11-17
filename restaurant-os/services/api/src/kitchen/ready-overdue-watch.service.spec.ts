import { Logger } from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  StationType,
  type OperationalAlert,
} from '@prisma/client';
import {
  BackgroundJobLeaseLostError,
  type BackgroundJobLeaseExecutionContext,
} from '../background-jobs/background-job-lease.service';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BackgroundJobLane,
  BackgroundJobName,
  isBackgroundJobSlotBased,
  isBackgroundJobWatermarked,
} from '../background-jobs/background-jobs.types';
import {
  DeadLetterDisposition,
  deadLetterDisposition,
} from '../background-jobs/dead-letter-disposition';
import { TenantContextService } from '../database/tenant-context.service';
import {
  ORDER_READY_OVERDUE,
  moduleOfType,
  readyOverdueVerdict,
} from '../operational-alerts/alert.constants';
import {
  OperationalAlertsService,
  type AlertTarget,
} from '../operational-alerts/operational-alerts.service';
import {
  READY_OVERDUE_ENTITY,
  READY_OVERDUE_TITLE,
} from '../operational-alerts/ready-overdue-alert';
import {
  ReadyOverdueWatchService,
  clockInZone,
  type ReadyOverdueElected,
} from './ready-overdue-watch.service';
import { PARTNER_CLOSED_EXTERNAL_STATUSES } from '../orders/order-queue-view';

/**
 * O VIGIA DO PRONTO VENCIDO, SEM BANCO (pronto pelo tempo, 15/11/2026, S6).
 *
 * O banco aqui e um duble em memoria, e a transacao que o vigia recebe e um
 * PROXY QUE LANCA em qualquer escrita fora de `operationalAlert` (e em SQL cru
 * que nao seja o `SET LOCAL lock_timeout` ou o `SELECT ... FOR SHARE SKIP
 * LOCKED`). Toda tentativa fica anotada e o `afterEach` exige zero: um
 * `try/catch` do vigia nao consegue esconder uma escrita de status.
 *
 * A eleicao em SQL e so uma pre-selecao; o duble devolve, por padrao, TODO
 * pedido com comanda viva (uma eleicao frouxa de proposito), para provar que
 * quem decide e a releitura (`readyOverdueVerdict`). O servico de alertas e o
 * de verdade, com a entrega (push) e o tempo real como dubles.
 *
 * O relogio: 23:00 UTC = 20:00 em Sao Paulo.
 */

const TENANT = 'tenant-relogio';
const BRANCH = 'filial-relogio';
const OTHER_BRANCH = 'filial-vizinha';
const NOW = new Date('2026-11-15T23:00:00.000Z');
const MIN = 60_000;
const at = (minutes: number, base: Date = NOW) =>
  new Date(base.getTime() + minutes * MIN);

type FakeOrder = {
  id: string;
  tenantId: string;
  branchId: string;
  code: string | null;
  status: OrderStatus;
  channel: OrderChannel;
  origin: OrderOrigin;
  customerName: string | null;
  createdAt: Date;
  partnerStatus: string | null;
};

type FakeTicket = {
  id: string;
  tenantId: string;
  branchId: string;
  orderId: string;
  status: KitchenTicketStatus;
  readyDueAt: Date | null;
  readyDeadlineAt: Date | null;
  stationType: StationType;
};

type FakeSettings = {
  lateOrderThresholdMinutes: number;
  criticalOrderThresholdMinutes: number;
  readyAuthority: string;
  readyOverdueAlert: string;
  enableOperationalAlerts: boolean;
};

const DEFAULT_SETTINGS: FakeSettings = {
  lateOrderThresholdMinutes: 20,
  criticalOrderThresholdMinutes: 35,
  readyAuthority: 'KITCHEN_SCREEN',
  readyOverdueAlert: 'AT_DEADLINE',
  enableOperationalAlerts: true,
};

type SqlLike = { sql: string; values: unknown[] };

class FakeDb {
  orders = new Map<string, FakeOrder>();
  tickets: FakeTicket[] = [];
  settings = new Map<string, FakeSettings>();
  alerts: OperationalAlert[] = [];
  /** Pedidos que outra transacao segura (o confirmar gravando). */
  locked = new Set<string>();
  /** Filiais cuja leitura do pedido quebra (falha de uma filial so). */
  brokenBranches = new Set<string>();
  /** O que a eleicao em SQL devolve; nulo = todo pedido com comanda viva. */
  elected: ReadyOverdueElected[] | null = null;
  /** Toda tentativa de escrita proibida (o proxy anota ANTES de lancar). */
  forbidden: string[] = [];
  private sequence = 0;

  nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }
}

function settingsKey(tenantId: string, branchId: string): string {
  return `${tenantId}|${branchId}`;
}

function matchesWhere(
  row: Record<string, unknown>,
  where: Record<string, unknown>,
): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (
      condition !== null &&
      typeof condition === 'object' &&
      'in' in (condition as Record<string, unknown>)
    ) {
      return ((condition as { in: unknown[] }).in ?? []).includes(row[key]);
    }
    return row[key] === condition;
  });
}

const LIVE = new Set<KitchenTicketStatus>([
  KitchenTicketStatus.OPEN,
  KitchenTicketStatus.IN_PREPARATION,
]);

function liveOrderIds(db: FakeDb): ReadyOverdueElected[] {
  const byOrder = new Map<string, FakeTicket[]>();
  for (const ticket of db.tickets) {
    if (!LIVE.has(ticket.status)) continue;
    byOrder.set(ticket.orderId, [
      ...(byOrder.get(ticket.orderId) ?? []),
      ticket,
    ]);
  }
  return [...byOrder.values()].map((live) => {
    // O prazo de quem governa, como o `COALESCE ... FILTER` da eleicao.
    const kitchen = live.filter((ticket) => ticket.stationType !== 'BAR');
    const governing = kitchen.length > 0 ? kitchen : live;
    const deadlines = governing
      .map((ticket) => ticket.readyDeadlineAt?.getTime())
      .filter((time): time is number => time !== undefined);
    return {
      tenantId: live[0].tenantId,
      branchId: live[0].branchId,
      orderId: live[0].orderId,
      deadlineAt: deadlines.length > 0 ? new Date(Math.max(...deadlines)) : NOW,
    };
  });
}

function limitOf(query: SqlLike): number {
  const last = query.values[query.values.length - 1];
  return typeof last === 'number' ? last : Number.MAX_SAFE_INTEGER;
}

/** A ordem de criacao de um id do duble (`aviso-12` -> 12). */
function seqOf(id: string): number {
  const match = /-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

/**
 * O CURSOR que o SQL pede, quando pede: a linha `(...) > (${a}, ${b})` poe os
 * dois valores logo antes do `LIMIT` (o ultimo valor). Sem a linha no SQL, o
 * duble le do comeco, como o banco leria.
 */
function cursorOf(query: SqlLike): [Date, string] | null {
  if (!/\)\s*>\s*\(/.test(query.sql)) return null;
  const values = query.values;
  return [
    values[values.length - 3] as Date,
    values[values.length - 2] as string,
  ];
}

/** `(instante, id) > cursor`, na ordem do duble. */
function afterCursor(at: Date, id: string, cursor: [Date, string]): boolean {
  const delta = at.getTime() - cursor[0].getTime();
  return delta > 0 || (delta === 0 && seqOf(id) > seqOf(cursor[1]));
}

const FINISHED = new Set<string>([
  OrderStatus.READY,
  OrderStatus.DELIVERED,
  OrderStatus.CANCELLED,
]);

/**
 * O aviso que o SQL dos avisos abertos poe NA FRENTE (`"closable" DESC`): o
 * pedido sumiu, encerrou, o parceiro fechou ou a filial desligou o aviso.
 */
function closableOf(db: FakeDb, alert: OperationalAlert): boolean {
  const order = alert.entityId ? db.orders.get(alert.entityId) : undefined;
  if (
    !order ||
    order.tenantId !== alert.tenantId ||
    order.branchId !== alert.branchId
  ) {
    return true;
  }
  if (FINISHED.has(order.status)) return true;
  if (
    order.partnerStatus &&
    PARTNER_CLOSED_EXTERNAL_STATUSES.includes(order.partnerStatus)
  ) {
    return true;
  }
  const settings =
    db.settings.get(settingsKey(alert.tenantId, alert.branchId)) ??
    DEFAULT_SETTINGS;
  return (
    settings.readyOverdueAlert === 'OFF' || !settings.enableOperationalAlerts
  );
}

/**
 * O pedido que o `NOT EXISTS` da eleicao tira: ja tem aviso na Central, ou o
 * aviso dele foi ignorado no MESMO prazo.
 */
function alreadyWarned(db: FakeDb, row: ReadyOverdueElected): boolean {
  return db.alerts.some(
    (alert) =>
      alert.type === ORDER_READY_OVERDUE &&
      alert.tenantId === row.tenantId &&
      alert.branchId === row.branchId &&
      alert.entityId === row.orderId &&
      (alert.status === AlertStatus.OPEN ||
        alert.status === AlertStatus.ACKNOWLEDGED ||
        (alert.status === AlertStatus.DISMISSED &&
          (alert.metadata as { deadlineAt?: string } | null)?.deadlineAt ===
            row.deadlineAt.toISOString())),
  );
}

/** O banco global: as duas leituras do vigia e as leituras do `inspect`. */
function prismaOf(db: FakeDb) {
  const tx = txOf(db);
  return {
    $queryRaw: jest.fn((query: SqlLike) => {
      // A eleicao primeiro: ela tambem cita "OperationalAlert" (o NOT EXISTS).
      if (query.sql.includes('"KitchenTicket"')) {
        const cursor = cursorOf(query);
        return Promise.resolve(
          (db.elected ?? liveOrderIds(db))
            .filter(
              (row) =>
                !query.sql.includes('NOT EXISTS') || !alreadyWarned(db, row),
            )
            .filter(
              (row) =>
                !cursor || afterCursor(row.deadlineAt, row.orderId, cursor),
            )
            .sort(
              (a, b) =>
                a.deadlineAt.getTime() - b.deadlineAt.getTime() ||
                seqOf(a.orderId) - seqOf(b.orderId),
            )
            .slice(0, limitOf(query)),
        );
      }
      if (query.sql.includes('"OperationalAlert"')) {
        const prioritized = query.sql.includes('"closable" DESC');
        const cursor = cursorOf(query);
        return Promise.resolve(
          db.alerts
            .filter(
              (alert) =>
                alert.type === ORDER_READY_OVERDUE &&
                alert.entity === READY_OVERDUE_ENTITY &&
                alert.entityId !== null &&
                (alert.status === AlertStatus.OPEN ||
                  alert.status === AlertStatus.ACKNOWLEDGED),
            )
            .map((alert) => ({ alert, closable: closableOf(db, alert) }))
            .filter(
              ({ alert, closable }) =>
                !cursor ||
                (prioritized && closable) ||
                afterCursor(alert.createdAt, alert.id, cursor),
            )
            .sort(
              (a, b) =>
                (prioritized ? Number(b.closable) - Number(a.closable) : 0) ||
                a.alert.createdAt.getTime() - b.alert.createdAt.getTime() ||
                seqOf(a.alert.id) - seqOf(b.alert.id),
            )
            .slice(0, limitOf(query))
            .map(({ alert, closable }) => ({
              id: alert.id,
              tenantId: alert.tenantId,
              branchId: alert.branchId,
              orderId: alert.entityId,
              createdAt: alert.createdAt,
              closable,
            })),
        );
      }
      return Promise.reject(new Error(`leitura global inesperada`));
    }),
    $transaction: jest.fn((operation: (client: unknown) => Promise<unknown>) =>
      operation(tx),
    ),
    order: { findFirst: (args: unknown) => readOrder(db, args) },
    kitchenTicket: { findMany: (args: unknown) => readTickets(db, args) },
  };
}

function readOrder(db: FakeDb, args: unknown) {
  const where = (args as { where: Record<string, unknown> }).where;
  const branchId = where.branchId as string;
  if (db.brokenBranches.has(branchId)) {
    return Promise.reject(new Error('filial quebrada no duble'));
  }
  const order = db.orders.get(where.id as string);
  if (
    !order ||
    order.tenantId !== where.tenantId ||
    order.branchId !== branchId
  ) {
    return Promise.resolve(null);
  }
  return Promise.resolve({
    id: order.id,
    code: order.code,
    status: order.status,
    channel: order.channel,
    origin: order.origin,
    customerName: order.customerName,
    createdAt: order.createdAt,
    channelLink:
      order.partnerStatus === null
        ? null
        : { externalStatus: order.partnerStatus },
  });
}

function readTickets(db: FakeDb, args: unknown) {
  const where = (args as { where: Record<string, unknown> }).where;
  const statuses = (where.status as { in: KitchenTicketStatus[] }).in;
  return Promise.resolve(
    db.tickets
      .filter(
        (ticket) =>
          ticket.tenantId === where.tenantId &&
          ticket.branchId === where.branchId &&
          ticket.orderId === where.orderId &&
          statuses.includes(ticket.status),
      )
      .map((ticket) => ({
        id: ticket.id,
        readyDueAt: ticket.readyDueAt,
        readyDeadlineAt: ticket.readyDeadlineAt,
        kitchenStation: { type: ticket.stationType },
      })),
  );
}

/**
 * A TRANSACAO QUE LANCA EM ESCRITA. So passam: as leituras que o vigia faz,
 * o `SET LOCAL lock_timeout`, o `SELECT ... FOR SHARE SKIP LOCKED` e o
 * delegate de `operationalAlert`. Qualquer outro modelo ou operacao (o
 * `order.update`, o `kitchenTicket.updateMany`, um `$executeRaw` de UPDATE)
 * e anotado e lanca.
 */
function txOf(db: FakeDb) {
  const forbid = (what: string) => {
    db.forbidden.push(what);
    throw new Error(`escrita proibida no vigia: ${what}`);
  };
  const delegates: Record<string, Record<string, (args: never) => unknown>> = {
    branchSettings: {
      findUnique: (args: {
        where: { tenantId_branchId: { tenantId: string; branchId: string } };
      }) =>
        Promise.resolve(
          db.settings.get(
            settingsKey(
              args.where.tenantId_branchId.tenantId,
              args.where.tenantId_branchId.branchId,
            ),
          ) ?? null,
        ),
    },
    branch: {
      findUnique: () => Promise.resolve({ timezone: 'America/Sao_Paulo' }),
    },
    order: { findFirst: (args: unknown) => readOrder(db, args) },
    kitchenTicket: { findMany: (args: unknown) => readTickets(db, args) },
    operationalAlert: alertDelegate(db),
  };
  const guarded = (model: string) =>
    new Proxy(delegates[model] ?? {}, {
      get(target, operation) {
        if (typeof operation === 'string' && operation in target) {
          return target[operation];
        }
        return () => forbid(`${model}.${String(operation)}`);
      },
    });
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (property === '$executeRaw') {
          return (query: SqlLike) =>
            /^\s*SET LOCAL lock_timeout = '500ms'\s*$/.test(query.sql)
              ? Promise.resolve(0)
              : forbid(`$executeRaw ${query.sql.trim().slice(0, 40)}`);
        }
        if (property === '$queryRaw') {
          return (query: SqlLike) => {
            const text = query.sql.trim();
            if (
              !text.startsWith('SELECT') ||
              !text.includes('FOR SHARE SKIP LOCKED') ||
              /\b(UPDATE|INSERT|DELETE)\b/i.test(text)
            ) {
              return forbid(`$queryRaw ${text.slice(0, 40)}`);
            }
            const [orderId, tenantId, branchId] = query.values as string[];
            const order = db.orders.get(orderId);
            const visible =
              order &&
              order.tenantId === tenantId &&
              order.branchId === branchId &&
              !db.locked.has(orderId);
            return Promise.resolve(visible ? [{ id: orderId }] : []);
          };
        }
        if (typeof property !== 'string') return undefined;
        return guarded(property);
      },
    },
  );
}

function alertDelegate(db: FakeDb) {
  return {
    findFirst: (args: { where: Record<string, unknown> }) =>
      Promise.resolve(
        db.alerts.find((alert) =>
          matchesWhere(alert as unknown as Record<string, unknown>, args.where),
        ) ?? null,
      ),
    findMany: (args: { where: Record<string, unknown> }) =>
      Promise.resolve(
        db.alerts.filter((alert) =>
          matchesWhere(alert as unknown as Record<string, unknown>, args.where),
        ),
      ),
    create: (args: { data: Record<string, unknown> }) => {
      const created = {
        id: db.nextId('aviso'),
        acknowledgedBy: null,
        acknowledgedAt: null,
        assignedTo: null,
        assignedAt: null,
        snoozedUntil: null,
        snoozedBy: null,
        note: null,
        resolvedReason: null,
        autoResolved: false,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...args.data,
      } as unknown as OperationalAlert;
      db.alerts.push(created);
      return Promise.resolve(created);
    },
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => {
      const index = db.alerts.findIndex((alert) => alert.id === args.where.id);
      const updated = {
        ...db.alerts[index],
        ...args.data,
      };
      db.alerts[index] = updated;
      return Promise.resolve(updated);
    },
    updateMany: (args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => {
      let count = 0;
      db.alerts = db.alerts.map((alert) => {
        if (!matchesWhere(alert, args.where)) {
          return alert;
        }
        count += 1;
        return { ...alert, ...args.data };
      });
      return Promise.resolve({ count });
    },
  };
}

type SeedTicket = {
  station?: StationType;
  status?: KitchenTicketStatus;
  /** Minutos a partir de `base` (padrao: `NOW`); nulo = fora do relogio. */
  deadline: number | null;
};

function seedOrder(
  db: FakeDb,
  input: {
    branchId?: string;
    status?: OrderStatus;
    channel?: OrderChannel;
    origin?: OrderOrigin;
    customerName?: string | null;
    code?: string | null;
    createdAt?: Date;
    partnerStatus?: string | null;
    base?: Date;
    tickets: SeedTicket[];
  },
): string {
  const id = db.nextId('pedido');
  const branchId = input.branchId ?? BRANCH;
  const base = input.base ?? NOW;
  db.orders.set(id, {
    id,
    tenantId: TENANT,
    branchId,
    code: input.code === undefined ? `RC-${id}` : input.code,
    status: input.status ?? OrderStatus.IN_PREPARATION,
    channel: input.channel ?? OrderChannel.DELIVERY,
    origin: input.origin ?? OrderOrigin.IFOOD,
    customerName:
      input.customerName === undefined
        ? 'Cliente do teste'
        : input.customerName,
    createdAt: input.createdAt ?? at(-70, base),
    partnerStatus:
      input.partnerStatus === undefined ? 'CONFIRMED' : input.partnerStatus,
  });
  for (const ticket of input.tickets) {
    addTicket(db, id, { ...ticket, base });
  }
  return id;
}

function addTicket(
  db: FakeDb,
  orderId: string,
  ticket: SeedTicket & { base?: Date },
): void {
  const order = db.orders.get(orderId);
  if (!order) throw new Error('pedido inexistente no duble');
  const base = ticket.base ?? NOW;
  const deadlineAt =
    ticket.deadline === null ? null : at(ticket.deadline, base);
  db.tickets.push({
    id: db.nextId('comanda'),
    tenantId: order.tenantId,
    branchId: order.branchId,
    orderId,
    status: ticket.status ?? KitchenTicketStatus.IN_PREPARATION,
    readyDueAt: deadlineAt ? at(-20, deadlineAt) : null,
    readyDeadlineAt: deadlineAt,
    stationType: ticket.station ?? StationType.KITCHEN,
  });
}

function setSettings(
  db: FakeDb,
  patch: Partial<FakeSettings>,
  branchId: string = BRANCH,
): void {
  const key = settingsKey(TENANT, branchId);
  db.settings.set(key, {
    ...(db.settings.get(key) ?? DEFAULT_SETTINGS),
    ...patch,
  });
}

function activeAlerts(db: FakeDb): OperationalAlert[] {
  return db.alerts.filter(
    (alert) =>
      alert.type === ORDER_READY_OVERDUE &&
      (alert.status === AlertStatus.OPEN ||
        alert.status === AlertStatus.ACKNOWLEDGED),
  );
}

function build(db: FakeDb) {
  const prisma = prismaOf(db);
  const realtime = { emitToBranch: jest.fn() };
  const delivery = { entregar: jest.fn().mockResolvedValue({ entregue: 0 }) };
  const settingsService = {
    ensureBranchSettings: jest.fn((tenantId: string, branchId: string) =>
      Promise.resolve(
        db.settings.get(settingsKey(tenantId, branchId)) ?? DEFAULT_SETTINGS,
      ),
    ),
  };
  const alerts = new OperationalAlertsService(
    prisma as never,
    {} as never,
    realtime as never,
    settingsService as never,
    delivery as never,
  );
  const watch = new ReadyOverdueWatchService(prisma as never, alerts);
  return { prisma, realtime, delivery, alerts, watch };
}

/** O retrato de tudo o que o vigia NAO pode tocar. */
function productionSnapshot(db: FakeDb) {
  return JSON.parse(
    JSON.stringify({
      orders: [...db.orders.values()],
      tickets: db.tickets,
    }),
  ) as unknown;
}

describe('vigia do pronto vencido (unitario; a transacao lanca em escrita)', () => {
  let db: FakeDb;

  beforeEach(() => {
    db = new FakeDb();
    setSettings(db, {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    // Nenhuma escrita fora do aviso, nem engolida por um `try/catch`.
    expect(db.forbidden).toEqual([]);
    jest.restoreAllMocks();
  });

  it('o proxy e de verdade: escrita de pedido, comanda ou item lanca e fica anotada', () => {
    const tx = txOf(db) as unknown as Record<
      string,
      Record<string, (args?: unknown) => unknown>
    >;
    expect(() => tx.order.update({})).toThrow(/escrita proibida/);
    expect(() => tx.kitchenTicket.updateMany({})).toThrow(/escrita proibida/);
    expect(() => tx.orderItem.updateMany({})).toThrow(/escrita proibida/);
    expect(() =>
      (tx.$executeRaw as unknown as (query: SqlLike) => unknown)({
        sql: 'UPDATE "Order" SET "status" = $1',
        values: ['READY'],
      }),
    ).toThrow(/escrita proibida/);
    expect(db.forbidden).toHaveLength(4);
    db.forbidden = [];
  });

  it('abre UM aviso para o pedido vencido, com texto estavel, alvo e metadados, e nao toca no pedido', async () => {
    const orderId = seedOrder(db, { tickets: [{ deadline: -3 }] });
    const before = productionSnapshot(db);
    const { watch, delivery, realtime } = build(db);

    const result = await watch.scan(NOW);

    expect(result).toMatchObject({
      elected: 1,
      openAlerts: 0,
      branches: 1,
      raised: 1,
      updated: 0,
      unchanged: 0,
      resolved: 0,
      skippedLocked: 0,
      failedBranches: 0,
      limitReached: false,
      stopped: 'DONE',
    });
    const [alert] = activeAlerts(db);
    expect(activeAlerts(db)).toHaveLength(1);
    expect(alert).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      type: ORDER_READY_OVERDUE,
      entity: READY_OVERDUE_ENTITY,
      entityId: orderId,
      severity: AlertSeverity.WARNING,
      status: AlertStatus.OPEN,
      title: READY_OVERDUE_TITLE,
      message: 'Cliente do teste · iFood Entrega · prazo era 19:57',
    });
    expect(alert.metadata).toEqual({
      orderId,
      orderCode: `RC-${orderId}`,
      deadlineAt: at(-3).toISOString(),
      authority: 'KITCHEN_SCREEN',
      origin: 'IFOOD',
      channel: 'DELIVERY',
      orderCreatedAt: at(-70).toISOString(),
      // A comanda viva que governa o prazo: o alvo "cozinha" a foca no KDS.
      kitchenTicketId: db.tickets.find((ticket) => ticket.orderId === orderId)
        ?.id,
      stationType: 'KITCHEN',
      module: 'KITCHEN',
    });
    expect(moduleOfType(ORDER_READY_OVERDUE)).toBe('KITCHEN');
    expect(delivery.entregar).toHaveBeenCalledTimes(1);
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'operational_alert.updated',
      expect.objectContaining({ type: ORDER_READY_OVERDUE }),
    );
    expect(productionSnapshot(db)).toEqual(before);
  });

  it('mensagem igual em dois tiques: nada reescrito e o push sai uma vez so; sobe a CRITICAL depois do intervalo', async () => {
    seedOrder(db, { tickets: [{ deadline: -3 }] });
    const { watch, delivery } = build(db);

    await watch.scan(NOW);
    const second = await watch.scan(at(0.5));

    expect(second).toMatchObject({ raised: 0, updated: 0, unchanged: 1 });
    expect(activeAlerts(db)).toHaveLength(1);
    expect(delivery.entregar).toHaveBeenCalledTimes(1);

    // Prazo + (critico 35 - atrasado 20) = 15 min depois do prazo: CRITICAL.
    const escalated = await watch.scan(at(12));
    expect(escalated).toMatchObject({ updated: 1, raised: 0 });
    expect(activeAlerts(db)).toHaveLength(1);
    expect(activeAlerts(db)[0].severity).toBe(AlertSeverity.CRITICAL);
    expect(delivery.entregar).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['AT_DEADLINE', true],
    ['AFTER_5', true],
    ['AFTER_10', false],
  ] as const)(
    'folga %s com o prazo vencido ha 7 min: avisa = %s',
    async (overdueAlert, expected) => {
      setSettings(db, { readyOverdueAlert: overdueAlert });
      seedOrder(db, { tickets: [{ deadline: -7 }] });
      const { watch } = build(db);

      await watch.scan(NOW);

      expect(activeAlerts(db)).toHaveLength(expected ? 1 : 0);
    },
  );

  it('a fronteira da folga conta como vencido (agora = prazo + folga)', () => {
    const live = [
      {
        readyDueAt: at(-30),
        readyDeadlineAt: at(-10),
        stationType: StationType.KITCHEN,
      },
    ];
    const verdictOf = (
      alert: 'AT_DEADLINE' | 'AFTER_5' | 'AFTER_10' | 'OFF',
      now: Date,
    ) =>
      readyOverdueVerdict({
        orderStatus: OrderStatus.IN_PREPARATION,
        partnerStatus: null,
        live,
        alert,
        alertsEnabled: true,
        now,
      });
    expect(verdictOf('AFTER_10', NOW)).toMatchObject({ overdue: true });
    expect(verdictOf('AFTER_10', at(-0.001))).toMatchObject({
      overdue: false,
      reason: 'NOT_YET',
    });
    expect(verdictOf('AT_DEADLINE', at(-10))).toMatchObject({ overdue: true });
    expect(verdictOf('OFF', NOW)).toMatchObject({
      overdue: false,
      reason: 'ALERT_OFF',
    });
  });

  it.each([
    ['"Nao avisar"', { readyOverdueAlert: 'OFF' }],
    ['alertas operacionais desligados', { enableOperationalAlerts: false }],
  ] as const)(
    '%s: nao cria aviso e fecha o que estava aberto',
    async (_label, patch) => {
      const vencido = seedOrder(db, { tickets: [{ deadline: -5 }] });
      const { watch } = build(db);
      await watch.scan(NOW);
      expect(activeAlerts(db)).toHaveLength(1);

      setSettings(db, patch);
      seedOrder(db, { tickets: [{ deadline: -9 }] });
      const result = await watch.scan(at(0.5));

      expect(result).toMatchObject({ raised: 0, resolved: 1 });
      expect(activeAlerts(db)).toHaveLength(0);
      const closed = db.alerts.find((alert) => alert.entityId === vencido);
      expect(closed).toMatchObject({
        status: AlertStatus.RESOLVED,
        autoResolved: true,
      });
    },
  );

  it('comanda sem relogio junto de acrescimo: o pedido sai do relogio e o aviso fecha', async () => {
    const orderId = seedOrder(db, { tickets: [{ deadline: -5 }] });
    const { watch } = build(db);
    await watch.scan(NOW);
    expect(activeAlerts(db)).toHaveLength(1);

    addTicket(db, orderId, { deadline: null });
    const result = await watch.scan(at(0.5));

    expect(result).toMatchObject({ raised: 0, resolved: 1 });
    expect(activeAlerts(db)).toHaveLength(0);

    // E o pedido que ja nasce assim nunca e avisado.
    seedOrder(db, { tickets: [{ deadline: -5 }, { deadline: null }] });
    await watch.scan(at(1));
    expect(activeAlerts(db)).toHaveLength(0);
  });

  it('o bar nao governa com cozinha viva; sozinho, governa', async () => {
    seedOrder(db, {
      tickets: [
        { station: StationType.KITCHEN, deadline: 10 },
        { station: StationType.BAR, deadline: -10 },
      ],
    });
    const soBar = seedOrder(db, {
      tickets: [{ station: StationType.BAR, deadline: -10 }],
    });
    const { watch } = build(db);

    await watch.scan(NOW);

    expect(activeAlerts(db).map((alert) => alert.entityId)).toEqual([soBar]);
  });

  it('pedido READY com comanda de substituicao viva fica fora, e o aviso antigo fecha', async () => {
    const orderId = seedOrder(db, { tickets: [{ deadline: -5 }] });
    const { watch } = build(db);
    await watch.scan(NOW);
    expect(activeAlerts(db)).toHaveLength(1);

    // A alteracao manteve o pedido pronto e abriu a comanda de substituicao.
    const order = db.orders.get(orderId);
    if (!order) throw new Error('pedido sumiu do duble');
    order.status = OrderStatus.READY;
    addTicket(db, orderId, { deadline: -5 });
    const result = await watch.scan(at(0.5));

    expect(result).toMatchObject({ raised: 0, resolved: 1 });
    expect(activeAlerts(db)).toHaveLength(0);
  });

  it.each([
    ['CAN', { partnerStatus: 'CAN' }],
    ['CON', { partnerStatus: 'CON' }],
    ['cancelado', { status: OrderStatus.CANCELLED }],
    ['entregue', { status: OrderStatus.DELIVERED }],
  ] as const)(
    'pedido %s: o aviso fecha no tique seguinte',
    async (_label, patch) => {
      const orderId = seedOrder(db, { tickets: [{ deadline: -5 }] });
      const { watch } = build(db);
      await watch.scan(NOW);
      expect(activeAlerts(db)).toHaveLength(1);

      const order = db.orders.get(orderId);
      if (!order) throw new Error('pedido sumiu do duble');
      Object.assign(order, patch);
      await watch.scan(at(0.5));

      expect(activeAlerts(db)).toHaveLength(0);
    },
  );

  it('teto atingido: nada e fechado por ausencia da lista', async () => {
    const a = seedOrder(db, { tickets: [{ deadline: -9 }] });
    const b = seedOrder(db, { tickets: [{ deadline: -8 }] });
    const c = seedOrder(db, { tickets: [{ deadline: -7 }] });
    const { watch } = build(db);
    await watch.scan(NOW);
    expect(activeAlerts(db)).toHaveLength(3);

    // A eleicao e a leitura dos avisos batem no teto de 1: B e C ficam fora
    // das DUAS listas, continuam vencidos e NAO podem fechar por isso.
    db.elected = [
      { tenantId: TENANT, branchId: BRANCH, orderId: a, deadlineAt: at(-9) },
    ];
    const result = await watch.scan(at(0.5), undefined, { limit: 1 });

    expect(result).toMatchObject({ limitReached: true, resolved: 0 });
    expect(
      activeAlerts(db)
        .map((alert) => alert.entityId)
        .sort(),
    ).toEqual([a, b, c].sort());
  });

  it('pedido travado por quem grava (SKIP LOCKED): o vigia nem cria nem fecha', async () => {
    const vencido = seedOrder(db, { tickets: [{ deadline: -5 }] });
    db.locked.add(vencido);
    const { watch } = build(db);

    const first = await watch.scan(NOW);
    expect(first).toMatchObject({ skippedLocked: 1, raised: 0 });
    expect(activeAlerts(db)).toHaveLength(0);

    db.locked.delete(vencido);
    await watch.scan(at(0.5));
    expect(activeAlerts(db)).toHaveLength(1);

    // Com o aviso aberto e o pedido travado (o confirmar no meio do commit),
    // o vigia tambem nao fecha: quem fecha e o nucleo do pronto.
    const order = db.orders.get(vencido);
    if (!order) throw new Error('pedido sumiu do duble');
    order.status = OrderStatus.READY;
    db.locked.add(vencido);
    const locked = await watch.scan(at(1));
    expect(locked).toMatchObject({ skippedLocked: 1, resolved: 0 });
    expect(activeAlerts(db)).toHaveLength(1);
  });

  it('lease perdida: o tique para antes de qualquer efeito', async () => {
    seedOrder(db, { tickets: [{ deadline: -5 }] });
    const { watch } = build(db);
    const lost = new BackgroundJobLeaseLostError();
    const execution: BackgroundJobLeaseExecutionContext = {
      leaseName: BackgroundJobName.ReadyOverdueScan,
      fence: 1n,
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn().mockRejectedValue(lost),
    };

    await expect(watch.scan(NOW, execution)).rejects.toBe(lost);
    expect(db.alerts).toHaveLength(0);
  });

  it('uma filial que quebra nao derruba as outras; todas quebradas reprovam o tique', async () => {
    seedOrder(db, { branchId: OTHER_BRANCH, tickets: [{ deadline: -5 }] });
    const sadia = seedOrder(db, { tickets: [{ deadline: -5 }] });
    db.brokenBranches.add(OTHER_BRANCH);
    const { watch } = build(db);

    const result = await watch.scan(NOW);

    expect(result).toMatchObject({ branches: 2, failedBranches: 1, raised: 1 });
    expect(activeAlerts(db).map((alert) => alert.entityId)).toEqual([sadia]);

    db.brokenBranches.add(BRANCH);
    await expect(watch.scan(at(0.5))).rejects.toThrow(
      'Ready overdue scan failed in every branch',
    );
  });

  it('o alvo e a Tela de Tudo nas ultimas 24 h e a cozinha depois; a Central rele a causa pela mesma regra', async () => {
    const realNow = new Date();
    const recente = seedOrder(db, {
      base: realNow,
      createdAt: at(-60, realNow),
      tickets: [{ deadline: -5 }],
    });
    const antigo = seedOrder(db, {
      base: realNow,
      createdAt: at(-25 * 60, realNow),
      tickets: [{ deadline: -5 }],
    });
    const { watch, alerts } = build(db);
    await watch.scan(realNow);

    const targetOf = (orderId: string): AlertTarget => {
      const alert = activeAlerts(db).find((row) => row.entityId === orderId);
      if (!alert) throw new Error('aviso ausente');
      return (
        alerts as unknown as { targetFor(row: OperationalAlert): AlertTarget }
      ).targetFor(alert);
    };
    expect(targetOf(recente)).toEqual({
      section: 'tudo',
      entity: 'order',
      entityId: recente,
      label: 'Confirmar o pronto na Tela de Tudo',
    });
    // R2-3: o KDS procura pelo id da COMANDA (`data-kds-ticket-id`), como nos
    // outros avisos da cozinha; o id do pedido nao focava nada.
    expect(targetOf(antigo)).toEqual({
      section: 'kitchen',
      entity: 'KitchenTicket',
      entityId: db.tickets.find((ticket) => ticket.orderId === antigo)?.id,
      label: 'Confirmar o pronto na cozinha',
    });

    const inspect = (orderId: string) => {
      const alert = activeAlerts(db).find((row) => row.entityId === orderId);
      if (!alert) throw new Error('aviso ausente');
      return (
        alerts as unknown as {
          inspect(
            user: unknown,
            row: OperationalAlert,
          ): Promise<{ conditionActive: boolean; target: AlertTarget }>;
        }
      ).inspect({ sub: 'gerente', tenantId: TENANT, branchId: BRANCH }, alert);
    };
    await expect(inspect(recente)).resolves.toMatchObject({
      conditionActive: true,
      target: { section: 'tudo' },
    });
    const order = db.orders.get(recente);
    if (!order) throw new Error('pedido sumiu do duble');
    order.status = OrderStatus.READY;
    await expect(inspect(recente)).resolves.toMatchObject({
      conditionActive: false,
    });
  });

  it('a hora do texto e a da filial', () => {
    expect(clockInZone(at(-3), 'America/Sao_Paulo')).toBe('19:57');
    expect(clockInZone(at(-3), 'Fuso/Inexistente')).toBe('19:57');
  });

  /* ------------- R1-1: o teto nao prende o vigia para sempre ------------- */

  it('R1-1: o pedido novo vencido ganha o aviso no tique seguinte, mesmo com o teto cheio de abandonados ja avisados', async () => {
    // Tres pedidos abandonados, vencidos ha meia hora e ja avisados.
    for (const deadline of [-32, -31, -30]) {
      seedOrder(db, { tickets: [{ deadline }] });
    }
    const { watch } = build(db);
    await watch.scan(NOW);
    expect(activeAlerts(db)).toHaveLength(3);

    // O teto (3) e do tamanho dos abandonados, e o prazo do novo e o mais
    // recente: pela ordem do prazo, ele ficava sempre de fora da eleicao.
    const novo = seedOrder(db, { tickets: [{ deadline: -1 }] });
    const result = await watch.scan(at(0.5), undefined, { limit: 3 });

    expect(result.raised).toBe(1);
    expect(activeAlerts(db).map((alert) => alert.entityId)).toContain(novo);
  });

  it('R1-1: com o teto cheio de avisos eternos, o aviso do pedido cancelado fecha no tique seguinte', async () => {
    const abandonados = [-32, -31, -30].map((deadline) =>
      seedOrder(db, { tickets: [{ deadline }] }),
    );
    const { watch } = build(db);
    await watch.scan(NOW);
    // O cancelado foi avisado DEPOIS dos abandonados: na ordem de criacao dos
    // avisos, ele e o quarto.
    const cancelado = seedOrder(db, { tickets: [{ deadline: -5 }] });
    await watch.scan(at(0.5));
    expect(activeAlerts(db)).toHaveLength(4);

    const order = db.orders.get(cancelado);
    if (!order) throw new Error('pedido sumiu do duble');
    order.status = OrderStatus.CANCELLED;
    // O que a eleicao em SQL traria: o cancelado sai (status), os abandonados
    // seguem vencidos.
    db.elected = abandonados.map((orderId, index) => ({
      tenantId: TENANT,
      branchId: BRANCH,
      orderId,
      deadlineAt: at(-32 + index),
    }));
    const result = await watch.scan(at(1), undefined, { limit: 3 });

    expect(result.resolved).toBe(1);
    expect(
      activeAlerts(db)
        .map((alert) => alert.entityId)
        .sort(),
    ).toEqual([...abandonados].sort());
  });

  it('R1-1: a releitura dos avisos abertos anda por cursor: o que ficou de fora do teto entra no tique seguinte', async () => {
    for (const deadline of [-9, -8, -7, -6]) {
      seedOrder(db, { tickets: [{ deadline }] });
    }
    const { watch } = build(db);
    await watch.scan(NOW);
    expect(activeAlerts(db).map((alert) => alert.severity as string)).toEqual(
      Array(4).fill(AlertSeverity.WARNING),
    );

    // Prazo + 15 min ja passou para os quatro: todos sobem a CRITICAL. Com o
    // teto 2, cada tique so rele dois avisos.
    const first = await watch.scan(at(12), undefined, { limit: 2 });
    expect(first).toMatchObject({ updated: 2, limitReached: true });
    const second = await watch.scan(at(12.5), undefined, { limit: 2 });

    expect(second).toMatchObject({ updated: 2 });
    expect(activeAlerts(db).map((alert) => alert.severity as string)).toEqual(
      Array(4).fill(AlertSeverity.CRITICAL),
    );
  });

  it('R1-1: a eleicao anda por cursor: com o teto atingido, o tique seguinte continua depois do ultimo eleito', async () => {
    // Pedidos que a releitura nao consegue avisar agora (alguem os grava):
    // seguem vencidos, sem aviso, e voltam a cada tique.
    for (const deadline of [-9, -8]) {
      db.locked.add(seedOrder(db, { tickets: [{ deadline }] }));
    }
    const livre = seedOrder(db, { tickets: [{ deadline: -7 }] });
    const { watch } = build(db);

    const first = await watch.scan(NOW, undefined, { limit: 2 });
    expect(first).toMatchObject({ skippedLocked: 2, raised: 0 });
    const second = await watch.scan(at(0.5), undefined, { limit: 2 });

    expect(second.raised).toBe(1);
    expect(activeAlerts(db).map((alert) => alert.entityId)).toEqual([livre]);
  });

  /* ------- H3b-6 (lado do vigia): o "Ignorar" segura o aviso ------- */

  it('H3b-6: o aviso ignorado na Central nao volta enquanto o prazo do pedido nao muda', async () => {
    const orderId = seedOrder(db, { tickets: [{ deadline: -3 }] });
    const { watch, delivery } = build(db);
    await watch.scan(NOW);
    const [aviso] = activeAlerts(db);
    // O "Ignorar" (`dismiss`) grava DISMISSED; o pedido continua vencido.
    Object.assign(aviso, {
      status: AlertStatus.DISMISSED,
      resolvedAt: at(0.2),
      resolvedReason: 'Ignorada pelo operador.',
    });

    // 20 min depois do prazo o aviso ja seria CRITICAL: nem assim volta.
    for (const minutes of [0.5, 1, 20]) {
      const result = await watch.scan(at(minutes));
      expect(result).toMatchObject({ raised: 0, updated: 0 });
    }
    expect(db.alerts).toHaveLength(1);
    expect(delivery.entregar).toHaveBeenCalledTimes(1);

    // O pedido mudou: uma comanda nova (acrescimo) leva o prazo para depois.
    // Vencido esse prazo novo, e outro aviso.
    addTicket(db, orderId, { deadline: 25 });
    const again = await watch.scan(at(26));
    expect(again).toMatchObject({ raised: 1 });
    expect(activeAlerts(db)).toHaveLength(1);
    expect(db.alerts).toHaveLength(2);
  });

  /* --------- R2-3: o alvo "cozinha" leva o id da comanda viva --------- */

  it('R2-3: pedido de mais de 24 h so com o bar leva ao bar; a comanda de substituicao troca o alvo sem push', async () => {
    const realNow = new Date();
    const soBar = seedOrder(db, {
      base: realNow,
      createdAt: at(-25 * 60, realNow),
      tickets: [{ station: StationType.BAR, deadline: -5 }],
    });
    const cozinha = seedOrder(db, {
      base: realNow,
      createdAt: at(-25 * 60, realNow),
      tickets: [{ deadline: -5 }],
    });
    const { watch, alerts, delivery, realtime } = build(db);
    await watch.scan(realNow);

    const alertOf = (orderId: string): OperationalAlert => {
      const alert = activeAlerts(db).find((row) => row.entityId === orderId);
      if (!alert) throw new Error('aviso ausente');
      return alert;
    };
    const targetOf = (orderId: string): AlertTarget =>
      (
        alerts as unknown as { targetFor(row: OperationalAlert): AlertTarget }
      ).targetFor(alertOf(orderId));
    const ticketOf = (orderId: string) => {
      const ticket = db.tickets.find(
        (row) => row.orderId === orderId && LIVE.has(row.status),
      );
      if (!ticket) throw new Error('comanda viva ausente');
      return ticket;
    };
    expect(targetOf(soBar)).toEqual({
      section: 'bar',
      entity: 'KitchenTicket',
      entityId: ticketOf(soBar).id,
      label: 'Confirmar o pronto no bar',
    });

    // A alteracao trocou a comanda da cozinha por uma de substituicao, com o
    // MESMO prazo herdado: texto e gravidade iguais, o alvo muda.
    const antiga = ticketOf(cozinha);
    antiga.status = KitchenTicketStatus.CANCELLED;
    addTicket(db, cozinha, { deadline: -5, base: realNow });
    const nova = ticketOf(cozinha);
    expect(nova.id).not.toBe(antiga.id);
    realtime.emitToBranch.mockClear();

    const result = await watch.scan(at(0.5, realNow));

    expect(result).toMatchObject({ raised: 0, updated: 1, unchanged: 1 });
    expect(targetOf(cozinha)).toEqual({
      section: 'kitchen',
      entity: 'KitchenTicket',
      entityId: nova.id,
      label: 'Confirmar o pronto na cozinha',
    });
    // Os dois avisos nasceram com push; trocar o alvo nao interrompe ninguem,
    // mas a Central rele.
    expect(delivery.entregar).toHaveBeenCalledTimes(2);
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'operational_alert.updated',
      expect.objectContaining({ alertId: alertOf(cozinha).id }),
    );
  });
});

describe('o job do vigia no contrato da fila', () => {
  it('lane critica, prioridade 12, 30 s, chave propria, sem slot nem marca d agua, DLQ auto-superavel', () => {
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (row) => row.name === BackgroundJobName.ReadyOverdueScan,
    );
    expect(definition).toEqual({
      schedulerId: 'kitchen-ready-overdue-scan-v1',
      name: 'kitchen.ready-overdue.scan',
      lane: BackgroundJobLane.Critical,
      priority: 12,
      intervalConfigKey: 'READY_OVERDUE_SCAN_INTERVAL_MS',
      defaultIntervalMs: 30_000,
      enabledConfigKey: 'READY_OVERDUE_SCAN_ENABLED',
    });
    expect(isBackgroundJobSlotBased(BackgroundJobName.ReadyOverdueScan)).toBe(
      false,
    );
    expect(isBackgroundJobWatermarked(BackgroundJobName.ReadyOverdueScan)).toBe(
      false,
    );
    expect(deadLetterDisposition(BackgroundJobName.ReadyOverdueScan)).toBe(
      DeadLetterDisposition.SelfSuperseding,
    );
  });

  it('o assunto do job entra no escopo de sistema do processor (sem ele, todo tique caia na DLQ)', () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const context = new TenantContextService();
    expect(
      context.runWithSystemScope(
        {
          name: 'background-job-execution',
          owner: 'BackgroundJobProcessor.process',
          reason: `Executar job global allowlisted ${BackgroundJobName.ReadyOverdueScan}`,
          subject: BackgroundJobName.ReadyOverdueScan,
        },
        () => 'dentro',
      ),
    ).toBe('dentro');
    jest.restoreAllMocks();
  });
});
