import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationReconciliationStatus,
  Prisma,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { ProductsService } from '../products/products.service';
import { productNameKey } from './channel-order-materializer';
import { connectionCategoryScope } from './connection-brand';
import { IntegrationConnectionsService } from './integration-connections.service';

/**
 * VINCULO ENTRE O ITEM DO IFOOD E O PRODUTO DAQUI, no piloto de pedidos.
 *
 * POR QUE ESTE SERVICO EXISTE (25/09/2026). O pedido do iFood so vira venda
 * aqui quando TODOS os itens dele apontam para um produto local
 * (`channel-order-materializer.ts`, tudo ou nada). O ponteiro e uma linha de
 * `IntegrationMapping`, achada pelo codigo do item ou pelo nome normalizado
 * (`productNameKey`). Ate esta data, todas as formas de criar essa linha
 * estavam atras de `INTEGRATION_WRITES_ENABLED` (mapear pendencia, aplicar
 * sugestoes, publicar cardapio) ou do modulo Catalog, que o aplicativo
 * homologado nao tem. Com so `IFOOD_ORDERS_ENABLED` ligado, o primeiro pedido
 * real ficaria em espelho (`MAPPING_REQUIRED`), fora da fila de aceite, e o
 * iFood o cancelaria em 8 minutos.
 *
 * O QUE ELE FAZ, e so isto:
 *   - lista os produtos da filial com o vinculo vivo de cada um e os itens
 *     retidos (pendencias `MAPPING_MISSING` abertas da revisao atual);
 *   - grava vinculos: um produto local aponta para UM item do iFood (pelo
 *     nome como aparece no cardapio do iFood e, se houver, pelo "Codigo PDV");
 *   - desfaz vinculos, arquivando a linha (nada e apagado).
 *
 * O QUE ELE NAO FAZ: nenhuma chamada ao iFood, nenhum comando no diario,
 * nenhuma reconciliacao completa. E escrita LOCAL, com a mesma forma de linha
 * que `mapIssue` grava, e por isso pode existir no piloto restrito. So vale
 * para conexao iFood.
 *
 * UM PRODUTO, UM ITEM. Os indices unicos de `IntegrationMapping` (por produto
 * local e por identidade externa, entre linhas vivas da mesma revisao) fazem
 * de cada produto o dono de um unico item do parceiro. Trocar o item de um
 * produto arquiva a linha antiga e cria a nova, na mesma transacao, com
 * auditoria dos dois lados. A leitura do materializador ignora a revisao
 * (`loadProductMappings`), entao a checagem de conflito aqui tambem olha
 * todas as linhas vivas da conexao, nao so as da revisao atual.
 */

export const PRODUCT_LINK_REASON_MIN = 12;
export const PRODUCT_LINK_REASON_MAX = 500;
export const PRODUCT_LINK_NAME_MAX = 160;
export const PRODUCT_LINK_CODE_MAX = 120;
export const PRODUCT_LINK_BATCH_MAX = 200;
export const PRODUCT_LINK_LIST_MAX = 500;
export const PRODUCT_LINK_HELD_MAX = 100;

/**
 * Prefixos que o proprio sistema usa em `externalId`: `nome:` e a chave por
 * nome (`productNameKey`), `sem-referencia:` e o id da pendencia de item sem
 * codigo (`raiseProductMappingIssues`). Um "Codigo PDV" com esses prefixos
 * seria confundido com eles.
 */
const RESERVED_CODE_PREFIXES = ['nome:', 'sem-referencia:'] as const;

export type ProductLinkInput = {
  productId: string;
  partnerName: string;
  partnerCode?: string | null;
};

export type ProductLinkView = {
  id: string;
  partnerName: string | null;
  partnerCode: string | null;
  linkedAt: string;
};

