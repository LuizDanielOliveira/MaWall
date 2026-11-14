import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ninetyNineFoodProductionOpen } from './ninetynine-food-production';
import { NINETYNINE_FOOD_PROVIDER } from './adapters/ninetynine-food.protocol';
import { ConfigService } from '@nestjs/config';
import {
  IntegrationSyncRunStatus,
  Prisma,
  type IntegrationConnection,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import {
  resolveIfoodConnectionIdentity,
  type IfoodConnectionIdentitySource,
} from './ifood-connection-identity';
import {
  IFOOD_GRANT_MAX_DAYS,
  ifoodGrantRowState,
  ifoodGrantSourceMismatch,
  type IfoodGrantRowState,
} from './ifood-production-grant-expiry';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import type {
  AdapterContext,
  HttpRequest,
} from './contracts/integration-adapter';
import {
  IFOOD_PRODUCTION_MODULES,
  ifoodProductionModule,
  ifoodRequestModule,
  type IfoodProductionModule,
  ifoodCredentialFingerprint,
  ifoodModuleCredentialFingerprint,
  IfoodProductionDenied,
  type IfoodCredentials,
  type IfoodProductionAuthorization,
} from './ifood-production-policy';
import {
  IFOOD_MANAGEMENT_PROBE_REQUIRED,
  IFOOD_MERCHANT_NOT_AUTHORIZED,
  IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE,
  IFOOD_MERCHANT_WAIVER_REQUIRED,
  ifoodMerchantModuleRefused,
  ifoodMerchantProbeDto,
  ifoodRenewalKeepsWaiver,
  normalizeMerchantProbeWaiver,
  type MerchantProbeWaiverInput,
} from './ifood-merchant-probe';

export interface IssueIfoodProductionGrant {
  /** Omitted by older clients means Orders/Events only. */
  module?: IfoodProductionModule;
  tenantId: string;
  branchId: string;
  publicId: string;
  actorId: string;
  expectedExecutionRevision: number;
  clientId: string;
  merchantId: string;
  expiresAt: string;
  applicationApprovalEvidence: string;
  merchantAuthorizationEvidence: string;
  reason: string;
  /**
   * Dispensa da sonda de merchants. So e aceita quando o Verificar acesso da
   * conexao respondeu IFOOD_MERCHANT_MODULE_REFUSED (o app nao tem o modulo
   * Merchant) — no rascunho ou na conexao viva; fora desse estado a rota
   * recusa com IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE. Ver ifood-merchant-probe.ts.
   */
  merchantProbeWaiver?: MerchantProbeWaiverInput | null;
}

/** O que "Renovar todas desta conta" recebe; o resto vem do grant vivo. */
export interface RenewAllIfoodProductionGrants {
  tenantId: string;
  actorId: string;
  expiresAt: string;
  reason: string;
  /**
   * O diagnostico que a rota unitaria repete antes de `issue()`. Mora no
   * controller porque `IntegrationConnectionsService` ja depende deste servico.
   */
  probe(connection: {
    branchId: string;
    publicId: string;
    executionRevision: number;
  }): Promise<unknown>;
  /** So os testes encurtam; a rota nao deixa o corpo escolher. */
  budgetMs?: number;
}

/**
 * Por que uma linha fica de fora, sem nem repetir o diagnostico. Os estados de
 * `ifoodGrantRowState` que nao sao vivos, o que `issue()` recusaria, a validade
 * que nao avanca e o que nao coube no orcamento do lote: a copia de cada codigo
 * mora em `renewAll.reasons`, nos dois idiomas.
 */
export type IfoodRenewalSkipCode =
  | 'NO_LIVE_GRANT'
  | 'IDENTITY_UNREADABLE'
  | 'IDENTITY_CHANGED'
  | 'GRANT_EXPIRED'
  | 'CONNECTION_CLOSED'
  | 'CONNECTION_DRAFT'
  | 'EVIDENCE_INVALID'
  | 'IFOOD_MERCHANT_NOT_AUTHORIZED'
  | 'IFOOD_MERCHANT_WAIVER_REQUIRED'
  | 'IFOOD_PRODUCTION_MANAGEMENT_PROBE_REQUIRED'
  | 'WOULD_SHORTEN_EXPIRY'
  | 'ALREADY_AT_EXPIRY'
  | 'TIME_BUDGET_EXHAUSTED';

/** Uma linha da conta: loja e modulo, com o nome da marca que a tela mostra. */
type IfoodRenewalLineIdentity = {
  branchId: string;
  branchName: string | null;
  publicId: string;
  displayName: string;
  brandName: string | null;
  mainStore: boolean;
  module: IfoodProductionModule;
  grantId: string | null;
};

/** `code` nulo: a linha vai renovar. */
export type IfoodRenewalPlanLine = IfoodRenewalLineIdentity & {
  expiresAt: string | null;
  code: IfoodRenewalSkipCode | null;
};

export type IfoodRenewalResultLine = IfoodRenewalLineIdentity &
  (
    | { outcome: 'RENEWED'; expiresAt: string; code: null }
    | { outcome: 'SKIPPED'; expiresAt: null; code: IfoodRenewalSkipCode }
    | { outcome: 'FAILED'; expiresAt: null; code: string }
  );

/**
 * O teto da transacao de uma linha: o mesmo do kernel que abre a da renovacao
 * unitaria (`DEFAULT_KERNEL_TRANSACTION_TIMEOUT_MS`). Ela tambem espera o iFood.
 */
const RENEWAL_LINE_TRANSACTION_TIMEOUT_MS = 30_000;
/**
 * O ORCAMENTO DO LOTE. As lojas passam em serie e o painel desiste aos 60 s:
 * sem teto no servidor, uma conta grande ou um iFood lento perderia o resultado
 * por linha inteiro, com as renovacoes ja gravadas. Aos 45 s nenhuma sonda nova
 * comeca e a que esta no ar e abandonada. Depois da sonda sobra so o banco, com
 * a margem abaixo: 45 + 2 de espera por conexao + 8 de banco = 55 s no pior caso.
 */
const RENEWAL_BATCH_BUDGET_MS = 45_000;
const RENEWAL_LINE_MAX_WAIT_MS = 2_000;
const RENEWAL_LINE_DATABASE_MARGIN_MS = 8_000;
/** `test()` viu a conexao mudar durante a sonda, em geral o proprio polling. */
const CONNECTION_STATE_CHANGED = 'INTEGRATION_CONNECTION_STATE_CHANGED';
/** O run que nunca seria pego e foi encerrado por um grant novo de Pedidos. */
export const IFOOD_SYNC_RUN_SUPERSEDED_BY_GRANT =
  'IFOOD_SYNC_RUN_SUPERSEDED_BY_GRANT';

/** Acabou o orcamento do lote: a linha desfaz o que fez e volta como pulada. */
class IfoodRenewalBudgetExhausted extends Error {}

/** O grant vivo com a dispensa, como o quadro do console mostra. */
function merchantProbeWaiverView(grant: {
  merchantProbeWaiverReason: string | null;
  merchantProbeWaiverAt: Date | null;
}) {
  return grant.merchantProbeWaiverReason && grant.merchantProbeWaiverAt
    ? {
        reason: grant.merchantProbeWaiverReason,
        grantedAt: grant.merchantProbeWaiverAt.toISOString(),
      }
    : null;
}

/** Evidencia e motivo que `issue()` aceita. */
function isGrantText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length >= 12 &&
    value.length <= 2000
  );
}

