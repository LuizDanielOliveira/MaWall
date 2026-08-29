import { PublicOrderTicketStatus } from '@prisma/client';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BackgroundJobName,
} from '../background-jobs/background-jobs.types';
import { PublicOrderExpiryService } from './public-order-expiry.service';

/**
 * O ticket publico tem de VIRAR EXPIRED — e sair da caixa de entrada.
 *
 * O enum tinha `EXPIRED` e todo ticket gravava `expiresAt` desde o primeiro dia,
 * mas nenhum arquivo do repositorio lia a coluna. Um pedido anonimo de seis dias
 * seguia `PENDING_REVIEW` no TOPO da fila (`PublicOrderInboxService.list` ordena
 * `createdAt: 'asc'`), a um clique de virar comida.
 *
 * O relogio e INJETADO: o teste move o tempo em vez de esperar. Sem isso a unica
 * forma de provar a transicao seria dormir seis horas.
 */

type Ticket = {
  id: string;
  tenantId: string;
  branchId: string;
  status: PublicOrderTicketStatus;
  expiresAt: Date;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  rejectReason: string | null;
};

const T0 = new Date('2026-08-07T12:00:00.000Z');
const hours = (n: number) => new Date(T0.getTime() + n * 3_600_000);

function ticket(overrides: Partial<Ticket> & Pick<Ticket, 'id'>): Ticket {
  return {
    tenantId: 'tenant-a',
    branchId: 'branch-1',
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiresAt: hours(6),
    createdAt: T0,
    reviewedAt: null,
    reviewedBy: null,
    rejectReason: null,
    ...overrides,
  };
}

/** Banco em memoria com o pouco que a varredura e a caixa de entrada usam. */
function buildWorld(tickets: Ticket[]) {
  const rows = tickets.map((row) => ({ ...row }));
  const audits: Array<Record<string, unknown>> = [];
  const emitted: Array<{ tenantId: string; branchId: string; event: string }> =
    [];
  let transactions = 0;

  const matches = (row: Ticket, where: Record<string, unknown>) => {
    if (where.tenantId !== undefined && row.tenantId !== where.tenantId) {
      return false;
    }
    if (where.branchId !== undefined && row.branchId !== where.branchId) {
      return false;
    }
    if (where.status !== undefined && row.status !== where.status) return false;
    const expires = where.expiresAt as { lte?: Date } | undefined;
    if (expires?.lte && row.expiresAt.getTime() > expires.lte.getTime()) {
      return false;
    }
    return true;
  };

  const publicOrderTicket = {
    groupBy: jest.fn((args: { where: Record<string, unknown> }) => {
      const hit = rows.filter((row) => matches(row, args.where));
      const scopes = new Map<string, { tenantId: string; branchId: string }>();
      for (const row of hit) {
        scopes.set(`${row.tenantId}::${row.branchId}`, {
          tenantId: row.tenantId,
          branchId: row.branchId,
        });
      }
      return [...scopes.values()];
    }),
    updateMany: jest.fn(
      (args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const hit = rows.filter((row) => matches(row, args.where));
        for (const row of hit) {
          Object.assign(row, args.data);
        }
        return { count: hit.length };
      },
    ),
    /** O que a caixa de entrada devolveria AGORA. */
    findMany: jest.fn((args: { where: Record<string, unknown> }) =>
      rows.filter((row) => matches(row, args.where)),
    ),
  };

  const prisma = {
    publicOrderTicket,
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) => {
      transactions += 1;
      return fn({ publicOrderTicket, auditLog: { create: jest.fn() } });
    }),
  };

  const realtime = {
    emitToBranch: jest.fn(
      (tenantId: string, branchId: string, event: string) => {
        emitted.push({ tenantId, branchId, event });
      },
    ),
  };

  const audit = {
    createWithin: jest.fn((_tx: unknown, input: Record<string, unknown>) => {
      audits.push(input);
      return input;
    }),
  };

  const service = new PublicOrderExpiryService(
    prisma as never,
    realtime as never,
    audit as never,
  );

  return {
    service,
    rows,
    audits,
    emitted,
    prisma,
    transactionCount: () => transactions,
    /** A fila que o operador ve: `PENDING_REVIEW`, mais antigo primeiro. */
    inbox: (tenantId = 'tenant-a', branchId = 'branch-1') =>
      rows
        .filter(
          (row) =>
            row.tenantId === tenantId &&
            row.branchId === branchId &&
            row.status === PublicOrderTicketStatus.PENDING_REVIEW,
        )
        .map((row) => row.id),
  };
}

