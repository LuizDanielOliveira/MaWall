import { ProviderCommandType } from '@prisma/client';
import {
  AVAILABILITY_OSCILLATION_LIMIT,
  AVAILABILITY_OSCILLATION_WINDOW_MS,
  ChannelAvailabilityService,
  decideCatalogAvailabilityCommand,
} from './channel-availability.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * O 86 que atravessa a porta.
 *
 * O que estes testes prendem: produto que esgota aqui sai do ar no parceiro;
 * pausar duas vezes nao gera dois comandos; despausar o que nunca foi pausado
 * nao gera comando nenhum; a SEGUNDA pausa do mesmo item (depois de um resume)
 * gera chave NOVA — sem isso o upsert a engoliria e o item ficaria vendendo
 * esgotado para sempre; e a oscilacao tem freio.
 */

const NOW = new Date('2026-08-01T12:00:00Z');
const PAUSE = ProviderCommandType.PAUSE_CATALOG_ITEM;
const RESUME = ProviderCommandType.RESUME_CATALOG_ITEM;

describe('decideCatalogAvailabilityCommand', () => {
  it('item publicado nasce DISPONIVEL: pausar enfileira, despausar nao', () => {
    expect(
      decideCatalogAvailabilityCommand({
        history: [],
        desired: PAUSE,
        emittedOfDesired: 0,
        now: NOW,
      }),
    ).toEqual({ action: 'ENQUEUE', attemptEpoch: 0 });

    // "Estado atual igual nao enfileira": o item nunca foi pausado, entao nao
    // ha o que retomar. Enfileirar aqui gastaria cota do parceiro para dizer o
    // que ele ja sabe.
    expect(
      decideCatalogAvailabilityCommand({
        history: [],
        desired: RESUME,
        emittedOfDesired: 0,
        now: NOW,
      }),
    ).toEqual({ action: 'SKIP', reason: 'ALREADY_IN_STATE' });
  });

  it('pausar duas vezes nao gera dois comandos', () => {
    expect(
      decideCatalogAvailabilityCommand({
        history: [{ type: PAUSE, createdAt: NOW }],
        desired: PAUSE,
        emittedOfDesired: 1,
        now: NOW,
      }),
    ).toEqual({ action: 'SKIP', reason: 'ALREADY_IN_STATE' });
  });

  it('a virada de volta enfileira com a EPOCA seguinte (chave nova)', () => {
    // Sem a epoca, a segunda pausa deste item teria a chave da primeira e o
    // upsert do diario a descartaria em silencio.
    expect(
      decideCatalogAvailabilityCommand({
        history: [
          { type: RESUME, createdAt: NOW },
          { type: PAUSE, createdAt: NOW },
        ],
        desired: PAUSE,
        emittedOfDesired: 1,
        now: NOW,
      }),
    ).toEqual({ action: 'ENQUEUE', attemptEpoch: 1 });
  });

  it('freio de oscilacao: passado o teto na janela, para de propagar', () => {
    const history = Array.from(
      { length: AVAILABILITY_OSCILLATION_LIMIT },
      (_, index) => ({
        type: index % 2 === 0 ? RESUME : PAUSE,
        createdAt: new Date(NOW.getTime() - index * 60_000),
      }),
    );
    expect(
      decideCatalogAvailabilityCommand({
        history,
        desired: PAUSE,
        emittedOfDesired: 3,
        now: NOW,
      }),
    ).toEqual({ action: 'SKIP', reason: 'OSCILLATION_GUARD' });
  });

  it('viradas FORA da janela nao contam para o freio', () => {
    const old = new Date(
      NOW.getTime() - AVAILABILITY_OSCILLATION_WINDOW_MS - 1,
    );
    const history = Array.from(
      { length: AVAILABILITY_OSCILLATION_LIMIT + 4 },
      (_, index) => ({
        type: index % 2 === 0 ? RESUME : PAUSE,
        createdAt: old,
      }),
    );
    expect(
      decideCatalogAvailabilityCommand({
        history,
        desired: PAUSE,
        emittedOfDesired: 5,
        now: NOW,
      }),
    ).toEqual({ action: 'ENQUEUE', attemptEpoch: 5 });
  });
});

