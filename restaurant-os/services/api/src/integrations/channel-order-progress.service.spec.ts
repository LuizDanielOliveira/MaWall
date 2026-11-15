import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import { Logger } from '@nestjs/common';
import {
  CHANNEL_PROGRESS_LOOKBACK_MS,
  ChannelOrderProgressService,
  SWEEP_BACKOFF_CAPACITY,
  SWEEP_LIMIT,
  SWEEP_RETRY_BASE_MS,
  SWEEP_RETRY_MAX_MS,
} from './channel-order-progress.service';
import { PARTNER_READY_EXTERNAL_STATUSES } from './provider-command-enqueue';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Os dois passos do ciclo do pedido que nao tinham chamador.
 *
 * O que estes testes prendem: cada transicao vira UM comando (chave por
 * vinculo+transicao), a eleicao exige o aceite ja confirmado no parceiro (senao
 * o startPreparation sai antes do confirm e volta 4xx definitivo), TAKEOUT
 * nunca despacha, entrega do PARCEIRO nunca despacha, e o DISPATCH_ORDER
 * (modulo Order) nao se confunde com o REPORT_DISPATCHED (modulo Logistics).
 */

type AnyRecord = Record<string, any>;

const NOW = new Date('2026-08-01T12:00:00Z');

function buildHarness(rows: AnyRecord[], existingCommand = false) {
  const upserts: AnyRecord[] = [];
  const prisma: AnyRecord = {
    $queryRaw: jest.fn(async () => rows),
    // A varredura do pronto confere o pedido de cancelamento do cliente por
    // vinculo eleito (15/11/2026). Aqui nenhum vinculo tem: a leitura volta
    // vazia e o aviso segue.
    channelOrderLink: {
      findFirst: jest.fn(() => Promise.resolve(null)),
    },
    providerCommandJournal: {
      findUnique: jest.fn(async () =>
        existingCommand ? { id: 'cmd-existente' } : null,
      ),
      upsert: jest.fn(async (args: AnyRecord) => {
        upserts.push(args);
        return args.create;
      }),
    },
  };
  const service = new ChannelOrderProgressService(prisma as never);
  return { service, prisma, upserts };
}

function linkRow(overrides: AnyRecord = {}): AnyRecord {
  return {
    linkId: 'link-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'pedido-externo-1',
    orderId: 'pedido-1',
    ...overrides,
  };
}

function sqlTextOf(prisma: AnyRecord, callIndex = 0): string {
  const query = prisma.$queryRaw.mock.calls[callIndex][0];
  return Array.isArray(query?.strings)
    ? query.strings.join(' ')
    : String(query?.sql ?? query);
}