describe('PublicOrderExpiryService', () => {
  it('o ticket vencido vira EXPIRED e SAI da caixa de entrada', async () => {
    const world = buildWorld([
      ticket({ id: 'velho', expiresAt: hours(6) }),
      ticket({ id: 'novo', expiresAt: hours(30) }),
    ]);

    expect(world.inbox()).toEqual(['velho', 'novo']);

    // Sete horas depois: o de seis horas venceu, o de trinta nao.
    const result = await world.service.expireDue(hours(7));

    expect(result).toEqual({ branches: 1, expired: 1, failed: 0 });
    expect(world.inbox()).toEqual(['novo']);
    expect(world.rows.find((row) => row.id === 'velho')?.status).toBe(
      PublicOrderTicketStatus.EXPIRED,
    );
  });

  it('nada vence antes da hora: o relogio decide, nao a varredura', async () => {
    const world = buildWorld([ticket({ id: 'velho', expiresAt: hours(6) })]);

    const result = await world.service.expireDue(hours(5.99));

    expect(result).toEqual({ branches: 0, expired: 0, failed: 0 });
    expect(world.inbox()).toEqual(['velho']);
    // Sem candidato, nem transacao e aberta.
    expect(world.transactionCount()).toBe(0);
  });

  it('expira uma filial por vez, com tenant e filial EXPLICITOS no where', async () => {
    const world = buildWorld([
      ticket({ id: 'a1', tenantId: 'tenant-a', branchId: 'branch-1' }),
      ticket({ id: 'b1', tenantId: 'tenant-b', branchId: 'branch-9' }),
    ]);

    const result = await world.service.expireDue(hours(7));

    expect(result.branches).toBe(2);
    expect(result.expired).toBe(2);

    const wheres = world.prisma.publicOrderTicket.updateMany.mock.calls.map(
      ([args]) => args.where,
    );
    expect(wheres).toHaveLength(2);
    for (const where of wheres) {
      expect(where.tenantId).toBeDefined();
      expect(where.branchId).toBeDefined();
      // O CAS: so transiciona quem ainda esta pendente.
      expect(where.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
    }
    // Uma transacao por filial: a falha de uma nao desfaz a outra.
    expect(world.transactionCount()).toBe(2);
  });

  it('e idempotente: a segunda passagem sobre o mesmo instante nao move nada', async () => {
    const world = buildWorld([ticket({ id: 'velho' })]);

    const first = await world.service.expireDue(hours(7));
    const second = await world.service.expireDue(hours(7));

    expect(first.expired).toBe(1);
    expect(second).toEqual({ branches: 0, expired: 0, failed: 0 });
    expect(world.emitted).toHaveLength(1);
  });

  it('registra a expiracao na trilha e avisa a filial em tempo real', async () => {
    const world = buildWorld([ticket({ id: 'velho' })]);

    await world.service.expireDue(hours(7));

    expect(world.audits).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-a',
        branchId: 'branch-1',
        action: 'public_order.expired',
        entity: 'PublicOrderTicket',
      }),
    ]);
    expect(world.emitted).toEqual([
      {
        tenantId: 'tenant-a',
        branchId: 'branch-1',
        event: 'public_order.expired',
      },
    ]);

    const expiredRow = world.rows[0];
    // `reviewedAt` sem `reviewedBy`: ninguem revisou, e a trilha diz isso.
    expect(expiredRow.reviewedAt).toEqual(hours(7));
    expect(expiredRow.reviewedBy).toBeNull();
    expect(expiredRow.rejectReason).toMatch(/Expirado/);
  });

  it('ticket ja aceito ou recusado nao e tocado, mesmo vencido', async () => {
    const world = buildWorld([
      ticket({ id: 'aceito', status: PublicOrderTicketStatus.ACCEPTED }),
      ticket({ id: 'recusado', status: PublicOrderTicketStatus.REJECTED }),
    ]);

    const result = await world.service.expireDue(hours(48));

    expect(result).toEqual({ branches: 0, expired: 0, failed: 0 });
    expect(world.rows.map((row) => row.status)).toEqual([
      PublicOrderTicketStatus.ACCEPTED,
      PublicOrderTicketStatus.REJECTED,
    ]);
  });

  it('uma filial que falha nao impede as outras', async () => {
    const world = buildWorld([
      ticket({ id: 'a1', tenantId: 'tenant-a', branchId: 'branch-1' }),
      ticket({ id: 'b1', tenantId: 'tenant-b', branchId: 'branch-9' }),
    ]);
    jest
      .spyOn(world.service['logger'], 'warn')
      .mockImplementation(() => undefined);

    world.prisma.$transaction.mockImplementationOnce(() =>
      Promise.reject(new Error('deadlock')),
    );

    const result = await world.service.expireDue(hours(7));

    expect(result.failed).toBe(1);
    expect(result.expired).toBe(1);
  });

  it('a varredura esta REGISTRADA como job de fundo — sem isso ninguem a chama', () => {
    const definition = BACKGROUND_JOB_DEFINITIONS.find(
      (candidate) => candidate.name === BackgroundJobName.PublicOrderExpire,
    );

    expect(definition).toBeDefined();
    expect(definition!.schedulerId).toBe('public-order-expire-v1');
    expect(definition!.enabledConfigKey).toBe('PUBLIC_ORDER_EXPIRY_ENABLED');
    expect(definition!.defaultIntervalMs).toBeLessThanOrEqual(15 * 60_000);
  });
});