export type ProductLinksView = {
  connection: {
    publicId: string;
    status: IntegrationConnectionStatus;
    executionRevision: number;
  };
  products: Array<{
    id: string;
    name: string;
    sku: string | null;
    isActive: boolean;
    hasKitchenStation: boolean;
    link: ProductLinkView | null;
  }>;
  /** Mais produtos que o limite da lista: refine pela busca. */
  truncated: boolean;
  /**
   * Vinculos vivos cujo produto nao esta na lista: produto de outra busca,
   * alem do limite, ou removido depois do vinculo.
   */
  otherLinks: Array<ProductLinkView & { productId: string }>;
  /** Itens de pedidos retidos: sem produto daqui, o pedido nao entra na fila. */
  held: Array<{
    issueId: string;
    partnerName: string | null;
    partnerCode: string | null;
    externalOrderId: string | null;
    quantity: number | null;
    firstSeenAt: string;
    lastSeenAt: string;
  }>;
  summary: { linked: number; held: number };
  /**
   * Categorias da marca desta conexao: onde "Criar produto e vincular" pode
   * cadastrar o produto novo sem ele sumir do cardapio da marca.
   */
  categories: Array<{ id: string; name: string }>;
};

type LiveLink = {
  id: string;
  externalId: string;
  externalNameKey: string | null;
  localEntityId: string;
  metadata: Prisma.JsonValue;
  createdAt: Date;
};

type NormalizedLink = {
  productId: string;
  partnerName: string;
  partnerCode: string | null;
  externalId: string;
  nameKey: string;
};

