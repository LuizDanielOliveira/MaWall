import { createHash } from 'node:crypto';
import {
  APPROVAL_FAIL_WINDOW_MS,
  ApprovalGrantService,
} from './approval-grant.service';

/**
 * A APROVACAO DO GERENTE NA TELA DO CAIXA (10/11/2026): quem pode aprovar, o
 * que o comprovante guarda (so o hash) e as seis formas de um comprovante nao
 * valer (vencido, usado, outra acao, outra pessoa, valor acima, outra loja).
 */
const CAIXA = {
  sub: 'caixa-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'caixa@x',
  authVersion: 1,
} as never;

function codeOf(error: unknown) {
  const body = (error as { getResponse?: () => unknown }).getResponse?.();
  return (body as { code?: string } | undefined)?.code;
}

type FailureRow = { userId: string; createdAt: Date };

function harness(
  overrides: {
    approver?: Record<string, unknown> | null;
    mfaEnabled?: boolean;
    /** Falhas `auth.approval_failed` ja gravadas (qualquer ordem). */
    recentFailures?: FailureRow[];
    /** Ultima presenca do gerente (login com codigo ou step-up proprio). */
    lastPresenceAt?: Date | null;
    /** A trava consultiva do gerente esta com outra aprovacao. */
    busy?: boolean;
    /** O que a verificacao do codigo devolve. */
    verify?:
      { kind: 'ok' } | { kind: 'invalid'; error: Error } | { kind: 'reused' };
  } = {},
) {
  const created: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const failures: FailureRow[] = [...(overrides.recentFailures ?? [])];
  const findMany = jest.fn(
    ({
      where,
      take,
    }: {
      where: {
        createdAt: { gte?: Date; gt?: Date };
        action: string;
        entityId: string;
      };
      take: number;
    }) => {
      const since = where.createdAt.gte ?? where.createdAt.gt;
      const strict = where.createdAt.gt !== undefined;
      return Promise.resolve(
        [...failures]
          .filter((row) =>
            strict
              ? row.createdAt.getTime() > since!.getTime()
              : row.createdAt.getTime() >= since!.getTime(),
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take),
      );
    },
  );
  const tx = {
    $queryRaw: jest
      .fn()
      .mockResolvedValue([{ locked: !(overrides.busy ?? false) }]),
    approvalGrant: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      }),
    },
    auditLog: {
      findMany,
      findFirst: jest
        .fn()
        .mockResolvedValue(
          overrides.lastPresenceAt
            ? { createdAt: overrides.lastPresenceAt }
            : null,
        ),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        audits.push(data);
        // A falha gravada passa a contar para a trava (como no banco).
        if (data.action === 'auth.approval_failed') {
          failures.push({ userId: String(data.userId), createdAt: new Date() });
        }
        return data;
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const approver =
    overrides.approver === undefined
      ? {
          id: 'gerente-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          name: 'Marcos',
          permissions: ['bill.discount.high'],
        }
      : overrides.approver;
  const users = { findAuthUserById: jest.fn().mockResolvedValue(approver) };
  const mfa = {
    isEnabled: jest.fn().mockResolvedValue(overrides.mfaEnabled ?? true),
    verifyApproverCodeWithin: jest
      .fn()
      .mockResolvedValue(overrides.verify ?? { kind: 'ok' }),
  };
  const stepUp = { require: jest.fn().mockResolvedValue(undefined) };
  const service = new ApprovalGrantService(
    prisma as never,
    users as never,
    mfa as never,
    stepUp as never,
  );
  return { service, users, mfa, stepUp, created, audits, tx, prisma };
}

const INPUT = {
  approverUserId: 'gerente-1',
  code: '123456',
  action: 'bill.discount.high',
  amountCents: 6_000,
};

function bodyOf(error: unknown) {
  return (error as { getResponse: () => unknown }).getResponse() as {
    code: string;
    lock?: string;
    message: string;
    retryAfterSeconds: number;
  };
}

