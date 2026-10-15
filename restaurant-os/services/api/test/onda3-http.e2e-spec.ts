import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  IntegrationRecordOperation,
  OnboardingRunStatus,
  OnboardingStepStatus,
  SubscriptionStatus,
  UserStatus,
} from '@prisma/client';
import cookieParser from 'cookie-parser';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';
import { IntegrationSyncService } from '../src/integrations/integration-sync.service';

jest.setTimeout(120_000);

const TENANT_A_ID = '11111111-1111-4111-8111-111111111111';
const TENANT_B_ID = '11111111-1111-4111-8111-111111111112';
const BRANCH_A_ID = '44444444-4444-4444-8444-444444444441';
const BRANCH_B_ID = '44444444-4444-4444-8444-444444444442';
const SUPERADMIN_ID = '22222222-2222-4222-8222-222222222222';
const MANAGER_ID = '55555555-5555-4555-8555-555555555551';
const LIMITED_ID = '55555555-5555-4555-8555-555555555552';
const SUPERADMIN_EMAIL = 'superadmin.e2e@mawall.invalid';
const MANAGER_EMAIL = 'onda3.manager.e2e@mawall.invalid';
const LIMITED_EMAIL = 'onda3.limited.e2e@mawall.invalid';
const TENANT_B_RUN_ID = '66666666-6666-4666-8666-666666666661';
const TENANT_B_APPLICATION_ID = '77777777-7777-4777-8777-777777777771';
const TENANT_B_CONNECTION_PUBLIC_ID = '88888888-8888-4888-8888-888888888881';

const MANAGER = {
  id: MANAGER_ID,
  tenantId: TENANT_A_ID,
  branchId: BRANCH_A_ID,
  email: MANAGER_EMAIL,
} as const;

const LIMITED = {
  id: LIMITED_ID,
  tenantId: TENANT_A_ID,
  branchId: BRANCH_A_ID,
  email: LIMITED_EMAIL,
} as const;

const SUPERADMIN = {
  id: SUPERADMIN_ID,
  tenantId: TENANT_A_ID,
  branchId: null,
  email: SUPERADMIN_EMAIL,
} as const;

const TEST_ENVIRONMENT = {
  PARTNER_API_ENABLED: 'true',
  PARTNER_API_KEY_PEPPER: 'onda3-http-e2e-partner-api-pepper-2026-07-14',
  PARTNER_CURSOR_SECRET: 'onda3-http-e2e-partner-cursor-secret-2026-07-14',
  PARTNER_API_MAX_PAGE_SIZE: '50',
  // The HTTP lifecycle is exercised without booting an external Kafka broker.
  // The capability is enabled in ConfigService only after AppModule bootstrap.
  WEBHOOKS_ENABLED: 'false',
  SECRETS_MASTER_KEY: '22'.repeat(32),
  SECRETS_MASTER_KEY_VERSION: '1',
  MFA_STEP_UP_TTL_SECONDS: '300',
  // The worker boundary is invoked explicitly to avoid a scheduler race:
  // BACKGROUND_JOBS_MODE=off means no queue producer and no scheduled tick,
  // so INTEGRATION_SYNC_ENABLED=true cannot start a background sync here.
  // Both integration flags stay declared because the release-capability guard
  // resolves INTEGRATION_WRITES_ENABLED only when the sync gate is also true;
  // outside production this is a legitimate test profile.
  BACKGROUND_JOBS_MODE: 'off',
  INTEGRATION_SYNC_ENABLED: 'true',
  INTEGRATION_WRITES_ENABLED: 'true',
} as const;

type TestIdentity = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
};

/**
 * O kernel idempotente exige `Idempotency-Key` em toda mutacao com policy
 * `http`. Cada request deste spec e um comando NOVO, entao cada chamada recebe
 * uma chave propria — reutilizar a chave transformaria a segunda tentativa em
 * replay do receipt e o teste deixaria de exercitar o handler.
 */
let idempotencySequence = 0;
function nextIdempotencyKey(label: string) {
  idempotencySequence += 1;
  return `onda3-http-e2e-${label}-${idempotencySequence}`;
}

