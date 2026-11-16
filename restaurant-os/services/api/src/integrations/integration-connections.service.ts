import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { NINETYNINE_FOOD_PROVIDER } from './adapters/ninetynine-food.protocol';
import { ninetyNineFoodProductionOpenFor } from './ninetynine-food-production';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  Prisma,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { ConfigService } from '@nestjs/config';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { AdapterRegistryService } from './adapter-registry.service';
import { NUVEM_FISCAL_MAX_DOCUMENT_IDS } from './adapters/nuvem-fiscal.adapter';
import {
  IntegrationAdapterError,
  type AdapterContext,
} from './contracts/integration-adapter';
import { IfoodProductionDenied } from './ifood-production-policy';
import {
  IFOOD_MERCHANT_MODULE_REFUSED,
  ifoodMerchantProbeDto,
  merchantProbeFromTestOutcome,
} from './ifood-merchant-probe';
import { canonicalChecksum } from './fiscal-projection';
import {
  isConnectionLive,
  LIVE_CONNECTION_STATUSES,
} from './integration-kill-switch';

export interface CreateConnectionInput {
  brandId?: string | null;
  tenantId: string;
  branchId: string;
  provider: string;
  displayName: string;
  mode?: IntegrationMode;
  externalAccountRef?: string | null;
  secretRef?: string | null;
  config?: Prisma.InputJsonValue;
  createdBy?: string | null;
}

/**
 * Codigos de teste de conexao que significam "a credencial NAO prova que esta
 * loja e desta conta" — e nao "o parceiro esta instavel".
 *
 * A distincao decide o status: instabilidade vira DEGRADED (que segue VIVO,
 * para nao derrubar uma loja provada por causa de um 500 do parceiro), e
 * falta de posse volta para DRAFT, que nao recebe evento nenhum.
 */
export const CONNECTION_UNPROVEN_OWNERSHIP_CODES = new Set<string>([
  'IFOOD_MERCHANT_NOT_OWNED',
]);