describe('ApprovalGrantService.approve', () => {
  it('o gerente aprova: o banco guarda o hash, a resposta leva o comprovante', async () => {
    const { service, mfa, created, audits, tx } = harness();
    const result = await service.approve(CAIXA, INPUT);

    // Serializado por gerente: a trava vem antes de tudo, na transacao.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mfa.verifyApproverCodeWithin).toHaveBeenCalledWith(
      tx,
      { id: 'gerente-1', tenantId: 'tenant-1', branchId: 'branch-1' },
      '123456',
    );
    expect(result.approver).toEqual({ id: 'gerente-1', name: 'Marcos' });
    expect(result.maxAmountCents).toBe(6_000);
    expect(typeof result.approvalToken).toBe('string');
    expect(result.approvalToken.length).toBeGreaterThanOrEqual(40);
    const expiresIn = new Date(result.expiresAt).getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(290_000);
    expect(expiresIn).toBeLessThanOrEqual(300_000);

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      action: 'bill.discount.high',
      maxAmountCents: 6_000,
      approverUserId: 'gerente-1',
      approverName: 'Marcos',
      requestedByUserId: 'caixa-1',
      tokenHash: createHash('sha256')
        .update(result.approvalToken)
        .digest('hex'),
    });
    // O comprovante cru nunca vai para o banco nem para a trilha.
    expect(JSON.stringify(created)).not.toContain(result.approvalToken);
    expect(JSON.stringify(audits)).not.toContain(result.approvalToken);
    expect(audits).toEqual([
      expect.objectContaining({
        action: 'auth.approval_granted',
        userId: 'gerente-1',
      }),
    ]);
  });

  it.each([
    ['nao existe', null],
    [
      'de outra loja',
      {
        id: 'g',
        tenantId: 'tenant-1',
        branchId: 'branch-2',
        name: 'X',
        permissions: ['bill.discount.high'],
      },
    ],
    [
      'de outra conta',
      {
        id: 'g',
        tenantId: 'tenant-2',
        branchId: 'branch-1',
        name: 'X',
        permissions: ['bill.discount.high'],
      },
    ],
  ])('aprovador que %s: APPROVER_NOT_FOUND', async (_label, approver) => {
    const { service, mfa } = harness({ approver });
    expect(
      codeOf(
        await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
      ),
    ).toBe('APPROVER_NOT_FOUND');
    expect(mfa.verifyApproverCodeWithin).not.toHaveBeenCalled();
  });

  it('aprovador sem a permissao da acao: APPROVER_LACKS_PERMISSION', async () => {
    const { service, mfa } = harness({
      approver: {
        id: 'g',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        name: 'Caixa',
        permissions: ['bill.discount.apply'],
      },
    });
    expect(
      codeOf(
        await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
      ),
    ).toBe('APPROVER_LACKS_PERMISSION');
    expect(mfa.verifyApproverCodeWithin).not.toHaveBeenCalled();
  });

  it('aprovador sem app de codigo: APPROVER_MFA_REQUIRED', async () => {
    const { service, mfa } = harness({ mfaEnabled: false });
    expect(
      codeOf(
        await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
      ),
    ).toBe('APPROVER_MFA_REQUIRED');
    expect(mfa.verifyApproverCodeWithin).not.toHaveBeenCalled();
  });

  it('codigo errado nao cria comprovante; a falha e gravada com quem digitou e o erro sai DEPOIS', async () => {
    const wrong = new Error('MFA_FACTOR_INVALID');
    const { service, created, audits } = harness({
      verify: { kind: 'invalid', error: wrong },
    });
    await expect(service.approve(CAIXA, INPUT)).rejects.toBe(wrong);
    expect(created).toHaveLength(0);
    expect(audits).toEqual([
      expect.objectContaining({
        action: 'auth.approval_failed',
        userId: 'caixa-1',
        entity: 'User',
        entityId: 'gerente-1',
        metadata: {
          action: 'bill.discount.high',
          amountCents: 6_000,
          approverUserId: 'gerente-1',
          requestedByUserId: 'caixa-1',
          selfApproved: false,
        },
      }),
    ]);
  });

  it('codigo valido repetido: MFA_CODE_ALREADY_USED, trilha propria, fora da contagem', async () => {
    const { service, created, audits } = harness({
      verify: { kind: 'reused' },
    });
    expect(
      codeOf(
        await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
      ),
    ).toBe('MFA_CODE_ALREADY_USED');
    expect(created).toHaveLength(0);
    expect(audits.map((row) => row.action)).toEqual([
      'auth.approval_code_reused',
    ]);
  });

  it('outra aprovacao do gerente em andamento: 409 na hora, sem verificar nem contar (T1)', async () => {
    const { service, mfa, audits, created } = harness({ busy: true });
    const body = bodyOf(
      await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
    );
    expect(body).toMatchObject({
      code: 'APPROVAL_IN_PROGRESS',
      retryAfterSeconds: 1,
    });
    expect(mfa.verifyApproverCodeWithin).not.toHaveBeenCalled();
    expect(audits).toEqual([]);
    expect(created).toEqual([]);
  });

  it('a falha que COMPLETA o limite grava a trava uma vez (T3)', async () => {
    const now = Date.now();
    const four = Array.from({ length: 4 }, () => ({
      userId: 'caixa-1',
      createdAt: new Date(now - 1_000),
    }));
    const { service, audits } = harness({
      recentFailures: four,
      verify: { kind: 'invalid', error: new Error('MFA_FACTOR_INVALID') },
    });
    await expect(service.approve(CAIXA, INPUT)).rejects.toThrow(
      'MFA_FACTOR_INVALID',
    );
    expect(
      audits.map((row) => [
        row.action,
        (row.metadata as { lock?: string }).lock,
      ]),
    ).toEqual([
      ['auth.approval_failed', undefined],
      ['auth.approvals_locked', 'PAIR'],
    ]);
  });

  it('5 erros do mesmo caixa travam o par: 429 com a trava, sem verificar e sem gravar de novo', async () => {
    const now = Date.now();
    const recentFailures = Array.from({ length: 5 }, (_, index) => ({
      userId: 'caixa-1',
      createdAt: new Date(now - index * 60_000),
    }));
    const { service, mfa, audits } = harness({ recentFailures });
    const body = bodyOf(
      await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
    );
    expect(body.code).toBe('APPROVALS_TEMPORARILY_LOCKED');
    expect(body.lock).toBe('PAIR');
    // O quinto erro (o mais antigo) foi ha 4 min: faltam ~11 min.
    expect(body.retryAfterSeconds).toBeGreaterThan(10 * 60);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(
      APPROVAL_FAIL_WINDOW_MS / 1_000 - 4 * 60,
    );
    expect(mfa.verifyApproverCodeWithin).not.toHaveBeenCalled();
    // A trava ja estava ativa: a recusa nao enche a trilha (T3).
    expect(audits).toEqual([]);
  });

  it('erros fora da janela de 15 min nao travam (o par destrava sozinho)', async () => {
    const old = Date.now() - APPROVAL_FAIL_WINDOW_MS - 60_000;
    const recentFailures = Array.from({ length: 9 }, () => ({
      userId: 'caixa-1',
      createdAt: new Date(old),
    }));
    await expect(
      harness({ recentFailures }).service.approve(CAIXA, INPUT),
    ).resolves.toMatchObject({ action: 'bill.discount.high' });
  });

  it('4 erros deste caixa ainda deixam tentar; 10 de varios travam o gerente', async () => {
    const now = Date.now();
    const four = Array.from({ length: 4 }, () => ({
      userId: 'caixa-1',
      createdAt: new Date(now - 1_000),
    }));
    await expect(
      harness({ recentFailures: four }).service.approve(CAIXA, INPUT),
    ).resolves.toMatchObject({ action: 'bill.discount.high' });
    const ten = Array.from({ length: 10 }, (_, index) => ({
      userId: `outro-${index}`,
      createdAt: new Date(now - 1_000),
    }));
    const body = bodyOf(
      await harness({ recentFailures: ten })
        .service.approve(CAIXA, INPUT)
        .catch((error: unknown) => error),
    );
    expect(body).toMatchObject({
      code: 'APPROVALS_TEMPORARILY_LOCKED',
      lock: 'APPROVER',
    });
  });

  it('teto diario: 20 erros em 24 h travam ate o gerente provar presenca', async () => {
    const now = Date.now();
    // 20 erros espalhados na ultima hora: fora da janela de 15 min.
    const twenty = Array.from({ length: 20 }, (_, index) => ({
      userId: `outro-${index}`,
      createdAt: new Date(now - 20 * 60_000 - index * 1_000),
    }));
    const body = bodyOf(
      await harness({ recentFailures: twenty })
        .service.approve(CAIXA, INPUT)
        .catch((error: unknown) => error),
    );
    expect(body).toMatchObject({
      code: 'APPROVALS_TEMPORARILY_LOCKED',
      lock: 'DAILY',
      message:
        'Aprovações deste gerente travadas por segurança. Ele destrava entrando na conta dele.',
    });
    expect(body.retryAfterSeconds).toBeGreaterThan(23 * 60 * 60);
    // O gerente entrou na conta dele (login com codigo ou step-up proprio)
    // DEPOIS dos erros: o teto recomeca.
    await expect(
      harness({
        recentFailures: twenty,
        lastPresenceAt: new Date(now - 5 * 60_000),
      }).service.approve(CAIXA, INPUT),
    ).resolves.toMatchObject({ action: 'bill.discount.high' });
  });

  it('so a presenca do gerente zera o teto diario: login com codigo ou step-up proprio (T2)', async () => {
    const { service, tx } = harness();
    await service.approve(CAIXA, INPUT);
    const [[args]] = tx.auditLog.findFirst.mock.calls as unknown as Array<
      [{ where: { userId: string; OR: unknown[] } }]
    >;
    expect(args.where.userId).toBe('gerente-1');
    // Aprovacao concedida (`auth.approval_granted`) NAO esta na lista.
    expect(args.where.OR).toEqual([
      { action: 'auth.mfa_step_up' },
      { action: 'auth.login', metadata: { path: ['mfa'], equals: true } },
    ]);
  });

  it('as tres contagens so leem auth.approval_failed: repeticao e acerto nunca contam', async () => {
    const { service, tx } = harness();
    await service.approve(CAIXA, INPUT);
    const calls = tx.auditLog.findMany.mock.calls as unknown as Array<
      [{ where: { action: unknown; entityId: string } }]
    >;
    expect(calls).toHaveLength(2);
    for (const [args] of calls) {
      expect(args.where.action).toBe('auth.approval_failed');
      expect(args.where.entityId).toBe('gerente-1');
    }
  });

  it('acao desconhecida e servico acima de 20% sao recusados', async () => {
    const { service } = harness();
    await expect(
      service.approve(CAIXA, { ...INPUT, action: 'bill.close' }),
    ).rejects.toThrow('Ação de aprovação desconhecida.');
    await expect(
      service.approve(CAIXA, {
        ...INPUT,
        action: 'bill.service.adjust',
        amountCents: 21,
      }),
    ).rejects.toThrow('Valor da aprovação inválido.');
  });
});

