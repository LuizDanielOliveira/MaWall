import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../database/prisma.service';
import { MfaCryptoService } from './mfa-crypto.service';
import { MfaFactorType } from './dto/mfa.dto';
import { MfaService } from './mfa.service';
import { TotpProviderService } from './totp-provider.service';

jest.setTimeout(60_000);

/**
 * A SONDA DA REVISAO, VIRADA TESTE — 03/09/2026.
 *
 * O defeito (achado AUTH-04, correcao de 03/09/2026): `POST /auth/mfa/step-up`
 * ALIMENTAVA o contador de falhas da conta e nunca o CONSULTAVA. A revisao
 * provou isso com uma sonda contra o servico de verdade: com
 * `loginLockedUntil` no futuro, o step-up seguia avaliando o fator. A trava
 * existia para o login e nao existia para a elevacao de privilegio — quem ja
 * tinha uma sessao martelava o segundo fator sem limite nenhum.
 *
 * POR QUE ESTE ARQUIVO EXISTE ALEM DO UNITARIO. `mfa.service.attempts.spec.ts`
 * ja cobre a semantica com prisma dublado, e um duble responde o que o teste
 * mandar responder. Tres coisas so o banco real prova:
 *
 *   1. a leitura do lockout usa a chave COMPOSTA `tenantId_id`, que so existe
 *      por causa do `@@unique([tenantId, id])` de `User`. Se o indice sumisse,
 *      o duble continuaria verde e a producao devolveria 500 no lugar do 401 —
 *      um step-up que falha ABERTO nao seria distinguivel daqui;
 *   2. a recusa nao gasta NADA do dono: o codigo de recuperacao continua com
 *      `usedAt` nulo na tabela e `failedLoginAttempts` nao se move;
 *   3. o bloqueio VENCIDO deixa passar. Uma recusa muda e permanente nao seria
 *      correcao nenhuma — seria trocar um defeito por outro.
 *
 * O fator escolhido e o CODIGO DE RECUPERACAO, e nao o TOTP, porque ele e o
 * unico "fator correto" que se monta de forma deterministica sem relogio: o
 * hash argon2 de um texto conhecido. Ele tambem e o fator que mais importa
 * proteger — nao tem o espaco de 10^6 do TOTP, e sumindo nao volta.
 */