@Injectable()
export class IntegrationProductLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    // OPCIONAL e no FIM: os specs constroem o servico com dois argumentos.
    // Sem ele, so "Criar produto e vincular" fica indisponivel.
    @Optional() private readonly products?: ProductsService,
  ) {}

  async list(
    user: JwtPayload,
    publicId: string,
    searchValue = '',
  ): Promise<ProductLinksView> {
    const { tenantId, branchId, connection } = await this.scope(user, publicId);
    const search = String(searchValue ?? '').trim();
    if (search.length > 80) {
      throw new BadRequestException('Busca de produto muito longa.');
    }
    const contains = search
      ? { contains: search, mode: 'insensitive' as const }
      : undefined;

    const products = await this.prisma.product.findMany({
      where: {
        tenantId,
        branchId,
        ...(contains ? { OR: [{ name: contains }, { sku: contains }] } : {}),
      },
      select: {
        id: true,
        name: true,
        sku: true,
        isActive: true,
        kitchenStationId: true,
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      take: PRODUCT_LINK_LIST_MAX + 1,
    });
    const links = await this.prisma.integrationMapping.findMany({
      where: liveProductLinksWhere(tenantId, branchId, connection.id),
      select: LIVE_LINK_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const issues = await this.prisma.integrationReconciliationIssue.findMany({
      where: heldIssuesWhere(tenantId, branchId, connection),
      select: {
        id: true,
        externalId: true,
        expected: true,
        actual: true,
        createdAt: true,
        lastSeenAt: true,
      },
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
      take: PRODUCT_LINK_HELD_MAX,
    });

    const categories = await this.prisma.category.findMany({
      where: {
        tenantId,
        branchId,
        isActive: true,
        ...connectionCategoryScope(connection.brandId),
      },
      select: { id: true, name: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });

    const truncated = products.length > PRODUCT_LINK_LIST_MAX;
    const shown = products.slice(0, PRODUCT_LINK_LIST_MAX);
    const byProduct = new Map<string, LiveLink>();
    for (const link of links) byProduct.set(link.localEntityId, link);
    const shownIds = new Set(shown.map(({ id }) => id));

    return {
      connection: {
        publicId: connection.publicId,
        status: connection.status,
        executionRevision: connection.executionRevision,
      },
      products: shown.map((product) => {
        const link = byProduct.get(product.id);
        return {
          id: product.id,
          name: product.name,
          sku: product.sku,
          isActive: product.isActive,
          hasKitchenStation: Boolean(product.kitchenStationId),
          link: link ? linkView(link) : null,
        };
      }),
      truncated,
      otherLinks: links
        .filter((link) => !shownIds.has(link.localEntityId))
        .map((link) => ({ ...linkView(link), productId: link.localEntityId })),
      held: issues.map((issue) => {
        const expected = jsonObject(issue.expected);
        const actual = jsonObject(issue.actual);
        const partnerName =
          typeof expected.productName === 'string'
            ? expected.productName
            : null;
        return {
          issueId: issue.id,
          partnerName,
          partnerCode: partnerCodeFromExternalId(issue.externalId),
          externalOrderId:
            typeof actual.externalOrderId === 'string'
              ? actual.externalOrderId
              : null,
          quantity:
            typeof actual.quantity === 'number' ? actual.quantity : null,
          firstSeenAt: issue.createdAt.toISOString(),
          lastSeenAt: issue.lastSeenAt.toISOString(),
        };
      }),
      summary: { linked: links.length, held: issues.length },
      categories,
    };
  }

  /**
   * "Criar produto e vincular" (07/11/2026): o item retido do iFood que nao
   * tem produto aqui vira produto NA CATEGORIA DA MARCA, com o nome exato do
   * iFood, e ja sai vinculado — o pedido entra na fila na proxima leitura.
   *
   * O nome e o codigo vem da PENDENCIA gravada pelo servidor, nunca do
   * cliente: o vinculo cobre exatamente o item que reteve o pedido. O produto
   * nasce pelo `ProductsService.create` (mesmas regras do cardapio: nome
   * repetido, categoria, publicacao fiscal) e o vinculo pelo `save` (mesma
   * trava, auditoria e resolucao da pendencia). A rota e transacional: se o
   * vinculo falhar, o produto tambem nao fica.
   */
  async createFromHeld(
    user: JwtPayload,
    publicId: string,
    input: {
      issueId: string;
      categoryId: string;
      priceCents: number;
      reason: string;
    },
  ) {
    if (!this.products) {
      throw new BadRequestException('Cadastro de produto indisponivel.');
    }
    const reason = normalizeReason(input.reason);
    const issueId =
      typeof input.issueId === 'string' ? input.issueId.trim() : '';
    const categoryId =
      typeof input.categoryId === 'string' ? input.categoryId.trim() : '';
    if (!issueId || issueId.length > 191 || !categoryId) {
      throw new BadRequestException('Item retido e categoria obrigatorios.');
    }
    const priceCents = input.priceCents;
    if (
      !Number.isSafeInteger(priceCents) ||
      priceCents < 0 ||
      priceCents > MAX_MONEY_INPUT_CENTS
    ) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_PRICE_INVALID',
        message: 'Informe o preco do produto em centavos.',
      });
    }
    const { tenantId, branchId, connection } = await this.scope(user, publicId);

    const issue = await this.prisma.integrationReconciliationIssue.findFirst({
      where: {
        ...heldIssuesWhere(tenantId, branchId, connection),
        id: issueId,
      },
      select: { externalId: true, expected: true },
    });
    if (!issue) {
      throw new NotFoundException({
        code: 'INTEGRATION_PRODUCT_LINK_ISSUE_NOT_FOUND',
        message: 'Este item nao esta mais retido. Recarregue a lista.',
      });
    }
    const expected = jsonObject(issue.expected);
    const partnerName =
      typeof expected.productName === 'string'
        ? expected.productName.replace(/\s+/g, ' ').trim()
        : '';
    if (partnerName.length < 2 || partnerName.length > PRODUCT_LINK_NAME_MAX) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_NAME_REQUIRED',
        message:
          'O iFood nao mandou um nome utilizavel para este item. Vincule a um produto existente.',
      });
    }

    const category = await this.prisma.category.findFirst({
      where: {
        id: categoryId,
        tenantId,
        branchId,
        // A mesma regra da lista: categoria inativa some do cardapio, e o
        // produto novo sumiria com ela.
        isActive: true,
        ...connectionCategoryScope(connection.brandId),
      },
      select: { id: true },
    });
    if (!category) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_CATEGORY_INVALID',
        message: 'Escolha uma categoria do cardapio desta marca.',
      });
    }

    const product = await this.products.create(user, {
      name: partnerName,
      categoryId: category.id,
      priceCents,
    });
    const saved = await this.save(user, publicId, {
      links: [
        {
          productId: product.id,
          partnerName,
          partnerCode: partnerCodeFromExternalId(issue.externalId),
        },
      ],
      reason,
      issueId,
    });
    return { productId: product.id, productName: product.name, ...saved };
  }

  /**
   * Grava vinculos em lote. Cada entrada diz "este produto daqui e este item
   * do iFood". O que muda, muda inteiro: a linha antiga do produto e arquivada
   * e a nova nasce, na mesma transacao. Entrada identica ao que ja existe nao
   * gera escrita.
   *
   * Pendencias de item retido que o lote passa a cobrir (mesmo codigo ou mesmo
   * nome) sao resolvidas junto: e isso que faz o pedido retido entrar na fila
   * na proxima sincronizacao. `issueId` e a pendencia que a tela quer ver
   * resolvida; se o vinculo nao a cobre, nada e gravado.
   */
  async save(
    user: JwtPayload,
    publicId: string,
    input: { links: ProductLinkInput[]; reason: string; issueId?: string },
  ) {
    const reason = normalizeReason(input.reason);
    const links = normalizeLinks(input.links);
    const issueId = input.issueId?.trim() || null;
    if (issueId && links.length !== 1) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_ISSUE_NEEDS_ONE_LINK',
        message: 'Resolva um item retido com um vinculo por vez.',
      });
    }
    const { tenantId, branchId, connection } = await this.scope(user, publicId);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await this.lockConnection(
          tx,
          tenantId,
          branchId,
          connection.id,
        );

        const productIds = links.map(({ productId }) => productId);
        const products = await tx.product.findMany({
          where: { id: { in: productIds }, tenantId, branchId },
          select: { id: true, name: true },
        });
        if (products.length !== productIds.length) {
          throw new BadRequestException({
            code: 'INTEGRATION_PRODUCT_LINK_PRODUCT_NOT_FOUND',
            message: 'Um dos produtos nao existe nesta filial.',
          });
        }

        const live = await tx.integrationMapping.findMany({
          where: liveProductLinksWhere(tenantId, branchId, connection.id),
          select: LIVE_LINK_SELECT,
        });
        const batch = new Set(productIds);
        const kept = live.filter((link) => !batch.has(link.localEntityId));
        for (const link of links) {
          const holder = kept.find(
            (row) =>
              row.externalId === link.externalId ||
              (row.externalNameKey !== null &&
                row.externalNameKey === link.nameKey),
          );
          if (holder) {
            const other = await tx.product.findFirst({
              where: { id: holder.localEntityId, tenantId, branchId },
              select: { name: true },
            });
            throw new ConflictException({
              code: 'INTEGRATION_PRODUCT_LINK_TAKEN',
              message: `O item "${link.partnerName}" do iFood ja esta vinculado a ${other ? `"${other.name}"` : 'outro produto'}. Desfaca aquele vinculo antes.`,
              productId: holder.localEntityId,
              productName: other?.name ?? null,
            });
          }
        }

        const now = new Date();
        const created: Array<{ productId: string; mappingId: string }> = [];
        const archived: Array<{
          productId: string;
          externalId: string;
          externalNameKey: string | null;
        }> = [];
        let unchanged = 0;
        for (const link of links) {
          const own = live.filter(
            (row) => row.localEntityId === link.productId,
          );
          if (
            own.length === 1 &&
            own[0].externalId === link.externalId &&
            own[0].externalNameKey === link.nameKey
          ) {
            unchanged += 1;
            continue;
          }
          if (own.length > 0) {
            await tx.integrationMapping.updateMany({
              where: {
                id: { in: own.map(({ id }) => id) },
                tenantId,
                branchId,
                connectionId: connection.id,
                archivedAt: null,
              },
              data: {
                archivedAt: now,
                archivedBy: user.sub,
                archiveReason: reason,
              },
            });
            for (const row of own) {
              archived.push({
                productId: link.productId,
                externalId: row.externalId,
                externalNameKey: row.externalNameKey,
              });
            }
          }
          const row = await tx.integrationMapping.create({
            data: {
              tenantId,
              branchId,
              connectionId: connection.id,
              executionRevision: current.executionRevision,
              externalEntityType: IntegrationEntityType.PRODUCT,
              externalId: link.externalId,
              externalNameKey: link.nameKey,
              localEntityType: 'Product',
              localEntityId: link.productId,
              createdBy: user.sub,
              metadata: {
                source: 'product-links',
                partnerName: link.partnerName,
                partnerCode: link.partnerCode,
              },
            },
            select: { id: true },
          });
          created.push({ productId: link.productId, mappingId: row.id });
        }

        const openIssues = await tx.integrationReconciliationIssue.findMany({
          where: heldIssuesWhere(tenantId, branchId, current),
          select: { id: true, externalId: true, expected: true },
        });
        const externalIds = new Set(links.map((link) => link.externalId));
        const nameKeys = new Set(links.map((link) => link.nameKey));
        const covered = openIssues.filter((issue) => {
          if (issue.externalId && externalIds.has(issue.externalId)) {
            return true;
          }
          const name = jsonObject(issue.expected).productName;
          return typeof name === 'string' && nameKeys.has(productNameKey(name));
        });
        if (issueId && !covered.some(({ id }) => id === issueId)) {
          throw new BadRequestException({
            code: 'INTEGRATION_PRODUCT_LINK_DOES_NOT_COVER_ISSUE',
            message:
              'Este vinculo nao resolve o item retido: o nome ou o codigo do iFood nao confere.',
          });
        }
        if (covered.length > 0) {
          await tx.integrationReconciliationIssue.updateMany({
            where: {
              id: { in: covered.map(({ id }) => id) },
              tenantId,
              branchId,
              connectionId: connection.id,
              status: {
                in: [
                  IntegrationReconciliationStatus.OPEN,
                  IntegrationReconciliationStatus.ACKNOWLEDGED,
                ],
              },
            },
            data: {
              status: IntegrationReconciliationStatus.RESOLVED,
              resolvedAt: now,
              resolvedBy: user.sub,
              resolutionNote: reason,
            },
          });
        }

        if (created.length > 0 || covered.length > 0) {
          await tx.auditLog.create({
            data: {
              tenantId,
              branchId,
              userId: user.sub,
              action: 'integration.product_links.saved',
              entity: 'IntegrationConnection',
              entityId: connection.id,
              before: archived.length > 0 ? archived : Prisma.JsonNull,
              after: links
                .filter((link) =>
                  created.some(({ productId }) => productId === link.productId),
                )
                .map((link) => ({
                  productId: link.productId,
                  externalId: link.externalId,
                  externalNameKey: link.nameKey,
                })),
              metadata: {
                publicId,
                reason,
                executionRevision: current.executionRevision,
                unchanged,
                resolvedIssueIds: covered.map(({ id }) => id),
              },
            },
          });
        }

        return {
          saved: created.length,
          unchanged,
          archived: archived.length,
          resolvedIssues: covered.length,
        };
      });
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException({
          code: 'INTEGRATION_PRODUCT_LINK_TAKEN',
          message:
            'Outro vinculo foi gravado ao mesmo tempo para este item ou produto. Recarregue a lista.',
        });
      }
      throw error;
    }
  }

  /** Desfaz o vinculo do produto. A linha fica arquivada, com o motivo. */
  async unlink(
    user: JwtPayload,
    publicId: string,
    productIdValue: string,
    reasonValue: string,
  ) {
    const reason = normalizeReason(reasonValue);
    const productId = normalizeProductId(productIdValue);
    const { tenantId, branchId, connection } = await this.scope(user, publicId);
    return this.prisma.$transaction(async (tx) => {
      const current = await this.lockConnection(
        tx,
        tenantId,
        branchId,
        connection.id,
      );
      const own = await tx.integrationMapping.findMany({
        where: {
          ...liveProductLinksWhere(tenantId, branchId, connection.id),
          localEntityId: productId,
        },
        select: LIVE_LINK_SELECT,
      });
      if (own.length === 0) {
        throw new NotFoundException({
          code: 'INTEGRATION_PRODUCT_LINK_NOT_FOUND',
          message: 'Este produto nao tem vinculo com o iFood.',
        });
      }
      await tx.integrationMapping.updateMany({
        where: {
          id: { in: own.map(({ id }) => id) },
          tenantId,
          branchId,
          connectionId: connection.id,
          archivedAt: null,
        },
        data: {
          archivedAt: new Date(),
          archivedBy: user.sub,
          archiveReason: reason,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId,
          branchId,
          userId: user.sub,
          action: 'integration.product_links.removed',
          entity: 'IntegrationConnection',
          entityId: connection.id,
          before: own.map((row) => ({
            productId,
            externalId: row.externalId,
            externalNameKey: row.externalNameKey,
          })),
          after: Prisma.JsonNull,
          metadata: {
            publicId,
            reason,
            executionRevision: current.executionRevision,
          },
        },
      });
      return { removed: own.length };
    });
  }

  /**
   * Conexao iFood escopada ao tenant/filial do token. Outro provedor responde
   * 404: esta rota so existe para o piloto de pedidos do iFood.
   */
  private async scope(user: JwtPayload, publicId: string) {
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuario sem filial ativa.');
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    if (connection.provider !== 'ifood') {
      throw new NotFoundException('Integracao nao encontrada.');
    }
    return { tenantId: user.tenantId, branchId, connection };
  }

  /**
   * Serializa gravacoes de vinculo da conexao e trava a linha dela, como
   * `mapIssue`: a sincronizacao, o mapear pendencia e esta rota disputam a
   * mesma linha, e a revisao lida aqui e a que vai para o vinculo novo.
   */
  private async lockConnection(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    connectionId: string,
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-product-links:${connectionId}`}, 0)) IS NULL AS "locked"`,
    );
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        provider: string;
        status: IntegrationConnectionStatus;
        executionRevision: number;
      }>
    >(Prisma.sql`
      SELECT "id", "provider", "status", "executionRevision"
      FROM "IntegrationConnection"
      WHERE "id" = ${connectionId}
        AND "tenantId" = ${tenantId}
        AND "branchId" = ${branchId}
      FOR UPDATE
    `);
    const current = rows[0];
    if (!current || current.provider !== 'ifood') {
      throw new NotFoundException('Integracao nao encontrada.');
    }
    if (current.status === IntegrationConnectionStatus.DISCONNECTED) {
      throw new ConflictException({
        code: 'INTEGRATION_CONNECTION_TERMINAL',
        message: 'Uma conexao desconectada nao aceita vinculos.',
      });
    }
    return current;
  }
}