type AnyRecord = Record<string, any>;

function buildHarness(
  options: {
    mappings?: AnyRecord[];
    history?: AnyRecord[];
    emitted?: number;
    /** Conexoes com preco PROPRIO para o produto (ProductChannelPrice). */
    priceOverrides?: string[];
  } = {},
) {
  const upserts: AnyRecord[] = [];
  const audits: AnyRecord[] = [];
  const db: AnyRecord = {
    integrationMapping: {
      findMany: jest.fn(async () => options.mappings ?? []),
    },
    productChannelPrice: {
      findMany: jest.fn(async () =>
        (options.priceOverrides ?? []).map((connectionId) => ({
          connectionId,
        })),
      ),
    },
    providerCommandJournal: {
      findMany: jest.fn(async () => options.history ?? []),
      count: jest.fn(async () => options.emitted ?? 0),
      upsert: jest.fn(async (args: AnyRecord) => {
        upserts.push(args);
        return args.create;
      }),
    },
  };
  const audit: AnyRecord = {
    createWithin: jest.fn(async (_tx: unknown, input: AnyRecord) => {
      audits.push(input);
      return input;
    }),
  };
  const service = new ChannelAvailabilityService(db as never, audit as never);
  return { service, db, audit, upserts, audits };
}

const SCOPE = { tenantId: 'tenant-1', branchId: 'branch-1' };
const CONTEXT = {
  reason: 'Estoque zerado (blindagem da filial)',
  actorId: 'user-1',
  requestedBy: 'estoque-sem-lastro',
};

function publishedMapping(overrides: AnyRecord = {}): AnyRecord {
  return {
    connectionId: 'conn-1',
    externalId: 'produto-1',
    localEntityId: 'produto-1',
    connection: { config: { merchantId: 'merchant-1' } },
    ...overrides,
  };
}

describe('ChannelAvailabilityService.propagatePrice', () => {
  const PRICE_CONTEXT = {
    reason: 'Preco alterado no cadastro',
    actorId: 'user-1',
    requestedBy: 'cardapio',
  };

  it('produto sem vinculo nao faz nada — nem auditoria', async () => {
    const h = buildHarness({ mappings: [] });
    const result = await h.service.propagatePrice(
      h.db as never,
      SCOPE,
      'produto-1',
      1990,
      PRICE_CONTEXT,
    );
    expect(result).toEqual({ enqueued: 0, outcomes: [] });
    expect(h.audits).toHaveLength(0);
  });

  it('preco invalido nem consulta o banco', async () => {
    const h = buildHarness({ mappings: [publishedMapping()] });
    await h.service.propagatePrice(
      h.db as never,
      SCOPE,
      'produto-1',
      12.5,
      PRICE_CONTEXT,
    );
    await h.service.propagatePrice(
      h.db as never,
      SCOPE,
      'produto-1',
      -1,
      PRICE_CONTEXT,
    );
    expect(h.db.integrationMapping.findMany).not.toHaveBeenCalled();
  });

  it('produto publicado por nos => UPDATE_CATALOG_ITEM_PRICE com o preco no payload', async () => {
    const h = buildHarness({ mappings: [publishedMapping()], emitted: 2 });
    const result = await h.service.propagatePrice(
      h.db as never,
      SCOPE,
      'produto-1',
      1990,
      PRICE_CONTEXT,
    );

    expect(result.enqueued).toBe(1);
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0].create).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      externalId: 'produto-1',
      type: 'UPDATE_CATALOG_ITEM_PRICE',
      payload: { priceCents: 1990, reason: 'Preco alterado no cadastro' },
      requestedBy: 'cardapio',
    });
    // Epoca = quantos comandos de preco ja sairam para o par: a terceira
    // mudanca ganha chave nova em vez de ser engolida pelo upsert.
    expect(h.upserts[0].create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        connectionId: 'conn-1',
        merchantRef: 'merchant-1',
        externalId: 'produto-1',
        type: 'UPDATE_CATALOG_ITEM_PRICE',
        attemptEpoch: 2,
      }),
    );
    expect(h.audits[0]).toMatchObject({
      action: 'channel_catalog.item_price_changed',
      entityId: 'produto-1',
      after: { priceCents: 1990 },
    });
  });

  it('conexao com preco PROPRIO para o produto nao recebe comando', async () => {
    const h = buildHarness({
      mappings: [publishedMapping()],
      priceOverrides: ['conn-1'],
    });
    const result = await h.service.propagatePrice(
      h.db as never,
      SCOPE,
      'produto-1',
      1990,
      PRICE_CONTEXT,
    );
    expect(result.enqueued).toBe(0);
    expect(result.outcomes[0].decision).toBe('CHANNEL_PRICE_OVERRIDES');
    expect(h.upserts).toHaveLength(0);
    // A decisao fica na trilha: quem pergunta "por que o iFood nao mudou"
    // le que aquela conexao tem preco proprio.
    expect(h.audits).toHaveLength(1);
  });

  it('vinculo manual (externalId do parceiro) nao e publicado por nos', async () => {
    const h = buildHarness({
      mappings: [publishedMapping({ externalId: 'codigo-do-parceiro' })],
    });
    const result = await h.service.propagatePrice(
      h.db as never,
      SCOPE,
      'produto-1',
      1990,
      PRICE_CONTEXT,
    );
    expect(result.outcomes[0].decision).toBe('NOT_PUBLISHED_BY_US');
    expect(h.upserts).toHaveLength(0);
  });
});

