import { KitchenTicketStatus, OrderStatus } from '@prisma/client';
import {
  applyChannelDisputeEvents,
  applyChannelLogisticsEvents,
  assertRunOwned,
  drainProviderCommands,
  incomingFiscalVersionWins,
  IntegrationSyncService,
  linkChannelOrders,
  parseProviderWebhookRecords,
  PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS,
  PROVIDER_WEBHOOK_LIMITS_BY_VERSION,
  renewRunLease,
  resolveSyncLimits,
  stableStringify,
} from './integration-sync.service';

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
            updateMany: jest.fn().mockResolvedValue({ count: 0 }),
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
          $queryRaw: jest.fn().mockResolvedValue([
            {
              status: 'RUNNING',
              leaseToken: 'stale-lease',
              leaseUntil: new Date(Date.now() - 1),
            },
          ]),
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

type AnyRecord = Record<string, any>;

const CONNECTION = {
  id: 'conn-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
};

/** Politica que CONCEDE o ciclo do pedido: o caso em que efeitos locais existem. */
const SOR_POLICY_ROW = {
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: false,
  ownsKitchenTickets: true,
  ownsBilling: false,
  ownsFiscal: false,
};

function existingLink(overrides: AnyRecord = {}): AnyRecord {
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
    link?: AnyRecord | null;
    policy?: AnyRecord | null;
    dispute?: AnyRecord | null;
    productMappings?: AnyRecord[];
  } = {},
) {
  const upserts: AnyRecord[] = [];
  const linkUpdates: AnyRecord[] = [];
  const linkCreates: AnyRecord[] = [];
  const orderUpdates: AnyRecord[] = [];
  const ticketUpdates: AnyRecord[] = [];
  const deliveryUpdates: AnyRecord[] = [];
  const disputeCreates: AnyRecord[] = [];
  const disputeUpdates: AnyRecord[] = [];
  const orderCreates: AnyRecord[] = [];
  const ticketCreates: AnyRecord[] = [];
  const commandUpserts: AnyRecord[] = [];
  const tx: AnyRecord = {
    integrationAuthorityPolicy: {
      findUnique: jest.fn(async () =>
        options.policy === undefined ? SOR_POLICY_ROW : options.policy,
      ),
    },
    integrationConnection: {
      findUnique: jest.fn(async () => ({
        config: { merchantId: 'merchant-1' },
      })),
    },
    integrationMapping: {
      findMany: jest.fn(async () => options.productMappings ?? []),
    },
    channelOrderLink: {
      findUnique: jest.fn(async () =>
        options.link === undefined ? existingLink() : options.link,
      ),
      upsert: jest.fn(async (args: AnyRecord) => {
        upserts.push(args);
        return args;
      }),
      update: jest.fn(async (args: AnyRecord) => {
        linkUpdates.push(args);
        return args;
      }),
      create: jest.fn(async (args: AnyRecord) => {
        linkCreates.push(args);
        return args;
      }),
      findMany: jest.fn(async () => []),
    },
    order: {
      updateMany: jest.fn(async (args: AnyRecord) => {
        orderUpdates.push(args);
        return { count: 1 };
      }),
      create: jest.fn(async (args: AnyRecord) => {
        orderCreates.push(args);
        return { id: `order-new-${orderCreates.length}` };
      }),
    },
    orderItem: {
      create: jest.fn(async (args: AnyRecord) => ({
        id: `item-${Math.random().toString(36).slice(2, 8)}`,
        kitchenStationId: args.data.kitchenStationId ?? null,
      })),
    },
    product: {
      findMany: jest.fn(async () => [
        { id: 'product-1', kitchenStationId: 'station-1' },
      ]),
    },
    kitchenTicket: {
      updateMany: jest.fn(async (args: AnyRecord) => {
        ticketUpdates.push(args);
        return { count: 2 };
      }),
      create: jest.fn(async (args: AnyRecord) => {
        ticketCreates.push(args);
        return { id: `ticket-${ticketCreates.length}` };
      }),
    },
    kitchenTicketItem: { create: jest.fn(async (args: AnyRecord) => args) },
    providerCommandJournal: {
      upsert: jest.fn(async (args: AnyRecord) => {
        commandUpserts.push(args);
        return args;
      }),
    },
    deliveryOrder: {
      updateMany: jest.fn(async (args: AnyRecord) => {
        deliveryUpdates.push(args);
        return { count: 1 };
      }),
    },
    channelOrderDispute: {
      findUnique: jest.fn(async () =>
        options.dispute === undefined ? null : options.dispute,
      ),
      create: jest.fn(async (args: AnyRecord) => {
        disputeCreates.push(args);
        return args.data;
      }),
      update: jest.fn(async (args: AnyRecord) => {
        disputeUpdates.push(args);
        return args;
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
  };
}

function orderRecord(payload: AnyRecord) {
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
  it('os eventos DELIVERY da pagina chegam ao ChannelOrderLink e emitem order.updated', async () => {
    const h = channelTx();
    const tx: AnyRecord = {
      ...h.tx,
      $queryRaw: jest.fn(async () => [
        {
          status: 'ACTIVE',
          adapterVersion: 1,
          executionRevision: 1,
          webhookSecretRevision: 1,
        },
      ]),
      integrationExternalRecord: {
        createMany: jest.fn(async () => ({ count: 0 })),
      },
    };
    const prisma: AnyRecord = {
      $transaction: jest.fn(
        async (fn: (client: AnyRecord) => Promise<unknown>) => fn(tx),
      ),
    };
    const emitted: AnyRecord[] = [];
    const realtime: AnyRecord = {
      emitToBranch: jest.fn((tenantId, branchId, event, data) => {
        emitted.push({ tenantId, branchId, event, data });
      }),
    };
    const service = new IntegrationSyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      realtime as never,
    );

    await (service as AnyRecord).persistPage({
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
    expect(
      emitted.some(
        (call) =>
          call.event === 'order.updated' && call.data.orderId === 'order-1',
      ),
    ).toBe(true);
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
    expect(updatedSink).toContain('order-1');
  });

  it('CON conclui o pedido local como entregue, sem tocar nas comandas', async () => {
    const h = channelTx();

    await linkChannelOrders(
      h.tx as never,
      CONNECTION,
      [orderRecord({ status: 'CONCLUDED' })] as never,
      1,
    );

    expect(h.orderUpdates).toHaveLength(1);
    expect(h.orderUpdates[0].data).toEqual({ status: OrderStatus.DELIVERED });
    expect(h.ticketUpdates).toHaveLength(0);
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
  function webhookService(handleWebhook: jest.Mock) {
    const connection = {
      ...CONNECTION,
      provider: 'ifood',
      adapterVersion: 1,
      executionRevision: 1,
      webhookSecretRevision: 1,
      status: 'ACTIVE',
    };
    const service: Record<string, any> = Object.create(
      IntegrationSyncService.prototype,
    );
    service.connections = {
      findScoped: jest.fn(async () => connection),
      assertConnectionSecretScope: jest.fn(),
      assertConnectionExecutionPolicy: jest.fn(),
      context: jest.fn(() => ({ connectionId: connection.id })),
    };
    service.registry = {
      get: jest.fn(() => ({
        contractVersion: 1,
        streamContracts: [{ stream: 'orders', entityTypes: ['ORDER'] }],
        handleWebhook,
      })),
    };
    service.assertEntitled = jest.fn(async () => undefined);
    service.claimWebhook = jest.fn(async () => ({
      claimed: true,
      receiptId: 'receipt-1',
      leaseToken: 'lease-1',
    }));
    service.persistPage = jest.fn(async () => ({ persisted: 0, received: 0 }));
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
    const handleWebhook = jest.fn(async () => ({
      records: [],
      channelEvents: [disputeEvent],
    }));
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
    const handleWebhook = jest.fn(async () => []);
    const { service } = webhookService(handleWebhook);

    await service.receiveWebhook(input);

    expect(service.persistPage).toHaveBeenCalledWith(
      expect.objectContaining({ records: [], channelEvents: undefined }),
    );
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

  function scheduledPayload() {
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
    const patch = h.upserts[0]?.update ?? {};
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
    const announcements: Array<{ disputeId: string; orderId: string | null }> =
      [];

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
    expect(created.payload.metadata.disputeId).toBe('disp-1');
    // Quem emite 'channel.dispute' e o chamador, POS-commit.
    expect(announcements).toEqual([
      { disputeId: 'disp-1', orderId: 'order-1' },
    ]);
  });

  it('reentrega da MESMA disputa nao reabre nem reanuncia (status intocado)', async () => {
    const h = channelTx({
      dispute: { id: 'row-1', status: 'ACCEPTED', resolution: null },
    });
    const announcements: AnyRecord[] = [];

    await applyChannelDisputeEvents(
      h.tx as never,
      CONNECTION,
      [DISPUTE_EVENT],
      announcements as never,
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
    const announcements: AnyRecord[] = [];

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
      announcements as never,
    );

    expect(h.disputeUpdates).toHaveLength(1);
    const { where, data } = h.disputeUpdates[0];
    expect(where).toEqual({ id: 'row-1', tenantId: 'tenant-1' });
    expect(data.status).toBe('SETTLED');
    // Settlement de disputa JA respondida: a resposta fica, a resolucao entra.
    expect(data.resolution.response).toEqual({ kind: 'ACCEPT' });
    expect(data.resolution.settlement).toEqual({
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

    expect(h.tx.channelOrderDispute.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          connectionId_disputeId: {
            connectionId: 'conn-1',
            disputeId: 'd-9f3a',
          },
          tenantId: 'tenant-1',
        }),
      }),
    );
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
    const requeues: Record<string, any>[] = [];
    const prisma = {
      providerCommandJournal: {
        updateMany: jest.fn(async (args: Record<string, any>) => {
          requeues.push(args);
          return { count: 1 };
        }),
        findMany: jest.fn(async () => []),
        update: jest.fn(async () => ({})),
      },
    };
    const adapter = {
      supportedCommands: ['ACCEPT_ORDER'],
      sendCommand: jest.fn(async () => ({ kind: 'SUCCESS' as const })),
    };
    return { prisma, adapter, requeues };
  }

  it('devolve a PENDING o IN_FLIGHT mais velho que o lease ANTES de drenar', async () => {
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
        updatedAt: {
          lt: new Date(now.getTime() - PROVIDER_COMMAND_INFLIGHT_REQUEUE_MS),
        },
      },
      data: { status: 'PENDING' },
    });
    // E roda antes da eleicao dos devidos: o comando requeuado ja e elegivel
    // NESTE drain, nao so no proximo.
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
      { supportedCommands: [], sendCommand: jest.fn() } as never,
      {} as never,
      CONN,
      new Date(),
    );
    expect(h.prisma.providerCommandJournal.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * O CFM ack'd NUNCA volta no polling (o iFood nao reentrega evento
 * confirmado): se a promocao falhar depois do commit da pagina, so a
 * VARREDURA reencontra o pedido — sem ela, o docblock prometia um retry que
 * nao existia e o pedido ficava DRAFT com o parceiro ja confirmado.
 */
describe('promotePartnerConfirmed: varredura dos CFM deixados para tras', () => {
  it('promove tambem os links ainda CFM com pedido DRAFT, alem dos ids do run', async () => {
    const acceptFromPartner = jest.fn(async () => null);
    const findMany = jest.fn(async () => [{ orderId: 'order-esquecido' }]);
    const service: Record<string, any> = Object.create(
      IntegrationSyncService.prototype,
    );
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
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
          externalStatus: { in: expect.arrayContaining(['CFM', 'CONFIRMED']) },
          order: expect.objectContaining({
            OR: expect.arrayContaining([
              { status: OrderStatus.DRAFT },
              expect.objectContaining({
                channel: 'DELIVERY',
                delivery: { is: null },
                status: expect.objectContaining({
                  in: expect.arrayContaining([OrderStatus.SENT]),
                }),
              }),
            ]),
          }),
        }),
      }),
    );
    const promoted = acceptFromPartner.mock.calls.map(
      (call) => (call as Record<string, any>[])[0].orderId,
    );
    expect(promoted.sort()).toEqual(['order-do-run', 'order-esquecido']);
  });

  it('varredura fora do ar nao derruba a promocao dos ids do run', async () => {
    const acceptFromPartner = jest.fn(async () => null);
    const service: Record<string, any> = Object.create(
      IntegrationSyncService.prototype,
    );
    service.prisma = {
      channelOrderLink: {
        findMany: jest.fn(async () => {
          throw new Error('db indisponivel');
        }),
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
  const CONNECTION = {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function subject(
    options: {
      acceptAutomatic?: jest.Mock;
      findFirst?: jest.Mock;
      findManyLinks?: jest.Mock;
    } = {},
  ) {
    const acceptAutomatic =
      options.acceptAutomatic ?? jest.fn(async () => null);
    const findFirst =
      options.findFirst ??
      jest.fn(async () => ({ config: { autoAcceptOrders: true } }));
    const findManyLinks = options.findManyLinks ?? jest.fn(async () => []);
    const service: Record<string, any> = Object.create(
      IntegrationSyncService.prototype,
    );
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

    expect(acceptAutomatic.mock.calls.map((call) => call[0].orderId)).toEqual([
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
    const acceptAutomatic = jest.fn(async (input: Record<string, any>) => {
      if (input.orderId === 'order-1') throw new Error('efeito local falhou');
      return null;
    });
    const { service } = subject({ acceptAutomatic });

    await expect(
      service.autoAcceptMaterializedOrders(
        { ...CONNECTION, config: { autoAcceptOrders: true } },
        ['order-1', 'order-2'],
      ),
    ).resolves.toBeUndefined();

    // O segundo pedido nao pode pagar pelo erro do primeiro — e a sincronizacao
    // inteira (paginas, cursores, ack) nao pode cair por causa de nenhum deles.
    expect(acceptAutomatic.mock.calls.map((call) => call[0].orderId)).toEqual([
      'order-1',
      'order-2',
    ]);
  });

  it('config ilegivel neste instante degrada para o aceite manual, sem derrubar o sync', async () => {
    const findFirst = jest.fn(async () => {
      throw new Error('db indisponivel');
    });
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
    const findManyLinks = jest.fn(async () => [
      { orderId: 'order-perdido' },
      { orderId: null },
    ]);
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
    expect(findManyLinks).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          connectionId: 'conn-1',
        }),
      }),
    );
  });

  it('a varredura nao repete o pedido que ja veio no lote', async () => {
    const findManyLinks = jest.fn(async () => [{ orderId: 'order-1' }]);
    const { service, acceptAutomatic } = subject({ findManyLinks });

    await service.autoAcceptMaterializedOrders(
      { ...CONNECTION, config: { autoAcceptOrders: true } },
      ['order-1'],
    );

    expect(acceptAutomatic).toHaveBeenCalledTimes(1);
  });

  it('varredura quebrada nao impede o aceite dos pedidos do run', async () => {
    const findManyLinks = jest.fn(async () => {
      throw new Error('db indisponivel');
    });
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
  function ticker(overrides: Record<string, any> = {}) {
    const service: Record<string, any> = Object.create(
      IntegrationSyncService.prototype,
    );
    // `processPending` so consome execucoes existentes; sem nenhuma, ele cai
    // direto nos jobs satelites — que e o que este bloco mede.
    service.claimNextRun = jest.fn(async () => null);
    service.financeReconciliation = { reconcileDueConnections: jest.fn() };
    service.logisticsReporter = { reportRecentTransitions: jest.fn() };
    service.scheduledOrders = { openDuePreparations: jest.fn() };
    service.channelReviews = { syncDueConnections: jest.fn() };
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
        syncDueConnections: jest.fn(async () => {
          throw new Error('parceiro fora do ar');
        }),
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
        startPreparationForProducingOrders: jest.fn(async () => {
          ordem.push('preparo');
        }),
        dispatchDepartedOrders: jest.fn(async () => {
          ordem.push('despacho');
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
    const service = ticker({
      orderProgress: {
        startPreparationForProducingOrders: jest.fn(async () => {
          throw new Error('banco fora');
        }),
        dispatchDepartedOrders: jest.fn(),
      },
    });

    await expect(service.processPending(1)).resolves.toEqual([]);
    expect(service.orderProgress.dispatchDepartedOrders).toHaveBeenCalledTimes(
      1,
    );
  });

  it('REQUEST_DRIVER_SUCCESS da pagina vira ASSIGNED e emite delivery.updated', async () => {
    const driverUpdates: AnyRecord[] = [];
    const tx: AnyRecord = {
      $queryRaw: jest.fn(async () => [
        {
          status: 'ACTIVE',
          adapterVersion: 1,
          executionRevision: 1,
          webhookSecretRevision: 1,
        },
      ]),
      integrationExternalRecord: {
        createMany: jest.fn(async () => ({ count: 0 })),
      },
      integrationConnection: {
        findUnique: jest.fn(async () => ({
          config: { merchantId: 'merchant-1' },
        })),
      },
      channelOrderLink: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async (args: AnyRecord) => args),
        findMany: jest.fn(async () => []),
      },
      integrationAuthorityPolicy: { findUnique: jest.fn(async () => null) },
      channelOrderDispute: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async (args: AnyRecord) => args),
      },
      channelDriverRequest: {
        updateMany: jest.fn(async (args: AnyRecord) => {
          driverUpdates.push(args);
          return { count: 1 };
        }),
        findMany: jest.fn(async () => [{ deliveryOrderId: 'delivery-1' }]),
      },
    };
    const prisma: AnyRecord = {
      $transaction: jest.fn(
        async (fn: (client: AnyRecord) => Promise<unknown>) => fn(tx),
      ),
    };
    const emitted: AnyRecord[] = [];
    const realtime: AnyRecord = {
      emitToBranch: jest.fn((tenantId, branchId, event, data) => {
        emitted.push({ tenantId, branchId, event, data });
      }),
    };
    const service = new IntegrationSyncService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      realtime as never,
    );

    await (service as AnyRecord).persistPage({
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
      emitted.some(
        (call) =>
          call.event === 'delivery.updated' &&
          call.data.deliveryOrderId === 'delivery-1',
      ),
    ).toBe(true);
  });
});