describe('MfaService.stepUp — lockout da conta contra o banco real', () => {
  let prisma: PrismaService;
  let service: MfaService;
  const tenantIds = new Set<string>();

  // Dez bytes em hexadecimal maiusculo, agrupados de cinco em cinco: e
  // exatamente o formato que `generateRecoveryCodes` emite.
  const RECOVERY_CODE = 'A1B2C-3D4E5-F6789-0ABCD';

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
    prisma = new PrismaService(configService(databaseUrl));
    await prisma.onModuleInit();
    service = new MfaService(
      prisma,
      configService(databaseUrl),
      new MfaCryptoService(configService(databaseUrl)),
      new TotpProviderService(),
    );
  });

  afterEach(async () => {
    if (tenantIds.size > 0) {
      await prisma.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('conta trancada recusa o step-up sem gastar o codigo de recuperacao do dono', async () => {
    const fixture = await seed(prisma, {
      lockedUntil: new Date(Date.now() + 15 * 60_000),
      failedLoginAttempts: 3,
    });
    tenantIds.add(fixture.tenantId);

    await expect(
      service.stepUp(fixture.actor, {
        type: MfaFactorType.RECOVERY,
        code: RECOVERY_CODE,
      }),
      // A mensagem precisa dizer O QUE aconteceu e O QUE fazer — o dono
      // legitimo tambem bate nesta porta, e uma recusa muda seria um defeito
      // diferente, nao uma correcao. O que ela NAO diz e se o fator estava
      // certo: dentro da janela o atacante nao recebe esse sinal.
    ).rejects.toThrow(/bloqueada .*excesso de tentativas.*mais tarde/i);

    const code = await prisma.mfaRecoveryCode.findFirstOrThrow({
      where: { userId: fixture.userId },
    });
    // O codigo continua inteiro: o dono ainda tem os dez que recebeu.
    expect(code.usedAt).toBeNull();

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: fixture.userId },
      select: { failedLoginAttempts: true, loginLockedUntil: true },
    });
    // E a recusa NAO re-arma o bloqueio. Sem isto, quem sequestrou a sessao
    // renovaria a janela a cada tentativa e o titular nunca entraria para
    // revogar a sessao do atacante — o lockout viraria alavanca de negacao de
    // servico contra o proprio dono.
    expect(user.failedLoginAttempts).toBe(3);
    expect(user.loginLockedUntil?.getTime()).toBe(
      fixture.lockedUntil?.getTime(),
    );

    const trilha = await prisma.auditLog.findMany({
      where: { userId: fixture.userId, action: 'auth.mfa_failed' },
      select: { metadata: true },
    });
    expect(trilha).toHaveLength(1);
    expect(trilha[0]?.metadata).toMatchObject({
      context: 'step_up',
      reason: 'account_locked',
    });
  });

  it('bloqueio vencido volta a aceitar, consome o codigo e zera o contador', async () => {
    const fixture = await seed(prisma, {
      lockedUntil: new Date(Date.now() - 60_000),
      failedLoginAttempts: 7,
    });
    tenantIds.add(fixture.tenantId);

    const { verifiedAt } = await service.stepUp(fixture.actor, {
      type: MfaFactorType.RECOVERY,
      code: RECOVERY_CODE,
    });
    expect(verifiedAt).toBeGreaterThan(0);

    const code = await prisma.mfaRecoveryCode.findFirstOrThrow({
      where: { userId: fixture.userId },
    });
    expect(code.usedAt).not.toBeNull();

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: fixture.userId },
      select: { failedLoginAttempts: true, loginLockedUntil: true },
    });
    // Fator certo zera o contador aqui como zera no login: o residuo do
    // step-up nao pode migrar para a porta de login do titular.
    expect(user.failedLoginAttempts).toBe(0);
    expect(user.loginLockedUntil).toBeNull();
  });

  it('fator errado dentro da janela aberta alimenta o contador da conta', async () => {
    const fixture = await seed(prisma, {
      lockedUntil: null,
      failedLoginAttempts: 0,
    });
    tenantIds.add(fixture.tenantId);

    await expect(
      service.stepUp(fixture.actor, {
        type: MfaFactorType.RECOVERY,
        code: 'FFFFF-FFFFF-FFFFF-FFFFF',
      }),
    ).rejects.toThrow(/recupera/i);

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: fixture.userId },
      select: { failedLoginAttempts: true },
    });
    // O outro lado da simetria: fora da janela o step-up continua ALIMENTANDO
    // o mesmo contador que agora ele tambem consulta.
    expect(user.failedLoginAttempts).toBe(1);
  });
});

async function seed(
  prisma: PrismaService,
  options: { lockedUntil: Date | null; failedLoginAttempts: number },
) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const userId = randomUUID();
  const email = `mfa-lockout-${randomUUID()}@mawall.invalid`;

  await prisma.tenant.create({
    data: { id: tenantId, name: 'MFA lockout', slug: `mfa-${randomUUID()}` },
  });
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `mfa-branch-${randomUUID()}`,
    },
  });
  await prisma.user.create({
    data: {
      id: userId,
      tenantId,
      branchId,
      name: 'Dona da conta',
      email,
      passwordHash: 'x'.repeat(24),
      status: UserStatus.ACTIVE,
      failedLoginAttempts: options.failedLoginAttempts,
      loginLockedUntil: options.lockedUntil,
    },
  });
  // O caminho do codigo de recuperacao nao decifra o envelope, mas exige que a
  // credencial exista — e o que distingue "MFA nao habilitado" de "fator
  // errado".
  await prisma.multiFactorCredential.create({
    data: {
      userId,
      secretCiphertext: Buffer.alloc(32, 1),
      secretIv: Buffer.alloc(12, 2),
      secretAuthTag: Buffer.alloc(16, 3),
      keyVersion: 1,
    },
  });
  await prisma.mfaRecoveryCode.create({
    data: {
      userId,
      codeHash: await argon2.hash('A1B2C3D4E5F67890ABCD', {
        type: argon2.argon2id,
        memoryCost: 19_456,
        timeCost: 2,
        parallelism: 1,
        hashLength: 32,
      }),
    },
  });

  return {
    tenantId,
    branchId,
    userId,
    lockedUntil: options.lockedUntil,
    actor: {
      sub: userId,
      tenantId,
      branchId,
      email,
      authVersion: 1,
    } as never,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      // O guard de tenant fica DESLIGADO aqui de proposito: o alvo deste
      // arquivo e a leitura do lockout, e as queries do MFA sao por `userId`
      // (a catraca `check-tenant-query-scoping` cobra o escopo delas em
      // separado, sobre o texto do codigo).
      if (key === 'TENANT_GUARD_MODE') return 'off';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
