import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { ConfigService } from '@nestjs/config';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
import { resolveAuthority } from './integration-authority';
import { findIfoodReadinessEvidence } from './ifood-readiness-evidence';
import {
  buildProductionReadiness,
  type ReadinessSnapshot,
} from './integration-production-readiness';
import { connectionProductScope } from './connection-brand';

const IFOOD_PROVIDER = 'ifood';

/** Recibo vindo da rota publica do PARCEIRO (assinada com o segredo dele). */
const PARTNER_WEBHOOK_SOURCE = 'PARTNER';

/**
 * Teto das listas usadas para cruzar produto x vinculo.
 *
 * Estourar o teto NAO vira zero e nao vira READY: o retrato devolve `null` em
 * `productsWithoutMapping` e o item sai UNKNOWN dizendo que a contagem nao
 * coube. Uma filial com mais produtos que isto merece uma consulta dedicada,
 * nao um numero inventado.
 */
const MAPPING_SCAN_CAP = 5_000;

/** Prioridade ao escolher a conexao que representa o canal na filial. */
const STATUS_RANK: Record<string, number> = {
  ACTIVE: 0,
  DEGRADED: 1,
  DRAFT: 2,
  DISABLED: 3,
};

@Injectable()
export class IntegrationProductionReadinessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly registry: AdapterRegistryService,
    @Optional()
    private readonly productionGrants?: IfoodProductionGrantsService,
  ) {}

  async readiness(user: JwtPayload, publicId?: string) {
    const branchId = user.branchId;
    if (!branchId) throw new BadRequestException('Usuario sem filial ativa');
    const snapshot = await this.snapshot(user.tenantId, branchId, publicId);
    return buildProductionReadiness(snapshot);
  }

  /**
   * Monta o retrato a partir de consulta REAL. O que nao puder ser consultado
   * entra como `null`/`false` e o nucleo puro transforma em UNKNOWN — nenhuma
   * ausencia vira aprovacao aqui.
   */
  private async snapshot(
    tenantId: string,
    branchId: string,
    publicId?: string,
  ): Promise<ReadinessSnapshot> {
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        tenantId,
        branchId,
        provider: IFOOD_PROVIDER,
        // Com marcas ha um iFood por loja: a tela diz de qual esta falando.
        ...(typeof publicId === 'string' && publicId ? { publicId } : {}),
      },
      select: {
        id: true,
        brandId: true,
        tenantId: true,
        branchId: true,
        provider: true,
        secretRef: true,
        status: true,
        adapterVersion: true,
        executionRevision: true,
        lastSuccessfulSyncAt: true,
        lastErrorCode: true,
        config: true,
        updatedAt: true,
      },
    });
    const connection = pickConnection(connections);
    const connectionConfig = readConfig(connection?.config);
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    const environment = this.config.get<string>('NODE_ENV', 'UNKNOWN');
    const productionAuthorized = Boolean(
      connection &&
      ['ACTIVE', 'DEGRADED'].includes(connection.status) &&
      (await this.productionGrants?.hasGrant(connection)),
    );
    const ifood = {
      documentaryEvidence: findIfoodReadinessEvidence(
        connectionConfig.clientId,
      ),
      declaredMerchantId:
        typeof connectionConfig.merchantId === 'string'
          ? connectionConfig.merchantId.trim() || null
          : null,
      environment,
      productionRuntimeEnabled:
        environment === 'production' &&
        release.IFOOD_ORDERS_ENABLED &&
        productionAuthorized &&
        this.config.get<string>('INTEGRATION_SYNC_ENABLED', 'false') === 'true',
      productionAuthorized,
      productionOrdersCapabilityEnabled: release.IFOOD_ORDERS_ENABLED,
    };

    if (!connection) {
      // Sem conexao nao ha o que consultar do canal, mas o checklist continua
      // util: os itens de homologacao e Portal seguem valendo.
      return {
        now: new Date(),
        ifood,
        connection: null,
        catalog: { activeMappings: 0, lastPublishedAt: null },
        productsWithoutMapping: null,
        // Sem conexao nao existe pedido de canal para ficar preso. Zero aqui e
        // um fato, nao uma ausencia de leitura — diferente de
        // `productsWithoutMapping`, que vira `null` porque a contagem existe e
        // nao pode ser feita.
        ordersAwaitingReprocess: 0,
        finance: {
          partnerSourcedLinks: 0,
          totalLinks: 0,
          homologationHeader: this.financialHomologationHeaderEnabled(),
        },
        disputes: { open: 0 },
        webhook: {
          routeEnabled: this.webhookRouteEnabled(),
          lastReceiptAt: null,
          receipts: 0,
        },
        adapter: null,
      };
    }

    const config = readConfig(connection.config);
    const [
      activeMappings,
      mappings,
      products,
      partnerSourcedLinks,
      totalLinks,
      orderAuthority,
      mirroredNotMaterialized,
      openDisputes,
      receipts,
      lastReceipt,
    ] = await Promise.all([
      this.prisma.integrationMapping.count({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          localEntityType: 'Product',
          archivedAt: null,
        },
      }),
      this.prisma.integrationMapping.findMany({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          localEntityType: 'Product',
          archivedAt: null,
        },
        select: { localEntityId: true, metadata: true },
        take: MAPPING_SCAN_CAP + 1,
      }),
      this.prisma.product.findMany({
        where: {
          tenantId,
          branchId,
          isActive: true,
          ...connectionProductScope(connection.brandId),
        },
        select: { id: true },
        take: MAPPING_SCAN_CAP + 1,
      }),
      this.prisma.channelOrderLink.count({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          financeSource: 'PARTNER',
        },
      }),
      this.prisma.channelOrderLink.count({
        where: { tenantId, branchId, connectionId: connection.id },
      }),
      // Autoridade ATUAL do canal, em consulta propria e nao por `include`: o
      // guard de isolamento do Prisma so inspeciona linhas de topo, e uma
      // politica trazida como filho viajaria sem ser conferida.
      this.prisma.integrationAuthorityPolicy.findFirst({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          entityType: 'ORDER',
        },
      }),
      // Pedidos que chegaram e nao viraram venda. `externalStatus` fora dos
      // terminais de proposito: cancelado ou concluido na origem NAO deve
      // virar venda, e oferecer reprocessamento neles mandaria o operador
      // reabrir algo que morreu por decisao de alguem.
      this.prisma.channelOrderLink.count({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          orderId: null,
          materializedAt: null,
          externalStatus: { notIn: ['CANCELLED', 'CONCLUDED'] },
        },
      }),
      this.prisma.channelOrderDispute.count({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          status: 'OPEN',
        },
      }),
      // `source: 'PARTNER'` NAO e detalhe: o recibo da porta generica
      // (`/integrations/v1/providers/...`) e assinado com o NOSSO segredo
      // rotacionado e nao prova nada sobre a URL cadastrada no Portal do
      // parceiro. Contando os dois, um teste interno de QA fazia o item
      // afirmar que o webhook do iFood estava funcionando.
      this.prisma.integrationWebhookReceipt.count({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          source: PARTNER_WEBHOOK_SOURCE,
        },
      }),
      this.prisma.integrationWebhookReceipt.findFirst({
        where: {
          tenantId,
          branchId,
          connectionId: connection.id,
          source: PARTNER_WEBHOOK_SOURCE,
        },
        select: { receivedAt: true },
        orderBy: { receivedAt: 'desc' },
      }),
    ]);

    return {
      now: new Date(),
      ifood,
      connection: {
        status: connection.status,
        lastSuccessfulSyncAt: connection.lastSuccessfulSyncAt,
        lastErrorCode: connection.lastErrorCode,
        commissionBps: readInteger(config.commissionBps),
        commissionBpsIfoodDelivery: readInteger(
          config.commissionBpsIfoodDelivery,
        ),
        widgetUrl: readUrl(config.widgetUrl),
      },
      catalog: {
        activeMappings,
        lastPublishedAt: latestPublishedAt(mappings),
      },
      productsWithoutMapping: countUnmapped(products, mappings),
      // O espelho parado so e PROBLEMA quando a autoridade de hoje abriria
      // venda com ele. Numa conexao que o dono deixou em "so espelhar" de
      // proposito, esses pedidos estao exatamente como deveriam — e mandar
      // reprocessar ali criaria a venda que ele decidiu nao ter.
      ordersAwaitingReprocess: resolveAuthority(orderAuthority)
        .mayMaterializeOrder
        ? mirroredNotMaterialized
        : 0,
      finance: {
        partnerSourcedLinks,
        totalLinks,
        homologationHeader: this.financialHomologationHeaderEnabled(),
      },
      disputes: { open: openDisputes },
      webhook: {
        routeEnabled: this.webhookRouteEnabled(),
        lastReceiptAt: lastReceipt?.receivedAt ?? null,
        receipts,
      },
      adapter: this.adapterCapabilities(connection.adapterVersion),
    };
  }

  /**
   * `IFOOD_FINANCIAL_HOMOLOGATION_HEADER` lido da config TIPADA (o schema
   * declara a chave com default `false`): ligado, o Financial v3 responde
   * dado sintetico e o item do checklist cobra o desligamento.
   */
  private financialHomologationHeaderEnabled() {
    return (
      this.config.get<string>(
        'IFOOD_FINANCIAL_HOMOLOGATION_HEADER',
        'false',
      ) === 'true'
    );
  }

  private webhookRouteEnabled() {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    return (
      release.IFOOD_ENABLED &&
      release.INTEGRATION_WRITES_ENABLED &&
      this.config.get<string>('IFOOD_WEBHOOK_ENABLED', 'false') === 'true'
    );
  }

  /**
   * Capacidades lidas do adapter REGISTRADO nesta versao de contrato — nao de
   * uma lista escrita a mao, que envelheceria em silencio quando o adapter
   * ganhasse ou perdesse um metodo.
   */
  private adapterCapabilities(adapterVersion: number) {
    try {
      // Duplo cast de proposito: os metodos consultados aqui sao OPCIONAIS no
      // contrato do adapter (nem todo parceiro cancela por motivo, nem todo
      // parceiro assina webhook), entao a checagem e por presenca em runtime.
      const adapter = this.registry.get(
        IFOOD_PROVIDER,
        adapterVersion,
      ) as unknown as Record<string, unknown>;
      return {
        cancellationReasons:
          typeof adapter.fetchCancellationReasons === 'function',
        verifyWebhookSignature:
          typeof adapter.verifyWebhookSignature === 'function',
      };
    } catch {
      return null;
    }
  }
}