@Injectable()
export class IntegrationConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AdapterRegistryService,
    private readonly entitlements: EntitlementsService,
    private readonly secrets: SecretResolverService,
    private readonly audit: AuditLogService,
    /**
     * Opcional pelo mesmo motivo que em `IntegrationProviderWebhookService`:
     * um spec que constroi o servico sem ele continua valido, e o escopo de
     * sistema padrao ja e o correto para a unica pergunta cross-tenant deste
     * arquivo (a posse do merchant).
     */
    @Optional()
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    @Optional() private readonly configService?: ConfigService,
    @Optional()
    private readonly productionGrants?: IfoodProductionGrantsService,
  ) {}

  providers() {
    return this.registry.list();
  }

  /** A scoped iFood release must never activate another provider's adapter. */
  assertManagementScope(connection: { provider: string }) {
    if (
      (this.configService?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
        'production' &&
      connection.provider !== 'ifood' &&
      !ninetyNineFoodProductionOpenFor(
        connection.provider,
        (key) => this.configService?.get<string>(key) ?? process.env[key],
      ) &&
      !resolveReleaseCapabilitiesFrom(
        (key) => this.configService?.get(key) ?? process.env[key],
      ).INTEGRATION_WRITES_ENABLED
    ) {
      throw new ForbiddenException({
        code: 'INTEGRATION_MANAGEMENT_PROVIDER_DISABLED',
        message: 'Gestao deste provider indisponivel no release.',
      });
    }
  }

  /** Only public setup metadata leaves the server; the platform key never does. */
  ifoodOnboarding() {
    const clientId = this.configService
      ?.get<string>('IFOOD_PLATFORM_CLIENT_ID')
      ?.trim();
    const secret = this.configService?.get<string>(
      'IFOOD_PLATFORM_CLIENT_SECRET',
    );
    const production =
      (this.configService?.get<string>('NODE_ENV') ?? process.env.NODE_ENV) ===
      'production';
    const configured = production && Boolean(clientId && secret?.trim());
    return {
      managedCredentialsAvailable: configured,
      clientId: configured ? clientId : null,
    };
  }

  /**
   * 99FOOD GERENCIADA PELO MAWALL: o APP ID e o secret do aplicativo "MaWall"
   * moram no ambiente (`NINETYNINE_FOOD_APP_ID`, `NINETYNINE_FOOD_APP_SECRET`),
   * uma vez so para todas as lojas. Ao contrario do iFood, vale em qualquer
   * ambiente: a homologacao usa o app de teste, a producao o de producao.
   * So metadado publico sai daqui; o secret nunca.
   */
  ninetyNineFoodOnboarding() {
    const appId = this.configService
      ?.get<string>('NINETYNINE_FOOD_APP_ID')
      ?.trim();
    const secret = this.configService?.get<string>(
      'NINETYNINE_FOOD_APP_SECRET',
    );
    const configured = Boolean(
      appId && /^[0-9]{1,32}$/.test(appId) && secret?.trim(),
    );
    return {
      managedCredentialsAvailable: configured,
      appId: configured ? appId : null,
    };
  }

  /**
   * "Conectar 99Food" em um clique: cria a conexao da loja com as credenciais
   * da plataforma (lacradas no cofre, como no iFood) e o AppShopID gerado
   * aqui — `mw-` + o id da marca (ou da filial). O dono da loja so autoriza o
   * MaWall pelo link da aba Loja. Repetir o clique devolve a mesma conexao.
   */
  async createManagedNinetyNineFoodConnection(input: {
    tenantId: string;
    branchId: string;
    actorId: string;
    displayName?: string;
    brandId?: string | null;
  }) {
    const metadata = this.ninetyNineFoodOnboarding();
    if (!metadata.managedCredentialsAvailable || !metadata.appId) {
      throw new ConflictException({
        code: 'NINETYNINE_FOOD_PLATFORM_CREDENTIALS_MISSING',
        message:
          'O aplicativo da 99Food ainda nao foi configurado no servidor do MaWall.',
      });
    }
    const merchantId = `mw-${input.brandId || input.branchId}`;
    return this.createConnection(
      {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: NINETYNINE_FOOD_PROVIDER,
        mode: IntegrationMode.READ_ONLY,
        displayName: input.displayName?.trim() || '99Food',
        createdBy: input.actorId,
        brandId: input.brandId ?? null,
        config: {
          merchantId,
          appId: metadata.appId,
          onboardingMode: 'MAWALL',
        },
      },
      {
        merchantId,
        secret: this.configService?.get<string>('NINETYNINE_FOOD_APP_SECRET'),
      },
    );
  }

  async createManagedIfoodConnection(input: {
    tenantId: string;
    branchId: string;
    displayName: string;
    merchantId: string;
    actorId: string;
    brandId?: string | null;
  }) {
    const merchantId = input.merchantId.trim().toLowerCase();
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        merchantId,
      )
    ) {
      throw new BadRequestException({
        code: 'IFOOD_MERCHANT_ID_INVALID',
        message: 'Informe o ID completo da loja no iFood.',
      });
    }
    const metadata = this.ifoodOnboarding();
    const secret = metadata.managedCredentialsAvailable
      ? this.configService?.get<string>('IFOOD_PLATFORM_CLIENT_SECRET')
      : undefined;
    // Provision an ordinary scoped draft. Claim ownership, quota, branch scope
    // and production grants remain enforced by the existing lifecycle.
    // When platform credentials are unavailable, saving is still useful but
    // explicitly leaves a draft without credentials for the MaWall operator.
    return this.createConnection(
      {
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: 'ifood',
        mode: IntegrationMode.READ_ONLY,
        displayName: input.displayName,
        createdBy: input.actorId,
        brandId: input.brandId ?? null,
        config: {
          merchantId,
          ...(metadata.clientId ? { clientId: metadata.clientId } : {}),
          onboardingMode: 'MAWALL',
        },
      },
      { merchantId, secret },
    );
  }

  async list(tenantId: string, branchId: string) {
    const rows = await this.prisma.integrationConnection.findMany({
      where: { tenantId, branchId },
      orderBy: [{ displayName: 'asc' }, { createdAt: 'asc' }],
      select: {
        publicId: true,
        brandId: true,
        provider: true,
        adapterVersion: true,
        executionRevision: true,
        reconciliationRevision: true,
        displayName: true,
        mode: true,
        status: true,
        externalAccountRef: true,
        secretRef: true,
        lastHealthAt: true,
        lastSuccessfulSyncAt: true,
        lastErrorCode: true,
        // Sonda de posse do iFood (ifood-merchant-probe.ts): o desfecho do
        // ultimo Verificar acesso e a primeira leitura que confirmou a
        // autorizacao da loja. Saem como `merchantProbe` e
        // `merchantAuthorizationConfirmedAt`, os nomes do contrato com a web.
        ifoodMerchantProbe: true,
        merchantAuthorizationConfirmedAt: true,
        reconciliationInvalidatedAt: true,
        // O config volta na resposta porque a tela edita `commissionBps` e
        // precisa saber o que JA esta configurado — sem ele o painel afirma
        // "sem comissao" para sempre, mesmo depois de salvar. Nunca contem
        // segredo: assertNoInlineSecrets barra segredo inline na escrita.
        config: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return rows.map(({ secretRef, ifoodMerchantProbe, ...row }) => ({
      ...row,
      ...ifoodMerchantProbeDto({ ...row, ifoodMerchantProbe }),
      config: publicConnectionConfig(row.config),
      hasSecret: Boolean(secretRef),
    }));
  }

  async dataHealth(tenantId: string, branchId: string) {
    const connections = await this.prisma.integrationConnection.findMany({
      where: { tenantId, branchId },
      orderBy: { displayName: 'asc' },
      select: {
        id: true,
        publicId: true,
        provider: true,
        adapterVersion: true,
        executionRevision: true,
        reconciliationRevision: true,
        displayName: true,
        status: true,
        lastSuccessfulSyncAt: true,
        lastErrorCode: true,
      },
    });
    return Promise.all(
      connections.map(async (connection) => {
        const [records, sourceClock, openIssues, lastRun, lastAssessment] =
          await Promise.all([
            this.prisma.integrationExternalRecord.count({
              where: {
                tenantId,
                branchId,
                connectionId: connection.id,
                adapterVersion: connection.adapterVersion,
                executionRevision: connection.executionRevision,
                committedAt: { not: null },
              },
            }),
            this.prisma.integrationExternalRecord.aggregate({
              where: {
                tenantId,
                branchId,
                connectionId: connection.id,
                adapterVersion: connection.adapterVersion,
                executionRevision: connection.executionRevision,
                committedAt: { not: null },
              },
              _max: { ingestedAt: true },
            }),
            this.prisma.integrationReconciliationIssue.count({
              where: {
                tenantId,
                branchId,
                connectionId: connection.id,
                executionRevision: connection.executionRevision,
                status: { in: ['OPEN', 'ACKNOWLEDGED'] },
              },
            }),
            this.prisma.integrationSyncRun.findFirst({
              where: { tenantId, branchId, connectionId: connection.id },
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                stream: true,
                status: true,
                received: true,
                persisted: true,
                rejected: true,
                errorCode: true,
                createdAt: true,
                startedAt: true,
                finishedAt: true,
              },
            }),
            this.prisma.integrationReconciliationAssessment.findFirst({
              where: { tenantId, branchId, connectionId: connection.id },
              orderBy: { evaluatedAt: 'desc' },
              select: {
                id: true,
                adapterVersion: true,
                executionRevision: true,
                observedReconciliationRevision: true,
                baselineRunId: true,
                baselineComplete: true,
                totalExternalIdentities: true,
                reconciled: true,
                missing: true,
                drifted: true,
                coverageBasisPoints: true,
                fiscalTotal: true,
                fiscalReconciled: true,
                fiscalCoverageBasisPoints: true,
                sampleSufficient: true,
                fiscalSampleSufficient: true,
                gatePassed: true,
                sourceMaxIngestedAt: true,
                evaluatedAt: true,
              },
            }),
          ]);
        const assessmentStale = Boolean(
          lastAssessment &&
          (lastAssessment.adapterVersion !== connection.adapterVersion ||
            lastAssessment.executionRevision !== connection.executionRevision ||
            lastAssessment.observedReconciliationRevision !==
              connection.reconciliationRevision ||
            (sourceClock._max.ingestedAt &&
              (!lastAssessment.sourceMaxIngestedAt ||
                sourceClock._max.ingestedAt >
                  lastAssessment.sourceMaxIngestedAt)) ||
            (connection.lastSuccessfulSyncAt &&
              connection.lastSuccessfulSyncAt > lastAssessment.evaluatedAt) ||
            lastRun?.status === 'PENDING' ||
            lastRun?.status === 'RUNNING' ||
            ((lastRun?.status === 'FAILED' || lastRun?.status === 'PARTIAL') &&
              lastRun.createdAt > lastAssessment.evaluatedAt)),
        );
        const reconciliationStatus = !lastAssessment
          ? 'NOT_EVALUATED'
          : assessmentStale
            ? 'STALE'
            : lastAssessment.gatePassed
              ? 'PASSED'
              : 'BLOCKED';
        return {
          publicId: connection.publicId,
          provider: connection.provider,
          adapterVersion: connection.adapterVersion,
          displayName: connection.displayName,
          status: connection.status,
          records,
          openIssues,
          lastSuccessfulSyncAt: connection.lastSuccessfulSyncAt,
          lastErrorCode: connection.lastErrorCode,
          lastRun,
          reconciliation: lastAssessment
            ? {
                status: reconciliationStatus,
                assessmentId: lastAssessment.id,
                evaluatedAt: lastAssessment.evaluatedAt,
                totalExternalIdentities: lastAssessment.totalExternalIdentities,
                reconciled: lastAssessment.reconciled,
                missing: lastAssessment.missing,
                drifted: lastAssessment.drifted,
                coverage: lastAssessment.coverageBasisPoints / 10_000,
                fiscalTotal: lastAssessment.fiscalTotal,
                fiscalReconciled: lastAssessment.fiscalReconciled,
                fiscalCoverage:
                  lastAssessment.fiscalCoverageBasisPoints / 10_000,
                sampleSufficient: lastAssessment.sampleSufficient,
                baselineRunId: lastAssessment.baselineRunId,
                baselineComplete: lastAssessment.baselineComplete,
                fiscalSampleSufficient: lastAssessment.fiscalSampleSufficient,
                gatePassed: lastAssessment.gatePassed,
              }
            : {
                status: reconciliationStatus,
                assessmentId: null,
                evaluatedAt: null,
                gatePassed: false,
              },
        };
      }),
    );
  }

  async dataHealthForTenant(tenantId: string) {
    const branches = await this.prisma.integrationConnection.findMany({
      where: { tenantId },
      distinct: ['branchId'],
      select: { branchId: true },
      orderBy: { branchId: 'asc' },
    });
    const health = await Promise.all(
      branches.map(async ({ branchId }) => ({
        branchId,
        connections: await this.dataHealth(tenantId, branchId),
      })),
    );
    return {
      tenantId,
      branches: health,
      totals: {
        branches: health.length,
        connections: health.reduce(
          (total, branch) => total + branch.connections.length,
          0,
        ),
        openIssues: health.reduce(
          (total, branch) =>
            total +
            branch.connections.reduce(
              (branchTotal, connection) => branchTotal + connection.openIssues,
              0,
            ),
          0,
        ),
      },
    };
  }

  /**
   * Cada loja tem uma conexao viva por parceiro. Marca de outra filial ou
   * desligada e recusa legivel. A loja principal so entra nessa conta quando a
   * filial tem marcas: quem nao tem marca continua como sempre foi.
   */
  private async ownBrandId(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    provider: string,
    brandId: unknown,
    exceptPublicId?: string,
  ) {
    if (
      brandId !== null &&
      brandId !== undefined &&
      typeof brandId !== 'string'
    ) {
      throw new BadRequestException('Marca nao encontrada.');
    }
    const except = exceptPublicId ? { NOT: { publicId: exceptPublicId } } : {};
    if (!brandId) {
      const brands = await tx.brand.count({ where: { tenantId, branchId } });
      if (brands === 0) return null;
      const main = await tx.integrationConnection.findFirst({
        where: {
          tenantId,
          branchId,
          brandId: null,
          provider,
          status: { not: IntegrationConnectionStatus.DISCONNECTED },
          ...except,
        },
        select: { id: true },
      });
      if (main) {
        throw new ConflictException({
          code: 'INTEGRATION_BRAND_ALREADY_CONNECTED',
          message: 'A loja principal já tem uma loja ligada neste parceiro.',
        });
      }
      return null;
    }
    const brand = await tx.brand.findFirst({
      where: { tenantId, branchId, id: brandId, isActive: true },
      select: { id: true },
    });
    if (!brand) {
      throw new BadRequestException('Marca nao encontrada ou fora do ar.');
    }
    const taken = await tx.integrationConnection.findFirst({
      where: {
        tenantId,
        branchId,
        brandId,
        provider,
        status: { not: IntegrationConnectionStatus.DISCONNECTED },
        ...except,
      },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException({
        code: 'INTEGRATION_BRAND_ALREADY_CONNECTED',
        message: 'Esta marca já tem uma loja ligada neste parceiro.',
      });
    }
    return brand.id;
  }

  async create(input: CreateConnectionInput) {
    return this.createConnection(input);
  }

  private async createConnection(
    input: CreateConnectionInput,
    managed?: { merchantId: string; secret?: string },
  ) {
    const adapter = this.registry.get(input.provider);
    const mode = input.mode ?? integrationMode(adapter.mode);
    assertAdapterMode(mode, adapter.mode);
    const config = normalizeProviderConfig(input.provider, input.config);
    const name = input.displayName.trim();
    if (!name || name.length > 120) {
      throw new BadRequestException('Nome da integracao invalido.');
    }
    this.assertSecretRef(input.secretRef, {
      tenantId: input.tenantId,
      branchId: input.branchId,
      provider: input.provider,
    });
    assertNoInlineSecrets(config);
    const externalAccountRef = normalizeExternalAccountRef(
      input.externalAccountRef,
    );
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial:${input.tenantId}:integration-connections`}, 0)) IS NULL AS "locked"`,
      );
      const capability = await this.entitlements.resolveWithin(
        tx,
        input.tenantId,
        'integrations.connections.max',
      );
      assertCapability(capability.enabled, 'integrations.connections.max');
      if (managed) {
        // Retries resume only this branch's registration, under the same lock
        // as creation. A matching app merchant is not proof of tenant ownership.
        // Existing choices, pause state, credentials and grants stay untouched.
        const existing = await tx.integrationConnection.findFirst({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            provider: input.provider,
            status: { not: IntegrationConnectionStatus.DISCONNECTED },
            config: { path: ['merchantId'], equals: managed.merchantId },
          },
          orderBy: { createdAt: 'asc' },
          select: {
            publicId: true,
            provider: true,
            adapterVersion: true,
            brandId: true,
            displayName: true,
            mode: true,
            status: true,
            createdAt: true,
            config: true,
            secretRef: true,
          },
        });
        if (existing) {
          const { config: existingConfig, secretRef, ...connection } = existing;
          const wanted =
            typeof input.brandId === 'string' && input.brandId
              ? input.brandId
              : null;
          // A mesma loja do parceiro nunca muda de marca por uma nova tentativa.
          // So rascunho sem marca aceita: e o que sobra de um cadastro que parou.
          if (connection.brandId !== wanted) {
            if (
              connection.brandId ||
              connection.status !== IntegrationConnectionStatus.DRAFT
            ) {
              throw new ConflictException({
                code: 'INTEGRATION_MERCHANT_OF_OTHER_STORE',
                message:
                  'Esta loja do iFood já está ligada a outra loja daqui.',
              });
            }
            connection.brandId = await this.ownBrandId(
              tx,
              input.tenantId,
              input.branchId,
              input.provider,
              wanted,
              existing.publicId,
            );
            await tx.integrationConnection.updateMany({
              where: {
                tenantId: input.tenantId,
                branchId: input.branchId,
                publicId: existing.publicId,
              },
              data: { brandId: connection.brandId },
            });
          }
          return {
            connection,
            config: existingConfig,
            hasSecret: Boolean(secretRef),
          };
        }
      }
      if (input.provider === 'nuvem-fiscal') {
        const fiscal = await this.entitlements.resolveWithin(
          tx,
          input.tenantId,
          'fiscal.mirror',
        );
        assertCapability(fiscal.enabled, 'fiscal.mirror');
      }
      const activeConnections = await tx.integrationConnection.count({
        where: {
          tenantId: input.tenantId,
          status: { not: IntegrationConnectionStatus.DISCONNECTED },
        },
      });
      if (capability.limit !== null && activeConnections >= capability.limit) {
        throw new ConflictException({
          code: 'INTEGRATION_CONNECTION_QUOTA_EXCEEDED',
          message: 'A cota de conexoes de integracao foi atingida.',
          limit: capability.limit,
          consumed: activeConnections,
        });
      }
      const branch = await tx.branch.findUnique({
        where: {
          tenantId_id: { tenantId: input.tenantId, id: input.branchId },
        },
        select: { id: true },
      });
      if (!branch) {
        throw new BadRequestException('Filial nao encontrada no tenant.');
      }
      // A loja do parceiro nao pode nascer reivindicada por duas conexoes
      // vivas: e o merchantId, e nao o publicId, que decide de quem e o
      // evento na URL unica do app.
      await this.assertMerchantClaimAvailableWithin(tx, {
        tenantId: input.tenantId,
        provider: input.provider,
        connectionId: null,
        config,
      });
      const brandId = await this.ownBrandId(
        tx,
        input.tenantId,
        input.branchId,
        input.provider,
        input.brandId,
      );
      const secretRef = managed?.secret
        ? (
            await this.registerSecret({
              tenantId: input.tenantId,
              branchId: input.branchId,
              provider: input.provider,
              secret: managed.secret,
              actorId: input.createdBy,
              via: 'environment-import',
            })
          ).secretRef
        : input.secretRef;
      const connection = await tx.integrationConnection.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: input.provider,
          adapterVersion: adapter.contractVersion,
          brandId,
          displayName: name,
          mode,
          status: IntegrationConnectionStatus.DRAFT,
          externalAccountRef,
          secretRef,
          config,
          createdBy: input.createdBy,
        },
        select: {
          publicId: true,
          provider: true,
          adapterVersion: true,
          brandId: true,
          displayName: true,
          mode: true,
          status: true,
          createdAt: true,
        },
      });
      return {
        connection,
        config: (config ?? null) as Prisma.JsonValue,
        hasSecret: Boolean(secretRef),
      };
    });
    return {
      ...created.connection,
      // Rascunho recem-criado: nunca sondado, nunca confirmado.
      ...ifoodMerchantProbeDto({ provider: created.connection.provider }),
      config: publicConnectionConfig(created.config),
      hasSecret: created.hasSecret,
      adapterMode: adapter.mode,
      adapterContractVersion: adapter.contractVersion,
    };
  }

  async update(
    tenantId: string,
    branchId: string,
    publicId: string,
    input: {
      displayName?: string;
      externalAccountRef?: string | null;
      secretRef?: string | null;
      config?: Prisma.InputJsonValue;
      status?: 'DRAFT' | 'PAUSED' | 'DISCONNECTED';
      actorId?: string;
      brandId?: string | null;
    },
  ) {
    const displayName = input.displayName?.trim();
    if (
      displayName !== undefined &&
      (!displayName || displayName.length > 120)
    ) {
      throw new BadRequestException('Nome da integracao invalido.');
    }
    if (
      input.status !== undefined &&
      input.status !== IntegrationConnectionStatus.DRAFT &&
      input.status !== IntegrationConnectionStatus.PAUSED &&
      input.status !== IntegrationConnectionStatus.DISCONNECTED
    ) {
      throw new BadRequestException('Status da integracao invalido.');
    }
    if (
      input.displayName === undefined &&
      input.externalAccountRef === undefined &&
      input.secretRef === undefined &&
      input.config === undefined &&
      input.status === undefined &&
      input.brandId === undefined
    ) {
      throw new BadRequestException('Nenhuma alteracao foi informada.');
    }
    const externalAccountRef = normalizeExternalAccountRef(
      input.externalAccountRef,
    );
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial:${tenantId}:integration-connections`}, 0)) IS NULL AS "locked"`,
      );
      const connection = await tx.integrationConnection.findFirst({
        where: { tenantId, branchId, publicId },
      });
      if (!connection) {
        throw new BadRequestException('Integracao nao encontrada.');
      }
      this.assertConnectionExecutionPolicy(connection);
      this.assertSecretRef(input.secretRef, {
        tenantId,
        branchId,
        provider: connection.provider,
      });
      const config =
        input.config === undefined
          ? undefined
          : normalizeProviderConfig(
              connection.provider,
              // Mescla ANTES de normalizar: a validacao do provider precisa
              // ver o config FINAL que vai para o banco, nao so o fragmento
              // editado pelo cliente.
              mergeIntegrationConnectionConfig(connection.config, input.config),
            );
      assertNoInlineSecrets(config);
      assertConnectionTransition(connection.status, input.status);
      // O PATCH e o caminho mais curto para o roubo: trocar so o merchantId
      // aponta uma conexao ja viva para a loja do vizinho sem passar por
      // nenhuma prova de posse. `config` aqui ja e o FINAL (mesclado), que e o
      // que vai para o banco.
      if (input.config !== undefined) {
        await this.assertMerchantClaimAvailableWithin(tx, {
          tenantId,
          provider: connection.provider,
          connectionId: connection.id,
          config,
        });
      }
      const brandChanges =
        input.brandId !== undefined &&
        (input.brandId || null) !== connection.brandId;
      // Loja ligada ja recebe pedido e preco daquele cardapio: trocar a marca
      // com ela viva mudaria de quem sao os pedidos que estao chegando. Voltar a
      // rascunho nao apaga isso: quem ja tem vinculo ou pedido fica onde esta.
      if (
        brandChanges &&
        (connection.status !== IntegrationConnectionStatus.DRAFT ||
          connection.lastSuccessfulSyncAt ||
          (await tx.integrationMapping.count({
            where: { tenantId, branchId, connectionId: connection.id },
          })) > 0 ||
          (await tx.channelOrderLink.count({
            where: { tenantId, branchId, connectionId: connection.id },
          })) > 0)
      ) {
        throw new ConflictException({
          code: 'INTEGRATION_BRAND_LOCKED',
          message:
            'Com o iFood ligado, a marca não muda. Desligue e ligue de novo na marca certa.',
        });
      }
      const sourceChanged = integrationSourceChanged(connection, {
        externalAccountRef,
        externalAccountRefProvided: input.externalAccountRef !== undefined,
        secretRef: input.secretRef,
        secretRefProvided: input.secretRef !== undefined,
        config,
        configProvided: input.config !== undefined,
      });

      const updated = await tx.integrationConnection.updateMany({
        where: {
          id: connection.id,
          tenantId,
          branchId,
          status: connection.status,
          updatedAt: connection.updatedAt,
        },
        data: {
          ...(brandChanges
            ? {
                brandId: await this.ownBrandId(
                  tx,
                  tenantId,
                  branchId,
                  connection.provider,
                  input.brandId,
                  publicId,
                ),
              }
            : {}),
          displayName,
          externalAccountRef,
          secretRef: input.secretRef,
          config,
          status: input.status,
          ...(input.status === IntegrationConnectionStatus.DISCONNECTED
            ? { lastErrorCode: null }
            : {}),
        },
      });
      if (updated.count !== 1) throw connectionStateChanged();
      const result = await tx.integrationConnection.findUniqueOrThrow({
        where: { id: connection.id },
        select: {
          publicId: true,
          provider: true,
          adapterVersion: true,
          executionRevision: true,
          reconciliationRevision: true,
          displayName: true,
          mode: true,
          status: true,
          externalAccountRef: true,
          lastHealthAt: true,
          lastSuccessfulSyncAt: true,
          lastErrorCode: true,
          ifoodMerchantProbe: true,
          merchantAuthorizationConfirmedAt: true,
          brandId: true,
          // Mesmo motivo do select do list(): a resposta do PATCH alimenta o
          // cache da tela (`{ ...item, ...updated }`); sem o config a comissao
          // recem-salva sumiria do estado e o aviso "sem comissao" persistiria
          // logo depois de o salvamento ser confirmado.
          config: true,
          secretRef: true,
          updatedAt: true,
        },
      });
      if (brandChanges) {
        await tx.auditLog.create({
          data: {
            tenantId,
            branchId,
            userId: input.actorId,
            action: 'integration.connection.brand_changed',
            entity: 'IntegrationConnection',
            entityId: connection.id,
            before: { brandId: connection.brandId },
            after: { brandId: result.brandId },
          },
        });
      }
      if (sourceChanged) {
        await tx.integrationExternalRecord.deleteMany({
          where: {
            connectionId: connection.id,
            committedAt: null,
            executionRevision: { lt: result.executionRevision },
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId,
            branchId,
            userId: input.actorId,
            action: 'integration.source.revision_changed',
            entity: 'IntegrationConnection',
            entityId: connection.id,
            before: {
              executionRevision: connection.executionRevision,
              adapterVersion: connection.adapterVersion,
              status: connection.status,
            },
            after: {
              executionRevision: result.executionRevision,
              adapterVersion: result.adapterVersion,
              status: result.status,
              cursorReset: true,
              activeRunsFenced: true,
            },
            metadata: {
              externalAccountChanged:
                input.externalAccountRef !== undefined &&
                externalAccountRef !== connection.externalAccountRef,
              credentialChanged:
                input.secretRef !== undefined &&
                input.secretRef !== connection.secretRef,
              configChanged:
                input.config !== undefined &&
                canonicalChecksum(integrationSourceConfig(config ?? null)) !==
                  canonicalChecksum(integrationSourceConfig(connection.config)),
            },
          },
        });
      }
      if (input.status !== undefined && input.status !== connection.status) {
        await tx.auditLog.create({
          data: {
            tenantId,
            branchId,
            userId: input.actorId,
            action: 'integration.connection.status_changed',
            entity: 'IntegrationConnection',
            entityId: connection.id,
            before: { status: connection.status },
            after: { status: result.status },
            metadata: {
              requestedStatus: input.status,
              requiresConnectionTest:
                result.status === IntegrationConnectionStatus.DRAFT,
            },
          },
        });
      }
      const { secretRef, ifoodMerchantProbe, ...publicResult } = result;
      return {
        ...publicResult,
        ...ifoodMerchantProbeDto({ ...publicResult, ifoodMerchantProbe }),
        config: publicConnectionConfig(result.config),
        hasSecret: Boolean(secretRef),
      };
    });
  }

  async test(tenantId: string, branchId: string, publicId: string) {
    const connection = await this.findScoped(tenantId, branchId, publicId);
    const env = (key: string) =>
      this.configService?.get<string>(key) ?? process.env[key];
    // A 99Food entra pela chave de producao PROPRIA (H-3, 16/11/2026): este
    // teste e a UNICA rota que tira uma conexao do rascunho, e sem ele a
    // conexao da 99Food nascia DRAFT e nunca vendia em producao (a sincronia,
    // o escoamento e o webhook so atendem conexao viva).
    const ninetyNineOpen = ninetyNineFoodProductionOpenFor(
      connection.provider,
      env,
    );
    if (
      env('NODE_ENV') === 'production' &&
      connection.provider !== 'ifood' &&
      !ninetyNineOpen
    )
      throw new ForbiddenException(
        'Diagnostico externo deste provider indisponivel no release.',
      );
    this.assertConnectionExecutionPolicy(connection);
    this.assertConnectionSecretScope(connection);
    await this.assertConnectionMayActivate(connection);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    // DEGRADED is live. An initial iFood failure must not activate a draft.
    // Existing live rows are preserved; their historical status is not proof
    // of application approval or a durable merchant authorization grant.
    // A 99Food de producao segue as mesmas duas guardas: falha no primeiro
    // teste fica DRAFT, e o resultado vale so para a fonte lida antes da
    // chamada.
    const provenBeforeLive = connection.provider === 'ifood' || ninetyNineOpen;
    const failureStatus = (code: string) =>
      CONNECTION_UNPROVEN_OWNERSHIP_CODES.has(code) ||
      (provenBeforeLive &&
        connection.status === IntegrationConnectionStatus.DRAFT)
        ? IntegrationConnectionStatus.DRAFT
        : IntegrationConnectionStatus.DEGRADED;
    const testedSource = provenBeforeLive
      ? {
          tenantId,
          branchId,
          status: connection.status,
          updatedAt: connection.updatedAt,
          executionRevision: connection.executionRevision,
        }
      : {};
    /*
     * O desfecho da sonda de merchants sobrevive ao `lastErrorCode` (que o
     * polling limpa e sobrescreve): e ele que a tela le como `merchantProbe`
     * e que o grant consulta para admitir a dispensa. So muda quando a sonda
     * de fato aconteceu (ver `merchantProbeFromTestOutcome`).
     */
    const probeColumns = (code: string | null, at: Date) => {
      const probe =
        connection.provider === 'ifood'
          ? merchantProbeFromTestOutcome(code)
          : undefined;
      return probe
        ? { ifoodMerchantProbe: probe, ifoodMerchantProbeAt: at }
        : {};
    };
    try {
      const health = await adapter.testConnection(this.context(connection));
      const restrictedProduction =
        connection.provider === 'ifood' &&
        (this.configService?.get<string>('NODE_ENV') ??
          process.env.NODE_ENV) === 'production';
      const productionAuthorized = restrictedProduction
        ? ((await this.productionGrants?.hasAnyGrant(connection)) ?? false)
        : true;
      await this.prisma.$transaction(async (tx) => {
        const current = await this.assertConnectionMayActivateWithin(
          tx,
          connection,
        );
        const now = new Date();
        const activated = await tx.integrationConnection.updateMany({
          where: {
            id: connection.id,
            status: current.status,
            updatedAt: current.updatedAt,
            // The health result belongs to the source read before the call.
            // Re-reading a changed credential does not validate that source.
            ...testedSource,
          },
          data: {
            status: health.ok
              ? productionAuthorized
                ? IntegrationConnectionStatus.ACTIVE
                : IntegrationConnectionStatus.DRAFT
              : failureStatus(health.code),
            lastHealthAt: now,
            lastErrorCode: health.ok ? null : health.code,
            ...probeColumns(health.ok ? null : health.code, now),
          },
        });
        if (activated.count !== 1) {
          throw connectionStateChanged();
        }
      });
      return restrictedProduction
        ? {
            ...health,
            details: {
              ...health.details,
              productionAuthorized,
              executionRevision: connection.executionRevision,
            },
          }
        : health;
    } catch (error) {
      const code = errorCode(error);
      /*
       * DEGRADED e o desfecho de INSTABILIDADE — e DEGRADED continua VIVO
       * (`LIVE_CONNECTION_STATUSES`), de proposito: uma loja que ja provou
       * quem e nao pode parar de receber pedido porque o parceiro deu 500.
       *
       * FALTA DE POSSE nao e instabilidade. Se a credencial nao declara a loja
       * escrita no config, esta conexao NUNCA pode ficar viva — deixa-la em
       * DEGRADED a manteria roteavel no webhook da URL unica, que e
       * exatamente o defeito. Volta para DRAFT: o cadastro precisa de um
       * humano antes de valer.
       */
      /*
       * RECUSA POR MODULO JA CONHECIDA (26/09/2026). Uma conexao VIVA cuja
       * ultima sonda ja tinha dado `MODULE_REFUSED` so chega a esse estado de
       * dois jeitos: pelo grant com dispensa (que a ativou) ou pelo polling
       * que a reativou depois de uma degradacao — nos dois, o parceiro ja
       * aceitou o polling da loja. Repetir o Verificar acesso da a mesma
       * recusa de modulo, e ela nao e sinal novo: nem derruba para DEGRADED
       * nem apaga o `lastErrorCode` corrente. So a sonda e a hora ficam
       * registradas. A primeira recusa de modulo numa conexao viva continua
       * seguindo a regra geral (DEGRADED, viva).
       */
      const now = new Date();
      const knownModuleRefusal =
        code === IFOOD_MERCHANT_MODULE_REFUSED &&
        connection.ifoodMerchantProbe === 'MODULE_REFUSED' &&
        isConnectionLive(connection.status);
      await this.prisma.integrationConnection.updateMany({
        where: {
          id: connection.id,
          status: {
            in: [
              IntegrationConnectionStatus.DRAFT,
              IntegrationConnectionStatus.ACTIVE,
              IntegrationConnectionStatus.DEGRADED,
            ],
          },
          updatedAt: connection.updatedAt,
          ...testedSource,
        },
        data: knownModuleRefusal
          ? { lastHealthAt: now, ...probeColumns(code, now) }
          : {
              status: failureStatus(code),
              lastHealthAt: now,
              lastErrorCode: code,
              ...probeColumns(code, now),
            },
      });
      /*
       * `IntegrationAdapterError` (e a recusa da politica de producao) e um
       * Error puro: sem esta traducao o Nest devolvia 500 "Internal server
       * error" e o painel so via o codigo depois, em `lastErrorCode`. O 502
       * com `{code, message, retryable}` e a mesma forma que a importacao e a
       * publicacao de catalogo ja usam para a recusa do parceiro — e so o
       * codigo e a frase do adapter viajam, nunca o corpo do parceiro.
       */
      if (
        error instanceof IntegrationAdapterError ||
        error instanceof IfoodProductionDenied
      ) {
        throw new BadGatewayException({
          code,
          message: error.message,
          retryable:
            error instanceof IntegrationAdapterError && error.retryable,
        });
      }
      throw error;
    }
  }

  async changeAdapterVersion(input: {
    tenantId: string;
    branchId: string;
    publicId: string;
    targetVersion: number;
    confirm: string;
    reason: string;
    actorId: string;
  }) {
    if (!Number.isSafeInteger(input.targetVersion) || input.targetVersion < 1) {
      throw new BadRequestException('Versao de adapter invalida.');
    }
    if (input.confirm !== input.publicId) {
      throw new BadRequestException(
        'Confirme o identificador da conexao antes de trocar o adapter.',
      );
    }
    const reason = normalizePrivilegedReason(input.reason, 'upgrade');
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          provider: string;
          adapterVersion: number;
          executionRevision: number;
          mode: IntegrationMode;
          status: IntegrationConnectionStatus;
        }>
      >(Prisma.sql`
        SELECT "id", "provider", "adapterVersion", "executionRevision", "mode", "status"
        FROM "IntegrationConnection"
        WHERE "tenantId" = ${input.tenantId}
          AND "branchId" = ${input.branchId}
          AND "publicId" = ${input.publicId}
        FOR UPDATE
      `);
      const connection = rows[0];
      if (!connection) {
        throw new BadRequestException('Integracao nao encontrada.');
      }
      if (connection.status === IntegrationConnectionStatus.DISCONNECTED) {
        throw new ConflictException({
          code: 'INTEGRATION_CONNECTION_TERMINAL',
          message: 'Uma conexao desconectada nao pode trocar de adapter.',
        });
      }
      if (connection.adapterVersion === input.targetVersion) {
        throw new ConflictException({
          code: 'INTEGRATION_ADAPTER_VERSION_UNCHANGED',
          message: 'A conexao ja usa a versao solicitada.',
        });
      }
      const target = this.registry.get(
        connection.provider,
        input.targetVersion,
      );
      assertAdapterMode(connection.mode, target.mode);
      const active = await tx.integrationSyncRun.count({
        where: {
          connectionId: connection.id,
          status: {
            in: ['PENDING', 'RUNNING'],
          },
        },
      });
      if (active > 0) {
        throw new ConflictException({
          code: 'INTEGRATION_ADAPTER_UPGRADE_SYNC_ACTIVE',
          message:
            'Aguarde ou encerre a sincronizacao ativa antes de trocar o adapter.',
        });
      }
      await tx.integrationConnection.update({
        where: { id: connection.id },
        data: { adapterVersion: input.targetVersion },
      });
      const updated = await tx.integrationConnection.findUniqueOrThrow({
        where: { id: connection.id },
        select: {
          publicId: true,
          provider: true,
          adapterVersion: true,
          executionRevision: true,
          reconciliationRevision: true,
          displayName: true,
          mode: true,
          status: true,
          externalAccountRef: true,
          lastHealthAt: true,
          lastSuccessfulSyncAt: true,
          lastErrorCode: true,
          updatedAt: true,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          userId: input.actorId,
          action: 'integration.adapter.version_changed',
          entity: 'IntegrationConnection',
          entityId: connection.id,
          before: {
            adapterVersion: connection.adapterVersion,
            executionRevision: connection.executionRevision,
            status: connection.status,
          },
          after: {
            adapterVersion: updated.adapterVersion,
            executionRevision: updated.executionRevision,
            status: updated.status,
            cursorReset: true,
            baselineRequired: true,
          },
          metadata: { reason },
        },
      });
      return updated;
    });
  }

  async findScoped(tenantId: string, branchId: string, publicId: string) {
    const connection = await this.prisma.integrationConnection.findFirst({
      where: { tenantId, branchId, publicId },
    });
    if (!connection)
      throw new BadRequestException('Integracao nao encontrada.');
    return connection;
  }

  private assertConnectionMayActivate(connection: {
    id: string;
    tenantId: string;
    branchId: string;
    provider: string;
  }) {
    return this.prisma.$transaction((tx) =>
      this.assertConnectionMayActivateWithin(tx, connection),
    );
  }

  private async assertConnectionMayActivateWithin(
    tx: Prisma.TransactionClient,
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
      provider: string;
    },
  ) {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial:${connection.tenantId}:integration-connections`}, 0)) IS NULL AS "locked"`,
    );
    const current = await tx.integrationConnection.findFirst({
      where: {
        id: connection.id,
        tenantId: connection.tenantId,
        branchId: connection.branchId,
      },
      // `config` entra no select por causa da posse do merchant: ativar e o
      // instante em que a conexao passa a receber evento, e e nele que a
      // reivindicacao precisa estar livre.
      select: { status: true, updatedAt: true, config: true },
    });
    if (
      !current ||
      current.status === IntegrationConnectionStatus.DISCONNECTED ||
      current.status === IntegrationConnectionStatus.PAUSED
    ) {
      throw new ConflictException({
        code: 'INTEGRATION_CONNECTION_INACTIVE',
        message:
          'Uma conexao pausada ou desconectada exige reativacao explicita.',
      });
    }
    const capability = await this.entitlements.resolveWithin(
      tx,
      connection.tenantId,
      'integrations.connections.max',
    );
    assertCapability(capability.enabled, 'integrations.connections.max');
    if (connection.provider === 'nuvem-fiscal') {
      const fiscal = await this.entitlements.resolveWithin(
        tx,
        connection.tenantId,
        'fiscal.mirror',
      );
      assertCapability(fiscal.enabled, 'fiscal.mirror');
    }
    const otherConnections = await tx.integrationConnection.count({
      where: {
        tenantId: connection.tenantId,
        id: { not: connection.id },
        status: { not: IntegrationConnectionStatus.DISCONNECTED },
      },
    });
    if (capability.limit !== null && otherConnections >= capability.limit) {
      throw new ConflictException({
        code: 'INTEGRATION_CONNECTION_QUOTA_EXCEEDED',
        message: 'A cota de conexoes de integracao foi atingida.',
        limit: capability.limit,
        consumed: otherConnections,
      });
    }
    // Terceiro portao da reivindicacao (depois de create e do PATCH): entre o
    // cadastro e a ativacao o merchant pode ter sido reivindicado por outra
    // conexao, e ficar VIVA e exatamente o que faz o evento chegar aqui.
    await this.assertMerchantClaimAvailableWithin(tx, {
      tenantId: connection.tenantId,
      provider: connection.provider,
      connectionId: connection.id,
      config: current.config,
    });
    return current;
  }

  /**
   * A LOJA DO PARCEIRO JA E DE ALGUEM? — a unica pergunta cross-tenant deste
   * arquivo (INT-IFOOD-001).
   *
   * ===== O DEFEITO QUE ELA FECHA =====
   *
   * A conexao do iFood diz de qual loja ela e por `config.merchantId`, dentro
   * de um Json sem coluna, sem indice e sem unicidade nenhuma — o unico
   * `@unique` de `IntegrationConnection` e o `publicId`. Do outro lado, a URL
   * UNICA por app entrega o evento sem `publicId` e o roteamento
   * (`IntegrationProviderWebhookService.resolveConnectionsForMerchant`) escolhe
   * a conexao VIVA que reivindica aquele merchantId, conferindo a assinatura
   * com o clientSecret de cada candidata — e o mesmo clientSecret serve todas
   * as lojas do app, que e a premissa de `ifood-application-identity.ts`.
   *
   * Somando as duas pontas: qualquer tenant com permissao de configurar
   * escrevia o merchantId do vizinho no proprio config e passava a receber os
   * pedidos dele, com nome, telefone e endereco do consumidor final — e, pelo
   * polling, chegava a drenar a fila alheia, que o iFood nao reentrega. Sem
   * ma-fe o estrago e o mesmo de menor calibre: dois cadastros do mesmo
   * merchant roteavam para quem editou por ultimo, em silencio.
   *
   * ===== POR QUE SERVICO, E NAO COLUNA COM UNICIDADE =====
   *
   * Ver a justificativa longa em `docs/` do commit; em resumo: a unicidade que
   * o defeito exige e "no maximo uma conexao VIVA por merchant", e uma
   * `@@unique` de Prisma nao e parcial — ela impediria uma loja de recadastrar
   * o proprio merchant depois de desconectar, e uma base que ja tenha
   * duplicatas (produzidas por este mesmo defeito) faria a migration FALHAR no
   * deploy, que e o pior lugar para descobrir o problema. O que a coluna
   * daria de verdade — atomicidade — este metodo obtem com um advisory lock
   * pela chave do MERCHANT, que serializa a reivindicacao ATRAVES de tenants
   * (o lock por tenant que create/update ja tomam nao serializa dois tenants
   * disputando o mesmo merchant). E o roteamento do webhook recusa o evento
   * ambiguo, o que cobre tambem as linhas que ja existiam antes desta regra.
   *
   * Ordem dos locks: SEMPRE o do tenant primeiro (quem chama ja o tomou) e o
   * do merchant depois. Uma transacao toma no maximo um de cada, na mesma
   * ordem, entao nao ha ciclo.
   */
  private async assertMerchantClaimAvailableWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      provider: string;
      /** Null na criacao: ainda nao ha linha para excluir da busca. */
      connectionId: string | null;
      config: Prisma.InputJsonValue | Prisma.JsonValue | null | undefined;
    },
  ) {
    const merchantId = readConnectionMerchantId(input.config);
    if (!merchantId) return;

    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration:merchant-claim:${input.provider}:${merchantId}`}, 0)) IS NULL AS "locked"`,
    );

    const claimed = await this.tenantContext.runWithSystemScope(
      {
        name: 'integration-merchant-claim',
        owner:
          'IntegrationConnectionsService.assertMerchantClaimAvailableWithin',
        reason:
          'Descobrir se a loja do parceiro ja pertence a uma conexao viva',
      },
      () =>
        tx.integrationConnection.findFirst({
          where: {
            provider: input.provider,
            // VIVA e a definicao do kill switch, a MESMA que o roteamento do
            // webhook usa: uma conexao DRAFT/PAUSED/DISCONNECTED nao recebe
            // evento nenhum e por isso nao reserva merchant. E o que permite
            // desconectar e recadastrar a mesma loja sem ficar preso.
            status: { in: [...LIVE_CONNECTION_STATUSES] },
            config: { path: ['merchantId'], equals: merchantId },
            ...(input.connectionId ? { id: { not: input.connectionId } } : {}),
          },
          // `tenantId` explicito: a resposta diz SE ha outro dono e se ele e
          // desta casa — nunca o nome dele nem o que ele tem.
          select: { id: true, tenantId: true },
        }),
    );
    if (!claimed) return;

    throw new ConflictException({
      code: 'INTEGRATION_MERCHANT_CLAIMED',
      message:
        claimed.tenantId === input.tenantId
          ? 'Esta loja do parceiro já está em uma conexão ativa desta conta. Desconecte a outra antes de reaproveitar o mesmo merchantId.'
          : 'Esta loja do parceiro já está vinculada a uma conexão ativa. Confirme o merchantId com o parceiro antes de cadastrá-la aqui.',
    });
  }

  assertConnectionSecretScope(connection: {
    tenantId: string;
    branchId: string;
    provider: string;
    secretRef: string | null;
  }) {
    this.assertSecretRef(connection.secretRef, {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      provider: connection.provider,
    });
  }

  assertConnectionExecutionPolicy(connection: {
    provider: string;
    adapterVersion: number;
    mode: IntegrationMode;
    config: Prisma.JsonValue | null;
  }) {
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    assertAdapterVersion(connection.adapterVersion, adapter.contractVersion);
    assertAdapterMode(connection.mode, adapter.mode);
    normalizeProviderConfig(connection.provider, connection.config);
  }

  async registerSecret(input: {
    tenantId: string;
    branchId: string;
    provider: string;
    secret: string;
    /** Quem exerceu o acesso privilegiado (user.sub); vai para a auditoria. */
    actorId?: string | null;
    via?: 'api' | 'environment-import';
  }) {
    this.registry.get(input.provider);
    if (!input.secret || input.secret.length > 65_536) {
      throw new BadRequestException('Credencial de integracao invalida.');
    }
    const branch = await this.prisma.branch.findUnique({
      where: {
        tenantId_id: { tenantId: input.tenantId, id: input.branchId },
      },
      select: { id: true },
    });
    if (!branch)
      throw new BadRequestException('Filial nao encontrada no tenant.');
    const secretRef = this.secrets.sealScoped(input.secret, {
      tenantId: input.tenantId,
      branchId: input.branchId,
      provider: input.provider,
    });
    // Acesso privilegiado a segredo deixa trilha SEMPRE (fail-closed: se a
    // auditoria falhar, a operacao falha). Nunca registra o valor nem a ref
    // selada — apenas escopo, versao da chave e porta de entrada.
    await this.audit.create({
      tenantId: input.tenantId,
      branchId: input.branchId,
      userId: input.actorId ?? null,
      action: 'secret.sealed',
      entity: 'IntegrationSecret',
      metadata: {
        provider: input.provider,
        keyVersion: this.secrets.currentKeyVersion(),
        via: input.via ?? 'api',
      },
    });
    return { secretRef };
  }

  async importEnvironmentSecret(input: {
    tenantId: string;
    branchId: string;
    provider: string;
    environmentRef: string;
    actorId?: string | null;
  }) {
    if (!/^env:ROS_INTEGRATION_[A-Z0-9_]{3,108}$/.test(input.environmentRef)) {
      throw new BadRequestException(
        'Referencia de ambiente de integracao invalida.',
      );
    }
    const secret = await this.secrets.resolve(input.environmentRef);
    // O nome da variavel de ambiente identifica O QUE foi lido sem expor nada:
    // e a trilha do acesso privilegiado de LEITURA, distinta da selagem.
    await this.audit.create({
      tenantId: input.tenantId,
      branchId: input.branchId,
      userId: input.actorId ?? null,
      action: 'secret.env_imported',
      entity: 'IntegrationSecret',
      metadata: {
        provider: input.provider,
        environmentRef: input.environmentRef,
      },
    });
    return this.registerSecret({
      ...input,
      secret,
      via: 'environment-import',
    });
  }

  context(connection: {
    id: string;
    tenantId: string;
    branchId: string;
    provider: string;
    adapterVersion: number;
    executionRevision?: number;
    mode: IntegrationMode;
    secretRef: string | null;
    config: Prisma.JsonValue | null;
    ifoodMerchantProbe?: string | null;
  }): AdapterContext {
    this.assertConnectionExecutionPolicy(connection);
    return {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      adapterVersion: connection.adapterVersion,
      executionRevision: connection.executionRevision,
      secretRef: connection.secretRef,
      ifoodMerchantProbe: connection.ifoodMerchantProbe ?? null,
      ifoodProductionExecution:
        connection.provider === 'ifood' &&
        (this.configService?.get<string>('NODE_ENV') ??
          process.env.NODE_ENV) === 'production',
      config: jsonObject(connection.config),
    };
  }

  private assertSecretRef(
    value: string | null | undefined,
    scope: { tenantId: string; branchId: string; provider: string },
  ) {
    if (value === null || value === undefined) return;
    if (!this.secrets.isScopedFor(value, scope)) {
      throw new BadRequestException({
        code: 'INTEGRATION_SECRET_SCOPE_INVALID',
        message:
          'Use uma credencial opaca emitida para este tenant, filial e provider.',
      });
    }
  }
}

