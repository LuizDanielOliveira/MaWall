import {
  ConflictException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { BackgroundJobsService } from '../src/background-jobs/background-jobs.service';
import { PrismaService } from '../src/database/prisma.service';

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

  it('aceita redrive e discard apenas com DTO, ator e step-up válidos', async () => {
    const token = await tokenFor('superadmin', true);

    await privilegedPost('redrive', token, {
      confirmation: `REDRIVE:${DEAD_LETTER_ID}`,
      reason: 'Causa corrigida e replay aprovado',
    }).expect(201);

    await privilegedPost('discard', token, discardBody()).expect(201);

    expect(backgroundJobs.redriveDeadLetter).toHaveBeenCalledWith(
      expect.objectContaining({
        deadLetterJobId: DEAD_LETTER_ID,
        actor: {
          tenantId: TENANT_ID,
          branchId: null,
          userId: SUPERADMIN_ID,
        },
      }),
    );
    expect(backgroundJobs.discardDeadLetter).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedGroupKey: GROUP_KEY,
        expectedScopeRevision: SCOPE_REVISION,
        category: 'DEPLOYMENT_VERSION_SKEW',
      }),
    );
  });

  it('rejeita DTO inválido e propaga conflito de escopo como 409', async () => {
    const token = await tokenFor('superadmin', true);

    await privilegedPost('discard', token, {
      ...discardBody(),
      expectedScopeRevision: 'not-a-sha256',
      unexpected: true,
    }).expect(400);
    expect(backgroundJobs.discardDeadLetter).not.toHaveBeenCalled();

    backgroundJobs.discardDeadLetter.mockRejectedValueOnce(
      new ConflictException({
        code: 'BACKGROUND_DEAD_LETTER_SCOPE_CHANGED',
        message: 'O escopo mudou; gere um novo preview.',
      }),
    );
    await privilegedPost('discard', token, discardBody())
      .expect(409)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          code: 'BACKGROUND_DEAD_LETTER_SCOPE_CHANGED',
        });
      });
  });

  it('aplica o rate limit específico de cinco mutações por minuto', async () => {
    const token = await tokenFor('superadmin', true);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await privilegedPost('discard', token, discardBody()).expect(201);
    }
    await privilegedPost('discard', token, discardBody()).expect(429);
    expect(backgroundJobs.discardDeadLetter).toHaveBeenCalledTimes(5);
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