/** Validade que `issue()` aceita: futura e a no maximo 30 dias de agora. */
function isGrantExpiry(expiresAt: Date, now: Date) {
  return (
    Number.isFinite(expiresAt.getTime()) &&
    expiresAt > now &&
    expiresAt.getTime() <= now.getTime() + IFOOD_GRANT_MAX_DAYS * 86400000
  );
}

/**
 * A previsao da linha: renova, ou fica de fora por que motivo. So o que `issue()`
 * recusaria (ou faria virar outra coisa) entra aqui; `issue()` continua decidindo
 * sobre a linha travada, e o que mudar no meio do caminho volta como falha.
 *
 * Duas recusas sao mais duras que as da renovacao unitaria, de proposito: sem
 * grant vivo a unitaria EMITE, e a acao em lote nunca emite; e no DRAFT a unitaria
 * ativa a conexao, o que aqui seria um ato do dono sem ele olhar para a loja.
 */
function ifoodRenewalSkipCode(input: {
  state: IfoodGrantRowState;
  module: IfoodProductionModule;
  connection: {
    status: string;
    lastErrorCode?: string | null;
    ifoodMerchantProbe?: string | null;
  };
  grant: {
    applicationApprovalEvidence: string;
    merchantAuthorizationEvidence: string;
    merchantProbeWaiverAt?: Date | null;
  } | null;
}): IfoodRenewalSkipCode | null {
  const { state, module, connection, grant } = input;
  if (state === 'BLOCKED') return 'IDENTITY_UNREADABLE';
  if (state === 'STALE') return 'IDENTITY_CHANGED';
  if (state === 'EXPIRED') return 'GRANT_EXPIRED';
  if (state === 'NONE' || !grant) return 'NO_LIVE_GRANT';
  if (['PAUSED', 'DISCONNECTED'].includes(connection.status))
    return 'CONNECTION_CLOSED';
  if (connection.status === 'DRAFT') return 'CONNECTION_DRAFT';
  // O polling ouviu do iFood que a loja nao autorizou o app (403 nos eventos).
  // O lote repetiria "a loja autorizou" sem ninguem olhar: quem renova assim e o
  // dono, pela linha da loja, escrevendo a evidencia de novo.
  if (connection.lastErrorCode === IFOOD_MERCHANT_NOT_AUTHORIZED)
    return IFOOD_MERCHANT_NOT_AUTHORIZED;
  if (
    !isGrantText(grant.applicationApprovalEvidence) ||
    !isGrantText(grant.merchantAuthorizationEvidence)
  )
    return 'EVIDENCE_INVALID';
  if (ifoodMerchantModuleRefused(connection)) {
    if (module !== 'ORDERS') return IFOOD_MANAGEMENT_PROBE_REQUIRED;
    if (!ifoodRenewalKeepsWaiver(connection.status, grant))
      return IFOOD_MERCHANT_WAIVER_REQUIRED;
  }
  return null;
}

/**
 * Renovar so pode alongar. Data menor encurtaria uma autorizacao de 20 dias para
 * 1 sem ninguem pedir isso a esta loja. Data igual nao tem o que fazer, e e o que
 * faz o clique de novo andar depois do orcamento: quem ja renovou nao gasta
 * sonda, e a rodada chega nas lojas que ficaram para tras.
 */
function ifoodRenewalExpirySkip(
  current: Date,
  next: Date,
): IfoodRenewalSkipCode | null {
  if (next.getTime() < current.getTime()) return 'WOULD_SHORTEN_EXPIRY';
  return next.getTime() === current.getTime() ? 'ALREADY_AT_EXPIRY' : null;
}

/**
 * Espera a sonda ate o fim do orcamento. Quem perde a corrida continua no ar ate
 * o prazo do proprio HTTP, mas a transacao da linha ja foi desfeita: o que ela
 * tentar gravar depois e recusado pelo banco, e a recusa morre aqui.
 */
async function beforeDeadline<T>(work: Promise<T>, deadline: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new IfoodRenewalBudgetExhausted()),
      Math.max(0, deadline - Date.now()),
    );
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GRANT NOVO NAO PODE PRENDER A LOJA (04/11/2026).
 *
 * Em producao, `claimNextRun` so pega o run criado depois do grant
 * (`grantedAt <= createdAt`, em `integration-sync.service.ts`). Um run ativo
 * mais velho que um grant novo nunca mais e pego, e enquanto ele existir nada
 * nasce no lugar: `IntegrationSyncRun_one_active_per_connection_key` proibe, e o
 * agendador nem tenta. A loja para de ler para sempre, sem erro e sem falha para
 * contar. Encerrar aqui, na transacao do grant, faz o proximo ciclo criar um run
 * que o grant cobre. O encerramento e o do esgotamento de tentativas do proprio
 * sync: registro nao efetivado sai, e sem lease o worker que ainda esteja com ele
 * recebe INTEGRATION_SYNC_FENCED na proxima escrita.
 */
async function closeSyncRunsOlderThanGrant(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string; connectionId: string },
  grantedAt: Date,
  now: Date,
) {
  const active = {
    in: [IntegrationSyncRunStatus.PENDING, IntegrationSyncRunStatus.RUNNING],
  };
  const runs = await tx.integrationSyncRun.findMany({
    // Literais (nao spread): a catraca de escopo de tenant le o texto.
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      status: active,
      createdAt: { lt: grantedAt },
    },
    select: { id: true },
  });
  if (runs.length === 0) return 0;
  const ids = runs.map((run) => run.id);
  await tx.integrationSyncRun.updateMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      id: { in: ids },
      status: active,
    },
    data: {
      status: IntegrationSyncRunStatus.FAILED,
      errorCode: IFOOD_SYNC_RUN_SUPERSEDED_BY_GRANT,
      errorMessage:
        'Um grant novo de Pedidos substituiu o que autorizava esta execucao.',
      finishedAt: now,
      leaseToken: null,
      leaseUntil: null,
    },
  });
  await tx.integrationExternalRecord.deleteMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      syncRunId: { in: ids },
      committedAt: null,
    },
  });
  return ids.length;
}

