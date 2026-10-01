import { Injectable, Logger } from '@nestjs/common';
import type { IntegrationConnectionStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { paymentProfileRecoveryScope } from '../payments/payment-profile-recovery';
import { webhookSecretScope } from '../webhooks/webhook-delivery.service';
import {
  SecretResolverService,
  type SecretScope,
} from './secret-resolver.service';

/**
 * Rewrap N-1 -> N das referencias de segredo persistidas.
 *
 * A leitura dual-key (SECRETS_MASTER_KEY + _PREVIOUS) mantem o sistema vivo
 * durante a rotacao, mas sozinha ela nunca permite REVOGAR a chave velha:
 * enquanto existir uma ref selada com N-1 no banco, desligar a chave anterior
 * derruba a integracao que depende dela. Este servico fecha esse buraco — ele
 * varre as colunas registradas que guardam ciphertext, decifra com N-1 e re-sela
 * com N, em lotes idempotentes, e devolve um relatorio de contagem por versao
 * que e a PROVA de que N-1 drenou e pode ser revogada.
 *
 * Colunas cobertas (unica fonte de ciphertext persistido pelo resolver):
 * - IntegrationConnection.secretRef          (escopo tenant/branch/provider)
 * - IntegrationConnection.webhookSecretRef   (escopo tenant/branch/provider)
 * - WebhookEndpoint.secretRef                (escopo partner-webhook:endpoint)
 * - WebhookEndpoint.nextSecretRef            (escopo partner-webhook:endpoint)
 * - PaymentProviderAccount.credentialRef    (escopo tenant/branch/provider)
 * - StoreCustomerPaymentProfile.providerRecoveryEmailRef (perfil/conta/merchant/ambiente)
 * - StoreCustomerDeviceSession.rotationSecretRef (tenant/device/rotation)
 *
 * Cuidado central: os triggers de banco de IntegrationConnection tratam troca
 * de `secretRef`/`webhookSecretRef` como TROCA DE FONTE (bump de revisao,
 * status DRAFT, reset de cursores, falha de runs/recibos em andamento) — o
 * comportamento certo quando o OPERADOR troca a credencial, e o errado quando
 * o rewrap troca apenas o envelope do MESMO segredo. Por isso cada conexao e
 * re-selada dentro de uma transacao que (1) entra no MESMO advisory lock que
 * serializa a criacao de runs no ciclo de sync (fecha o TOCTOU de um start em
 * voo commitando um run entre o busy-check e o update dos refs), (2) tranca a
 * linha, (3) recusa conexoes com trabalho em voo (runs PENDING/RUNNING,
 * recibos PROCESSING, records nao commitados — ficam para a proxima rodada),
 * e (4) restaura o estado operacional que os triggers mutaram. O estado
 * intermediario nunca e visivel fora da transacao.
 *
 * Nada aqui loga, audita ou retorna plaintext: o valor aberto existe apenas
 * na pilha entre resolve() e sealScoped().
 */

export const REWRAP_TARGETS = [
  'IntegrationConnection.secretRef',
  'IntegrationConnection.webhookSecretRef',
  'WebhookEndpoint.secretRef',
  'WebhookEndpoint.nextSecretRef',
  /*
   * A CREDENCIAL QUE RECEBE DINHEIRO. Entrou aqui no mesmo commit que criou a
   * coluna, e nao depois, porque "depois" tem um custo assimetrico: uma coluna
   * de ciphertext fora desta lista nunca e re-selada, entao a chave mestra
   * antiga NUNCA pode ser revogada — e a unica forma de descobrir isso e a
   * rotacao ficar eternamente "nao drenada", meses adiante, sem apontar para a
   * coluna esquecida.
   */
  'PaymentProviderAccount.credentialRef',
  'StoreCustomerPaymentProfile.providerRecoveryEmailRef',
  'StoreCustomerDeviceSession.rotationSecretRef',
] as const;
export type RewrapTarget = (typeof REWRAP_TARGETS)[number];

export interface RewrapTargetReport {
  target: RewrapTarget;
  scanned: number;
  rewrapped: number;
  alreadyCurrent: number;
  /** Refs em versao que nao e N nem N-1: ilegiveis com as chaves atuais. */
  unknownVersion: number;
  deferredBusy: number;
  skippedConcurrent: number;
  unreadable: number;
  byVersionBefore: Record<string, number>;
  byVersionAfter: Record<string, number>;
}

export interface RewrapRunReport {
  executed: boolean;
  /** null = todos os tenants; UUID = somente a fatia informada. */
  tenantFilter: string | null;
  currentKeyVersion: number;
  previousKeyVersion: number | null;
  tenantsScanned: number;
  targets: RewrapTargetReport[];
  totals: {
    scanned: number;
    rewrapped: number;
    deferredBusy: number;
    skippedConcurrent: number;
    unreadable: number;
    unknownVersion: number;
    byVersionBefore: Record<string, number>;
    byVersionAfter: Record<string, number>;
  };
  /** true = nenhuma ref restante na versao N-1: a chave anterior e revogavel. */
  previousKeyDrained: boolean;
}

export interface RewrapRunInput {
  /** false = so relatorio (nenhuma escrita); true = re-sela de verdade. */
  execute: boolean;
  /** Ator registrado na trilha de auditoria; nunca o valor de segredo. */
  requestedBy: string;
  tenantId?: string | null;
  batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 100;

/**
 * Veredito do gate `--assert-drained` (o exit code que o runbook usa como
 * autorizacao para remover SECRETS_MASTER_KEY_PREVIOUS do ambiente): null =
 * a chave N-1 esta comprovadamente drenada e pode ser revogada; string =
 * motivo da recusa.
 *
 * Fail-closed em dois eixos:
 * - `previousKeyVersion === null` NUNCA passa: sem a chave N-1 configurada,
 *   refs remanescentes dela sao classificadas como versao desconhecida e o
 *   "drenado" seria vacuo — rodar o gate DEPOIS de remover PREVIOUS nao
 *   prova nada.
 * - Qualquer ref restante na versao N-1 recusa.
 *
 * O relatorio passado aqui precisa cobrir TODOS os tenants: a chave e um env
 * global, entao um relatorio filtrado por tenant nao autoriza revogacao (o
 * CLI roda uma segunda passada sem filtro quando `--tenant` esta presente).
 */
export function drainGateFailure(
  report: Pick<
    RewrapRunReport,
    'tenantFilter' | 'previousKeyDrained' | 'previousKeyVersion'
  >,
): string | null {
  if (report.tenantFilter !== null) {
    return (
      'Gate de drenagem exige relatorio GLOBAL sobre TODOS os tenants: ' +
      'uma fatia filtrada por tenant nao autoriza revogar o env global.'
    );
  }
  if (report.previousKeyVersion === null) {
    return (
      'Gate de drenagem exige SECRETS_MASTER_KEY_PREVIOUS(_VERSION) no ambiente: ' +
      'sem a chave N-1 configurada, refs remanescentes viram versao desconhecida ' +
      'e o "drenado" seria vacuo.'
    );
  }
  if (!report.previousKeyDrained) {
    return 'Ha refs na versao anterior: a chave N-1 NAO pode ser revogada ainda.';
  }
  return null;
}

type RefClassification =
  | { bucket: 'current' | 'previous' | 'unknown'; versionKey: string }
  | { bucket: 'env'; versionKey: 'env' }
  | { bucket: 'invalid'; versionKey: 'invalid' };

type RowOutcome = 'rewrapped' | 'deferred' | 'concurrent' | 'unreadable';

type LockedConnection = {
  id: string;
  tenantId: string;
  branchId: string;
  provider: string;
  secretRef: string | null;
  webhookSecretRef: string | null;
  executionRevision: number;
  reconciliationRevision: number;
  reconciliationInvalidatedAt: Date | null;
  status: string;
  lastErrorCode: string | null;
  webhookSecretRevision: number;
};

class TargetStats {
  scanned = 0;
  rewrapped = 0;
  alreadyCurrent = 0;
  unknownVersion = 0;
  deferredBusy = 0;
  skippedConcurrent = 0;
  unreadable = 0;
  byVersionBefore: Record<string, number> = {};
  byVersionAfter: Record<string, number> = {};

  record(versionKey: string, finalKey: string) {
    this.scanned += 1;
    this.byVersionBefore[versionKey] =
      (this.byVersionBefore[versionKey] ?? 0) + 1;
    this.byVersionAfter[finalKey] = (this.byVersionAfter[finalKey] ?? 0) + 1;
  }
}

@Injectable()
export class SecretRewrapService {
  private readonly logger = new Logger(SecretRewrapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretResolverService,
    private readonly audit: AuditLogService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async run(input: RewrapRunInput): Promise<RewrapRunReport> {
    const currentVersion = this.secrets.currentKeyVersion();
    const previousVersion = this.secrets.previousKeyVersion();
    if (!input.requestedBy?.trim()) {
      throw new Error(
        'Rewrap exige requestedBy para a trilha de auditoria de acesso privilegiado.',
      );
    }
    if (input.execute && previousVersion === null) {
      throw new Error(
        'Rewrap exige SECRETS_MASTER_KEY_PREVIOUS(_VERSION): sem a chave N-1 nao ha o que reabrir para re-selar.',
      );
    }
    const batchSize = Math.min(
      Math.max(input.batchSize ?? DEFAULT_BATCH_SIZE, 1),
      500,
    );

    const stats = new Map<RewrapTarget, TargetStats>(
      REWRAP_TARGETS.map((target) => [target, new TargetStats()]),
    );

    const tenantIds = await this.listTenantIds(input.tenantId);

    for (const tenantId of tenantIds) {
      await this.tenantContext.runWithTenant(tenantId, async () => {
        const tenantRewrapped = new Map<RewrapTarget, number>();
        let tenantDeferred = 0;

        const connectionResult = await this.processConnections(
          tenantId,
          input.execute,
          batchSize,
          stats,
        );
        tenantDeferred += connectionResult.deferred;
        for (const [target, count] of connectionResult.rewrapped) {
          tenantRewrapped.set(
            target,
            (tenantRewrapped.get(target) ?? 0) + count,
          );
        }

        const endpointResult = await this.processEndpoints(
          tenantId,
          input.execute,
          batchSize,
          stats,
        );
        for (const [target, count] of endpointResult.rewrapped) {
          tenantRewrapped.set(
            target,
            (tenantRewrapped.get(target) ?? 0) + count,
          );
        }

        const accountResult = await this.processPaymentAccounts(
          tenantId,
          input.execute,
          batchSize,
          stats,
        );
        for (const [target, count] of accountResult.rewrapped) {
          tenantRewrapped.set(
            target,
            (tenantRewrapped.get(target) ?? 0) + count,
          );
        }

        const customerResult = await this.processCustomerRefs(
          tenantId,
          input.execute,
          batchSize,
          stats,
        );
        for (const [target, count] of customerResult) {
          tenantRewrapped.set(
            target,
            (tenantRewrapped.get(target) ?? 0) + count,
          );
        }

        const totalRewrapped = [...tenantRewrapped.values()].reduce(
          (sum, count) => sum + count,
          0,
        );
        if (input.execute && totalRewrapped > 0) {
          // Trilha de acesso privilegiado: o rewrap abriu segredos deste tenant
          // em memoria. Registra contagens e versoes — nunca valores nem refs.
          await this.audit.create({
            tenantId,
            action: 'secret.rewrapped',
            entity: 'SecretRef',
            metadata: {
              requestedBy: input.requestedBy,
              fromVersion: previousVersion,
              toVersion: currentVersion,
              rewrapped: Object.fromEntries(tenantRewrapped),
              deferredBusy: tenantDeferred,
            },
          });
        }
      });
    }

    const report = this.buildReport(
      input.execute,
      input.tenantId ?? null,
      currentVersion,
      previousVersion,
      tenantIds.length,
      stats,
    );
    this.logger.log(
      `Rewrap ${input.execute ? 'executado' : 'relatorio'}: ${report.totals.rewrapped} re-selada(s), ` +
        `${report.totals.deferredBusy} adiada(s), drained=${report.previousKeyDrained}`,
    );
    return report;
  }

  /**
   * Descobre apenas identificadores-raiz. Uma execução filtrada já conhece o
   * tenant do operador e valida sua existência dentro desse TenantScope. A
   * execução global usa a capability mínima abaixo somente durante o SELECT;
   * todas as leituras, escritas e auditorias posteriores entram novamente em
   * TenantScope, um tenant por vez.
   */
  private async listTenantIds(
    requestedTenantId: string | null | undefined,
  ): Promise<string[]> {
    if (requestedTenantId) {
      return this.tenantContext.runWithTenant(requestedTenantId, async () => {
        const tenants = await this.prisma.tenant.findMany({
          where: { id: requestedTenantId },
          select: { id: true },
        });
        return tenants.map(({ id }) => id);
      });
    }
    return this.tenantContext.runWithSystemScope(
      {
        name: 'secret-rewrap-discovery',
        owner: 'SecretRewrapService.listTenantIds',
        reason: 'Listar IDs raiz para particionar o rewrap por TenantScope',
      },
      async () => {
        const tenants = await this.prisma.tenant.findMany({
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        return tenants.map(({ id }) => id);
      },
    );
  }

  private classify(ref: string): RefClassification {
    const info = this.secrets.inspect(ref);
    if (info.kind === 'env') return { bucket: 'env', versionKey: 'env' };
    if (info.kind === 'invalid') {
      return { bucket: 'invalid', versionKey: 'invalid' };
    }
    const versionKey = `v${info.version}`;
    if (info.version === this.secrets.currentKeyVersion()) {
      return { bucket: 'current', versionKey };
    }
    if (info.version === this.secrets.previousKeyVersion()) {
      return { bucket: 'previous', versionKey };
    }
    return { bucket: 'unknown', versionKey };
  }

  /** Reabre com a chave da versao da ref e re-sela com N, preservando a forma. */
  private async reseal(ref: string, scope: SecretScope): Promise<string> {
    const info = this.secrets.inspect(ref);
    if (info.kind === 'scoped') {
      const plaintext = await this.secrets.resolve(ref, scope);
      return this.secrets.sealScoped(plaintext, scope);
    }
    const plaintext = await this.secrets.resolve(ref);
    return this.secrets.seal(plaintext);
  }

  private async processConnections(
    tenantId: string,
    execute: boolean,
    batchSize: number,
    stats: Map<RewrapTarget, TargetStats>,
  ): Promise<{ deferred: number; rewrapped: Map<RewrapTarget, number> }> {
    const secretStats = stats.get('IntegrationConnection.secretRef')!;
    const webhookStats = stats.get('IntegrationConnection.webhookSecretRef')!;
    const rewrapped = new Map<RewrapTarget, number>();
    let deferred = 0;
    let cursor: string | undefined;

    for (;;) {
      const page = await this.prisma.integrationConnection.findMany({
        where: {
          tenantId,
          OR: [
            { secretRef: { not: null } },
            { webhookSecretRef: { not: null } },
          ],
        },
        select: {
          id: true,
          tenantId: true,
          secretRef: true,
          webhookSecretRef: true,
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (page.length === 0) break;
      cursor = page[page.length - 1].id;

      for (const row of page) {
        const secretClass = row.secretRef ? this.classify(row.secretRef) : null;
        const webhookClass = row.webhookSecretRef
          ? this.classify(row.webhookSecretRef)
          : null;
        const needsRewrap =
          secretClass?.bucket === 'previous' ||
          webhookClass?.bucket === 'previous';

        let outcome: RowOutcome | null = null;
        if (needsRewrap && execute) {
          outcome = await this.rewrapConnection(row.id, tenantId);
        }

        this.recordConnectionField(secretStats, secretClass, execute, outcome);
        this.recordConnectionField(
          webhookStats,
          webhookClass,
          execute,
          outcome,
        );
        if (outcome === 'rewrapped') {
          if (secretClass?.bucket === 'previous') {
            this.bump(rewrapped, 'IntegrationConnection.secretRef');
          }
          if (webhookClass?.bucket === 'previous') {
            this.bump(rewrapped, 'IntegrationConnection.webhookSecretRef');
          }
        }
        if (outcome === 'deferred') deferred += 1;
      }
      if (page.length < batchSize) break;
    }
    return { deferred, rewrapped };
  }

  private recordConnectionField(
    stats: TargetStats,
    classification: RefClassification | null,
    execute: boolean,
    outcome: RowOutcome | null,
  ) {
    if (!classification) return;
    const currentKey = `v${this.secrets.currentKeyVersion()}`;
    const { bucket, versionKey } = classification;
    if (bucket !== 'previous') {
      stats.record(versionKey, versionKey);
      if (bucket === 'current') stats.alreadyCurrent += 1;
      if (bucket === 'unknown') stats.unknownVersion += 1;
      return;
    }
    if (!execute) {
      stats.record(versionKey, versionKey);
      return;
    }
    switch (outcome) {
      case 'rewrapped':
        stats.record(versionKey, currentKey);
        stats.rewrapped += 1;
        break;
      case 'deferred':
        stats.record(versionKey, versionKey);
        stats.deferredBusy += 1;
        break;
      case 'unreadable':
        stats.record(versionKey, versionKey);
        stats.unreadable += 1;
        break;
      default:
        stats.record(versionKey, versionKey);
        stats.skippedConcurrent += 1;
        break;
    }
  }

  /**
   * Re-sela os refs de UMA conexao dentro de uma transacao compensada contra
   * os triggers de troca-de-fonte. Retorna o desfecho; nunca o plaintext.
   */
  private async rewrapConnection(
    connectionId: string,
    tenantId: string,
  ): Promise<RowOutcome> {
    return this.prisma.$transaction(async (tx) => {
      // Serializa com a CRIACAO de trabalho novo: start()/replay() do ciclo de
      // sync inserem o run sob ESTE advisory lock e nao trancam a linha da
      // conexao ate o insert do run (o FOR KEY SHARE da FK so chega no fim da
      // transacao deles). Sem o lock ha um TOCTOU: um start em voo que ja
      // passou do proprio check ainda nao tem run visivel, o busy-check abaixo
      // conta zero, e o run commitado na janela ate o UPDATE de secretRef
      // seria FAILED pelo trigger de troca-de-fonte (cada statement do trigger
      // enxerga snapshot novo em READ COMMITTED) com
      // INTEGRATION_CONNECTION_REVISION_MISMATCH, apesar da compensacao.
      // Recibos e records nao precisam de lock analogo: o claim de webhook e a
      // persistencia de pagina trancam a linha da conexao (FOR UPDATE) antes
      // de escrever, entao o lock de linha abaixo ja os serializa.
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${`integration-sync:${connectionId}`}, 0)) IS NULL AS "locked"
      `;
      const locked = await tx.$queryRaw<LockedConnection[]>`
        SELECT "id", "tenantId", "branchId", "provider", "secretRef",
               "webhookSecretRef", "executionRevision", "reconciliationRevision",
               "reconciliationInvalidatedAt", "status"::text AS "status",
               "lastErrorCode", "webhookSecretRevision"
        FROM "IntegrationConnection"
        WHERE "id" = ${connectionId} AND "tenantId" = ${tenantId}
        FOR UPDATE
      `;
      const current = locked[0];
      if (!current) return 'concurrent';

      const wantsSecret =
        current.secretRef !== null &&
        this.classify(current.secretRef).bucket === 'previous';
      const wantsWebhook =
        current.webhookSecretRef !== null &&
        this.classify(current.webhookSecretRef).bucket === 'previous';
      if (!wantsSecret && !wantsWebhook) return 'concurrent';

      // Trabalho em voo depende do estado que os triggers vao mutar; adia.
      const busy = await tx.$queryRaw<
        Array<{ busyRuns: number; busyReceipts: number; stagedRecords: number }>
      >`
        SELECT
          (SELECT COUNT(*)::int FROM "IntegrationSyncRun"
            WHERE "tenantId" = ${tenantId} AND "connectionId" = ${connectionId}
              AND "status" IN ('PENDING', 'RUNNING')) AS "busyRuns",
          (SELECT COUNT(*)::int FROM "IntegrationWebhookReceipt"
            WHERE "tenantId" = ${tenantId} AND "connectionId" = ${connectionId}
              AND "status" = 'PROCESSING') AS "busyReceipts",
          (SELECT COUNT(*)::int FROM "IntegrationExternalRecord"
            WHERE "tenantId" = ${tenantId} AND "connectionId" = ${connectionId}
              AND "committedAt" IS NULL) AS "stagedRecords"
      `;
      if (
        busy[0].busyRuns > 0 ||
        busy[0].busyReceipts > 0 ||
        busy[0].stagedRecords > 0
      ) {
        return 'deferred';
      }

      // Tranca e captura os cursores ANTES do trigger reseta-los, para que um
      // runner concorrente nao consiga gravar entre o reset e a restauracao.
      const cursors = await tx.$queryRaw<
        Array<{
          id: string;
          cursor: string | null;
          watermark: Date | null;
          version: number;
        }>
      >`
        SELECT "id", "cursor", "watermark", "version"
        FROM "IntegrationSyncCursor"
        WHERE "tenantId" = ${tenantId} AND "connectionId" = ${connectionId}
        FOR UPDATE
      `;

      const scope: SecretScope = {
        tenantId: current.tenantId,
        branchId: current.branchId,
        provider: current.provider,
      };
      let nextSecretRef: string | undefined;
      let nextWebhookSecretRef: string | undefined;
      try {
        if (wantsSecret) {
          nextSecretRef = await this.reseal(current.secretRef!, scope);
        }
        if (wantsWebhook) {
          nextWebhookSecretRef = await this.reseal(
            current.webhookSecretRef!,
            scope,
          );
        }
      } catch {
        // Escopo divergente ou ciphertext adulterado: fica para inventario
        // manual. Nao derruba a rodada inteira.
        return 'unreadable';
      }

      await tx.integrationConnection.updateMany({
        where: { id: connectionId, tenantId },
        data: {
          ...(nextSecretRef ? { secretRef: nextSecretRef } : {}),
          ...(nextWebhookSecretRef
            ? { webhookSecretRef: nextWebhookSecretRef }
            : {}),
        },
      });

      // Compensa as mutacoes dos triggers de troca-de-fonte: mesmo segredo,
      // mesma fonte — revisoes, status e cursores nao podem mudar.
      await tx.integrationConnection.updateMany({
        where: { id: connectionId, tenantId },
        data: {
          executionRevision: current.executionRevision,
          reconciliationRevision: current.reconciliationRevision,
          reconciliationInvalidatedAt: current.reconciliationInvalidatedAt,
          status: current.status as IntegrationConnectionStatus,
          lastErrorCode: current.lastErrorCode,
          webhookSecretRevision: current.webhookSecretRevision,
        },
      });
      for (const cursorRow of cursors) {
        await tx.$executeRaw`
          UPDATE "IntegrationSyncCursor"
          SET "cursor" = ${cursorRow.cursor},
              "watermark" = ${cursorRow.watermark},
              "version" = ${cursorRow.version}
          WHERE "id" = ${cursorRow.id} AND "tenantId" = ${tenantId}
        `;
      }
      return 'rewrapped';
    });
  }

  private async processEndpoints(
    tenantId: string,
    execute: boolean,
    batchSize: number,
    stats: Map<RewrapTarget, TargetStats>,
  ): Promise<{ rewrapped: Map<RewrapTarget, number> }> {
    const rewrapped = new Map<RewrapTarget, number>();
    let cursor: string | undefined;

    for (;;) {
      const page = await this.prisma.webhookEndpoint.findMany({
        where: { tenantId },
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          secretRef: true,
          nextSecretRef: true,
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (page.length === 0) break;
      cursor = page[page.length - 1].id;

      for (const row of page) {
        await this.processEndpointField(
          row,
          'secretRef',
          row.secretRef,
          execute,
          stats.get('WebhookEndpoint.secretRef')!,
          rewrapped,
          'WebhookEndpoint.secretRef',
        );
        await this.processEndpointField(
          row,
          'nextSecretRef',
          row.nextSecretRef,
          execute,
          stats.get('WebhookEndpoint.nextSecretRef')!,
          rewrapped,
          'WebhookEndpoint.nextSecretRef',
        );
      }
      if (page.length < batchSize) break;
    }
    return { rewrapped };
  }

  /**
   * Re-sela a credencial das contas de recebimento.
   *
   * Bem mais simples que `processConnections`, e por um motivo estrutural e nao
   * por sorte: `IntegrationConnection` tem gatilhos que invalidam cursores e
   * derrubam execucoes a cada troca de `secretRef`, entao aquele metodo precisa
   * tomar advisory lock, adiar quando ha trabalho em voo e RESTAURAR o que os
   * gatilhos mutaram. `PaymentProviderAccount` nao tem cursor, execucao nem
   * gatilho — re-selar e so trocar o ciphertext.
   */
  private async processPaymentAccounts(
    tenantId: string,
    execute: boolean,
    batchSize: number,
    stats: Map<RewrapTarget, TargetStats>,
  ): Promise<{ rewrapped: Map<RewrapTarget, number> }> {
    const target: RewrapTarget = 'PaymentProviderAccount.credentialRef';
    const entry = stats.get(target)!;
    const rewrapped = new Map<RewrapTarget, number>();
    let cursor: string | undefined;

    for (;;) {
      const page = await this.prisma.paymentProviderAccount.findMany({
        where: { tenantId, credentialRef: { not: null } },
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          provider: true,
          credentialRef: true,
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (page.length === 0) break;
      cursor = page[page.length - 1].id;

      for (const row of page) {
        const ref = row.credentialRef;
        if (ref === null) continue;
        const { bucket, versionKey } = this.classify(ref);
        if (bucket !== 'previous') {
          entry.record(versionKey, versionKey);
          if (bucket === 'current') entry.alreadyCurrent += 1;
          if (bucket === 'unknown') entry.unknownVersion += 1;
          continue;
        }
        if (!execute) {
          entry.record(versionKey, versionKey);
          continue;
        }

        /*
         * O escopo do RE-SELO tem de ser identico ao da selagem original —
         * `tenant\0branch\0provider`. Errar aqui produziria uma ref que abre
         * hoje (o rewrap acabou de escreve-la) e nunca mais depois, porque o
         * leitor usa o escopo certo. Falharia na primeira cobranca seguinte, e
         * a causa estaria num servico de rotacao que ninguem relaciona com Pix.
         */
        let next: string;
        try {
          next = await this.reseal(ref, {
            tenantId: row.tenantId,
            branchId: row.branchId,
            provider: row.provider,
          });
        } catch {
          entry.record(versionKey, versionKey);
          entry.unreadable += 1;
          continue;
        }

        // Guarda otimista: so re-sela se a ref continua a que classificamos.
        const updated = await this.prisma.paymentProviderAccount.updateMany({
          where: { id: row.id, tenantId: row.tenantId, credentialRef: ref },
          data: { credentialRef: next },
        });
        if (updated.count === 1) {
          entry.record(versionKey, `v${this.secrets.currentKeyVersion()}`);
          entry.rewrapped += 1;
          this.bump(rewrapped, target);
        } else {
          entry.record(versionKey, versionKey);
          entry.skippedConcurrent += 1;
        }
      }
      if (page.length < batchSize) break;
    }
    return { rewrapped };
  }

  /** Recovery envelopes have no integration triggers. CAS prevents reviving a
   * ref concurrently removed by purge, session revocation or successful recovery. */
  private async processCustomerRefs(
    tenantId: string,
    execute: boolean,
    batchSize: number,
    stats: Map<RewrapTarget, TargetStats>,
  ): Promise<Map<RewrapTarget, number>> {
    const rewrapped = new Map<RewrapTarget, number>();
    let cursor: string | undefined;
    const profileTarget =
      'StoreCustomerPaymentProfile.providerRecoveryEmailRef' as const;
    for (;;) {
      const page = await this.prisma.storeCustomerPaymentProfile.findMany({
        where: { tenantId, providerRecoveryEmailRef: { not: null } },
        select: {
          id: true,
          tenantId: true,
          accountId: true,
          merchantAccountRef: true,
          environment: true,
          providerRecoveryEmailRef: true,
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!page.length) break;
      cursor = page[page.length - 1].id;
      for (const row of page) {
        if (!row.providerRecoveryEmailRef) continue;
        const ref = row.providerRecoveryEmailRef;
        await this.processCustomerRef(
          ref,
          paymentProfileRecoveryScope(row),
          execute,
          stats.get(profileTarget)!,
          rewrapped,
          profileTarget,
          (next) =>
            this.prisma.storeCustomerPaymentProfile.updateMany({
              where: { tenantId, id: row.id, providerRecoveryEmailRef: ref },
              data: { providerRecoveryEmailRef: next },
            }),
        );
      }
      if (page.length < batchSize) break;
    }
    cursor = undefined;
    const deviceTarget =
      'StoreCustomerDeviceSession.rotationSecretRef' as const;
    for (;;) {
      const page: Array<{
        id: string;
        tenantId: string;
        rotationSecretRef: string | null;
      }> = await this.prisma.storeCustomerDeviceSession.findMany({
        where: { tenantId, rotationSecretRef: { not: null } },
        select: { id: true, tenantId: true, rotationSecretRef: true },
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!page.length) break;
      cursor = page[page.length - 1].id;
      for (const row of page) {
        if (!row.rotationSecretRef) continue;
        const ref = row.rotationSecretRef;
        await this.processCustomerRef(
          ref,
          {
            tenantId,
            branchId: row.id,
            provider: 'store-customer-device-rotation',
          },
          execute,
          stats.get(deviceTarget)!,
          rewrapped,
          deviceTarget,
          (next) =>
            this.prisma.storeCustomerDeviceSession.updateMany({
              where: { tenantId, id: row.id, rotationSecretRef: ref },
              data: { rotationSecretRef: next },
            }),
        );
      }
      if (page.length < batchSize) break;
    }
    return rewrapped;
  }

  private async processCustomerRef(
    ref: string,
    scope: SecretScope,
    execute: boolean,
    stats: TargetStats,
    rewrapped: Map<RewrapTarget, number>,
    target: RewrapTarget,
    update: (next: string) => Promise<{ count: number }>,
  ) {
    const classification = this.classify(ref);
    let outcome: RowOutcome | null = null;
    if (classification.bucket === 'previous' && execute) {
      let next: string;
      try {
        next = this.secrets.sealScoped(
          await this.secrets.resolve(ref, scope),
          scope,
        );
      } catch {
        this.recordConnectionField(
          stats,
          classification,
          execute,
          'unreadable',
        );
        return;
      }
      outcome = (await update(next)).count === 1 ? 'rewrapped' : 'concurrent';
      if (outcome === 'rewrapped') this.bump(rewrapped, target);
    }
    this.recordConnectionField(stats, classification, execute, outcome);
  }

  private async processEndpointField(
    row: { id: string; tenantId: string; branchId: string | null },
    field: 'secretRef' | 'nextSecretRef',
    ref: string | null,
    execute: boolean,
    stats: TargetStats,
    rewrapped: Map<RewrapTarget, number>,
    target: RewrapTarget,
  ): Promise<void> {
    if (ref === null) return;
    const classification = this.classify(ref);
    const { bucket, versionKey } = classification;
    if (bucket !== 'previous') {
      stats.record(versionKey, versionKey);
      if (bucket === 'current') stats.alreadyCurrent += 1;
      if (bucket === 'unknown') stats.unknownVersion += 1;
      return;
    }
    if (!execute) {
      stats.record(versionKey, versionKey);
      return;
    }

    const scope = webhookSecretScope({
      tenantId: row.tenantId,
      branchId: row.branchId,
      endpointId: row.id,
    });
    let next: string;
    try {
      next = await this.reseal(ref, scope);
    } catch {
      stats.record(versionKey, versionKey);
      stats.unreadable += 1;
      return;
    }
    // Guarda otimista: so re-sela se a ref continua a que classificamos.
    const updated = await this.prisma.webhookEndpoint.updateMany({
      where: { id: row.id, tenantId: row.tenantId, [field]: ref },
      data: { [field]: next },
    });
    if (updated.count === 1) {
      stats.record(versionKey, `v${this.secrets.currentKeyVersion()}`);
      stats.rewrapped += 1;
      this.bump(rewrapped, target);
    } else {
      stats.record(versionKey, versionKey);
      stats.skippedConcurrent += 1;
    }
  }

  private bump(map: Map<RewrapTarget, number>, target: RewrapTarget) {
    map.set(target, (map.get(target) ?? 0) + 1);
  }

  private buildReport(
    executed: boolean,
    tenantFilter: string | null,
    currentVersion: number,
    previousVersion: number | null,
    tenantsScanned: number,
    stats: Map<RewrapTarget, TargetStats>,
  ): RewrapRunReport {
    const targets: RewrapTargetReport[] = REWRAP_TARGETS.map((target) => {
      const entry = stats.get(target)!;
      return {
        target,
        scanned: entry.scanned,
        rewrapped: entry.rewrapped,
        alreadyCurrent: entry.alreadyCurrent,
        unknownVersion: entry.unknownVersion,
        deferredBusy: entry.deferredBusy,
        skippedConcurrent: entry.skippedConcurrent,
        unreadable: entry.unreadable,
        byVersionBefore: entry.byVersionBefore,
        byVersionAfter: entry.byVersionAfter,
      };
    });
    const totals = {
      scanned: 0,
      rewrapped: 0,
      deferredBusy: 0,
      skippedConcurrent: 0,
      unreadable: 0,
      unknownVersion: 0,
      byVersionBefore: {} as Record<string, number>,
      byVersionAfter: {} as Record<string, number>,
    };
    for (const target of targets) {
      totals.scanned += target.scanned;
      totals.rewrapped += target.rewrapped;
      totals.deferredBusy += target.deferredBusy;
      totals.skippedConcurrent += target.skippedConcurrent;
      totals.unreadable += target.unreadable;
      totals.unknownVersion += target.unknownVersion;
      for (const [key, count] of Object.entries(target.byVersionBefore)) {
        totals.byVersionBefore[key] =
          (totals.byVersionBefore[key] ?? 0) + count;
      }
      for (const [key, count] of Object.entries(target.byVersionAfter)) {
        totals.byVersionAfter[key] = (totals.byVersionAfter[key] ?? 0) + count;
      }
    }
    const previousKey = previousVersion === null ? null : `v${previousVersion}`;
    const previousKeyDrained =
      previousKey === null
        ? true
        : (totals.byVersionAfter[previousKey] ?? 0) === 0;
    return {
      executed,
      tenantFilter,
      currentKeyVersion: currentVersion,
      previousKeyVersion: previousVersion,
      tenantsScanned,
      targets,
      totals,
      previousKeyDrained,
    };
  }
}
