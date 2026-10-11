import { randomUUID } from 'node:crypto';
import type { ConfigService as NestConfigService } from '@nestjs/config';
import { ConfigService } from '@nestjs/config';
import { FakeMasterKeyProvider } from '../../test/provider-harness';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  IntegrationSyncRunStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { IntegrationConnectionsService } from '../integrations/integration-connections.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { webhookSecretScope } from '../webhooks/webhook-delivery.service';
import {
  assertNoSecretLeaks,
  scanForSecretLeaks,
  type LeakScanSecret,
  type LeakScanSource,
} from './secret-leak-scan';
import { SecretResolverService } from './secret-resolver.service';
import { drainGateFailure, SecretRewrapService } from './secret-rewrap.service';
import { paymentProfileRecoveryScope } from '../payments/payment-profile-recovery';

/**
 * Prova local de rotacao dual-key completa (SEC-VAULT-001):
 * selar com N -> promover N+1 -> rewrap -> revogar N — sem downtime, sem
 * derrubar estado operacional (revisoes, status, cursores) e sem que nenhum
 * valor de segredo apareca legivel em banco, trilha de auditoria, payload de
 * evento ou log capturado.
 */
describe('secret vault rotation (dual-key rewrap)', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const KEY_V1 = 'aa'.repeat(32);
  const KEY_V2 = 'bb'.repeat(32);
  const KEY_V9 = 'cc'.repeat(32);

  const vaultV1 = vault({ SECRETS_MASTER_KEY: KEY_V1, version: 1 });
  const vaultV2 = vault({
    SECRETS_MASTER_KEY: KEY_V2,
    version: 2,
    previous: KEY_V1,
    previousVersion: 1,
  });
  const vaultV2Only = vault({ SECRETS_MASTER_KEY: KEY_V2, version: 2 });
  const vaultV9 = vault({ SECRETS_MASTER_KEY: KEY_V9, version: 9 });

  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(databaseConfig(connectionString));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Vault rotation tenant',
        slug: `vault-rotation-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(() =>
      prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      }),
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await tenantFixture.runInTenant(async () => {
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.partnerApplication.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'sela com v1, promove v2, re-sela tudo e prova que v1 e revogavel',
    async () => {
      const fixture = await createFixtures();

      // Dual-key: apos promover v2 e ANTES do rewrap, tudo continua legivel.
      await expect(
        vaultV2.resolve(fixture.connection.secretRef, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.connectionSecret.value);
      await expect(
        vaultV2.resolve(fixture.endpoint.secretRef, fixture.endpointScope),
      ).resolves.toBe(fixture.canaries.endpointSecret.value);

      const service = rewrapService(vaultV2);

      // Relatorio (sem escrita): inventario por versao prova o que falta drenar.
      const preview = await service.run({
        execute: false,
        requestedBy: 'spec-preview',
        tenantId,
      });
      expect(preview.executed).toBe(false);
      expect(preview.totals.byVersionBefore).toEqual({ v1: 4, v9: 1 });
      expect(preview.previousKeyDrained).toBe(false);

      const report = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(report.totals.rewrapped).toBe(4);
      expect(report.totals.unknownVersion).toBe(1);
      expect(report.totals.byVersionAfter).toEqual({ v2: 4, v9: 1 });
      expect(report.previousKeyDrained).toBe(true);

      // O envelope trocou, o estado operacional NAO: os triggers de
      // troca-de-fonte foram compensados dentro da transacao.
      const connection = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      expect(connection.secretRef).toMatch(/^scoped:v2:/);
      expect(connection.webhookSecretRef).toMatch(/^scoped:v2:/);
      expect(connection).toMatchObject({
        executionRevision: 1,
        reconciliationRevision: 1,
        reconciliationInvalidatedAt: null,
        status: IntegrationConnectionStatus.ACTIVE,
        lastErrorCode: null,
        webhookSecretRevision: 0,
      });
      const cursor = await prisma.integrationSyncCursor.findUniqueOrThrow({
        where: { id: fixture.cursorId },
      });
      expect(cursor).toMatchObject({ cursor: 'cursor-token', version: 3 });

      const endpoint = await prisma.webhookEndpoint.findUniqueOrThrow({
        where: { id: fixture.endpoint.id },
      });
      expect(endpoint.secretRef).toMatch(/^scoped:v2:/);
      expect(endpoint.nextSecretRef).toMatch(/^scoped:v2:/);
      expect(endpoint.nextSigningKeyId).toBe('key-2');

      // A ref de versao desconhecida (v9) fica intacta, apenas inventariada.
      const stranded = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.strandedConnectionId },
      });
      expect(stranded.secretRef).toMatch(/^scoped:v9:/);

      // REVOGACAO: um cofre so com v2 (previous removida) abre tudo.
      await expect(
        vaultV2Only.resolve(connection.secretRef!, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.connectionSecret.value);
      await expect(
        vaultV2Only.resolve(
          connection.webhookSecretRef!,
          fixture.connectionScope,
        ),
      ).resolves.toBe(fixture.canaries.webhookSecret.value);
      await expect(
        vaultV2Only.resolve(endpoint.secretRef, fixture.endpointScope),
      ).resolves.toBe(fixture.canaries.endpointSecret.value);
      await expect(
        vaultV2Only.resolve(endpoint.nextSecretRef!, fixture.endpointScope),
      ).resolves.toBe(fixture.canaries.nextSecret.value);

      // Contraprova: sem rewrap, revogar v1 quebraria — uma ref v1 nao abre.
      const unrewrapped = vaultV1.sealScoped(
        'left-behind-secret-1234',
        fixture.connectionScope,
      );
      await expect(
        vaultV2Only.resolve(unrewrapped, fixture.connectionScope),
      ).rejects.toThrow('Referência de segredo');

      // Idempotencia: rodar de novo nao re-sela nada e continua drenado.
      const again = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(again.totals.rewrapped).toBe(0);
      expect(again.totals.byVersionAfter).toEqual({ v2: 4, v9: 1 });
      expect(again.previousKeyDrained).toBe(true);

      // Trilha de auditoria do rewrap: uma entrada (a rodada vazia nao audita).
      const audits = await prisma.auditLog.findMany({
        where: { tenantId, action: 'secret.rewrapped' },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0].metadata).toMatchObject({
        requestedBy: 'spec-operator',
        fromVersion: 1,
        toVersion: 2,
      });
    },
  );

  ti(
    'adia conexao com trabalho em voo e converge na rodada seguinte',
    async () => {
      const fixture = await createFixtures();
      await prisma.integrationSyncRun.create({
        data: {
          id: randomUUID(),
          tenantId,
          branchId,
          connectionId: fixture.connection.id,
          stream: 'fiscal-documents',
          trigger: 'spec',
          status: IntegrationSyncRunStatus.PENDING,
        },
      });

      const service = rewrapService(vaultV2);
      const deferred = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      // Os refs da conexao ocupada ficam para a proxima rodada; os do endpoint
      // (sem trigger de fonte) sao re-selados normalmente.
      expect(deferred.previousKeyDrained).toBe(false);
      const connectionTargets = deferred.targets.filter((target) =>
        target.target.startsWith('IntegrationConnection.'),
      );
      expect(
        connectionTargets.reduce((sum, target) => sum + target.deferredBusy, 0),
      ).toBe(2);
      const busyConnection =
        await prisma.integrationConnection.findUniqueOrThrow({
          where: { id: fixture.connection.id },
        });
      expect(busyConnection.secretRef).toMatch(/^scoped:v1:/);

      // Sem downtime: a ref adiada continua legivel via dual-key.
      await expect(
        vaultV2.resolve(busyConnection.secretRef!, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.connectionSecret.value);

      await prisma.integrationSyncRun.deleteMany({
        where: { tenantId, connectionId: fixture.connection.id },
      });
      const converged = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(converged.previousKeyDrained).toBe(true);
      const settled = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      expect(settled.secretRef).toMatch(/^scoped:v2:/);
      expect(settled).toMatchObject({
        executionRevision: 1,
        status: IntegrationConnectionStatus.ACTIVE,
        webhookSecretRevision: 0,
      });
    },
  );

  ti(
    'TOCTOU fechado: rewrap serializa com criacao de run em voo pelo advisory lock do sync',
    async () => {
      const fixture = await createFixtures();
      const service = rewrapService(vaultV2);
      const runId = randomUUID();

      // Simula start()/replay() do ciclo de sync na forma exata do TOCTOU: a
      // transacao segura o MESMO advisory lock, mas so insere o run DEPOIS que o
      // rewrap ja passou (sem enxergar nada) pelo busy-check. O insert do run
      // nunca tranca a linha da conexao por conta propria antes disso — sem o
      // advisory lock no rewrap, o busy-check conta zero, os refs sao re-selados
      // por cima do start em andamento, e um run que commitasse antes do UPDATE
      // de secretRef seria FAILED pelo trigger de troca-de-fonte com
      // INTEGRATION_CONNECTION_REVISION_MISMATCH.
      let releaseStart!: () => void;
      const startHold = new Promise<void>((resolve) => {
        releaseStart = resolve;
      });
      let signalLocked!: () => void;
      const startLocked = new Promise<void>((resolve) => {
        signalLocked = resolve;
      });
      const startTransaction = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${`integration-sync:${fixture.connection.id}`}, 0)) IS NULL AS "locked"
        `;
          signalLocked();
          await startHold;
          await tx.integrationSyncRun.create({
            data: {
              id: runId,
              tenantId,
              branchId,
              connectionId: fixture.connection.id,
              stream: 'fiscal-documents',
              trigger: 'spec-concurrent-start',
              status: IntegrationSyncRunStatus.PENDING,
            },
          });
        },
        { timeout: 15_000 },
      );

      await startLocked;
      const rewrapPromise = service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      // A janela: 300ms em que um rewrap SEM o advisory lock passa pelo
      // busy-check sem ver nada e re-sela; com o lock ele fica bloqueado aqui
      // atras do start ate o run existir — e ai adia a conexao.
      await sleep(300);
      releaseStart();
      await startTransaction;
      const report = await rewrapPromise;

      // O run criado na janela sobrevive intacto: nunca foi FAILED pelo trigger.
      const run = await prisma.integrationSyncRun.findUniqueOrThrow({
        where: { id: runId },
      });
      expect(run.status).toBe(IntegrationSyncRunStatus.PENDING);
      expect(run.errorCode).toBeNull();

      // E a conexao ocupada foi ADIADA, nao re-selada por cima do run em voo.
      const connection = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      expect(connection.secretRef).toMatch(/^scoped:v1:/);
      const connectionTargets = report.targets.filter((target) =>
        target.target.startsWith('IntegrationConnection.'),
      );
      expect(
        connectionTargets.reduce((sum, target) => sum + target.deferredBusy, 0),
      ).toBe(2);
      expect(report.previousKeyDrained).toBe(false);

      await prisma.integrationSyncRun.deleteMany({ where: { tenantId } });
    },
  );

  // Prazo proprio: sozinho o arquivo inteiro roda em ~3 s, mas na suite de
  // integracao completa, numa maquina pequena, este teste passou dos 5 s
  // padrao do Jest duas vezes seguidas (11/10/2026) sem nada errado nele.
  it('gate de drenagem: fatia por tenant nao autoriza revogar o env global e drained vacuo recusa', async () => {
    // Versoes proprias deste teste (v11/v12) para o veredito GLOBAL nao
    // colidir com refs de outras fixtures no mesmo schema descartavel.
    const vaultV11 = vault({
      SECRETS_MASTER_KEY: 'dd'.repeat(32),
      version: 11,
    });
    const vaultV12 = vault({
      SECRETS_MASTER_KEY: 'ee'.repeat(32),
      version: 12,
      previous: 'dd'.repeat(32),
      previousVersion: 11,
    });
    const vaultV12Only = vault({
      SECRETS_MASTER_KEY: 'ee'.repeat(32),
      version: 12,
    });

    const otherTenantId = randomUUID();
    const otherBranchId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: otherTenantId,
        name: 'Vault gate tenant',
        slug: `vault-gate-${randomUUID()}`,
      },
    });
    await fixture.runInTenant(otherTenantId, () =>
      prisma.branch.create({
        data: {
          id: otherBranchId,
          tenantId: otherTenantId,
          name: 'Filial',
          slug: `filial-${randomUUID()}`,
        },
      }),
    );
    try {
      for (const target of [
        { tenantId, branchId },
        { tenantId: otherTenantId, branchId: otherBranchId },
      ]) {
        await fixture.runInTenant(target.tenantId, () =>
          prisma.integrationConnection.create({
            data: {
              id: randomUUID(),
              publicId: randomUUID(),
              tenantId: target.tenantId,
              branchId: target.branchId,
              provider: 'nuvem-fiscal',
              displayName: 'Conexao v11',
              mode: IntegrationMode.SHADOW_READ_ONLY,
              status: IntegrationConnectionStatus.DRAFT,
              config: {},
              secretRef: vaultV11.sealScoped(`gate-secret-${randomUUID()}`, {
                tenantId: target.tenantId,
                branchId: target.branchId,
                provider: 'nuvem-fiscal',
              }),
            },
          }),
        );
      }

      const tenantScopeSpy = jest.spyOn(fixture.tenantContext, 'runWithTenant');
      const systemScopeSpy = jest.spyOn(
        fixture.tenantContext,
        'runWithSystemScope',
      );
      const service = rewrapService(vaultV12);
      const tenantReport = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(systemScopeSpy).not.toHaveBeenCalled();
      expect(tenantScopeSpy).toHaveBeenCalledWith(
        tenantId,
        expect.any(Function),
      );
      // A fatia varrida drenou — e exatamente por isso o exit 0 sobre ela
      // seria mentira: previousKeyDrained so fala do que foi varrido.
      expect(tenantReport.tenantFilter).toBe(tenantId);
      expect(tenantReport.previousKeyDrained).toBe(true);
      expect(drainGateFailure(tenantReport)).toContain('TODOS os tenants');

      // O veredito de revogacao e GLOBAL: a segunda passada sem filtro (a que
      // o CLI roda quando --tenant esta presente) ainda ve refs v11 vivas.
      const globalReport = await service.run({
        execute: false,
        requestedBy: 'spec-operator',
        tenantId: null,
      });
      expect(globalReport.tenantFilter).toBeNull();
      expect(globalReport.previousKeyDrained).toBe(false);
      expect(drainGateFailure(globalReport)).toContain('NAO pode ser revogada');

      // Drena o resto e o gate global libera.
      await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId: otherTenantId,
      });
      const drained = await service.run({
        execute: false,
        requestedBy: 'spec-operator',
        tenantId: null,
      });
      expect(drained.tenantFilter).toBeNull();
      expect(drained.previousKeyDrained).toBe(true);
      expect(drainGateFailure(drained)).toBeNull();

      // Vacuo: sem PREVIOUS no ambiente, refs remanescentes viram versao
      // desconhecida e "drenado" nao prova nada — o gate recusa em vez de dar
      // verde depois da chave ja removida.
      const vacuous = await rewrapService(vaultV12Only).run({
        execute: false,
        requestedBy: 'spec-operator',
        tenantId: null,
      });
      expect(vacuous.previousKeyVersion).toBeNull();
      expect(vacuous.previousKeyDrained).toBe(true);
      expect(drainGateFailure(vacuous)).toContain(
        'SECRETS_MASTER_KEY_PREVIOUS',
      );

      // A capability global dura somente o SELECT de IDs raiz. Cada fatia,
      // inclusive a filtrada, volta a um TenantScope próprio antes de tocar
      // conexões, endpoints ou auditoria.
      expect(systemScopeSpy).toHaveBeenCalled();
      for (const [request] of systemScopeSpy.mock.calls) {
        expect(request).toMatchObject({
          name: 'secret-rewrap-discovery',
          owner: 'SecretRewrapService.listTenantIds',
        });
      }
      const scopedTenantIds = tenantScopeSpy.mock.calls.map(([id]) => id);
      expect(scopedTenantIds).toContain(tenantId);
      expect(scopedTenantIds).toContain(otherTenantId);
    } finally {
      await fixture.runInTenant(otherTenantId, async () => {
        await prisma.integrationConnection.deleteMany({
          where: { tenantId: otherTenantId },
        });
        await prisma.auditLog.deleteMany({
          where: { tenantId: otherTenantId },
        });
        await prisma.branch.deleteMany({ where: { tenantId: otherTenantId } });
        await prisma.tenant.deleteMany({ where: { id: otherTenantId } });
      });
    }
  }, 20_000);

  ti(
    'FAULT_INJECTION: KMS cai no meio da conexao — nenhuma das duas refs e re-selada (nada parcial) e ambas continuam abrindo com v1',
    async () => {
      const fixture = await createFixtures();
      const kms = fakeKms();
      const resolver = new SecretResolverService(new ConfigService({}), kms);
      const service = rewrapService(resolver);

      // Ordem dos pedidos de chave na conexao: abrir secretRef (v1), selar
      // (v2), abrir webhookSecretRef (v1), selar (v2). O KMS cai no 4o pedido
      // — a PRIMEIRA ref ja estava re-selada em memoria quando a segunda falha.
      kms.failNext('ok', 'ok', 'ok', 'upstream');
      const report = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });

      const connectionTargets = report.targets.filter((target) =>
        target.target.startsWith('IntegrationConnection.'),
      );
      expect(
        connectionTargets.reduce((sum, target) => sum + target.unreadable, 0),
      ).toBe(2);
      expect(
        connectionTargets.reduce((sum, target) => sum + target.rewrapped, 0),
      ).toBe(0);
      expect(report.previousKeyDrained).toBe(false);

      // NADA PARCIAL: a ref que ja tinha sido re-selada em memoria NAO foi
      // gravada sozinha — a transacao da conexao e tudo-ou-nada.
      const connection = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      expect(connection.secretRef).toBe(fixture.connection.secretRef);
      expect(connection.webhookSecretRef).toBe(
        fixture.connection.webhookSecretRef,
      );
      expect(connection).toMatchObject({
        executionRevision: 1,
        status: IntegrationConnectionStatus.ACTIVE,
        webhookSecretRevision: 0,
      });
      // Os endpoints (fora da transacao que caiu) seguiram normalmente.
      const endpoint = await prisma.webhookEndpoint.findUniqueOrThrow({
        where: { id: fixture.endpoint.id },
      });
      expect(endpoint.secretRef).toMatch(/^scoped:v2:/);
      expect(endpoint.nextSecretRef).toMatch(/^scoped:v2:/);

      // A versao anterior continua VALIDA: dual-key abre as refs v1 intactas.
      await expect(
        resolver.resolve(connection.secretRef!, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.connectionSecret.value);
      await expect(
        resolver.resolve(connection.webhookSecretRef!, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.webhookSecret.value);
      await expect(
        resolver.resolve(endpoint.secretRef, fixture.endpointScope),
      ).resolves.toBe(fixture.canaries.endpointSecret.value);

      // Nenhuma trilha de auditoria com contagem de conexao: nada foi re-selado la.
      const audits = await prisma.auditLog.findMany({
        where: { tenantId, action: 'secret.rewrapped' },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0].metadata).toMatchObject({
        rewrapped: {
          'WebhookEndpoint.secretRef': 1,
          'WebhookEndpoint.nextSecretRef': 1,
        },
      });

      // KMS de volta: a rodada seguinte converge sem tocar no que ja estava em v2.
      const converged = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(converged.totals.rewrapped).toBe(2);
      expect(converged.totals.unreadable).toBe(0);
      expect(converged.previousKeyDrained).toBe(true);
      const settled = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      expect(settled.secretRef).toMatch(/^scoped:v2:/);
      expect(settled.webhookSecretRef).toMatch(/^scoped:v2:/);
      await expect(
        vaultV2Only.resolve(settled.secretRef!, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.connectionSecret.value);
    },
  );

  ti(
    'FAULT_INJECTION: KMS cai depois da conexao — o re-selado abre com v2, o nao alcancado abre com v1, e a rodada seguinte converge',
    async () => {
      const fixture = await createFixtures();
      const kms = fakeKms();
      const resolver = new SecretResolverService(new ConfigService({}), kms);
      const service = rewrapService(resolver);

      // 4 pedidos bons (a conexao inteira) e depois o KMS some de vez.
      kms.failNext('ok', 'ok', 'ok', 'ok', 'timeout', 'timeout');
      const report = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(report.totals.rewrapped).toBe(2);
      expect(report.totals.unreadable).toBe(2);
      expect(report.previousKeyDrained).toBe(false);

      const connection = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      const endpoint = await prisma.webhookEndpoint.findUniqueOrThrow({
        where: { id: fixture.endpoint.id },
      });
      expect(connection.secretRef).toMatch(/^scoped:v2:/);
      expect(connection.webhookSecretRef).toMatch(/^scoped:v2:/);
      expect(endpoint.secretRef).toBe(fixture.endpoint.secretRef);
      expect(endpoint.nextSecretRef).toBe(fixture.endpoint.nextSecretRef);

      // Os dois lados abrem no cofre dual-key: nada ficou ilegivel.
      await expect(
        resolver.resolve(connection.secretRef!, fixture.connectionScope),
      ).resolves.toBe(fixture.canaries.connectionSecret.value);
      await expect(
        resolver.resolve(endpoint.secretRef, fixture.endpointScope),
      ).resolves.toBe(fixture.canaries.endpointSecret.value);
      await expect(
        resolver.resolve(endpoint.nextSecretRef!, fixture.endpointScope),
      ).resolves.toBe(fixture.canaries.nextSecret.value);

      const converged = await service.run({
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      });
      expect(converged.totals.rewrapped).toBe(2);
      expect(converged.previousKeyDrained).toBe(true);
      expect(drainGateFailure({ ...converged, tenantFilter: null })).toBeNull();
    },
  );

  ti(
    'REPLAY_IDEMPOTENCY: a mesma rotacao v1->v2 executada 2x em sequencia e 2x em paralelo re-sela cada ref exatamente uma vez — nunca v3, nunca ilegivel',
    async () => {
      const fixture = await createFixtures();
      const kms = fakeKms();
      const resolver = new SecretResolverService(new ConfigService({}), kms);
      const service = rewrapService(resolver);
      const command = {
        execute: true,
        requestedBy: 'spec-operator',
        tenantId,
      };

      // Replay em PARALELO: duas execucoes do mesmo comando disputam as
      // mesmas linhas. O advisory lock + FOR UPDATE (conexao) e a guarda
      // otimista (endpoint) garantem que cada ref e re-selada UMA vez.
      const [first, second] = await Promise.all([
        service.run(command),
        service.run(command),
      ]);
      expect(first.totals.rewrapped + second.totals.rewrapped).toBe(4);
      expect(first.totals.unreadable + second.totals.unreadable).toBe(0);

      // Replay em SEQUENCIA: nada mais a fazer, nenhuma escrita.
      const third = await service.run(command);
      expect(third.totals.rewrapped).toBe(0);
      expect(third.totals.byVersionAfter).toEqual({ v2: 4, v9: 1 });
      expect(third.previousKeyDrained).toBe(true);

      // Cada pedido de chave ao KMS foi v1 (abrir) ou v2 (selar) — nunca
      // uma terceira versao nasceu do replay.
      const versions = new Set(kms.keyForCalls().map((call) => call.version));
      expect([...versions].sort()).toEqual([1, 2]);
      // O que e garantido e o que foi ESCRITO (4 re-selagens, acima), nao o
      // numero de aberturas: o endpoint usa guarda otimista DEPOIS de abrir,
      // entao o replay paralelo pode abrir a mesma ref duas vezes e gravar uma.
      expect(
        kms.keyForCalls().filter((call) => call.version === 1).length,
      ).toBeGreaterThanOrEqual(4);

      const connection = await prisma.integrationConnection.findUniqueOrThrow({
        where: { id: fixture.connection.id },
      });
      const endpoint = await prisma.webhookEndpoint.findUniqueOrThrow({
        where: { id: fixture.endpoint.id },
      });
      for (const [ref, scope, expected] of [
        [
          connection.secretRef!,
          fixture.connectionScope,
          fixture.canaries.connectionSecret.value,
        ],
        [
          connection.webhookSecretRef!,
          fixture.connectionScope,
          fixture.canaries.webhookSecret.value,
        ],
        [
          endpoint.secretRef,
          fixture.endpointScope,
          fixture.canaries.endpointSecret.value,
        ],
        [
          endpoint.nextSecretRef!,
          fixture.endpointScope,
          fixture.canaries.nextSecret.value,
        ],
      ] as const) {
        expect(ref).toMatch(/^scoped:v2:/);
        await expect(vaultV2Only.resolve(ref, scope)).resolves.toBe(expected);
      }
      expect(connection).toMatchObject({
        executionRevision: 1,
        status: IntegrationConnectionStatus.ACTIVE,
        webhookSecretRevision: 0,
      });

      // Auditoria: uma entrada por execucao que re-selou algo (no maximo 2),
      // e a soma das contagens auditadas e exatamente 4.
      const audits = await prisma.auditLog.findMany({
        where: { tenantId, action: 'secret.rewrapped' },
      });
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(audits.length).toBeLessThanOrEqual(2);
      const audited = audits.reduce((sum, audit) => {
        const counts = (audit.metadata as { rewrapped: Record<string, number> })
          .rewrapped;
        return sum + Object.values(counts).reduce((a, b) => a + b, 0);
      }, 0);
      expect(audited).toBe(4);
    },
  );

  it('proibe rewrap tenant-wide quando o canario seleciona somente uma filial', async () => {
    const branchCanaryContext = new TenantContextService(
      new ConfigService({
        NODE_ENV: 'test',
        TENANT_GUARD_MODE: 'canary',
        TENANT_GUARD_CANARY_SCOPES: JSON.stringify({
          version: 1,
          change_id: 'SEC-REWRAP-BRANCH-CANARY',
          scopes: [
            {
              tenant_id: tenantId,
              branch_id: branchId,
              action: 'enforce',
            },
          ],
        }),
      }),
    );
    const service = new SecretRewrapService(
      prisma,
      vaultV2,
      new AuditLogService(prisma),
      branchCanaryContext,
    );

    // O rewrap percorre todas as filiais do tenant. Entrar com branchId=null
    // nao pode ampliar o canario de uma filial nem alegar enforcement: a
    // policy recusa antes de executar o callback que faria o primeiro SELECT.
    await expect(
      service.run({
        execute: false,
        requestedBy: 'spec-operator',
        tenantId,
      }),
    ).rejects.toThrow('TENANT_GUARD_CANARY_BRANCH_CONTEXT_REQUIRED');
  });

  ti(
    'cadastro iFood gerenciado concorrente retoma um unico DRAFT com cota um e segredo auditado',
    async () => {
      const merchantId = randomUUID();
      const secret = canary('managed-ifood-platform');
      const connections = new IntegrationConnectionsService(
        prisma,
        { get: () => ({ mode: 'READ_ONLY', contractVersion: 1 }) } as never,
        {
          resolveWithin: () => Promise.resolve({ enabled: true, limit: 1 }),
        } as never,
        vaultV2,
        new AuditLogService(prisma),
        undefined,
        new ConfigService({
          NODE_ENV: 'production',
          IFOOD_PLATFORM_CLIENT_ID: 'synthetic-platform-app',
          IFOOD_PLATFORM_CLIENT_SECRET: secret.value,
        }),
      );
      const input = {
        tenantId,
        branchId,
        merchantId,
        actorId: 'spec-admin',
        displayName: 'Minha loja',
      };
      const result = await Promise.all([
        connections.createManagedIfoodConnection(input),
        connections.createManagedIfoodConnection({
          ...input,
          merchantId: merchantId.toUpperCase(),
        }),
      ]);
      expect(result[0].publicId).toBe(result[1].publicId);
      expect(result.map((row) => row.status)).toEqual(['DRAFT', 'DRAFT']);
      expect(
        await prisma.integrationConnection.count({ where: { tenantId } }),
      ).toBe(1);
      const stored = await prisma.integrationConnection.findFirstOrThrow({
        where: { tenantId },
      });
      expect(stored.config).toMatchObject({
        merchantId,
        clientId: 'synthetic-platform-app',
      });
      expect(stored.secretRef).toBeTruthy();
      await expect(
        vaultV2.resolve(stored.secretRef!, {
          tenantId,
          branchId,
          provider: 'ifood',
        }),
      ).resolves.toBe(secret.value);
      expect(
        await prisma.integrationProductionGrant.count({ where: { tenantId } }),
      ).toBe(0);
      expect(
        await prisma.providerCommandJournal.count({ where: { tenantId } }),
      ).toBe(0);
      expect(
        await prisma.integrationSyncRun.count({ where: { tenantId } }),
      ).toBe(0);
      const sealed = await prisma.auditLog.findMany({
        where: { tenantId, action: 'secret.sealed' },
      });
      expect(sealed).toHaveLength(1);
      expect(JSON.stringify({ result, sealed })).not.toContain(secret.value);
      expect(JSON.stringify(result)).not.toContain(stored.secretRef!);

      await prisma.integrationConnection.update({
        where: { id: stored.id },
        data: { status: 'PAUSED', displayName: 'Escolha preservada' },
      });
      const resumed = await connections.createManagedIfoodConnection({
        ...input,
        displayName: 'Nao substituir',
      });
      expect(resumed).toMatchObject({
        publicId: stored.publicId,
        status: 'PAUSED',
        displayName: 'Escolha preservada',
      });
      expect(
        await prisma.auditLog.count({
          where: { tenantId, action: 'secret.sealed' },
        }),
      ).toBe(1);
    },
  );

  ti(
    'gate fail-closed: nenhuma superficie contem segredo legivel — e o scan PEGA vazamento plantado',
    async () => {
      const fixture = await createFixtures();
      const audit = new AuditLogService(prisma);

      // Exercita as superficies de verdade: acesso privilegiado auditado +
      // rotacao completa, com stdout/stderr capturados durante a execucao.
      const connections = new IntegrationConnectionsService(
        prisma,
        { get: () => ({}) } as never,
        {} as never,
        vaultV2,
        audit,
      );
      const { output, result: report } = await withCapturedOutput(async () => {
        await connections.registerSecret({
          tenantId,
          branchId,
          provider: 'nuvem-fiscal',
          secret: fixture.canaries.registeredSecret.value,
          actorId: 'spec-admin',
        });
        return rewrapService(vaultV2).run({
          execute: true,
          requestedBy: 'spec-operator',
          tenantId,
        });
      });
      expect(report.totals.rewrapped).toBe(4);

      const canaries = Object.values(fixture.canaries);
      const surfaces = await collectSurfaces(output, JSON.stringify(report));
      assertNoSecretLeaks(surfaces, canaries);

      // RED: vaza de proposito (metadata de auditoria com o valor em claro)...
      const leakedId = randomUUID();
      await prisma.auditLog.create({
        data: {
          id: leakedId,
          tenantId,
          action: 'debug.dump',
          entity: 'Debug',
          metadata: { note: fixture.canaries.connectionSecret.value },
        },
      });
      const leakedSurfaces = await collectSurfaces(
        output,
        JSON.stringify(report),
      );
      const findings = scanForSecretLeaks(leakedSurfaces, canaries);
      expect(findings).toContainEqual({
        source: 'dump:AuditLog',
        secret: 'connection-secret',
        encoding: 'raw',
      });
      expect(() => assertNoSecretLeaks(leakedSurfaces, canaries)).toThrow(
        'SECRET_LEAK_DETECTED',
      );

      // ...e remove o vazamento: o MESMO scan volta a provar limpeza.
      await prisma.auditLog.deleteMany({ where: { id: leakedId, tenantId } });
      assertNoSecretLeaks(
        await collectSurfaces(output, JSON.stringify(report)),
        canaries,
      );
    },
  );

  ti(
    'rewraps customer recovery and device receipts without leaking or reviving concurrently removed envelopes',
    async () => {
      const accountId = randomUUID(),
        profileId = randomUUID(),
        deviceId = randomUUID();
      await prisma.storeCustomerAccount.create({
        data: { tenantId, id: accountId, phoneE164: '+5511988885555' },
      });
      const profile = {
        id: profileId,
        tenantId,
        accountId,
        merchantAccountRef: 'wallet-merchant',
        environment: 'sandbox',
      };
      const profileScope = paymentProfileRecoveryScope(profile);
      const deviceScope = {
        tenantId,
        branchId: deviceId,
        provider: 'store-customer-device-rotation',
      };
      const email = 'recovery-canary@example.test',
        rotation = `rotation-canary-${randomUUID()}`;
      const profileRef = vaultV1.sealScoped(email, profileScope);
      const deviceRef = vaultV1.sealScoped(rotation, deviceScope);
      await prisma.storeCustomerPaymentProfile.create({
        data: {
          ...profile,
          consentAt: new Date(),
          providerRecoveryEmailRef: profileRef,
          providerCreateAttemptedAt: new Date(),
        },
      });
      await prisma.storeCustomerDeviceSession.create({
        data: {
          id: deviceId,
          tenantId,
          accountId,
          refreshTokenHash: 'a'.repeat(64),
          csrfTokenHash: 'b'.repeat(64),
          expiresAt: new Date(Date.now() + 60000),
          rotationSecretRef: deviceRef,
          rotationValidUntil: new Date(Date.now() + 30000),
        },
      });
      const preview = await rewrapService(vaultV2).run({
        execute: false,
        requestedBy: 'customer-rewrap-test',
        tenantId,
      });
      expect(preview.totals.byVersionAfter).toEqual({ v1: 2 });
      expect(preview.previousKeyDrained).toBe(false);
      const first = await rewrapService(vaultV2).run({
        execute: true,
        requestedBy: 'customer-rewrap-test',
        tenantId,
      });
      expect(first.totals.rewrapped).toBe(2);
      expect(first.previousKeyDrained).toBe(true);
      const savedProfile =
        await prisma.storeCustomerPaymentProfile.findFirstOrThrow({
          where: { tenantId, id: profileId },
        });
      const savedDevice =
        await prisma.storeCustomerDeviceSession.findFirstOrThrow({
          where: { tenantId, id: deviceId },
        });
      await expect(
        vaultV2Only.resolve(
          savedProfile.providerRecoveryEmailRef!,
          profileScope,
        ),
      ).resolves.toBe(email);
      await expect(
        vaultV2Only.resolve(savedDevice.rotationSecretRef!, deviceScope),
      ).resolves.toBe(rotation);
      for (const delta of [
        { tenantId: randomUUID() },
        { accountId: randomUUID() },
        { id: randomUUID() },
        { merchantAccountRef: 'foreign' },
        { environment: 'production' },
      ]) {
        await expect(
          vaultV2Only.resolve(
            savedProfile.providerRecoveryEmailRef!,
            paymentProfileRecoveryScope({ ...profile, ...delta }),
          ),
        ).rejects.toThrow();
      }
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, action: 'secret.rewrapped' },
      });
      expect(JSON.stringify({ first, audit })).not.toContain(email);
      expect(JSON.stringify({ first, audit })).not.toContain(rotation);
      expect(JSON.stringify(audit)).not.toContain(profileRef);
      // Revocation after snapshot but before CAS must win over the key rotation.
      await prisma.storeCustomerDeviceSession.updateMany({
        where: { tenantId, id: deviceId },
        data: { rotationSecretRef: deviceRef },
      });
      const resolver = new SecretResolverService(
        new ConfigService({}),
        fakeKms(),
      );
      const resolve = resolver.resolve.bind(resolver);
      jest.spyOn(resolver, 'resolve').mockImplementation(async (ref, scope) => {
        if (ref === deviceRef)
          await prisma.storeCustomerDeviceSession.updateMany({
            where: { tenantId, id: deviceId },
            data: {
              rotationSecretRef: null,
              rotationValidUntil: null,
              revokedAt: new Date(),
            },
          });
        return resolve(ref, scope);
      });
      const concurrent = await rewrapService(resolver).run({
        execute: true,
        requestedBy: 'customer-rewrap-test',
        tenantId,
      });
      expect(concurrent.totals.skippedConcurrent).toBe(1);
      expect(
        (
          await prisma.storeCustomerDeviceSession.findFirstOrThrow({
            where: { tenantId, id: deviceId },
          })
        ).rotationSecretRef,
      ).toBeNull();
      expect(
        (
          await rewrapService(vaultV2).run({
            execute: false,
            requestedBy: 'customer-rewrap-test',
            tenantId,
          })
        ).previousKeyDrained,
      ).toBe(true);
      await prisma.storeCustomerAccount.deleteMany({
        where: { tenantId, id: accountId },
      });
    },
  );

  /** KMS falso ja promovido para v2 com v1 ainda legivel (N-1). */
  function fakeKms() {
    return new FakeMasterKeyProvider(
      { current: 2, previous: 1 },
      { 1: KEY_V1, 2: KEY_V2 },
    );
  }

  function rewrapService(resolver: SecretResolverService) {
    return new SecretRewrapService(
      prisma,
      resolver,
      new AuditLogService(prisma),
      fixture.tenantContext,
    );
  }

  async function createFixtures() {
    const canaries = {
      connectionSecret: canary('connection-secret'),
      webhookSecret: canary('webhook-secret'),
      endpointSecret: canary('endpoint-secret'),
      nextSecret: canary('next-secret'),
      strandedSecret: canary('stranded-secret'),
      registeredSecret: canary('registered-secret'),
    } satisfies Record<string, LeakScanSecret>;

    const connectionScope = {
      tenantId,
      branchId,
      provider: 'nuvem-fiscal',
    };
    const connectionId = randomUUID();
    await prisma.integrationConnection.create({
      data: {
        id: connectionId,
        publicId: randomUUID(),
        tenantId,
        branchId,
        provider: 'nuvem-fiscal',
        displayName: 'Fiscal principal',
        mode: IntegrationMode.SHADOW_READ_ONLY,
        status: IntegrationConnectionStatus.ACTIVE,
        config: {},
        secretRef: vaultV1.sealScoped(
          canaries.connectionSecret.value,
          connectionScope,
        ),
        webhookSecretRef: vaultV1.sealScoped(
          canaries.webhookSecret.value,
          connectionScope,
        ),
      },
    });
    const cursorId = randomUUID();
    await prisma.integrationSyncCursor.create({
      data: {
        id: cursorId,
        tenantId,
        branchId,
        connectionId,
        stream: 'fiscal-documents',
        cursor: 'cursor-token',
        watermark: new Date('2026-08-01T00:00:00.000Z'),
        version: 3,
      },
    });

    // Ref selada por versao que NAO e N nem N-1: inventario, nunca rewrap.
    const strandedConnectionId = randomUUID();
    await prisma.integrationConnection.create({
      data: {
        id: strandedConnectionId,
        publicId: randomUUID(),
        tenantId,
        branchId,
        provider: 'fixture-br-pos',
        displayName: 'Ref orfa',
        mode: IntegrationMode.SHADOW_READ_ONLY,
        status: IntegrationConnectionStatus.DRAFT,
        config: {},
        secretRef: vaultV9.sealScoped(canaries.strandedSecret.value, {
          tenantId,
          branchId,
          provider: 'fixture-br-pos',
        }),
      },
    });

    const applicationId = randomUUID();
    await prisma.partnerApplication.create({
      data: {
        id: applicationId,
        tenantId,
        branchId,
        name: 'Partner app',
        status: 'ACTIVE',
      },
    });
    const endpointId = randomUUID();
    const endpointScope = webhookSecretScope({
      tenantId,
      branchId,
      endpointId,
    });
    await prisma.webhookEndpoint.create({
      data: {
        id: endpointId,
        tenantId,
        branchId,
        applicationId,
        url: 'https://partner.example.com/hooks',
        secretRef: vaultV1.sealScoped(
          canaries.endpointSecret.value,
          endpointScope,
        ),
        signingKeyId: 'key-1',
        nextSecretRef: vaultV1.sealScoped(
          canaries.nextSecret.value,
          endpointScope,
        ),
        nextSigningKeyId: 'key-2',
        nextActivatesAt: new Date(Date.now() + 3_600_000),
      },
    });

    const connection = await prisma.integrationConnection.findUniqueOrThrow({
      where: { id: connectionId },
      select: { id: true, secretRef: true, webhookSecretRef: true },
    });
    const endpoint = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: endpointId },
      select: { id: true, secretRef: true, nextSecretRef: true },
    });
    return {
      canaries,
      connectionScope,
      cursorId,
      strandedConnectionId,
      connection: {
        id: connection.id,
        secretRef: connection.secretRef!,
        webhookSecretRef: connection.webhookSecretRef!,
      },
      endpointScope,
      endpoint: {
        id: endpoint.id,
        secretRef: endpoint.secretRef,
        nextSecretRef: endpoint.nextSecretRef!,
      },
    };
  }

  async function collectSurfaces(
    capturedOutput: string,
    reportJson: string,
  ): Promise<LeakScanSource[]> {
    const [audits, events, outbox, connections, endpoints, cursors] =
      await Promise.all([
        prisma.auditLog.findMany({ where: { tenantId } }),
        prisma.eventStoreEntry.findMany({ where: { tenantId } }),
        prisma.outboxEvent.findMany({ where: { tenantId } }),
        prisma.integrationConnection.findMany({ where: { tenantId } }),
        prisma.webhookEndpoint.findMany({ where: { tenantId } }),
        prisma.integrationSyncCursor.findMany({ where: { tenantId } }),
      ]);
    return [
      { source: 'dump:AuditLog', content: jsonDump(audits) },
      { source: 'dump:EventStoreEntry', content: jsonDump(events) },
      { source: 'dump:OutboxEvent', content: jsonDump(outbox) },
      { source: 'dump:IntegrationConnection', content: jsonDump(connections) },
      { source: 'dump:WebhookEndpoint', content: jsonDump(endpoints) },
      { source: 'dump:IntegrationSyncCursor', content: jsonDump(cursors) },
      { source: 'logs:captured-output', content: capturedOutput },
      { source: 'report:rewrap', content: reportJson },
    ];
  }
});

