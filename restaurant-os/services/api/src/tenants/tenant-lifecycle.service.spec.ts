import { ConflictException, ForbiddenException } from '@nestjs/common';
import {
  DeliveryStatus,
  PaymentChargeStatus,
  PublicOrderTicketStatus,
  SubscriptionStatus,
  TenantLifecycleStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import { RETENTION_POLICY_VERSION } from '../data-retention/retention-policy';
import { tenantOffboardingWriteTargets } from '../data-retention/tenant-offboarding-plan';
import type { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  describeTenantDeletionRefusal,
  tenantLifecycleConfirmation,
  TenantLifecycleService,
} from './tenant-lifecycle.service';

/**
 * A ESCADA DO ENCERRAMENTO, PROVADA PELA FALHA.
 *
 * Cada bloco existe porque um estado ERRADO era alcancavel, e quase nenhum
 * deles produzia sintoma na hora:
 *
 *   - suspender com caixa ABERTO deixaria dinheiro contado por ninguem numa
 *     gaveta que ninguem mais consegue fechar (o operador nao entra mais);
 *   - suspender sem carimbar QUEM foi trancado faria a reativacao devolver
 *     acesso ao funcionario que o proprio restaurante havia demitido;
 *   - gravar a auditoria DEPOIS da mutacao produz o unico estado impossivel de
 *     explicar depois: a conta cortada e nenhuma linha dizendo por quem;
 *   - escrever o status sem reafirmar o esperado deixa dois cliques
 *     simultaneos aplicarem dois degraus diferentes na mesma conta;
 *   - anonimizar sem cobrir um modelo do plano responde 200 com o telefone
 *     ainda no banco.
 */

const TENANT = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  name: 'Cantina do Porto',
  slug: 'cantina-do-porto',
  lifecycleStatus: TenantLifecycleStatus.ACTIVE,
  lifecycleReason: null,
  lifecycleChangedAt: null,
  lifecycleChangedBy: null,
  anonymizedAt: null,
  anonymizedPolicyVersion: null,
};

const ATOR = {
  actorEmail: 'dono@mawall.com.br',
  actorUserId: 'super-1',
};

const MOTIVO = 'Encerramento solicitado pelo titular por escrito.';

type Chamada = { model: string; op: string; args: Record<string, unknown> };