/**
 * A CONCILIACAO DA COBRANCA DO LINK — a varredura que faltava, e os DOIS
 * defeitos que ela fecha.
 *
 * O TRILHO DO CARTAO NAO TINHA SEGUNDA CHANCE. Ele liquidava so na resposta
 * sincrona da cobranca; `in_process`, um soluco de rede ou um 5xx deixavam a
 * linha `PENDING` e nada, em lugar nenhum, voltava a perguntar ao provedor.
 *
 * O PIX TINHA UMA SEGUNDA CHANCE QUE NAO EXISTIA EM PRODUCAO: a varredura dele
 * morava no `PixChargeReconcilerMonitor`, que exige `legacyTimers` — falso em
 * producao, onde o modo real e queue. E a primeira versao DESTA varredura (a
 * que roda em queue) filtrava `rail: CARD`, deixando o PIX de fora
 * (auditoria 27/08/2026).
 *
 * E `PENDING` nao e so uma cobranca aberta: o ticket do pedido fica RETIDO
 * junto, e a fila do lojista filtra por `releasedToStoreAt: { not: null }`.
 * Entao o pedido some da fila, da cozinha e da lista — enquanto a tela do
 * cliente diz "aguardando a confirmacao da loja". Dinheiro cobrado, comida
 * nunca feita, e nenhuma tela vermelha em lugar nenhum.
 */