function canary(label: string): LeakScanSecret {
  return { label, value: `canary-${label}-${randomUUID()}` };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function vault(input: {
  SECRETS_MASTER_KEY: string;
  version: number;
  previous?: string;
  previousVersion?: number;
}): SecretResolverService {
  return new SecretResolverService(
    new ConfigService({
      SECRETS_MASTER_KEY: input.SECRETS_MASTER_KEY,
      SECRETS_MASTER_KEY_VERSION: input.version,
      ...(input.previous
        ? {
            SECRETS_MASTER_KEY_PREVIOUS: input.previous,
            SECRETS_MASTER_KEY_PREVIOUS_VERSION: input.previousVersion,
          }
        : {}),
    }),
  );
}

function jsonDump(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === 'bigint' ? entry.toString() : entry,
  );
}

type CapturedWrite = (
  chunk: string | Uint8Array,
  ...rest: unknown[]
) => boolean;

async function withCapturedOutput<T>(
  operation: () => Promise<T>,
): Promise<{ result: T; output: string }> {
  const chunks: string[] = [];
  const stdoutWrite: CapturedWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite: CapturedWrite = process.stderr.write.bind(process.stderr);
  const capture =
    (original: CapturedWrite): CapturedWrite =>
    (chunk, ...rest) => {
      chunks.push(
        typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'),
      );
      return original(chunk, ...rest);
    };
  process.stdout.write = capture(stdoutWrite);
  process.stderr.write = capture(stderrWrite);
  try {
    const result = await operation();
    return { result, output: chunks.join('') };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

function databaseConfig(connectionString: string): NestConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as NestConfigService;
}
