import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { EmailDeliveryStatus, SignupAttemptStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { IdentityActionService } from '../auth/identity-action.service';
import { CommercialProvisioningService } from '../commercial/commercial-provisioning.service';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { FakeMailerAdapter } from '../mail/fake.mailer';
import { MailSuppressionService } from '../mail/mail-suppression.service';
import { MailService } from '../mail/mail.service';
import { TenantsService } from '../tenants/tenants.service';
import {
  SELF_SIGNUP_ACTOR,
  SelfSignupService,
  type SelfSignupInput,
} from './self-signup.service';

jest.setTimeout(60_000);

/**
 * ONB-SELF-001 — funil publico de signup contra banco REAL, com DUAS conexoes
 * independentes (dois PrismaService), como dois processos da API fariam:
 *
 *  (A) HANDOFF — o signup provisiona pelo caminho assistido (ProvisionAttempt
 *      com o ator sintetico do funil) e o convite de verificacao sai pelo
 *      MailService: com transporte fake, capturado com o link de ativacao.
 *  (B) REPLAY — a mesma chave do cliente devolve o mesmo desfecho e converge
 *      para UM tenant, nunca dois; o convite e reemitido, nada duplicado.
 *  (C) CORRIDA — duas conexoes com a MESMA chave convergem para UM tenant.
 *  (D) FINGERPRINT — a mesma chave com payload divergente e 409 sem criar nada.
 *  (E) ISCA — honeypot preenchido responde sucesso e nao persiste NADA (a
 *      travessia do ValidationPipe real, que ja MATOU essa isca uma vez com um
 *      400 nomeando o campo, e presa em self-signup.controller.spec.ts).
 *  (F) ENUMERACAO — e-mail ja em uso responde o MESMO recibo; o journal
 *      interno registra REJECTED.
 *  (G) DEFAULT-OFF DE E-MAIL — com MAIL_ENABLED=false o journal de envio
 *      registra SKIPPED_DISABLED e o provisionamento segue integro (o caminho
 *      assistido continua sendo a entrega oficial do link).
 *
 * O 404 do funil desligado e provado em self-signup.service.spec.ts (guard) e
 * o bloqueio de producao em env.schema.spec.ts: em producao a flag nem valida,
 * entao o unico estado possivel la e o guard devolvendo 404.
 */

describe('self-signup — funil publico idempotente (ONB-SELF-001)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let guardedPrismaA: PrismaService;
  let configOn: ConfigService;
  let configOff: ConfigService;
  let transport: FakeMailerAdapter;
  let serviceOn: SelfSignupService;
  let serviceOnB: SelfSignupService;
  let serviceOff: SelfSignupService;
  let templateTenantId: string;
  const tenantIds = new Set<string>();
  const clientRequestIds = new Set<string>();

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    configOn = configService(databaseUrl, true);
    configOff = configService(databaseUrl, false);
    // Fixture/asserção usa um client local explicitamente sem guard. Os
    // serviços sob prova recebem clients `enforce`, portanto qualquer scope
    // ausente no fluxo real continua falhando.
    prismaA = new PrismaService(configService(databaseUrl, true, 'off'));
    prismaB = new PrismaService(configOn);
    guardedPrismaA = new PrismaService(configOn);
    await prismaA.onModuleInit();
    await prismaB.onModuleInit();
    await guardedPrismaA.onModuleInit();
    templateTenantId = await seedTemplateTenant(prismaA);

    transport = new FakeMailerAdapter();
    serviceOn = buildStack(guardedPrismaA, configOn, transport);
    serviceOnB = buildStack(prismaB, configOn, transport);
    serviceOff = buildStack(guardedPrismaA, configOff, transport);
  });

  afterEach(async () => {
    transport?.reset();
    if (clientRequestIds.size > 0) {
      await prismaA.signupAttempt.deleteMany({
        where: { clientRequestId: { in: [...clientRequestIds] } },
      });
      clientRequestIds.clear();
    }
    if (tenantIds.size > 0) {
      const ids = [...tenantIds];
      await prismaA.emailDeliveryAttempt.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.provisionAttempt.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.onboardingRun.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.tenantSubscription.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.tenant.deleteMany({ where: { id: { in: ids } } });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prismaA.tenant.deleteMany({ where: { id: templateTenantId } });
    await prismaA.onModuleDestroy();
    await prismaB.onModuleDestroy();
    await guardedPrismaA.onModuleDestroy();
  });

  async function trackTenant(clientRequestId: string): Promise<string | null> {
    clientRequestIds.add(clientRequestId);
    const attempt = await prismaA.signupAttempt.findUnique({
      where: { clientRequestId },
      select: { onboardingRunId: true },
    });
    if (!attempt) return null;
    const run = await prismaA.provisionAttempt.findUnique({
      where: { onboardingRunId: attempt.onboardingRunId },
      select: { tenantId: true },
    });
    if (run) tenantIds.add(run.tenantId);
    return run?.tenantId ?? null;
  }

  it('handoff: provisiona pelo caminho assistido e o convite sai capturado no transporte fake', async () => {
    const input = signupInput();

    const outcome = await serviceOn.signup(input, '203.0.113.9');
    const tenantId = await trackTenant(input.clientRequestId);

    expect(outcome).toMatchObject({
      status: 'RECEIVED',
      clientRequestId: input.clientRequestId,
    });
    expect(tenantId).not.toBeNull();

    // Journal do funil: PROVISIONED, com o run e o desfecho do e-mail.
    const attempt = await prismaA.signupAttempt.findUniqueOrThrow({
      where: { clientRequestId: input.clientRequestId },
      select: {
        status: true,
        onboardingRunId: true,
        provisionedAt: true,
        journal: true,
        email: true,
      },
    });
    expect(attempt.status).toBe(SignupAttemptStatus.PROVISIONED);
    expect(attempt.provisionedAt).not.toBeNull();
    expect(attempt.onboardingRunId).toMatch(/^self-signup-/);
    const steps = (
      attempt.journal as Array<{ step: string; actor: string }>
    ).map((entry) => entry.step);
    expect(steps).toEqual([
      'signup.received',
      'provision.completed',
      'verification_mail.recorded',
    ]);

    // O provisionamento e o ASSISTIDO, com o ator sintetico do funil — nada
    // de logica paralela de tenant/trial/cargo.
    const run = await prismaA.provisionAttempt.findUniqueOrThrow({
      where: { onboardingRunId: attempt.onboardingRunId },
      select: { requestedBy: true, tenantId: true, ownerEmail: true },
    });
    expect(run.requestedBy).toBe(SELF_SIGNUP_ACTOR);
    expect(run.ownerEmail).toBe(attempt.email);
    await expect(
      prismaA.tenantSubscription.count({ where: { tenantId: run.tenantId } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.user.count({ where: { tenantId: run.tenantId } }),
    ).resolves.toBe(1);

    // Verificacao de e-mail: convite capturado pelo fake com o link de
    // ativacao (token de uso unico) e journal de envio SENT.
    expect(transport.sentMessages).toHaveLength(1);
    expect(transport.sentMessages[0].to).toBe(attempt.email);
    expect(transport.sentMessages[0].text).toContain('token=');
    await expect(
      prismaA.emailDeliveryAttempt.count({
        where: {
          tenantId: run.tenantId,
          template: 'owner-invite',
          status: EmailDeliveryStatus.SENT,
        },
      }),
    ).resolves.toBe(1);
  });

  it('replay da mesma chave devolve o mesmo desfecho e converge para UM tenant, nunca dois', async () => {
    const input = signupInput();

    const first = await serviceOn.signup(input, '203.0.113.9');
    const replay = await serviceOn.signup(input, '203.0.113.9');
    const tenantId = await trackTenant(input.clientRequestId);

    // Recibos publicos identicos: replay e indistinguivel do primeiro aceite.
    expect(replay).toEqual(first);

    // UM de cada recurso — o segundo signup nao abriu um segundo run.
    const attempt = await prismaA.signupAttempt.findUniqueOrThrow({
      where: { clientRequestId: input.clientRequestId },
      select: { onboardingRunId: true, journal: true, email: true },
    });
    await expect(
      prismaA.signupAttempt.count({
        where: { clientRequestId: input.clientRequestId },
      }),
    ).resolves.toBe(1);
    await expect(
      prismaA.provisionAttempt.count({
        where: { onboardingRunId: attempt.onboardingRunId },
      }),
    ).resolves.toBe(1);
    await expect(
      prismaA.user.count({ where: { email: attempt.email } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.tenantSubscription.count({ where: { tenantId: tenantId! } }),
    ).resolves.toBe(1);

    // O replay reemitiu o convite (dono ainda nao ativou) e registrou o
    // desfecho de e-mail DUAS vezes no journal do funil.
    const steps = (attempt.journal as Array<{ step: string }>).map(
      (entry) => entry.step,
    );
    expect(steps).toEqual([
      'signup.received',
      'provision.completed',
      'verification_mail.recorded',
      'provision.completed',
      'verification_mail.recorded',
    ]);
    expect(transport.sentMessages.length).toBeGreaterThanOrEqual(1);
    for (const message of transport.sentMessages) {
      expect(message.to).toBe(attempt.email);
    }
  });

  it('corrida: duas conexoes com a MESMA chave convergem para UM tenant', async () => {
    const input = signupInput();

    const [first, second] = await Promise.all([
      serviceOn.signup(input, '203.0.113.9'),
      serviceOnB.signup(input, '203.0.113.10'),
    ]);
    const tenantId = await trackTenant(input.clientRequestId);

    expect(first.status).toBe('RECEIVED');
    expect(second.status).toBe('RECEIVED');
    expect(tenantId).not.toBeNull();

    await expect(
      prismaA.signupAttempt.count({
        where: { clientRequestId: input.clientRequestId },
      }),
    ).resolves.toBe(1);
    // Mesmo e-mail, mesmo run: exatamente UM dono e UM tenant materializados.
    const email = input.email.trim().toLowerCase();
    await expect(prismaA.user.count({ where: { email } })).resolves.toBe(1);
    await expect(
      prismaA.tenant.count({ where: { id: tenantId! } }),
    ).resolves.toBe(1);
    const runs = await prismaA.provisionAttempt.findMany({
      where: { ownerEmail: email },
      select: { tenantId: true },
    });
    expect(runs).toHaveLength(1);
  });

  it('mesma chave com payload divergente e 409 sem criar nada novo', async () => {
    const input = signupInput();

    await serviceOn.signup(input, '203.0.113.9');
    await trackTenant(input.clientRequestId);

    const divergent = serviceOn.signup(
      { ...input, restaurantName: `Outro Restaurante ${randomUUID()}` },
      '203.0.113.9',
    );
    await expect(divergent).rejects.toBeInstanceOf(ConflictException);
    const error = await divergent.catch((caught: ConflictException) => caught);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'SIGNUP_IDEMPOTENCY_KEY_REUSED',
    });
    await expect(
      prismaA.signupAttempt.count({
        where: { clientRequestId: input.clientRequestId },
      }),
    ).resolves.toBe(1);
  });

  it('isca preenchida responde sucesso indistinguivel e nao persiste NADA', async () => {
    const input = { ...signupInput(), website: 'http://spam.tld' };
    clientRequestIds.add(input.clientRequestId);

    const outcome = await serviceOn.signup(input, '203.0.113.9');

    expect(outcome).toMatchObject({
      status: 'RECEIVED',
      clientRequestId: input.clientRequestId,
    });
    await expect(
      prismaA.signupAttempt.count({
        where: { clientRequestId: input.clientRequestId },
      }),
    ).resolves.toBe(0);
    await expect(
      prismaA.user.count({ where: { email: input.email.toLowerCase() } }),
    ).resolves.toBe(0);
    expect(transport.sentMessages).toHaveLength(0);
  });

  it('e-mail ja em uso: recibo publico identico ao de sucesso, REJECTED so no journal', async () => {
    const original = signupInput();
    const success = await serviceOn.signup(original, '203.0.113.9');
    await trackTenant(original.clientRequestId);

    const duplicate: SelfSignupInput = {
      ...signupInput(),
      email: original.email,
    };
    const outcome = await serviceOn.signup(duplicate, '203.0.113.9');
    clientRequestIds.add(duplicate.clientRequestId);

    // Mesmo shape e mesma mensagem do caminho feliz: a resposta publica nao
    // confirma que o e-mail ja possui conta.
    expect(outcome).toEqual({
      ...success,
      clientRequestId: duplicate.clientRequestId,
    });

    const attempt = await prismaA.signupAttempt.findUniqueOrThrow({
      where: { clientRequestId: duplicate.clientRequestId },
      select: { status: true, rejectionReason: true, onboardingRunId: true },
    });
    expect(attempt.status).toBe(SignupAttemptStatus.REJECTED);
    expect(attempt.rejectionReason).toBe('PROVISION_OWNER_EMAIL_TAKEN');
    // Nenhum segundo tenant nasceu do run rejeitado.
    await expect(
      prismaA.provisionAttempt.count({
        where: { onboardingRunId: attempt.onboardingRunId },
      }),
    ).resolves.toBe(0);
    await expect(
      prismaA.user.count({ where: { email: original.email.toLowerCase() } }),
    ).resolves.toBe(1);

    // Replay da chave rejeitada: mesmo recibo, sem novo provisionamento.
    const replay = await serviceOn.signup(duplicate, '203.0.113.9');
    expect(replay).toEqual(outcome);
  });

  it('mail default-off: provisiona normalmente e o journal de envio registra SKIPPED_DISABLED', async () => {
    const input = signupInput();

    const outcome = await serviceOff.signup(input, '203.0.113.9');
    const tenantId = await trackTenant(input.clientRequestId);

    expect(outcome.status).toBe('RECEIVED');
    expect(tenantId).not.toBeNull();
    // Nada saiu pelo transporte; o journal de e-mail guarda a verdade
    // (SKIPPED_DISABLED) e o link de ativacao continua acessivel pelo caminho
    // assistido (journal do run via super-admin).
    expect(transport.sentMessages).toHaveLength(0);
    await expect(
      prismaA.emailDeliveryAttempt.count({
        where: {
          tenantId: tenantId!,
          template: 'owner-invite',
          status: EmailDeliveryStatus.SKIPPED_DISABLED,
        },
      }),
    ).resolves.toBe(1);
    const attempt = await prismaA.signupAttempt.findUniqueOrThrow({
      where: { clientRequestId: input.clientRequestId },
      select: { status: true, journal: true },
    });
    expect(attempt.status).toBe(SignupAttemptStatus.PROVISIONED);
    const mailEntry = (
      attempt.journal as Array<{ step: string; details?: { outcome?: string } }>
    ).find((entry) => entry.step === 'verification_mail.recorded');
    expect(mailEntry?.details?.outcome).toBe('SKIPPED_DISABLED');
  });
});

function signupInput(): SelfSignupInput {
  const suffix = randomUUID();
  return {
    clientRequestId: `key-${suffix}`,
    restaurantName: `Restaurante Self ${suffix}`,
    ownerName: 'Dona Fundadora',
    email: `self-owner-${suffix}@mawall.invalid`,
  };
}

function buildStack(
  prisma: PrismaService,
  config: ConfigService,
  transport: FakeMailerAdapter,
): SelfSignupService {
  const audit = new AuditLogService(prisma);
  const identity = new IdentityActionService(prisma, config, audit);
  const capacity = {
    assertBranchCreationAllowedWithin: jest.fn().mockResolvedValue(undefined),
    assertUserActivationAllowedWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as ResourceCapacityService;
  const tenants = new TenantsService(
    prisma,
    audit,
    new CommercialProvisioningService(),
    capacity,
    identity,
    new TenantContextService(),
  );
  const mail = new MailService(
    prisma,
    config,
    transport,
    new MailSuppressionService(prisma),
  );
  return new SelfSignupService(
    prisma,
    tenants,
    mail,
    new TenantContextService(),
  );
}

async function seedTemplateTenant(prisma: PrismaService) {
  const tenantId = randomUUID();
  // Backdate: a conta-modelo precisa ser a MAIS ANTIGA com cargos, mesmo que
  // outra suite tenha deixado tenants para tras no schema compartilhado.
  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: 'Conta modelo self-signup',
      slug: `template-self-signup-${randomUUID()}`,
      createdAt: new Date('2000-01-01T00:00:00.000Z'),
    },
  });
  const permissionKeys = ['system.access', 'settings.manage', 'user.manage'];
  for (const key of permissionKeys) {
    await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key, name: key, module: key.split('.')[0] ?? 'core' },
    });
  }
  const permissions = await prisma.permission.findMany({
    where: { key: { in: permissionKeys } },
    select: { id: true },
  });
  const ownerRole = await prisma.role.create({
    data: {
      tenantId,
      key: 'owner',
      name: 'Dono',
      isSystem: true,
    },
  });
  await prisma.rolePermission.createMany({
    data: permissions.map(({ id }) => ({
      roleId: ownerRole.id,
      permissionId: id,
    })),
  });
  await prisma.role.create({
    data: { tenantId, key: 'waiter', name: 'Garcom', isSystem: true },
  });
  return tenantId;
}

function configService(
  databaseUrl: string,
  mailEnabled: boolean,
  tenantGuardMode: 'off' | 'enforce' = 'enforce',
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'TENANT_GUARD_MODE') return tenantGuardMode;
      if (key === 'FRONTEND_URL') return 'http://localhost:5173';
      if (key === 'MAIL_ENABLED') return mailEnabled ? 'true' : 'false';
      if (key === 'MAIL_FROM_ADDRESS') return 'convite@mawall.invalid';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
