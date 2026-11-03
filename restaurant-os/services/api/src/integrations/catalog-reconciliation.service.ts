import { Injectable, Logger } from '@nestjs/common';
import {
  IntegrationEntityType,
  Prisma,
  type IntegrationMode,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
import {
  supportsCatalogImport,
  type CatalogMirroringAdapter,
} from './catalog-import.service';
import type { PartnerCatalogSnapshot } from './catalog-publication';
import {
  CATALOG_ISSUE_KEY_PREFIX,
  CATALOG_RECONCILIATION_ISSUE_TYPES,
  diffPartnerCatalog,
  type CatalogReconciliationFinding,
  type LocalCatalogProduct,
} from './catalog-reconciliation';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  resolveOpenReconciliationIssues,
  upsertReconciliationIssues,
  type ReconciliationIssueWrite,
} from './integration-reconciliation.service';
import { connectionProductScope } from './connection-brand';

/**
 * Espelho de CONFERENCIA do cardapio — a metade que toca rede e banco.
 *
 * A decisao de o que diverge vive no modulo puro `catalog-reconciliation`;
 * aqui fica o agendamento, a leitura do parceiro e a materializacao das
 * pendencias. Mesmo par de `catalog-import` / `catalog-import.service`.
 *
 * TRES CUIDADOS QUE DECIDIRAM O DESENHO:
 *
 * 1. **A leitura do parceiro fica FORA da transacao.** `fetchPartnerCatalog`
 *    sao duas chamadas HTTP; segurar uma transacao esperando rede prende
 *    conexao do pool pelo tempo do parceiro, e o iFood ja respondeu em minutos.
 *    A transacao existe so para o par resolver-entao-reinserir, que precisa ser
 *    atomico: uma queda entre os dois apagaria as pendencias abertas e a tela
 *    diria "cardapio conferido" sobre um cardapio que ninguem conferiu.
 * 2. **Uma rodada por hora por conexao, e nao por tick.** O ciclo do scheduler
 *    e de segundos. `fetchPartnerCatalog` NAO passa pelo cache de 30 s do
 *    adapter (`cachedPartnerCatalog` e so dos comandos de item), entao cada
 *    rodada custa duas chamadas de verdade na cota do parceiro. Preco de
 *    cardapio nao muda de minuto em minuto; conferir de hora em hora acha a
 *    divergencia no mesmo turno em que ela nasceu.
 * 3. **Falha de conexao nunca vira pendencia.** 403, 429 e token vencido dizem
 *    que NAO SABEMOS o que esta publicado — e "nao sei" nao e "diverge".
 *    Gravar pendencia a partir de um erro de leitura encheria a tela de
 *    divergencias falsas que se resolvem sozinhas na rodada seguinte, e
 *    treinaria o operador a ignorar a tela inteira.
 */

/** Conexao como esta rodada precisa ve-la. */
type ReconcilableConnection = {
  id: string;
  brandId: string | null;
  publicId: string;
  tenantId: string;
  branchId: string;
  provider: string;
  adapterVersion: number;
  executionRevision: number;
  /**
   * Lido como texto no SQL cru (`"mode"::text`) e retipado aqui, como faz
   * `ChannelReviewsService`: o driver devolve o enum do Postgres como string, e
   * `AdapterContext` exige o enum do Prisma.
   */
  mode: IntegrationMode;
  secretRef: string | null;
  config: Prisma.JsonValue | null;
};

export type CatalogReconciliationOutcome = {
  connectionId: string;
  partnerItems: number;
  matched: number;
  converged: number;
  unreadable: number;
  issuesOpened: number;
  issuesResolved: number;
};

export type CatalogReconciliationRound = {
  connections: number;
  issuesOpened: number;
  issuesResolved: number;
  skipped: Array<{ connectionId: string; reason: string }>;
};

const DEFAULT_INTERVAL_SECONDS = 3_600;
const MIN_INTERVAL_SECONDS = 300;
const MAX_INTERVAL_SECONDS = 86_400;

