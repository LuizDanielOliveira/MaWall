import { ConflictException, Logger } from '@nestjs/common';
import type { IntegrationConnectionStatus } from '@prisma/client';
import { AUTHORITY_REASONS } from './integration-authority';
import {
  effectAuthorityDecision,
  INTEGRATION_EFFECT_CAPABILITIES,
  isConnectionLive,
  loadKillSwitchInput,
  resolveKillSwitch,
  type KillSwitchInput,
} from './integration-kill-switch';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';
import { drainProviderCommands } from './integration-sync.service';
import { IntegrationAdapterError } from './contracts/integration-adapter';

/**
 * Fault matrix do kill switch do kernel (INT-KERNEL-001).
 *
 * As duas provas que o registro pedia e nenhum teste dava:
 * - PAUSED bloqueia efeito — inclusive comando JA enfileirado no diario;
 * - rebaixamento de politica (policy downgrade) congela o drain na hora,
 *   sem tocar nos comandos (eles esperam o resume, nao viram falha).
 */

const SOR_POLICY = {
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: true,
  ownsKitchenTickets: true,
  ownsBilling: true,
  ownsFiscal: true,
} as const;

const MIRROR_POLICY = {
  authorityMode: 'CONTROL_PLANE_READ',
  ownsOrderLifecycle: false,
  ownsStockEffects: false,
  ownsKitchenTickets: false,
  ownsBilling: false,
  ownsFiscal: false,
} as const;

const ASSISTED_POLICY = {
  ...MIRROR_POLICY,
  authorityMode: 'ASSISTED_WRITE',
} as const;

function input(
  status: IntegrationConnectionStatus | null,
  policy: KillSwitchInput['policy'],
): KillSwitchInput {
  return { status, policy };
}