describe('startPreparationForProducingOrders', () => {
  it('enfileira START_PREPARATION uma vez por vinculo', async () => {
    const h = buildHarness([linkRow()]);
    const result = await h.service.startPreparationForProducingOrders(NOW);

    expect(result).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
    const create = h.upserts[0].create;
    expect(create.type).toBe(ProviderCommandType.START_PREPARATION);
    expect(create.tenantId).toBe('tenant-1');
    expect(create.requestedBy).toBe('producao-iniciada');
    expect(create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        connectionId: 'conn-1',
        merchantRef: 'merchant-1',
        externalId: 'pedido-externo-1',
        type: ProviderCommandType.START_PREPARATION,
      }),
    );
    // Contrato do diario: nunca reabre comando existente.
    expect(h.upserts[0].update).toEqual({});
  });

  it('comando ja no diario nao e reenfileirado (varredura idempotente)', async () => {
    const h = buildHarness([linkRow()], true);
    const result = await h.service.startPreparationForProducingOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0, deferred: 0 });
    expect(h.upserts).toHaveLength(0);
  });

  it('o marco e a EXISTENCIA da comanda — nao um passe OPEN->IN_PREPARATION', async () => {
    // Os tres caminhos que abrem comanda de canal criam o ticket ja
    // IN_PREPARATION; um gancho no passe do KDS cobriria zero pedidos reais.
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain('FROM "KitchenTicket"');
    // A eleicao nao olha o STATUS da comanda — so a existencia dela.
    expect(sql).not.toContain('ticket."status"');
  });

  it('pedido SEM etapa de preparo tambem entra: o marco vira o aceite', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain('"kitchenStationId" IS NOT NULL');
  });

  it('so elege quando o ACCEPT_ORDER ja consta SUCCEEDED (ou nem existe)', async () => {
    // Enfileirado junto com o aceite, os dois nascem com o mesmo createdAt (o
    // default(now()) do Postgres e o relogio da TRANSACAO) e o drain manda em
    // ordem indefinida: metade das vezes o startPreparation sairia antes do
    // confirm e voltaria 4xx PERMANENT — REJECTED, sem retentativa.
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain(`aceite."type" = 'ACCEPT_ORDER'`);
    expect(sql).toContain(`aceite."status" <> 'SUCCEEDED'`);
  });

  it('DRAFT e CANCELLED ficam de fora', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain(`pedido."status" NOT IN ('DRAFT'`);
  });

  it('AGENDADO nunca anuncia preparo antes da hora: a eleicao exige preparationStartAt vencido', async () => {
    // Criterio literal da homologacao ("nunca antecipar o preparo"). O ramo
    // "sem etapa de preparo" elegia no aceite, e um agendado sem praca de
    // producao mandava startPreparation horas antes da hora combinada.
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain('link."preparationStartAt" IS NULL');
    expect(sql).toContain('link."preparationStartAt" <=');
    const query = h.prisma.$queryRaw.mock.calls[0][0];
    expect(query.values).toContainEqual(NOW);
  });

  it('matriz que nega comanda ainda anuncia preparo: o tick de agendados carimba preparationHandledAt', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain(
      'link."preparationHandledAt" IS NOT NULL',
    );
  });
});

/**
 * Em TAKEOUT e DINE_IN o aviso de pronto e OBRIGATORIO no parceiro. O unico
 * gatilho era o botao do passe, que o operador nao viu no ensaio do sandbox
 * (22/08): o pedido ficou "em preparo" no iFood para sempre.
 */
describe('notifyReadyForPickupOrders', () => {
  it('enfileira READY_TO_PICKUP uma vez por pedido pronto de retirada/salao', async () => {
    const h = buildHarness([linkRow()]);
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0].create.type).toBe(ProviderCommandType.READY_TO_PICKUP);
    expect(h.upserts[0].create.requestedBy).toBe('producao-concluida');
    // Mesma chave da rota manual do passe: os dois nunca mandam dois.
    expect(h.upserts[0].create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        connectionId: 'conn-1',
        merchantRef: 'merchant-1',
        externalId: 'pedido-externo-1',
        type: ProviderCommandType.READY_TO_PICKUP,
      }),
    );
  });

  it('so retirada/salao, so producao terminada, so depois da hora do agendado, so com aceite confirmado', async () => {
    const h = buildHarness([]);
    await h.service.notifyReadyForPickupOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain(`pedido."channel" IN ('TAKEAWAY'`);
    expect(sql).toContain(`'DINE_IN'`);
    expect(sql).toContain(`pedido."status" IN ('READY'`);
    expect(sql).toContain('link."preparationStartAt" <=');
    expect(sql).toContain(`cmd."type" = 'READY_TO_PICKUP'`);
    expect(sql).toContain(`aceite."status" <> 'SUCCEEDED'`);
  });

  it('comando ja no diario (botao do passe) nao e reenfileirado', async () => {
    const h = buildHarness([linkRow()], true);
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0, deferred: 0 });
    expect(h.upserts).toHaveLength(0);
  });
});