export function jsonObject(
  value: Prisma.JsonValue | null,
): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/**
 * O merchantId que o config reivindica, ou null quando nao ha nenhum.
 *
 * PURO e exportado: e a mesma leitura que o adapter faz
 * (`IfoodAdapter.merchantId`) e que o roteamento do webhook consulta, e ela
 * precisa ser testavel sem banco. Trim porque " 123 " e "123" sao a MESMA
 * loja para o parceiro — sem normalizar, o espaco a mais viraria uma segunda
 * reivindicacao valida do mesmo merchant.
 */
export function readConnectionMerchantId(
  config: Prisma.InputJsonValue | Prisma.JsonValue | null | undefined,
): string | null {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return null;
  }
  const raw = (config as Record<string, unknown>).merchantId;
  if (typeof raw !== 'string') return null;
  const merchantId = raw.trim();
  return merchantId.length > 0 ? merchantId : null;
}

/**
 * Mescla o PATCH de config sobre o config existente da conexao.
 *
 * A escrita de coluna Json no Prisma SUBSTITUI o valor inteiro — sem esta
 * mescla, um cliente que envia so a chave editada (o painel de comissao manda
 * `{ commissionBps }`) apagaria merchantId/clientId, e a proxima
 * sincronizacao do iFood morreria em IFOOD_CONFIG_INVALID com a integracao
 * inteira parada. Regras:
 * - patch objeto simples: mescla RASA sobre o objeto atual; `null` explicito
 *   REMOVE a chave (unico jeito de desconfigurar sem reenviar o resto);
 * - patch nao-objeto (array/escalar/null): substitui inteiro — nao ha o que
 *   mesclar, e fingir mescla mascararia um formato errado.
 */