describe('Onda 3 HTTP control plane (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let jwt: JwtService;
  let config: ConfigService;
  let integrationSync: IntegrationSyncService;
  const originalEnvironment: Record<string, string | undefined> = {};

  beforeAll(async () => {
    applyTestEnvironment();
    try {
      const { AppModule } =
        jest.requireActual<typeof import('../src/app.module')>(
          '../src/app.module',
        );
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      app = moduleFixture.createNestApplication();
      app.setGlobalPrefix('api');
      app.use(cookieParser());
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
      );
      await app.init();

      prisma = app.get(PrismaService);
      tenantContext = app.get(TenantContextService);
      jwt = app.get(JwtService);
      config = app.get(ConfigService);
      integrationSync = app.get(IntegrationSyncService);
      config.set('WEBHOOKS_ENABLED', 'true');
      await seedControlPlane();
    } catch (error) {
      restoreEnvironment();
      throw error;
    }
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } finally {
      restoreEnvironment();
    }
  });

  it('autentica pelo contexto corrente e falha fechado para sessao revogada, tenant forjado e permissao ausente', async () => {
    await request(app.getHttpServer())
      .get('/api/commercial/subscription')
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/commercial/subscription')
      .set(
        'Authorization',
        `Bearer ${await tokenFor(MANAGER, { authVersion: 2 })}`,
      )
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/commercial/subscription')
      .set(
        'Authorization',
        `Bearer ${await tokenFor(MANAGER, {
          tenantId: TENANT_B_ID,
          branchId: BRANCH_B_ID,
        })}`,
      )
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/commercial/subscription')
      .set('Authorization', `Bearer ${await tokenFor(LIMITED)}`)
      .expect(403);

    const authorized = await request(app.getHttpServer())
      .get('/api/commercial/subscription')
      .set('Authorization', `Bearer ${await tokenFor(MANAGER)}`)
      .expect(200);
    const subscription = requireRecord(
      requireRecord(jsonBody(authorized), 'commercial response').subscription,
      'subscription',
    );
    expect(subscription.planCode).toBe('FOUNDATION_TRIAL');
    expect(subscription.status).toBe(SubscriptionStatus.ACTIVE);
  });

  it('entrega o Impact Cockpit por tenant/filial e rejeita permissao, outra filial e janela futura', async () => {
    await request(app.getHttpServer())
      .get('/api/impact/cockpit?from=2026-07-01&to=2026-07-01')
      .set('Authorization', `Bearer ${await tokenFor(LIMITED)}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(
        `/api/impact/cockpit?from=2026-07-01&to=2026-07-01&branchId=${BRANCH_B_ID}`,
      )
      .set('Authorization', `Bearer ${await tokenFor(MANAGER)}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/impact/cockpit?from=2999-01-01&to=2999-01-01')
      .set('Authorization', `Bearer ${await tokenFor(MANAGER)}`)
      .expect(400);

    const response = await request(app.getHttpServer())
      .get('/api/impact/cockpit?from=2026-07-01&to=2026-07-01')
      .set('Authorization', `Bearer ${await tokenFor(MANAGER)}`)
      .expect(200);
    const body = requireRecord(jsonBody(response), 'impact response');
    expect(body.tenantId).toBe(TENANT_A_ID);
    expect(body.branchId).toBe(BRANCH_A_ID);
    expect(requireRecord(body.semantics, 'impact semantics')).toMatchObject({
      impactLabel: 'ESTIMATE_AND_OBSERVATIONAL_ASSOCIATION',
      causalClaim: false,
    });
    expect(requireArray(body.metrics, 'impact metrics')).not.toHaveLength(0);
  });

  it('protege mutacao comercial por superadmin e step-up MFA recente sem bypass do guard', () =>
    tenantContext.runWithTenant(TENANT_A_ID, async () => {
      const now = Date.now();
      const body = {
        planCode: 'FOUNDATION_TRIAL',
        planVersion: 1,
        status: 'ACTIVE',
        startsAt: new Date(now - 24 * 60 * 60_000).toISOString(),
        currentPeriodStart: new Date(now - 60_000).toISOString(),
        currentPeriodEnd: new Date(now + 30 * 24 * 60 * 60_000).toISOString(),
        idempotencyKey: 'onda3-http-e2e-subscription-v2',
      };
      const currentBefore = await currentSubscriptionId(TENANT_A_ID);

      await request(app.getHttpServer())
        .post(`/api/platform/tenants/${TENANT_A_ID}/commercial/subscription`)
        .set(
          'Authorization',
          `Bearer ${await tokenFor(MANAGER, { stepUp: true })}`,
        )
        .send(body)
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/platform/tenants/${TENANT_A_ID}/commercial/subscription`)
        .set('Authorization', `Bearer ${await tokenFor(SUPERADMIN)}`)
        .send(body)
        .expect(403)
        .expect((response) => {
          expect(requireRecord(jsonBody(response), 'step-up error').code).toBe(
            'MFA_STEP_UP_REQUIRED',
          );
        });

      await request(app.getHttpServer())
        .post(`/api/platform/tenants/${TENANT_A_ID}/commercial/subscription`)
        .set(
          'Authorization',
          `Bearer ${await tokenFor(SUPERADMIN, {
            stepUp: true,
            mfaVerifiedAt: Math.floor(Date.now() / 1_000) - 600,
          })}`,
        )
        .send(body)
        .expect(403);
      expect(await currentSubscriptionId(TENANT_A_ID)).toBe(currentBefore);

      const assigned = await request(app.getHttpServer())
        .post(`/api/platform/tenants/${TENANT_A_ID}/commercial/subscription`)
        .set(
          'Authorization',
          `Bearer ${await tokenFor(SUPERADMIN, { stepUp: true })}`,
        )
        .set('Idempotency-Key', nextIdempotencyKey('commercial-subscription'))
        .send(body)
        .expect(201);
      const assignedBody = requireRecord(
        jsonBody(assigned),
        'assigned subscription',
      );
      expect(assignedBody.status).toBe(SubscriptionStatus.ACTIVE);
      expect(assignedBody.id).not.toBe(currentBefore);

      const summary = await request(app.getHttpServer())
        .get('/api/commercial/entitlements')
        .set('Authorization', `Bearer ${await tokenFor(MANAGER)}`)
        .expect(200);
      const entitlements = requireArray(
        jsonBody(summary),
        'commercial entitlements',
      );
      expect(
        entitlements.some(
          (entry) =>
            requireRecord(entry, 'entitlement').capability ===
            'onboarding.guided',
        ),
      ).toBe(true);
    }));

  // Guard enforce: `seedGoLiveFacts` escreve fixtures do tenant A com prisma
  // direto no meio do fluxo, entao o corpo roda inteiro em TenantScope.
  it('executa onboarding real, recusa carimbo do cliente, isola run de outro tenant e trava go-live sem emissor fiscal homologado', () =>
    tenantContext.runWithTenant(TENANT_A_ID, async () => {
      const token = await tokenFor(MANAGER);
      const started = await request(app.getHttpServer())
        .post('/api/onboarding/start')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-start'))
        .send({
          targetAt: new Date(Date.now() + 14 * 24 * 60 * 60_000).toISOString(),
        })
        .expect(201);
      const run = requireRecord(jsonBody(started), 'onboarding run');
      const runId = requireString(run.id, 'onboarding run id');
      const steps = requireArray(run.steps, 'onboarding steps').map((entry) =>
        requireRecord(entry, 'onboarding step'),
      );
      const requiredKeys = steps
        .filter((step) => step.required === true)
        .map((step) => requireString(step.key, 'onboarding step key'));

      // Lista LITERAL, e nao `STANDARD_ONBOARDING_STEPS` importado do produto:
      // um contrato que le a mesma constante que valida nao consegue reprovar
      // nada. Mudar o blueprint tem que obrigar a revisar esta linha — foi
      // exatamente o que faltou quando `payments_setup` e `fiscal_setup` viraram
      // obrigatorios e este spec continuou pedindo 6 etapas. Desde 15/10/2026
      // a nota fiscal e opcional (decisao do dono: comecar a usar em horas).
      expect(requiredKeys).toEqual([
        'business_profile',
        'branch_operations',
        'catalog',
        'team_access',
        'payments_setup',
        'impact_baseline',
        'go_live_review',
      ]);

      // O cliente NAO carimba conclusao. Quem conclui uma etapa e o verificador
      // de sistema, que le fatos do proprio banco; a UI enviando `COMPLETED`
      // (com ou sem evidencia bem formada) e recusada em conflito.
      await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/${requiredKeys[0]}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-step'))
        .send({ status: 'COMPLETED' })
        .expect(409);
      await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/${requiredKeys[0]}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-step'))
        .send({
          status: 'COMPLETED',
          evidence: {
            kind: 'EXTERNAL_REFERENCE',
            capturedAt: new Date().toISOString(),
            summary: 'Carimbo fabricado pela UI.',
            reference: 'onda3-http-e2e',
          },
        })
        .expect(409);

      // Etapa obrigatoria tambem nao pode ser ignorada.
      await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/${requiredKeys[0]}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-step'))
        .send({ status: 'SKIPPED' })
        .expect(409);

      // Isolamento: nem a atualizacao nem o verificador enxergam o run do outro
      // tenant, mesmo com o id correto em maos.
      await request(app.getHttpServer())
        .post(`/api/onboarding/${TENANT_B_RUN_ID}/steps/business_profile`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-foreign'))
        .send({ status: 'IN_PROGRESS' })
        .expect(400);
      await request(app.getHttpServer())
        .post(
          `/api/onboarding/${TENANT_B_RUN_ID}/steps/business_profile/verify`,
        )
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-foreign'))
        .send({})
        .expect(400);

      // Sem os fatos no sistema o verificador BLOQUEIA em vez de concluir, e o
      // run inteiro cai para BLOCKED.
      const blocked = await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/catalog/verify`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-verify'))
        .send({})
        .expect(201);
      expect(stepOf(blocked, 'catalog')).toMatchObject({
        status: OnboardingStepStatus.BLOCKED,
        completedAt: null,
      });
      expect(
        requireString(
          stepOf(blocked, 'catalog').blockedReason,
          'catalog blocked reason',
        ),
      ).toContain('categoria');
      expect(requireRecord(jsonBody(blocked), 'blocked run').status).toBe(
        OnboardingRunStatus.BLOCKED,
      );

      await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/complete`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-complete'))
        .send({})
        .expect(409);

      await seedGoLiveFacts();

      // Com os fatos reais, o mesmo verificador conclui — sem nenhuma evidencia
      // vinda do cliente.
      for (const key of requiredKeys) {
        if (key === 'go_live_review') continue;
        const verified = await request(app.getHttpServer())
          .post(`/api/onboarding/${runId}/steps/${key}/verify`)
          .set('Authorization', `Bearer ${token}`)
          .set('Idempotency-Key', nextIdempotencyKey('onboarding-verify'))
          .send({})
          .expect(201);
        expect({ key, ...stepOf(verified, key) }).toMatchObject({
          key,
          status: OnboardingStepStatus.COMPLETED,
          blockedReason: null,
        });
        expect(
          requireRecord(stepOf(verified, key).evidence, `${key} evidence`).kind,
        ).toBe('SYSTEM_VERIFICATION');
      }

      // A nota fiscal ainda nao existe no MaWall, entao o verificador fiscal
      // nao passa; desde 15/10/2026 isso deixa a etapa opcional sem prova, e
      // nao trava a filial. A frase diz que e opcional e o que fazer.
      const fiscal = await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/fiscal_setup/verify`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-verify'))
        .send({})
        .expect(201);
      expect(stepOf(fiscal, 'fiscal_setup')).toMatchObject({
        status: OnboardingStepStatus.BLOCKED,
        required: false,
        completedAt: null,
      });
      expect(
        requireString(
          stepOf(fiscal, 'fiscal_setup').blockedReason,
          'fiscal blocked reason',
        ),
      ).toContain('opcional');
      expect(requireRecord(jsonBody(fiscal), 'fiscal run').status).not.toBe(
        OnboardingRunStatus.BLOCKED,
      );

      // O restaurante ignora a nota por enquanto: etapa opcional aceita.
      await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/fiscal_setup`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-step'))
        .send({ status: 'SKIPPED' })
        .expect(201);

      const goLive = await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/steps/go_live_review/verify`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-verify'))
        .send({})
        .expect(201);
      expect(stepOf(goLive, 'go_live_review')).toMatchObject({
        status: OnboardingStepStatus.COMPLETED,
        blockedReason: null,
      });

      // Todas as obrigatorias com evidencia de sistema: o onboarding conclui,
      // sem nota fiscal.
      await request(app.getHttpServer())
        .post(`/api/onboarding/${runId}/complete`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', nextIdempotencyKey('onboarding-complete'))
        .send({})
        .expect(201);

      const current = await request(app.getHttpServer())
        .get('/api/onboarding/current')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const currentBody = requireRecord(
        jsonBody(current),
        'current onboarding',
      );
      expect(currentBody.id).toBe(runId);
      expect(currentBody.status).toBe(OnboardingRunStatus.COMPLETED);
      expect(
        requireArray(currentBody.steps, 'current onboarding steps')
          .map((entry) => requireRecord(entry, 'current onboarding step'))
          .filter((step) => step.status === OnboardingStepStatus.COMPLETED)
          .map((step) => step.key),
      ).toEqual([
        'business_profile',
        'branch_operations',
        'catalog',
        'team_access',
        'payments_setup',
        'impact_baseline',
        'go_live_review',
      ]);
    }));

  // Guard enforce: o corpo usa prisma direto (fixtures/asserts do tenant A),
  // entao roda inteiro em TenantScope; cada request HTTP re-entra no proprio
  // escopo do lado do servidor sem conflito.
  it('fecha sync, assessment, replay integral e nova reconciliacao da integracao com tenant e step-up', () =>
    tenantContext.runWithTenant(TENANT_A_ID, async () => {
      const passwordToken = await tokenFor(MANAGER);
      const stepUpToken = await tokenFor(MANAGER, { stepUp: true });

      await request(app.getHttpServer())
        .get('/api/integrations/providers')
        .set('Authorization', `Bearer ${await tokenFor(LIMITED)}`)
        .expect(403);

      const providers = await request(app.getHttpServer())
        .get('/api/integrations/providers')
        .set('Authorization', `Bearer ${passwordToken}`)
        .expect(200);
      const fixtureProvider = requireArray(
        jsonBody(providers),
        'integration providers',
      )
        .map((provider) => requireRecord(provider, 'provider'))
        .find((provider) => provider.provider === 'fixture-br-pos');
      expect(fixtureProvider).toMatchObject({
        provider: 'fixture-br-pos',
        contractVersion: 1,
        supportedVersions: [1],
        streams: ['products'],
        baselineStreams: ['products'],
        mode: 'SHADOW_READ_ONLY',
      });

      const connectionBody = {
        provider: 'fixture-br-pos',
        displayName: 'PDV Fixture HTTP E2E',
        mode: IntegrationMode.SHADOW_READ_ONLY,
        config: {},
      };
      await request(app.getHttpServer())
        .post('/api/integrations/connections')
        .set('Authorization', `Bearer ${passwordToken}`)
        .send(connectionBody)
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/integrations/connections')
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-connection'))
        .send({ ...connectionBody, mode: 'WRITE' })
        .expect(400);

      const created = await request(app.getHttpServer())
        .post('/api/integrations/connections')
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-connection'))
        .send(connectionBody)
        .expect(201);
      const publicId = requireString(
        requireRecord(jsonBody(created), 'integration created').publicId,
        'integration public id',
      );
      expect(
        requireRecord(jsonBody(created), 'integration created')
          .adapterContractVersion,
      ).toBe(1);

      await request(app.getHttpServer())
        .post(
          `/api/integrations/connections/${TENANT_B_CONNECTION_PUBLIC_ID}/test`,
        )
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-test'))
        .send({})
        .expect(400);

      const health = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/test`)
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-test'))
        .send({})
        .expect(201);
      expect(
        requireRecord(jsonBody(health), 'integration health'),
      ).toMatchObject({
        ok: true,
        code: 'FIXTURE_READY',
      });

      const queued = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/sync/products`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-sync'))
        .send({})
        .expect(202);
      const queuedBody = requireRecord(jsonBody(queued), 'integration sync');
      expect(queuedBody).toMatchObject({
        status: 'PENDING',
        adapterVersion: 1,
        executionRevision: 1,
      });
      const syncRunId = requireString(queuedBody.id, 'integration sync run id');
      await expect(activeIntegrationRunCount()).resolves.toBe(1);

      const initialProcessed = await processPendingAsWorker(1);
      expect(initialProcessed).toHaveLength(1);
      expect(initialProcessed[0]).toMatchObject({
        id: syncRunId,
        status: 'SUCCEEDED',
        adapterVersion: 1,
        executionRevision: 1,
        replayFromStart: false,
        pagesProcessed: 1,
        sourceExhausted: true,
        received: 1,
        persisted: 1,
        deduplicated: 0,
        discarded: 0,
        tombstoned: 0,
      });
      await expect(activeIntegrationRunCount()).resolves.toBe(0);

      const persisted = await prisma.integrationConnection.findFirstOrThrow({
        where: { tenantId: TENANT_A_ID, branchId: BRANCH_A_ID, publicId },
      });
      expect(persisted).toMatchObject({
        status: IntegrationConnectionStatus.ACTIVE,
        adapterVersion: 1,
        executionRevision: 1,
        reconciliationRevision: 2,
      });
      const initialRecord =
        await prisma.integrationExternalRecord.findFirstOrThrow({
          where: {
            tenantId: TENANT_A_ID,
            branchId: BRANCH_A_ID,
            connectionId: persisted.id,
            syncRunId,
          },
        });
      expect(initialRecord).toMatchObject({
        sourceStream: 'products',
        adapterVersion: 1,
        executionRevision: 1,
        syncRunId,
        operation: IntegrationRecordOperation.UPSERT,
        externalId: 'fixture-product-1',
      });
      expect(initialRecord.committedAt).toBeInstanceOf(Date);
      const firstObservedReconciliationRevision =
        persisted.reconciliationRevision;

      await request(app.getHttpServer())
        .post(
          `/api/integrations/connections/${TENANT_B_CONNECTION_PUBLIC_ID}/reconcile`,
        )
        .set('Authorization', `Bearer ${passwordToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-reconcile'))
        .send({})
        .expect(400);

      const firstReconciliation = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/reconcile`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-reconcile'))
        .send({})
        .expect(201);
      const firstAssessment = requireRecord(
        jsonBody(firstReconciliation),
        'first reconciliation assessment',
      );
      expect(firstAssessment).toMatchObject({
        totalExternalIdentities: 1,
        reconciled: 0,
        missing: 1,
        drifted: 0,
        coverage: 0,
        sampleSufficient: true,
        baselineRunId: syncRunId,
        baselineComplete: true,
        gatePassed: false,
        adapterVersion: 1,
        executionRevision: 1,
      });
      const firstBaseline = requireRecord(
        requireArray(
          firstAssessment.baselineManifest,
          'first baseline manifest',
        )[0],
        'first baseline manifest entry',
      );
      expect(firstBaseline).toMatchObject({
        stream: 'products',
        runId: syncRunId,
      });
      expect(
        Number.isNaN(
          Date.parse(
            requireString(firstBaseline.finishedAt, 'baseline finished at'),
          ),
        ),
      ).toBe(false);
      const firstAssessmentId = requireString(
        firstAssessment.assessmentId,
        'first reconciliation assessment id',
      );
      await expect(
        prisma.integrationReconciliationAssessment.findFirstOrThrow({
          where: {
            id: firstAssessmentId,
            tenantId: TENANT_A_ID,
            branchId: BRANCH_A_ID,
            connectionId: persisted.id,
          },
        }),
      ).resolves.toMatchObject({
        adapterVersion: 1,
        executionRevision: 1,
        observedReconciliationRevision: firstObservedReconciliationRevision,
        baselineRunId: syncRunId,
        baselineComplete: true,
        gatePassed: false,
        missing: 1,
      });

      const mappedProduct = await prisma.product.create({
        data: {
          tenantId: TENANT_A_ID,
          branchId: BRANCH_A_ID,
          name: 'Produto demonstracao',
          priceCents: 1_000,
          isActive: true,
        },
      });
      const issuesBeforeMapping = await request(app.getHttpServer())
        .get(`/api/integrations/connections/${publicId}/reconciliation/issues`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .expect(200);
      const missingIssue = requireArray(
        jsonBody(issuesBeforeMapping),
        'integration issues before mapping',
      )
        .map((entry) => requireRecord(entry, 'integration issue'))
        .find(
          (issue) =>
            issue.issueType === 'MAPPING_MISSING' &&
            issue.externalId === 'fixture-product-1' &&
            issue.status === 'OPEN',
        );
      const missingIssueId = requireString(
        missingIssue?.id,
        'missing mapping issue id',
      );
      const mapped = await request(app.getHttpServer())
        .post(
          `/api/integrations/connections/${publicId}/reconciliation/issues/${missingIssueId}/map`,
        )
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-map-issue'))
        .send({
          localEntityId: mappedProduct.id,
          confirm: 'fixture-product-1',
          reason: 'Vincular o produto validado no fluxo HTTP da Onda 3.',
        })
        .expect(201);
      const mappedAssessment = requireRecord(
        requireRecord(jsonBody(mapped), 'mapped issue response').assessment,
        'mapped issue assessment',
      );
      expect(mappedAssessment).toMatchObject({
        totalExternalIdentities: 1,
        mapped: 1,
        reconciled: 1,
        missing: 0,
        drifted: 0,
        coverage: 1,
        baselineRunId: syncRunId,
        baselineComplete: true,
        gatePassed: true,
        executionRevision: 1,
      });

      await prisma.product.update({
        where: { id: mappedProduct.id },
        data: { priceCents: 999 },
      });
      const driftObservedReconciliationRevision = (
        await prisma.integrationConnection.findUniqueOrThrow({
          where: { id: persisted.id },
          select: { reconciliationRevision: true },
        })
      ).reconciliationRevision;
      const driftReconciliation = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/reconcile`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-reconcile'))
        .send({})
        .expect(201);
      const driftAssessment = requireRecord(
        jsonBody(driftReconciliation),
        'value drift assessment',
      );
      expect(driftAssessment).toMatchObject({
        totalExternalIdentities: 1,
        mapped: 1,
        reconciled: 0,
        missing: 0,
        drifted: 1,
        coverage: 0,
        baselineRunId: syncRunId,
        baselineComplete: true,
        gatePassed: false,
        executionRevision: 1,
      });
      const driftAssessmentId = requireString(
        driftAssessment.assessmentId,
        'value drift assessment id',
      );
      await expect(
        prisma.integrationReconciliationAssessment.findUniqueOrThrow({
          where: { id: driftAssessmentId },
        }),
      ).resolves.toMatchObject({
        observedReconciliationRevision: driftObservedReconciliationRevision,
        executionRevision: 1,
        reconciled: 0,
        missing: 0,
        drifted: 1,
        gatePassed: false,
      });
      const driftIssues = await request(app.getHttpServer())
        .get(`/api/integrations/connections/${publicId}/reconciliation/issues`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .expect(200);
      const valueDriftIssue = requireArray(
        jsonBody(driftIssues),
        'integration value drift issues',
      )
        .map((entry) => requireRecord(entry, 'integration issue'))
        .find((issue) => issue.issueType === 'LOCAL_VALUE_DRIFT');
      expect(valueDriftIssue).toMatchObject({
        severity: 'CRITICAL',
        status: 'OPEN',
        executionRevision: 1,
        externalId: 'fixture-product-1',
        expected: {
          name: 'Produto demonstracao',
          priceCents: 1_000,
          active: true,
        },
        actual: {
          name: 'Produto demonstracao',
          priceCents: 999,
          active: true,
        },
      });

      const blockedBeforeReplay = await integrationDataHealth(
        passwordToken,
        publicId,
      );
      expect(
        requireRecord(
          blockedBeforeReplay.reconciliation,
          'blocked reconciliation',
        ),
      ).toMatchObject({
        status: 'BLOCKED',
        assessmentId: driftAssessmentId,
        gatePassed: false,
        drifted: 1,
      });

      const removedProduct = await prisma.product.create({
        data: {
          tenantId: TENANT_A_ID,
          branchId: BRANCH_A_ID,
          name: 'Produto ausente do proximo snapshot',
          priceCents: 1_500,
          isActive: true,
        },
      });
      await prisma.integrationExternalRecord.create({
        data: {
          tenantId: TENANT_A_ID,
          branchId: BRANCH_A_ID,
          connectionId: persisted.id,
          syncRunId: null,
          sourceStream: 'products',
          entityType: IntegrationEntityType.PRODUCT,
          externalId: 'fixture-product-removed',
          operation: IntegrationRecordOperation.UPSERT,
          adapterVersion: 1,
          executionRevision: 1,
          schemaVersion: 1,
          payload: {
            name: 'Produto ausente do proximo snapshot',
            priceCents: 1_500,
            active: true,
          },
          checksum: 'f'.repeat(64),
          sourceUpdatedAt: new Date('2026-01-02T00:00:00.000Z'),
          committedAt: new Date(),
        },
      });
      const removedMapping = await prisma.integrationMapping.create({
        data: {
          tenantId: TENANT_A_ID,
          branchId: BRANCH_A_ID,
          connectionId: persisted.id,
          executionRevision: 1,
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: 'fixture-product-removed',
          localEntityType: 'Product',
          localEntityId: removedProduct.id,
          createdBy: MANAGER_ID,
        },
      });

      // `1` is the fixture adapter's real relative cursor (the next offset).
      const replayCheckpoint = '1';
      const replayWatermark = new Date('2026-07-14T12:00:00.000Z');
      const cursorBeforeReplay = await prisma.integrationSyncCursor.update({
        where: {
          connectionId_stream: {
            connectionId: persisted.id,
            stream: 'products',
          },
        },
        data: { cursor: replayCheckpoint, watermark: replayWatermark },
      });

      const replayBody = {
        confirm: publicId,
        reason: 'Reprocessar integralmente apos validar o assessment HTTP.',
      };
      await request(app.getHttpServer())
        .post(
          `/api/integrations/connections/${TENANT_B_CONNECTION_PUBLIC_ID}/replay/products`,
        )
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-replay'))
        .send({ ...replayBody, confirm: TENANT_B_CONNECTION_PUBLIC_ID })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/replay/products`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .send(replayBody)
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/replay/products`)
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-replay'))
        .send({ ...replayBody, confirm: 'identificador-incorreto' })
        .expect(400);

      const replayQueued = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/replay/products`)
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-replay'))
        .send(replayBody)
        .expect(202);
      const replayQueuedBody = requireRecord(
        jsonBody(replayQueued),
        'integration replay',
      );
      const replayRunId = requireString(
        replayQueuedBody.id,
        'integration replay run id',
      );
      expect(replayQueuedBody).toMatchObject({
        status: 'PENDING',
        adapterVersion: 1,
        executionRevision: 1,
        replayFromStart: true,
        cursorBefore: replayCheckpoint,
      });
      await expect(
        prisma.integrationSyncCursor.findUniqueOrThrow({
          where: {
            connectionId_stream: {
              connectionId: persisted.id,
              stream: 'products',
            },
          },
        }),
      ).resolves.toMatchObject({
        cursor: null,
        watermark: null,
        version: cursorBeforeReplay.version + 1,
      });

      const staleWhilePending = await integrationDataHealth(
        passwordToken,
        publicId,
      );
      expect(
        requireRecord(
          staleWhilePending.reconciliation,
          'pending replay reconciliation',
        ).status,
      ).toBe('STALE');
      expect(
        requireRecord(staleWhilePending.lastRun, 'pending replay run'),
      ).toMatchObject({ id: replayRunId, status: 'PENDING' });
      await expect(activeIntegrationRunCount()).resolves.toBe(1);

      const replayProcessed = await processPendingAsWorker(1);
      expect(replayProcessed).toHaveLength(1);
      expect(replayProcessed[0]).toMatchObject({
        id: replayRunId,
        status: 'SUCCEEDED',
        adapterVersion: 1,
        executionRevision: 1,
        replayFromStart: true,
        cursorBefore: replayCheckpoint,
        cursorAfter: null,
        pagesProcessed: 1,
        sourceExhausted: true,
        received: 1,
        persisted: 1,
        deduplicated: 0,
        discarded: 0,
        tombstoned: 1,
      });
      await expect(activeIntegrationRunCount()).resolves.toBe(0);
      const replayRecords = await prisma.integrationExternalRecord.findMany({
        where: {
          tenantId: TENANT_A_ID,
          branchId: BRANCH_A_ID,
          connectionId: persisted.id,
          syncRunId: replayRunId,
        },
        orderBy: [{ operation: 'asc' }, { externalId: 'asc' }],
      });
      expect(replayRecords).toHaveLength(2);
      expect(
        replayRecords.find(
          (record) =>
            record.operation === IntegrationRecordOperation.UPSERT &&
            record.externalId === 'fixture-product-1',
        ),
      ).toMatchObject({
        sourceStream: 'products',
        adapterVersion: 1,
        executionRevision: 1,
      });
      expect(
        replayRecords.find(
          (record) =>
            record.operation === IntegrationRecordOperation.UPSERT &&
            record.externalId === 'fixture-product-1',
        )?.committedAt,
      ).toBeInstanceOf(Date);
      const tombstone = replayRecords.find(
        (record) =>
          record.operation === IntegrationRecordOperation.DELETE &&
          record.externalId === 'fixture-product-removed',
      );
      expect(tombstone).toMatchObject({
        sourceStream: 'products',
        adapterVersion: 1,
        executionRevision: 1,
        payload: {
          reason: 'snapshot_absent',
          authoritativeRunId: replayRunId,
        },
      });
      expect(tombstone?.committedAt).toBeInstanceOf(Date);
      expect(tombstone?.sourceUpdatedAt?.getTime()).toBeGreaterThan(
        new Date('2026-01-02T00:00:00.000Z').getTime(),
      );
      const archivedRemovedMapping =
        await prisma.integrationMapping.findUniqueOrThrow({
          where: { id: removedMapping.id },
        });
      expect(archivedRemovedMapping).toMatchObject({
        executionRevision: 1,
        archiveReason: 'source_snapshot_tombstone',
      });
      expect(archivedRemovedMapping.archivedAt).toBeInstanceOf(Date);
      await expect(
        prisma.integrationSyncCursor.findUniqueOrThrow({
          where: {
            connectionId_stream: {
              connectionId: persisted.id,
              stream: 'products',
            },
          },
        }),
      ).resolves.toMatchObject({
        cursor: null,
        watermark: new Date(0),
        version: cursorBeforeReplay.version + 2,
      });

      const staleAfterReplay = await integrationDataHealth(
        passwordToken,
        publicId,
      );
      expect(
        requireRecord(
          staleAfterReplay.reconciliation,
          'processed replay reconciliation',
        ),
      ).toMatchObject({
        status: 'STALE',
        assessmentId: driftAssessmentId,
        gatePassed: false,
        drifted: 1,
      });
      expect(
        requireRecord(staleAfterReplay.lastRun, 'processed replay run'),
      ).toMatchObject({ id: replayRunId, status: 'SUCCEEDED' });

      const secondObservedReconciliationRevision = (
        await prisma.integrationConnection.findUniqueOrThrow({
          where: { id: persisted.id },
          select: { reconciliationRevision: true },
        })
      ).reconciliationRevision;
      const secondReconciliation = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/reconcile`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-reconcile'))
        .send({})
        .expect(201);
      const secondAssessment = requireRecord(
        jsonBody(secondReconciliation),
        'second reconciliation assessment',
      );
      const secondAssessmentId = requireString(
        secondAssessment.assessmentId,
        'second reconciliation assessment id',
      );
      expect(secondAssessmentId).not.toBe(firstAssessmentId);
      expect(secondAssessment).toMatchObject({
        totalExternalIdentities: 1,
        mapped: 1,
        reconciled: 0,
        missing: 0,
        drifted: 1,
        coverage: 0,
        baselineRunId: replayRunId,
        baselineComplete: true,
        gatePassed: false,
        executionRevision: 1,
      });
      await expect(
        prisma.integrationReconciliationAssessment.findFirstOrThrow({
          where: {
            id: secondAssessmentId,
            tenantId: TENANT_A_ID,
            branchId: BRANCH_A_ID,
            connectionId: persisted.id,
          },
        }),
      ).resolves.toMatchObject({
        executionRevision: 1,
        observedReconciliationRevision: secondObservedReconciliationRevision,
        baselineRunId: replayRunId,
        baselineComplete: true,
        missing: 0,
        drifted: 1,
        gatePassed: false,
      });

      const blockedAfterReconciliation = await integrationDataHealth(
        passwordToken,
        publicId,
      );
      expect(
        requireRecord(
          blockedAfterReconciliation.reconciliation,
          're-evaluated reconciliation',
        ),
      ).toMatchObject({
        status: 'BLOCKED',
        assessmentId: secondAssessmentId,
        gatePassed: false,
        missing: 0,
        drifted: 1,
      });
      expect(
        requireRecord(
          blockedAfterReconciliation.lastRun,
          'reconciled replay run',
        ),
      ).toMatchObject({ id: replayRunId, status: 'SUCCEEDED' });
      await expect(
        prisma.integrationReconciliationAssessment.count({
          where: {
            tenantId: TENANT_A_ID,
            branchId: BRANCH_A_ID,
            connectionId: persisted.id,
          },
        }),
      ).resolves.toBe(4);
      await expect(
        prisma.auditLog.findFirstOrThrow({
          where: {
            tenantId: TENANT_A_ID,
            branchId: BRANCH_A_ID,
            userId: MANAGER_ID,
            entityId: persisted.id,
            action: 'integration.sync.replay_requested',
          },
        }),
      ).resolves.toMatchObject({
        before: {
          cursor: replayCheckpoint,
          cursorVersion: cursorBeforeReplay.version,
        },
        after: {
          runId: replayRunId,
          cursor: null,
          cursorVersion: cursorBeforeReplay.version + 1,
          adapterVersion: 1,
        },
        metadata: { reason: replayBody.reason },
      });

      const beforeSourceRevision =
        await prisma.integrationConnection.findUniqueOrThrow({
          where: { id: persisted.id },
          select: {
            executionRevision: true,
            reconciliationRevision: true,
            status: true,
          },
        });
      const cursorBeforeSourceRevision =
        await prisma.integrationSyncCursor.findUniqueOrThrow({
          where: {
            connectionId_stream: {
              connectionId: persisted.id,
              stream: 'products',
            },
          },
        });
      const revisionTwoConfig = {
        syncPageSize: 1,
        syncMaxPages: 1,
        fixtureRecords: [
          {
            entityType: 'PRODUCT',
            externalId: 'fixture-product-revision-2-a',
            operation: 'UPSERT',
            schemaVersion: 1,
            sourceUpdatedAt: '2026-07-14T12:00:00.000Z',
            payload: { name: 'Produto revisionado A', priceCents: 2_000 },
          },
          {
            entityType: 'PRODUCT',
            externalId: 'fixture-product-revision-2-b',
            operation: 'UPSERT',
            schemaVersion: 1,
            sourceUpdatedAt: '2026-07-14T12:01:00.000Z',
            payload: { name: 'Produto revisionado B', priceCents: 3_000 },
          },
        ],
      };
      const sourceRevision = await request(app.getHttpServer())
        .patch(`/api/integrations/connections/${publicId}`)
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-update'))
        .send({ config: revisionTwoConfig })
        .expect(200);
      const sourceRevisionBody = requireRecord(
        jsonBody(sourceRevision),
        'source revision response',
      );
      expect(sourceRevisionBody).toMatchObject({
        adapterVersion: 1,
        executionRevision: beforeSourceRevision.executionRevision + 1,
        reconciliationRevision: beforeSourceRevision.reconciliationRevision + 1,
        status: IntegrationConnectionStatus.DRAFT,
        lastErrorCode: 'INTEGRATION_SOURCE_REVALIDATION_REQUIRED',
      });
      await expect(
        prisma.integrationSyncCursor.findUniqueOrThrow({
          where: {
            connectionId_stream: {
              connectionId: persisted.id,
              stream: 'products',
            },
          },
        }),
      ).resolves.toMatchObject({
        cursor: null,
        watermark: null,
        version: cursorBeforeSourceRevision.version + 1,
      });
      await expect(
        prisma.auditLog.findFirstOrThrow({
          where: {
            tenantId: TENANT_A_ID,
            branchId: BRANCH_A_ID,
            userId: MANAGER_ID,
            entityId: persisted.id,
            action: 'integration.source.revision_changed',
          },
          orderBy: { createdAt: 'desc' },
        }),
      ).resolves.toMatchObject({
        before: {
          executionRevision: beforeSourceRevision.executionRevision,
          adapterVersion: 1,
        },
        after: {
          executionRevision: beforeSourceRevision.executionRevision + 1,
          adapterVersion: 1,
          cursorReset: true,
          activeRunsFenced: true,
        },
        metadata: { configChanged: true },
      });

      await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/test`)
        .set('Authorization', `Bearer ${stepUpToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-test'))
        .send({})
        .expect(201);
      const revisionTwoQueued = await request(app.getHttpServer())
        .post(`/api/integrations/connections/${publicId}/sync/products`)
        .set('Authorization', `Bearer ${passwordToken}`)
        .set('Idempotency-Key', nextIdempotencyKey('integration-sync'))
        .send({})
        .expect(202);
      const revisionTwoQueuedBody = requireRecord(
        jsonBody(revisionTwoQueued),
        'revision two sync run',
      );
      const failedRunId = requireString(
        revisionTwoQueuedBody.id,
        'revision two sync run id',
      );
      expect(revisionTwoQueuedBody).toMatchObject({
        status: 'PENDING',
        adapterVersion: 1,
        executionRevision: beforeSourceRevision.executionRevision + 1,
        replayFromStart: false,
        cursorBefore: null,
      });
      const cursorBeforeFailedRun =
        await prisma.integrationSyncCursor.findUniqueOrThrow({
          where: {
            connectionId_stream: {
              connectionId: persisted.id,
              stream: 'products',
            },
          },
        });
      await expect(activeIntegrationRunCount()).resolves.toBe(1);

      const failedProcessed = await processPendingAsWorker(1);
      expect(failedProcessed).toHaveLength(1);
      expect(failedProcessed[0]).toMatchObject({
        id: failedRunId,
        status: 'FAILED',
        adapterVersion: 1,
        executionRevision: beforeSourceRevision.executionRevision + 1,
        replayFromStart: false,
        cursorBefore: null,
        cursorAfter: '1',
        pagesProcessed: 1,
        sourceExhausted: false,
        received: 1,
        persisted: 0,
        deduplicated: 0,
        discarded: 1,
        tombstoned: 0,
        errorCode: 'INTEGRATION_PAGE_GUARD_REACHED',
      });
      await expect(activeIntegrationRunCount()).resolves.toBe(0);
      await expect(
        prisma.integrationExternalRecord.count({
          where: { connectionId: persisted.id, syncRunId: failedRunId },
        }),
      ).resolves.toBe(0);
      await expect(
        prisma.integrationSyncCursor.findUniqueOrThrow({
          where: {
            connectionId_stream: {
              connectionId: persisted.id,
              stream: 'products',
            },
          },
        }),
      ).resolves.toMatchObject({
        cursor: null,
        watermark: null,
        version: cursorBeforeFailedRun.version,
      });
      await expect(
        prisma.integrationConnection.findUniqueOrThrow({
          where: { id: persisted.id },
        }),
      ).resolves.toMatchObject({
        executionRevision: beforeSourceRevision.executionRevision + 1,
        status: IntegrationConnectionStatus.DEGRADED,
        lastErrorCode: 'INTEGRATION_PAGE_GUARD_REACHED',
      });
      const failedHealth = await integrationDataHealth(passwordToken, publicId);
      expect(
        requireRecord(failedHealth.lastRun, 'failed sync run'),
      ).toMatchObject({ id: failedRunId, status: 'FAILED' });
      expect(
        requireRecord(
          failedHealth.reconciliation,
          'stale reconciliation after source revision',
        ),
      ).toMatchObject({
        status: 'STALE',
        assessmentId: secondAssessmentId,
        gatePassed: false,
      });
    }));

  it('emite credencial uma vez e aplica autenticacao, scopes, quota e isolamento na Partner API', () =>
    tenantContext.runWithTenant(TENANT_A_ID, async () => {
      const passwordToken = await tokenFor(MANAGER);
      const stepUpToken = await tokenFor(MANAGER, { stepUp: true });
      const applicationBody = {
        name: 'Partner HTTP E2E',
        description: 'Contrato publico da Onda 3',
        scopes: ['branches:read', 'orders:read'],
        environment: 'test',
      };

      await request(app.getHttpServer())
        .get('/api/v1/branches')
        .expect(401)
        .expect((response) => {
          expect(response.get('content-type')).toContain(
            'application/problem+json',
          );
          expect(
            requireRecord(jsonBody(response), 'partner auth error').status,
          ).toBe(401);
        });

      await request(app.getHttpServer())
        .post('/api/partner-applications')
        .set('Authorization', `Bearer ${passwordToken}`)
        .send(applicationBody)
        .expect(403);

      const created = await request(app.getHttpServer())
        .post('/api/partner-applications')
        .set('Authorization', `Bearer ${stepUpToken}`)
        .send(applicationBody)
        .expect(201);
      expect(created.get('cache-control')).toContain('no-store');
      const createdBody = requireRecord(
        jsonBody(created),
        'partner application response',
      );
      const application = requireRecord(
        createdBody.application,
        'partner application',
      );
      const credential = requireRecord(
        createdBody.credential,
        'partner credential',
      );
      const applicationId = requireString(
        application.id,
        'partner application id',
      );
      const apiKey = requireString(credential.key, 'partner api key');
      expect(credential.displayedOnce).toBe(true);

      const branches = await request(app.getHttpServer())
        .get('/api/v1/branches')
        .set('x-api-key', apiKey)
        .expect(200);
      const branchData = requireArray(
        requireRecord(jsonBody(branches), 'partner branches response').data,
        'partner branches',
      );
      expect(branchData).toHaveLength(1);
      expect(requireRecord(branchData[0], 'partner branch').id).toBe(
        BRANCH_A_ID,
      );
      expect(
        branchData.some(
          (entry) => requireRecord(entry, 'partner branch').id === BRANCH_B_ID,
        ),
      ).toBe(false);

      await request(app.getHttpServer())
        .get('/api/v1/products')
        .set('x-api-key', apiKey)
        .expect(403)
        .expect((response) => {
          expect(
            requireRecord(jsonBody(response), 'scope error'),
          ).toMatchObject({
            status: 403,
            type: 'https://restaurant-os.dev/problems/insufficient-scope',
          });
        });

      await request(app.getHttpServer())
        .get(`/api/v1/branches?branchId=${BRANCH_B_ID}`)
        .set('x-api-key', apiKey)
        .expect(400);

      const storedApplication =
        await prisma.partnerApplication.findFirstOrThrow({
          where: { id: applicationId, tenantId: TENANT_A_ID },
        });
      expect(storedApplication.branchId).toBe(BRANCH_A_ID);
      await expect(
        prisma.usageEvent.count({
          where: {
            tenantId: TENANT_A_ID,
            metric: 'partner_api.requests.monthly',
          },
        }),
      ).resolves.toBeGreaterThanOrEqual(1);
    }));

  it('protege lifecycle de webhook por step-up, bloqueia app de outro tenant e retorna segredo no-store', async () => {
    const passwordToken = await tokenFor(MANAGER);
    const stepUpToken = await tokenFor(MANAGER, { stepUp: true });
    const partner = await request(app.getHttpServer())
      .post('/api/partner-applications')
      .set('Authorization', `Bearer ${stepUpToken}`)
      .send({
        name: 'Webhook Owner HTTP E2E',
        scopes: ['branches:read'],
        environment: 'test',
      })
      .expect(201);
    const applicationId = requireString(
      requireRecord(
        requireRecord(jsonBody(partner), 'webhook owner response').application,
        'webhook owner application',
      ).id,
      'webhook owner application id',
    );
    const endpointBody = {
      applicationId,
      url: 'https://hooks.example.test/restaurant-events',
      description: 'Endpoint HTTP E2E',
      eventTypes: ['order.created'],
    };

    await request(app.getHttpServer())
      .post('/api/webhook-endpoints')
      .set('Authorization', `Bearer ${passwordToken}`)
      .send(endpointBody)
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/webhook-endpoints')
      .set('Authorization', `Bearer ${stepUpToken}`)
      .send({ ...endpointBody, applicationId: TENANT_B_APPLICATION_ID })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/webhook-endpoints')
      .set('Authorization', `Bearer ${stepUpToken}`)
      .send({ ...endpointBody, eventTypes: ['internal.secret.rotated'] })
      .expect(400);

    const created = await request(app.getHttpServer())
      .post('/api/webhook-endpoints')
      .set('Authorization', `Bearer ${stepUpToken}`)
      .send(endpointBody)
      .expect(201);
    expect(created.get('cache-control')).toContain('no-store');
    const createdBody = requireRecord(jsonBody(created), 'webhook endpoint');
    const endpointId = requireString(createdBody.id, 'webhook endpoint id');
    const firstSecret = requireString(createdBody.secret, 'webhook secret');
    expect(createdBody.displayedOnce).toBe(true);

    await request(app.getHttpServer())
      .post(`/api/webhook-endpoints/${endpointId}/signing-secret/rotate`)
      .set('Authorization', `Bearer ${passwordToken}`)
      .send({})
      .expect(403);

    const rotated = await request(app.getHttpServer())
      .post(`/api/webhook-endpoints/${endpointId}/signing-secret/rotate`)
      .set('Authorization', `Bearer ${stepUpToken}`)
      .send({})
      .expect(201);
    expect(rotated.get('cache-control')).toContain('no-store');
    const rotatedBody = requireRecord(jsonBody(rotated), 'rotated webhook');
    expect(rotatedBody.displayedOnce).toBe(true);
    expect(requireString(rotatedBody.secret, 'rotated secret')).not.toBe(
      firstSecret,
    );

    const listed = await request(app.getHttpServer())
      .get('/api/webhook-endpoints')
      .set('Authorization', `Bearer ${passwordToken}`)
      .expect(200);
    const endpoints = requireArray(jsonBody(listed), 'webhook endpoint list');
    expect(endpoints).toHaveLength(1);
    expect(requireRecord(endpoints[0], 'listed endpoint').id).toBe(endpointId);
  });

  function applyTestEnvironment() {
    for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
      originalEnvironment[key] = process.env[key];
      process.env[key] = value;
    }
  }

  function restoreEnvironment() {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  async function seedControlPlane() {
    // Guard enforce: a fixture cria DOIS tenants e suas arvores, entao entra
    // pelo SystemScope allowlisted de fixtures antes de tocar o banco.
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear o control plane do e2e HTTP no banco descartavel',
      },
      () => seedControlPlaneRecords(),
    );
  }

  async function seedControlPlaneRecords() {
    await prisma.tenant.upsert({
      where: { id: TENANT_A_ID },
      update: { name: 'HTTP E2E' },
      create: { id: TENANT_A_ID, name: 'HTTP E2E', slug: 'http-e2e' },
    });
    await prisma.tenant.upsert({
      where: { id: TENANT_B_ID },
      update: {},
      create: {
        id: TENANT_B_ID,
        name: 'Tenant isolado HTTP E2E',
        slug: 'onda3-http-e2e-tenant-b',
      },
    });
    await prisma.branch.upsert({
      where: { id: BRANCH_A_ID },
      update: {},
      create: {
        id: BRANCH_A_ID,
        tenantId: TENANT_A_ID,
        name: 'Matriz HTTP E2E',
        slug: 'matriz-http-e2e',
      },
    });
    await prisma.branch.upsert({
      where: { id: BRANCH_B_ID },
      update: {},
      create: {
        id: BRANCH_B_ID,
        tenantId: TENANT_B_ID,
        name: 'Filial isolada HTTP E2E',
        slug: 'filial-isolada-http-e2e',
      },
    });

    for (const identity of [
      { ...SUPERADMIN, name: 'Superadmin E2E' },
      { ...MANAGER, name: 'Manager Onda 3 E2E' },
      { ...LIMITED, name: 'Limited Onda 3 E2E' },
    ]) {
      await prisma.user.upsert({
        where: { id: identity.id },
        update: {
          tenantId: identity.tenantId,
          branchId: identity.branchId,
          email: identity.email,
          authVersion: 1,
          status: UserStatus.ACTIVE,
        },
        create: {
          id: identity.id,
          tenantId: identity.tenantId,
          branchId: identity.branchId,
          name: identity.name,
          email: identity.email,
          passwordHash: 'not-used-by-http-e2e',
          authVersion: 1,
          status: UserStatus.ACTIVE,
        },
      });
    }

    // O StepUpGuard distingue quem NUNCA cadastrou segundo fator
    // (MFA_ENROLLMENT_REQUIRED) de quem cadastrou e precisa confirmar de novo
    // (MFA_STEP_UP_REQUIRED). Este spec prova a segunda verdade, entao a
    // fixture habilita uma credencial TOTP real no banco. O envelope e
    // sintetico de proposito: nenhum teste aqui decifra o segredo — a prova de
    // step-up entra pelo proprio JWT.
    for (const userId of [SUPERADMIN_ID, MANAGER_ID]) {
      await prisma.multiFactorCredential.upsert({
        where: { userId },
        update: {},
        create: {
          userId,
          secretCiphertext: Buffer.from('onda3-http-e2e-mfa-ciphertext'),
          secretIv: Buffer.alloc(12, 1),
          secretAuthTag: Buffer.alloc(16, 2),
          keyVersion: 1,
        },
      });
    }

    const permissions = await Promise.all(
      [
        ['settings.manage', 'Gerenciar configuracoes', 'settings'],
        ['report.view', 'Visualizar relatorios', 'reports'],
      ].map(([key, name, module]) =>
        prisma.permission.upsert({
          where: { key },
          update: { name, module },
          create: { key, name, module },
        }),
      ),
    );
    const managerRole = await prisma.role.upsert({
      where: {
        tenantId_key: { tenantId: TENANT_A_ID, key: 'onda3-http-manager' },
      },
      update: {},
      create: {
        tenantId: TENANT_A_ID,
        key: 'onda3-http-manager',
        name: 'Onda 3 HTTP Manager',
      },
    });
    for (const permission of permissions) {
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: managerRole.id,
            permissionId: permission.id,
          },
        },
        update: {},
        create: {
          roleId: managerRole.id,
          permissionId: permission.id,
        },
      });
    }
    await prisma.userRole.upsert({
      where: {
        userId_roleId: { userId: MANAGER_ID, roleId: managerRole.id },
      },
      update: { tenantId: TENANT_A_ID },
      create: {
        tenantId: TENANT_A_ID,
        userId: MANAGER_ID,
        roleId: managerRole.id,
      },
    });

    const periodStart = new Date(Date.now() - 60_000);
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60_000);
    for (const [id, tenantId, reference] of [
      [
        '99999999-9999-4999-8999-999999999991',
        TENANT_A_ID,
        'onda3-http-seed-a',
      ],
      [
        '99999999-9999-4999-8999-999999999992',
        TENANT_B_ID,
        'onda3-http-seed-b',
      ],
    ] as const) {
      await prisma.tenantSubscription.upsert({
        where: { id },
        update: {},
        create: {
          id,
          tenantId,
          planVersionId: 'plan_version_foundation_trial_v1',
          status: SubscriptionStatus.ACTIVE,
          startsAt: periodStart,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          externalProvider: 'http-e2e-seed',
          externalReference: reference,
        },
      });
    }

    await prisma.onboardingRun.upsert({
      where: { id: TENANT_B_RUN_ID },
      update: {},
      create: {
        id: TENANT_B_RUN_ID,
        tenantId: TENANT_B_ID,
        branchId: BRANCH_B_ID,
        status: OnboardingRunStatus.IN_PROGRESS,
        startedAt: new Date('2026-07-14T12:00:00.000Z'),
      },
    });
    await prisma.partnerApplication.upsert({
      where: { id: TENANT_B_APPLICATION_ID },
      update: {},
      create: {
        id: TENANT_B_APPLICATION_ID,
        tenantId: TENANT_B_ID,
        branchId: BRANCH_B_ID,
        name: 'Foreign Partner Application',
      },
    });
    await prisma.integrationConnection.upsert({
      where: { publicId: TENANT_B_CONNECTION_PUBLIC_ID },
      update: {},
      create: {
        publicId: TENANT_B_CONNECTION_PUBLIC_ID,
        tenantId: TENANT_B_ID,
        branchId: BRANCH_B_ID,
        provider: 'fixture-br-pos',
        displayName: 'Foreign Fixture',
        mode: IntegrationMode.SHADOW_READ_ONLY,
        status: IntegrationConnectionStatus.ACTIVE,
        config: {},
      },
    });
  }

  /**
   * Os fatos que os verificadores de sistema do onboarding leem. Cada escrita
   * aqui existe para destravar UMA verificacao especifica — nada de seed
   * generico: se um verificador mudar de exigencia, o teste tem que quebrar
   * apontando para a linha que deixou de ser suficiente.
   */
  async function seedGoLiveFacts() {
    // `branch_operations`: a linha operacional da filial existe.
    await prisma.branchSettings.upsert({
      where: {
        tenantId_branchId: { tenantId: TENANT_A_ID, branchId: BRANCH_A_ID },
      },
      update: {},
      create: { tenantId: TENANT_A_ID, branchId: BRANCH_A_ID },
    });
    // `payments_setup`: a REVISAO das politicas, e nao a mera existencia da
    // linha. Desde que o provisionamento cria `BranchSettings` junto com a
    // conta, existir deixou de distinguir filial revisada de filial recem
    // nascida — o verificador passou a ler o registro que `updateBranchSettings`
    // grava ao salvar.
    await prisma.auditLog.create({
      data: {
        tenantId: TENANT_A_ID,
        branchId: BRANCH_A_ID,
        userId: MANAGER_ID,
        action: 'settings.branch.updated',
        entity: 'BranchSettings',
        entityId: BRANCH_A_ID,
        metadata: { changedFields: ['allowOverpayment'] },
      },
    });
    // `branch_operations`: mapa do salao salvo.
    await prisma.floorMap.create({
      data: {
        tenantId: TENANT_A_ID,
        branchId: BRANCH_A_ID,
        name: 'Salao HTTP E2E',
        isActive: true,
        data: { areas: [], objects: [] },
      },
    });
    // `catalog`: ao menos uma categoria e um produto vendavel.
    const category = await prisma.category.create({
      data: {
        tenantId: TENANT_A_ID,
        branchId: BRANCH_A_ID,
        name: 'Categoria HTTP E2E',
      },
    });
    await prisma.product.create({
      data: {
        tenantId: TENANT_A_ID,
        branchId: BRANCH_A_ID,
        categoryId: category.id,
        name: 'Produto do onboarding',
        priceCents: 2_500,
        isActive: true,
      },
    });
    // `team_access`: usuario ATIVO, com senha configurada e cargo associado.
    // O seed do describe ja da o cargo ao MANAGER; falta a senha configurada.
    await prisma.user.update({
      where: { id: MANAGER_ID },
      data: { passwordConfiguredAt: new Date() },
    });
  }

  async function currentSubscriptionId(tenantId: string) {
    const subscription = await prisma.tenantSubscription.findFirstOrThrow({
      where: {
        tenantId,
        status: {
          in: [
            SubscriptionStatus.TRIAL,
            SubscriptionStatus.ACTIVE,
            SubscriptionStatus.PAST_DUE,
            SubscriptionStatus.SUSPENDED,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return subscription.id;
  }

  async function integrationDataHealth(token: string, publicId: string) {
    const response = await request(app.getHttpServer())
      .get('/api/integrations/data-health')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    for (const entry of requireArray(
      jsonBody(response),
      'integration data health',
    )) {
      const record = requireRecord(entry, 'integration health entry');
      if (record.publicId === publicId) return record;
    }
    throw new Error(`Integration ${publicId} missing from data health`);
  }

  function activeIntegrationRunCount() {
    return prisma.integrationSyncRun.count({
      where: { status: { in: ['PENDING', 'RUNNING'] } },
    });
  }

  /**
   * A fronteira do worker, chamada do jeito que a producao chama: o
   * BackgroundJobProcessor executa `processPending` dentro de um SystemScope
   * allowlisted ('background-job-execution'), porque a fila de execucoes e
   * deliberadamente cross-tenant. O harness usa o proprio escopo allowlisted
   * de teste para espelhar essa fronteira sem afrouxar o guard sobre o resto
   * do corpo do teste, que segue em TenantScope.
   */
  function processPendingAsWorker(limit: number) {
    return tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Executar o worker de integracao como a producao o executa',
      },
      () => integrationSync.processPending(limit),
    );
  }

  async function tokenFor(
    identity: TestIdentity,
    options: {
      stepUp?: boolean;
      mfaVerifiedAt?: number;
      authVersion?: number;
      tenantId?: string;
      branchId?: string | null;
    } = {},
  ) {
    const now = Math.floor(Date.now() / 1_000);
    return jwt.signAsync(
      {
        sub: identity.id,
        tenantId: options.tenantId ?? identity.tenantId,
        branchId:
          options.branchId === undefined ? identity.branchId : options.branchId,
        email: identity.email,
        authVersion: options.authVersion ?? 1,
        amr: options.stepUp ? ['pwd', 'mfa'] : ['pwd'],
        ...(options.stepUp
          ? { mfaVerifiedAt: options.mfaVerifiedAt ?? now }
          : {}),
      },
      {
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: '10m',
      },
    );
  }
});

function jsonBody(response: Response): unknown {
  const parsed: unknown = JSON.parse(response.text);
  return parsed;
}

/** Uma etapa nomeada dentro da resposta de um run de onboarding. */
function stepOf(response: Response, key: string): Record<string, unknown> {
  const body = requireRecord(jsonBody(response), 'onboarding run');
  const step = requireArray(body.steps, 'onboarding steps')
    .map((entry) => requireRecord(entry, 'onboarding step'))
    .find((entry) => entry.key === key);
  if (!step) throw new Error(`Etapa ${key} ausente na resposta do onboarding`);
  return step;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Expected ${label} to be an object`);
  }
  return value as Record<string, unknown>;
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value))
    throw new Error(`Expected ${label} to be an array`);
  return value as unknown[];
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected ${label} to be a string`);
  }
  return value;
}