@Injectable()
export class CatalogReconciliationService {
  private readonly logger = new Logger(CatalogReconciliationService.name);

  /**
   * Ultima tentativa por conexao, em memoria. Perder isto num restart so
   * antecipa uma rodada — resolver-entao-reinserir e idempotente.
   */
  private readonly lastAttemptAt = new Map<string, number>();

  /**
   * Motivos ja logados. Um provider que nao expoe cardapio (o fiscal, por
   * exemplo) seria uma linha por hora, para sempre, sobre um fato que nao muda.
   */
  private readonly loggedSkips = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
  ) {}

  private intervalMs(): number {
    const configured = Number(
      process.env.CATALOG_RECONCILIATION_INTERVAL_SECONDS ??
        DEFAULT_INTERVAL_SECONDS,
    );
    const seconds = Number.isFinite(configured)
      ? Math.min(
          MAX_INTERVAL_SECONDS,
          Math.max(MIN_INTERVAL_SECONDS, configured),
        )
      : DEFAULT_INTERVAL_SECONDS;
    return seconds * 1_000;
  }

  /**
   * Uma rodada da conferencia, chamada pelo ciclo do scheduler de integracao.
   *
   * A leitura das conexoes e cross-tenant de proposito (job de plataforma,
   * mesmo caso de `ChannelReviewsService.syncDueConnections`) e por isso vai em
   * SQL cru; toda escrita volta a ter `tenantId` literal.
   *
   * O filtro `ACTIVE`/`DEGRADED` E a decisao de kill switch para esta rodada:
   * a capability em jogo e `MIRROR` (ler o parceiro e espelhar), a unica que a
   * matriz de autoridade sempre concede — o que a governa e o status da
   * conexao, e e exatamente ele que esta no `WHERE`.
   */
  async reconcileDueConnections(
    now = new Date(),
  ): Promise<CatalogReconciliationRound> {
    const round: CatalogReconciliationRound = {
      connections: 0,
      issuesOpened: 0,
      issuesResolved: 0,
      skipped: [],
    };
    const connections = await this.prisma.$queryRaw<ReconcilableConnection[]>(
      Prisma.sql`
        SELECT "id", "brandId", "publicId", "tenantId", "branchId", "provider",
               "adapterVersion", "executionRevision",
               "mode"::text AS "mode", "secretRef", "config"
        FROM "IntegrationConnection"
        WHERE "status" IN (
          'ACTIVE'::"IntegrationConnectionStatus",
          'DEGRADED'::"IntegrationConnectionStatus"
        )
        ORDER BY "id" ASC
      `,
    );

    for (const connection of connections) {
      const last = this.lastAttemptAt.get(connection.id) ?? 0;
      if (now.getTime() - last < this.intervalMs()) continue;
      this.lastAttemptAt.set(connection.id, now.getTime());
      round.connections += 1;
      try {
        const outcome = await this.reconcileConnection(connection);
        if ('skippedReason' in outcome) {
          this.noteSkip(connection.id, outcome.skippedReason);
          round.skipped.push({
            connectionId: connection.id,
            reason: outcome.skippedReason,
          });
          continue;
        }
        round.issuesOpened += outcome.issuesOpened;
        round.issuesResolved += outcome.issuesResolved;
      } catch (error) {
        // Sem stack e sem corpo: mensagem de provedor pode carregar nome de
        // item, preco e ate dado do lojista.
        const reason = catalogErrorCode(error);
        this.noteSkip(connection.id, reason);
        round.skipped.push({ connectionId: connection.id, reason });
      }
    }
    return round;
  }

  /**
   * A conferencia de UMA conexao.
   *
   * Publica (e nao privada) porque e o gancho de reconferencia sob demanda que
   * a tela da onda 2 vai chamar depois de publicar ou importar — o momento em
   * que esperar ate uma hora pela proxima rodada seria absurdo.
   */
  async reconcileConnection(
    connection: ReconcilableConnection,
  ): Promise<CatalogReconciliationOutcome | { skippedReason: string }> {
    let adapter: CatalogMirroringAdapter;
    try {
      const resolved = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      );
      if (!supportsCatalogImport(resolved)) {
        return { skippedReason: 'CATALOG_MIRROR_UNSUPPORTED' };
      }
      adapter = resolved;
    } catch {
      return { skippedReason: 'ADAPTER_UNAVAILABLE' };
    }

    let partner: PartnerCatalogSnapshot;
    try {
      partner = await adapter.fetchPartnerCatalog(
        this.connections.context(connection),
      );
    } catch (error) {
      return { skippedReason: catalogErrorCode(error) };
    }

    const scope = {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
    };
    const [products, mappedProductByPartnerItem] = await Promise.all([
      this.loadLocalProducts(scope, connection.id, connection.brandId),
      this.loadPartnerItemLinks(scope, connection),
    ]);

    const diff = diffPartnerCatalog({
      partner,
      products,
      mappedProductByPartnerItem,
    });

    const written = await this.materialize(connection, diff.findings);
    if ('skippedReason' in written) return written;

    return {
      connectionId: connection.id,
      partnerItems: diff.partnerItems,
      matched: diff.matched,
      converged: diff.converged,
      unreadable: diff.unreadable,
      issuesOpened: diff.findings.length,
      issuesResolved: written.resolved,
    };
  }

  /**
   * Resolver-entao-reinserir, numa transacao so.
   *
   * O `ON CONFLICT` de `upsertReconciliationIssues` devolve para OPEN o que
   * esta rodada reencontrou; o que sumiu do parceiro (ou convergiu) fica
   * RESOLVED pelo passo anterior. E assim que "convergiu -> pendencia
   * resolvida" acontece sem ninguem escrever essa regra duas vezes.
   *
   * Lock consultivo PROPRIO (`catalog-reconciliation:`), e nao o da conciliacao
   * de pedidos: os dois produtores gravam na mesma tabela mas em conjuntos
   * disjuntos de `issueType` e com prefixos de chave diferentes, entao
   * compartilhar o lock so faria uma conferencia de cardapio esperar por uma
   * conciliacao de pedidos de 30 s sem ganhar seguranca nenhuma.
   */
  private materialize(
    connection: ReconcilableConnection,
    findings: CatalogReconciliationFinding[],
  ): Promise<{ resolved: number } | { skippedReason: string }> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`catalog-reconciliation:${connection.id}`}, 0)) IS NULL AS "locked"`,
        );
        // A revisao e relida DENTRO da transacao: reiniciar a conexao zera os
        // vinculos, e gravar pendencias na revisao velha as deixaria invisiveis
        // (a rota de listagem junta issue e conexao POR revisao) — pendencia
        // que existe no banco e nao aparece em lugar nenhum e pior que
        // pendencia nenhuma.
        const current = await tx.integrationConnection.findFirst({
          where: {
            id: connection.id,
            tenantId: connection.tenantId,
            branchId: connection.branchId,
          },
          select: { executionRevision: true },
        });
        if (!current) return { skippedReason: 'CONNECTION_GONE' };
        if (current.executionRevision !== connection.executionRevision) {
          return { skippedReason: 'EXECUTION_REVISION_CHANGED' };
        }

        const issueScope = {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          executionRevision: current.executionRevision,
        };
        const closed = await resolveOpenReconciliationIssues(
          tx,
          issueScope,
          CATALOG_RECONCILIATION_ISSUE_TYPES,
          'O cardapio publicado voltou a bater com o que a casa decidiu.',
        );
        await upsertReconciliationIssues(
          tx,
          issueScope,
          findings.map(toIssueWrite),
          CATALOG_ISSUE_KEY_PREFIX,
        );
        // As reabertas nao sao "resolvidas de verdade": o `updateMany` acima
        // fecha tudo e o upsert devolve a OPEN o que continua valendo. Reportar
        // `closed.count` cru diria "resolvi 40" numa rodada em que nada mudou.
        return { resolved: Math.max(0, closed.count - findings.length) };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5_000,
        timeout: 30_000,
      },
    );
  }

  /**
   * O cardapio da filial como a comparacao precisa ve-lo.
   *
   * `tenantId` repetido em cada consulta em vez de extraido para constante, e
   * isso e proposital: o gate de escopo de tenant faz varredura de TEXTO no
   * argumento da chamada, e um `where` vindo de variavel esconde dele que a
   * consulta esta escopada. Mesma nota de `catalog-import.service.loadLocalMenu`.
   */
  private async loadLocalProducts(
    scope: { tenantId: string; branchId: string },
    connectionId: string,
    brandId?: string | null,
  ): Promise<LocalCatalogProduct[]> {
    const [products, channelPrices] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          ...connectionProductScope(brandId),
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          name: true,
          priceCents: true,
          isActive: true,
          isAvailable: true,
        },
      }),
      // Preco de canal DESTA conexao. Ler o de todas confundiria o preco da
      // outra conta do mesmo marketplace com o desta — e a conferencia acusaria
      // divergencia contra um numero que ninguem decidiu para este canal.
      this.prisma.productChannelPrice.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          connectionId,
        },
        select: { productId: true, priceCents: true },
      }),
    ]);
    const channelPriceByProduct = new Map(
      channelPrices.map((price) => [price.productId, price.priceCents]),
    );
    return products.map((product) => ({
      id: product.id,
      name: product.name,
      priceCents: product.priceCents,
      isActive: product.isActive,
      isAvailable: product.isAvailable,
      // `??` e nao `||`: zero e preco de canal VALIDO (brinde, campanha).
      channelPriceCents: channelPriceByProduct.get(product.id) ?? null,
    }));
  }

  /** Vinculos gravados: id do item NO PARCEIRO -> id do produto AQUI. */
  private async loadPartnerItemLinks(
    scope: { tenantId: string; branchId: string },
    connection: { id: string; executionRevision: number },
  ): Promise<Map<string, string>> {
    const rows = await this.prisma.integrationMapping.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: connection.id,
        executionRevision: connection.executionRevision,
        externalEntityType: IntegrationEntityType.PRODUCT,
        localEntityType: 'Product',
        archivedAt: null,
      },
      select: { localEntityId: true, externalId: true },
    });
    const links = new Map<string, string>();
    for (const row of rows) {
      // Vinculo da PUBLICACAO aponta para o nosso proprio id, nao para um item
      // do parceiro — ver `loadPartnerItemLinks` do servico de importacao.
      if (row.externalId === row.localEntityId) continue;
      links.set(row.externalId, row.localEntityId);
    }
    return links;
  }

  private noteSkip(connectionId: string, reason: string) {
    const key = `${connectionId}:${reason}`;
    if (this.loggedSkips.has(key)) return;
    this.loggedSkips.add(key);
    this.logger.warn(
      `Conferencia de cardapio pulada para a conexao ${connectionId}: ${reason}.`,
    );
  }
}

function toIssueWrite(
  finding: CatalogReconciliationFinding,
): ReconciliationIssueWrite {
  return {
    issueType: finding.issueType,
    severity: finding.severity,
    // Sempre PRODUCT: a identidade externa de toda pendencia deste produtor e
    // um item do cardapio do parceiro. E o que faz a rota de mapeamento manual
    // saber que o destino local e um `Product`.
    entityType: IntegrationEntityType.PRODUCT,
    externalId: finding.externalId,
    ...(finding.localProductId
      ? { localEntityType: 'Product', localEntityId: finding.localProductId }
      : {}),
    expected: finding.expected as Prisma.InputJsonValue,
    actual: finding.actual as Prisma.InputJsonValue,
  };
}

/**
 * Codigo curto e auditavel do motivo da falha.
 *
 * NUNCA a mensagem crua: ela pode carregar nome de item, preco e identificador
 * do lojista, e este texto vai para o log de producao.
 */
function catalogErrorCode(error: unknown): string {
  if (error instanceof IntegrationAdapterError) return error.code;
  return 'CATALOG_RECONCILIATION_FAILED';
}