export function mergeIntegrationConnectionConfig(
  current: Prisma.JsonValue | null,
  patch: Prisma.InputJsonValue,
): Prisma.InputJsonValue {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return patch;
  }
  const merged: Record<string, unknown> = { ...jsonObject(current) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged as Prisma.InputJsonValue;
}

export function errorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    return String(error.code).slice(0, 120);
  }
  return 'INTEGRATION_UNEXPECTED_ERROR';
}

export function normalizeProviderConfig(
  provider: string,
  value: unknown,
): Prisma.InputJsonValue | undefined {
  if (provider !== 'nuvem-fiscal') {
    return value === undefined
      ? undefined
      : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
  }
  if (
    value !== undefined &&
    (value === null || typeof value !== 'object' || Array.isArray(value))
  ) {
    throw providerConfigError('Config Nuvem Fiscal precisa ser um objeto.');
  }
  const config =
    value === undefined
      ? {}
      : (JSON.parse(JSON.stringify(value)) as Record<string, unknown>);
  if ('references' in config) {
    throw providerConfigError(
      'Use documentIds (IDs gerados pela Nuvem Fiscal), nao referencias.',
    );
  }
  if (config.environment === 'production') {
    throw new BadRequestException({
      code: 'NUVEM_FISCAL_PRODUCTION_DISABLED',
      message:
        'Nuvem Fiscal permanece restrita ao sandbox nesta versao read-only.',
    });
  }
  if (config.environment !== undefined && config.environment !== 'sandbox') {
    throw providerConfigError('Environment Nuvem Fiscal invalido.');
  }
  if (config.clientId !== undefined) {
    if (typeof config.clientId !== 'string') {
      throw providerConfigError('clientId Nuvem Fiscal invalido.');
    }
    const clientId = config.clientId.trim();
    if (clientId.length < 3 || clientId.length > 191) {
      throw providerConfigError('clientId Nuvem Fiscal invalido.');
    }
    config.clientId = clientId;
  }
  if (config.documentIds !== undefined) {
    if (
      !Array.isArray(config.documentIds) ||
      config.documentIds.length > NUVEM_FISCAL_MAX_DOCUMENT_IDS
    ) {
      throw providerConfigError('Lista de IDs NFC-e Nuvem Fiscal invalida.');
    }
    const documentIds = config.documentIds.map((entry) => {
      if (typeof entry !== 'string') {
        throw providerConfigError('ID NFC-e Nuvem Fiscal invalido.');
      }
      const documentId = entry.trim();
      if (!documentId || documentId.length > 191) {
        throw providerConfigError('ID NFC-e Nuvem Fiscal invalido.');
      }
      return documentId;
    });
    config.documentIds = [...new Set(documentIds)];
  }
  return { ...config, environment: 'sandbox' };
}