function montar(
  overrides: {
    tenant?: Record<string, unknown> | null;
    openRegisters?: number;
    openSessions?: number;
    /** Tickets do link PENDING_REVIEW com cobranca PAID/SETTLED. */
    paidTickets?: number;
    /** Entregas nao concluidas cuja conta ja tem `paidCents > 0`. */
    paidDeliveries?: number;
    activeUsers?: Array<{ id: string; status?: string }>;
    suspendedUsers?: Array<{ id: string }>;
    holds?: Array<Record<string, unknown>>;
    subscriptions?: Array<{ id: string; status: SubscriptionStatus }>;
    tenantUpdateCount?: number;
  } = {},
) {
  const chamadas: Chamada[] = [];
  const auditoria: Array<Record<string, unknown>> = [];
  const desconectados: string[] = [];

  const registrar = (model: string, op: string, args: unknown) => {
    chamadas.push({
      model,
      op,
      args: (args ?? {}) as Record<string, unknown>,
    });
  };

  const contador = (model: string, valor: number) => ({
    count: (args: unknown) => {
      registrar(model, 'count', args);
      return Promise.resolve(valor);
    },
  });

  const escrita = (model: string, count = 0) => ({
    updateMany: (args: unknown) => {
      registrar(model, 'updateMany', args);
      return Promise.resolve({ count });
    },
    deleteMany: (args: unknown) => {
      registrar(model, 'deleteMany', args);
      return Promise.resolve({ count });
    },
  });

  const tenantRow = overrides.tenant === undefined ? TENANT : overrides.tenant;

  const delegates: Record<string, Record<string, unknown>> = {
    courier: {
      findMany: (args: unknown) => {
        registrar('courier', 'findMany', args);
        return Promise.resolve([{ id: 'courier-1', branchId: 'branch-1' }]);
      },
    },
    tenant: {
      findUnique: (args: unknown) => {
        registrar('tenant', 'findUnique', args);
        return Promise.resolve(tenantRow);
      },
      updateMany: (args: unknown) => {
        registrar('tenant', 'updateMany', args);
        return Promise.resolve({ count: overrides.tenantUpdateCount ?? 1 });
      },
    },
    cashRegister: contador('cashRegister', overrides.openRegisters ?? 0),
    tableSession: contador('tableSession', overrides.openSessions ?? 0),
    publicOrderTicket: {
      /*
       * ESTE MOCK OBEDECE O FILTRO — mesma disciplina do `tenantSubscription`
       * logo abaixo, e aqui ela e o teste inteiro.
       *
       * Um `count` que devolvesse o numero combinado para QUALQUER `where`
       * daria verde para tres servicos diferentes e errados: o que conta todo
       * ticket da conta (incluindo o `ACCEPTED`, que ja virou pedido, e o
       * `EXPIRED`, que ja acabou), o que conta ticket sem dinheiro nenhum
       * dentro (a sacola abandonada com um QR que ninguem pagou), e o que
       * esquece o `tenantId` e conta a plataforma inteira. Fora dos tres
       * filtros a resposta e 0 — a consulta errada nao encontra nada.
       */
      count: (args: unknown) => {
        registrar('publicOrderTicket', 'count', args);
        const where =
          (args as { where?: Record<string, unknown> })?.where ?? {};
        const escopada = where.tenantId === TENANT.id;
        const pendente =
          where.status === PublicOrderTicketStatus.PENDING_REVIEW;
        const filtroDeCobranca = where.paymentCharges as {
          some?: { status?: { in?: PaymentChargeStatus[] } };
        };
        const cobrancas = filtroDeCobranca?.some?.status?.in ?? [];
        const comDinheiroDentro =
          cobrancas.includes(PaymentChargeStatus.PAID) &&
          cobrancas.includes(PaymentChargeStatus.SETTLED);
        return Promise.resolve(
          escopada && pendente && comDinheiroDentro
            ? (overrides.paidTickets ?? 0)
            : 0,
        );
      },
    },
    deliveryOrder: {
      /*
       * MESMA DISCIPLINA DO DUBLE ACIMA, com os filtros DESTE eixo.
       *
       * Os tres jeitos errados de perguntar, e por que cada um tem de achar
       * zero: contar a entrega CANCELADA (ela ja acabou e ja abriu estorno
       * quando havia o que estornar); contar entrega sem dinheiro dentro (a de
       * dinheiro na porta, que so vira receita quando o entregador volta — nao
       * ha centavo de consumidor capturado nela); e esquecer o `tenantId`, que
       * contaria a plataforma inteira.
       *
       * QUEM RESPONDE "EM VOO" E `settledAt`, E NAO O STATUS. `DELIVERED` tem
       * de estar na lista: a marca de ENTREGA nao prova acerto nenhum, e uma
       * conta paga com a corrida marcada como entregue e sem `settledAt` e
       * exatamente o dinheiro que este gate existe para nao deixar passar. A
       * lista continua excluindo `CANCELLED`, e `settledAt: null` continua
       * sendo o que tira da conta a linha ja baixada.
       */
      count: (args: unknown) => {
        registrar('deliveryOrder', 'count', args);
        const where =
          (args as { where?: Record<string, unknown> })?.where ?? {};
        const escopada = where.tenantId === TENANT.id;
        const emRota = (
          (where.status as { in?: DeliveryStatus[] })?.in ?? []
        ).slice();
        const naoCancelada =
          emRota.includes(DeliveryStatus.PENDING) &&
          emRota.includes(DeliveryStatus.ASSIGNED) &&
          emRota.includes(DeliveryStatus.DISPATCHED) &&
          emRota.includes(DeliveryStatus.DELIVERED) &&
          !emRota.includes(DeliveryStatus.CANCELLED);
        const semBaixa = where.settledAt === null;
        const contaPaga = where.order as {
          bill?: { paidCents?: { gt?: number } };
        };
        const comDinheiroDentro = contaPaga?.bill?.paidCents?.gt === 0;
        return Promise.resolve(
          escopada && naoCancelada && semBaixa && comDinheiroDentro
            ? (overrides.paidDeliveries ?? 0)
            : 0,
        );
      },
    },
    dataRetentionHold: {
      findMany: (args: unknown) => {
        registrar('dataRetentionHold', 'findMany', args);
        return Promise.resolve(overrides.holds ?? []);
      },
    },
    tenantSubscription: {
      findMany: (args: unknown) => {
        registrar('tenantSubscription', 'findMany', args);
        /*
         * O MOCK OBEDECE O FILTRO DE PROPOSITO. Devolver a lista inteira
         * ignorando o `where` faria este teste passar mesmo que o servico
         * esquecesse de excluir a assinatura ja CANCELLED — e a transicao
         * `CANCELLED -> CANCELLED` nao existe na tabela do comercial.
         */
        const where =
          (args as { where?: Record<string, unknown> })?.where ?? {};
        const naoCancelada =
          (where.status as { not?: SubscriptionStatus } | undefined)?.not ===
          SubscriptionStatus.CANCELLED;
        const todas = overrides.subscriptions ?? [];
        return Promise.resolve(
          naoCancelada
            ? todas.filter((s) => s.status !== SubscriptionStatus.CANCELLED)
            : todas,
        );
      },
      updateMany: (args: unknown) => {
        registrar('tenantSubscription', 'updateMany', args);
        return Promise.resolve({ count: 1 });
      },
    },
    user: {
      count: (args: unknown) => {
        registrar('user', 'count', args);
        return Promise.resolve(0);
      },
      findMany: (args: unknown) => {
        registrar('user', 'findMany', args);
        const where =
          (args as { where?: Record<string, unknown> })?.where ?? {};
        const buscandoSuspensos = 'platformSuspendedAt' in where;
        return Promise.resolve(
          buscandoSuspensos
            ? (overrides.suspendedUsers ?? [])
            : (overrides.activeUsers ?? [{ id: 'user-1' }, { id: 'user-2' }]),
        );
      },
      updateMany: (args: unknown) => {
        registrar('user', 'updateMany', args);
        return Promise.resolve({ count: 2 });
      },
    },
    refreshToken: escrita('refreshToken', 3),
    accountActionToken: escrita('accountActionToken', 1),
    /*
     * Fora do plano de encerramento (nao guarda dado pessoal), mas apagada
     * pela anonimizacao: um bearer vivo para uma conta com lapide e uma
     * sessao a mais do que a loja fechada deveria ter.
     */
    storeCustomerSession: escrita('storeCustomerSession', 2),
    storeCustomerDeviceSession: escrita('storeCustomerDeviceSession', 2),
    storeCustomerAccount: {
      findMany: (args: unknown) => {
        registrar('storeCustomerAccount', 'findMany', args);
        return Promise.resolve([{ id: 'account-a' }, { id: 'account-b' }]);
      },
    },
  };

  for (const entry of tenantOffboardingWriteTargets()) {
    const model = entry.model.charAt(0).toLowerCase() + entry.model.slice(1);
    delegates[model] = { ...(delegates[model] ?? {}), ...escrita(model, 4) };
  }

  const prisma = {
    ...delegates,
    $executeRaw: (...args: unknown[]) => {
      registrar('$raw', 'executeRaw', { args });
      return Promise.resolve(1);
    },
    $executeRawUnsafe: (...args: unknown[]) => {
      registrar('$raw', 'executeRawUnsafe', { args });
      return Promise.resolve(1);
    },
    $queryRaw: (...args: unknown[]) => {
      registrar('$raw', 'queryRaw', { args });
      return Promise.resolve([{ locked: true }]);
    },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  } as unknown as PrismaService;

  const auditLogService = {
    create: (entry: Record<string, unknown>) => {
      auditoria.push(entry);
      chamadas.push({ model: 'auditLog', op: 'create', args: entry });
      return Promise.resolve(undefined);
    },
    createWithin: (_tx: unknown, entry: Record<string, unknown>) => {
      auditoria.push(entry);
      chamadas.push({ model: 'auditLog', op: 'create', args: entry });
      return Promise.resolve(undefined);
    },
  } as unknown as AuditLogService;

  const tenantContext = {
    runWithSystemScope: <T>(_req: unknown, cb: () => T) => cb(),
  } as unknown as TenantContextService;

  const realtime = {
    disconnectUser: (userId: string) => {
      desconectados.push(userId);
    },
  } as unknown as RealtimeService;

  const service = new TenantLifecycleService(
    prisma,
    auditLogService,
    tenantContext,
    realtime,
    () => new Date('2026-08-29T18:00:00.000Z'),
  );

  return { service, chamadas, auditoria, desconectados };
}

