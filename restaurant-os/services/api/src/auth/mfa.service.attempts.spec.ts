import { UnauthorizedException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { MfaFactorType } from './dto/mfa.dto';
import { MFA_CHALLENGE_MAX_ATTEMPTS, MfaService } from './mfa.service';

/**
 * O SEGUNDO FATOR ERRADO PRECISA CUSTAR ALGUMA COISA.
 *
 * Achado AUTH-04 da auditoria de 02/09/2026: o desafio de login MFA nao tinha
 * contador de tentativas e um codigo TOTP errado nao encostava no lockout da
 * conta. A senha errada passava por `registerFailedPasswordAttempt` (contador +
 * `loginLockedUntil` no teto); o segundo fator so tinha o throttle por IP, que
 * rotacao de endereco derrota. O espaco TOTP e de 10^6 e o replay ja estava
 * fechado — o ataque que sobrava era adivinhacao, e adivinhacao se fecha com
 * contador por CONTA.
 *
 * Estes casos provam as tres pecas: o desafio conta e morre no teto pequeno,
 * a conta conta e tranca no mesmo teto da senha, e a trilha registra.
 */

const verifyMock = jest.fn();

describe('MfaService — contador de tentativas e lockout do segundo fator', () => {
  const user = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'owner@example.com',
    name: 'Owner',
    authVersion: 3,
    status: UserStatus.ACTIVE,
    failedLoginAttempts: 0,
    loginLockedUntil: null as Date | null,
  };

  function setup(overrides: Partial<typeof user> = {}) {
    const subject = { ...user, ...overrides };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: subject.id }]),
      mfaLoginChallenge: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      multiFactorCredential: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      mfaRecoveryCode: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    };
    const prisma = {
      multiFactorCredential: {
        findUnique: jest.fn().mockResolvedValue({
          userId: subject.id,
          secretCiphertext: Buffer.from('cipher'),
          secretIv: Buffer.alloc(12),
          secretAuthTag: Buffer.alloc(16),
          keyVersion: 1,
          lastUsedTimeStep: null,
        }),
      },
      mfaRecoveryCode: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      mfaLoginChallenge: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'challenge-1',
          userId: subject.id,
          tokenHash: 'hash',
          authVersion: subject.authVersion,
          remember: false,
          ipRef: 'ab'.repeat(12),
          attempts: 0,
          expiresAt: new Date(Date.now() + 60_000),
          consumedAt: null,
          user: subject,
        }),
        update: jest.fn().mockResolvedValue({ attempts: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        update: jest.fn().mockResolvedValue({ failedLoginAttempts: 1 }),
        // O step-up passou a LER o lockout antes de avaliar o fator; o login
        // ja o lia junto com o desafio.
        findUnique: jest.fn().mockResolvedValue({
          failedLoginAttempts: subject.failedLoginAttempts,
          loginLockedUntil: subject.loginLockedUntil,
        }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-2' }) },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const crypto = {
      decrypt: jest.fn().mockReturnValue('BASE32SECRETBASE32SECRET'),
      encrypt: jest.fn(),
      needsRotation: jest.fn().mockReturnValue(false),
    };
    const service = new MfaService(
      prisma as never,
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      crypto as never,
      { verify: verifyMock } as never,
    );
    return { service, prisma, tx };
  }

  type AuditCall = [
    { data: { action: string; metadata?: Record<string, unknown> } },
  ];

  function auditEntries(create: jest.Mock) {
    return (create.mock.calls as unknown as AuditCall[]).map(
      ([entry]) => entry.data,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    verifyMock.mockResolvedValue({ valid: false, delta: null });
  });

  it('codigo TOTP errado conta no desafio, conta na conta e grava auth.mfa_failed', async () => {
    const { service, prisma } = setup();

    await expect(
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.TOTP,
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // O desafio ganhou uma tentativa — e nao foi invalidado, porque 1 < teto.
    expect(prisma.mfaLoginChallenge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'challenge-1' },
        data: { attempts: { increment: 1 } },
      }),
    );
    expect(prisma.mfaLoginChallenge.deleteMany).not.toHaveBeenCalled();

    // A CONTA tambem contou: mesmo contador que a senha errada usa.
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { failedLoginAttempts: { increment: 1 } },
      }),
    );

    const failures = auditEntries(prisma.auditLog.create).filter(
      (entry) => entry.action === 'auth.mfa_failed',
    );
    expect(failures).toHaveLength(1);
    expect(failures[0].metadata).toMatchObject({
      factor: 'totp',
      context: 'login',
      challengeAttempts: 1,
      challengeInvalidated: false,
      lockedNow: false,
    });
    // O pseudonimo viaja; o endereco nunca.
    expect(JSON.stringify(failures[0])).not.toContain('127.0.0.1');
  });

  it(`na ${MFA_CHALLENGE_MAX_ATTEMPTS}a tentativa errada o desafio e invalidado`, async () => {
    const { service, prisma } = setup();
    prisma.mfaLoginChallenge.update.mockResolvedValue({
      attempts: MFA_CHALLENGE_MAX_ATTEMPTS,
    });

    await expect(
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.TOTP,
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.mfaLoginChallenge.deleteMany).toHaveBeenCalledWith({
      where: { id: 'challenge-1', consumedAt: null },
    });
    const failure = auditEntries(prisma.auditLog.create).find(
      (entry) => entry.action === 'auth.mfa_failed',
    );
    expect(failure?.metadata).toMatchObject({
      challengeAttempts: MFA_CHALLENGE_MAX_ATTEMPTS,
      challengeInvalidated: true,
    });
  });

  it('o segundo fator errado arma o lockout da conta no mesmo teto da senha', async () => {
    const { service, prisma } = setup();
    // LOGIN_LOCKOUT_MAX_ATTEMPTS default = 10: a decima falha tranca.
    prisma.user.update
      .mockResolvedValueOnce({ failedLoginAttempts: 10 })
      .mockResolvedValueOnce(undefined);

    await expect(
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.RECOVERY,
        code: 'AAAAA-BBBBB-CCCCC-DDDDD',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledTimes(2);
    const lockCall = prisma.user.update.mock.calls[1] as unknown as [
      { data: { failedLoginAttempts: number; loginLockedUntil: Date } },
    ];
    expect(lockCall[0].data.failedLoginAttempts).toBe(0);
    expect(lockCall[0].data.loginLockedUntil).toBeInstanceOf(Date);
    expect(lockCall[0].data.loginLockedUntil.getTime()).toBeGreaterThan(
      Date.now(),
    );
    const failure = auditEntries(prisma.auditLog.create).find(
      (entry) => entry.action === 'auth.mfa_failed',
    );
    expect(failure?.metadata).toMatchObject({
      factor: 'recovery',
      lockedNow: true,
    });
  });

  it('desafio de conta trancada e recusado sem avaliar o fator', async () => {
    const { service, prisma } = setup({
      loginLockedUntil: new Date(Date.now() + 5 * 60_000),
    });
    verifyMock.mockResolvedValue({ valid: true, timeStep: 60_000_000 });

    await expect(
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.TOTP,
        code: '123456',
      }),
    ).rejects.toThrow(/bloqueada/i);

    // Durante a janela de bloqueio o atacante nao recebe feedback de acerto
    // ou erro — igual ao caminho da senha.
    expect(verifyMock).not.toHaveBeenCalled();
    expect(prisma.mfaLoginChallenge.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('segundo fator correto zera o contador da conta dentro da transacao', async () => {
    const { service, tx } = setup({ failedLoginAttempts: 4 });
    verifyMock.mockResolvedValue({ valid: true, timeStep: 60_000_000 });

    await service.completeLoginChallenge('challenge-token', {
      type: MfaFactorType.TOTP,
      code: '123456',
    });

    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1', tenantId: 'tenant-1' },
        data: { failedLoginAttempts: 0, loginLockedUntil: null },
      }),
    );
  });

  it('step-up errado tambem conta na conta e registra o contexto', async () => {
    const { service, prisma } = setup();
    const actor = {
      sub: user.id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      email: user.email,
      authVersion: user.authVersion,
    };

    await expect(
      service.stepUp(actor, { type: MfaFactorType.TOTP, code: '000000' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { failedLoginAttempts: { increment: 1 } },
      }),
    );
    const failure = auditEntries(prisma.auditLog.create).find(
      (entry) => entry.action === 'auth.mfa_failed',
    );
    expect(failure?.metadata).toMatchObject({ context: 'step_up' });
  });

  it('step-up de conta trancada e recusado sem avaliar o fator', async () => {
    const { service, prisma } = setup({
      loginLockedUntil: new Date(Date.now() + 15 * 60_000),
    });
    verifyMock.mockResolvedValue({ valid: true, timeStep: 60_000_000 });
    const actor = {
      sub: user.id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      email: user.email,
      authVersion: user.authVersion,
    };

    await expect(
      service.stepUp(actor, { type: MfaFactorType.TOTP, code: '123456' }),
    ).rejects.toThrow(/bloqueada/i);

    // A rota que guarda dinheiro nao pode ser a porta larga da adivinhacao:
    // durante a janela nao ha avaliacao de codigo nem feedback de acerto.
    expect(verifyMock).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    // E a recusa NAO re-arma o bloqueio: quem sequestrou a sessao nao consegue
    // usar o step-up para manter o titular fora do login.
    expect(prisma.user.update).not.toHaveBeenCalled();
    const failure = auditEntries(prisma.auditLog.create).find(
      (entry) => entry.action === 'auth.mfa_failed',
    );
    expect(failure?.metadata).toMatchObject({
      context: 'step_up',
      reason: 'account_locked',
    });
  });

  /*
   * A TRAVA E DO CAMINHO, NAO DO FATOR.
   *
   * A guarda de `stepUp` roda ANTES de `prepareFactor`, entao ela vale para os
   * dois fatores que o step-up aceita. O caso do codigo de recuperacao e o que
   * mais importa provar: ele nao tem o teto de 10^6 do TOTP, ele e o ultimo
   * recurso do titular que perdeu o telefone, e ele SOME quando usado. Sem esta
   * guarda, quem sequestrou a sessao poderia varrer — e QUEIMAR — os dez
   * codigos de recuperacao do dono justamente durante o bloqueio, quando o dono
   * nao consegue entrar para regenera-los.
   */
  it('step-up de conta trancada tambem recusa codigo de recuperacao, sem consultar os codigos', async () => {
    const { service, prisma } = setup({
      loginLockedUntil: new Date(Date.now() + 15 * 60_000),
    });
    const actor = {
      sub: user.id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      email: user.email,
      authVersion: user.authVersion,
    };

    await expect(
      service.stepUp(actor, {
        type: MfaFactorType.RECOVERY,
        code: 'ABCDE-12345-ABCDE-12345',
      }),
    ).rejects.toThrow(/bloqueada/i);

    // Os codigos nem sao LIDOS: sem leitura nao ha comparacao, e sem comparacao
    // nao ha como gastar um codigo do dono durante o bloqueio.
    expect(prisma.mfaRecoveryCode.findMany).not.toHaveBeenCalled();
    expect(prisma.multiFactorCredential.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    const failure = auditEntries(prisma.auditLog.create).find(
      (entry) => entry.action === 'auth.mfa_failed',
    );
    expect(failure?.metadata).toMatchObject({
      context: 'step_up',
      reason: 'account_locked',
    });
  });

  it('step-up correto zera o contador da conta dentro da transacao', async () => {
    const { service, tx } = setup({ failedLoginAttempts: 4 });
    verifyMock.mockResolvedValue({ valid: true, timeStep: 60_000_000 });
    const actor = {
      sub: user.id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      email: user.email,
      authVersion: user.authVersion,
    };

    await service.stepUp(actor, { type: MfaFactorType.TOTP, code: '123456' });

    // Sem isto o residuo do step-up migra para a porta de login: a pessoa
    // acerta o segundo fator aqui e continua a quatro erros do bloqueio la.
    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1', tenantId: 'tenant-1' },
        data: { failedLoginAttempts: 0, loginLockedUntil: null },
      }),
    );
  });

  it('a tolerancia de relogio tem um periodo para cada lado', async () => {
    // O AUTH-04 deu CONSEQUENCIA DE CONTA ao segundo fator errado. Com
    // `[30, 0]` (nenhum periodo para frente) o celular adiantado gera o codigo
    // do periodo seguinte, erra, e agora arrasta a pessoa para 15 minutos sem
    // login em TODOS os dispositivos — sem atacante e sem nada errado do lado
    // dela. O replay continua fechado por `afterTimeStep`, nao pela
    // tolerancia; ver `TOTP_EPOCH_TOLERANCE` em `mfa.service.ts`.
    const { service } = setup();
    verifyMock.mockResolvedValue({ valid: true, timeStep: 60_000_000 });

    await service.completeLoginChallenge('challenge-token', {
      type: MfaFactorType.TOTP,
      code: '123456',
    });

    expect(verifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ epochTolerance: [30, 30] }),
    );
  });

  it('falha ao gravar o contador nunca transforma o 401 em 500', async () => {
    const { service, prisma } = setup();
    prisma.mfaLoginChallenge.update.mockRejectedValue(new Error('db down'));
    prisma.user.update.mockRejectedValue(new Error('db down'));
    prisma.auditLog.create.mockRejectedValue(new Error('db down'));

    await expect(
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.TOTP,
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  /*
   * CODIGO JA USADO NA APROVACAO DO GERENTE (11/11/2026): repeticao nao e
   * palpite. So `verifyApproverCode`; login e step-up proprio nao mudam.
   */
  describe('verifyApproverCodeWithin: codigo ja usado', () => {
    const approver = { id: user.id, tenantId: user.tenantId, branchId: null };
    function approverSetup(lastUsedTimeStep: bigint | null) {
      const harness = setup();
      harness.prisma.multiFactorCredential.findUnique.mockResolvedValue({
        userId: user.id,
        secretCiphertext: Buffer.from('cipher'),
        secretIv: Buffer.alloc(12),
        secretAuthTag: Buffer.alloc(16),
        keyVersion: 1,
        lastUsedTimeStep,
      });
      // A aprovacao le a credencial DENTRO da transacao serializada.
      Object.assign(harness.tx.multiFactorCredential, {
        findUnique: harness.prisma.multiFactorCredential.findUnique,
      });
      const run = () =>
        harness.service.verifyApproverCodeWithin(
          harness.tx as never,
          approver,
          '123456',
        );
      return { ...harness, run };
    }

    it('codigo valido do passo ja gasto: reused (nunca aprova, nao e palpite)', async () => {
      const h = approverSetup(100n);
      // Com `afterTimeStep` o TOTP recusa; sem ele, valido no passo 100.
      verifyMock.mockImplementation(
        ({ afterTimeStep }: { afterTimeStep?: number }) =>
          Promise.resolve(
            afterTimeStep === undefined
              ? { valid: true, timeStep: 100 }
              : { valid: false },
          ),
      );
      await expect(h.run()).resolves.toEqual({ kind: 'reused' });
      // Nada consumido; o login do gerente nem e lido nem escrito.
      expect(h.tx.multiFactorCredential.updateMany).not.toHaveBeenCalled();
      expect(h.prisma.user.update).not.toHaveBeenCalled();
      expect(h.tx.user.updateMany).not.toHaveBeenCalled();
    });

    it('palpite errado: invalid com MFA_FACTOR_INVALID (conta na trava)', async () => {
      const h = approverSetup(100n);
      verifyMock.mockResolvedValue({ valid: false });
      const result = await h.run();
      expect(result.kind).toBe('invalid');
      expect(
        (
          result as { error: { getResponse: () => { code: string } } }
        ).error.getResponse().code,
      ).toBe('MFA_FACTOR_INVALID');
    });

    it('sem passo gasto ainda (primeiro uso), a recusa e palpite', async () => {
      const h = approverSetup(null);
      verifyMock.mockResolvedValue({ valid: false });
      await expect(h.run()).resolves.toMatchObject({ kind: 'invalid' });
    });

    it('a corrida de dois pedidos com o mesmo codigo novo: o segundo e reused', async () => {
      const h = approverSetup(99n);
      verifyMock.mockResolvedValue({ valid: true, timeStep: 100 });
      // O outro pedido gastou o passo entre a leitura e o consumo.
      h.tx.multiFactorCredential.updateMany.mockResolvedValue({ count: 0 });
      await expect(h.run()).resolves.toEqual({ kind: 'reused' });
    });

    it('codigo certo e novo: ok, e o passo e consumido', async () => {
      const h = approverSetup(99n);
      verifyMock.mockResolvedValue({ valid: true, timeStep: 100 });
      await expect(h.run()).resolves.toEqual({ kind: 'ok' });
      expect(h.tx.multiFactorCredential.updateMany).toHaveBeenCalledTimes(1);
    });
  });
});