describe('dispatchDepartedOrders', () => {
  it('enfileira DISPATCH_ORDER com o corpo do contrato de frota propria', async () => {
    const h = buildHarness([linkRow()]);
    const result = await h.service.dispatchDepartedOrders(NOW);

    expect(result).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
    const create = h.upserts[0].create;
    expect(create.type).toBe(ProviderCommandType.DISPATCH_ORDER);
    expect(create.payload).toEqual({ deliveredBy: 'MERCHANT' });
    expect(create.requestedBy).toBe('saiu-para-entrega');
  });

  it('entrega do PARCEIRO nunca despacha daqui', async () => {
    const h = buildHarness([]);
    await h.service.dispatchDepartedOrders(NOW);
    // deliveredBy NULL conta como entrega propria (o payload nem sempre traz o
    // campo) — a mesma regra do aceite e do reporte reverso.
    expect(sqlTextOf(h.prisma)).toContain(
      `(link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)`,
    );
  });

  it('TAKEOUT e DINE_IN usam readyToPickup, nunca dispatch: so DELIVERY despacha', async () => {
    const h = buildHarness([]);
    await h.service.dispatchDepartedOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain(`pedido."channel" = 'DELIVERY'`);
  });

  it('a chave do DISPATCH_ORDER e diferente da do REPORT_DISPATCHED', async () => {
    // Os dois saem do mesmo momento real (a frota propria saiu) e nao podem se
    // dedupicar: um move a maquina de estados do pedido (modulo Order), o outro
    // alimenta o rastreio do cliente (modulo Logistics).
    const h = buildHarness([linkRow()]);
    await h.service.dispatchDepartedOrders(NOW);
    const alvo = {
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'pedido-externo-1',
    };
    expect(h.upserts[0].create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        ...alvo,
        type: ProviderCommandType.DISPATCH_ORDER,
      }),
    );
    expect(h.upserts[0].create.idempotencyKey).not.toBe(
      deriveCommandIdempotencyKey({
        ...alvo,
        type: ProviderCommandType.REPORT_DISPATCHED,
      }),
    );
  });

  it('a janela e larga: um ciclo perdido nao perde o despacho', async () => {
    expect(CHANNEL_PROGRESS_LOOKBACK_MS).toBe(24 * 60 * 60_000);
    const h = buildHarness([]);
    await h.service.dispatchDepartedOrders(NOW);
    const bind = h.prisma.$queryRaw.mock.calls[0][0].values[0] as Date;
    expect(bind.getTime()).toBe(NOW.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
  });
});

/**
 * NENHUM VINCULO SEGURA A FILA DOS OUTROS (27/09/2026).
 *
 * A suite de integracao mediu a fila presa: 300 vinculos elegiveis de uma
 * fixture na frente do pedido do piloto do iFood, 50 por rodada. E o codigo
 * mostrava mais duas formas de prender a fila, piores em producao: vinculo
 * RECUSADO (sem permissao de producao) nunca sai da eleicao, e um upsert que
 * LANCA aborta a varredura inteira. Estes casos prendem o conserto: erro por
 * item, recuo que dobra e volta sozinho, memoria limitada, eleicao justa por
 * conexao. A justica da eleicao em si (o SQL) e provada contra o Postgres em
 * `channel-order-progress.integration.spec.ts`.
 */