function comando(extra: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT.id,
    ...ATOR,
    reason: MOTIVO,
    confirmation: tenantLifecycleConfirmation('SUSPEND', TENANT),
    ...extra,
  };
}

describe('escada de encerramento — degrau 1: suspender', () => {
  it('RECUSA enquanto houver caixa aberto, e diz quantos', async () => {
    const { service, chamadas } = montar({ openRegisters: 2 });

    await expect(service.suspend(comando())).rejects.toMatchObject({
      response: {
        code: 'TENANT_LIFECYCLE_OPEN_CASH_REGISTER',
        openCashRegisters: 2,
      },
    });

    // A recusa nao pode ter escrito nada.
    expect(
      chamadas.filter((c) => c.op !== 'count' && c.op !== 'findUnique'),
    ).toHaveLength(0);
  });

  it('RECUSA com atendimento em curso — ninguem cai no meio de um pedido', async () => {
    const { service } = montar({ openSessions: 5 });

    await expect(service.suspend(comando())).rejects.toMatchObject({
      response: {
        code: 'TENANT_LIFECYCLE_OPEN_TABLE_SESSION',
        openTableSessions: 5,
      },
    });
  });

  it('com `force`, corta assim mesmo E REGISTRA o que ficou aberto', async () => {
    const { service, auditoria } = montar({
      openRegisters: 1,
      openSessions: 3,
    });

    const resultado = await service.suspend(comando({ force: true }));

    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.SUSPENDED);
    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_suspended',
      metadata: {
        forced: true,
        openCashRegisters: 1,
        openTableSessions: 3,
      },
    });
  });

  it('grava a AUDITORIA ANTES da mutacao', async () => {
    const { service, chamadas } = montar();

    await service.suspend(comando());

    const audit = chamadas.findIndex((c) => c.model === 'auditLog');
    const mutacao = chamadas.findIndex(
      (c) => c.model === 'tenant' && c.op === 'updateMany',
    );

    expect(audit).toBeGreaterThanOrEqual(0);
    expect(mutacao).toBeGreaterThan(audit);
  });

  it('reafirma o estado esperado na escrita — dois cliques nao aplicam dois degraus', async () => {
    const { service, chamadas } = montar();

    await service.suspend(comando());

    const mutacao = chamadas.find(
      (c) => c.model === 'tenant' && c.op === 'updateMany',
    );
    expect(mutacao?.args).toMatchObject({
      where: {
        id: TENANT.id,
        lifecycleStatus: TenantLifecycleStatus.ACTIVE,
      },
    });
  });

  it('quando a escrita condicional nao pega a linha, o comando FALHA', async () => {
    const { service } = montar({ tenantUpdateCount: 0 });

    await expect(service.suspend(comando())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('confirmacao errada nao escreve NADA', async () => {
    const { service, chamadas } = montar();

    await expect(
      service.suspend(comando({ confirmation: 'SUSPENDER|qualquer-coisa' })),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(chamadas.filter((c) => c.op.includes('update'))).toHaveLength(0);
  });

  it('motivo curto demais e recusado — "encerrar" nao e um motivo', async () => {
    const { service } = montar();

    await expect(
      service.suspend(comando({ reason: 'sei la' })),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_LIFECYCLE_REASON_REQUIRED' },
    });
  });

  it('so tranca quem estava ATIVO, e carimba quem foi trancado AQUI', async () => {
    const { service, chamadas } = montar();

    await service.suspend(comando());

    const trancados = chamadas.find(
      (c) => c.model === 'user' && c.op === 'updateMany',
    );
    expect(trancados?.args).toMatchObject({
      where: { tenantId: TENANT.id, status: 'ACTIVE' },
      data: {
        status: 'INACTIVE',
        platformSuspendedAt: new Date('2026-08-29T18:00:00.000Z'),
        authVersion: { increment: 1 },
      },
    });
  });

  it('derruba a sessao viva: apaga refresh token e desconecta o socket', async () => {
    const { service, chamadas, desconectados } = montar({
      activeUsers: [{ id: 'user-1' }, { id: 'user-2' }],
    });

    await service.suspend(comando());

    expect(
      chamadas.some((c) => c.model === 'refreshToken' && c.op === 'deleteMany'),
    ).toBe(true);
    expect(desconectados).toEqual(['user-1', 'user-2']);
  });

  it('suspender de novo e inocuo — nao dupla auditoria nem re-tranca ninguem', async () => {
    const { service, chamadas } = montar({
      tenant: {
        ...TENANT,
        lifecycleStatus: TenantLifecycleStatus.SUSPENDED,
      },
    });

    const resultado = await service.suspend(comando());

    expect(resultado.alreadyAtStep).toBe(true);
    expect(chamadas.filter((c) => c.op.includes('update'))).toHaveLength(0);
  });
});

describe('escada de encerramento — volta', () => {
  it('reativa SO quem a plataforma trancou', async () => {
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.SUSPENDED },
      suspendedUsers: [{ id: 'user-1' }],
    });

    await service.resume(
      comando({ confirmation: tenantLifecycleConfirmation('RESUME', TENANT) }),
    );

    const devolvidos = chamadas.find(
      (c) => c.model === 'user' && c.op === 'updateMany',
    );
    expect(devolvidos?.args).toMatchObject({
      where: { tenantId: TENANT.id, platformSuspendedAt: { not: null } },
      data: { status: 'ACTIVE', platformSuspendedAt: null },
    });
  });

  it('reativar conta ANONIMIZADA e impossivel, e o erro diz por que', async () => {
    const { service } = montar({
      tenant: {
        ...TENANT,
        lifecycleStatus: TenantLifecycleStatus.ANONYMIZED,
        anonymizedAt: new Date('2026-08-01T00:00:00.000Z'),
        anonymizedPolicyVersion: RETENTION_POLICY_VERSION,
      },
    });

    await expect(
      service.resume(
        comando({
          confirmation: tenantLifecycleConfirmation('RESUME', TENANT),
        }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_LIFECYCLE_TERMINAL' },
    });
  });

  it('voltar de INATIVA nao ressuscita a cobranca sozinha — e diz isso', async () => {
    const { service } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
      suspendedUsers: [{ id: 'user-1' }],
    });

    const resultado = await service.resume(
      comando({ confirmation: tenantLifecycleConfirmation('RESUME', TENANT) }),
    );

    expect(resultado.subscriptionRestored).toBe(false);
    expect(resultado.nextStep).toContain('assinatura');
  });
});

