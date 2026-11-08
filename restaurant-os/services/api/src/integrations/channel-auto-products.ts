import {
  IntegrationEntityType,
  IntegrationReconciliationStatus,
  Prisma,
} from '@prisma/client';
import {
  productNameKey,
  type MissingProductMapping,
} from './channel-order-materializer';

/**
 * PRODUTO CRIADO SOZINHO PARA O ITEM DO IFOOD SEM VINCULO (08/11/2026).
 *
 * POR QUE EXISTE. Ate esta data, um pedido do iFood com UM item sem produto
 * vinculado ficava retido inteiro (`MAPPING_REQUIRED`, regra "tudo ou nada"
 * de `channel-order-materializer.ts`): nao aparecia na fila, ninguem aceitava,
 * e o iFood cancelava em 8 minutos. Na conta da Caserita (3 lojas iFood, mais
 * de 50 itens no cardapio de la) isso queria dizer vincular item por item, e
 * cada item novo cadastrado no iFood voltava a reter pedido. O dono pediu que
 * o pedido chegue SEMPRE.
 *
 * O QUE FAZ. Quando o pedido chega com item sem vinculo, cria um produto daqui
 * com o NOME e o PRECO BASE que o iFood mandou, numa categoria propria e
 * escondida, e grava o vinculo do mesmo jeito que a tela de vinculos grava
 * (`integration-product-links.service.ts`). O pedido entao materializa inteiro
 * na mesma leitura, e os proximos pedidos com o item ja acham o vinculo.
 *
 * POR QUE NAO QUEBRA A REGRA DO "TUDO OU NADA". A regra protege a conta: um
 * pedido sem um item vira venda menor que a real. Aqui nenhum item fica de
 * fora; o valor de cada linha continua sendo o do iFood (o preco do produto
 * criado so vale para venda feita aqui, e ninguem vende por esta categoria).
 *
 * ONDE O PRODUTO MORA. Na categoria `AUTO_PRODUCTS_CATEGORY_NAME`, INATIVA,
 * sem marca e fora da loja principal (`mainStoreHidden`): nao aparece na loja
 * online de nenhuma marca, nem no PDV, nem e publicada no iFood. Aparece no
 * cardapio do painel e na tela de vinculos, onde o dono pode trocar o vinculo
 * para o produto "oficial" (com ficha tecnica e estoque) quando quiser.
 *
 * O QUE NAO FAZ. Nao baixa estoque (o produto nasce sem ficha tecnica) e nao
 * escolhe praca (a comanda vai para a padrao, `channelStationRoute`). Os dois
 * se resolvem trocando o vinculo para o produto oficial.
 *
 * DESLIGAVEL POR CONEXAO: `config.autoCreateUnmappedProducts = false` volta ao
 * comportamento antigo (pedido retido ate alguem vincular).
 */

export const AUTO_PRODUCTS_CATEGORY_NAME = 'iFood - criados automaticamente';

/** Mesmo teto de nome da tela de vinculos (`PRODUCT_LINK_NAME_MAX`). */
const AUTO_PRODUCT_NAME_MAX = 160;

export function autoCreateUnmappedProductsEnabled(
  config: Record<string, unknown> | null | undefined,
): boolean {
  return config?.autoCreateUnmappedProducts !== false;
}

export type AutoCreatedProduct = {
  productId: string;
  name: string;
  priceCents: number;
  externalId: string;
  externalNameKey: string;
};

/**
 * Cria os produtos que faltam e grava os vinculos. Devolve o que criou e
 * acrescenta as chaves novas em `productMappings`, para o chamador replanejar
 * o pedido com o mesmo mapa.
 *
 * Roda DENTRO da transacao da sincronizacao. Toma a mesma trava consultiva da
 * tela de vinculos, entao um vinculo manual gravado no mesmo instante nao
 * produz duas linhas para o mesmo item; depois da trava, relê os vinculos
 * vivos e so cria o que continua faltando.
 *
 * Item sem nome nao ganha produto (nao ha o que mostrar na comanda): devolve
 * lista vazia e o pedido segue retido, como antes.
 */