describe('reconcileStuckPublicOrderCharges', () => {
  type Cobranca = {
    id: string;
    tenantId: string;
    branchId: string;
    createdAt: Date;
    rail: 'CARD' | 'PIX' | 'TERMINAL';
  };

  /*
   * O DOUBLE FILTRA POR TRILHO DE VERDADE — e é isso que impede a prova de ser
   * tautologica. Se a varredura regredir para `rail: CARD` (o mundo antigo), a
   * cobranca PIX abaixo simplesmente nao e descoberta e o teste cai; um double
   * que ignorasse o filtro aprovaria a regressao.
   */
  const casaComTrilho = (linha: Cobranca, filtro: unknown): boolean => {
    if (filtro === undefined) return true;
    if (typeof filtro === 'string') return linha.rail === filtro;
    const lista = (filtro as { in?: readonly string[] }).in;
    return Array.isArray(lista) ? lista.includes(linha.rail) : false;
  };

  function servico(cobrancas: Cobranca[], reconciliar = jest.fn()) {
    const prisma = {
      paymentCharge: {
        groupBy: jest.fn(
          async ({ where }: { where: Record<string, unknown> }) =>
            Array.from(
              new Map(
                cobrancas
                  .filter(
                    (c) =>
                      c.createdAt < (where.createdAt as { lt: Date }).lt &&
                      casaComTrilho(c, where.rail),
                  )
                  .map((c) => [
                    `${c.tenantId}:${c.branchId}`,
                    { tenantId: c.tenantId, branchId: c.branchId },
                  ]),
              ).values(),
            ),
        ),
        findMany: jest.fn(
          async ({
            where,
          }: {
            where: {
              tenantId: string;
              branchId: string;
              createdAt: { lt: Date };
              rail?: unknown;
            };
          }) =>
            cobrancas
              .filter(
                (c) =>
                  c.tenantId === where.tenantId &&
                  c.branchId === where.branchId &&
                  c.createdAt < where.createdAt.lt &&
                  casaComTrilho(c, where.rail),
              )
              .map((c) => ({ id: c.id })),
        ),
      },
    };
    const alvo = new PublicOrderExpiryService(
      prisma as never,
      { emit: jest.fn() } as never,
      { record: jest.fn() } as never,
      undefined,
      undefined,
      { reconcilePublicOrderCharge: reconciliar },
    );
    return { alvo, prisma, reconciliar };
  }

  it('reconsulta cada cobranca presa, uma filial por vez e com escopo explicito', async () => {
    const { alvo, reconciliar, prisma } = servico([
      {
        id: 'c1',
        tenantId: 't1',
        branchId: 'b1',
        createdAt: hours(-1),
        rail: 'CARD',
      },
      {
        id: 'c2',
        tenantId: 't1',
        branchId: 'b1',
        createdAt: hours(-1),
        rail: 'CARD',
      },
      {
        id: 'c3',
        tenantId: 't2',
        branchId: 'b9',
        createdAt: hours(-1),
        rail: 'CARD',
      },
    ]);

    const resultado = await alvo.reconcileStuckPublicOrderCharges(T0);

    expect(resultado).toEqual({ branches: 2, reconciled: 3, failed: 0 });
    /*
     * A DESCOBERTA LE SO AS CHAVES DE ESCOPO — e o trabalho roda com
     * `tenantId`/`branchId` explicitos. E a mesma doutrina das duas varreduras
     * irmas, e o gate de isolamento a exige por escrito.
     */
    for (const chamada of reconciliar.mock.calls) {
      expect(chamada[0]).toHaveProperty('tenantId');
      expect(chamada[0]).toHaveProperty('branchId');
    }
    expect(reconciliar).toHaveBeenCalledWith({
      tenantId: 't2',
      branchId: 'b9',
      chargeId: 'c3',
    });
    // Nenhuma leitura sem filial: o `findMany` por filial e o unico que le linha.
    for (const chamada of prisma.paymentCharge.findMany.mock.calls) {
      expect(chamada[0].where.tenantId).toBeDefined();
      expect(chamada[0].where.branchId).toBeDefined();
    }
  });

  it('a cobranca PIX presa e alcancada JUNTO com a de cartao — e a maquininha nao', async () => {
    /*
     * A REGRESSAO QUE ESTE CASO IMPEDE e a do mundo antigo: `rail: CARD` no
     * filtro. Com ela, o QR do link publico cujo webhook se perdeu ficava
     * `PENDING` para sempre EM PRODUCAO — o monitor inline que o cobriria so
     * roda em dev, atras de opt-in. O double filtra por trilho de verdade,
     * entao regressao no `where` faz o `pix-preso` sumir daqui.
     *
     * A maquininha (TERMINAL) fica de fora POR DECISAO: ela nao emite cobranca
     * de link publico, e o dia em que emitir tem de passar por uma escolha
     * explicita, nao por um filtro largo.
     */
    const { alvo, reconciliar } = servico([
      {
        id: 'cartao-preso',
        tenantId: 't1',
        branchId: 'b1',
        createdAt: hours(-1),
        rail: 'CARD',
      },
      {
        id: 'pix-preso',
        tenantId: 't1',
        branchId: 'b1',
        createdAt: hours(-1),
        rail: 'PIX',
      },
      {
        id: 'maquininha',
        tenantId: 't1',
        branchId: 'b1',
        createdAt: hours(-1),
        rail: 'TERMINAL',
      },
    ]);

    const resultado = await alvo.reconcileStuckPublicOrderCharges(T0);

    expect(resultado).toEqual({ branches: 1, reconciled: 2, failed: 0 });
    const alcancadas = reconciliar.mock.calls.map(
      ([input]: [{ chargeId: string }]) => input.chargeId,
    );
    expect(alcancadas).toEqual(['cartao-preso', 'pix-preso']);
    expect(alcancadas).not.toContain('maquininha');
  });

  it('a CARENCIA de um minuto poupa a cobranca recem-criada', async () => {
    /*
     * Uma cobranca criada agora ainda esta sendo respondida pelo caminho
     * sincrono. Reconsultar por cima dela so gasta rede para chegar na mesma
     * resposta — e, num pico, multiplica a chamada ao provedor pelo numero de
     * pedidos do minuto.
     */
    const { alvo, reconciliar } = servico([
      {
        id: 'nova',
        tenantId: 't1',
        branchId: 'b1',
        createdAt: T0,
        rail: 'PIX',
      },
    ]);
    const resultado = await alvo.reconcileStuckPublicOrderCharges(T0);
    expect(resultado).toEqual({ branches: 0, reconciled: 0, failed: 0 });
    expect(reconciliar).not.toHaveBeenCalled();
  });

  it('uma cobranca que falha NAO derruba as outras da mesma filial', async () => {
    /*
     * Falha aqui e quase sempre transporte, e o proximo ciclo tenta de novo: o
     * estado no banco nao mudou, entao repetir e seguro. O que nao pode
     * acontecer e uma cobranca ruim abortar a varredura e deixar as outras
     * presas junto.
     */
    const reconciliar = jest
      .fn()
      .mockRejectedValueOnce(new Error('provedor fora'))
      .mockResolvedValue(undefined);
    const { alvo } = servico(
      [
        {
          id: 'ruim',
          tenantId: 't1',
          branchId: 'b1',
          createdAt: hours(-1),
          rail: 'CARD',
        },
        {
          id: 'boa',
          tenantId: 't1',
          branchId: 'b1',
          createdAt: hours(-1),
          rail: 'PIX',
        },
      ],
      reconciliar,
    );

    const resultado = await alvo.reconcileStuckPublicOrderCharges(T0);

    expect(resultado).toEqual({ branches: 1, reconciled: 1, failed: 1 });
    expect(reconciliar).toHaveBeenCalledTimes(2);
  });

  it('sem a porta injetada a varredura devolve zero em vez de explodir', async () => {
    /*
     * Um processo que nao carrega o modulo de pagamentos (specs antigas, um
     * worker de outro perfil) precisa conseguir rodar o job sem achar que ha
     * trabalho. Zero e a verdade; excecao seria um job vermelho por desenho.
     */
    const alvo = new PublicOrderExpiryService(
      { paymentCharge: { groupBy: jest.fn() } } as never,
      { emit: jest.fn() } as never,
      { record: jest.fn() } as never,
    );
    await expect(alvo.reconcileStuckPublicOrderCharges(T0)).resolves.toEqual({
      branches: 0,
      reconciled: 0,
      failed: 0,
    });
  });
});