describe('escada de encerramento — degrau 2: inativar', () => {
  it('encerra o contrato E para a cobranca na mesma transacao', async () => {
    const { service, chamadas } = montar({
      subscriptions: [{ id: 'sub-1', status: SubscriptionStatus.ACTIVE }],
    });

    const resultado = await service.deactivate(
      comando({
        confirmation: tenantLifecycleConfirmation('DEACTIVATE', TENANT),
      }),
    );

    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.INACTIVE);
    expect(resultado.cancelledSubscriptions).toBe(1);

    const cancelamento = chamadas.find(
      (c) => c.model === 'tenantSubscription' && c.op === 'updateMany',
    );
    expect(cancelamento?.args).toMatchObject({
      where: { tenantId: TENANT.id, id: 'sub-1' },
      data: { status: SubscriptionStatus.CANCELLED },
    });
  });

  it('obedece a tabela de transicao do comercial em vez de reescreve-la', async () => {
    const { service } = montar({
      subscriptions: [{ id: 'sub-1', status: SubscriptionStatus.CANCELLED }],
    });

    const resultado = await service.deactivate(
      comando({
        confirmation: tenantLifecycleConfirmation('DEACTIVATE', TENANT),
      }),
    );

    // CANCELLED -> CANCELLED nao e transicao: a assinatura ja terminal e
    // deixada em paz, e nao contada como cancelamento novo.
    expect(resultado.cancelledSubscriptions).toBe(0);
  });
});

/**
 * O TERCEIRO TRABALHO VIVO: O PEDIDO PAGO DA LOJA ONLINE.
 *
 * O defeito que estes testes reprovam era de OMISSAO, e por isso nao produzia
 * sintoma nenhum: `liveWork` contava caixa aberto e mesa aberta, a loja online
 * nao existia para ele, e suspender uma conta com um pedido do link JA PAGO
 * respondia 200 sem uma palavra. O dono clicava, lia "sucesso", e nao ficava
 * sabendo que tinha acabado de cortar uma loja com dinheiro de consumidor
 * dentro.
 *
 * A CORRECAO NAO E UMA QUARTA RECUSA, e o bloco abaixo prova as duas metades
 * disso: o degrau PASSA (a rede de expiracao e estorno cobre o consumidor sem
 * depender de ninguem conseguir entrar na conta cortada) e o numero CHEGA — na
 * resposta, na auditoria e na previa que a tela le.
 */
describe('escada de encerramento — o pedido pago do link: avisa, nao recusa', () => {
  it('a consulta pergunta pelo ticket certo: desta conta, pendente, com dinheiro dentro', async () => {
    const { service, chamadas } = montar({ paidTickets: 1 });

    await service.suspend(comando());

    const consulta = chamadas.find(
      (c) => c.model === 'publicOrderTicket' && c.op === 'count',
    );
    expect(consulta?.args).toMatchObject({
      where: {
        tenantId: TENANT.id,
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        paymentCharges: {
          some: {
            status: {
              in: [PaymentChargeStatus.PAID, PaymentChargeStatus.SETTLED],
            },
          },
        },
      },
    });
  });

  it('suspender NAO e recusado por ticket pago — e o numero volta na resposta', async () => {
    const { service } = montar({ paidTickets: 2 });

    const resultado = await service.suspend(comando());

    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.SUSPENDED);
    expect(resultado.paidPublicOrderTickets).toBe(2);
  });

  it('inativar tambem passa — e o degrau sem `force` e onde isso mais importa', async () => {
    const { service } = montar({ paidTickets: 3 });

    const resultado = await service.deactivate(
      comando({
        confirmation: tenantLifecycleConfirmation('DEACTIVATE', TENANT),
      }),
    );

    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.INACTIVE);
    expect(resultado.paidPublicOrderTickets).toBe(3);
  });

  it('a AUDITORIA registra a contagem mesmo sem `force`', async () => {
    const { service, auditoria } = montar({ paidTickets: 4 });

    await service.suspend(comando());

    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_suspended',
      metadata: { forced: false, paidPublicOrderTickets: 4 },
    });
  });

  it('a recusa por caixa aberto carrega o retrato INTEIRO do que estava vivo', async () => {
    const { service } = montar({ openRegisters: 1, paidTickets: 5 });

    await expect(service.suspend(comando())).rejects.toMatchObject({
      response: {
        code: 'TENANT_LIFECYCLE_OPEN_CASH_REGISTER',
        openCashRegisters: 1,
        paidPublicOrderTickets: 5,
      },
    });
  });

  it('a previa avisa em TODOS os degraus, com contagem, sem bloquear nenhum', async () => {
    const { service } = montar({ paidTickets: 6 });

    const previa = await service.preview(TENANT.id);

    expect(previa.live.paidPublicOrderTickets).toBe(6);
    for (const degrau of previa.steps.filter(
      (step) => step.action !== 'RESUME',
    )) {
      expect(degrau.warnedBy).toHaveLength(1);
      const [aviso] = degrau.warnedBy;
      expect(aviso.code).toBe('TENANT_LIFECYCLE_PAID_PUBLIC_ORDER_TICKET');
      expect(aviso.count).toBe(6);
      // O texto mora no servidor: um aviso nao lanca excecao nenhuma, entao
      // ele nao tem outro lugar onde morar.
      expect(aviso.message).toContain('PAGO');
      // AVISO NAO E BLOQUEIO: nenhum degrau ficou barrado por causa dele.
      expect(degrau.blockedBy).toEqual([]);
    }
  });

  it('sem ticket pago, a previa nao inventa aviso nenhum', async () => {
    const { service } = montar();

    const previa = await service.preview(TENANT.id);

    expect(previa.live.paidPublicOrderTickets).toBe(0);
    for (const degrau of previa.steps) expect(degrau.warnedBy).toEqual([]);
  });
});

