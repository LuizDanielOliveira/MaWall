import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationConnectionStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  expectedChannelPrice,
  type CatalogPriceSource,
} from './catalog-reconciliation';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  connectionCategoryScope,
  connectionProductScope,
} from './connection-brand';

/**
 * Preco por CANAL — o CRUD que faltava.
 *
 * O QUE ESTAVA QUEBRADO (medido em 27/08/2026). `ProductChannelPrice` existe no
 * schema desde o espelho de cardapio e era escrito num UNICO lugar do sistema
 * inteiro: `catalog-import.service.ts:643`, dentro da importacao. Nao havia
 * rota, DTO, servico nem tela. Consequencia pratica: quem NAO importou do iFood
 * — a casa que cadastrou o cardapio aqui e publicou de ca para la, que e o
 * caminho que a onda 2 tornou o normal — publicava no canal o preco do SALAO.
 * Com comissao de marketplace por cima, cada pedido saia com a margem comida
 * pela taxa, e a unica forma de corrigir era subir o preco do balcao junto.
 *
 * A tabela ja carregava a decisao certa na propria documentacao do schema, e
 * este servico a preserva em todas as tres operacoes: **ausencia de linha
 * significa "usa o preco da casa", e NUNCA "preco zero"**. Por isso o DELETE
 * existe como operacao de primeira classe — "voltar ao preco da casa" nao pode
 * ser gravar zero, que e um preco valido (brinde, campanha).
 *
 * `?? ` e nunca `||` em todo lugar que le `channelPriceCents`: zero e uma
 * decisao, e `||` a transformaria em "ninguem decidiu".
 */

/** Uma linha da tela: o produto, o preco da casa e o preco deste canal. */
export type ChannelPriceRow = {
  productId: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  isActive: boolean;
  isAvailable: boolean;
  /** Preco do salao, em centavos. Nunca e tocado por este servico. */
  housePriceCents: number;
  /** `null` = nao ha linha, e o canal publica o preco da casa. */
  channelPriceCents: number | null;
  /**
   * O que o cliente DO CANAL paga hoje. Redundante com os dois campos acima de
   * proposito: e o numero que importa, e faze-lo na tela seria pedir que cada
   * leitor refizesse a regra do `??` — que e exatamente onde o zero se perde.
   */
  publishedPriceCents: number;
  priceSource: CatalogPriceSource;
  decidedBy: string | null;
  decidedAt: string | null;
};

export type ChannelPriceList = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnectionStatus;
  };
  products: ChannelPriceRow[];
  summary: {
    products: number;
    withChannelPrice: number;
    usingHousePrice: number;
  };
};

export type SetChannelPriceInput = { priceCents: number };