describe('ChannelAvailabilityService.propagate', () => {
  it('produto sem vinculo de canal nao faz NADA', async () => {
    const h = buildHarness({ mappings: [] });
    const result = await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    expect(result).toEqual({ enqueued: 0, outcomes: [] });
    expect(h.upserts).toHaveLength(0);
    // Nem auditoria: o caso normal e ter mais cardapio do que catalogo
    // publicado, e auditar cada prato a cada baixa afogaria a trilha.
    expect(h.audits).toHaveLength(0);
  });

  it('lista vazia de produtos nem consulta o banco', async () => {
    const h = buildHarness();
    await h.service.propagate(h.db as never, SCOPE, [], false, CONTEXT);
    expect(h.db.integrationMapping.findMany).not.toHaveBeenCalled();
  });

  it('esgotou aqui => PAUSE_CATALOG_ITEM com o NOSSO id de produto', async () => {
    const h = buildHarness({ mappings: [publishedMapping()] });
    const result = await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );

    expect(result.enqueued).toBe(1);
    expect(h.upserts).toHaveLength(1);
    const create = h.upserts[0].create;
    expect(create.type).toBe(PAUSE);
    expect(create.tenantId).toBe('tenant-1');
    expect(create.branchId).toBe('branch-1');
    expect(create.merchantRef).toBe('merchant-1');
    // O adapter procura o item pelo `externalCode`, que a publicacao gravou
    // como o NOSSO id de produto — nao o id interno do parceiro.
    expect(create.externalId).toBe('produto-1');
    expect(create.requestedBy).toBe('estoque-sem-lastro');
    // Nunca reabre comando existente: contrato do diario.
    expect(h.upserts[0].update).toEqual({});
  });

  it('estado atual igual: pausar de novo nao enfileira', async () => {
    const h = buildHarness({
      mappings: [publishedMapping()],
      history: [{ type: PAUSE, createdAt: NOW }],
      emitted: 1,
    });
    const result = await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    expect(result.enqueued).toBe(0);
    expect(result.outcomes[0].decision).toBe('ALREADY_IN_STATE');
    expect(h.upserts).toHaveLength(0);
  });

  it('a segunda pausa (depois de um resume) tem chave DIFERENTE da primeira', async () => {
    const primeira = buildHarness({ mappings: [publishedMapping()] });
    await primeira.service.propagate(
      primeira.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );

    const segunda = buildHarness({
      mappings: [publishedMapping()],
      history: [{ type: RESUME, createdAt: NOW }],
      emitted: 1,
    });
    await segunda.service.propagate(
      segunda.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );

    expect(primeira.upserts[0].create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        connectionId: 'conn-1',
        merchantRef: 'merchant-1',
        externalId: 'produto-1',
        type: PAUSE,
        attemptEpoch: 0,
      }),
    );
    expect(segunda.upserts[0].create.idempotencyKey).not.toBe(
      primeira.upserts[0].create.idempotencyKey,
    );
  });

  it('voltou o estoque => RESUME_CATALOG_ITEM', async () => {
    const h = buildHarness({
      mappings: [publishedMapping()],
      history: [{ type: PAUSE, createdAt: NOW }],
      emitted: 0,
    });
    const result = await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      true,
      { ...CONTEXT, reason: 'Reposto', requestedBy: 'cardapio' },
    );
    expect(result.enqueued).toBe(1);
    expect(h.upserts[0].create.type).toBe(RESUME);
  });

  it('vinculo manual (externalId != nosso id) nao vira comando condenado', async () => {
    // O PATCH de status acha o item por `externalCode` — que so e o nosso id
    // quando fomos NOS que publicamos. Enfileirar aqui produziria
    // IFOOD_ITEM_NOT_IN_CATALOG a cada 86.
    const h = buildHarness({
      mappings: [
        publishedMapping({ externalId: 'codigo-sorteado-do-parceiro' }),
      ],
    });
    const result = await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    expect(result.enqueued).toBe(0);
    expect(result.outcomes[0].decision).toBe('NOT_PUBLISHED_BY_US');
    expect(h.upserts).toHaveLength(0);
    // Mas a auditoria registra: "nao propagou" sem motivo e indistinguivel de
    // bug quando alguem investigar por que o item continuou vendendo.
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0].after.channels[0].decision).toBe('NOT_PUBLISHED_BY_US');
  });

  it('um produto publicado em duas conexoes gera um comando por conexao', async () => {
    const h = buildHarness({
      mappings: [
        publishedMapping(),
        publishedMapping({
          connectionId: 'conn-2',
          connection: { config: { merchantId: 'merchant-2' } },
        }),
      ],
    });
    const result = await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    expect(result.enqueued).toBe(2);
    expect(h.upserts.map((entry) => entry.create.connectionId)).toEqual([
      'conn-1',
      'conn-2',
    ]);
    // Uma linha de auditoria POR PRODUTO, com as duas conexoes dentro.
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0].after.channels).toHaveLength(2);
  });

  it('conexao sem merchantId no config cai no id da conexao', async () => {
    const h = buildHarness({
      mappings: [publishedMapping({ connection: { config: null } })],
    });
    await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    expect(h.upserts[0].create.merchantRef).toBe('conn-1');
  });

  it('auditoria nomeia a acao pelo sentido da virada', async () => {
    const h = buildHarness({ mappings: [publishedMapping()] });
    await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    expect(h.audits[0].action).toBe('channel_catalog.item_paused');
    expect(h.audits[0].entity).toBe('Product');
    expect(h.audits[0].entityId).toBe('produto-1');
    expect(h.audits[0].userId).toBe('user-1');
  });

  it('so consulta conexoes vivas e vinculos nao arquivados', async () => {
    const h = buildHarness({ mappings: [publishedMapping()] });
    await h.service.propagate(
      h.db as never,
      SCOPE,
      ['produto-1'],
      false,
      CONTEXT,
    );
    const where = h.db.integrationMapping.findMany.mock.calls[0][0].where;
    expect(where.tenantId).toBe('tenant-1');
    expect(where.branchId).toBe('branch-1');
    expect(where.archivedAt).toBeNull();
    expect(where.connection.status.in).toEqual(['ACTIVE', 'DEGRADED']);
  });
});