/**
 * O SEGUNDO EIXO DO DINHEIRO EM VOO: A ENTREGA PAGA NA RUA.
 *
 * Fechar so o eixo do ticket teria sido pior do que nao ter fechado nenhum: o
 * aviso passaria a enxergar METADE do dinheiro em voo e ensinaria o dono a
 * confiar nele. "Nenhum pedido em voo" precisa significar isso de verdade — e o
 * pedido de entrega nao abre mesa, entao `openTableSessions` nunca o viu.
 *
 * E o estado foi MEDIDO, nao suposto: `DeliveryOrder.paymentStatus` parece a
 * resposta e nao e (so a baixa escreve nele, entao ele fica `'PENDING'` durante
 * toda a corrida, inclusive na pre-paga). Quem responde "tem dinheiro dentro" e
 * `Bill.paidCents > 0` — o mesmo sinal que o cancelamento de entrega ja usa
 * para decidir se abre estorno.
 */
describe('escada de encerramento — a entrega paga na rua: avisa, nao recusa', () => {
  it('a consulta pergunta pela entrega certa: desta conta, nao cancelada, sem baixa, com a conta paga', async () => {
    const { service, chamadas } = montar({ paidDeliveries: 1 });

    await service.suspend(comando());

    const consulta = chamadas.find(
      (c) => c.model === 'deliveryOrder' && c.op === 'count',
    );
    expect(consulta?.args).toMatchObject({
      where: {
        tenantId: TENANT.id,
        status: {
          in: [
            DeliveryStatus.PENDING,
            DeliveryStatus.ASSIGNED,
            DeliveryStatus.DISPATCHED,
            // A marca de ENTREGA nao prova acerto: quem diz "dinheiro em voo"
            // e `settledAt`, e o status so tira CANCELLED do caminho.
            DeliveryStatus.DELIVERED,
          ],
        },
        settledAt: null,
        order: { bill: { paidCents: { gt: 0 } } },
      },
    });
  });

  it('suspender NAO e recusado por entrega paga — e o numero volta na resposta', async () => {
    const { service } = montar({ paidDeliveries: 2 });

    const resultado = await service.suspend(comando());

    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.SUSPENDED);
    expect(resultado.paidDeliveriesInFlight).toBe(2);
  });

  it('inativar tambem passa — recusar aqui trancaria a conta para sempre', async () => {
    const { service } = montar({ paidDeliveries: 3 });

    const resultado = await service.deactivate(
      comando({
        confirmation: tenantLifecycleConfirmation('DEACTIVATE', TENANT),
      }),
    );

    expect(resultado.lifecycleStatus).toBe(TenantLifecycleStatus.INACTIVE);
    expect(resultado.paidDeliveriesInFlight).toBe(3);
  });

  it('a AUDITORIA registra a contagem mesmo sem `force`', async () => {
    const { service, auditoria } = montar({ paidDeliveries: 4 });

    await service.suspend(comando());

    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_suspended',
      metadata: { forced: false, paidDeliveriesInFlight: 4 },
    });
  });

  it('a recusa por mesa aberta carrega tambem este numero', async () => {
    const { service } = montar({ openSessions: 1, paidDeliveries: 5 });

    await expect(service.suspend(comando())).rejects.toMatchObject({
      response: {
        code: 'TENANT_LIFECYCLE_OPEN_TABLE_SESSION',
        openTableSessions: 1,
        paidDeliveriesInFlight: 5,
      },
    });
  });

  it('OS DOIS EIXOS SAO AVISOS SEPARADOS — o dono precisa saber onde olhar', async () => {
    const { service } = montar({ paidTickets: 2, paidDeliveries: 3 });

    const previa = await service.preview(TENANT.id);

    for (const degrau of previa.steps.filter(
      (step) => step.action !== 'RESUME',
    )) {
      /*
       * DOIS itens, e nao um de contagem 5. Somar esconderia qual metade tem
       * rede automatica (o ticket) e qual depende do dono agir antes do corte
       * (a entrega).
       */
      expect(degrau.warnedBy.map((aviso) => aviso.code)).toEqual([
        'TENANT_LIFECYCLE_PAID_PUBLIC_ORDER_TICKET',
        'TENANT_LIFECYCLE_PAID_DELIVERY_IN_FLIGHT',
      ]);
      expect(degrau.warnedBy.map((aviso) => aviso.count)).toEqual([2, 3]);
      expect(degrau.blockedBy).toEqual([]);
    }
  });

  it('o aviso da entrega diz que aqui NAO ha rede automatica', async () => {
    const { service } = montar({ paidDeliveries: 1 });

    const previa = await service.preview(TENANT.id);
    const [degrau] = previa.steps;
    const [aviso] = degrau.warnedBy;

    expect(aviso.code).toBe('TENANT_LIFECYCLE_PAID_DELIVERY_IN_FLIGHT');
    // A diferenca entre os dois eixos precisa estar NO TEXTO, senao os dois
    // avisos parecem a mesma coisa e o dono trata os dois do mesmo jeito.
    expect(aviso.message).toContain('NAO ha rede automatica');
  });

  it('sem entrega paga, nenhum aviso deste eixo aparece', async () => {
    const { service } = montar({ paidTickets: 1 });

    const previa = await service.preview(TENANT.id);

    expect(previa.live.paidDeliveriesInFlight).toBe(0);
    for (const degrau of previa.steps.filter(
      (step) => step.action !== 'RESUME',
    )) {
      expect(degrau.warnedBy.map((aviso) => aviso.code)).toEqual([
        'TENANT_LIFECYCLE_PAID_PUBLIC_ORDER_TICKET',
      ]);
    }
  });
});