@Injectable()
export class CatalogChannelPriceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * O cardapio inteiro da filial com o preco deste canal ao lado.
   *
   * SEM paginacao e sem busca, pelo mesmo motivo (e com o mesmo teto pratico)
   * da pre-visualizacao de importacao: a resposta e o cardapio de UMA filial, e
   * o operador que ajusta preco de canal ajusta varios de uma vez — devolver
   * pagina o obrigaria a caçar o produto entre telas para comparar dois numeros
   * que so fazem sentido lado a lado.
   *
   * Inclui produto INATIVO: ele volta ao cardapio um dia, e o preco de canal
   * dele continua valendo quando voltar.
   */
  async list(user: JwtPayload, publicId: string): Promise<ChannelPriceList> {
    const branchId = this.requireBranch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );

    // Consultas separadas cruzadas em memoria, nunca `include`: o guard de
    // isolamento do Prisma so inspeciona linhas de topo, e uma categoria
    // trazida por `include` viaja como filho. Mesma nota de
    // `catalog-import.service.loadLocalMenu`.
    const [products, categories, channelPrices] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          ...connectionProductScope(connection.brandId),
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          categoryId: true,
          priceCents: true,
          isActive: true,
          isAvailable: true,
        },
      }),
      this.prisma.category.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          ...connectionCategoryScope(connection.brandId),
        },
        select: { id: true, name: true },
      }),
      this.prisma.productChannelPrice.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          connectionId: connection.id,
        },
        select: {
          productId: true,
          priceCents: true,
          decidedBy: true,
          updatedAt: true,
        },
      }),
    ]);

    const categoryNameById = new Map(
      categories.map((category) => [category.id, category.name]),
    );
    const priceByProduct = new Map(
      channelPrices.map((price) => [price.productId, price]),
    );

    const rows = products.map((product): ChannelPriceRow => {
      const decided = priceByProduct.get(product.id) ?? null;
      const channelPriceCents = decided?.priceCents ?? null;
      const published = expectedChannelPrice({
        priceCents: product.priceCents,
        channelPriceCents,
      });
      return {
        productId: product.id,
        name: product.name,
        categoryId: product.categoryId,
        categoryName: product.categoryId
          ? (categoryNameById.get(product.categoryId) ?? null)
          : null,
        isActive: product.isActive,
        isAvailable: product.isAvailable,
        housePriceCents: product.priceCents,
        channelPriceCents,
        publishedPriceCents: published.priceCents,
        priceSource: published.source,
        decidedBy: decided?.decidedBy ?? null,
        decidedAt: decided?.updatedAt.toISOString() ?? null,
      };
    });

    const withChannelPrice = rows.filter(
      (row) => row.channelPriceCents !== null,
    ).length;
    return {
      connection: {
        publicId: connection.publicId,
        provider: connection.provider,
        displayName: connection.displayName,
        status: connection.status,
      },
      products: rows,
      summary: {
        products: rows.length,
        withChannelPrice,
        usingHousePrice: rows.length - withChannelPrice,
      },
    };
  }

  /**
   * Decide (ou redecide) o preco deste produto neste canal.
   *
   * `decidedBy` recebe o ator e nao e enfeite: o unico escritor anterior era a
   * importacao, que gravava o id de quem clicou em importar. Sem gravar aqui
   * tambem, o preco ajustado a mao ficaria com o autor da ultima importacao —
   * e a pergunta "quem pos R$ 42 no iFood?" teria uma resposta errada.
   */
  async set(
    user: JwtPayload,
    publicId: string,
    productId: string,
    input: SetChannelPriceInput,
  ) {
    const branchId = this.requireBranch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    this.assertConnectionAcceptsDecisions(connection.status);
    const product = await this.requireProduct(user, branchId, productId);

    const before = await this.prisma.productChannelPrice.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        connectionId: connection.id,
        productId,
      },
      select: { priceCents: true, decidedBy: true },
    });

    const saved = await this.prisma.productChannelPrice.upsert({
      // A unica da tabela e `(connectionId, productId)` — sem tenant nem
      // filial, porque a conexao ja pertence a uma filial so. O escopo esta
      // provado acima por `findScoped` (conexao) e `requireProduct` (produto),
      // e a FK composta do schema recusaria o cruzamento de qualquer forma.
      where: {
        connectionId_productId: { connectionId: connection.id, productId },
      },
      create: {
        tenantId: user.tenantId,
        branchId,
        productId,
        connectionId: connection.id,
        priceCents: input.priceCents,
        decidedBy: user.sub,
      },
      update: { priceCents: input.priceCents, decidedBy: user.sub },
      select: { priceCents: true, decidedBy: true, updatedAt: true },
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'integration.channel-price.set',
      entity: 'ProductChannelPrice',
      entityId: `${connection.id}:${productId}`,
      // Campo OMITIDO quando nao havia linha, e nao `null`: a coluna e Json
      // anulavel e `CreateAuditLogInput` so aceita `InputJsonValue` — ausencia
      // e como esta trilha ja diz "nao existia antes".
      ...(before ? { before: { priceCents: before.priceCents } } : {}),
      after: { priceCents: saved.priceCents },
      metadata: {
        publicId: connection.publicId,
        provider: connection.provider,
        productId,
        productName: product.name,
        // O preco da casa no MOMENTO da decisao: sem ele a trilha nao diz se
        // quem pos R$ 42 estava cobrindo uma comissao sobre R$ 35 ou sobre
        // R$ 40 — e o preco do salao muda depois.
        housePriceCents: product.priceCents,
      },
    });

    return this.toDecision(product, saved);
  }

  /**
   * Apaga a decisao: o canal volta a publicar o preco da casa.
   *
   * REMOVER A LINHA, e nunca gravar zero. A doc do schema e explicita — a
   * ausencia significa "usa o preco da casa" — e zero e um preco valido que
   * alguem pode ter decidido de proposito. Um "voltar ao padrao" implementado
   * como `priceCents = 0` publicaria o cardapio inteiro de graca.
   */
  async clear(user: JwtPayload, publicId: string, productId: string) {
    const branchId = this.requireBranch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    const product = await this.requireProduct(user, branchId, productId);

    const before = await this.prisma.productChannelPrice.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        connectionId: connection.id,
        productId,
      },
      select: { priceCents: true },
    });
    if (!before) {
      throw new NotFoundException({
        code: 'CHANNEL_PRICE_NOT_SET',
        message: 'Este produto ja usa o preco da casa neste canal.',
      });
    }

    // `deleteMany` com o escopo inteiro no `where`, e nao `delete` pela unica:
    // a linha so pode sumir se ela for DESTE tenant e DESTA filial, e a chave
    // unica `(connectionId, productId)` sozinha nao afirma nenhum dos dois.
    const removed = await this.prisma.productChannelPrice.deleteMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        connectionId: connection.id,
        productId,
      },
    });
    if (removed.count === 0) {
      throw new ConflictException({
        code: 'CHANNEL_PRICE_ALREADY_CLEARED',
        message: 'Outra operacao acabou de remover este preco de canal.',
      });
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'integration.channel-price.cleared',
      entity: 'ProductChannelPrice',
      entityId: `${connection.id}:${productId}`,
      before: { priceCents: before.priceCents },
      // `{ priceCents: null }` e nao ausencia: aqui o depois EXISTE e e
      // justamente "nao ha mais decisao de canal" — o que a tabela representa
      // pela ausencia da linha, e a trilha precisa dizer com todas as letras.
      after: { priceCents: null, usesHousePrice: true },
      metadata: {
        publicId: connection.publicId,
        provider: connection.provider,
        productId,
        productName: product.name,
        housePriceCents: product.priceCents,
      },
    });

    return this.toDecision(product, null);
  }

  /** A decisao como as duas escritas a devolvem — o mesmo shape da lista. */
  private toDecision(
    product: { id: string; name: string; priceCents: number },
    decided: {
      priceCents: number;
      decidedBy: string | null;
      updatedAt: Date;
    } | null,
  ) {
    const channelPriceCents = decided?.priceCents ?? null;
    const published = expectedChannelPrice({
      priceCents: product.priceCents,
      channelPriceCents,
    });
    return {
      productId: product.id,
      name: product.name,
      housePriceCents: product.priceCents,
      channelPriceCents,
      publishedPriceCents: published.priceCents,
      priceSource: published.source,
      decidedBy: decided?.decidedBy ?? null,
      decidedAt: decided?.updatedAt.toISOString() ?? null,
    };
  }

  /**
   * O produto existe NESTA filial e neste tenant?
   *
   * A FK composta de `ProductChannelPrice` ja recusaria o cruzamento, mas a
   * recusa dela chega como violacao de chave estrangeira — uma 500 opaca sobre
   * um erro que o operador pode corrigir. Inativo passa de proposito: produto
   * fora do cardapio volta um dia, e a decisao de preco continua valendo.
   */
  private async requireProduct(
    user: JwtPayload,
    branchId: string,
    productId: string,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId: user.tenantId, branchId },
      select: { id: true, name: true, priceCents: true },
    });
    if (!product) {
      throw new NotFoundException('Produto nao encontrado nesta filial.');
    }
    return product;
  }

  /**
   * Conexao DESCONECTADA nao recebe decisao nova.
   *
   * Mesma regra (e mesmo motivo) de `applyMappingSuggestions`: desconectar e
   * terminal, e um preco decidido para um canal que nao existe mais e trabalho
   * que nunca vai chegar a vitrine nenhuma. Apagar continua permitido — voltar
   * ao preco da casa e sempre seguro.
   */
  private assertConnectionAcceptsDecisions(
    status: IntegrationConnectionStatus,
  ) {
    if (status === IntegrationConnectionStatus.DISCONNECTED) {
      throw new ConflictException({
        code: 'INTEGRATION_CONNECTION_TERMINAL',
        message: 'Uma conexao desconectada nao aceita preco de canal.',
      });
    }
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}