describe('fila das varreduras: erro por item, recuo e eleicao justa', () => {
  const at = (ms: number) => new Date(NOW.getTime() + ms);

  type QueueRow = {
    linkId: string;
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    externalId: string;
    orderId: string;
  };
  type JournalUpsert = {
    create: { externalId: string };
    update: Record<string, never>;
  };
  type SqlQuery = { values: unknown[] };
  type Grants = { mayProcessOrder: () => Promise<boolean> };

  const queueRow = (overrides: Partial<QueueRow> = {}): QueueRow => ({
    linkId: 'link-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'pedido-externo-1',
    orderId: 'pedido-1',
    ...overrides,
  });

  /** Os ids que a eleicao excluiu por recuo: o unico bind que e array. */
  function waitingIn(query: SqlQuery): string[] {
    const arrays = query.values.filter((value): value is string[] =>
      Array.isArray(value),
    );
    expect(arrays).toHaveLength(1);
    return arrays[0];
  }

  /**
   * Um banco de mentira que RESPEITA o que a varredura pede: exclui os ids do
   * `ANY(...)` e corta no teto. Sem isso o duble devolveria o vinculo em recuo
   * e o teste mediria outra coisa.
   */
  function buildQueueHarness(
    rows: QueueRow[],
    options: { limit?: number; grants?: Grants } = {},
  ) {
    const limit = options.limit ?? SWEEP_LIMIT;
    const upserts: JournalUpsert[] = [];
    const failing = new Set<string>();
    const queryRaw = jest.fn((query: SqlQuery) => {
      const waiting = new Set(waitingIn(query));
      return Promise.resolve(
        rows.filter((row) => !waiting.has(row.linkId)).slice(0, limit),
      );
    });
    const upsert = jest.fn((args: JournalUpsert) => {
      if (failing.has(args.create.externalId)) {
        return Promise.reject(
          Object.assign(new Error('revisao trocada: detalhe interno'), {
            code: 'P2010',
          }),
        );
      }
      upserts.push(args);
      return Promise.resolve(args.create);
    });
    const prisma = {
      $queryRaw: queryRaw,
      providerCommandJournal: {
        findUnique: jest.fn(() => Promise.resolve(null)),
        upsert,
      },
      integrationExternalRecord: {
        findFirst: jest.fn(() => Promise.resolve(null)),
      },
    };
    const service = new ChannelOrderProgressService(
      prisma as never,
      options.grants as never,
    );
    const waitingAt = (callIndex: number) =>
      waitingIn(queryRaw.mock.calls[callIndex][0]);
    const enqueued = () => upserts.map((args) => args.create.externalId);
    return { service, upsert, failing, waitingAt, enqueued };
  }

  /** A ultima linha de log estruturado, lida como objeto. */
  function loggedAt(index: number): Record<string, unknown> {
    const line = warn.mock.calls.at(index)?.[0] as string;
    return JSON.parse(line) as Record<string, unknown>;
  }

  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('um vinculo que lanca nao derruba a rodada: os outros seguem', async () => {
    const h = buildQueueHarness([
      queueRow({ linkId: 'link-ruim', externalId: 'ruim' }),
      queueRow({ linkId: 'link-bom', externalId: 'bom' }),
    ]);
    h.failing.add('ruim');

    const result = await h.service.startPreparationForProducingOrders(NOW);

    expect(result).toEqual({ scanned: 2, enqueued: 1, deferred: 1 });
    expect(h.enqueued()).toEqual(['bom']);
    // Log estruturado com o que se investiga — e sem a mensagem do erro, que
    // pode carregar dado de banco.
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = loggedAt(0);
    expect(logged).toMatchObject({
      event: 'channel_progress_enqueue_failed',
      type: ProviderCommandType.START_PREPARATION,
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
      linkId: 'link-ruim',
      code: 'P2010',
      failures: 1,
      retryAt: at(SWEEP_RETRY_BASE_MS).toISOString(),
    });
    expect(JSON.stringify(logged)).not.toContain('detalhe interno');
  });

  it('o vinculo com erro sai da eleicao pelo recuo, que dobra a cada falha e volta sozinho', async () => {
    const h = buildQueueHarness([queueRow({ linkId: 'link-ruim' })]);
    h.failing.add('pedido-externo-1');
    const base = SWEEP_RETRY_BASE_MS;

    await h.service.startPreparationForProducingOrders(NOW); // falha 1: 1 min
    await h.service.startPreparationForProducingOrders(at(base - 1));
    expect(h.waitingAt(1)).toEqual(['link-ruim']);
    await h.service.startPreparationForProducingOrders(at(base)); // falha 2: 2 min
    expect(h.waitingAt(2)).toEqual([]);
    await h.service.startPreparationForProducingOrders(at(base + 2 * base - 1));
    expect(h.waitingAt(3)).toEqual(['link-ruim']);
    await h.service.startPreparationForProducingOrders(at(3 * base)); // falha 3
    expect(h.waitingAt(4)).toEqual([]);
    expect(h.upsert).toHaveBeenCalledTimes(3);
  });

  it('o recuo tem teto: nunca mais que SWEEP_RETRY_MAX_MS entre tentativas', async () => {
    const h = buildQueueHarness([queueRow({ linkId: 'link-ruim' })]);
    h.failing.add('pedido-externo-1');
    let now = NOW.getTime();
    let lastDelay = 0;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await h.service.startPreparationForProducingOrders(new Date(now));
      lastDelay = Date.parse(String(loggedAt(-1).retryAt)) - now;
      now += lastDelay;
    }
    expect(lastDelay).toBe(SWEEP_RETRY_MAX_MS);
  });

  it('recusado em producao (sem permissao) recua em vez de ficar no topo da fila', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const grants = { mayProcessOrder: jest.fn(() => Promise.resolve(false)) };
      const h = buildQueueHarness(
        [queueRow({ linkId: 'link-sem-permissao' })],
        {
          grants,
        },
      );

      const first = await h.service.dispatchDepartedOrders(NOW);
      expect(first).toEqual({ scanned: 1, enqueued: 0, deferred: 1 });
      expect(h.enqueued()).toEqual([]);

      const second = await h.service.dispatchDepartedOrders(at(1_000));
      expect(h.waitingAt(1)).toEqual(['link-sem-permissao']);
      expect(second).toEqual({ scanned: 0, enqueued: 0, deferred: 0 });
      expect(grants.mayProcessOrder).toHaveBeenCalledTimes(1);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('o recuo e por transicao: falhar o despacho nao tira o vinculo da eleicao do preparo', async () => {
    const h = buildQueueHarness([queueRow({ linkId: 'link-1' })]);
    h.failing.add('pedido-externo-1');
    await h.service.dispatchDepartedOrders(NOW);
    h.failing.clear();

    const result = await h.service.startPreparationForProducingOrders(
      at(1_000),
    );
    expect(h.waitingAt(1)).toEqual([]);
    expect(result).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
  });

  it('enfileirado depois do recuo, o vinculo esquece a falha', async () => {
    const h = buildQueueHarness([queueRow({ linkId: 'link-1' })]);
    h.failing.add('pedido-externo-1');
    await h.service.startPreparationForProducingOrders(NOW);
    h.failing.clear();
    const later = at(SWEEP_RETRY_BASE_MS);
    expect(await h.service.startPreparationForProducingOrders(later)).toEqual({
      scanned: 1,
      enqueued: 1,
      deferred: 0,
    });
    // Nada mais em recuo: a proxima rodada nao exclui ninguem.
    await h.service.startPreparationForProducingOrders(later);
    expect(h.waitingAt(2)).toEqual([]);
  });

  it('SWEEP_LIMIT vinculos que falham nao seguram o proximo: na rodada seguinte ele e eleito', async () => {
    const veneno = Array.from({ length: SWEEP_LIMIT }, (_, index) =>
      queueRow({ linkId: `veneno-${index}`, externalId: `veneno-${index}` }),
    );
    const novo = queueRow({ linkId: 'link-novo', externalId: 'novo' });
    const h = buildQueueHarness([...veneno, novo]);
    for (const row of veneno) h.failing.add(row.externalId);

    // Rodada 1: as 50 vagas sao dos 50 que falham; nenhum derruba a rodada.
    expect(await h.service.startPreparationForProducingOrders(NOW)).toEqual({
      scanned: SWEEP_LIMIT,
      enqueued: 0,
      deferred: SWEEP_LIMIT,
    });
    // Rodada 2: os 50 estao em recuo, e o novo e eleito e enfileirado.
    expect(
      await h.service.startPreparationForProducingOrders(at(1_000)),
    ).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
    expect(h.enqueued()).toEqual(['novo']);
  });

  it('a memoria do recuo e limitada: acima do teto sai quem recuou ha mais tempo', async () => {
    const rows = Array.from({ length: SWEEP_BACKOFF_CAPACITY + 1 }, (_, i) =>
      queueRow({ linkId: `veneno-${i}`, externalId: `veneno-${i}` }),
    );
    const h = buildQueueHarness(rows, { limit: Number.POSITIVE_INFINITY });
    for (const row of rows) h.failing.add(row.externalId);

    await h.service.startPreparationForProducingOrders(NOW);
    await h.service.startPreparationForProducingOrders(at(1_000));

    const waiting = h.waitingAt(1);
    expect(waiting).toHaveLength(SWEEP_BACKOFF_CAPACITY);
    expect(waiting).not.toContain('veneno-0');
    expect(waiting).toContain(`veneno-${SWEEP_BACKOFF_CAPACITY}`);
  });

  it('eleicao justa: o posto por conexao ordena antes da idade, nas tres varreduras', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    await h.service.notifyReadyForPickupOrders(NOW);
    await h.service.dispatchDepartedOrders(NOW);
    for (const [index, electedAt] of [
      'link."createdAt" AS "electedAt"',
      'link."createdAt" AS "electedAt"',
      'entrega."dispatchedAt" AS "electedAt"',
    ].entries()) {
      const sql = sqlTextOf(h.prisma, index).replace(/\s+/g, ' ');
      expect(sql).toContain(electedAt);
      expect(sql).toContain(
        'ROW_NUMBER() OVER ( PARTITION BY candidato."connectionId" ORDER BY candidato."electedAt" ASC, candidato."linkId" ASC )',
      );
      expect(sql).toContain(
        'ORDER BY eleito."connectionRank" ASC, eleito."electedAt" ASC, eleito."linkId" ASC',
      );
      expect(sql).toContain(`LIMIT ${SWEEP_LIMIT}`);
      expect(sql).toContain('AND NOT (link."id" = ANY(');
    }
  });
});