/**
 * O codigo que a linha que falhou mostra. Nunca a mensagem da excecao, que pode
 * carregar o corpo do parceiro: so o codigo de quem recusou, ou a classe da recusa.
 */
function ifoodRenewalFailureCode(error: unknown): string {
  if (error instanceof IfoodProductionDenied) return error.code;
  if (!(error instanceof HttpException)) return 'IFOOD_RENEWAL_FAILED';
  const response = error.getResponse();
  if (typeof response === 'object' && response !== null) {
    const { code } = response as { code?: unknown };
    if (typeof code === 'string' && code) return code.slice(0, 120);
  }
  const status = error.getStatus();
  if (status === 409) return 'IFOOD_RENEWAL_CONFLICT';
  return status < 500 ? 'IFOOD_RENEWAL_REFUSED' : 'IFOOD_RENEWAL_FAILED';
}

@Injectable()
export class IfoodProductionGrantsService implements IfoodProductionAuthorization {
  private readonly logger = new Logger(IfoodProductionGrantsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
    private readonly audit: AuditLogService,
  ) {}

  /**
   * A identidade efetiva da conexao — a MESMA funcao que o motor de alertas
   * usa para dizer que o grant nao vale mais (`ifood-connection-identity.ts`).
   */
  private async identity(
    connection: IfoodConnectionIdentitySource,
    module: IfoodProductionModule = 'ORDERS',
  ) {
    const identity = await resolveIfoodConnectionIdentity(
      connection,
      this.secrets,
      this.grantKey(),
    );
    return {
      ...identity,
      credentialFingerprint: ifoodModuleCredentialFingerprint(
        identity.credentialFingerprint,
        this.grantKey(),
        module,
      ),
    };
  }

  private grantKey() {
    return this.config.get<string>('IFOOD_PRODUCTION_GRANT_KEY', '');
  }

  private fingerprint(
    credentials: IfoodCredentials,
    module: IfoodProductionModule = 'ORDERS',
  ) {
    return ifoodModuleCredentialFingerprint(
      ifoodCredentialFingerprint(credentials, this.grantKey()),
      this.grantKey(),
      module,
    );
  }

  async hasAnyGrant(
    connection: IfoodConnectionIdentitySource &
      Pick<
        IntegrationConnection,
        'id' | 'adapterVersion' | 'executionRevision'
      >,
  ) {
    for (const module of IFOOD_PRODUCTION_MODULES) {
      if (await this.hasGrant(connection, undefined, module)) return true;
    }
    return false;
  }