describe('lifecycle preview resume contract', () => {
  it.each(Object.values(TenantLifecycleStatus))(
    'provides the real confirmation and availability for %s',
    async (lifecycleStatus) => {
      const { service } = montar({
        tenant: { ...TENANT, lifecycleStatus },
        openRegisters: 2,
        openSessions: 3,
        paidTickets: 4,
      });
      const preview = await service.preview(TENANT.id);
      const resume = preview.steps.find((step) => step.action === 'RESUME');
      expect(resume).toMatchObject({
        action: 'RESUME',
        available: lifecycleStatus !== TenantLifecycleStatus.ANONYMIZED,
        confirmation: tenantLifecycleConfirmation('RESUME', TENANT),
        reversible: true,
        overridable: false,
        blockedBy: [],
        warnedBy: [],
      });
      expect(resume?.warning).toContain(
        'assinatura cancelada continua cancelada',
      );
      expect(preview.steps.map((step) => step.action)).toEqual([
        'SUSPEND',
        'RESUME',
        'DEACTIVATE',
        'ANONYMIZE',
      ]);
    },
  );

  it('states the identifiable retention exceptions without promising total erasure', async () => {
    const { service } = montar();
    const preview = await service.preview(TENANT.id);
    const anonymize = preview.steps.find((step) => step.action === 'ANONYMIZE');
    expect(anonymize?.warning).toContain(
      'campos identificaveis sao preservados',
    );
    expect(preview.anonymizationRemainders.map((entry) => entry.model)).toEqual(
      expect.arrayContaining([
        'FiscalConfigurationRevision',
        'FiscalConfigurationActivation',
        'FiscalCalculationRevision',
        'FiscalEmissionDispatch',
      ]),
    );
  });
});

