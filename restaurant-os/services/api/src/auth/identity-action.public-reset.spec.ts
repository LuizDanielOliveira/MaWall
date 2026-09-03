import { TenantContextService } from '../database/tenant-context.service';
import { IdentityActionService } from './identity-action.service';

/**
 * QUEM SABE O E-MAIL NAO PODE APAGAR O LINK DE QUEM TEM A CONTA.
 *
 * Achado AUTH-05 (auditoria de 02/09/2026): `issueWithin` revoga todo token
 * vivo do mesmo usuario e tipo antes de criar o novo, e a rota publica
 * `POST /auth/password-reset/request` (3/min por IP, sem teto por conta)
 * chegava nela sem nenhuma restricao. Um anonimo com o e-mail da vitima
 * revogava, quantas vezes quisesse, o link que o super-admin acabara de
 * entregar em maos — e bombardeava a caixa de entrada no caminho.
 *
 * A restricao: a emissao publica NAO revoga um link emitido por operador
 * (`createdBy` preenchido) enquanto ele estiver vivo, e nao reemite dentro da
 * janela de reemissao apos uma emissao publica. Nos dois casos a resposta e a
 * MESMA `GENERIC_ACCEPTED` de sempre — a rota nao vira oraculo de existencia
 * nem de "ha link pendente".
 */
describe('IdentityActionService — recuperacao publica nao revoga link vigente', () => {
  type ActiveLink = {
    id: string;
    createdBy: string | null;
    createdAt: Date;
    expiresAt: Date;
  };

  function setup(active: ActiveLink | null) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      accountActionToken: {
        findFirst: jest.fn().mockResolvedValue(active),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'action-new' }),
      },
    };
    const prisma = {
      tenant: { findFirst: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'vitima@demo.com',
          name: 'Vitima',
          status: 'ACTIVE',
        }),
      },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          timezone: 'America/Sao_Paulo',
        }),
      },
      $transaction: jest.fn((work: (client: typeof tx) => unknown) => work(tx)),
    };
    const config = {
      get: jest.fn((key: string, fallback?: unknown) =>
        key === 'NODE_ENV' ? 'production' : fallback,
      ),
    };
    const audit = {
      createWithin: jest
        .fn<
          Promise<{ id: string }>,
          [unknown, { action: string; metadata?: Record<string, unknown> }]
        >()
        .mockResolvedValue({ id: 'audit-1' }),
    };
    const mail = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue({ status: 'SENT' }),
    };
    const service = new IdentityActionService(
      prisma as never,
      config as never,
      audit as never,
      new TenantContextService(),
      mail as never,
    );
    return { service, tx, audit, mail };
  }

  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);
  const inMinutes = (minutes: number) =>
    new Date(Date.now() + minutes * 60_000);

  function suppressedReason(audit: ReturnType<typeof setup>['audit']) {
    return audit.createWithin.mock.calls.find(
      ([, entry]) => entry.action === 'auth.password_reset_request_suppressed',
    )?.[1].metadata?.reason;
  }

  it('nao revoga o link emitido pelo operador enquanto ele estiver vivo', async () => {
    const { service, tx, audit, mail } = setup({
      id: 'action-admin',
      createdBy: 'platform@mawall.app',
      createdAt: minutesAgo(30),
      expiresAt: inMinutes(30),
    });

    const response = await service.requestPasswordReset(
      'vitima@demo.com',
      '203.0.113.9',
    );

    expect(response.accepted).toBe(true);
    // O link do operador continua de pe: nada foi revogado, nada foi criado.
    expect(tx.accountActionToken.updateMany).not.toHaveBeenCalled();
    expect(tx.accountActionToken.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
    expect(suppressedReason(audit)).toBe('OPERATOR_LINK_ACTIVE');
  });

  it('reemissao publica dentro da janela nao revoga o link que acabou de sair', async () => {
    const { service, tx, audit, mail } = setup({
      id: 'action-public',
      createdBy: null,
      createdAt: minutesAgo(1),
      expiresAt: inMinutes(59),
    });

    const response = await service.requestPasswordReset(
      'vitima@demo.com',
      '203.0.113.9',
    );

    expect(response.accepted).toBe(true);
    expect(tx.accountActionToken.updateMany).not.toHaveBeenCalled();
    expect(tx.accountActionToken.create).not.toHaveBeenCalled();
    expect(mail.send).not.toHaveBeenCalled();
    expect(suppressedReason(audit)).toBe('REISSUE_COOLDOWN');
  });

  it('passada a janela, a reemissao publica volta a valer e o link antigo cai', async () => {
    const { service, tx, mail } = setup({
      id: 'action-public',
      createdBy: null,
      createdAt: minutesAgo(20),
      expiresAt: inMinutes(40),
    });

    await service.requestPasswordReset('vitima@demo.com', '203.0.113.9');

    expect(tx.accountActionToken.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.accountActionToken.create).toHaveBeenCalledTimes(1);
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  it('sem link vigente, emite normalmente', async () => {
    const { service, tx, mail } = setup(null);

    await service.requestPasswordReset('vitima@demo.com', '203.0.113.9');

    expect(tx.accountActionToken.create).toHaveBeenCalledTimes(1);
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  it('a resposta publica e identica com link suprimido e com link emitido', async () => {
    const suprimido = setup({
      id: 'action-admin',
      createdBy: 'platform@mawall.app',
      createdAt: minutesAgo(1),
      expiresAt: inMinutes(59),
    });
    const emitido = setup(null);

    const a = await suprimido.service.requestPasswordReset(
      'vitima@demo.com',
      '203.0.113.9',
    );
    const b = await emitido.service.requestPasswordReset(
      'vitima@demo.com',
      '203.0.113.9',
    );

    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