describe('resolveKillSwitch — a matriz pura', () => {
  it('conexao pausada nega TODAS as capabilities, mesmo com matriz SOR completa', () => {
    for (const capability of INTEGRATION_EFFECT_CAPABILITIES) {
      const decision = resolveKillSwitch(
        input('PAUSED', SOR_POLICY),
        capability,
      );
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toBe('kill_switch_connection_paused');
    }
  });

  it.each(['DRAFT', 'DISCONNECTED'] as const)(
    'status %s nega tudo com motivo proprio',
    (status) => {
      const decision = resolveKillSwitch(input(status, SOR_POLICY), 'MIRROR');
      expect(decision.allowed).toBe(false);
      expect(decision.reason).toBe(
        `kill_switch_connection_${status.toLowerCase()}`,
      );
    },
  );

  it('conexao removida (status null) nega tudo — sumir nao e permissao', () => {
    const decision = resolveKillSwitch(input(null, SOR_POLICY), 'MIRROR');
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('kill_switch_connection_missing');
  });

  it('viva + sem politica: so espelho — omissao nunca produz efeito', () => {
    for (const capability of INTEGRATION_EFFECT_CAPABILITIES) {
      const decision = resolveKillSwitch(input('ACTIVE', null), capability);
      expect(decision.allowed).toBe(capability === 'MIRROR');
      expect(decision.reason).toBe(AUTHORITY_REASONS.UNCONFIGURED);
    }
  });

  it('viva + ASSISTED_WRITE: comanda o provedor, nenhum efeito local', () => {
    expect(
      resolveKillSwitch(input('ACTIVE', ASSISTED_POLICY), 'COMMAND_PROVIDER')
        .allowed,
    ).toBe(true);
    for (const capability of [
      'MATERIALIZE_ORDER',
      'STOCK_EFFECTS',
      'KITCHEN_TICKETS',
      'BILLING',
      'FISCAL',
    ] as const) {
      expect(
        resolveKillSwitch(input('ACTIVE', ASSISTED_POLICY), capability).allowed,
      ).toBe(false);
    }
  });

  it('viva + SOR completa: tudo permitido; DEGRADED conta como viva', () => {
    for (const status of ['ACTIVE', 'DEGRADED'] as const) {
      for (const capability of INTEGRATION_EFFECT_CAPABILITIES) {
        expect(
          resolveKillSwitch(input(status, SOR_POLICY), capability).allowed,
        ).toBe(true);
      }
    }
  });

  it('linha SOR incoerente (efeito sem posse do pedido) nega os efeitos', () => {
    const incoherent = {
      ...SOR_POLICY,
      ownsOrderLifecycle: false,
    };
    const decision = resolveKillSwitch(
      input('ACTIVE', incoherent),
      'STOCK_EFFECTS',
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe(AUTHORITY_REASONS.INCOHERENT);
  });
});

describe('effectAuthorityDecision — a decisao que a materializacao consome', () => {
  it('viva delega a matriz sem mexer em nada', () => {
    const decision = effectAuthorityDecision(input('ACTIVE', SOR_POLICY));
    expect(decision.mayMaterializeOrder).toBe(true);
    expect(decision.mayCommandProvider).toBe(true);
    expect(decision.reason).toBe(AUTHORITY_REASONS.SOR);
  });

  it('morta forca espelho-somente, com o status no motivo', () => {
    const decision = effectAuthorityDecision(input('PAUSED', SOR_POLICY));
    expect(decision.mayMaterializeOrder).toBe(false);
    expect(decision.mayApplyStockEffects).toBe(false);
    expect(decision.mayCreateKitchenTickets).toBe(false);
    expect(decision.mayCreateBilling).toBe(false);
    expect(decision.mayIssueFiscal).toBe(false);
    expect(decision.mayCommandProvider).toBe(false);
    expect(decision.reason).toBe('kill_switch_connection_paused');
  });

  it('isConnectionLive: a definicao unica de "viva"', () => {
    expect(isConnectionLive('ACTIVE')).toBe(true);
    expect(isConnectionLive('DEGRADED')).toBe(true);
    expect(isConnectionLive('PAUSED')).toBe(false);
    expect(isConnectionLive('DRAFT')).toBe(false);
    expect(isConnectionLive('DISCONNECTED')).toBe(false);
    expect(isConnectionLive(null)).toBe(false);
  });
});

type FindArgs = Record<string, unknown>;

function readerDouble(options: {
  status: IntegrationConnectionStatus | null;
  policy: Record<string, unknown> | null;
}) {
  const connectionQueries: FindArgs[] = [];
  const policyQueries: FindArgs[] = [];
  return {
    connectionQueries,
    policyQueries,
    integrationConnection: {
      findUnique: jest.fn((args: FindArgs) => {
        connectionQueries.push(args);
        return Promise.resolve(
          options.status === null ? null : { status: options.status },
        );
      }),
    },
    integrationAuthorityPolicy: {
      findUnique: jest.fn((args: FindArgs) => {
        policyQueries.push(args);
        return Promise.resolve(options.policy);
      }),
    },
  };
}

describe('loadKillSwitchInput — leitura escopada ao tenant', () => {
  it('as DUAS consultas carregam o tenantId do escopo', async () => {
    const db = readerDouble({ status: 'ACTIVE', policy: null });
    await loadKillSwitchInput(db as never, {
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
    });

    expect(db.connectionQueries[0]).toEqual({
      where: { id: 'conn-1', tenantId: 'tenant-1' },
      select: { status: true },
    });
    expect(db.policyQueries[0]).toEqual({
      where: {
        connectionId_entityType: {
          connectionId: 'conn-1',
          entityType: 'ORDER',
        },
        tenantId: 'tenant-1',
      },
    });
  });
});

describe('IntegrationKillSwitchService.assert — o 409 dos caminhos de requisicao', () => {
  it('bloqueado vira ConflictException com capability e motivo auditavel', async () => {
    const service = new IntegrationKillSwitchService(
      readerDouble({ status: 'PAUSED', policy: SOR_POLICY }) as never,
    );
    const attempt = service.assert(
      { tenantId: 'tenant-1', connectionId: 'conn-1' },
      'COMMAND_PROVIDER',
    );
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await attempt.catch((error: ConflictException) => {
      expect(error.getResponse()).toMatchObject({
        code: 'INTEGRATION_EFFECT_BLOCKED',
        capability: 'COMMAND_PROVIDER',
        reason: 'kill_switch_connection_paused',
      });
    });
  });

  it('permitido devolve a decisao e nao lanca', async () => {
    const service = new IntegrationKillSwitchService(
      readerDouble({ status: 'ACTIVE', policy: ASSISTED_POLICY }) as never,
    );
    await expect(
      service.assert(
        { tenantId: 'tenant-1', connectionId: 'conn-1' },
        'COMMAND_PROVIDER',
      ),
    ).resolves.toMatchObject({ allowed: true });
  });
});

/**
 * O drain e o funil unico de TODO comando enfileirado — e por isso e AQUI que
 * o kill switch tem de vencer. Estes cenarios provam o buraco que existia:
 * comando ja PENDING saia mesmo com a conexao pausada ou a matriz rebaixada.
 */
describe('drainProviderCommands x kill switch — a fault matrix do funil', () => {
  const CONN = { id: 'conn-1', tenantId: 'tenant-1' };

  function drainDouble(options: {
    status: IntegrationConnectionStatus | null;
    policy: Record<string, unknown> | null;
    /** Quantos PENDING o diario reporta quando o gate esta bloqueado. */
    heldPending?: number;
  }) {
    const reader = readerDouble(options);
    const command = {
      id: 'cmd-1',
      tenantId: CONN.tenantId,
      branchId: 'branch-1',
      connectionId: CONN.id,
      merchantRef: 'merchant-1',
      executionRevision: 1,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: 8,
      type: 'ACCEPT_ORDER',
      externalId: 'ext-1',
      idempotencyKey: 'key-1',
      payload: null,
      providerRef: null,
      lastErrorAt: null,
      respondedAt: null,
      nextAttemptAt: null,
      createdAt: new Date('2026-08-06T11:00:00.000Z'),
      sequence: 1n,
    };
    const matchesCommand = (where: FindArgs) =>
      (
        [
          'id',
          'tenantId',
          'branchId',
          'connectionId',
          'merchantRef',
          'executionRevision',
          'type',
          'externalId',
          'idempotencyKey',
          'status',
          'attempts',
        ] as const
      ).every(
        (field) =>
          where[field] === undefined || where[field] === command[field],
      );
    const client = {
      $queryRaw: jest.fn((query: { strings: readonly string[] }) =>
        Promise.resolve([
          {
            id: query.strings.join('').includes('SELECT cmd."id"')
              ? command.id
              : CONN.id,
          },
        ]),
      ),
      integrationConnection: {
        ...reader.integrationConnection,
        findFirst: jest.fn((args: { where: FindArgs }) =>
          Promise.resolve(
            options.status !== null &&
              args.where.id === CONN.id &&
              args.where.tenantId === CONN.tenantId &&
              args.where.branchId === command.branchId
              ? {
                  ...CONN,
                  branchId: command.branchId,
                  provider: 'ifood',
                  status: options.status,
                  executionRevision: command.executionRevision,
                  config: { merchantId: command.merchantRef },
                }
              : null,
          ),
        ),
      },
      integrationAuthorityPolicy: reader.integrationAuthorityPolicy,
      providerCommandJournal: {
        // O mesmo estado sustenta a releitura, o claim e o CAS do desfecho.
        updateMany: jest.fn((args: { where: FindArgs; data: FindArgs }) => {
          const matched = matchesCommand(args.where);
          if (matched) Object.assign(command, args.data);
          return Promise.resolve({ count: matched ? 1 : 0 });
        }),
        // O `count` (agregacao) do sinal de represamento — leitura, nao
        // escrita: nao viola o "diario intacto" do gate bloqueado. Zero por
        // padrao para os cenarios de congelamento nao poluirem o console.
        count: jest.fn(() => Promise.resolve(options.heldPending ?? 0)),
        findFirst: jest.fn((args: { where: FindArgs }) =>
          // Uma unica linha na fixture: a consulta de predecessor distinto
          // nao encontra nada. O candidato precisa passar pelo escopo/CAS.
          Promise.resolve(matchesCommand(args.where) ? { ...command } : null),
        ),
        findMany: jest.fn((args: { where: FindArgs }) =>
          Promise.resolve([
            ...(args.where.status === 'PENDING' && command.status === 'PENDING'
              ? [{ ...command }]
              : []),
          ]),
        ),
        update: jest.fn(() => Promise.resolve({})),
      },
    };
    const prisma = {
      ...client,
      $transaction: jest.fn(
        (callback: (tx: typeof client) => Promise<unknown>) => callback(client),
      ),
    };
    const adapter = {
      supportedCommands: ['ACCEPT_ORDER'],
      sendCommand: jest.fn(() => Promise.resolve({ kind: 'SUCCESS' })),
    };
    return { prisma, adapter };
  }

  it('PAUSED congela o funil: nada eleito, nada enviado, diario intacto', async () => {
    const h = drainDouble({ status: 'PAUSED', policy: SOR_POLICY });

    await drainProviderCommands(
      h.prisma as never,
      h.adapter as never,
      {} as never,
      CONN,
      new Date('2026-08-06T12:00:00.000Z'),
    );

    expect(h.adapter.sendCommand).not.toHaveBeenCalled();
    // Nem o reaper, nem a eleicao, nem o claim: bloqueado nao escreve NADA —
    // o comando espera o resume como PENDING, exatamente como estava.
    expect(h.prisma.providerCommandJournal.updateMany).not.toHaveBeenCalled();
    expect(h.prisma.providerCommandJournal.findMany).not.toHaveBeenCalled();
    expect(h.prisma.providerCommandJournal.update).not.toHaveBeenCalled();
  });

  /**
   * O congelamento por autoridade nao pode ser MUDO. O caso que doi: conexao
   * migrada sem linha na matriz — o default restritivo segura ate o "86" de
   * catalogo como PENDING para sempre, sem 409 e sem exaustao de attempts.
   * A fila que cresce em silencio precisa de um sinal com o motivo auditavel.
   */
  it('gate bloqueado com fila PENDING emite o aviso de represamento com o motivo', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      const h = drainDouble({ status: 'ACTIVE', policy: null, heldPending: 3 });

      await drainProviderCommands(
        h.prisma as never,
        h.adapter as never,
        {} as never,
        CONN,
        new Date('2026-08-06T12:00:00.000Z'),
      );

      expect(h.adapter.sendCommand).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      const message = String(warn.mock.calls[0][0]);
      expect(message).toContain('conn-1');
      expect(message).toContain('3');
      expect(message).toContain(AUTHORITY_REASONS.UNCONFIGURED);
    } finally {
      warn.mockRestore();
    }
  });

  it('gate bloqueado com diario vazio fica quieto: nada represado, nada a avisar', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      const h = drainDouble({ status: 'PAUSED', policy: null, heldPending: 0 });

      await drainProviderCommands(
        h.prisma as never,
        h.adapter as never,
        {} as never,
        CONN,
        new Date('2026-08-06T12:00:00.000Z'),
      );

      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('policy downgrade congela comandos JA enfileirados — o buraco que existia', async () => {
    const h = drainDouble({ status: 'ACTIVE', policy: MIRROR_POLICY });

    await drainProviderCommands(
      h.prisma as never,
      h.adapter as never,
      {} as never,
      CONN,
      new Date('2026-08-06T12:00:00.000Z'),
    );

    expect(h.adapter.sendCommand).not.toHaveBeenCalled();
    expect(h.prisma.providerCommandJournal.updateMany).not.toHaveBeenCalled();
  });

  it('politica removida tambem congela: ausencia e o default restritivo', async () => {
    const h = drainDouble({ status: 'ACTIVE', policy: null });

    await drainProviderCommands(
      h.prisma as never,
      h.adapter as never,
      {} as never,
      CONN,
      new Date('2026-08-06T12:00:00.000Z'),
    );

    expect(h.adapter.sendCommand).not.toHaveBeenCalled();
  });

  it.each([
    ['ACTIVE', SOR_POLICY],
    ['DEGRADED', SOR_POLICY],
    ['ACTIVE', ASSISTED_POLICY],
  ] as const)(
    'viva (%s) com matriz que comanda: o comando sai e o desfecho e gravado',
    async (status, policy) => {
      const h = drainDouble({ status, policy });

      await drainProviderCommands(
        h.prisma as never,
        h.adapter as never,
        {} as never,
        CONN,
        new Date('2026-08-06T12:00:00.000Z'),
      );

      expect(h.adapter.sendCommand).toHaveBeenCalledTimes(1);
      // Orders usa a assinatura compartilhada sem receber hooks de catalogo.
      expect(h.adapter.sendCommand).toHaveBeenCalledWith(
        expect.anything(),
        {
          type: 'ACCEPT_ORDER',
          externalId: 'ext-1',
          idempotencyKey: 'key-1',
          payload: undefined,
        },
        undefined,
      );
    },
  );

  /**
   * O catch do drain e o mapa de ULTIMA instancia para adapter sem catch
   * proprio: excecao pre-flight (`neverDispatched`) vira TRANSIENT — provado
   * aqui pelo `lastError` prefixado com o CODIGO, que so o ramo TRANSIENT de
   * `commandOutcomeFromError` escreve — e o comando reagenda como PENDING em
   * vez de caminhar para reconciliacao humana.
   */
  it('adapter que LANCA o erro pre-flight do rate limiter: o drain grava TRANSIENT, nao UNKNOWN', async () => {
    const h = drainDouble({ status: 'ACTIVE', policy: ASSISTED_POLICY });
    h.adapter.sendCommand.mockRejectedValueOnce(
      new IntegrationAdapterError(
        'INTEGRATION_HTTP_RATE_LIMITED',
        'O provedor pediu silencio; a requisicao foi segurada.',
        true,
        true,
      ),
    );

    await drainProviderCommands(
      h.prisma as never,
      h.adapter as never,
      {} as never,
      CONN,
      new Date('2026-08-06T12:00:00.000Z'),
    );

    // O desfecho e gravado por `updateMany` condicionado a IN_FLIGHT (a
    // prova do parceiro vinda pelo polling nunca e sobrescrita); a ultima
    // chamada e o fechamento, a anterior e o claim PENDING -> IN_FLIGHT.
    const calls = h.prisma.providerCommandJournal.updateMany.mock.calls;
    const written = calls[calls.length - 1][0] as {
      where: { status: string };
      data: { status: string; lastError: string };
    };
    expect(written.where.status).toBe('IN_FLIGHT');
    // PENDING reagendado (nao FAILED) e o motivo carrega o codigo pre-flight.
    expect(written.data.status).toBe('PENDING');
    expect(written.data.lastError).toContain('INTEGRATION_HTTP_RATE_LIMITED:');
  });
});