const LIVE_LINK_SELECT = {
  id: true,
  externalId: true,
  externalNameKey: true,
  localEntityId: true,
  metadata: true,
  createdAt: true,
} as const;

function liveProductLinksWhere(
  tenantId: string,
  branchId: string,
  connectionId: string,
) {
  return {
    tenantId,
    branchId,
    connectionId,
    externalEntityType: IntegrationEntityType.PRODUCT,
    localEntityType: 'Product',
    archivedAt: null,
  };
}

function heldIssuesWhere(
  tenantId: string,
  branchId: string,
  connection: { id: string; executionRevision: number },
) {
  return {
    tenantId,
    branchId,
    connectionId: connection.id,
    executionRevision: connection.executionRevision,
    issueType: 'MAPPING_MISSING',
    entityType: IntegrationEntityType.PRODUCT,
    status: {
      in: [
        IntegrationReconciliationStatus.OPEN,
        IntegrationReconciliationStatus.ACKNOWLEDGED,
      ],
    },
  };
}

function normalizeReason(value: unknown) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (
    reason.length < PRODUCT_LINK_REASON_MIN ||
    reason.length > PRODUCT_LINK_REASON_MAX
  ) {
    throw new BadRequestException({
      code: 'INTEGRATION_PRODUCT_LINK_REASON_REQUIRED',
      message: `Explique o vinculo em ${PRODUCT_LINK_REASON_MIN} a ${PRODUCT_LINK_REASON_MAX} caracteres.`,
    });
  }
  return reason;
}

