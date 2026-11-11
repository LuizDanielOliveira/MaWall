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

function harness(
  overrides: {
    approver?: Record<string, unknown> | null;
    mfaEnabled?: boolean;
    /** Falhas recentes na trilha (mais nova primeiro), para a trava. */
    recentFailures?: Array<{ userId: string; createdAt: Date }>;
  } = {},
) {
  const created: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const tx = {
    approvalGrant: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      }),
    },
    auditLog: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        audits.push(data);
        return data;
      }),
    },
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
    verifyApproverCode: jest.fn(
      async (
        _subject: unknown,
        _code: string,
        onVerified: (t: unknown) => unknown,
      ) => {
        await onVerified(tx);
      },
    ),
  };
  const stepUp = { require: jest.fn().mockResolvedValue(undefined) };
  const failures: Array<Record<string, unknown>> = [];
  const prisma = {
    auditLog: {
      findMany: jest
        .fn<Promise<unknown>, [{ where: Record<string, unknown> }]>()
        .mockResolvedValue(overrides.recentFailures ?? []),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        failures.push(data);
        return Promise.resolve(data);
      }),
    },
  };
  const service = new ApprovalGrantService(
    prisma as never,
    users as never,
    mfa as never,
    stepUp as never,
  );
  return { service, users, mfa, stepUp, created, audits, prisma, failures };
}

const INPUT = {
  approverUserId: 'gerente-1',
  code: '123456',
  action: 'bill.discount.high',
  amountCents: 6_000,
};

describe('ApprovalGrantService.approve', () => {
  it('o gerente aprova: o banco guarda o hash, a resposta leva o comprovante', async () => {
    const { service, mfa, created, audits } = harness();
    const result = await service.approve(CAIXA, INPUT);

    expect(mfa.verifyApproverCode).toHaveBeenCalledWith(
      { id: 'gerente-1', tenantId: 'tenant-1', branchId: 'branch-1' },
      '123456',
      expect.any(Function),
      expect.any(Function),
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
    expect(audits[0]).toMatchObject({
      action: 'auth.approval_granted',
      userId: 'gerente-1',
    });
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
    expect(mfa.verifyApproverCode).not.toHaveBeenCalled();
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
    expect(mfa.verifyApproverCode).not.toHaveBeenCalled();
  });

  it('aprovador sem app de codigo: APPROVER_MFA_REQUIRED', async () => {
    const { service, mfa } = harness({ mfaEnabled: false });
    expect(
      codeOf(
        await service.approve(CAIXA, INPUT).catch((error: unknown) => error),
      ),
    ).toBe('APPROVER_MFA_REQUIRED');
    expect(mfa.verifyApproverCode).not.toHaveBeenCalled();
  });

  it('codigo errado nao cria comprovante e a trilha diz quem digitou', async () => {
    const { service, mfa, created, failures } = harness();
    mfa.verifyApproverCode.mockImplementationOnce(
      async (
        _subject: unknown,
        _code: string,
        _onVerified: unknown,
        onFailed: () => Promise<unknown>,
      ) => {
        await onFailed();
        throw new Error('MFA_FACTOR_INVALID');
      },
    );
    await expect(service.approve(CAIXA, INPUT)).rejects.toThrow(
      'MFA_FACTOR_INVALID',
    );
    expect(created).toHaveLength(0);
    expect(failures).toEqual([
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

  it('5 erros do mesmo caixa travam o par; o login do gerente nem e lido', async () => {
    const now = Date.now();
    const recentFailures = Array.from({ length: 5 }, (_, index) => ({
      userId: 'caixa-1',
      createdAt: new Date(now - index * 60_000),
    }));
    const { service, mfa, prisma } = harness({ recentFailures });
    const error: unknown = await service
      .approve(CAIXA, INPUT)
      .catch((caught: unknown) => caught);
    const body = (error as { getResponse: () => unknown }).getResponse() as {
      code: string;
      retryAfterSeconds: number;
    };
    expect(body.code).toBe('APPROVALS_TEMPORARILY_LOCKED');
    // O quinto erro (o mais antigo) foi ha 4 min: faltam ~11 min.
    expect(body.retryAfterSeconds).toBeGreaterThan(10 * 60);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(
      APPROVAL_FAIL_WINDOW_MS / 1_000 - 4 * 60,
    );
    expect(mfa.verifyApproverCode).not.toHaveBeenCalled();
    expect(prisma.auditLog.findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-1',
      action: 'auth.approval_failed',
      entityId: 'gerente-1',
    });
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
    expect(
      codeOf(
        await harness({ recentFailures: ten })
          .service.approve(CAIXA, INPUT)
          .catch((error: unknown) => error),
      ),
    ).toBe('APPROVALS_TEMPORARILY_LOCKED');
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

  it('a taxa e o servico com a permissao nao pedem step-up', async () => {
    const { service, stepUp, t } = setup();
    await service.authorizeWithin(
      t as never,
      CAIXA,
      ['order.delivery_fee.override'],
      { action: 'order.delivery_fee.override', amountCents: 0, ref: 'r' },
    );
    expect(stepUp.require).not.toHaveBeenCalled();
    // Sem comprovante tambem fica na trilha: quem, o que, quanto e onde.
    expect(t.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'auth.approval_self',
        userId: 'caixa-1',
        metadata: {
          action: 'order.delivery_fee.override',
          amountCents: 0,
          ref: 'r',
        },
      }) as unknown,
    });
  });
});