  async hasGrant(
    connection: Pick<
      IntegrationConnection,
      | 'id'
      | 'tenantId'
      | 'branchId'
      | 'provider'
      | 'secretRef'
      | 'config'
      | 'adapterVersion'
      | 'executionRevision'
    >,
    workCreatedAt?: Date,
    module: IfoodProductionModule = 'ORDERS',
  ): Promise<boolean> {
    try {
      const identity = await this.identity(connection, module);
      return Boolean(
        await this.prisma.integrationProductionGrant.findFirst({
          where: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            provider: 'ifood',
            module,
            adapterVersion: connection.adapterVersion,
            executionRevision: connection.executionRevision,
            ...identity,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            ...(workCreatedAt ? { grantedAt: { lte: workCreatedAt } } : {}),
          },
          select: { id: true },
        }),
      );
    } catch {
      return false;
    }
  }

  async assertRequest(
    context: AdapterContext,
    credentials: IfoodCredentials,
    request: HttpRequest,
  ) {
    if (this.config.get<string>('NODE_ENV') !== 'production') return;
    const diagnostic = context.ifoodConnectionTest === true;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        id: context.connectionId,
        tenantId: context.tenantId,
        branchId: context.branchId,
        provider: 'ifood',
      },
    });
    if (
      !connection ||
      connection.executionRevision !== context.executionRevision ||
      connection.adapterVersion !== context.adapterVersion ||
      ['PAUSED', 'DISCONNECTED'].includes(connection.status)
    ) {
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_CHANGED');
    }
    const currentConfig = (connection.config ?? {}) as Record<string, unknown>;
    const merchantId =
      typeof currentConfig.merchantId === 'string'
        ? currentConfig.merchantId.trim()
        : '';
    if (merchantId !== context.config.merchantId)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISMATCH');
    const requestedModule = ifoodRequestModule(request, merchantId, diagnostic);
    // Diagnostic token + merchant listing does not need a grant or production key.
    if (diagnostic) {
      if (connection.secretRef !== context.secretRef)
        throw new IfoodProductionDenied('IFOOD_PRODUCTION_SOURCE_CHANGED');
      return;
    }
    const capabilities = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    const enabledModules = IFOOD_PRODUCTION_MODULES.filter((module) =>
      module === 'ORDERS'
        ? capabilities.IFOOD_ORDERS_ENABLED
        : capabilities.IFOOD_MANAGEMENT_ENABLED,
    );
    if (
      !['ACTIVE', 'DEGRADED'].includes(connection.status) ||
      (requestedModule === 'AUTH'
        ? enabledModules.length === 0
        : !enabledModules.includes(requestedModule))
    ) {
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_DISABLED');
    }
    const identity = await this.identity(connection);
    if (identity.credentialFingerprint !== this.fingerprint(credentials))
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_CREDENTIAL_CHANGED');
    const grant = await this.prisma.integrationProductionGrant.findFirst({
      where: {
        tenantId: context.tenantId,
        branchId: context.branchId,
        connectionId: connection.id,
        provider: 'ifood',
        module:
          requestedModule === 'AUTH' ? { in: enabledModules } : requestedModule,
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        clientId: identity.clientId,
        merchantId: identity.merchantId,
        ...(requestedModule === 'AUTH'
          ? {
              OR: enabledModules.map((module) => ({
                module,
                credentialFingerprint: this.fingerprint(credentials, module),
              })),
            }
          : {
              credentialFingerprint: this.fingerprint(
                credentials,
                requestedModule,
              ),
            }),
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, grantedAt: true },
    });
    if (!grant)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED');
    if (
      new URL(request.url).pathname === '/events/v1.0/events/acknowledgment'
    ) {
      let ids: string[] = [];
      try {
        const body: unknown = JSON.parse(request.body ?? 'null');
        if (Array.isArray(body))
          ids = body.map((item: unknown) =>
            item &&
            typeof item === 'object' &&
            'id' in item &&
            typeof item.id === 'string'
              ? item.id
              : '',
          );
      } catch {
        /* denied below */
      }
      if (!ids.length || ids.some((id) => !id))
        throw new IfoodProductionDenied('IFOOD_PRODUCTION_ACK_UNPROVEN');
      const receipts = await this.prisma.providerCommandJournal.findMany({
        where: {
          tenantId: context.tenantId,
          branchId: context.branchId,
          connectionId: connection.id,
          merchantRef: merchantId,
          executionRevision: connection.executionRevision,
          type: 'ACKNOWLEDGE_EVENTS',
          status: { in: ['PENDING', 'IN_FLIGHT'] },
          payload: { path: ['productionGrantId'], equals: grant.id },
        },
        select: { payload: true },
      });
      const proven = new Set(
        receipts.flatMap(({ payload }) => {
          const events =
            payload && typeof payload === 'object' && !Array.isArray(payload)
              ? payload.eventIds
              : null;
          return Array.isArray(events)
            ? events.filter((id): id is string => typeof id === 'string')
            : [];
        }),
      );
      if (ids.some((id) => !proven.has(id)))
        throw new IfoodProductionDenied('IFOOD_PRODUCTION_ACK_UNPROVEN');
    }
    if (request.method === 'POST') {
      const path = new URL(request.url).pathname;
      let orderId = /^\/order\/v1\.0\/orders\/([^/]+)\//.exec(path)?.[1];
      const disputeId = /^\/order\/v1\.0\/disputes\/([^/]+)\//.exec(path)?.[1];
      if (disputeId) {
        const dispute = await this.prisma.channelOrderDispute.findFirst({
          where: {
            tenantId: context.tenantId,
            branchId: context.branchId,
            connectionId: connection.id,
            disputeId: decodeURIComponent(disputeId),
            createdAt: { gte: grant.grantedAt },
          },
          select: { externalId: true },
        });
        if (!dispute)
          throw new IfoodProductionDenied(
            'IFOOD_PRODUCTION_ORDER_SOURCE_UNVERIFIED',
          );
        orderId = encodeURIComponent(dispute.externalId);
      }
      if (orderId) {
        const source = await this.prisma.integrationExternalRecord.findFirst({
          where: {
            tenantId: context.tenantId,
            branchId: context.branchId,
            connectionId: connection.id,
            entityType: 'ORDER',
            externalId: decodeURIComponent(orderId),
            adapterVersion: connection.adapterVersion,
            executionRevision: connection.executionRevision,
            committedAt: { not: null },
            ingestedAt: { gte: grant.grantedAt },
          },
          select: { id: true },
        });
        if (!source)
          throw new IfoodProductionDenied(
            'IFOOD_PRODUCTION_ORDER_SOURCE_UNVERIFIED',
          );
      }
    }
  }

  async mayProcessOrder(input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    externalId: string;
    merchantRef?: string;
  }): Promise<boolean> {
    if (this.config.get<string>('NODE_ENV') !== 'production') return true;
    // 99Food com a chave propria de producao: o pedido dela nao passa pela
    // concessao do iFood (que nao existe para ela).
    if (
      ninetyNineFoodProductionOpen(
        (key) => this.config.get<string>(key) ?? process.env[key],
      ) &&
      (await this.prisma.integrationConnection.count({
        where: {
          id: input.connectionId,
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: NINETYNINE_FOOD_PROVIDER,
          status: { in: ['ACTIVE', 'DEGRADED'] },
        },
      })) === 1
    )
      return true;
    if (
      !resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
        .IFOOD_ORDERS_ENABLED
    )
      return false;
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        id: input.connectionId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        provider: 'ifood',
        status: { in: ['ACTIVE', 'DEGRADED'] },
      },
    });
    if (!connection || !(await this.hasGrant(connection))) return false;
    if (
      input.merchantRef &&
      input.merchantRef !==
        (connection.config as Record<string, unknown>)?.merchantId
    )
      return false;
    const grant = await this.prisma.integrationProductionGrant.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        connectionId: connection.id,
        module: 'ORDERS',
        executionRevision: connection.executionRevision,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { grantedAt: true },
    });
    if (!grant) return false;
    return Boolean(
      await this.prisma.integrationExternalRecord.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          entityType: 'ORDER',
          externalId: input.externalId,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          committedAt: { not: null },
          ingestedAt: { gte: grant.grantedAt },
        },
        select: { id: true },
      }),
    );
  }

  async acknowledgementGrantId(
    connection: IntegrationConnection,
    workCreatedAt: Date,
  ) {
    const identity = await this.identity(connection);
    const grant = await this.prisma.integrationProductionGrant.findFirst({
      where: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        provider: 'ifood',
        module: 'ORDERS',
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        ...identity,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        grantedAt: { lte: workCreatedAt },
      },
      select: { id: true },
    });
    if (!grant)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED');
    return grant.id;
  }

  /**
   * O quadro do console da plataforma: cada conexao iFood da conta, a
   * identidade EFETIVA que o grant precisa repetir (aplicativo da credencial
   * selada e loja), e o grant vivo mais recente com o veredito de `hasGrant`.
   *
   * Existe porque emitir, renovar e revogar so tinham rota. O grant vale no
   * maximo 30 dias e, vencido, o polling para e a loja fica offline no iFood;
   * sem este quadro nao havia como ver a validade antes de vencer. So leitura:
   * nenhuma chamada ao iFood e nenhum segredo na resposta (o `clientId` e o
   * identificador publico do aplicativo).
   *
   * 04/11/2026: a linha diz de qual marca e a loja, e `renewalPlan` e a previa
   * de "Renovar todas desta conta" — o que a tela mostra antes de confirmar e o
   * que a rota percorre ao confirmar saem deste mesmo laco.
   */
  async overview(tenantId: string, now = new Date()) {
    const connections = await this.prisma.integrationConnection.findMany({
      where: { tenantId, provider: 'ifood' },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        publicId: true,
        displayName: true,
        provider: true,
        status: true,
        lastErrorCode: true,
        secretRef: true,
        config: true,
        adapterVersion: true,
        executionRevision: true,
        ifoodMerchantProbe: true,
        merchantAuthorizationConfirmedAt: true,
        brand: { select: { name: true } },
        branch: {
          select: { name: true, _count: { select: { brands: true } } },
        },
      },
      orderBy: [{ branchId: 'asc' }, { createdAt: 'asc' }],
    });
    const rows = [];
    const renewalPlan: IfoodRenewalPlanLine[] = [];
    for (const connection of connections) {
      // Conexao sem marca numa filial com marcas e a loja principal; filial
      // sem marca nenhuma funciona como antes e nao tem o que mostrar.
      const store = {
        branchId: connection.branchId,
        branchName: connection.branch?.name ?? null,
        publicId: connection.publicId,
        displayName: connection.displayName,
        brandName: connection.brand?.name ?? null,
        mainStore:
          !connection.brand && (connection.branch?._count?.brands ?? 0) > 0,
      };
      let identity: Awaited<ReturnType<typeof this.identity>> | null = null;
      let identityError: string | null = null;
      try {
        identity = await this.identity(connection);
      } catch (error) {
        identityError =
          error instanceof IfoodProductionDenied
            ? error.code
            : 'IFOOD_PRODUCTION_SOURCE_INVALID';
      }
      const config = (connection.config ?? {}) as Record<string, unknown>;
      const moduleGrants = [];
      for (const module of IFOOD_PRODUCTION_MODULES) {
        const moduleIdentity = identity
          ? {
              ...identity,
              credentialFingerprint: ifoodModuleCredentialFingerprint(
                identity.credentialFingerprint,
                this.grantKey(),
                module,
              ),
            }
          : null;
        const grant = await this.prisma.integrationProductionGrant.findFirst({
          where: {
            tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            provider: 'ifood',
            module,
            revokedAt: null,
          },
          orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
        });
        // As mesmas cinco comparacoes do agendador e do motor de alertas: o
        // veredito do quadro nao pode divergir do alerta que a Central mostra.
        const valid = Boolean(
          grant &&
          moduleIdentity &&
          grant.expiresAt > now &&
          ifoodGrantSourceMismatch(grant, moduleIdentity, connection).length ===
            0,
        );
        moduleGrants.push({
          module,
          grant: grant
            ? {
                id: grant.id,
                module,
                grantedAt: grant.grantedAt.toISOString(),
                expiresAt: grant.expiresAt.toISOString(),
                valid,
                expired: grant.expiresAt <= now,
                clientId: grant.clientId,
                merchantId: grant.merchantId,
                executionRevision: grant.executionRevision,
                adapterVersion: grant.adapterVersion,
                applicationApprovalEvidence: grant.applicationApprovalEvidence,
                merchantAuthorizationEvidence:
                  grant.merchantAuthorizationEvidence,
                reason: grant.reason,
                merchantProbeWaiver: merchantProbeWaiverView(grant),
              }
            : null,
        });
        // Sem grant, so Pedidos vira linha: e o modulo que faz a loja receber
        // pedido, e a loja sem ele precisa aparecer. Gestao nunca autorizada e
        // conexao encerrada nao tem o que dizer ao dono aqui.
        if (
          grant ||
          (module === 'ORDERS' &&
            !['PAUSED', 'DISCONNECTED'].includes(connection.status))
        )
          renewalPlan.push({
            ...store,
            module,
            grantId: grant?.id ?? null,
            expiresAt: grant?.expiresAt.toISOString() ?? null,
            code: ifoodRenewalSkipCode({
              state: ifoodGrantRowState({
                identityError,
                identity: moduleIdentity,
                grant,
                connection,
                now,
              }),
              module,
              connection,
              grant,
            }),
          });
      }
      const probe = ifoodMerchantProbeDto(connection);
      rows.push({
        ...store,
        status: connection.status,
        executionRevision: connection.executionRevision,
        adapterVersion: connection.adapterVersion,
        merchantProbe: probe.merchantProbe,
        merchantAuthorizationConfirmedAt:
          probe.merchantAuthorizationConfirmedAt?.toISOString() ?? null,
        merchantId:
          identity?.merchantId ??
          (typeof config.merchantId === 'string' && config.merchantId.trim()
            ? config.merchantId.trim()
            : null),
        clientId: identity?.clientId ?? null,
        identityError,
        grant:
          moduleGrants.find((entry) => entry.module === 'ORDERS')?.grant ??
          null,
        moduleGrants,
      });
    }
    return { generatedAt: now.toISOString(), connections: rows, renewalPlan };
  }

  private assertProductionEnvironment() {
    if (this.config.get<string>('NODE_ENV') !== 'production')
      throw new BadRequestException(
        'Grant produtivo exige ambiente production.',
      );
  }

  /**
   * Called only after a fresh successful, revision-fenced connection probe.
   *
   * `renewGrantId` e a renovacao que nunca emite: se aquele grant ja nao e o
   * vivo desta fonte, recusa em vez de revogar e criar. Fica fora do corpo da
   * rota unitaria (e de `IssueIfoodProductionGrant`): so `renewAllLive` o passa.
   */
  async issue(
    input: IssueIfoodProductionGrant,
    options: { renewGrantId?: string } = {},
  ) {
    let module: IfoodProductionModule;
    try {
      module = ifoodProductionModule(input.module);
    } catch {
      throw new BadRequestException('Modulo iFood invalido.');
    }
    this.assertProductionEnvironment();
    for (const field of [
      'applicationApprovalEvidence',
      'merchantAuthorizationEvidence',
      'reason',
    ] as const) {
      if (!isGrantText(input[field]))
        throw new BadRequestException(`Evidencia obrigatoria: ${field}`);
    }
    const expiresAt = new Date(input.expiresAt);
    const now = new Date();
    if (
      !Number.isSafeInteger(input.expectedExecutionRevision) ||
      !isGrantExpiry(expiresAt, now)
    )
      throw new BadRequestException(
        'Revisao e validade de ate 30 dias obrigatorias.',
      );
    let waiver: { reason: string } | null;
    try {
      waiver = normalizeMerchantProbeWaiver(input.merchantProbeWaiver);
    } catch (error) {
      throw new BadRequestException({
        code: IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<IntegrationConnection[]>(Prisma.sql`
        SELECT * FROM "IntegrationConnection" WHERE "tenantId"=${input.tenantId} AND "branchId"=${input.branchId} AND "publicId"=${input.publicId} FOR UPDATE
      `);
      const connection = rows[0];
      if (
        !connection ||
        connection.provider !== 'ifood' ||
        connection.executionRevision !== input.expectedExecutionRevision ||
        ['PAUSED', 'DISCONNECTED'].includes(connection.status)
      )
        throw new ConflictException(
          'Fonte alterada ou inativa; teste a conexao novamente.',
        );
      /*
       * ===== DISPENSA DA SONDA DE MERCHANTS (26/09/2026) =====
       *
       * O app de producao so tem Order e Events. Quando o Verificar acesso
       * respondeu IFOOD_MERCHANT_MODULE_REFUSED, a posse da loja nao pode
       * ser provada pela lista de merchants: nem no rascunho (DRAFT com esse
       * `lastErrorCode`) nem numa conexao viva cuja sonda acabou de ser
       * recusada por modulo — inclusive a linha legada (sonda nula) que a
       * rota do grant sondou pela primeira vez e que `test()` degradou. Nos
       * dois casos o grant so entra COM a dispensa: a posse passa a ser
       * atestada pela evidencia humana (`merchantAuthorizationEvidence`,
       * obrigatoria como sempre) e confirmada pela primeira leitura de
       * eventos (integration-sync). A unica excecao e a RENOVACAO de uma
       * conexao viva sob grant que JA tem a dispensa: o modulo nao voltou por
       * conta propria, e a dispensa gravada continua valendo. Fora desse
       * estado a dispensa e recusada — um grant com a sonda positiva nao
       * precisa dela, e aceitar a dispensa numa conexao que nem foi sondada
       * abriria a porta que INT-IFOOD-001 fechou.
       */
      const moduleRefused = ifoodMerchantModuleRefused(connection);
      if (module !== 'ORDERS' && (moduleRefused || waiver))
        throw new BadRequestException({
          code: IFOOD_MANAGEMENT_PROBE_REQUIRED,
          message:
            'Gestao exige a verificacao de acesso a loja; a dispensa exclusiva de Orders nao autoriza outros modulos.',
        });
      if (waiver && !moduleRefused)
        throw new BadRequestException({
          code: IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE,
          message:
            'A dispensa da sonda so vale para conexao cujo Verificar acesso respondeu IFOOD_MERCHANT_MODULE_REFUSED.',
        });
      const identity = await this.identity(connection, module);
      if (
        identity.clientId !== input.clientId ||
        identity.merchantId !== input.merchantId
      )
        throw new ConflictException(
          'Aplicativo ou merchant diverge da credencial testada.',
        );
      const continuingGrant = await tx.integrationProductionGrant.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          provider: 'ifood',
          module,
          ...identity,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          revokedAt: null,
          expiresAt: { gt: now },
        },
      });
      // O que a previa viu pode ter mudado ate a linha ser travada: o grant
      // revogado, vencido ou trocado, ou a conexao de volta ao rascunho. Sem
      // esta conferencia, o caminho abaixo revogaria e EMITIRIA um grant novo.
      if (options.renewGrantId !== undefined) {
        // O grant primeiro: revogado na sonda, `test()` ja devolveu a conexao ao
        // rascunho nesta transacao, e a causa e o grant, nao o rascunho.
        if (continuingGrant?.id !== options.renewGrantId)
          throw new ConflictException({
            code: 'IFOOD_RENEWAL_GRANT_NOT_LIVE',
            message: 'O grant vivo mudou; renove pela linha da loja.',
          });
        if (connection.status === 'DRAFT')
          throw new ConflictException({
            code: 'CONNECTION_DRAFT',
            message: 'A conexao voltou ao rascunho; renove pela linha da loja.',
          });
        if (connection.lastErrorCode === IFOOD_MERCHANT_NOT_AUTHORIZED)
          throw new ConflictException({
            code: IFOOD_MERCHANT_NOT_AUTHORIZED,
            message: 'O iFood disse que a loja nao autorizou o aplicativo.',
          });
        if (
          ifoodRenewalExpirySkip(continuingGrant.expiresAt, expiresAt) ===
          'WOULD_SHORTEN_EXPIRY'
        )
          throw new ConflictException({
            code: 'WOULD_SHORTEN_EXPIRY',
            message: 'A validade escolhida encurtaria a autorizacao viva.',
          });
      }
      // Sair do DRAFT e sempre um ato explicito do dono; na conexao viva, so
      // a renovacao sob grant ja dispensado passa sem dispensa nova.
      const renewingWaivedGrant = ifoodRenewalKeepsWaiver(
        connection.status,
        continuingGrant,
      );
      if (!waiver && moduleRefused && !renewingWaivedGrant)
        throw new BadRequestException({
          code: IFOOD_MERCHANT_WAIVER_REQUIRED,
          message:
            'O app nao tem o modulo Merchant: o grant desta conexao exige merchantProbeWaiver com o motivo do dono.',
        });
      if (!continuingGrant)
        await tx.integrationProductionGrant.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            connectionId: connection.id,
            module,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            revokedBy: input.actorId,
            revocationReason: 'Substituido por novo grant explicito.',
          },
        });
      // A dispensa fica no grant (motivo e instante). Numa renovacao sem
      // dispensa nova, a que ja existia continua valendo — o modulo nao
      // voltou por conta propria.
      const waiverColumns = waiver
        ? {
            merchantProbeWaiverReason: waiver.reason,
            merchantProbeWaiverAt: now,
          }
        : {};
      const grant = continuingGrant
        ? await tx.integrationProductionGrant.update({
            where: {
              id: continuingGrant.id,
              tenantId: input.tenantId,
              branchId: input.branchId,
            },
            data: {
              expiresAt,
              applicationApprovalEvidence:
                input.applicationApprovalEvidence.trim(),
              merchantAuthorizationEvidence:
                input.merchantAuthorizationEvidence.trim(),
              reason: input.reason.trim(),
              ...waiverColumns,
            },
          })
        : await tx.integrationProductionGrant.create({
            data: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              connectionId: connection.id,
              provider: 'ifood',
              module,
              ...identity,
              adapterVersion: connection.adapterVersion,
              executionRevision: connection.executionRevision,
              applicationApprovalEvidence:
                input.applicationApprovalEvidence.trim(),
              merchantAuthorizationEvidence:
                input.merchantAuthorizationEvidence.trim(),
              reason: input.reason.trim(),
              grantedBy: input.actorId,
              expiresAt,
              ...waiverColumns,
            },
          });
      // So a linha NOVA de Pedidos: a renovacao mantem o `grantedAt` (o `update`
      // acima nem o toca), e os runs que ele ja cobria continuam valendo. Os
      // outros modulos nao entram na conta de `claimNextRun`.
      const closedSyncRuns =
        !continuingGrant && module === 'ORDERS'
          ? await closeSyncRunsOlderThanGrant(
              tx,
              {
                tenantId: input.tenantId,
                branchId: input.branchId,
                connectionId: connection.id,
              },
              grant.grantedAt,
              now,
            )
          : 0;
      // Com a dispensa, o grant faz o que o Verificar acesso positivo
      // faria: a conexao fica ACTIVE sem o `lastErrorCode` da recusa de
      // modulo, e a confirmacao da autorizacao volta a ser "ainda nao" ate
      // a primeira leitura de eventos sob ESTE grant. A renovacao sob grant
      // ja dispensado nao prova nada de novo: a conexao fica como esta
      // (DEGRADED por IFOOD_MERCHANT_NOT_AUTHORIZED, por exemplo, so volta a
      // ACTIVE pela proxima leitura boa do polling).
      const connectionData = waiver
        ? {
            status: 'ACTIVE' as const,
            lastErrorCode: null,
            merchantAuthorizationConfirmedAt: null,
          }
        : moduleRefused
          ? null
          : { status: 'ACTIVE' as const };
      if (connectionData)
        await tx.integrationConnection.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            id: connection.id,
            executionRevision: connection.executionRevision,
          },
          data: connectionData,
        });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.actorId,
        action: continuingGrant
          ? 'ifood.production.renewed'
          : 'ifood.production.granted',
        entity: 'IntegrationProductionGrant',
        entityId: grant.id,
        metadata: {
          connectionId: connection.id,
          executionRevision: connection.executionRevision,
          merchantId: identity.merchantId,
          modules: module === 'ORDERS' ? ['ORDER', 'EVENTS'] : [module],
          expiresAt: expiresAt.toISOString(),
          applicationApprovalEvidence: input.applicationApprovalEvidence,
          merchantAuthorizationEvidence: input.merchantAuthorizationEvidence,
          reason: input.reason,
          // A dispensa e parte da decisao auditada: quem le a trilha precisa
          // saber que a posse NAO veio da lista de merchants — a dada agora
          // ou a que o grant renovado ja tinha.
          merchantProbeWaiver: merchantProbeWaiverView(grant),
          ...(closedSyncRuns > 0 ? { closedSyncRuns } : {}),
        },
      });
      return {
        renewed: Boolean(continuingGrant),
        id: grant.id,
        executionRevision: grant.executionRevision,
        expiresAt: grant.expiresAt,
        module,
        modules: module === 'ORDERS' ? ['ORDER', 'EVENTS'] : [module],
        merchantProbeWaiver: merchantProbeWaiverView(grant),
      };
    });
  }

  /**
   * RENOVAR TODAS DESTA CONTA (04/11/2026).
   *
   * Uma conta com tres marcas tem tres lojas no iFood; com ate quatro modulos,
   * sao doze renovacoes por mes, uma a uma, e a que vencer para de receber
   * pedido. Esta acao renova de uma vez todo grant vivo da conta, com a mesma
   * validade e um unico motivo, e cada linha repete a evidencia do proprio
   * grant, como o formulario da renovacao unitaria ja faz.
   *
   * A regra continua sendo uma so: cada linha e o diagnostico e o `issue()` da
   * rota unitaria, na mesma ordem e na mesma transacao, com a mesma auditoria.
   * `renewGrantId` e o que a torna mais estreita: renova aquele grant ou recusa,
   * nunca emite. Por isso repetir o clique nao cria nada: o mesmo grant vivo
   * recebe a mesma validade, como na unitaria.
   *
   * Cada linha tem a propria transacao, e e por isso que a rota NAO herda o
   * recibo HTTP do controller, que poria todas numa so: a falha de uma desfaria
   * as outras. A transacao segura o diagnostico de proposito, como na unitaria:
   * `test()` grava o desfecho na conexao (uma recusa de posse a devolve ao
   * rascunho), e uma falha aqui nao pode parar uma loja que nem foi renovada.
   * As lojas passam uma de cada vez, e o diagnostico roda uma vez por conexao:
   * ele nao depende do modulo, e `issue()` confere a revisao de novo sob a trava.
   *
   * O POLLING NO MEIO DA SONDA. `test()` so aplica o resultado se o `updatedAt`
   * for o que leu antes do HTTP, e o polling toca a conexao a cada 30 s. A linha
   * tenta de novo UMA vez, em vez de trocar `updatedAt` por status e revisao neste
   * caminho: a cerca fica inteira (quem mudou credencial sem subir a revisao
   * continua pego), e a segunda sonda le a fonte de agora, entao o resultado e
   * dela. O custo e um HTTP a mais, nos poucos casos em que as duas se cruzam, e
   * cai no orcamento como qualquer outro. Cruzar duas vezes vira falha com codigo.
   */
  async renewAllLive(input: RenewAllIfoodProductionGrants, now = new Date()) {
    this.assertProductionEnvironment();
    if (!isGrantText(input.reason))
      throw new BadRequestException('Evidencia obrigatoria: reason');
    const expiresAt = new Date(input.expiresAt);
    if (!isGrantExpiry(expiresAt, now))
      throw new BadRequestException('Validade de ate 30 dias obrigatoria.');

    const deadline = Date.now() + (input.budgetMs ?? RENEWAL_BATCH_BUDGET_MS);
    const view = await this.overview(input.tenantId, now);
    const diagnostics = new Map<
      string,
      { proven: boolean; failure: string | null }
    >();
    const lines: IfoodRenewalResultLine[] = [];
    for (const line of view.renewalPlan) {
      const source = view.connections.find(
        (row) => row.publicId === line.publicId,
      );
      const grant = source?.moduleGrants.find(
        (entry) => entry.module === line.module,
      )?.grant;
      const skip = (code: IfoodRenewalSkipCode) =>
        lines.push({ ...line, outcome: 'SKIPPED', expiresAt: null, code });
      if (line.code || !source || !grant) {
        skip(line.code ?? 'NO_LIVE_GRANT');
        continue;
      }
      const expirySkip = ifoodRenewalExpirySkip(
        new Date(grant.expiresAt),
        expiresAt,
      );
      if (expirySkip) {
        skip(expirySkip);
        continue;
      }
      const diagnostic = diagnostics.get(line.publicId) ?? {
        proven: false,
        failure: null,
      };
      diagnostics.set(line.publicId, diagnostic);
      if (diagnostic.failure) {
        lines.push({
          ...line,
          outcome: 'FAILED',
          expiresAt: null,
          code: diagnostic.failure,
        });
        continue;
      }
      if (Date.now() >= deadline) {
        skip('TIME_BUDGET_EXHAUSTED');
        continue;
      }
      const attempt = () =>
        this.inOwnTransaction(async () => {
          if (!diagnostic.proven) {
            try {
              await beforeDeadline(input.probe(source), deadline);
            } catch (error) {
              if (!(error instanceof IfoodRenewalBudgetExhausted))
                diagnostic.failure = ifoodRenewalFailureCode(error);
              throw error;
            }
          }
          return this.issue(
            {
              module: line.module,
              tenantId: input.tenantId,
              branchId: line.branchId,
              publicId: line.publicId,
              actorId: input.actorId,
              expectedExecutionRevision: source.executionRevision,
              clientId: grant.clientId,
              merchantId: grant.merchantId,
              expiresAt: input.expiresAt,
              applicationApprovalEvidence: grant.applicationApprovalEvidence,
              merchantAuthorizationEvidence:
                grant.merchantAuthorizationEvidence,
              reason: input.reason,
            },
            { renewGrantId: grant.id },
          );
        }, deadline);
      try {
        try {
          await attempt();
        } catch (error) {
          if (ifoodRenewalFailureCode(error) !== CONNECTION_STATE_CHANGED)
            throw error;
          diagnostic.failure = null;
          await attempt();
        }
        diagnostic.proven = true;
        lines.push({
          ...line,
          outcome: 'RENEWED',
          expiresAt: expiresAt.toISOString(),
          code: null,
        });
      } catch (error) {
        if (error instanceof IfoodRenewalBudgetExhausted) {
          skip('TIME_BUDGET_EXHAUSTED');
          continue;
        }
        const failure = diagnostic.failure ?? ifoodRenewalFailureCode(error);
        if (failure === 'IFOOD_RENEWAL_FAILED')
          this.logger.warn(
            `Renovacao em lote: ${line.publicId}/${line.module} falhou (${error instanceof Error ? error.name : 'desconhecido'}).`,
          );
        lines.push({
          ...line,
          outcome: 'FAILED',
          expiresAt: null,
          code: failure,
        });
      }
    }
    const count = (outcome: IfoodRenewalResultLine['outcome']) =>
      lines.filter((line) => line.outcome === outcome).length;
    const result = {
      generatedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      totals: {
        renewed: count('RENEWED'),
        skipped: count('SKIPPED'),
        failed: count('FAILED'),
      },
      // A tela pede o clique de novo: o que renovou nao repete (ALREADY_AT_EXPIRY).
      incomplete: lines.some((line) => line.code === 'TIME_BUDGET_EXHAUSTED'),
      lines,
    };
    await this.auditBatch(input, result);
    return result;
  }

  /**
   * A entrada do lote, alem da trilha de cada grant renovado: o gesto e um so, e
   * o que ficou de fora nao aparece em linha nenhuma. As renovacoes ja estao
   * gravadas, entao perder esta entrada vira log; nunca derruba o resultado por
   * linha de quem esta esperando na tela.
   */
  private async auditBatch(
    input: RenewAllIfoodProductionGrants,
    result: {
      expiresAt: string;
      totals: { renewed: number; skipped: number; failed: number };
      incomplete: boolean;
      lines: IfoodRenewalResultLine[];
    },
  ) {
    const byCode = (outcome: IfoodRenewalResultLine['outcome']) => {
      const grouped: Record<string, Prisma.InputJsonObject[]> = {};
      for (const { code, publicId, module, grantId, ...line } of result.lines) {
        if (line.outcome !== outcome || !code) continue;
        (grouped[code] ??= []).push({ publicId, module, grantId });
      }
      return grouped;
    };
    try {
      await this.audit.create({
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'ifood.production.renew_all',
        entity: 'IntegrationProductionGrant',
        metadata: {
          expiresAt: result.expiresAt,
          reason: input.reason,
          totals: result.totals,
          incomplete: result.incomplete,
          skipped: byCode('SKIPPED'),
          failed: byCode('FAILED'),
        },
      });
    } catch (error) {
      this.logger.warn(
        `Renovacao em lote: a entrada de auditoria do lote falhou (${error instanceof Error ? error.name : 'desconhecido'}).`,
      );
    }
  }

  /**
   * Abre a transacao da linha e a torna ambiente: o `$transaction` de `issue()`
   * e o de `test()` entram nela, como entram na do recibo da rota unitaria. O
   * teto encolhe perto do fim do orcamento, para o lote caber nos 60 s do painel.
   */
  private async inOwnTransaction<T>(
    operation: () => Promise<T>,
    deadline: number,
  ) {
    const afterCommit: Array<() => void | Promise<void>> = [];
    const result = await this.prisma.$transaction(
      (tx) => this.prisma.runWithTransaction(tx, operation, afterCommit),
      {
        maxWait: RENEWAL_LINE_MAX_WAIT_MS,
        timeout: Math.min(
          RENEWAL_LINE_TRANSACTION_TIMEOUT_MS,
          Math.max(0, deadline - Date.now()) + RENEWAL_LINE_DATABASE_MARGIN_MS,
        ),
      },
    );
    await Promise.allSettled(afterCommit.map(async (effect) => effect()));
    return result;
  }

  async revoke(input: {
    tenantId: string;
    branchId: string;
    grantId: string;
    actorId: string;
    reason: string;
  }) {
    if (
      !input.reason ||
      input.reason.trim().length < 12 ||
      input.reason.length > 2000
    )
      throw new BadRequestException('Informe o motivo da revogacao.');
    return this.prisma.$transaction(async (tx) => {
      const grant = await tx.integrationProductionGrant.findFirst({
        where: {
          id: input.grantId,
          tenantId: input.tenantId,
          branchId: input.branchId,
        },
      });
      if (!grant) throw new BadRequestException('Grant nao encontrado.');
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "IntegrationConnection" WHERE "id"=${grant.connectionId} AND "tenantId"=${input.tenantId} AND "branchId"=${input.branchId} FOR UPDATE`,
      );
      await tx.integrationProductionGrant.updateMany({
        where: {
          id: grant.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
          revokedBy: input.actorId,
          revocationReason: input.reason.trim(),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.actorId,
        action: 'ifood.production.revoked',
        entity: 'IntegrationProductionGrant',
        entityId: grant.id,
        metadata: {
          reason: input.reason,
          connectionId: grant.connectionId,
          module: grant.module,
        },
      });
      return { revoked: true };
    });
  }
}
