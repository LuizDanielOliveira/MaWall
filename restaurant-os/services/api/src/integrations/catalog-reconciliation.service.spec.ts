import { CatalogReconciliationService } from './catalog-reconciliation.service';
import { CATALOG_RECONCILIATION_ISSUE_TYPES } from './catalog-reconciliation';
import { IntegrationAdapterError } from './contracts/integration-adapter';

/**
 * O que este spec prende — a metade que toca rede e banco.
 *
 * Quatro coisas, e cada uma ja custou caro nesta casa em outro modulo:
 *
 * 1. **Convergiu -> pendencia resolvida.** O par resolver-entao-reinserir tem
 *    que fechar o que sumiu e reabrir o que continua valendo. Sem prova, o modo
 *    de falha e o pior possivel: a tela diz "tudo certo" porque ninguem
 *    reabriu, ou acusa para sempre porque ninguem fechou.
 * 2. **Um produtor nao fecha a pendencia do outro.** A mesma tabela guarda as
 *    pendencias de PEDIDO e FISCAL. Se a conferencia de cardapio resolvesse
 *    tudo o que esta aberto, a cada hora ela apagaria a conciliacao de pedidos
 *    — que so voltaria na proxima rodada dela.
 * 3. **Erro de leitura nunca vira divergencia.** 403, 429 e token vencido dizem
 *    "nao sabemos", e "nao sei" nao e "diverge".
 * 4. **Uma rodada por hora por conexao.** `fetchPartnerCatalog` NAO passa pelo
 *    cache de 30 s do adapter; um tick de segundos viraria martelo na cota do
 *    parceiro.
 *
 * `unknown` e nao `any` nas linhas do duble pelo motivo escrito em
 * `catalog-import.service.spec.ts`: o gate de lint trabalha com orcamento de
 * divida congelado, e um arquivo novo nao gasta orcamento que outro paga.
 */
type AnyRecord = Record<string, unknown>;

/** Uma linha materializada, como o `jsonb_to_recordset` a recebe. */
type WrittenIssue = {
  issueKey: string;
  issueType: string;
  severity: string;
  externalId: string;
  localEntityId: string | null;
  expected: AnyRecord | null;
  actual: AnyRecord | null;
};

const CONNECTION = {
  id: 'conn-1',
  publicId: 'conn-public-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  provider: 'ifood',
  adapterVersion: 1,
  executionRevision: 3,
  mode: 'READ_ONLY' as const,
  secretRef: null,
  config: {},
};

function partnerCatalog(items: AnyRecord[] = []) {
  return {
    catalogId: 'catalog-1',
    categories: [{ id: 'if-cat-1', name: 'Bebidas' }],
    items: items.length
      ? items
      : [
          {
            id: 'if-item-1',
            externalCode: 'prod-1',
            name: 'Cerveja Brahma',
            priceCents: 600,
            status: 'AVAILABLE',
            categoryId: 'if-cat-1',
          },
        ],
  };
}

/**
 * Le as linhas que o `INSERT ... jsonb_to_recordset` esta gravando.
 *
 * As assercoes olham as LINHAS e nao as chamadas: o que importa e a pendencia
 * que sobrou no banco, nao quantas vezes o servico falou com o cliente.
 */
function writtenRows(query: unknown): WrittenIssue[] {
  const values = (query as { values?: unknown[] }).values ?? [];
  for (const value of values) {
    if (typeof value !== 'string' || !value.startsWith('[')) continue;
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed as WrittenIssue[];
    } catch {
      /* nao era o payload; segue */
    }
  }
  return [];
}