export function pickConnection<T extends { status: string; updatedAt: Date }>(
  connections: T[],
): T | null {
  if (connections.length === 0) return null;
  return [...connections].sort((left, right) => {
    const rank =
      (STATUS_RANK[left.status] ?? 9) - (STATUS_RANK[right.status] ?? 9);
    if (rank !== 0) return rank;
    return right.updatedAt.getTime() - left.updatedAt.getTime();
  })[0];
}

function readConfig(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * `null` para qualquer coisa que nao seja inteiro finito. Devolver 0 no lugar
 * de "nao configurado" e exatamente o erro que esconderia a taxa do dono.
 */
function readInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function readUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function latestPublishedAt(
  mappings: Array<{ metadata: unknown }>,
): Date | null {
  let latest: Date | null = null;
  for (const mapping of mappings) {
    const metadata = readConfig(mapping.metadata);
    if (metadata.strategy !== 'CATALOG_PUBLICATION') continue;
    const raw = metadata.publishedAt;
    if (typeof raw !== 'string') continue;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) continue;
    if (!latest || parsed.getTime() > latest.getTime()) latest = parsed;
  }
  return latest;
}

export function countUnmapped(
  products: Array<{ id: string }>,
  mappings: Array<{ localEntityId: string }>,
): number | null {
  // Estourou o teto: a resposta honesta e "nao sei", nunca 0.
  if (
    products.length > MAPPING_SCAN_CAP ||
    mappings.length > MAPPING_SCAN_CAP
  ) {
    return null;
  }
  const mapped = new Set(mappings.map((mapping) => mapping.localEntityId));
  return products.filter((product) => !mapped.has(product.id)).length;
}