export async function autoCreateMissingProducts(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
  input: {
    missing: readonly MissingProductMapping[];
    executionRevision: number;
    externalOrderId: string;
    productMappings: Map<string, string>;
  },
): Promise<AutoCreatedProduct[]> {
  const wanted = new Map<
    string,
    { name: string; externalRef: string | null; priceCents: number }
  >();
  for (const item of input.missing) {
    const name = item.name.replace(/\s+/g, ' ').trim();
    if (!name) return [];
    const nameKey = productNameKey(name);
    if (wanted.has(nameKey)) continue;
    wanted.set(nameKey, {
      name: name.slice(0, AUTO_PRODUCT_NAME_MAX),
      externalRef: item.externalRef?.trim() || null,
      priceCents:
        typeof item.unitPriceCents === 'number' &&
        Number.isSafeInteger(item.unitPriceCents) &&
        item.unitPriceCents >= 0
          ? item.unitPriceCents
          : 0,
    });
  }
  if (wanted.size === 0) return [];

  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-product-links:${connection.id}`}, 0)) IS NULL AS "locked"`,
  );

  // Releitura depois da trava: o vinculo pode ter nascido entre a leitura do
  // ciclo e agora (tela de vinculos, outro pedido desta mesma pagina).
  const live = await tx.integrationMapping.findMany({
    where: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      externalEntityType: IntegrationEntityType.PRODUCT,
      localEntityType: 'Product',
      archivedAt: null,
    },
    select: { externalId: true, externalNameKey: true, localEntityId: true },
  });
  for (const row of live) {
    if (row.externalNameKey) {
      input.productMappings.set(row.externalNameKey, row.localEntityId);
    }
  }
  for (const row of live) {
    input.productMappings.set(row.externalId, row.localEntityId);
  }

  const pending = [...wanted.entries()].filter(
    ([nameKey, item]) =>
      !input.productMappings.has(nameKey) &&
      !(item.externalRef && input.productMappings.has(item.externalRef)),
  );
  if (pending.length === 0) return [];

  const categoryId = await ensureAutoProductsCategory(tx, connection);
  const created: AutoCreatedProduct[] = [];
  for (const [nameKey, item] of pending) {
    // O codigo do iFood quando existe (e o que a leitura prefere); sem ele, a
    // chave do nome, como a tela de vinculos faz.
    const externalId = item.externalRef ?? nameKey;
    const product = await tx.product.create({
      data: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        categoryId,
        name: item.name,
        priceCents: item.priceCents,
        description: 'Criado automaticamente a partir de um pedido do iFood.',
      },
      select: { id: true },
    });
    await tx.integrationMapping.create({
      data: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        externalEntityType: IntegrationEntityType.PRODUCT,
        externalId,
        externalNameKey: nameKey,
        localEntityType: 'Product',
        localEntityId: product.id,
        createdBy: null,
        metadata: {
          source: 'auto-created',
          partnerName: item.name,
          partnerCode: item.externalRef,
          externalOrderId: input.externalOrderId,
        },
      },
    });
    input.productMappings.set(nameKey, product.id);
    input.productMappings.set(externalId, product.id);
    created.push({
      productId: product.id,
      name: item.name,
      priceCents: item.priceCents,
      externalId,
      externalNameKey: nameKey,
    });
  }

  // Item retido antes desta mudanca, ou por outro pedido: o vinculo novo o
  // cobre, e a pendencia sai da lista de retidos e do alerta da central.
  const externalIds = created.map((entry) => entry.externalId);
  const open = await tx.integrationReconciliationIssue.findMany({
    where: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      issueType: 'MAPPING_MISSING',
      entityType: IntegrationEntityType.PRODUCT,
      status: {
        in: [
          IntegrationReconciliationStatus.OPEN,
          IntegrationReconciliationStatus.ACKNOWLEDGED,
        ],
      },
    },
    select: { id: true, externalId: true, expected: true },
  });
  const nameKeys = new Set(created.map((entry) => entry.externalNameKey));
  const covered = open.filter((issue) => {
    if (issue.externalId && externalIds.includes(issue.externalId)) return true;
    const expected =
      issue.expected &&
      typeof issue.expected === 'object' &&
      !Array.isArray(issue.expected)
        ? (issue.expected as Record<string, unknown>)
        : {};
    return (
      typeof expected.productName === 'string' &&
      nameKeys.has(productNameKey(expected.productName))
    );
  });
  const now = new Date();
  if (covered.length > 0) {
    await tx.integrationReconciliationIssue.updateMany({
      where: {
        id: { in: covered.map(({ id }) => id) },
        tenantId: connection.tenantId,
        connectionId: connection.id,
      },
      data: {
        status: IntegrationReconciliationStatus.RESOLVED,
        resolvedAt: now,
        resolvedBy: null,
        resolutionNote:
          'Produto criado automaticamente a partir do pedido do iFood.',
      },
    });
  }

  await tx.auditLog.create({
    data: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      userId: null,
      action: 'integration.product_links.auto_created',
      entity: 'IntegrationConnection',
      entityId: connection.id,
      before: Prisma.JsonNull,
      after: created.map((entry) => ({
        productId: entry.productId,
        name: entry.name,
        priceCents: entry.priceCents,
        externalId: entry.externalId,
        externalNameKey: entry.externalNameKey,
      })),
      metadata: {
        externalOrderId: input.externalOrderId,
        executionRevision: input.executionRevision,
        categoryId,
        resolvedIssueIds: covered.map(({ id }) => id),
      },
    },
  });

  return created;
}

/**
 * A categoria escondida dos produtos criados sozinhos. Uma por filial, achada
 * pelo nome; criada na primeira vez, com trava propria para duas lojas da
 * mesma filial nao criarem duas.
 */
async function ensureAutoProductsCategory(
  tx: Prisma.TransactionClient,
  connection: { tenantId: string; branchId: string },
): Promise<string> {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ifood-auto-products-category:${connection.branchId}`}, 0)) IS NULL AS "locked"`,
  );
  const existing = await tx.category.findFirst({
    where: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      name: AUTO_PRODUCTS_CATEGORY_NAME,
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (existing) return existing.id;
  const category = await tx.category.create({
    data: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      name: AUTO_PRODUCTS_CATEGORY_NAME,
      // Ultima da lista do painel, fora de toda vitrine e do PDV.
      sortOrder: 9999,
      isActive: false,
      mainStoreHidden: true,
    },
    select: { id: true },
  });
  return category.id;
}