function buildHarness(
  options: {
    partner?: AnyRecord;
    /** `Error` e nao `unknown`: rejeitar com nao-Error e erro de lint aqui. */
    partnerError?: Error;
    products?: AnyRecord[];
    channelPrices?: AnyRecord[];
    mappings?: AnyRecord[];
    /** Revisao que a conexao tem DENTRO da transacao. */
    revisionInTx?: number;
    /** Pendencias abertas que o `updateMany` vai fechar. */
    openIssues?: number;
    /** Adapter sem `fetchPartnerCatalog` (provider que nao espelha catalogo). */
    withoutMirror?: boolean;
  } = {},
) {
  const written: WrittenIssue[][] = [];
  const resolved: AnyRecord[] = [];

  const tx = {
    $queryRaw: jest.fn(() => Promise.resolve([{ locked: true }])),
    integrationConnection: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          executionRevision:
            options.revisionInTx ?? CONNECTION.executionRevision,
        }),
      ),
    },
    integrationReconciliationIssue: {
      updateMany: jest.fn((args: { where: AnyRecord; data: AnyRecord }) => {
        resolved.push(args.where);
        return Promise.resolve({ count: options.openIssues ?? 0 });
      }),
    },
    $executeRaw: jest.fn((query: unknown) => {
      const rows = writtenRows(query);
      written.push(rows);
      // O servico exige que o numero de linhas materializadas bata com o de
      // pendencias; devolver outro numero e o que a producao veria se uma
      // linha existente pertencesse a outro escopo.
      return Promise.resolve(rows.length);
    }),
  };

  const rows = (list: AnyRecord[] | undefined) =>
    jest.fn(() => Promise.resolve(list ?? []));

  const prisma = {
    $queryRaw: jest.fn(() => Promise.resolve([CONNECTION])),
    product: {
      findMany: rows(
        options.products ?? [
          {
            id: 'prod-1',
            name: 'Cerveja Brahma',
            priceCents: 500,
            isActive: true,
            isAvailable: true,
          },
        ],
      ),
    },
    productChannelPrice: {
      findMany: rows(
        options.channelPrices ?? [{ productId: 'prod-1', priceCents: 600 }],
      ),
    },
    integrationMapping: { findMany: rows(options.mappings) },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };

  const fetchPartnerCatalog = jest.fn(() =>
    options.partnerError
      ? Promise.reject(options.partnerError)
      : Promise.resolve(options.partner ?? partnerCatalog()),
  );
  const adapter = options.withoutMirror ? {} : { fetchPartnerCatalog };
  const registry = { get: jest.fn(() => adapter) };
  const connections = {
    context: jest.fn(() => ({
      tenantId: CONNECTION.tenantId,
      branchId: CONNECTION.branchId,
      connectionId: CONNECTION.id,
      secretRef: null,
      config: {},
    })),
  };

  const service = new CatalogReconciliationService(
    prisma as never,
    connections as never,
    registry as never,
  );

  return { service, prisma, tx, written, resolved, fetchPartnerCatalog };
}

