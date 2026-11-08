import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  type HttpException,
} from '@nestjs/common';
import {
  IntegrationConnectionStatus,
  ProviderCommandStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { BackgroundJobLeaseLostError } from '../background-jobs/background-job-lease.service';
import {
  CatalogPublicationService,
  ITEM_IMAGE_CONCURRENCY,
  ITEM_PUBLISH_CONCURRENCY,
} from './catalog-publication.service';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import { IfoodProductionDenied } from './ifood-production-policy';
import type { CommandOutcome } from './provider-command-journal';
import type { buildItemUpsertPayload } from './catalog-publication';
import * as publicationCommands from './catalog-publication-command';
import * as publicDownloads from '../security/public-https-download';

// This suite exercises orchestration and images. Real reservation/claims and
// transaction rollback are covered by the PostgreSQL catalog command suite.
jest.mock('./catalog-publication-command', () => ({
  ...jest.requireActual<typeof import('./catalog-publication-command')>(
    './catalog-publication-command',
  ),
  reserveCatalogPublication: jest.fn(() =>
    Promise.resolve({
      parent: { id: 'publication', idempotencyKey: 'publication-key' },
      children: [],
    }),
  ),
  settleCatalogPublication: jest.fn(() => Promise.resolve(true)),
  dispatchPublicationChildren: jest.fn(() => Promise.resolve('PUBLISHED')),
}));

type AnyRecord = Record<string, any>;

/** O corpo que UM `publishPartnerItem` recebeu, tipado como o construtor o emite. */
type UpsertPayload = ReturnType<typeof buildItemUpsertPayload>;
function sentPayload(mock: jest.Mock, call: number): UpsertPayload {
  const calls = mock.mock.calls as Array<[unknown, unknown]>;
  return calls[call][1] as UpsertPayload;
}

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'gerente@casa.com',
} as unknown as JwtPayload;

const PUBLIC_ID = 'conn-public-1';
/** 12+ caracteres: o gate de justificativa recusa menos que isso. */
const REASON = 'Reajuste de precos do delivery aprovado hoje';

function connectionRow(overrides: AnyRecord = {}) {
  return {
    id: 'conn-1',
    publicId: PUBLIC_ID,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: 'ifood',
    displayName: 'iFood Centro',
    adapterVersion: 1,
    executionRevision: 3,
    status: IntegrationConnectionStatus.ACTIVE,
    mode: 'READ_ONLY',
    secretRef: null,
    config: {},
    ...overrides,
  };
}

/** Linha de `Product` como o `select` do servico a devolve. */
function product(overrides: AnyRecord = {}) {
  return {
    id: 'prod-1',
    name: 'Pizza Margherita',
    description: 'Molho, muzzarella e manjericao',
    imageUrl: null,
    priceCents: 4500,
    isActive: true,
    isAvailable: true,
    categoryId: 'cat-1',
    category: { id: 'cat-1', name: 'Pizzas' },
    channelPrices: [],
    ...overrides,
  };
}

/** Linha de `ModifierGroup` como o `select` do servico a devolve. */
function modifierGroupRow(overrides: AnyRecord = {}) {
  return {
    id: 'group-1',
    name: 'Ponto da carne',
    isRequired: true,
    minSelected: 0,
    maxSelected: 1,
    isActive: true,
    ...overrides,
  };
}

/** Linha de `Modifier` como o `select` do servico a devolve. */
function modifierRow(overrides: AnyRecord = {}) {
  return {
    id: 'mod-1',
    modifierGroupId: 'group-1',
    name: 'Ao ponto',
    priceCents: 0,
    isActive: true,
    sortOrder: 0,
    ...overrides,
  };
}

function catalog(overrides: AnyRecord = {}) {
  return { catalogId: 'catalog-1', categories: [], items: [], ...overrides };
}

function partnerItem(overrides: AnyRecord = {}) {
  return {
    id: 'if-item-1',
    externalCode: 'prod-1',
    name: 'Pizza Margherita',
    priceCents: 4500,
    status: 'AVAILABLE' as const,
    categoryId: 'if-cat-1',
    ...overrides,
  };
}

function mappingRow(overrides: AnyRecord = {}) {
  return {
    id: 'map-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    executionRevision: 3,
    externalEntityType: 'PRODUCT',
    externalId: 'prod-1',
    externalNameKey: 'nome:pizza margherita',
    localEntityType: 'Product',
    localEntityId: 'prod-1',
    archivedAt: null,
    ...overrides,
  };
}

const SUCCESS: CommandOutcome = { kind: 'SUCCESS', providerRef: 'item:200' };

/** A conexao que o dono autorizou a comandar o provedor. */
const SOR_AUTHORITY = {
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: true,
  ownsKitchenTickets: true,
  ownsBilling: true,
  ownsFiscal: false,
};

/**
 * A linha do diario como RECIBO de secao.
 *
 * Tipada (e nao `AnyRecord`, como o resto desta aparelhagem) porque e sobre ela
 * que os testes do recibo afirmam: `status` errado num objeto solto passaria
 * despercebido justamente no campo que decide entre reusar e criar de novo.
 */
type ReceiptRow = {
  tenantId: string;
  connectionId: string;
  idempotencyKey: string;
  status: ProviderCommandStatus;
  providerRef: string | null;
  attempts: number;
  updatedAt: Date;
  [coluna: string]: unknown;
};

type ReceiptWhere = {
  tenantId?: string;
  connectionId_idempotencyKey: { connectionId: string; idempotencyKey: string };
};

/** Acha o recibo pela chave composta, com o tenant literal quando ele vem. */
function findReceipt(journal: ReceiptRow[], where: ReceiptWhere) {
  const key = where.connectionId_idempotencyKey;
  return journal.find(
    (row) =>
      row.connectionId === key.connectionId &&
      row.idempotencyKey === key.idempotencyKey &&
      (where.tenantId === undefined || row.tenantId === where.tenantId),
  );
}

/**
 * `undefined` NAO apaga campo — a mesma semantica do Prisma.
 *
 * O servico manda `providerRef: undefined` quando o desfecho nao traz id novo,
 * contando com isso para nao apagar o id que um sucesso anterior gravou. Um
 * mock que sobrescrevesse com `undefined` deixaria o teste do replay passar por
 * um motivo que a producao nao tem.
 */
function applyReceiptData(row: ReceiptRow, data: Record<string, unknown>) {
  for (const [coluna, valor] of Object.entries(data)) {
    if (valor !== undefined) row[coluna] = valor;
  }
  row.updatedAt = new Date();
}

function buildHarness(
  options: {
    products?: AnyRecord[];
    /** Um instantaneo por chamada de `fetchPartnerCatalog`; o ultimo repete. */
    partner?: AnyRecord[];
    mappings?: AnyRecord[];
    connection?: AnyRecord;
    outcomes?: CommandOutcome[];
    leaseAvailable?: boolean;
    leaseLost?: boolean;
    /** Vinculos produto -> grupo de modificador da filial. */
    modifierLinks?: AnyRecord[];
    /** Linhas de `ModifierGroup` ativas da filial. */
    modifierGroups?: AnyRecord[];
    /** Linhas de `Modifier` dos grupos acima. */
    modifiers?: AnyRecord[];
    /** Remove os metodos de catalogo para provar o fail-closed da capability. */
    withoutCapability?: boolean;
    /**
     * Linha da matriz de autoridade da conexao. `undefined` = a linha SOR
     * completa (publicacao permitida); `null` = conexao SEM linha, que e o
     * default restritivo de toda conexao migrada.
     */
    authority?: AnyRecord | null;
  } = {},
) {
  const connection = connectionRow(options.connection);
  const catalogs = options.partner?.length ? options.partner : [catalog()];
  const outcomes = options.outcomes ?? [];
  const mappings: AnyRecord[] = (options.mappings ?? []).map((row) => ({
    ...row,
  }));
  const audits: AnyRecord[] = [];
  const creates: AnyRecord[] = [];
  const updates: AnyRecord[] = [];
  const journal: ReceiptRow[] = [];
  const abort = new AbortController();

  /**
   * O diario como RECIBO de secao. Guarda linhas de verdade (e nao so conta
   * chamadas) porque o que os testes precisam provar e o efeito ATRAVES das
   * execucoes: o que a segunda publicacao le do que a primeira deixou.
   *
   * Sem `async`: as tres devolvem promessa pronta. Um `async` sem `await` aqui
   * so acrescentaria ruido ao orcamento de lint.
   */
  const journalMock = {
    findFirst: jest.fn(() => Promise.resolve(null)),
    findUnique: jest.fn(({ where }: { where: ReceiptWhere }) => {
      const row = findReceipt(journal, where);
      return Promise.resolve(row ? { ...row } : null);
    }),
    upsert: jest.fn(
      ({
        where,
        create,
        update,
      }: {
        where: ReceiptWhere;
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const row = findReceipt(journal, where);
        if (row) {
          applyReceiptData(row, update);
          return Promise.resolve({ ...row });
        }
        const created = {
          attempts: 0,
          providerRef: null,
          lastError: null,
          respondedAt: null,
          nextAttemptAt: null,
          updatedAt: new Date(),
          ...create,
        } as ReceiptRow;
        journal.push(created);
        return Promise.resolve({ ...created });
      },
    ),
    update: jest.fn(
      ({
        where,
        data,
      }: {
        where: ReceiptWhere;
        data: Record<string, unknown>;
      }) => {
        const row = findReceipt(journal, where);
        if (!row) return Promise.reject(new Error('recibo inexistente'));
        applyReceiptData(row, data);
        return Promise.resolve({ ...row });
      },
    ),
  };

  let fetches = 0;
  let publishes = 0;

  const adapter: AnyRecord = {
    provider: 'ifood',
    contractVersion: 1,
    fetchPartnerCatalog: jest.fn(async () => {
      const snapshot = catalogs[Math.min(fetches, catalogs.length - 1)];
      fetches += 1;
      return snapshot;
    }),
    createPartnerCategory: jest.fn(
      async (_context: unknown, input: AnyRecord) => ({
        id: `if-new-${String(input.name).toLowerCase()}`,
      }),
    ),
    publishPartnerItem: jest.fn(async () => {
      const outcome = outcomes[publishes] ?? SUCCESS;
      publishes += 1;
      return outcome;
    }),
    uploadCatalogImage: jest.fn(async () => ({
      imagePath: 'merchant-1/upload-1.png',
    })),
  };
  if (options.withoutCapability) {
    delete adapter.fetchPartnerCatalog;
    delete adapter.createPartnerCategory;
    delete adapter.publishPartnerItem;
    delete adapter.uploadCatalogImage;
  }

  const tx: AnyRecord = {
    $queryRaw: jest.fn(async () => [
      { executionRevision: connection.executionRevision },
    ]),
    integrationMapping: {
      findFirst: jest.fn(
        async ({ where }: AnyRecord) =>
          mappings.find(
            (row) =>
              row.localEntityId === where.localEntityId &&
              row.connectionId === where.connectionId &&
              row.executionRevision === where.executionRevision &&
              row.archivedAt === null,
          ) ?? null,
      ),
      updateMany: jest.fn(async (args: AnyRecord) => {
        updates.push(args);
        const row = mappings.find(
          (candidate) => candidate.id === args.where.id,
        );
        if (row) Object.assign(row, args.data);
        return { count: row ? 1 : 0 };
      }),
      create: jest.fn(async ({ data }: AnyRecord) => {
        creates.push(data);
        mappings.push({
          id: `map-${mappings.length + 1}`,
          archivedAt: null,
          ...data,
        });
        return data;
      }),
    },
  };

  /*
   * O status que o kill switch vai LER, ja tipado: `options.connection` e
   * `AnyRecord`, e ler `.status` dele direto entraria no orcamento de lint
   * como `no-unsafe-assignment` a cada harness construido.
   */
  const connectionStatus: IntegrationConnectionStatus =
    (options.connection?.status as IntegrationConnectionStatus | undefined) ??
    IntegrationConnectionStatus.ACTIVE;

  const prisma: AnyRecord = {
    /*
     * O KILL SWITCH (INT-IFOOD-003). Presente no duble mesmo nos casos que nao
     * o exercitam, pelo mesmo motivo dos outros dubles deste arquivo: sem os
     * dois modelos, `loadKillSwitchInput` explodiria e o teste falharia longe
     * da causa. O default e a linha SOR completa — a conexao que o dono
     * autorizou a comandar o provedor —, entao os testes existentes descrevem
     * a publicacao PERMITIDA e o teste da recusa passa `authority: null`.
     */
    integrationConnection: {
      findUnique: jest.fn(() => Promise.resolve({ status: connectionStatus })),
    },
    integrationAuthorityPolicy: {
      findUnique: jest.fn(() =>
        Promise.resolve(
          options.authority === undefined ? SOR_AUTHORITY : options.authority,
        ),
      ),
    },
    product: { findMany: jest.fn(async () => options.products ?? []) },
    productModifierGroup: {
      findMany: jest.fn(async () =>
        (options.modifierLinks ?? []).map((link) => ({
          sortOrder: 0,
          ...link,
        })),
      ),
    },
    modifierGroup: {
      findMany: jest.fn(async () => options.modifierGroups ?? []),
    },
    modifier: {
      // O `where` sai de `AnyRecord` e passa a ter FORMA. Sob `AnyRecord`,
      // `where.modifierGroupId.in` era `any`, e `.includes(...)` uma chamada
      // sem tipo nenhum (`no-unsafe-call`): errar o nome do filtro no dublê
      // nao daria erro de compilacao, daria `undefined.includes` em tempo de
      // teste — a falha aparecendo longe da causa. Escrita a forma, o dublê
      // reprova a consulta errada onde ela e escrita.
      findMany: jest.fn(
        async ({ where }: { where: { modifierGroupId: { in: string[] } } }) =>
          (options.modifiers ?? []).filter((row: { modifierGroupId: string }) =>
            where.modifierGroupId.in.includes(row.modifierGroupId),
          ),
      ),
    },
    integrationMapping: {
      findMany: jest.fn(
        async ({
          where,
        }: {
          where: {
            connectionId: string;
            executionRevision: number;
            localEntityType: string;
            localEntityId?: { in: string[] };
          };
        }) =>
          mappings.filter(
            (row: {
              connectionId: string;
              executionRevision: number;
              localEntityType: string;
              localEntityId: string;
              archivedAt: Date | null;
            }) =>
              row.connectionId === where.connectionId &&
              row.executionRevision === where.executionRevision &&
              row.localEntityType === where.localEntityType &&
              row.archivedAt === null &&
              // `localEntityId` AUSENTE significa "sem filtro por produto", que
              // e o que o Prisma real faz — e o que `loadPartnerItemLinks` usa
              // para ler os vinculos do cardapio inteiro. Exigir `.in` aqui
              // fazia este falso explodir numa consulta perfeitamente valida, e
              // as 10 falhas apontavam para o servico em vez de para o dublê
              // incompleto. A opcionalidade agora esta no TIPO.
              (where.localEntityId === undefined ||
                where.localEntityId.in.includes(row.localEntityId)),
          ),
      ),
    },
    auditLog: {
      create: jest.fn(async (args: AnyRecord) => {
        audits.push(args.data);
        return args.data;
      }),
    },
    providerCommandJournal: journalMock,
    $transaction: jest.fn(async (fn: (client: AnyRecord) => Promise<unknown>) =>
      fn(tx),
    ),
  };

  const connections: AnyRecord = {
    assertManagementScope: jest.fn(),
    findScoped: jest.fn(async () => connection),
    context: jest.fn(() => ({
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      secretRef: null,
      config: { merchantId: 'merchant-1' },
      executionRevision: connection.executionRevision,
    })),
  };
  const registry: AnyRecord = { get: jest.fn(() => adapter) };

  const leaseNames: string[] = [];
  const lease: AnyRecord = {
    runExclusive: jest.fn(
      async (name: string, operation: (ctx: AnyRecord) => Promise<unknown>) => {
        if (options.leaseLost) throw new BackgroundJobLeaseLostError();
        if (options.leaseAvailable === false) return { acquired: false };
        leaseNames.push(name);
        return {
          acquired: true,
          value: await operation({
            leaseName: name,
            fence: 1n,
            signal: abort.signal,
            assertOwnedWithin: async () => undefined,
          }),
        };
      },
    ),
  };

  const service = new CatalogPublicationService(
    prisma as any,
    connections as any,
    registry as any,
    lease as any,
  );

  return {
    service,
    adapter,
    prisma,
    connections,
    registry,
    lease,
    leaseNames,
    audits,
    creates,
    updates,
    mappings,
    journal,
    journalMock,
    /**
     * Atalhos TIPADOS para os dois mocks que os testes do recibo dirigem.
     *
     * `adapter` e `AnyRecord` (a aparelhagem e anterior a este bloco), e cada
     * `h.adapter.x.mockY()` custa duas violacoes ao orcamento de lint da API —
     * uma pelo acesso em `any`, outra pela chamada. O alias paga isso uma vez
     * so. Fica `undefined` sob `withoutCapability`, que e o unico cenario em
     * que estes metodos nao existem — e nenhum teste do recibo usa esse modo.
     */
    createCategory: adapter.createPartnerCategory as jest.Mock,
    publishItem: adapter.publishPartnerItem as jest.Mock,
    abortLease: () => abort.abort(),
  };
}

/** Recusa esperada, com o corpo do erro acessivel para inspecao. */
async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as HttpException;
  }
  throw new Error('esperava uma recusa e a operacao concluiu');
}