describe('ApprovalGrantService.consumeWithin', () => {
  const TOKEN = 'comprovante-de-teste';
  function grant(overrides: Record<string, unknown> = {}) {
    return {
      id: 'grant-1',
      action: 'bill.discount.high',
      maxAmountCents: 6_000,
      approverUserId: 'gerente-1',
      approverName: 'Marcos',
      requestedByUserId: 'caixa-1',
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      ...overrides,
    };
  }
  function tx(row: unknown, count = 1) {
    return {
      approvalGrant: {
        findFirst: jest
          .fn<Promise<unknown>, [{ where: unknown }]>()
          .mockResolvedValue(row),
        updateMany: jest
          .fn<Promise<{ count: number }>, [{ where: unknown }]>()
          .mockResolvedValue({ count }),
      },
      auditLog: { create: jest.fn<unknown, [{ data: unknown }]>() },
    };
  }
  const service = new ApprovalGrantService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const use = (t: unknown, amountCents = 5_500) =>
    service.consumeWithin(t as never, CAIXA, {
      token: TOKEN,
      action: 'bill.discount.high',
      amountCents,
      ref: 'order:o-1',
    });

  it('vale uma vez: procura pelo hash na loja e grava o uso', async () => {
    const t = tx(grant());
    await expect(use(t)).resolves.toEqual({ id: 'gerente-1', name: 'Marcos' });
    expect(t.approvalGrant.findFirst.mock.calls[0][0].where).toEqual({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      tokenHash: createHash('sha256').update(TOKEN).digest('hex'),
    });
    expect(t.approvalGrant.updateMany.mock.calls[0][0].where).toMatchObject({
      id: 'grant-1',
      consumedAt: null,
    });
    expect(t.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: 'auth.approval_used',
      userId: 'caixa-1',
    });
  });

  it.each([
    ['nao existe', null, 5_500],
    ['ja usado', grant({ consumedAt: new Date() }), 5_500],
    ['vencido', grant({ expiresAt: new Date(Date.now() - 1) }), 5_500],
    ['de outra acao', grant({ action: 'bill.service.adjust' }), 5_500],
    ['pedido por outra pessoa', grant({ requestedByUserId: 'outro' }), 5_500],
    ['valor acima do aprovado', grant(), 6_001],
  ])('comprovante %s: APPROVAL_INVALID', async (_label, row, amount) => {
    const t = tx(row);
    expect(codeOf(await use(t, amount).catch((error: unknown) => error))).toBe(
      'APPROVAL_INVALID',
    );
    expect(t.approvalGrant.updateMany).not.toHaveBeenCalled();
  });

  it('dois pedidos com o mesmo comprovante: so um passa', async () => {
    const t = tx(grant(), 0);
    expect(codeOf(await use(t).catch((error: unknown) => error))).toBe(
      'APPROVAL_INVALID',
    );
  });
});

