import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { BackgroundJobsService } from '../src/background-jobs/background-jobs.service';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const SUPERADMIN_ID = '22222222-2222-4222-8222-222222222222';
const ORDINARY_USER_ID = '33333333-3333-4333-8333-333333333333';
const SUPERADMIN_EMAIL = 'superadmin.e2e@mawall.invalid';
const ORDINARY_USER_EMAIL = 'operator.e2e@mawall.invalid';
const DEAD_LETTER_ID = 'dlq-http-e2e';
const GROUP_KEY = 'a'.repeat(64);
const SCOPE_REVISION = 'b'.repeat(64);
const CSRF_TOKEN = 'csrf_token_for_background_jobs_e2e_1234567890';

type ResolutionMock = Pick<
  BackgroundJobsService,
  | 'listDeadLetters'
  | 'previewDeadLetterResolution'
  | 'redriveDeadLetter'
  | 'discardDeadLetter'
>;

describe('BackgroundJobsAdminController (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let config: ConfigService;
  let prisma: PrismaService;

  const backgroundJobs: jest.Mocked<ResolutionMock> = {
    listDeadLetters: jest.fn(),
    previewDeadLetterResolution: jest.fn(),
    redriveDeadLetter: jest.fn(),
    discardDeadLetter: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    backgroundJobs.listDeadLetters.mockResolvedValue([]);
    backgroundJobs.previewDeadLetterResolution.mockResolvedValue({
      requestedDeadLetterId: DEAD_LETTER_ID,
      groupKey: GROUP_KEY,
      scopeRevision: SCOPE_REVISION,
      sourceQueue: 'background-v1',
      sourceJobRef: '0123456789abcdef01234567',
      sourceJobName: 'operational-load.capture',
      scheduledAt: '2026-07-14T10:00:00.000Z',
      attempts: 5,
      deadLetterCount: 1,
      sourceFailureCount: 0,
      envelopes: [
        {
          id: DEAD_LETTER_ID,
          state: 'waiting',
          schemaVersion: 2,
          sourceJobName: 'operational-load.capture',
          failedAt: '2026-07-14T10:01:00.000Z',
          errorType: 'Error',
          errorFingerprint: 'c'.repeat(64),
        },
      ],
      discardEnabled: true,
      confirmation: `DISCARD:${DEAD_LETTER_ID}`,
    });
    backgroundJobs.redriveDeadLetter.mockResolvedValue({
      redriven: true,
    } as never);
    backgroundJobs.discardDeadLetter.mockResolvedValue({
      discarded: true,
    } as never);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(BackgroundJobsService)
      .useValue(backgroundJobs)
      .compile();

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
    jwt = app.get(JwtService);
    config = app.get(ConfigService);
    prisma = app.get(PrismaService);
    await seedIdentities();
  });

  afterEach(async () => {
    await app.close();
  });

  it('recarrega a identidade e protege o preview por JWT e allowlist corrente', async () => {
    await request(app.getHttpServer())
      .get(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/preview`,
      )
      .expect(401);

    await request(app.getHttpServer())
      .get(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/preview`,
      )
      .set('Authorization', `Bearer ${await tokenFor('ordinary')}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/preview`,
      )
      .set('Authorization', `Bearer ${await tokenFor('superadmin', false, 2)}`)
      .expect(401);

    await request(app.getHttpServer())
      .get(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/preview`,
      )
      .set('Authorization', `Bearer ${await tokenFor('superadmin')}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          requestedDeadLetterId: DEAD_LETTER_ID,
          groupKey: GROUP_KEY,
          scopeRevision: SCOPE_REVISION,
          confirmation: `DISCARD:${DEAD_LETTER_ID}`,
        });
      });

    expect(backgroundJobs.previewDeadLetterResolution).toHaveBeenCalledTimes(1);
  });

  it('falha fechado sem CSRF de cookie ou sem step-up MFA recente', async () => {
    const stepUpToken = await tokenFor('superadmin', true);
    await request(app.getHttpServer())
      .post(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/discard`,
      )
      .set('Origin', 'http://localhost:5173')
      .set('Cookie', `access_token=${stepUpToken}; csrf_token=${CSRF_TOKEN}`)
      .send(discardBody())
      .expect(403)
      .expect(({ body }) => {
        expect(JSON.stringify(body)).toContain('CSRF');
      });

    const passwordOnlyToken = await tokenFor('superadmin');
    await request(app.getHttpServer())
      .post(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/discard`,
      )
      .set('Origin', 'http://localhost:5173')
      .set('x-csrf-token', CSRF_TOKEN)
      .set(
        'Cookie',
        `access_token=${passwordOnlyToken}; csrf_token=${CSRF_TOKEN}`,
      )
      .send(discardBody())
      .expect(403)
      .expect(({ body }) => {
        expect(body).toMatchObject({ code: 'MFA_STEP_UP_REQUIRED' });
      });

    expect(backgroundJobs.discardDeadLetter).not.toHaveBeenCalled();
  });

  // CONTRATO NOVO (d8e3894): redrive e discard por HTTP sao paredes
  // CANONICAL_DEFAULT_OFF ate o comando administrativo possuir receipt
  // transacional. Guards (CSRF, superadmin, step-up, throttle) continuam
  // rodando ANTES da parede; o handler nunca e alcancado. O caminho feliz do
  // redrive/discard real segue provado no integration spec do servico
  // (background-dead-letter-resolution.redis.integration.spec.ts).
  it('mantém redrive e discard fechados pela parede default-off mesmo com ator e step-up válidos', async () => {
    const token = await tokenFor('superadmin', true);

    await privilegedPost('redrive', token, {
      confirmation: `REDRIVE:${DEAD_LETTER_ID}`,
      reason: 'Causa corrigida e replay aprovado',
    })
      .expect(503)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          code: 'IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_DISABLED',
        });
      });

    await privilegedPost('discard', token, discardBody())
      .expect(503)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          code: 'IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_DISABLED',
        });
      });

    // A parede fica antes do handler: nenhum efeito colateral acontece.
    expect(backgroundJobs.redriveDeadLetter).not.toHaveBeenCalled();
    expect(backgroundJobs.discardDeadLetter).not.toHaveBeenCalled();
  });

  it('a parede default-off não vira oráculo: DTO inválido recebe a mesma resposta fechada', async () => {
    const token = await tokenFor('superadmin', true);

    await privilegedPost('discard', token, {
      ...discardBody(),
      expectedScopeRevision: 'not-a-sha256',
      unexpected: true,
    })
      .expect(503)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          code: 'IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_DISABLED',
        });
      });
    expect(backgroundJobs.discardDeadLetter).not.toHaveBeenCalled();
  });

  it('aplica o rate limit específico de cinco mutações por minuto antes da parede', async () => {
    const token = await tokenFor('superadmin', true);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await privilegedPost('discard', token, discardBody()).expect(503);
    }
    await privilegedPost('discard', token, discardBody()).expect(429);
    expect(backgroundJobs.discardDeadLetter).not.toHaveBeenCalled();
  });

  function discardBody() {
    return {
      confirmation: `DISCARD:${DEAD_LETTER_ID}`,
      expectedGroupKey: GROUP_KEY,
      expectedScopeRevision: SCOPE_REVISION,
      reason: 'Incidente de versão confirmado pelo operador',
      category: 'DEPLOYMENT_VERSION_SKEW',
    };
  }

  async function seedIdentities() {
    // Guard enforce: a fixture cria o tenant-raiz e usuarios, entao entra
    // pelo SystemScope allowlisted de fixtures antes de tocar o banco.
    await app
      .get(TenantContextService)
      .runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Semear identidades do e2e de admin de jobs',
        },
        () => seedIdentityRecords(),
      );
  }

  async function seedIdentityRecords() {
    await prisma.tenant.upsert({
      where: { id: TENANT_ID },
      update: {},
      create: { id: TENANT_ID, name: 'HTTP E2E', slug: 'http-e2e' },
    });
    for (const identity of [
      {
        id: SUPERADMIN_ID,
        name: 'Superadmin E2E',
        email: SUPERADMIN_EMAIL,
      },
      {
        id: ORDINARY_USER_ID,
        name: 'Operator E2E',
        email: ORDINARY_USER_EMAIL,
      },
    ]) {
      await prisma.user.upsert({
        where: { id: identity.id },
        update: { authVersion: 1, status: 'ACTIVE' },
        create: {
          ...identity,
          tenantId: TENANT_ID,
          passwordHash: 'not-used-by-this-test',
        },
      });
    }
    // O StepUpGuard distingue quem NUNCA cadastrou segundo fator
    // (MFA_ENROLLMENT_REQUIRED) de quem cadastrou e precisa confirmar de novo
    // (MFA_STEP_UP_REQUIRED). Este spec prova a segunda verdade, entao a
    // fixture habilita uma credencial TOTP real para o superadmin. O envelope
    // e sintetico: nenhum teste aqui decifra o segredo — a prova de step-up
    // entra pelo proprio JWT.
    await prisma.multiFactorCredential.upsert({
      where: { userId: SUPERADMIN_ID },
      update: {},
      create: {
        userId: SUPERADMIN_ID,
        secretCiphertext: Buffer.from('background-jobs-e2e-mfa-ciphertext'),
        secretIv: Buffer.alloc(12, 1),
        secretAuthTag: Buffer.alloc(16, 2),
        keyVersion: 1,
      },
    });
  }

  function privilegedPost(
    action: 'redrive' | 'discard',
    token: string,
    body: Record<string, unknown>,
  ) {
    return request(app.getHttpServer())
      .post(
        `/api/platform/background-jobs/dead-letter/${DEAD_LETTER_ID}/${action}`,
      )
      .set('Origin', 'http://localhost:5173')
      .set('x-csrf-token', CSRF_TOKEN)
      .set('Cookie', `access_token=${token}; csrf_token=${CSRF_TOKEN}`)
      .send(body);
  }

  async function tokenFor(
    identity: 'superadmin' | 'ordinary',
    stepUp = false,
    authVersion = 1,
  ) {
    const isSuperadmin = identity === 'superadmin';
    const now = Math.floor(Date.now() / 1_000);
    return jwt.signAsync(
      {
        sub: isSuperadmin ? SUPERADMIN_ID : ORDINARY_USER_ID,
        tenantId: TENANT_ID,
        branchId: null,
        email: isSuperadmin ? SUPERADMIN_EMAIL : ORDINARY_USER_EMAIL,
        authVersion,
        amr: stepUp ? ['pwd', 'mfa'] : ['pwd'],
        ...(stepUp ? { mfaVerifiedAt: now } : {}),
      },
      {
        secret: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: '5m',
      },
    );
  }
});