describe('escada de encerramento — degrau 3: anonimizar', () => {
  const confirmar = tenantLifecycleConfirmation('ANONYMIZE', TENANT);

  it('exige a conta INATIVA antes — nao se anonimiza cliente vivo', async () => {
    const { service } = montar();

    await expect(
      service.anonymize(comando({ confirmation: confirmar })),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_ANONYMIZATION_REQUIRES_INACTIVE' },
    });
  });

  it('RECUSA sob bloqueio legal ativo, e AUDITA a recusa', async () => {
    const { service, auditoria } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
      holds: [{ id: 'hold-1', reason: 'Acao judicial 123', expiresAt: null }],
    });

    await expect(
      service.anonymize(comando({ confirmation: confirmar })),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD' },
    });

    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_anonymization_blocked_by_legal_hold',
    });
  });

  it('a confirmacao carrega a VERSAO DA POLITICA — anonimizar contra fronteira velha falha', async () => {
    const { service } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    expect(confirmar).toContain(RETENTION_POLICY_VERSION);

    await expect(
      service.anonymize(
        comando({
          confirmation: confirmar.replace(RETENTION_POLICY_VERSION, '1999.v1'),
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('toca EXATAMENTE os modelos que o plano manda tocar — nem um a menos', async () => {
    /*
     * O TESTE QUE PEGA O DEFEITO SILENCIOSO. Sem ele, esquecer um modelo do
     * plano produz uma anonimizacao que responde 200 com o telefone no banco.
     */
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    const relatorio = await service.anonymize(
      comando({ confirmation: confirmar }),
    );

    const esperados = tenantOffboardingWriteTargets()
      .map((entry) => entry.model)
      .sort();

    expect(Object.keys(relatorio.affectedRows).sort()).toEqual(esperados);

    const tocados = new Set(
      chamadas
        .filter((c) => c.op === 'updateMany' || c.op === 'deleteMany')
        .map((c) => c.model.charAt(0).toUpperCase() + c.model.slice(1)),
    );
    for (const modelo of esperados) {
      expect([...tocados, 'User']).toContain(modelo);
    }
  });

  it('apaga a SESSAO do cliente da loja ANTES de redigir a conta — bearer vivo para conta com lapide nao existe', async () => {
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    await service.anonymize(comando({ confirmation: confirmar }));

    const sessao = chamadas.findIndex(
      (c) => c.model === 'storeCustomerSession' && c.op === 'deleteMany',
    );
    const conta = chamadas.findIndex(
      (c) => c.model === 'storeCustomerAccount' && c.op === 'updateMany',
    );
    expect(sessao).toBeGreaterThan(-1);
    expect(conta).toBeGreaterThan(-1);
    // A ordem importa: a conta redigida nao pode ficar um instante sequer com
    // uma sessao que ainda autentica.
    expect(sessao).toBeLessThan(conta);
    expect(chamadas[sessao].args).toEqual({ where: { tenantId: TENANT.id } });
  });

  it('NAO re-carimba erasedAt de conta ja anonimizada — o instante original e a prova de quando o dado saiu', async () => {
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    await service.anonymize(comando({ confirmation: confirmar }));

    const conta = chamadas.find(
      (c) => c.model === 'storeCustomerAccount' && c.op === 'updateMany',
    );
    expect(conta?.args).toMatchObject({
      where: { tenantId: TENANT.id, erasedAt: null },
      data: { name: null, marketingOptInAt: null },
    });
    expect(
      (conta?.args as { data: { erasedAt: unknown } }).data.erasedAt,
    ).toBeInstanceOf(Date);
  });

  it('drena as contas antes do CRM e remove devices e associacoes antes da lapide', async () => {
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });
    const report = await service.anonymize(
      comando({ confirmation: confirmar }),
    );
    const accounts = chamadas.findIndex(
      (call) => call.model === 'storeCustomerAccount' && call.op === 'findMany',
    );
    const tenantLock = chamadas.findIndex((call) => {
      if (call.model !== '$raw' || call.op !== 'queryRaw') return false;
      const args = call.args.args as unknown[];
      return (
        Array.isArray(args?.[0]) && args[0].join('').includes('FROM "Tenant"')
      );
    });
    expect(tenantLock).toBeGreaterThan(-1);
    expect(tenantLock).toBeLessThan(accounts);
    expect(chamadas[accounts]?.args).toEqual({
      where: { tenantId: TENANT.id },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const locks = chamadas.flatMap((call, index) => {
      if (call.model !== '$raw' || call.op !== 'queryRaw') return [];
      const args = call.args.args as unknown[];
      const sql = Array.isArray(args?.[0]) ? args[0].join('') : '';
      return sql.includes('FROM "StoreCustomerAccount"') ? [index] : [];
    });
    const crm = chamadas.findIndex(
      (call) => call.model === 'customer' && call.op === 'updateMany',
    );
    expect(locks).toHaveLength(2);
    expect(locks.every((index) => index > accounts && index < crm)).toBe(true);
    const bearer = chamadas.findIndex(
      (call) =>
        call.model === 'storeCustomerSession' && call.op === 'deleteMany',
    );
    const device = chamadas.findIndex(
      (call) =>
        call.model === 'storeCustomerDeviceSession' && call.op === 'deleteMany',
    );
    const contact = chamadas.findIndex(
      (call) =>
        call.model === 'storeCustomerBranchContact' && call.op === 'deleteMany',
    );
    const tombstone = chamadas.findIndex(
      (call) =>
        call.model === 'storeCustomerAccount' && call.op === 'updateMany',
    );
    expect(bearer).toBeLessThan(device);
    expect(device).toBeLessThan(tombstone);
    expect(contact).toBeGreaterThan(-1);
    expect(contact).toBeLessThan(tombstone);
    expect(chamadas[device].args).toEqual({ where: { tenantId: TENANT.id } });
    expect(chamadas[contact].args).toEqual({ where: { tenantId: TENANT.id } });
    expect(chamadas[tombstone].args).toMatchObject({
      data: {
        privacyNoticePresentedVersion: null,
        privacyNoticePresentedAt: null,
        passwordHash: null,
        recoveryEmail: null,
      },
    });
    expect(report.remainders).toContainEqual(
      expect.objectContaining({
        model: 'StoreCustomerPaymentProfile',
        fields: ['accountId', 'providerCustomerId', 'providerRecoveryEmailRef'],
      }),
    );
    // PSP recovery is retained for its dedicated purge executor.
    expect(
      chamadas.some((call) => call.model === 'storeCustomerPaymentProfile'),
    ).toBe(false);
  });

  it('carimba o degrau terminal com a versao da politica aplicada', async () => {
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    const relatorio = await service.anonymize(
      comando({ confirmation: confirmar }),
    );

    expect(relatorio.policyVersion).toBe(RETENTION_POLICY_VERSION);

    const mutacao = chamadas.find(
      (c) => c.model === 'tenant' && c.op === 'updateMany',
    );
    expect(mutacao?.args).toMatchObject({
      where: {
        id: TENANT.id,
        lifecycleStatus: TenantLifecycleStatus.INACTIVE,
      },
      data: {
        lifecycleStatus: TenantLifecycleStatus.ANONYMIZED,
        anonymizedPolicyVersion: RETENTION_POLICY_VERSION,
      },
    });
  });

  it('o relatorio diz o que SOBRA e por que — "entao nao sobrou nada?" tem resposta', async () => {
    const { service } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    const relatorio = await service.anonymize(
      comando({ confirmation: confirmar }),
    );

    expect(relatorio.remainders.map((r) => r.model).sort()).toEqual([
      'BillReceiptDeclaration',
      'EmailSuppression',
      'FiscalCalculationRevision',
      'FiscalConfigurationActivation',
      'FiscalConfigurationRevision',
      'FiscalDocument',
      'FiscalEmissionDispatch',
      'FiscalNumberVoid',
      'SaasBillingCustomer',
      'SignupAttempt',
      'StoreCustomerPaymentProfile',
      'Supplier',
    ]);
    for (const sobra of relatorio.remainders) {
      expect(sobra.reason.length).toBeGreaterThan(40);
    }
  });

  it('preserva a evidencia de recebimento e declara os campos pessoais que continuam guardados', async () => {
    const { service, chamadas } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });
    const report = await service.anonymize(
      comando({ confirmation: confirmar }),
    );

    expect(
      report.remainders.find(
        (entry) => entry.model === 'BillReceiptDeclaration',
      ),
    ).toMatchObject({
      disposition: 'PRESERVE',
      fields: [
        'declaredBy',
        'declaredByName',
        'reviewedBy',
        'reviewedByName',
        'note',
        'proofReference',
        'reviewNote',
      ],
      reason: expect.stringContaining('prova financeira') as unknown,
    });
    expect(report.affectedRows).not.toHaveProperty('BillReceiptDeclaration');
    expect(
      chamadas.filter(
        (entry) =>
          entry.model === 'billReceiptDeclaration' &&
          (entry.op === 'updateMany' || entry.op === 'deleteMany'),
      ),
    ).toEqual([]);
  });
});

describe('escada de encerramento — a trilha nao guarda o e-mail de quem mandou', () => {
  /**
   * `by` NAO SE ENTREGA PELO NOME, e por isso a rede de redacao nao o alcanca.
   *
   * `audit-personal-data-redaction.ts` decide pelo nome do campo. `by` nao diz
   * nada sobre o que carrega — e nesta mesma trilha `courier.status_changed`
   * grava `{ from, to }` com um status de entregador dentro. Um radical que
   * pegasse `by` redigiria o outro junto; um que o poupasse deixaria passar o
   * e-mail. A decisao so pode morar em quem chama.
   *
   * Os quatro degraus escrevem o mesmo campo, e `AuditLog` e ARCHIVE_ONLY por
   * 1.825 dias: um e-mail que entrasse aqui sobreviveria a propria
   * anonimizacao que ele registra.
   *
   * A forma da cura vem de `auth/**` — `pseudonymousOperationalRef` com
   * `LOG_PSEUDONYM_KEY`, a mesma que produz `actorEmailRef` e `targetEmailRef`
   * e que a rede de redacao ja reconhece pelo sufixo `Ref`.
   */
  const CHAVE = process.env.LOG_PSEUDONYM_KEY;
  const REF_DO_ATOR = pseudonymousOperationalRef(ATOR.actorEmail, CHAVE);

  function semEmailCru(metadata: unknown) {
    const serializado = JSON.stringify(metadata);
    expect(serializado).not.toContain(ATOR.actorEmail);
    // A parte local sozinha ja identifica; o dominio nao pode salvar o campo.
    expect(serializado).not.toContain(ATOR.actorEmail.split('@')[0]);
  }

  it('SUSPENDER registra quem foi, sem escrever quem foi', async () => {
    const { service, auditoria } = montar();

    await service.suspend(comando());

    semEmailCru(auditoria[0].metadata);
    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_suspended',
      metadata: { actorEmailRef: REF_DO_ATOR },
    });
  });

  it('REATIVAR idem — o degrau que devolve acesso e o que mais precisa de ator', async () => {
    const { service, auditoria } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.SUSPENDED },
      suspendedUsers: [{ id: 'user-1' }],
    });

    await service.resume(
      comando({ confirmation: tenantLifecycleConfirmation('RESUME', TENANT) }),
    );

    semEmailCru(auditoria[0].metadata);
    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_resumed',
      metadata: { actorEmailRef: REF_DO_ATOR },
    });
  });

  it('ANONIMIZAR nao pode ser o registro que guarda um e-mail para sempre', async () => {
    const { service, auditoria } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
    });

    await service.anonymize(
      comando({
        confirmation: tenantLifecycleConfirmation('ANONYMIZE', TENANT),
      }),
    );

    semEmailCru(auditoria[0].metadata);
    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_anonymized',
      metadata: { actorEmailRef: REF_DO_ATOR },
    });
  });

  it('a RECUSA por bloqueio legal tambem — a linha que prova que alguem tentou', async () => {
    const { service, auditoria } = montar({
      tenant: { ...TENANT, lifecycleStatus: TenantLifecycleStatus.INACTIVE },
      holds: [{ id: 'hold-1', reason: 'Acao judicial 123', expiresAt: null }],
    });

    await expect(
      service.anonymize(
        comando({
          confirmation: tenantLifecycleConfirmation('ANONYMIZE', TENANT),
        }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'TENANT_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD' },
    });

    semEmailCru(auditoria[0].metadata);
    expect(auditoria[0]).toMatchObject({
      action: 'platform.tenant_anonymization_blocked_by_legal_hold',
      metadata: { actorEmailRef: REF_DO_ATOR },
    });
  });

  it('CONTROLE NEGATIVO: "quem fez" continua tendo resposta, e atores diferentes nao se confundem', async () => {
    /*
     * Trocar o e-mail por lixo passaria nas quatro provas acima e destruiria a
     * trilha em silencio. O que sobrevive precisa ser DETERMINISTICO (quem tem
     * a chave reconhece o operador) e DISCRIMINANTE (dois operadores nao viram
     * o mesmo carimbo). Sem as duas, "quem trancou esta conta?" deixa de ter
     * resposta sem nada ficar vermelho.
     */
    const primeiro = montar();
    await primeiro.service.suspend(comando());

    const segundo = montar();
    await segundo.service.suspend(
      comando({ actorEmail: 'outro.operador@exemplo.invalid' }),
    );

    const um = primeiro.auditoria[0].metadata as Record<string, unknown>;
    const dois = segundo.auditoria[0].metadata as Record<string, unknown>;

    expect(um.actorEmailRef).toBe(REF_DO_ATOR);
    expect(um.actorEmailRef).toEqual(expect.stringMatching(/^[0-9a-f]{24}$/));
    expect(dois.actorEmailRef).toBe(
      pseudonymousOperationalRef('outro.operador@exemplo.invalid', CHAVE),
    );
    expect(um.actorEmailRef).not.toBe(dois.actorEmailRef);
  });
});

describe('escada de encerramento — degrau 4: exclusao total', () => {
  it('nao existe, e a recusa nomeia o que o BANCO se recusa a deixar apagar', () => {
    const recusa = describeTenantDeletionRefusal();

    expect(recusa.code).toBe('TENANT_DELETE_REFUSED');
    expect(recusa.restrictedModels).toContain('BillingInvoice');
    expect(recusa.restrictedModels).toContain('EventStoreEntry');
    expect(recusa.restrictedModels).toContain('TenantSubscription');
    expect(recusa.restrictedModels.length).toBeGreaterThanOrEqual(28);
    expect(recusa.closestAvailableStep).toBe('ANONYMIZE');
  });
});