function publicConnectionConfig(value: Prisma.JsonValue): Prisma.JsonValue {
  if (Array.isArray(value)) return value.map(publicConnectionConfig);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !/secret|password|token|api.?key/i.test(key))
      .map(([key, child]) => [key, publicConnectionConfig(child ?? null)]),
  );
}

function assertNoInlineSecrets(value: Prisma.InputJsonValue | undefined) {
  const visit = (current: unknown, key = ''): void => {
    if (
      /secret|password|token|api.?key/i.test(key) &&
      typeof current === 'string' &&
      current.length > 0
    ) {
      throw new BadRequestException(
        'Segredos nao podem ser persistidos no config da integracao; use secretRef.',
      );
    }
    if (Array.isArray(current)) current.forEach((item) => visit(item, key));
    else if (current && typeof current === 'object') {
      Object.entries(current).forEach(([childKey, child]) =>
        visit(child, childKey),
      );
    }
  };
  visit(value);
}

function integrationMode(mode: 'SHADOW_READ_ONLY' | 'READ_ONLY') {
  return mode === 'READ_ONLY'
    ? IntegrationMode.READ_ONLY
    : IntegrationMode.SHADOW_READ_ONLY;
}

function assertAdapterMode(
  mode: IntegrationMode,
  adapterMode: 'SHADOW_READ_ONLY' | 'READ_ONLY',
) {
  const expected = integrationMode(adapterMode);
  if (mode !== expected) {
    throw new BadRequestException({
      code: 'INTEGRATION_MODE_NOT_ALLOWED',
      message: `O provider exige o modo ${adapterMode}.`,
      expectedMode: adapterMode,
    });
  }
}