describe('ApprovalGrantService.authorizeWithin', () => {
  function setup() {
    const stepUp = { require: jest.fn().mockResolvedValue(undefined) };
    const service = new ApprovalGrantService(
      {} as never,
      {} as never,
      {} as never,
      stepUp as never,
    );
    const t = {
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'caixa-1', name: 'Ana' }),
      },
      auditLog: { create: jest.fn() },
    };
    return { service, stepUp, t };
  }

  it('sem comprovante e sem a permissao: APPROVAL_REQUIRED', async () => {
    const { service, t } = setup();
    expect(
      codeOf(
        await service
          .authorizeWithin(t as never, CAIXA, ['bill.discount.apply'], {
            action: 'bill.discount.high',
            amountCents: 6_000,
            ref: 'r',
          })
          .catch((error: unknown) => error),
      ),
    ).toBe('APPROVAL_REQUIRED');
  });

  it('o gerente no teclado: desconto alto pede o step-up dele', async () => {
    const { service, stepUp, t } = setup();
    await expect(
      service.authorizeWithin(t as never, CAIXA, ['bill.discount.high'], {
        action: 'bill.discount.high',
        amountCents: 6_000,
        ref: 'r',
      }),
    ).resolves.toEqual({ id: 'caixa-1', name: 'Ana' });
    expect(stepUp.require).toHaveBeenCalledWith(CAIXA, 'bill.discount.high');
  });

  it.each([
    ['order.delivery_fee.override', 0],
    ['bill.service.adjust', 15],
  ] as const)(
    'a propria permissao em %s tambem pede o step-up recente (N11) e deixa trilha',
    async (action, amountCents) => {
      const { service, stepUp, t } = setup();
      await service.authorizeWithin(t as never, CAIXA, [action], {
        action,
        amountCents,
        ref: 'r',
      });
      expect(stepUp.require).toHaveBeenCalledWith(CAIXA, action);
      // Sem comprovante tambem fica na trilha: quem, o que, quanto e onde.
      expect(t.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'auth.approval_self',
          userId: 'caixa-1',
          metadata: { action, amountCents, ref: 'r' },
        }) as unknown,
      });
    },
  );

  it.each(['order.delivery_fee.override', 'bill.service.adjust'] as const)(
    'sem step-up recente, %s pela propria permissao e recusado (MFA_STEP_UP_REQUIRED)',
    async (action) => {
      const { service, stepUp, t } = setup();
      const refused = Object.assign(new Error('step-up'), {
        getResponse: () => ({ code: 'MFA_STEP_UP_REQUIRED' }),
      });
      stepUp.require.mockRejectedValueOnce(refused);
      expect(
        codeOf(
          await service
            .authorizeWithin(t as never, CAIXA, [action], {
              action,
              amountCents: 0,
              ref: 'r',
            })
            .catch((error: unknown) => error),
        ),
      ).toBe('MFA_STEP_UP_REQUIRED');
      expect(t.auditLog.create).not.toHaveBeenCalled();
    },
  );
});