/**
 * NADA AVISA O PARCEIRO COM CANCELAMENTO ABERTO, E A JANELA CONTA DO PREPARO
 * (pronto pelo tempo, 15/11/2026).
 *
 * O SQL das tres clausulas novas e provado aqui pelo texto e contra o Postgres
 * em `channel-order-progress.integration.spec.ts`. O pedido de cancelamento do
 * CLIENTE e conferido por vinculo eleito, com a funcao da lista: estes casos
 * prendem que ele segura sem recuar, solta com a negativa e so le o diario do
 * vinculo que tem o pedido na linha do tempo.
 */
describe('notifyReadyForPickupOrders: cancelamento aberto e janela do preparo', () => {
  type PickupRow = {
    linkId: string;
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
    externalId: string;
    orderId: string;
  };
  type StoredLink = {
    connectionId: string;
    externalId: string;
    externalStatus: string;
    logisticsEvents: Array<{ fullCode: string; at: string }>;
  };
  type LinkWhere = {
    id?: string;
    tenantId?: string;
    branchId?: string;
    logisticsEvents?: { array_contains?: Array<{ fullCode: string }> };
  };
  type DecisionRow = {
    id: string;
    type: ProviderCommandType;
    status: ProviderCommandStatus;
    createdAt: Date;
    lastError: string | null;
    abandonReason: string | null;
  };
  type PickupUpsert = {
    create: { externalId: string; type: ProviderCommandType };
    update: Record<string, never>;
  };
  type SqlQuery = { strings: readonly string[]; values: unknown[] };

  const REQUESTED = {
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: '2026-08-01T11:30:00.000Z',
  };

  const pickupRow = (linkId: string): PickupRow => ({
    linkId,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: `externo-${linkId}`,
    orderId: `pedido-${linkId}`,
  });

  const storedLink = (
    linkId: string,
    logisticsEvents: StoredLink['logisticsEvents'],
  ): StoredLink => ({
    connectionId: 'conn-1',
    externalId: `externo-${linkId}`,
    externalStatus: 'CONFIRMED',
    logisticsEvents,
  });

  /**
   * Um banco de mentira que respeita o filtro do Json: o vinculo so volta
   * quando a linha do tempo dele TEM o pedido do cliente, como o
   * `array_contains` faria no Postgres.
   */
  function buildPickupHarness(
    rows: PickupRow[],
    links: Record<string, StoredLink>,
    decisions: DecisionRow[] = [],
  ) {
    const upserts: PickupUpsert[] = [];
    const queryRaw = jest.fn((query: SqlQuery) => {
      void query;
      return Promise.resolve(rows);
    });
    const linkFindFirst = jest.fn((args: { where: LinkWhere }) => {
      const link = args.where.id ? links[args.where.id] : undefined;
      if (
        !link ||
        args.where.tenantId !== 'tenant-1' ||
        args.where.branchId !== 'branch-1'
      ) {
        return Promise.resolve(null);
      }
      const wanted = args.where.logisticsEvents?.array_contains ?? [];
      const has = wanted.every((entry) =>
        link.logisticsEvents.some((event) => event.fullCode === entry.fullCode),
      );
      return Promise.resolve(has ? link : null);
    });
    const decisionsFindMany = jest.fn(() => Promise.resolve(decisions));
    const upsert = jest.fn((args: PickupUpsert) => {
      upserts.push(args);
      return Promise.resolve(args.create);
    });
    const prisma = {
      $queryRaw: queryRaw,
      channelOrderLink: { findFirst: linkFindFirst },
      providerCommandJournal: {
        findUnique: jest.fn(() => Promise.resolve(null)),
        findMany: decisionsFindMany,
        upsert,
      },
      integrationExternalRecord: {
        findFirst: jest.fn(() => Promise.resolve(null)),
      },
    };
    const service = new ChannelOrderProgressService(prisma as never);
    const sqlAt = (callIndex: number) =>
      queryRaw.mock.calls[callIndex][0].strings.join(' ');
    const enqueued = () => upserts.map((args) => args.create.externalId);
    return {
      service,
      queryRaw,
      linkFindFirst,
      decisionsFindMany,
      upsert,
      sqlAt,
      enqueued,
    };
  }

  it('a janela conta do inicio do preparo: o agendado criado ha mais de 24 h volta a ser eleito', async () => {
    const h = buildPickupHarness([], {});
    await h.service.notifyReadyForPickupOrders(NOW);
    const sql = h.sqlAt(0).replace(/\s+/g, ' ');
    expect(sql).toContain(
      'COALESCE(link."preparationStartAt", link."createdAt") >=',
    );
    expect(sql).not.toContain('AND link."createdAt" >=');
    // O primeiro bind continua sendo o comeco da janela.
    const since = h.queryRaw.mock.calls[0][0].values[0] as Date;
    expect(since.getTime()).toBe(NOW.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
  });

  it('o parceiro ja publicou o pronto: fora da eleicao, nos tres vocabularios', async () => {
    const h = buildPickupHarness([], {});
    await h.service.notifyReadyForPickupOrders(NOW);
    const sql = h.sqlAt(0);
    expect(sql).toContain('link."externalStatus" NOT IN (');
    for (const status of PARTNER_READY_EXTERNAL_STATUSES) {
      expect(sql).toContain(`'${status}'`);
    }
  });

  it('nosso REQUEST_CANCELLATION em PENDING ou IN_FLIGHT: fora da eleicao', async () => {
    const h = buildPickupHarness([], {});
    await h.service.notifyReadyForPickupOrders(NOW);
    const sql = h.sqlAt(0).replace(/\s+/g, ' ');
    expect(sql).toContain(
      `cancelamento."type" = 'REQUEST_CANCELLATION'::"ProviderCommandType"`,
    );
    expect(sql).toContain(
      `cancelamento."status" IN ('PENDING'::"ProviderCommandStatus", 'IN_FLIGHT'::"ProviderCommandStatus")`,
    );
  });

  it('as clausulas so restringem a varredura do pronto: preparo e despacho ficam como estavam', async () => {
    const h = buildPickupHarness([], {});
    await h.service.startPreparationForProducingOrders(NOW);
    await h.service.dispatchDepartedOrders(NOW);
    for (const index of [0, 1]) {
      const sql = h.sqlAt(index);
      expect(sql).not.toContain('COALESCE(link."preparationStartAt"');
      expect(sql).not.toContain('cancelamento."type"');
    }
    expect(h.linkFindFirst).not.toHaveBeenCalled();
  });

  it('o cliente pediu cancelamento e ninguem respondeu: segura, sem recuar', async () => {
    const h = buildPickupHarness(
      [pickupRow('com-pedido'), pickupRow('sem-pedido')],
      {
        'com-pedido': storedLink('com-pedido', [REQUESTED]),
        'sem-pedido': storedLink('sem-pedido', []),
      },
    );

    const first = await h.service.notifyReadyForPickupOrders(NOW);
    expect(first).toEqual({ scanned: 2, enqueued: 1, deferred: 0 });
    expect(h.enqueued()).toEqual(['externo-sem-pedido']);
    // A leitura do vinculo leva a conta, a filial e o filtro do Json.
    expect(h.linkFindFirst.mock.calls[0][0].where).toEqual({
      id: 'com-pedido',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      logisticsEvents: {
        array_contains: [{ fullCode: 'CONSUMER_CANCELLATION_REQUESTED' }],
      },
    });
    // So o vinculo com o pedido na linha do tempo le as decisoes da loja.
    expect(h.decisionsFindMany).toHaveBeenCalledTimes(1);

    // Segurado nao recua: a rodada seguinte nao o exclui da eleicao.
    await h.service.notifyReadyForPickupOrders(new Date(NOW.getTime() + 1_000));
    const waiting = h.queryRaw.mock.calls[1][0].values.filter(
      (value): value is string[] => Array.isArray(value),
    );
    expect(waiting).toEqual([[]]);
  });

  it('a loja aceitou o cancelamento do cliente: segura', async () => {
    const h = buildPickupHarness(
      [pickupRow('aceito')],
      { aceito: storedLink('aceito', [REQUESTED]) },
      [
        {
          id: 'decisao-1',
          type: 'ACCEPT_CONSUMER_CANCELLATION' as ProviderCommandType,
          status: ProviderCommandStatus.SUCCEEDED,
          createdAt: new Date('2026-08-01T11:31:00.000Z'),
          lastError: null,
          abandonReason: null,
        },
      ],
    );
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0, deferred: 0 });
    expect(h.upsert).not.toHaveBeenCalled();
  });

  it('a loja negou o cancelamento do cliente: o aviso sai', async () => {
    const h = buildPickupHarness(
      [pickupRow('negado')],
      { negado: storedLink('negado', [REQUESTED]) },
      [
        {
          id: 'decisao-1',
          type: 'DENY_CONSUMER_CANCELLATION' as ProviderCommandType,
          status: ProviderCommandStatus.SUCCEEDED,
          createdAt: new Date('2026-08-01T11:31:00.000Z'),
          lastError: null,
          abandonReason: null,
        },
      ],
    );
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
    expect(h.enqueued()).toEqual(['externo-negado']);
  });

  it('o parceiro publicou a negativa: o aviso sai', async () => {
    const h = buildPickupHarness([pickupRow('negado-la')], {
      'negado-la': storedLink('negado-la', [
        REQUESTED,
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-08-01T11:35:00.000Z',
        },
      ]),
    });
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 1, deferred: 0 });
  });

  it('a conferencia que lanca e erro do vinculo: recua e nao leva a rodada junto', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      const h = buildPickupHarness(
        [pickupRow('quebrado'), pickupRow('bom')],
        {},
      );
      h.linkFindFirst.mockImplementationOnce(() =>
        Promise.reject(new Error('leitura caiu')),
      );
      const result = await h.service.notifyReadyForPickupOrders(NOW);
      expect(result).toEqual({ scanned: 2, enqueued: 1, deferred: 1 });
      expect(h.enqueued()).toEqual(['externo-bom']);
    } finally {
      warn.mockRestore();
    }
  });

  it('as outras varreduras nunca conferem o cancelamento do cliente', async () => {
    const h = buildPickupHarness([pickupRow('preparo')], {
      preparo: storedLink('preparo', [REQUESTED]),
    });
    await h.service.startPreparationForProducingOrders(NOW);
    expect(h.linkFindFirst).not.toHaveBeenCalled();
    expect(h.enqueued()).toEqual(['externo-preparo']);
  });
});

/**
 * O cabecalho e documentacao operacional: e o primeiro lugar que alguem le ao
 * investigar por que a homologacao reprovou o passo de despacho, ou por que o
 * cliente do iFood viu "saiu para entrega" duas vezes.
 */
describe('cabecalho honesto do servico', () => {
  const source = readFileSync(
    join(__dirname, 'channel-order-progress.service.ts'),
    'utf8',
  );

  it('explica por que o marco NAO e o passe do KDS', () => {
    expect(source).toContain('POR QUE VARREDURA, E NAO GANCHO NO KDS');
  });

  it('documenta a diferenca para o REPORT_DISPATCHED da logistica reversa', () => {
    expect(source).toContain('REPORT_DISPATCHED');
    expect(source).toContain('goingToDestination');
    expect(source).toContain('/order/v1.0/orders/{id}/');
  });
});