function assertAdapterVersion(stored: number, current: number) {
  if (stored !== current) {
    throw new ConflictException({
      code: 'INTEGRATION_ADAPTER_VERSION_MISMATCH',
      message:
        'A conexao exige migracao explicita antes de executar esta versao do adapter.',
      storedVersion: stored,
      currentVersion: current,
    });
  }
}

function integrationSourceChanged(
  current: {
    externalAccountRef: string | null;
    secretRef: string | null;
    config: Prisma.JsonValue | null;
  },
  next: {
    externalAccountRef: string | null | undefined;
    externalAccountRefProvided: boolean;
    secretRef: string | null | undefined;
    secretRefProvided: boolean;
    config: Prisma.InputJsonValue | undefined;
    configProvided: boolean;
  },
) {
  return (
    (next.externalAccountRefProvided &&
      next.externalAccountRef !== current.externalAccountRef) ||
    (next.secretRefProvided && next.secretRef !== current.secretRef) ||
    (next.configProvided &&
      canonicalChecksum(integrationSourceConfig(next.config ?? null)) !==
        canonicalChecksum(integrationSourceConfig(current.config)))
  );
}

/**
 * Chaves OPERACIONAIS do config: ligam efeito local, nao mudam a IDENTIDADE da
 * fonte. Exportada porque o espelho SQL (funcao integration_source_config) tem
 * que ser provado igual a ela — os dois se afastando em silencio derrubaria
 * conexao para DRAFT por fora do JS.
 */