function normalizeProductId(value: unknown) {
  const productId = typeof value === 'string' ? value.trim() : '';
  if (!productId || productId.length > 191) {
    throw new BadRequestException('Produto invalido.');
  }
  return productId;
}

function normalizeLinks(value: unknown): NormalizedLink[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > PRODUCT_LINK_BATCH_MAX
  ) {
    throw new BadRequestException(
      `Envie entre 1 e ${PRODUCT_LINK_BATCH_MAX} vinculos.`,
    );
  }
  const links = value.map((entry: ProductLinkInput) => {
    const productId = normalizeProductId(entry?.productId);
    const partnerName = String(entry?.partnerName ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!partnerName || partnerName.length > PRODUCT_LINK_NAME_MAX) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_NAME_REQUIRED',
        message: `Informe o nome do item como aparece no iFood (ate ${PRODUCT_LINK_NAME_MAX} caracteres).`,
      });
    }
    const rawCode =
      entry?.partnerCode === null || entry?.partnerCode === undefined
        ? ''
        : String(entry.partnerCode).trim();
    if (rawCode.length > PRODUCT_LINK_CODE_MAX || /\s/.test(rawCode)) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_CODE_INVALID',
        message: `O codigo PDV tem ate ${PRODUCT_LINK_CODE_MAX} caracteres, sem espacos.`,
      });
    }
    if (
      RESERVED_CODE_PREFIXES.some((prefix) =>
        rawCode.toLowerCase().startsWith(prefix),
      )
    ) {
      throw new BadRequestException({
        code: 'INTEGRATION_PRODUCT_LINK_CODE_INVALID',
        message: 'Este codigo PDV usa um prefixo reservado do sistema.',
      });
    }
    const partnerCode = rawCode || null;
    const nameKey = productNameKey(partnerName);
    return {
      productId,
      partnerName,
      partnerCode,
      externalId: partnerCode ?? nameKey,
      nameKey,
    };
  });
  for (const [field, message] of [
    ['productId', 'O mesmo produto aparece duas vezes no lote.'],
    ['externalId', 'O mesmo item do iFood aparece duas vezes no lote.'],
    ['nameKey', 'O mesmo nome do iFood aparece duas vezes no lote.'],
  ] as const) {
    const seen = new Set<string>();
    for (const link of links) {
      if (seen.has(link[field])) {
        throw new BadRequestException({
          code: 'INTEGRATION_PRODUCT_LINK_DUPLICATED',
          message,
        });
      }
      seen.add(link[field]);
    }
  }
  return links;
}

function linkView(link: LiveLink): ProductLinkView {
  const metadata = jsonObject(link.metadata);
  const partnerName =
    typeof metadata.partnerName === 'string'
      ? metadata.partnerName
      : link.externalNameKey?.startsWith('nome:')
        ? link.externalNameKey.slice('nome:'.length)
        : null;
  return {
    id: link.id,
    partnerName,
    partnerCode: partnerCodeFromExternalId(link.externalId),
    linkedAt: link.createdAt.toISOString(),
  };
}

/** O `externalId` e codigo do parceiro, salvo quando e uma chave do sistema. */
function partnerCodeFromExternalId(externalId: string | null) {
  if (!externalId) return null;
  return RESERVED_CODE_PREFIXES.some((prefix) => externalId.startsWith(prefix))
    ? null
    : externalId;
}

function jsonObject(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isUniqueConflict(error: unknown) {
  const code =
    error && typeof error === 'object'
      ? (error as { code?: unknown }).code
      : undefined;
  if (code === 'P2002' || code === '23505') return true;
  const meta =
    error && typeof error === 'object'
      ? (error as { meta?: { code?: unknown } }).meta
      : undefined;
  return meta?.code === '23505';
}