describe('CatalogReconciliationService — a conferencia do cardapio', () => {
  it('preco divergente vira pendencia com prefixo de chave PROPRIO', async () => {
    const h = buildHarness({
      partner: partnerCatalog([
        {
          id: 'if-item-1',
          externalCode: 'prod-1',
          name: 'Cerveja Brahma',
          priceCents: 720,
          status: 'AVAILABLE',
          categoryId: 'if-cat-1',
        },
      ]),
    });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    expect(outcome).toMatchObject({ matched: 1, issuesOpened: 1 });
    expect(h.written).toHaveLength(1);
    expect(h.written[0]).toHaveLength(1);
    const issue = h.written[0][0];
    expect(issue.issueType).toBe('CATALOG_PRICE_DRIFT');
    expect(issue.severity).toBe('CRITICAL');
    expect(issue.localEntityId).toBe('prod-1');
    // Prefixo proprio: a chave unica e (connectionId, executionRevision,
    // issueKey), e colidir com `reconciliation:` faria um produtor sobrescrever
    // a pendencia do outro em silencio.
    expect(issue.issueKey.startsWith('catalog-reconciliation:')).toBe(true);
    expect(issue.expected).toMatchObject({ priceCents: 600 });
    expect(issue.actual).toMatchObject({ priceCents: 720 });
  });

  it('convergiu: nada e gravado e as pendencias abertas ficam resolvidas', async () => {
    const h = buildHarness({ openIssues: 3 });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    expect(outcome).toMatchObject({
      matched: 1,
      converged: 1,
      issuesOpened: 0,
      issuesResolved: 3,
    });
    // Nenhuma escrita: `upsertReconciliationIssues` sai cedo com lista vazia.
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
    expect(h.tx.integrationReconciliationIssue.updateMany).toHaveBeenCalled();
  });

  it('reabertas nao contam como resolvidas', async () => {
    // Uma pendencia aberta, a MESMA divergencia continua: o `updateMany` fecha
    // 1 e o upsert reabre 1. Reportar `count` cru diria "resolvi 1" numa rodada
    // em que nada mudou.
    const h = buildHarness({
      openIssues: 1,
      partner: partnerCatalog([
        {
          id: 'if-item-1',
          externalCode: 'prod-1',
          name: 'Cerveja Brahma',
          priceCents: 720,
          status: 'AVAILABLE',
          categoryId: 'if-cat-1',
        },
      ]),
    });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    expect(outcome).toMatchObject({ issuesOpened: 1, issuesResolved: 0 });
  });

  it('so fecha os tipos DESTE produtor — nunca os de pedido e fiscal', async () => {
    const h = buildHarness({ openIssues: 2 });

    await h.service.reconcileConnection(CONNECTION);

    const where = h.resolved[0] as { issueType: { in: string[] } };
    expect(where.issueType.in).toEqual([...CATALOG_RECONCILIATION_ISSUE_TYPES]);
    expect(where.issueType.in).not.toContain('MAPPING_MISSING');
    expect(where.issueType.in).not.toContain('LOCAL_VALUE_DRIFT');
    expect(where.issueType.in).not.toContain('FISCAL_MIRROR_DRIFT');
  });

  it('falha de leitura do parceiro NAO vira divergencia', async () => {
    const h = buildHarness({
      partnerError: new IntegrationAdapterError(
        'IFOOD_CATALOG_UNREADABLE',
        'Leitura do catalogo recusada com HTTP 429.',
        true,
      ),
    });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    expect(outcome).toEqual({ skippedReason: 'IFOOD_CATALOG_UNREADABLE' });
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('erro inesperado vira codigo generico, nunca a mensagem crua', async () => {
    const h = buildHarness({
      partnerError: new Error('token=abc123 do lojista Bar do Ze'),
    });

    await expect(h.service.reconcileConnection(CONNECTION)).resolves.toEqual({
      skippedReason: 'CATALOG_RECONCILIATION_FAILED',
    });
  });

  it('provider que nao espelha catalogo e pulado ANTES da rede', async () => {
    const h = buildHarness({ withoutMirror: true });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    expect(outcome).toEqual({ skippedReason: 'CATALOG_MIRROR_UNSUPPORTED' });
    expect(h.fetchPartnerCatalog).not.toHaveBeenCalled();
  });

  it('revisao trocada no meio da rodada aborta a gravacao', async () => {
    // Reiniciar a conexao zera os vinculos: gravar na revisao velha deixaria a
    // pendencia invisivel, porque a rota de listagem junta issue e conexao POR
    // revisao. Pendencia que existe e nao aparece e pior que nenhuma.
    const h = buildHarness({
      revisionInTx: 4,
      partner: partnerCatalog([
        {
          id: 'if-item-1',
          externalCode: 'prod-1',
          name: 'Cerveja Brahma',
          priceCents: 720,
          status: 'AVAILABLE',
          categoryId: 'if-cat-1',
        },
      ]),
    });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    expect(outcome).toEqual({ skippedReason: 'EXECUTION_REVISION_CHANGED' });
    expect(h.tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('vinculo da PUBLICACAO nao e lido como item do parceiro', async () => {
    // A publicacao grava mapping com `externalId === localEntityId` (o nosso
    // proprio id). Tomar isso como id de item do parceiro casaria o item
    // errado — o mesmo cuidado que os dois servicos de catalogo ja tomam.
    const h = buildHarness({
      mappings: [
        { externalId: 'prod-1', localEntityId: 'prod-1' },
        { externalId: 'if-item-9', localEntityId: 'prod-1' },
      ],
      partner: partnerCatalog([
        {
          id: 'if-item-9',
          externalCode: null,
          name: 'Brahma Litrao',
          priceCents: 600,
          status: 'AVAILABLE',
          categoryId: 'if-cat-1',
        },
      ]),
    });

    const outcome = await h.service.reconcileConnection(CONNECTION);

    // Casou pelo vinculo (nome diferente, sem externalCode) e o preco bate.
    expect(outcome).toMatchObject({ matched: 1, issuesOpened: 1 });
    expect(h.written[0][0].issueType).toBe('CATALOG_NAME_DRIFT');
  });

  it('item so do parceiro nasce com o nome DELE, que e o que o vinculo usa', async () => {
    const h = buildHarness({
      partner: partnerCatalog([
        {
          id: 'if-item-42',
          externalCode: null,
          name: 'Combo Familia',
          priceCents: 4500,
          status: 'AVAILABLE',
          categoryId: 'if-cat-1',
        },
      ]),
    });

    await h.service.reconcileConnection(CONNECTION);

    const issue = h.written[0][0];
    expect(issue.issueType).toBe('CATALOG_PARTNER_ONLY_ITEM');
    expect(issue.localEntityId).toBeNull();
    expect(issue.expected).toMatchObject({
      localEntityType: 'Product',
      productName: 'Combo Familia',
    });
  });

  describe('agendamento', () => {
    it('nao rele o parceiro duas vezes dentro do intervalo', async () => {
      const h = buildHarness();
      const first = new Date('2026-08-27T10:00:00.000Z');
      const tooSoon = new Date('2026-08-27T10:05:00.000Z');

      await h.service.reconcileDueConnections(first);
      const second = await h.service.reconcileDueConnections(tooSoon);

      expect(h.fetchPartnerCatalog).toHaveBeenCalledTimes(1);
      expect(second.connections).toBe(0);
    });

    it('volta a conferir depois do intervalo', async () => {
      const h = buildHarness();

      await h.service.reconcileDueConnections(
        new Date('2026-08-27T10:00:00.000Z'),
      );
      const later = await h.service.reconcileDueConnections(
        new Date('2026-08-27T11:30:00.000Z'),
      );

      expect(h.fetchPartnerCatalog).toHaveBeenCalledTimes(2);
      expect(later.connections).toBe(1);
    });

    it('conexao que falha nao derruba a rodada — vira motivo auditavel', async () => {
      const h = buildHarness({
        partnerError: new IntegrationAdapterError(
          'IFOOD_CATALOG_ABSENT',
          'O merchant nao possui catalogo utilizavel.',
        ),
      });

      const round = await h.service.reconcileDueConnections(
        new Date('2026-08-27T10:00:00.000Z'),
      );

      expect(round).toMatchObject({
        connections: 1,
        issuesOpened: 0,
        skipped: [{ connectionId: 'conn-1', reason: 'IFOOD_CATALOG_ABSENT' }],
      });
    });
  });
});