export const OPERATIONAL_INTEGRATION_CONFIG_KEYS = new Set([
  'syncPageSize',
  'syncMaxPages',
  'syncMaxItems',
  'syncMaxWallClockMs',
  'syncPullTimeoutMs',
  'syncLeaseMs',
  'webhookSecretRef',
  'webhookSignatureVersion',
  'webhookSecretScopeVersion',
  // Taxas estimadas do canal (basis points inteiros). Sao parametros
  // FINANCEIROS, congelados por pedido na materializacao — nao mudam NADA do
  // que a fonte devolve. Fora do fingerprint para que salvar uma taxa (a acao
  // que o relatorio de canais manda o dono fazer) nao conte como troca de
  // fonte: contar derrubaria a conexao para DRAFT, apagaria espelhos nao
  // commitados e resetaria cursores. O espelho SQL desta lista vive na
  // funcao integration_source_config (migration
  // 20260731130000_channel_logistics_and_finance_v2) — mudar aqui exige
  // migration nova la.
  //
  // `commissionBps` = comissao quando O RESTAURANTE entrega;
  // `commissionBpsIfoodDelivery` = comissao quando o IFOOD entrega;
  // `paymentFeeBps` = taxa de pagamento online (so em pedido prepago).
  'commissionBps',
  'commissionBpsIfoodDelivery',
  'paymentFeeBps',
  // Aceite AUTOMATICO de pedidos do canal (onda 2). Chave OPERACIONAL: liga
  // um efeito local (confirmar sozinho o pedido materializado) e nao muda
  // NADA do que a fonte devolve. Se entrasse no fingerprint, ligar o toggle
  // — a acao mais comum do painel da conexao — derrubaria a conexao para
  // DRAFT e resetaria cursores. Espelho SQL: migration
  // 20260731210000_merchant_wave2 (os dois mudam juntos).
  'autoAcceptOrders',
  // Widget oficial do parceiro (onda 3): a URL configurada no Portal do
  // Desenvolvedor que a tela embute num iframe. E EXIBICAO — nao muda nada do
  // que a fonte devolve. Se entrasse no fingerprint, colar a URL pelo painel
  // derrubaria a conexao para DRAFT, apagaria espelhos nao commitados e
  // resetaria cursores por causa de um campo de tela. Espelho SQL: migration
  // 20260801090000_reviews_and_shipping (os dois mudam juntos).
  'widgetUrl',
]);