function publishInput(planFingerprint: string, overrides: AnyRecord = {}) {
  return { confirm: PUBLIC_ID, reason: REASON, planFingerprint, ...overrides };
}

describe('CatalogPublicationService', () => {
  it('rejects a provider outside the release scope before reading the partner catalog', async () => {
    const h = buildHarness();
    const connections = h.connections as {
      assertManagementScope: jest.Mock;
      context: jest.Mock;
    };
    const registry = h.registry as { get: jest.Mock };
    connections.assertManagementScope.mockImplementation(() => {
      throw new ForbiddenException('Gestao deste provider indisponivel');
    });
    await expect(h.service.preview(USER, PUBLIC_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(registry.get).not.toHaveBeenCalled();
    expect(connections.context).not.toHaveBeenCalled();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('preview', () => {
    it('nao escreve nada — nem no parceiro nem no banco', async () => {
      // Preview que criasse categoria puniria quem so quis ver o impacto: criar
      // secao na loja do cliente nao desfaz.
      const h = buildHarness({ products: [product()] });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(h.adapter.createPartnerCategory).not.toHaveBeenCalled();
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(h.audits).toHaveLength(0);
      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
      expect(preview.plan.preview.itemsToCreate).toBe(1);
      expect(preview.categoriesToCreate).toEqual([
        { name: 'Pizzas', localCategoryIds: ['cat-1'], sequence: 0 },
      ]);
      expect(preview.publishable).toBe(true);
      expect(preview.planFingerprint).toMatch(/^[a-f0-9]{64}$/);
    });

    it('cardapio sem nada a mudar nao e publicavel', async () => {
      // Sem isto o botao ficaria habilitado para uma publicacao que nao muda
      // nada, gastando cota de API do parceiro para nada.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem()],
          }),
        ],
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.items[0].action).toBe('UNCHANGED');
      expect(preview.categoriesToCreate).toEqual([]);
      expect(preview.publishable).toBe(false);
    });

    it('preco de canal ZERO e lido como zero: vira impedimento ZERO_PRICE, nunca o preco do salao', async () => {
      // `||` no lugar de `??` transformaria zero em "sem preco de canal" e
      // publicaria o preco do salao sobre uma decisao de brinde. O parceiro
      // recusa preco zero, entao o brinde trava a publicacao com nome.
      const h = buildHarness({
        products: [product({ channelPrices: [{ priceCents: 0 }] })],
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.items).toHaveLength(0);
      expect(preview.plan.blockers).toEqual([
        expect.objectContaining({ code: 'ZERO_PRICE', priceCents: 0 }),
      ]);
    });

    it('produto sem categoria vira impedimento e trava a publicacao', async () => {
      // Publicar com categoria vazia criaria uma secao sem nome na loja do
      // cliente; omitir em silencio esconderia produto que o operador espera.
      const h = buildHarness({
        products: [
          product(),
          product({
            id: 'prod-2',
            name: 'Suco de laranja',
            categoryId: null,
            category: null,
          }),
        ],
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.blockers).toEqual([
        { code: 'MISSING_CATEGORY', name: 'Suco de laranja' },
      ]);
      expect(preview.plan.items).toHaveLength(1);
      expect(preview.publishable).toBe(false);
    });

    it('complemento obrigatorio nao trava mais: os grupos entram no plano do item', async () => {
      // O antigo blocker REQUIRED_MODIFIER_GROUPS deixou de existir — o
      // payload agora publica os grupos, entao a pizza de dois sabores sobe
      // COM a escolha obrigatoria em vez de ficar proibida de subir.
      const h = buildHarness({
        products: [product()],
        modifierLinks: [{ productId: 'prod-1', modifierGroupId: 'group-1' }],
        modifierGroups: [modifierGroupRow()],
        modifiers: [
          modifierRow(),
          modifierRow({ id: 'mod-2', name: 'Bem passado', sortOrder: 1 }),
          // A inativa NAO pode aparecer no plano: foi tirada do cardapio.
          modifierRow({
            id: 'mod-3',
            name: 'Costela desfiada',
            priceCents: 700,
            isActive: false,
            sortOrder: 2,
          }),
        ],
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.blockers).toEqual([]);
      expect(preview.publishable).toBe(true);
      const groups = preview.plan.items[0].optionGroups;
      expect(groups).toHaveLength(1);
      expect(groups[0]).toMatchObject({
        localGroupId: 'group-1',
        name: 'Ponto da carne',
        // `isRequired` com minSelected 0 vira min 1: min 0 no parceiro
        // significaria opcional.
        min: 1,
        max: 1,
      });
      expect(
        groups[0].options.map((entry: AnyRecord) => entry.localModifierId),
      ).toEqual(['mod-1', 'mod-2']);
    });

    it('grupo obrigatorio SEM opcao ativa e o novo impedimento', async () => {
      // Publicado assim, o app exigiria uma escolha que nao existe e o
      // cliente nao conseguiria fechar o pedido.
      const h = buildHarness({
        products: [product()],
        modifierLinks: [{ productId: 'prod-1', modifierGroupId: 'group-1' }],
        modifierGroups: [modifierGroupRow()],
        modifiers: [modifierRow({ isActive: false })],
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.blockers).toEqual([
        {
          code: 'REQUIRED_GROUP_WITHOUT_OPTIONS',
          name: 'Pizza Margherita',
          groupName: 'Ponto da carne',
        },
      ]);
      expect(preview.plan.items).toHaveLength(0);
      expect(preview.publishable).toBe(false);
    });

    it('mexer num complemento muda a assinatura do plano', async () => {
      // E o que faz o 409 de plano velho funcionar para complementos: preco de
      // adicional alterado entre o preview e o clique tem de invalidar a
      // confirmacao, como ja acontece com o preco do item.
      const build = (priceCents: number) =>
        buildHarness({
          products: [product()],
          modifierLinks: [{ productId: 'prod-1', modifierGroupId: 'group-1' }],
          modifierGroups: [modifierGroupRow()],
          modifiers: [modifierRow({ priceCents })],
        });

      const before = await build(0).service.preview(USER, PUBLIC_ID);
      const after = await build(300).service.preview(USER, PUBLIC_ID);

      expect(before.planFingerprint).not.toBe(after.planFingerprint);
    });

    it('trocar a foto local muda a assinatura do plano', async () => {
      const build = (imageUrl: string | null) =>
        buildHarness({ products: [product({ imageUrl })] });

      const sem = await build(null).service.preview(USER, PUBLIC_ID);
      const com = await build('https://fotos.local/pizza.png').service.preview(
        USER,
        PUBLIC_ID,
      );

      expect(sem.planFingerprint).not.toBe(com.planFingerprint);
    });

    it('erro do adapter chega ao cliente com codigo e mensagem, nunca 500 mudo', async () => {
      // `IntegrationAdapterError` e Error puro: sem a traducao para
      // HttpException o Nest devolveria "Internal server error" e o operador
      // nao saberia que o problema e a credencial/config da conexao dele.
      const h = buildHarness({ products: [product()] });
      h.adapter.fetchPartnerCatalog.mockRejectedValue(
        new IntegrationAdapterError(
          'IFOOD_CATALOG_UNREADABLE',
          'Leitura do catalogo recusada com HTTP 403.',
        ),
      );

      const error = await refusal(h.service.preview(USER, PUBLIC_ID));

      expect(error.getStatus()).toBe(502);
      expect(error.getResponse()).toMatchObject({
        code: 'IFOOD_CATALOG_UNREADABLE',
        message: 'Leitura do catalogo recusada com HTTP 403.',
      });
    });

    it('sem grant do modulo, a recusa da politica de producao e 403 com o codigo, nunca 500', async () => {
      // 07/11/2026: a Caserita abriu o cardapio sem grant de CATALOG e a tela
      // dizia "servico indisponivel". Nada saiu para o iFood.
      const h = buildHarness({ products: [product()] });
      h.adapter.fetchPartnerCatalog.mockRejectedValue(
        new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED'),
      );

      const error = await refusal(h.service.preview(USER, PUBLIC_ID));

      expect(error.getStatus()).toBe(403);
      expect(error.getResponse()).toMatchObject({
        code: 'IFOOD_PRODUCTION_GRANT_REQUIRED',
        retryable: false,
      });
    });

    it('conexao pausada aponta impedimento de CONEXAO, nao de cardapio', async () => {
      const h = buildHarness({
        products: [product()],
        connection: { status: IntegrationConnectionStatus.PAUSED },
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.connectionBlockers).toEqual([
        'A conexao precisa estar ativa para publicar.',
      ]);
      expect(preview.plan.blockers).toEqual([]);
      expect(preview.publishable).toBe(false);
    });

    it('provider sem capability de catalogo e recusado antes de qualquer rede', async () => {
      // Fail-closed: sem esta checagem a chamada morreria com TypeError e a
      // tela mostraria erro interno em vez de "este canal nao publica".
      const h = buildHarness({ withoutCapability: true });

      const error = await refusal(h.service.preview(USER, PUBLIC_ID));

      expect(error.getResponse()).toMatchObject({
        code: 'INTEGRATION_CATALOG_PUBLICATION_UNSUPPORTED',
      });
    });

    it('a assinatura do plano nao muda quando o parceiro troca a ordem', async () => {
      // O parceiro nao promete ordem de categorias nem de itens. Sem ordenar
      // antes de assinar, o MESMO catalogo daria assinaturas diferentes entre o
      // preview e o publish e toda publicacao honesta voltaria 409.
      const products = [
        product(),
        product({
          id: 'prod-2',
          name: 'Refrigerante lata',
          priceCents: 700,
          categoryId: 'cat-2',
          category: { id: 'cat-2', name: 'Bebidas' },
        }),
      ];
      const pizzas = { id: 'if-cat-1', name: 'Pizzas' };
      const bebidas = { id: 'if-cat-2', name: 'Bebidas' };
      const pizzaItem = partnerItem();
      const drinkItem = partnerItem({
        id: 'if-item-2',
        externalCode: 'prod-2',
        name: 'Refrigerante lata',
        priceCents: 700,
        categoryId: 'if-cat-2',
      });

      const straight = buildHarness({
        products,
        partner: [
          catalog({
            categories: [pizzas, bebidas],
            items: [pizzaItem, drinkItem],
          }),
        ],
      });
      const shuffled = buildHarness({
        products,
        partner: [
          catalog({
            categories: [bebidas, pizzas],
            items: [drinkItem, pizzaItem],
          }),
        ],
      });

      const first = await straight.service.preview(USER, PUBLIC_ID);
      const second = await shuffled.service.preview(USER, PUBLIC_ID);

      expect(first.planFingerprint).toBe(second.planFingerprint);
    });

    it('colapsa categorias locais de mesmo nome numa unica criacao', async () => {
      // Duas categorias locais "Bebidas" e "BEBIDAS" produzem duas entradas
      // CREATE no plano; executar ao pe da letra criaria duas secoes identicas
      // — o parceiro nao deduplica por nome.
      const h = buildHarness({
        products: [
          product({
            categoryId: 'cat-1',
            category: { id: 'cat-1', name: 'Bebidas' },
          }),
          product({
            id: 'prod-2',
            name: 'Agua com gas',
            categoryId: 'cat-2',
            category: { id: 'cat-2', name: 'BEBIDAS' },
          }),
        ],
      });

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.categories).toHaveLength(2);
      expect(preview.categoriesToCreate).toEqual([
        { name: 'Bebidas', localCategoryIds: ['cat-1', 'cat-2'], sequence: 0 },
      ]);
    });
  });

  describe('publish — gate de confirmacao', () => {
    it('recusa sem tocar no banco quando o publicId digitado nao confere', async () => {
      // A confirmacao digitada e o que impede um clique errado de mudar preco ao
      // vivo na conexao errada.
      const h = buildHarness({ products: [product()] });

      const error = await refusal(
        h.service.publish(USER, PUBLIC_ID, {
          confirm: 'outra-conexao',
          reason: REASON,
          planFingerprint: 'a'.repeat(64),
        }),
      );

      expect(error).toBeInstanceOf(BadRequestException);
      expect(h.connections.findScoped).not.toHaveBeenCalled();
      expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
    });

    it('recusa justificativa curta antes de qualquer rede', async () => {
      const h = buildHarness({ products: [product()] });

      const error = await refusal(
        h.service.publish(USER, PUBLIC_ID, {
          confirm: PUBLIC_ID,
          reason: 'ok',
          planFingerprint: 'a'.repeat(64),
        }),
      );

      expect(error.getResponse()).toMatchObject({
        message:
          'Informe uma justificativa de publicacao entre 12 e 500 caracteres.',
      });
      expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
    });

    it('recusa assinatura de plano malformada antes de qualquer rede', async () => {
      const h = buildHarness({ products: [product()] });

      await refusal(
        h.service.publish(USER, PUBLIC_ID, publishInput('nao-e-um-checksum')),
      );

      expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
    });

    it('preco alterado no PORTAL do parceiro entre preview e clique da 409', async () => {
      // A assinatura precisa cobrir o delta (o preco atual do parceiro), nao
      // so o nosso preco: o `swingAck` que o operador marcou atesta o impacto,
      // e um preco mexido pelo portal do iFood no meio mudaria o impacto sem
      // mudar action nem o nosso preco. Sem o delta na assinatura, o
      // replanejamento dentro da lease produziria o MESMO fingerprint e a
      // publicacao derrubaria um preco que ninguem revisou.
      const h = buildHarness({
        products: [product({ priceCents: 5000 })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem({ priceCents: 4500 })],
          }),
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem({ priceCents: 9900 })],
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const error = await refusal(
        h.service.publish(
          USER,
          PUBLIC_ID,
          publishInput(preview.planFingerprint),
        ),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'CATALOG_PUBLICATION_PLAN_STALE',
      });
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    });

    it('preco de ADICIONAL alterado no portal em item ja-UPDATE tambem da 409', async () => {
      // O `pd` cobre o preco do ITEM, mas um item que ja e UPDATE por outro
      // motivo (preco proprio) manteria a mesma assinatura se so o preco de um
      // adicional mudasse no portal: `g:` carrega valores locais e a action
      // nao muda. Sem o estado do parceiro na assinatura, o publish
      // sobrescreveria em silencio um preco de complemento que ninguem
      // revisou.
      const partnerGroups = (baconCents: number) => [
        {
          id: 'group-1',
          name: 'Adicionais',
          min: 0,
          max: 3,
          status: 'AVAILABLE' as const,
          options: [
            {
              id: 'mod-2',
              name: 'Bacon',
              priceCents: baconCents,
              status: 'AVAILABLE' as const,
            },
          ],
        },
      ];
      const h = buildHarness({
        // Preco local 5000 vs 4500 no parceiro: o item ja e UPDATE.
        products: [product({ priceCents: 5000 })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem({ optionGroups: partnerGroups(300) })],
          }),
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem({ optionGroups: partnerGroups(500) })],
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      expect(preview.plan.items[0].action).toBe('UPDATE');

      const error = await refusal(
        h.service.publish(
          USER,
          PUBLIC_ID,
          publishInput(preview.planFingerprint),
        ),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'CATALOG_PUBLICATION_PLAN_STALE',
      });
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    });

    it('assinatura divergente devolve 409 e nao escreve no parceiro', async () => {
      // E o que transforma "pre-visualizacao + confirmacao" em garantia: sem a
      // terceira tranca, um preco editado entre o preview e o clique subiria sem
      // ninguem ter visto.
      const h = buildHarness({ products: [product()] });

      const error = await refusal(
        h.service.publish(USER, PUBLIC_ID, publishInput('f'.repeat(64))),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'CATALOG_PUBLICATION_PLAN_STALE',
      });
      expect(h.adapter.createPartnerCategory).not.toHaveBeenCalled();
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(h.audits).toHaveLength(0);
    });

    it('impedimento de cardapio recusa antes de tocar a rede de escrita', async () => {
      const h = buildHarness({
        products: [
          product(),
          product({
            id: 'prod-2',
            name: 'Suco',
            categoryId: null,
            category: null,
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const error = await refusal(
        h.service.publish(
          USER,
          PUBLIC_ID,
          publishInput(preview.planFingerprint),
        ),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'CATALOG_PUBLICATION_BLOCKED',
        blockers: [{ code: 'MISSING_CATEGORY', name: 'Suco' }],
      });
      expect(h.adapter.createPartnerCategory).not.toHaveBeenCalled();
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    });

    it('conexao pausada devolve 409 de conexao inativa', async () => {
      const h = buildHarness({
        products: [product()],
        connection: { status: IntegrationConnectionStatus.PAUSED },
      });

      const error = await refusal(
        h.service.publish(USER, PUBLIC_ID, publishInput('a'.repeat(64))),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'INTEGRATION_CONNECTION_INACTIVE',
      });
      expect(h.lease.runExclusive).not.toHaveBeenCalled();
    });

    it('publicacao concorrente devolve 409 sem tocar o adapter', async () => {
      // Dois cliques sao duas chaves de idempotencia HTTP distintas, entao a
      // exclusao tem de vir da lease: sem ela, duas leituras do catalogo vazio
      // criariam a MESMA categoria duas vezes.
      const h = buildHarness({ products: [product()], leaseAvailable: false });

      const error = await refusal(
        h.service.publish(USER, PUBLIC_ID, publishInput('a'.repeat(64))),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'CATALOG_PUBLICATION_IN_PROGRESS',
      });
      expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
    });

    it('perda da lease devolve 409, nao erro interno', async () => {
      // O relatorio ja esta no auditLog; devolver 500 diria "falhou" sobre uma
      // publicacao que pode ter aplicado.
      const h = buildHarness({ products: [product()], leaseLost: true });

      const error = await refusal(
        h.service.publish(USER, PUBLIC_ID, publishInput('a'.repeat(64))),
      );

      expect(error.getResponse()).toMatchObject({
        code: 'CATALOG_PUBLICATION_LEASE_LOST',
      });
    });
  });

  describe('publish — execucao', () => {
    it('cria a categoria uma vez e publica os dois itens nela', async () => {
      const h = buildHarness({
        products: [
          product({
            categoryId: 'cat-1',
            category: { id: 'cat-1', name: 'Bebidas' },
          }),
          product({
            id: 'prod-2',
            name: 'Agua com gas',
            priceCents: 500,
            categoryId: 'cat-2',
            category: { id: 'cat-2', name: 'BEBIDAS' },
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.createPartnerCategory).toHaveBeenCalledTimes(1);
      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(2);
      const categoryIds = h.adapter.publishPartnerItem.mock.calls.map(
        (call: AnyRecord[]) => call[1].item.categoryId,
      );
      expect(categoryIds).toEqual(['if-new-bebidas', 'if-new-bebidas']);
      expect(result.summary.published).toBe(2);
      expect(result.summary.categoriesCreated).toBe(1);
      expect(result.requiresReview).toBe(false);
      expect(h.leaseNames).toEqual(['catalog-publication:conn-1']);
    });

    it('categoria que falha nao publica seus itens, e nunca com id vazio', async () => {
      // Item publicado sem categoria fica pendurado em secao nenhuma: visivel
      // para o cliente e invisivel no cardapio.
      const h = buildHarness({
        products: [
          product(),
          product({
            id: 'prod-2',
            name: 'Refrigerante lata',
            priceCents: 700,
            categoryId: 'cat-2',
            category: { id: 'cat-2', name: 'Bebidas' },
          }),
        ],
      });
      // O TIPO do erro passou a importar, e nao e detalhe de teste: desde o
      // recibo por secao, so `IntegrationAdapterError` com `retryable === false`
      // prova que o parceiro recusou (e portanto que a secao NAO existe la).
      // Um `Error` cru nao prova nada e vira `UNCONFIRMED` — que e o desfecho
      // certo para ele, e o motivo de este fixture usar o que o adapter real
      // lanca num 422.
      h.adapter.createPartnerCategory.mockImplementation(
        async (_context: unknown, input: AnyRecord) => {
          if (input.name === 'Bebidas') {
            throw new IntegrationAdapterError(
              'IFOOD_CATEGORY_CREATE_FAILED',
              'Criacao de categoria recusada com HTTP 422.',
              false,
            );
          }
          return { id: 'if-new-pizzas' };
        },
      );
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(1);
      for (const call of h.adapter.publishPartnerItem.mock.calls) {
        expect((call[1] as AnyRecord).item.categoryId).toBeTruthy();
      }
      const failed = result.categories.find(
        (entry) => entry.outcome === 'FAILED',
      );
      expect(failed).toMatchObject({
        name: 'Bebidas',
        partnerCategoryId: null,
        error: 'Criacao de categoria recusada com HTTP 422.',
      });
      const skipped = result.items.find(
        (item) => item.localProductId === 'prod-2',
      );
      expect(skipped).toMatchObject({
        outcome: 'SKIPPED',
        skipReason: 'CATEGORY_FAILED',
      });
      expect(result.summary.published).toBe(1);
      expect(result.summary.categoriesFailed).toBe(1);
      expect(result.requiresReview).toBe(true);
    });

    it('falha parcial devolve resultado por item e grava UM auditLog', async () => {
      // Lancar aqui jogaria fora o relatorio do que JA subiu — e o item
      // recusado tem de trazer o motivo, que e o que se corrige.
      const h = buildHarness({
        products: [
          product(),
          product({
            id: 'prod-2',
            name: 'Pizza calabresa',
            priceCents: 5200,
          }),
        ],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        outcomes: [
          SUCCESS,
          {
            kind: 'PERMANENT',
            error: 'HTTP 400: item.productId must be a UUID',
          },
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.items).toHaveLength(2);
      expect(result.summary).toMatchObject({ published: 1, rejected: 1 });
      expect(result.items[1]).toMatchObject({
        outcome: 'REJECTED',
        error: 'HTTP 400: item.productId must be a UUID',
        mappingWritten: false,
      });
      expect(h.audits).toHaveLength(1);
      expect(h.audits[0]).toMatchObject({
        action: 'integration.catalog.published',
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
        userId: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      });
      expect(h.audits[0].metadata).toMatchObject({
        reason: REASON,
        publicId: PUBLIC_ID,
        executionRevision: 3,
      });
      expect(h.audits[0].after).toMatchObject({ published: 1, rejected: 1 });
    });

    it('UNKNOWN nao vira REJECTED e obriga revisao', async () => {
      // Timeout depois do PUT pode ter aplicado. Colapsar em "nao publicou"
      // faria o operador mexer no preco de novo sobre um item que talvez ja
      // esteja com o preco novo na loja.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        outcomes: [{ kind: 'UNKNOWN', error: 'socket hang up' }],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.items[0].outcome).toBe('UNKNOWN');
      expect(result.summary.unknown).toBe(1);
      expect(result.summary.rejected).toBe(0);
      expect(result.requiresReview).toBe(true);
      expect(h.creates).toHaveLength(0);
    });

    it('TRANSIENT nao colapsa com UNKNOWN', async () => {
      // A tela precisa dizer coisas diferentes: transitorio significa que o
      // parceiro NAO processou; desconhecido significa que pode ter processado.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        outcomes: [{ kind: 'TRANSIENT', error: 'HTTP 429' }],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.items[0].outcome).toBe('RETRYABLE');
      expect(result.summary).toMatchObject({ retryable: 1, unknown: 0 });
    });

    it('item UNCHANGED nao e chamado no parceiro e ainda assim ganha vinculo', async () => {
      // Republicar um cardapio intacto nao deve gastar cota — mas a publicacao
      // anterior pode ter sido feita antes de o vinculo existir, e sem ele o
      // pedido nao volta mapeado.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem()],
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(result.items[0]).toMatchObject({
        outcome: 'UNCHANGED',
        mappingWritten: true,
      });
      expect(h.creates).toHaveLength(1);
    });

    it('orcamento de tempo esgotado pula o resto e ainda devolve resultado', async () => {
      // Sem teto agregado, um cardapio grande estouraria o proxy antes de a
      // resposta existir — e resposta que nao chega e exatamente o caso em que o
      // operador nao sabe o que subiu.
      const h = buildHarness({
        products: [
          product(),
          product({ id: 'prod-2', name: 'Pizza calabresa', priceCents: 5200 }),
          product({ id: 'prod-3', name: 'Pizza portuguesa', priceCents: 5400 }),
        ],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      let clock = Date.now();
      jest.spyOn(Date, 'now').mockImplementation(() => clock);
      h.adapter.publishPartnerItem.mockImplementation(async () => {
        clock += 60_000;
        return SUCCESS;
      });

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(1);
      expect(result.summary).toMatchObject({ published: 1, skipped: 2 });
      expect(result.items.slice(1).map((item) => item.skipReason)).toEqual([
        'DEADLINE',
        'DEADLINE',
      ]);
      expect(result.requiresReview).toBe(true);
    });

    it('lease perdida no meio para de escrever no parceiro', async () => {
      // Continuar depois de perder o ownership seria escrever no catalogo de
      // dois lugares ao mesmo tempo.
      const h = buildHarness({
        products: [
          product(),
          product({ id: 'prod-2', name: 'Pizza calabresa', priceCents: 5200 }),
        ],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      h.adapter.publishPartnerItem.mockImplementation(async () => {
        h.abortLease();
        return SUCCESS;
      });

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(1);
      expect(result.items[1]).toMatchObject({
        outcome: 'SKIPPED',
        skipReason: 'LEASE_LOST',
      });
    });

    it('lease perdida no meio das CATEGORIAS para de criar secao no parceiro', async () => {
      // `createPartnerCategory` e o unico POST do fluxo que nao e idempotente:
      // o parceiro nao deduplica secao por nome. A replica que continua criando
      // depois de perder a lease duplicaria "Bebidas" ao lado da secao que a
      // nova dona esta criando — o mesmo invariante que o loop de itens ja
      // protege ("escrever no catalogo de dois lugares").
      const h = buildHarness({
        products: [
          product(),
          product({
            id: 'prod-2',
            name: 'Suco de uva',
            priceCents: 900,
            categoryId: 'cat-2',
            category: { id: 'cat-2', name: 'Bebidas' },
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      h.adapter.createPartnerCategory.mockImplementation(
        async (_context: unknown, input: AnyRecord) => {
          h.abortLease();
          return { id: `if-new-${String(input.name).toLowerCase()}` };
        },
      );

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.createPartnerCategory).toHaveBeenCalledTimes(1);
      const failed = result.categories.filter(
        (entry) => entry.outcome === 'FAILED',
      );
      expect(failed).toHaveLength(1);
      expect(failed[0].error).toMatch(/exclusividade/i);
      // E nenhum item sobe depois da perda: o guard de itens ja cobre isso.
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(
        result.items.every(
          (item) =>
            item.outcome === 'SKIPPED' && item.skipReason === 'LEASE_LOST',
        ),
      ).toBe(true);
      expect(result.requiresReview).toBe(true);
    });

    it('orcamento esgotado durante as CATEGORIAS nao dispara POST alem do teto', async () => {
      // O orcamento de parede existe para a resposta chegar antes do proxy
      // desistir; sem o check no loop de categorias, N secoes lentas estouram
      // o teto antes de o primeiro item ser considerado.
      const h = buildHarness({
        products: [
          product(),
          product({
            id: 'prod-2',
            name: 'Suco de uva',
            priceCents: 900,
            categoryId: 'cat-2',
            category: { id: 'cat-2', name: 'Bebidas' },
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      let clock = Date.now();
      jest.spyOn(Date, 'now').mockImplementation(() => clock);
      h.adapter.createPartnerCategory.mockImplementation(
        async (_context: unknown, input: AnyRecord) => {
          clock += 60_000;
          return { id: `if-new-${String(input.name).toLowerCase()}` };
        },
      );

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.createPartnerCategory).toHaveBeenCalledTimes(1);
      const failed = result.categories.filter(
        (entry) => entry.outcome === 'FAILED',
      );
      expect(failed).toHaveLength(1);
      expect(failed[0].error).toMatch(/tempo/i);
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(result.items.map((item) => item.skipReason)).toEqual([
        'DEADLINE',
        'DEADLINE',
      ]);
    });

    it('orfaos sao repassados no resultado e nunca removidos', async () => {
      // Apagar item do parceiro por ausencia no nosso cardapio faria um produto
      // legitimo desaparecer da loja no primeiro erro de mapeamento.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [
              partnerItem(),
              partnerItem({
                id: 'if-item-99',
                externalCode: 'antigo-99',
                name: 'Pizza aposentada',
              }),
            ],
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.orphans).toEqual([
        {
          partnerItemId: 'if-item-99',
          name: 'Pizza aposentada',
          externalCode: 'antigo-99',
          priceCents: 4500,
        },
      ]);
    });
  });

  /**
   * O recibo por secao — a ultima escrita direta que nao era idempotente.
   *
   * Lease e prazo (provados acima) protegem contra CONCORRENCIA. Nenhum dos
   * dois protege contra RESPOSTA PERDIDA: o POST que o iFood aceitou e cuja
   * resposta nao voltou sumia sem rastro, e a publicacao seguinte, sem ver a
   * secao no instantaneo que acabou de ler, criava "Bebidas" pela segunda vez.
   *
   * Todos os testes daqui rodam DUAS publicacoes na MESMA aparelhagem de
   * proposito: o que se prova nao e o retorno de uma chamada, e o que a segunda
   * execucao le do que a primeira deixou gravado.
   */
  describe('publish — recibo da secao', () => {
    /** Cardapio de uma secao nova, que e o caso que dispara o POST. */
    const bebidas = [
      product({
        categoryId: 'cat-1',
        category: { id: 'cat-1', name: 'Bebidas' },
      }),
    ];

    async function publishOnce(h: ReturnType<typeof buildHarness>) {
      const preview = await h.service.preview(USER, PUBLIC_ID);
      return h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
    }

    it('grava a intencao ANTES do POST e carimba o desfecho depois', async () => {
      // A ordem e o remedio inteiro: recibo depois do fio nao cobre justamente
      // a janela em que o processo morre com a secao ja criada la.
      const h = buildHarness({ products: bebidas });
      let duranteOPost: ReceiptRow | undefined;
      h.createCategory.mockImplementation(() => {
        duranteOPost = { ...h.journal[0] };
        return Promise.resolve({ id: 'if-new-bebidas' });
      });

      const result = await publishOnce(h);

      expect(duranteOPost).toMatchObject({
        status: ProviderCommandStatus.IN_FLIGHT,
        type: 'CREATE_CATALOG_CATEGORY',
        merchantRef: 'catalog-1',
        externalId: 'bebidas',
        providerRef: null,
      });
      // Nunca PENDING: PENDING e o estado que o escoamento elege, e reenvio
      // automatico deste comando e o efeito duplicado que o recibo impede.
      expect(duranteOPost?.status).not.toBe(ProviderCommandStatus.PENDING);
      expect(h.journal[0]).toMatchObject({
        status: ProviderCommandStatus.SUCCEEDED,
        providerRef: 'if-new-bebidas',
        attempts: 1,
      });
      expect(result.categories[0]).toMatchObject({
        outcome: 'CREATED',
        partnerCategoryId: 'if-new-bebidas',
      });
    });

    it('resposta perdida depois de o parceiro criar a secao: o replay NAO cria de novo', async () => {
      // O CASO QUE ESTE RECIBO EXISTE PARA COBRIR. O POST foi aceito, a
      // resposta nao voltou. Sem recibo, a publicacao seguinte replaneja, nao
      // acha "Bebidas" no instantaneo e cria a segunda — duas secoes iguais na
      // vitrine, que so saem na mao pelo Portal.
      const h = buildHarness({ products: bebidas });
      h.createCategory.mockRejectedValue(new Error('socket hang up'));

      const first = await publishOnce(h);

      expect(first.categories[0]).toMatchObject({
        outcome: 'UNCONFIRMED',
        partnerCategoryId: null,
      });
      expect(first.categories[0].error).toMatch(/Confira no Portal/i);
      expect(h.journal[0]).toMatchObject({
        status: ProviderCommandStatus.FAILED,
        providerRef: null,
      });

      // O parceiro volta ao normal: se o replay chamasse, ele criaria a segunda
      // secao com todo o sucesso do mundo. E exatamente isso que nao pode.
      h.createCategory.mockResolvedValue({
        id: 'if-new-bebidas-2',
      });

      const second = await publishOnce(h);

      expect(h.createCategory).toHaveBeenCalledTimes(1);
      expect(second.categories[0]).toMatchObject({
        outcome: 'UNCONFIRMED',
        partnerCategoryId: null,
      });
      expect(second.summary).toMatchObject({
        categoriesUnconfirmed: 1,
        categoriesCreated: 0,
        categoriesFailed: 0,
      });
      expect(second.requiresReview).toBe(true);
      // E nenhum item sobe pendurado em secao nenhuma.
      expect(h.publishItem).not.toHaveBeenCalled();
      expect(second.items[0]).toMatchObject({
        outcome: 'SKIPPED',
        skipReason: 'CATEGORY_FAILED',
      });
    });

    it('2xx sem identificador trava o replay em vez de virar recusa', async () => {
      // O pior desfecho do lote: o parceiro respondeu 200 e a secao existe la,
      // mas o corpo veio sem `id`. Ate 16/08/2026 o adapter lancava isso com
      // `retryable` no default `false`, ou seja, `partnerDefinitelyRefused`
      // dizia "recusou" — e liberava a publicacao seguinte a criar a duplicata.
      const h = buildHarness({ products: bebidas });
      h.createCategory.mockRejectedValue(
        new IntegrationAdapterError(
          'IFOOD_CATEGORY_ID_ABSENT',
          'O parceiro criou a categoria sem devolver o identificador.',
          true,
        ),
      );

      const first = await publishOnce(h);
      expect(first.categories[0].outcome).toBe('UNCONFIRMED');
      expect(h.journal[0].status).toBe(ProviderCommandStatus.FAILED);

      h.createCategory.mockResolvedValue({
        id: 'if-new-bebidas-2',
      });
      const second = await publishOnce(h);

      expect(h.createCategory).toHaveBeenCalledTimes(1);
      expect(second.categories[0].outcome).toBe('UNCONFIRMED');
    });

    it('id vazio devolvido pelo adapter nao vira secao "criada"', async () => {
      // A capability promete `{ id: string }` e nada obriga o preenchimento. Um
      // id vazio publicado como sucesso gravaria um recibo apontando para nada
      // e penduraria os itens em secao nenhuma — visiveis para o cliente e
      // invisiveis no cardapio.
      const h = buildHarness({ products: bebidas });
      h.createCategory.mockResolvedValue({ id: '' });

      const result = await publishOnce(h);

      expect(result.categories[0].outcome).toBe('UNCONFIRMED');
      expect(h.journal[0]).toMatchObject({
        status: ProviderCommandStatus.FAILED,
        providerRef: null,
      });
      expect(h.publishItem).not.toHaveBeenCalled();
    });

    it('recusa PROVADA do parceiro continua retentavel', async () => {
      // A outra metade do contrato. Um 4xx prova que nada foi criado: travar a
      // secao aqui transformaria um erro de dado corrigivel numa parede, e o
      // operador que arrumasse o nome nao conseguiria publicar nunca mais.
      const h = buildHarness({ products: bebidas });
      h.createCategory.mockRejectedValue(
        new IntegrationAdapterError(
          'IFOOD_CATEGORY_CREATE_FAILED',
          'Criacao de categoria recusada com HTTP 422.',
          false,
        ),
      );

      const first = await publishOnce(h);

      expect(first.categories[0]).toMatchObject({
        outcome: 'FAILED',
        error: 'Criacao de categoria recusada com HTTP 422.',
      });
      expect(first.summary.categoriesUnconfirmed).toBe(0);
      expect(h.journal[0].status).toBe(ProviderCommandStatus.REJECTED);

      h.createCategory.mockResolvedValue({
        id: 'if-new-bebidas',
      });
      const second = await publishOnce(h);

      expect(h.createCategory).toHaveBeenCalledTimes(2);
      expect(second.categories[0]).toMatchObject({
        outcome: 'CREATED',
        partnerCategoryId: 'if-new-bebidas',
      });
      expect(h.journal[0]).toMatchObject({
        status: ProviderCommandStatus.SUCCEEDED,
        providerRef: 'if-new-bebidas',
        attempts: 2,
      });
    });

    it('secao que ja criamos e REUSADA enquanto o instantaneo do parceiro nao a mostra', async () => {
      // A propagacao do catalogo do parceiro nao e instantanea. Com o id no
      // recibo, a segunda publicacao nao precisa esperar por ela: reusa o id e
      // os itens sobem na secao certa, sem POST nenhum.
      const h = buildHarness({ products: bebidas });

      await publishOnce(h);
      const second = await publishOnce(h);

      expect(h.createCategory).toHaveBeenCalledTimes(1);
      expect(second.categories[0]).toMatchObject({
        outcome: 'REUSED',
        partnerCategoryId: 'if-new-bebidas',
        error: null,
      });
      expect(second.summary.categoriesCreated).toBe(0);
      expect(second.requiresReview).toBe(false);
      const categoriaDoItem = h.publishItem.mock.calls[1][1].item.categoryId;
      expect(categoriaDoItem).toBe('if-new-bebidas');
    });

    it('recibo vencido devolve o controle ao catalogo do parceiro', async () => {
      // Sem vencimento o recibo vira armadilha: quem APAGA a secao no Portal
      // encontraria, para sempre, um id morto sendo reusado e itens recusados
      // um a um. Passada a janela de propagacao, quem manda e o parceiro.
      const h = buildHarness({ products: bebidas });

      await publishOnce(h);
      h.journal[0].updatedAt = new Date(Date.now() - 7 * 60 * 60_000);
      const second = await publishOnce(h);

      expect(h.createCategory).toHaveBeenCalledTimes(2);
      expect(second.categories[0].outcome).toBe('CREATED');
    });

    it('sem conseguir gravar o recibo, o POST nao sai', async () => {
      // Disparar sem recibo seria voar as cegas no unico ponto do fluxo em que
      // o parceiro nao deduplica. Nada foi criado, entao e falha comum.
      const h = buildHarness({ products: bebidas });
      h.journalMock.upsert.mockRejectedValue(new Error('banco indisponivel'));

      const result = await publishOnce(h);

      expect(h.createCategory).not.toHaveBeenCalled();
      expect(result.categories[0]).toMatchObject({
        outcome: 'FAILED',
        partnerCategoryId: null,
      });
      expect(result.categories[0].error).toMatch(/recibo/i);
      expect(result.summary.categoriesUnconfirmed).toBe(0);
    });
  });

  describe('publish — complementos', () => {
    it('o PUT leva grupos com optionIds e um produto por opcao', async () => {
      // O formato e o provado contra a API real: sem `optionIds` a API recusa
      // ("no optionGroups have optionIds") e sem a entrada de produto da opcao
      // o PUT nao cria a opcao.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        modifierLinks: [{ productId: 'prod-1', modifierGroupId: 'group-1' }],
        modifierGroups: [modifierGroupRow()],
        modifiers: [
          modifierRow(),
          modifierRow({
            id: 'mod-2',
            name: 'Bacon',
            priceCents: 500,
            sortOrder: 1,
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      const payload = h.adapter.publishPartnerItem.mock
        .calls[0][1] as AnyRecord;
      expect(payload.optionGroups).toEqual([
        {
          id: 'group-1',
          name: 'Ponto da carne',
          externalCode: 'group-1',
          status: 'AVAILABLE',
          sequence: 0,
          min: 1,
          max: 1,
          optionIds: ['mod-1', 'mod-2'],
        },
      ]);
      expect(payload.products).toEqual([
        expect.objectContaining({
          id: 'prod-1',
          optionGroups: [{ id: 'group-1', min: 1, max: 1, sequence: 0 }],
        }),
        { id: 'mod-1', externalCode: 'mod-1', name: 'Ao ponto' },
        { id: 'mod-2', externalCode: 'mod-2', name: 'Bacon' },
      ]);
      // Dinheiro cruza a fronteira uma unica vez: 500 centavos viram 5.
      expect(payload.options[1]).toMatchObject({
        id: 'mod-2',
        groupId: 'group-1',
        price: { value: 5 },
      });
    });

    it('dois itens com o MESMO grupo publicam em sequencia: o primeiro cria o grupo, o segundo so o referencia', async () => {
      // Provado na loja de teste em 11/09/2026: com os dois PUTs em paralelo
      // e o grupo inteiro nos dois, o parceiro recusava um dos lotes ("a
      // product with the id '<opcao>' already exists") — e qual deles perdia
      // dependia da corrida.
      const h = buildHarness({
        products: [
          product(),
          product({ id: 'prod-2', name: 'Pizza Calabresa' }),
        ],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        modifierLinks: [
          { productId: 'prod-1', modifierGroupId: 'group-1' },
          { productId: 'prod-2', modifierGroupId: 'group-1' },
        ],
        modifierGroups: [modifierGroupRow()],
        modifiers: [modifierRow()],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      let inFlight = 0;
      let maxInFlight = 0;
      h.publishItem.mockImplementation(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return SUCCESS;
      });

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.summary.published).toBe(2);
      // Um PUT de cada vez: sem a cadeia, os dois estariam em voo juntos.
      expect(maxInFlight).toBe(1);
      const first = sentPayload(h.publishItem, 0);
      const second = sentPayload(h.publishItem, 1);
      expect(first.item.externalCode).toBe('prod-1');
      expect(first.optionGroups.map((group) => group.id)).toEqual(['group-1']);
      expect(first.products.map((entry) => entry.id)).toEqual([
        'prod-1',
        'mod-1',
      ]);
      expect(second.item.externalCode).toBe('prod-2');
      expect(second.optionGroups).toEqual([]);
      expect(second.options).toEqual([]);
      expect(second.products.map((entry) => entry.id)).toEqual(['prod-2']);
      expect(second.products[0].optionGroups).toEqual([
        { id: 'group-1', min: 1, max: 1, sequence: 0 },
      ]);
    });

    it('continues a shared chain when the fresh GET already lists the first confirmed CREATE', async () => {
      const empty = catalog({
        categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
      });
      const afterFirst = catalog({
        categories: empty.categories,
        items: [
          partnerItem({
            optionGroups: [
              {
                id: 'group-1',
                name: 'Ponto da carne',
                min: 1,
                max: 1,
                status: 'AVAILABLE',
                options: [
                  {
                    id: 'mod-1',
                    name: 'Ao ponto',
                    priceCents: 0,
                    status: 'AVAILABLE',
                  },
                ],
              },
            ],
          }),
        ],
      });
      const h = buildHarness({
        products: [
          product(),
          product({ id: 'prod-2', name: 'Pizza Calabresa' }),
        ],
        partner: [empty, empty, empty, afterFirst],
        modifierLinks: [
          { productId: 'prod-1', modifierGroupId: 'group-1' },
          { productId: 'prod-2', modifierGroupId: 'group-1' },
        ],
        modifierGroups: [modifierGroupRow()],
        modifiers: [modifierRow()],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(result.summary.published).toBe(2);
      expect(h.publishItem).toHaveBeenCalledTimes(2);
      expect(sentPayload(h.publishItem, 1).options).toEqual([]);
      const reservations = jest
        .mocked(publicationCommands.reserveCatalogPublication)
        .mock.calls.slice(-2);
      expect(reservations[0][7]).toEqual(new Set());
      expect(reservations[1][7]).toEqual(new Set(['mod-1']));
    });

    it('se o primeiro PUT da cadeia e recusado, o segundo leva o grupo inteiro', async () => {
      // Lote recusado nao cria nada: o grupo continua nao existindo, e o
      // segundo item precisa cria-lo.
      const h = buildHarness({
        products: [
          product(),
          product({ id: 'prod-2', name: 'Pizza Calabresa' }),
        ],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        modifierLinks: [
          { productId: 'prod-1', modifierGroupId: 'group-1' },
          { productId: 'prod-2', modifierGroupId: 'group-1' },
        ],
        modifierGroups: [modifierGroupRow()],
        modifiers: [modifierRow()],
        outcomes: [{ kind: 'PERMANENT', error: 'HTTP 400' }, SUCCESS],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.summary).toMatchObject({ published: 1, rejected: 1 });
      const second = sentPayload(h.publishItem, 1);
      expect(second.optionGroups.map((group) => group.id)).toEqual(['group-1']);
      expect(second.products.map((entry) => entry.id)).toEqual([
        'prod-2',
        'mod-1',
      ]);
    });

    it('grupo que o parceiro JA mostra em outro item entra so como referencia, desde o primeiro PUT', async () => {
      // O instantaneo do parceiro e a primeira fonte do que ja existe la —
      // inclusive grupo de um item que nao e nosso.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [
              partnerItem({
                id: 'if-item-9',
                externalCode: 'prod-9',
                name: 'Pizza de outra casa',
                optionGroups: [
                  {
                    id: 'group-1',
                    name: 'Ponto da carne',
                    min: 1,
                    max: 1,
                    status: 'AVAILABLE',
                    options: [
                      {
                        id: 'mod-1',
                        name: 'Ao ponto',
                        priceCents: 0,
                        status: 'AVAILABLE',
                      },
                    ],
                  },
                ],
              }),
            ],
          }),
        ],
        modifierLinks: [{ productId: 'prod-1', modifierGroupId: 'group-1' }],
        modifierGroups: [modifierGroupRow()],
        modifiers: [modifierRow()],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      const payload = sentPayload(h.publishItem, 0);
      expect(payload.optionGroups).toEqual([]);
      expect(payload.options).toEqual([]);
      expect(payload.products.map((entry) => entry.id)).toEqual(['prod-1']);
      expect(payload.products[0].optionGroups).toEqual([
        { id: 'group-1', min: 1, max: 1, sequence: 0 },
      ]);
    });

    it('itens sem grupo em comum continuam publicando em paralelo', async () => {
      const h = buildHarness({
        products: [
          product(),
          product({ id: 'prod-2', name: 'Pizza Calabresa' }),
        ],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        modifierLinks: [
          { productId: 'prod-1', modifierGroupId: 'group-1' },
          { productId: 'prod-2', modifierGroupId: 'group-2' },
        ],
        modifierGroups: [
          modifierGroupRow(),
          modifierGroupRow({ id: 'group-2', name: 'Adicionais' }),
        ],
        modifiers: [
          modifierRow(),
          modifierRow({ id: 'mod-2', modifierGroupId: 'group-2' }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      let inFlight = 0;
      let maxInFlight = 0;
      h.publishItem.mockImplementation(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return SUCCESS;
      });

      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(ITEM_PUBLISH_CONCURRENCY).toBeGreaterThanOrEqual(2);
      expect(maxInFlight).toBe(2);
    });
  });

  describe('publish — pipeline de foto', () => {
    const IMAGE_URL = 'https://fotos.local/pizza.png';
    const BYTES = Buffer.from('png-bytes');
    const SHA = createHash('sha256').update(BYTES).digest('hex');

    function spyDownload(h: ReturnType<typeof buildHarness>) {
      const target = h.service as unknown as {
        downloadImage: (
          url: string,
        ) => Promise<{ bytes: Buffer; contentType: string }>;
      };
      return jest
        .spyOn(target, 'downloadImage')
        .mockResolvedValue({ bytes: BYTES, contentType: 'image/png' });
    }

    function optionPhotoHarness(
      overrides: Parameters<typeof buildHarness>[0] = {},
    ) {
      const harness = buildHarness({
        products: [product()],
        modifierLinks: [{ productId: 'prod-1', modifierGroupId: 'group-1' }],
        modifierGroups: [modifierGroupRow()],
        modifiers: [modifierRow({ imageUrl: IMAGE_URL })],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        ...overrides,
      });
      return {
        ...harness,
        adapter: harness.adapter as {
          publishPartnerItem: jest.Mock;
          uploadCatalogImage: jest.Mock;
          fetchPartnerCatalog: jest.Mock;
        },
      };
    }
    const optionPartner = (path = 'merchant-1/antiga.png') =>
      partnerItem({
        optionGroups: [
          {
            id: 'group-1',
            name: 'Ponto da carne',
            min: 1,
            max: 1,
            status: 'AVAILABLE',
            options: [
              {
                id: 'mod-1',
                name: 'Ao ponto',
                priceCents: 0,
                status: 'AVAILABLE',
                imagePath: path,
              },
            ],
          },
        ],
      });
    const optionCache = {
      sourceUrl: IMAGE_URL,
      sha256: SHA,
      partnerPath: 'merchant-1/antiga.png',
    };

    it('foto do complemento sobe com a identidade correta mesmo sem foto do produto principal', async () => {
      const h = optionPhotoHarness();
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(sentPayload(h.adapter.publishPartnerItem, 0).products).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'mod-1',
            externalCode: 'mod-1',
            imagePath: 'merchant-1/upload-1.png',
          }),
        ]),
      );
      expect(
        sentPayload(h.adapter.publishPartnerItem, 0).products[0].imagePath,
      ).toBeUndefined();
      expect(result.items[0].photoWarning).toBeNull();
      expect(h.creates[0]).toMatchObject({
        metadata: {
          optionImages: {
            'mod-1': { ...optionCache, partnerPath: 'merchant-1/upload-1.png' },
          },
        },
      });
    });

    it('opcao compartilhada sobe uma vez e nao recria o produto no segundo item', async () => {
      const h = optionPhotoHarness({
        products: [product(), product({ id: 'prod-2', name: 'Outra pizza' })],
        modifierLinks: [
          { productId: 'prod-1', modifierGroupId: 'group-1' },
          { productId: 'prod-2', modifierGroupId: 'group-1' },
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.uploadCatalogImage).toHaveBeenCalledTimes(1);
      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(2);
      expect(
        sentPayload(h.adapter.publishPartnerItem, 1).products.map(
          (entry) => entry.id,
        ),
      ).toEqual(['prod-2']);
    });

    it('editar bytes da foto do complemento na mesma URL invalida UNCHANGED e atualiza o produto da opcao', async () => {
      const h = optionPhotoHarness({
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [optionPartner()],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              optionImages: {
                'mod-1': { ...optionCache, sha256: 'outro-hash' },
              },
            },
          }),
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      expect(preview.plan.items[0].action).toBe('UPDATE');
      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(sentPayload(h.adapter.publishPartnerItem, 0).item.id).toBe(
        'if-item-1',
      );
      expect(
        sentPayload(h.adapter.publishPartnerItem, 0).products[1].imagePath,
      ).toBe('merchant-1/upload-1.png');
      expect(h.updates[0]).toMatchObject({
        data: { metadata: { optionImages: { 'mod-1': { sha256: SHA } } } },
      });
    });

    it('cache validado por bytes e snapshot evita upload e PUT de opcao intacta', async () => {
      const h = optionPhotoHarness({
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [optionPartner()],
          }),
        ],
        mappings: [
          mappingRow({ metadata: { optionImages: { 'mod-1': optionCache } } }),
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      expect(preview.plan.items[0].action).toBe('UNCHANGED');
      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.uploadCatalogImage).not.toHaveBeenCalled();
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    });

    it('republicar outro campo preserva o cache validado mais recente de uma opcao compartilhada', async () => {
      const h = optionPhotoHarness({
        products: [
          product({ name: 'Pizza renomeada' }),
          product({ id: 'prod-2', name: 'Outra pizza' }),
        ],
        modifierLinks: [
          { productId: 'prod-1', modifierGroupId: 'group-1' },
          { productId: 'prod-2', modifierGroupId: 'group-1' },
        ],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [
              optionPartner(),
              {
                ...optionPartner(),
                id: 'if-item-2',
                externalCode: 'prod-2',
                name: 'Outra pizza',
              },
            ],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              publishedAt: '2026-10-20T10:00:00.000Z',
              optionImages: {
                'mod-1': {
                  ...optionCache,
                  sha256: 'stale-bytes',
                  partnerPath: 'merchant-1/stale.png',
                },
              },
            },
          }),
          mappingRow({
            id: 'map-2',
            externalId: 'prod-2',
            localEntityId: 'prod-2',
            externalNameKey: 'nome:outra pizza',
            metadata: {
              publishedAt: '2026-10-21T10:00:00.000Z',
              optionImages: { 'mod-1': optionCache },
            },
          }),
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.uploadCatalogImage).not.toHaveBeenCalled();
      expect(h.updates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            where: expect.objectContaining({ id: 'map-1' }) as unknown,
            data: expect.objectContaining({
              metadata: expect.objectContaining({
                optionImages: { 'mod-1': optionCache },
              }) as unknown,
            }) as unknown,
          }),
        ]),
      );
    });

    it('falha de upload da opcao conserva foto antiga e informa o nome sem impedir preco', async () => {
      const h = optionPhotoHarness({
        products: [product({ priceCents: 5000 })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [optionPartner()],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              optionImages: { 'mod-1': { ...optionCache, sha256: 'antigo' } },
            },
          }),
        ],
      });
      spyDownload(h);
      h.adapter.uploadCatalogImage.mockRejectedValue(
        new Error('CDN indisponivel'),
      );
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(result.items[0]).toMatchObject({
        outcome: 'PUBLISHED',
        photoWarning: 'Ao ponto: CDN indisponivel',
      });
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(
        publicationCommands.dispatchPublicationChildren,
      ).toHaveBeenCalled();
      expect(h.updates).toHaveLength(0);
    });

    it('item recusado nao grava cache de foto da opcao como publicada', async () => {
      const h = optionPhotoHarness({
        outcomes: [{ kind: 'PERMANENT', error: 'rejeitado' }],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(result.items[0].outcome).toBe('REJECTED');
      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
    });

    it('criacao com complemento preexistente aplica a foto por UPDATE apos resolver a nova identidade', async () => {
      const existing = catalog({
        categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
        items: [{ ...optionPartner(), externalCode: 'outro-produto' }],
      });
      const afterCreation = catalog({
        ...existing,
        items: [
          ...existing.items,
          { ...optionPartner(), id: 'new-partner-item' },
        ],
      });
      const h = optionPhotoHarness({
        partner: [existing, existing, existing, afterCreation],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(2);
      expect(
        sentPayload(h.adapter.publishPartnerItem, 0).products.map(
          (entry) => entry.id,
        ),
      ).toEqual(['prod-1']);
      expect(sentPayload(h.adapter.publishPartnerItem, 1).item.id).toBe(
        'new-partner-item',
      );
      expect(
        sentPayload(h.adapter.publishPartnerItem, 1).products[1].imagePath,
      ).toBe('merchant-1/upload-1.png');
      expect(result.items[0].photoWarning).toBeNull();
      expect(h.creates[0]).toMatchObject({
        metadata: { optionImages: { 'mod-1': { sha256: SHA } } },
      });
    });

    it.each(['UNKNOWN', 'QUEUED'] as const)(
      'PATCH filho %s impede segundo PUT de foto e conserva a pendencia',
      async (pending) => {
        const existing = catalog({
          categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
          items: [{ ...optionPartner(), externalCode: 'outro-produto' }],
        });
        const h = optionPhotoHarness({ partner: [existing] });
        spyDownload(h);
        jest
          .mocked(publicationCommands.dispatchPublicationChildren)
          .mockResolvedValueOnce(pending);
        const preview = await h.service.preview(USER, PUBLIC_ID);
        const result = await h.service.publish(
          USER,
          PUBLIC_ID,
          publishInput(preview.planFingerprint),
        );
        expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(1);
        expect(result.items[0]).toMatchObject({
          outcome: pending,
          mappingWritten: false,
          photoWarning: expect.stringContaining(
            'Primeiro conclua ou resolva',
          ) as unknown,
        });
        expect(h.creates).toHaveLength(0);
      },
    );

    it('segundo PUT incerto preserva UNKNOWN e nao grava mapping nem cache', async () => {
      const existing = catalog({
        categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
        items: [{ ...optionPartner(), externalCode: 'outro-produto' }],
      });
      const afterCreation = catalog({
        ...existing,
        items: [
          ...existing.items,
          { ...optionPartner(), id: 'new-partner-item' },
        ],
      });
      const h = optionPhotoHarness({
        partner: [existing, existing, existing, afterCreation],
        outcomes: [
          SUCCESS,
          { kind: 'UNKNOWN', error: 'batch still processing' },
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(2);
      expect(result.items[0]).toMatchObject({
        outcome: 'UNKNOWN',
        mappingWritten: false,
      });
      expect(result.summary.unknown).toBe(1);
      expect(h.creates).toHaveLength(0);
    });

    it('opcao surgida apos a reserva aborta sem PUT nem PATCH filho', async () => {
      const original = catalog({
        categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
        items: [],
      });
      const fresh = catalog({
        ...original,
        items: [{ ...optionPartner(), externalCode: 'outro-produto' }],
      });
      const h = optionPhotoHarness({ partner: [original, original, fresh] });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const before = jest.mocked(
        publicationCommands.dispatchPublicationChildren,
      ).mock.calls.length;
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(result.items[0]).toMatchObject({
        outcome: 'RETRYABLE',
        error: expect.stringContaining('PLAN_STALE') as unknown,
      });
      expect(
        jest.mocked(publicationCommands.dispatchPublicationChildren).mock.calls,
      ).toHaveLength(before);
      expect(
        publicationCommands.settleCatalogPublication,
      ).toHaveBeenLastCalledWith(
        h.prisma,
        expect.anything(),
        expect.objectContaining({ kind: 'TRANSIENT' }),
        undefined,
      );
    });

    it('identidade ainda ausente apos criacao informa foto pendente e nao cacheia sucesso inexistente', async () => {
      const existing = catalog({
        categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
        items: [{ ...optionPartner(), externalCode: 'outro-produto' }],
      });
      const h = optionPhotoHarness({ partner: [existing] });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);
      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );
      expect(h.adapter.publishPartnerItem).toHaveBeenCalledTimes(1);
      expect(result.items[0].outcome).toBe('PARTIAL');
      expect(result.items[0].photoWarning).toContain(
        'republique para concluir',
      );
      expect(h.creates).toHaveLength(0);
    });

    it('trocar URL da foto do complemento muda a assinatura mesmo com UPDATE por preco', async () => {
      const h = optionPhotoHarness();
      const before = await h.service.preview(USER, PUBLIC_ID);
      const edited = optionPhotoHarness({
        modifiers: [modifierRow({ imageUrl: 'https://fotos.local/novo.png' })],
      });
      const after = await edited.service.preview(USER, PUBLIC_ID);
      expect(after.planFingerprint).not.toBe(before.planFingerprint);
    });

    it('foto nova: baixa, sobe, publica o caminho e grava o cache no vinculo', async () => {
      const h = buildHarness({
        products: [product({ imageUrl: IMAGE_URL })],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const download = spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(download).toHaveBeenCalledWith(IMAGE_URL);
      expect(h.adapter.uploadCatalogImage).toHaveBeenCalledTimes(1);
      expect(h.adapter.uploadCatalogImage.mock.calls[0][1]).toEqual({
        base64: BYTES.toString('base64'),
        contentType: 'image/png',
      });
      const payload = h.adapter.publishPartnerItem.mock
        .calls[0][1] as AnyRecord;
      expect(payload.products[0].imagePath).toBe('merchant-1/upload-1.png');
      expect(result.items[0].photoWarning).toBeNull();
      // O cache e o que evita reenviar os mesmos bytes na proxima publicacao.
      expect(h.creates[0].metadata.image).toEqual({
        sourceUrl: IMAGE_URL,
        sha256: SHA,
        partnerPath: 'merchant-1/upload-1.png',
      });
    });

    it('bytes identicos ao cache: reusa o caminho sem novo upload', async () => {
      const h = buildHarness({
        // Preco local diferente do parceiro: o item e UPDATE, entao o
        // pipeline roda — e prova que rodar nao significa reenviar.
        products: [product({ imageUrl: IMAGE_URL, priceCents: 5000 })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [partnerItem()],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              strategy: 'CATALOG_PUBLICATION',
              image: {
                sourceUrl: IMAGE_URL,
                sha256: SHA,
                partnerPath: 'merchant-1/antiga.png',
              },
            },
          }),
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.uploadCatalogImage).not.toHaveBeenCalled();
      const payload = h.adapter.publishPartnerItem.mock
        .calls[0][1] as AnyRecord;
      expect(payload.products[0].imagePath).toBe('merchant-1/antiga.png');
      expect(result.items[0]).toMatchObject({
        outcome: 'PUBLISHED',
        photoWarning: null,
        mappingWritten: true,
      });
      // Nada novo a cachear: o vinculo ja aponta certo e a foto nao mudou.
      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
    });

    it('foto com bytes conferidos mantem o item UNCHANGED sem upload nem PUT', async () => {
      // O cache prova URL + caminho, mas nao os bytes ATUAIS da URL — a
      // verificacao baixa e compara o hash antes de aceitar o UNCHANGED. Com
      // bytes iguais, nada sobe: nem upload, nem PUT.
      const h = buildHarness({
        products: [product({ imageUrl: IMAGE_URL })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [
              partnerItem({
                imagePath:
                  'https://static-images.ifood.com.br/pratos/merchant-1/antiga.png',
              }),
            ],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              strategy: 'CATALOG_PUBLICATION',
              image: {
                sourceUrl: IMAGE_URL,
                sha256: SHA,
                partnerPath: 'merchant-1/antiga.png',
              },
            },
          }),
        ],
      });
      const download = spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.items[0].outcome).toBe('UNCHANGED');
      expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
      expect(h.adapter.uploadCatalogImage).not.toHaveBeenCalled();
      expect(download).toHaveBeenCalledWith(IMAGE_URL);
    });

    it('bytes trocados atras da MESMA URL derrubam o UNCHANGED e sobem a foto nova', async () => {
      // `samePublishedPhoto` so prova URL + caminho. Sem conferir os bytes, o
      // operador que troca o arquivo NO LUGAR (mesma URL) veria "nada a
      // publicar" para sempre — o publish pula itens UNCHANGED, entao o
      // pipeline de hash nunca rodaria e a foto velha ficaria na loja.
      const h = buildHarness({
        products: [product({ imageUrl: IMAGE_URL })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [
              partnerItem({
                imagePath:
                  'https://static-images.ifood.com.br/pratos/merchant-1/antiga.png',
              }),
            ],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              strategy: 'CATALOG_PUBLICATION',
              image: {
                sourceUrl: IMAGE_URL,
                // Hash dos bytes ANTIGOS: o arquivo foi substituido na mesma URL.
                sha256: 'f'.repeat(64),
                partnerPath: 'merchant-1/antiga.png',
              },
            },
          }),
        ],
      });
      spyDownload(h);
      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.items[0].action).toBe('UPDATE');
      expect(preview.publishable).toBe(true);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.adapter.uploadCatalogImage).toHaveBeenCalledTimes(1);
      const payload = h.adapter.publishPartnerItem.mock
        .calls[0][1] as AnyRecord;
      expect(payload.products[0].imagePath).toBe('merchant-1/upload-1.png');
      expect(result.items[0]).toMatchObject({
        outcome: 'PUBLISHED',
        photoWarning: null,
      });
    });

    it('verificacao de bytes que falha no download NAO inventa UPDATE', async () => {
      // Download que falha nao PROVA mudanca: um solucco do CDN nao pode
      // transformar um cardapio intacto em publicacao pendente.
      const h = buildHarness({
        products: [product({ imageUrl: IMAGE_URL })],
        partner: [
          catalog({
            categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
            items: [
              partnerItem({
                imagePath:
                  'https://static-images.ifood.com.br/pratos/merchant-1/antiga.png',
              }),
            ],
          }),
        ],
        mappings: [
          mappingRow({
            metadata: {
              strategy: 'CATALOG_PUBLICATION',
              image: {
                sourceUrl: IMAGE_URL,
                sha256: SHA,
                partnerPath: 'merchant-1/antiga.png',
              },
            },
          }),
        ],
      });
      const target = h.service as unknown as {
        downloadImage: (url: string) => Promise<unknown>;
      };
      jest
        .spyOn(target, 'downloadImage')
        .mockRejectedValue(new Error('ECONNRESET'));

      const preview = await h.service.preview(USER, PUBLIC_ID);

      expect(preview.plan.items[0].action).toBe('UNCHANGED');
      expect(preview.publishable).toBe(false);
    });

    it('upload que falha NAO derruba o item: vira aviso no resultado', async () => {
      // Foto e acessorio, preco e essencial: o PUT segue sem imagePath e o
      // operador ve o aviso por item.
      const h = buildHarness({
        products: [product({ imageUrl: IMAGE_URL })],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      spyDownload(h);
      h.adapter.uploadCatalogImage.mockRejectedValue(
        new Error('Upload de imagem recusado com HTTP 500: instabilidade.'),
      );
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.items[0]).toMatchObject({
        outcome: 'PUBLISHED',
        photoWarning: 'Upload de imagem recusado com HTTP 500: instabilidade.',
      });
      const payload = h.adapter.publishPartnerItem.mock
        .calls[0][1] as AnyRecord;
      expect('imagePath' in payload.products[0]).toBe(false);
      // Sem upload confirmado, nada e cacheado — cache mentiroso faria a
      // proxima publicacao pular um upload que nunca aconteceu.
      expect(h.creates[0].metadata.image).toBeUndefined();
      // Aviso nao e falha: o cardapio publicou e o relatorio nao exige releitura.
      expect(result.requiresReview).toBe(false);
    });

    it('reescrita do vinculo PRESERVA o cache de foto que ja estava la', async () => {
      // Montar o metadata do zero apagaria o hash do ultimo upload e a
      // publicacao seguinte reenviaria os mesmos bytes.
      const cached = {
        sourceUrl: IMAGE_URL,
        sha256: SHA,
        partnerPath: 'merchant-1/antiga.png',
      };
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        mappings: [
          mappingRow({
            externalId: 'IF-SORTEADO-778',
            externalNameKey: null,
            metadata: { strategy: 'MANUAL', image: cached },
          }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.updates).toHaveLength(1);
      expect(h.updates[0].data.metadata.image).toEqual(cached);
    });

    it('recusa uma foto que aponta para metadados internos antes do download', async () => {
      const h = buildHarness();
      const target = h.service as unknown as {
        downloadImage: (url: string) => Promise<unknown>;
      };
      await expect(
        target.downloadImage('http://169.254.169.254/latest/meta-data/'),
      ).rejects.toThrow(/URL HTTPS publica/);
    });

    it('download de foto que trava e abortado pelo teto de tempo, com motivo acionavel', async () => {
      const h = buildHarness();
      const downloadSpy = jest
        .spyOn(publicDownloads, 'downloadPublicHttps')
        .mockRejectedValue(
          new publicDownloads.PublicDownloadError('DOWNLOAD_TIMEOUT'),
        );
      const target = h.service as unknown as {
        downloadImage: (
          url: string,
          timeoutMs?: number,
        ) => Promise<{ bytes: Buffer; contentType: string }>;
      };

      await expect(
        target.downloadImage('https://fotos.local/trava.png', 25),
      ).rejects.toThrow(/tempo limite/);
      expect(downloadSpy).toHaveBeenCalledWith(
        'https://fotos.local/trava.png',
        {
          timeoutMs: 25,
          maxBytes: 5 * 1024 * 1024,
        },
      );
    });
  });

  /**
   * A-13 / A-03b (auditoria Catalog, 22/08/2026).
   */
  describe('publish — foto acima do teto e 100+ itens no orcamento', () => {
    // `USER` ja e `JwtPayload` desde 11/09/2026; o alias fica pelos testes
    // que o usam.
    const OPERATOR = USER;

    it('foto maior que 5 MB vira AVISO de foto e o PUT do item segue sem imagePath', async () => {
      // O teto e o do parceiro: subir o arquivo so compraria a recusa dele
      // depois. Mas foto e acessorio — o preco do item nao fica refem dela.
      const h = buildHarness({
        products: [product({ imageUrl: 'https://fotos.local/gigante.png' })],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const downloadSpy = jest
        .spyOn(publicDownloads, 'downloadPublicHttps')
        .mockRejectedValue(
          new publicDownloads.PublicDownloadError('DOWNLOAD_TOO_LARGE'),
        );
      const preview = await h.service.preview(OPERATOR, PUBLIC_ID);

      const result = await h.service.publish(
        OPERATOR,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(downloadSpy).toHaveBeenCalledTimes(1);
      const uploadImage = h.adapter.uploadCatalogImage as jest.Mock;
      expect(uploadImage).not.toHaveBeenCalled();
      expect(h.publishItem).toHaveBeenCalledTimes(1);
      const [, payload] = h.publishItem.mock.calls[0] as [
        unknown,
        { products: Array<{ imagePath?: string }> },
      ];
      expect(payload.products[0].imagePath).toBeUndefined();
      expect(result.items[0]).toMatchObject({ outcome: 'PUBLISHED' });
      expect(result.items[0].photoWarning).toMatch(/5 MB/);
      // Nada e cacheado: um upload que nao aconteceu nao prova nada.
      const metadata = h.creates[0].metadata as { image?: unknown } | undefined;
      expect(metadata?.image).toBeUndefined();
    });

    it('20 itens sobem com ate 6 PUTs em voo, fotos resolvidas ANTES, relatorio na ordem do plano', async () => {
      const products = Array.from({ length: 20 }, (_, index) =>
        product({
          id: `prod-${index + 1}`,
          name: `Pizza ${String(index + 1).padStart(2, '0')}`,
          priceCents: 4000 + index,
          imageUrl: index < 8 ? `https://fotos.local/${index + 1}.png` : null,
        }),
      );
      const h = buildHarness({
        products,
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const target = h.service as unknown as {
        downloadImage: (
          url: string,
        ) => Promise<{ bytes: Buffer; contentType: string }>;
      };
      const sequence: string[] = [];
      let imagesInFlight = 0;
      let maxImagesInFlight = 0;
      jest.spyOn(target, 'downloadImage').mockImplementation(async (url) => {
        imagesInFlight += 1;
        maxImagesInFlight = Math.max(maxImagesInFlight, imagesInFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        imagesInFlight -= 1;
        sequence.push(`foto:${url}`);
        return { bytes: Buffer.from(url), contentType: 'image/png' };
      });
      // O transporte falso CONTA a concorrencia: e a medida do item, nao a
      // duracao.
      const PUT_MS = 20;
      let inFlight = 0;
      let maxInFlight = 0;
      h.publishItem.mockImplementation(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        sequence.push('put');
        await new Promise((resolve) => setTimeout(resolve, PUT_MS));
        inFlight -= 1;
        return SUCCESS;
      });
      const preview = await h.service.preview(OPERATOR, PUBLIC_ID);

      const result = await h.service.publish(
        OPERATOR,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.publishItem).toHaveBeenCalledTimes(20);
      /*
       * A PROVA DA CONCORRENCIA E O CONTADOR, NUNCA O RELOGIO — e isto mudou
       * em 29/08/2026.
       *
       * Aqui existia tambem um `elapsedMs < (20 * PUT_MS) / 2`, medido com
       * `Date.now()` em volta do publish. O comentario que o acompanhava ja
       * confessava a natureza da coisa ("metade do sequencial ja prova que os
       * PUTs nao sairam um atras do outro"): era um PROXY, e um proxy que so
       * vale enquanto a maquina estiver ociosa. Rodando este arquivo sozinho
       * ele passava; com a suite `src/integrations` inteira em paralelo mediu
       * 211 ms contra um teto de 200 e reprovou. Teste que decide por carga de
       * CPU e vermelho por sorteio — o tipo mais caro, porque ensina a equipe a
       * ignorar o CI.
       *
       * `maxInFlight` afirma o MESMO fato de forma direta e imune a carga: seis
       * PUTs estiveram no ar ao mesmo tempo. E `toBe` (e nao
       * `toBeGreaterThanOrEqual`) tambem prende o outro lado do contrato — o
       * teto de concorrencia nunca foi ultrapassado.
       */
      expect(maxInFlight).toBe(ITEM_PUBLISH_CONCURRENCY);
      expect(maxImagesInFlight).toBeLessThanOrEqual(ITEM_IMAGE_CONCURRENCY);
      expect(maxImagesInFlight).toBeGreaterThan(1);
      // Todas as fotos resolvidas ANTES do primeiro PUT.
      expect(sequence.indexOf('put')).toBe(8);
      // Relatorio na ORDEM DO PLANO, um resultado por item, todos PUBLISHED.
      expect(result.items.map((item) => item.name)).toEqual(
        preview.plan.items.map((item) => item.name),
      );
      expect(result.items.every((item) => item.outcome === 'PUBLISHED')).toBe(
        true,
      );
      expect(result.summary.published).toBe(20);
      // As 8 fotos subiram e foram cacheadas no vinculo dos itens certos.
      expect(h.adapter.uploadCatalogImage as jest.Mock).toHaveBeenCalledTimes(
        8,
      );
      const cachedImageOwners = h.creates
        .filter(
          (row) =>
            (row.metadata as { image?: unknown } | undefined)?.image !==
            undefined,
        )
        .map((row) => String(row.localEntityId));
      expect(cachedImageOwners).toEqual(
        products.slice(0, 8).map((row) => String(row.id)),
      );
    });
  });

  describe('publish — vinculo local', () => {
    it('cria o vinculo apontando externalId para o nosso id de produto', async () => {
      // E isto que faz o pedido voltar JA mapeado: o materializador so casa
      // produto por linha viva de mapping.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.updates).toHaveLength(0);
      expect(h.creates).toHaveLength(1);
      expect(h.creates[0]).toMatchObject({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'conn-1',
        executionRevision: 3,
        externalEntityType: 'PRODUCT',
        externalId: 'prod-1',
        externalNameKey: 'nome:pizza margherita',
        localEntityType: 'Product',
        localEntityId: 'prod-1',
        createdBy: 'user-1',
      });
      expect(result.summary.mappingsWritten).toBe(1);
    });

    it('vinculo preexistente com outro externalId e ATUALIZADO, nao duplicado', async () => {
      // O caso real e o codigo sorteado do sandbox: existe unicidade parcial por
      // produto local, entao criar uma segunda linha daria P2002 e a publicacao
      // perderia o relatorio por causa do vinculo.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        mappings: [
          mappingRow({ externalId: 'IF-SORTEADO-778', externalNameKey: null }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(1);
      expect(h.updates[0].where).toMatchObject({
        id: 'map-1',
        tenantId: 'tenant-1',
      });
      expect(h.updates[0].data).toMatchObject({
        externalId: 'prod-1',
        externalNameKey: 'nome:pizza margherita',
      });
      expect(h.updates[0].data.metadata).toMatchObject({
        strategy: 'CATALOG_PUBLICATION',
        previousExternalId: 'IF-SORTEADO-778',
      });
      expect(result.items[0].mappingWritten).toBe(true);
    });

    it('vinculo que ja aponta certo nao e reescrito', async () => {
      // Republicar um cardapio grande abriria uma transacao por item para nao
      // mudar nada.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
        mappings: [mappingRow()],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
      expect(result.items[0].mappingWritten).toBe(true);
      expect(result.summary.mappingsWritten).toBe(1);
    });

    it('banco caido na LEITURA dos vinculos nao perde o relatorio', async () => {
      // Os PUTs no parceiro ja aconteceram quando esta leitura roda. Deixar o
      // erro subir perderia as DUAS copias do relatorio de uma vez: a resposta
      // HTTP (500 generico) e o auditLog, que ainda nao foi gravado.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      // A PRIMEIRA leitura (o replanejamento dentro da lease, que consulta os
      // vinculos para casar item importado com item do parceiro) passa; a
      // SEGUNDA — a da gravacao do vinculo, ja depois dos PUTs — e a que cai.
      // Sem esta separacao o teste derrubaria o planejamento e provaria o
      // contrario do que quer: que nada foi publicado.
      h.prisma.integrationMapping.findMany.mockResolvedValueOnce([]);
      h.prisma.integrationMapping.findMany.mockRejectedValue(
        new Error('Timed out fetching a new connection from the pool'),
      );

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.summary.published).toBe(1);
      expect(result.items[0]).toMatchObject({
        outcome: 'PUBLISHED',
        mappingWritten: false,
        mappingError: 'Timed out fetching a new connection from the pool',
      });
      expect(result.requiresReview).toBe(true);
      // A copia do banco continua existindo: o auditLog foi gravado.
      expect(h.audits).toHaveLength(1);
    });

    it('banco caido no PLANEJAMENTO nao publica nada', async () => {
      // O outro lado da moeda do teste acima, e o mais perigoso dos dois.
      //
      // A leitura de vinculos do replanejamento e o que faz um item IMPORTADO
      // (que ainda nao carrega o nosso externalCode la) ser reconhecido como
      // UPDATE. Se ela falhasse em silencio, o planejador leria o catalogo do
      // parceiro como se aqueles itens nao existissem, classificaria todos como
      // CREATE — e a publicacao criaria uma SEGUNDA copia de cada um na loja do
      // cliente. Falhar fechado, antes de qualquer PUT, e o comportamento certo.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      h.prisma.integrationMapping.findMany.mockRejectedValue(
        new Error('Timed out fetching a new connection from the pool'),
      );

      await expect(
        h.service.publish(
          USER,
          PUBLIC_ID,
          publishInput(preview.planFingerprint),
        ),
      ).rejects.toThrow('Timed out fetching a new connection from the pool');

      // O que importa nao e a excecao: e nao ter tocado na loja do cliente.
      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
    });

    it('auditLog que falha nao transforma o relatorio em 500', async () => {
      // O auditLog e a copia que sobrevive a um socket caido; quando ELE cai,
      // a resposta HTTP vira a unica copia — e derruba-la perderia as duas.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      h.prisma.auditLog.create.mockRejectedValue(
        new Error('connection closed'),
      );

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.summary.published).toBe(1);
      expect(result.items[0].outcome).toBe('PUBLISHED');
    });

    it('falha ao gravar o vinculo nao derruba a publicacao', async () => {
      // O item ESTA publicado. Trocar o relatorio inteiro por um erro de vinculo
      // seria trocar um problema pequeno por um grande.
      const h = buildHarness({
        products: [product()],
        partner: [
          catalog({ categories: [{ id: 'if-cat-1', name: 'Pizzas' }] }),
        ],
      });
      const preview = await h.service.preview(USER, PUBLIC_ID);
      h.prisma.$transaction.mockImplementation(async () => {
        throw new Error('Unique constraint failed');
      });

      const result = await h.service.publish(
        USER,
        PUBLIC_ID,
        publishInput(preview.planFingerprint),
      );

      expect(result.summary.published).toBe(1);
      expect(result.items[0]).toMatchObject({
        outcome: 'PUBLISHED',
        mappingWritten: false,
        mappingError: 'Unique constraint failed',
      });
      expect(result.requiresReview).toBe(true);
    });
  });
});

/**
 * INT-IFOOD-003 — publicar cardapio e ESCRITA NO PROVEDOR.
 *
 * `integration-kill-switch.ts` define COMMAND_PROVIDER como "aceitar pedido,
 * pausar loja, publicar catalogo", e ate 02/09/2026 este era o unico caminho
 * de escrita que nao consultava o kill switch. Numa conexao SEM linha na
 * matriz (o default restritivo de toda conexao migrada) o "86" de catalogo
 * ficava represado no diario — produto esgotado continuava vendendo — enquanto
 * alguem publicava preco e disponibilidade do cardapio inteiro pela mesma
 * conexao.
 */
describe('CatalogPublicationService ordered publication', () => {
  it('does not overwrite metadata using invented price or status from the display normalizer', async () => {
    const h = buildHarness({
      products: [product({ name: 'Renamed' })],
      partner: [
        catalog({
          categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
          items: [
            partnerItem({ optionGroups: [], publicationStateVerified: false }),
          ],
        }),
      ],
    });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.publish(
      USER,
      PUBLIC_ID,
      publishInput(preview.planFingerprint),
    );
    expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    expect(result.items[0]).toMatchObject({
      outcome: 'RETRYABLE',
      error: expect.stringContaining('nao comprovados') as unknown,
    });
  });
  it('preco isolado usa filhos PATCH e nao publica PUT, sem declarar sucesso enquanto pendentes', async () => {
    const h = buildHarness({
      products: [product({ priceCents: 5000 })],
      partner: [
        catalog({
          categories: [{ id: 'if-cat-1', name: 'Pizzas' }],
          items: [partnerItem({ optionGroups: [] })],
        }),
      ],
    });
    jest
      .mocked(publicationCommands.dispatchPublicationChildren)
      .mockResolvedValueOnce('QUEUED');
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.publish(
      USER,
      PUBLIC_ID,
      publishInput(preview.planFingerprint),
    );
    expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    expect(
      publicationCommands.reserveCatalogPublication,
    ).toHaveBeenLastCalledWith(
      h.prisma,
      expect.objectContaining({ executionRevision: 3 }),
      expect.objectContaining({ priceCents: 5000 }),
      expect.anything(),
      USER.sub,
      REASON,
      undefined,
      new Set(),
    );
    expect(result.items[0]).toMatchObject({
      outcome: 'QUEUED',
      mappingWritten: false,
    });
    expect(result.summary).toMatchObject({ published: 0, queued: 1 });
  });

  it('pendencia anterior devolve 409 especifico antes de criar categoria ou PUT', async () => {
    const h = buildHarness({ products: [product()] });
    (
      h.prisma.providerCommandJournal as { findFirst: jest.Mock }
    ).findFirst.mockResolvedValueOnce({
      id: 'unknown-command',
    });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await expect(
      h.service.publish(USER, PUBLIC_ID, publishInput(preview.planFingerprint)),
    ).rejects.toMatchObject({
      response: {
        code: 'CATALOG_COMMAND_OUTCOME_UNKNOWN',
        commandId: 'unknown-command',
      },
    });
    expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    expect(h.adapter.createPartnerCategory).not.toHaveBeenCalled();
  });
});

describe('CatalogPublicationService kill switch', () => {
  // `USER` ja e `JwtPayload` desde 11/09/2026; o alias fica pelos testes
  // que o usam.
  const OPERATOR = USER;

  async function fingerprintOf(h: ReturnType<typeof buildHarness>) {
    const preview = await h.service.preview(OPERATOR, PUBLIC_ID);
    return preview.planFingerprint;
  }

  it('RECUSA publicar quando a conexao nao tem linha na matriz de autoridade', async () => {
    const permitida = buildHarness({ products: [product()] });
    const planFingerprint = await fingerprintOf(permitida);

    const h = buildHarness({ products: [product()], authority: null });
    const erro = await refusal(
      h.service.publish(OPERATOR, PUBLIC_ID, publishInput(planFingerprint)),
    );

    expect(erro.getResponse()).toMatchObject({
      code: 'INTEGRATION_EFFECT_BLOCKED',
      capability: 'COMMAND_PROVIDER',
      reason: 'authority_policy_absent',
    });
    // Recusa de PRE-VOO: nada chegou ao provedor.
    expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
    expect(h.adapter.createPartnerCategory).not.toHaveBeenCalled();
  });

  it('RECUSA publicar sob modo espelho (CONTROL_PLANE_READ)', async () => {
    const permitida = buildHarness({ products: [product()] });
    const planFingerprint = await fingerprintOf(permitida);

    const h = buildHarness({
      products: [product()],
      authority: { ...SOR_AUTHORITY, authorityMode: 'CONTROL_PLANE_READ' },
    });
    const erro = await refusal(
      h.service.publish(OPERATOR, PUBLIC_ID, publishInput(planFingerprint)),
    );

    expect(erro.getResponse()).toMatchObject({
      capability: 'COMMAND_PROVIDER',
      reason: 'authority_control_plane_read',
    });
    expect(h.adapter.publishPartnerItem).not.toHaveBeenCalled();
  });

  it('a pre-visualizacao ANUNCIA o impedimento em vez de deixar o operador descobrir depois', async () => {
    const h = buildHarness({ products: [product()], authority: null });

    const preview = await h.service.preview(OPERATOR, PUBLIC_ID);

    expect(preview.publishable).toBe(false);
    expect(preview.connectionBlockers).toEqual([
      'A matriz de autoridade nao permite escrever no provedor por esta conexao.',
    ]);
    // Ler nao e efeito: o preview em si continua funcionando.
    expect(h.adapter.fetchPartnerCatalog).toHaveBeenCalled();
  });

  it('ASSISTED_WRITE publica: e o modo de quem opera o marketplace daqui', async () => {
    const h = buildHarness({
      products: [product()],
      authority: { ...SOR_AUTHORITY, authorityMode: 'ASSISTED_WRITE' },
    });
    const planFingerprint = await fingerprintOf(h);

    const resultado = await h.service.publish(
      OPERATOR,
      PUBLIC_ID,
      publishInput(planFingerprint),
    );

    expect(resultado.items.length).toBeGreaterThan(0);
    expect(h.adapter.publishPartnerItem).toHaveBeenCalled();
  });
});
