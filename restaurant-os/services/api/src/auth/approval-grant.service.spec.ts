import { createHash } from 'node:crypto';
import { ApprovalGrantService } from './approval-grant.service';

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
  const service = new ApprovalGrantService(
    {} as never,
    users as never,
    mfa as never,
    stepUp as never,
  );
  return { service, users, mfa, stepUp, created, audits };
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

  it('codigo errado nao cria comprovante', async () => {
    const { service, mfa, created } = harness();
    mfa.verifyApproverCode.mockRejectedValueOnce(
      new Error('MFA_FACTOR_INVALID'),
    );
    await expect(service.approve(CAIXA, INPUT)).rejects.toThrow(
      'MFA_FACTOR_INVALID',
    );
    expect(created).toHaveLength(0);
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
  });
});