export function integrationSourceConfig(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([key]) => !OPERATIONAL_INTEGRATION_CONFIG_KEYS.has(key),
    ),
  );
}

function normalizeExternalAccountRef(value: string | null | undefined) {
  if (value === undefined || value === null) return value;
  const normalized = value.trim();
  if (!normalized || normalized.length > 191) {
    throw new BadRequestException('Referencia externa da integracao invalida.');
  }
  return normalized;
}

function normalizePrivilegedReason(value: string, operation: string) {
  const reason = value.trim();
  if (reason.length < 12 || reason.length > 500) {
    throw new BadRequestException(
      `Informe uma justificativa de ${operation} entre 12 e 500 caracteres.`,
    );
  }
  return reason;
}

function providerConfigError(message: string) {
  return new BadRequestException({
    code: 'INTEGRATION_PROVIDER_CONFIG_INVALID',
    message,
  });
}

function connectionStateChanged() {
  return new ConflictException({
    code: 'INTEGRATION_CONNECTION_STATE_CHANGED',
    message:
      'A conexao mudou durante o teste; o resultado nao foi aplicado automaticamente.',
  });
}

function assertConnectionTransition(
  current: IntegrationConnectionStatus,
  requested: IntegrationConnectionStatus | undefined,
) {
  if (current === IntegrationConnectionStatus.DISCONNECTED) {
    throw new ConflictException({
      code: 'INTEGRATION_CONNECTION_TERMINAL',
      message: 'Uma conexao desconectada e terminal e nao pode ser alterada.',
    });
  }
  if (requested === undefined) return;
  if (
    requested === IntegrationConnectionStatus.DRAFT &&
    current === IntegrationConnectionStatus.PAUSED
  ) {
    return;
  }
  if (
    requested !== IntegrationConnectionStatus.PAUSED &&
    requested !== IntegrationConnectionStatus.DISCONNECTED
  ) {
    throw new ConflictException({
      code: 'INTEGRATION_CONNECTION_TRANSITION_INVALID',
      message: `Transicao invalida: ${current} -> ${requested}.`,
    });
  }
}

function assertCapability(enabled: boolean, capability: string) {
  if (!enabled) {
    throw new ForbiddenException({
      code: 'COMMERCIAL_CAPABILITY_DISABLED',
      message: `Capability contratual indisponivel: ${capability}.`,
      capability,
    });
  }
}
