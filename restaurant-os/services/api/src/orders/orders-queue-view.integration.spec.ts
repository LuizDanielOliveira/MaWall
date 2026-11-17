import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { OrdersService } from './orders.service';

jest.setTimeout(120_000);

/**
 * A FILA DE PEDIDOS NO POSTGRES (Onda 2 de Pedidos, S1 e S4).
 *
 * S1 — `view=open|done`: cada caso abaixo e um pedido real no banco, com o
 * grupo que o painel (`orderGroup`) lhe da escrito ao lado. `done` tem de ser
 * exatamente Concluidos, `open` todo o resto, e sem `view` a lista e a ordem
 * sao as de sempre.
 *
 * S4 — `channelLink.consumerCancellation`: o `@>` no jsonb acha o pedido do
 * cliente no meio da linha do tempo, e a pagina custa o MESMO numero de
 * consultas com 5 ou com 50 linhas.
 */
describe('fila de pedidos: view e cancelamento do cliente no Postgres', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantId = randomUUID();
  const foreignTenantId = randomUUID();
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  const started = Date.now();
  const from = new Date(started - 60 * 60_000).toISOString();
  const to = new Date(started + 60 * 60_000).toISOString();
  let prisma: PrismaService;
  let service: OrdersService;
  let branchId: string;
  let otherBranchId: string;
  let connectionId: string;
  let otherConnectionId: string;
  let foreignBranchId: string;
  let foreignConnectionId: string;
  /** createdAt distinto por pedido: a ordem por data fica deterministica. */
  let tick = 0;
  const ids: Record<string, string> = {};
  const expectedOpen: string[] = [];
  const expectedDone: string[] = [];

  const user = (): JwtPayload => ({
    sub: 'fila-fixture',
    tenantId,
    branchId,
    email: 'fila@example.invalid',
  });

  type Seed = {
    status: OrderStatus;
    origin?: OrderOrigin;
    channel?: OrderChannel;
    externalStatus?: string;
    logisticsEvents?: unknown[];
    tenant?: string;
    branch?: string;
    connection?: string;
    createdAt?: Date;
    /** Colunas extras do vinculo (agendamento). */
    link?: {
      scheduledTo?: Date;
      preparationStartAt?: Date;
      orderTiming?: string;
    };
  };

  async function order(name: string, seed: Seed) {
    const owner = seed.tenant ?? tenantId;
    const branch = seed.branch ?? branchId;
    tick += 1;
    const created = await prisma.order.create({
      data: {
        tenantId: owner,
        branchId: branch,
        status: seed.status,
        origin: seed.origin ?? OrderOrigin.INTERNAL,
        channel: seed.channel ?? OrderChannel.COUNTER,
        createdBy: 'fila-fixture',
        customerName: name,
        createdAt:
          seed.createdAt ?? new Date(started - 30 * 60_000 + tick * 1_000),
      },
    });
    ids[name] = created.id;
    const externalId = `ext-${name}-${randomUUID().slice(0, 8)}`;
    const conn = seed.connection ?? connectionId;
    if (seed.externalStatus) {
      await prisma.channelOrderLink.create({
        data: {
          tenantId: owner,
          branchId: branch,
          connectionId: conn,
          merchantRef: 'fixture',
          externalId,
          orderId: created.id,
          externalStatus: seed.externalStatus,
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'fixture',
          ...(seed.link ?? {}),
          ...(seed.logisticsEvents
            ? { logisticsEvents: seed.logisticsEvents as never }
            : {}),
        },
      });
    }
    return {
      id: created.id,
      connectionId: conn,
      externalId,
      tenantId: owner,
      branchId: branch,
    };
  }

  async function journal(
    target: Awaited<ReturnType<typeof order>>,
    status: ProviderCommandStatus,
    minutesAgo: number,
    type: ProviderCommandType = ProviderCommandType.REQUEST_CANCELLATION,
  ) {
    await prisma.providerCommandJournal.create({
      data: {
        tenantId: target.tenantId,
        branchId: target.branchId,
        connectionId: target.connectionId,
        merchantRef: 'fixture',
        externalId: target.externalId,
        type,
        status,
        idempotencyKey: randomUUID(),
        payload: {},
        // O banco exige o motivo de todo comando abandonado.
        ...(status === ProviderCommandStatus.ABANDONED
          ? { abandonReason: 'adapter sem suporte (fixture)' }
          : {}),
        createdAt: new Date(started - minutesAgo * 60_000),
      },
    });
  }

  async function dispute(
    target: Awaited<ReturnType<typeof order>>,
    expiresAt: Date | null,
  ) {
    await prisma.channelOrderDispute.create({
      data: {
        tenantId,
        branchId,
        connectionId,
        orderId: target.id,
        externalId: target.externalId,
        disputeId: randomUUID(),
        status: 'OPEN',
        expiresAt,
        payload: {},
      },
    });
  }

  const open = async (name: string, seed: Seed) => {
    const row = await order(name, seed);
    expectedOpen.push(name);
    return row;
  };
  const done = async (name: string, seed: Seed) => {
    const row = await order(name, seed);
    expectedDone.push(name);
    return row;
  };

  const ifood = (
    status: OrderStatus,
    externalStatus: string,
    channel: OrderChannel = OrderChannel.DELIVERY,
  ): Seed => ({ status, origin: OrderOrigin.IFOOD, channel, externalStatus });

  const consumerRequest = (minutesAgo: number, expiresInMinutes: number) => ({
    fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
    at: new Date(started - minutesAgo * 60_000).toISOString(),
    metadata: {
      CANCEL_REASON: 'Demorou',
      expiresAt: new Date(started + expiresInMinutes * 60_000).toISOString(),
    },
  });

  beforeAll(async () => {
    if (!/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? ''))
      throw new Error('Disposable database required');
    prisma = fixture.createPrisma(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 4 }),
    );
    await prisma.$connect();
    service = new OrdersService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    for (const id of [tenantId, foreignTenantId]) {
      await fixture.createTenant(prisma, {
        data: { id, name: 'Fila fixture', slug: id },
      });
    }
    const branchOf = async (owner: string) =>
      (
        await prisma.branch.create({
          data: { tenantId: owner, name: 'Fila fixture', slug: randomUUID() },
        })
      ).id;
    const connectionOf = async (owner: string, branch: string) =>
      (
        await prisma.integrationConnection.create({
          data: {
            tenantId: owner,
            branchId: branch,
            provider: 'ifood',
            displayName: 'Fixture',
          },
        })
      ).id;

    await fixture.runInTenant(foreignTenantId, async () => {
      foreignBranchId = await branchOf(foreignTenantId);
      foreignConnectionId = await connectionOf(
        foreignTenantId,
        foreignBranchId,
      );
      // Cancelamento recusado em OUTRO tenant: nunca aparece aqui.
      const foreign = await order('estrangeiro-recusado', {
        ...ifood(OrderStatus.CANCELLED, 'CFM'),
        tenant: foreignTenantId,
        branch: foreignBranchId,
        connection: foreignConnectionId,
      });
      await journal(foreign, ProviderCommandStatus.REJECTED, 5);
    });

    await scoped.runInTenant(async () => {
      branchId = await branchOf(tenantId);
      otherBranchId = await branchOf(tenantId);
      connectionId = await connectionOf(tenantId, branchId);
      otherConnectionId = await connectionOf(tenantId, otherBranchId);

      // ---- open ----------------------------------------------------------
      await open('rascunho', { status: OrderStatus.DRAFT }); // decidir
      await open('na-cozinha', { status: OrderStatus.SENT }); // producao
      await open('pronto-da-casa', { status: OrderStatus.READY }); // prontos
      // ativo que o iFood CANCELOU: decidir (comida feita, ninguem para levar)
      await open('pronto-cancelado-no-ifood', ifood(OrderStatus.READY, 'CAN'));
      // 6374 / DSP: entregue aqui, vivo no iFood
      await open(
        'entregue-em-rota-no-ifood',
        ifood(OrderStatus.DELIVERED, 'DSP'),
      );
      await open('entregue-sem-vinculo', {
        status: OrderStatus.DELIVERED,
        origin: OrderOrigin.IFOOD,
        channel: OrderChannel.DELIVERY,
      });
      // disputa aberta dentro do prazo, mesmo com o pedido concluido no iFood
      const comDisputa = await open(
        'entregue-com-disputa',
        ifood(OrderStatus.DELIVERED, 'CON', OrderChannel.TAKEAWAY),
      );
      await dispute(comDisputa, new Date(started + 10 * 60_000));
      const disputaSemPrazo = await open(
        'cancelado-com-disputa-sem-prazo',
        ifood(OrderStatus.CANCELLED, 'CAN'),
      );
      await dispute(disputaSemPrazo, null);
      // cancelamento com problema (o painel: "iFood negou", "Sem resposta",
      // "iFood nao avisado")
      const negado = await open(
        'cancelado-negado',
        ifood(OrderStatus.CANCELLED, 'CFM'),
      );
      await journal(negado, ProviderCommandStatus.REJECTED, 5);
      const semResposta = await open(
        'cancelado-sem-resposta',
        ifood(OrderStatus.CANCELLED, 'CFM'),
      );
      await journal(semResposta, ProviderCommandStatus.FAILED, 5);
      const naoAvisado = await open(
        'cancelado-nao-avisado',
        ifood(OrderStatus.CANCELLED, 'CFM'),
      );
      await journal(naoAvisado, ProviderCommandStatus.ABANDONED, 5);
      // S4: os tres com vinculo e linha do tempo
      await open('cliente-pediu', {
        ...ifood(OrderStatus.IN_PREPARATION, 'CFM'),
        logisticsEvents: [
          {
            fullCode: 'PLACED',
            at: new Date(started - 20 * 60_000).toISOString(),
          },
          consumerRequest(2, 3),
        ],
      });
      const decidido = await open('cliente-pediu-e-loja-negou', {
        ...ifood(OrderStatus.SENT, 'CFM'),
        logisticsEvents: [consumerRequest(4, 1)],
      });
      await journal(
        decidido,
        ProviderCommandStatus.SUCCEEDED,
        3,
        'DENY_CONSUMER_CANCELLATION',
      );
      await open('ifood-sem-pedido-do-cliente', {
        ...ifood(OrderStatus.SENT, 'CFM'),
        logisticsEvents: [
          {
            fullCode: 'PLACED',
            at: new Date(started - 20 * 60_000).toISOString(),
          },
        ],
      });

      // ---- done ----------------------------------------------------------
      await done('pronto-concluido-no-ifood', ifood(OrderStatus.READY, 'CON'));
      await done('entregue-da-casa', { status: OrderStatus.DELIVERED });
      await done(
        'entregue-concluido-no-ifood',
        ifood(OrderStatus.DELIVERED, 'CONCLUDED'),
      );
      await done(
        'retirada-ifood-entregue',
        ifood(OrderStatus.DELIVERED, 'CFM', OrderChannel.TAKEAWAY),
      );
      const vencida = await done(
        'entregue-com-disputa-vencida',
        ifood(OrderStatus.DELIVERED, 'CON', OrderChannel.TAKEAWAY),
      );
      await dispute(vencida, new Date(started - 60_000));
      const repetido = await done(
        'cancelado-negado-e-repetido-com-sucesso',
        ifood(OrderStatus.CANCELLED, 'CFM'),
      );
      await journal(repetido, ProviderCommandStatus.REJECTED, 9);
      await journal(repetido, ProviderCommandStatus.SUCCEEDED, 4);
      const naoAvisadoMasCancelado = await done(
        'nao-avisado-mas-o-ifood-cancelou',
        ifood(OrderStatus.CANCELLED, 'CAN'),
      );
      await journal(naoAvisadoMasCancelado, ProviderCommandStatus.ABANDONED, 5);
      const negadoMasConcluido = await done(
        'negado-mas-o-ifood-concluiu',
        ifood(OrderStatus.CANCELLED, 'CON'),
      );
      await journal(negadoMasConcluido, ProviderCommandStatus.REJECTED, 5);
      const aguardando = await done(
        'cancelamento-aguardando-o-ifood',
        ifood(OrderStatus.CANCELLED, 'CFM'),
      );
      await journal(aguardando, ProviderCommandStatus.SUCCEEDED, 5);
      await done('cancelado-da-casa', { status: OrderStatus.CANCELLED });
      // E (revisao de 12/11): os casos que faltavam
      await done(
        'ativo-concluido-por-extenso',
        ifood(OrderStatus.SENT, 'CONCLUDED'),
      );
      await done(
        'entregue-ifood-entrega-cancelado-la',
        ifood(OrderStatus.DELIVERED, 'CAN'),
      );
      await done('loja-online-entregue', {
        status: OrderStatus.DELIVERED,
        origin: OrderOrigin.PUBLIC_LINK,
        channel: OrderChannel.DELIVERY,
      });
      await open('agendado-para-a-noite', {
        ...ifood(OrderStatus.SENT, 'CFM'),
        link: {
          orderTiming: 'SCHEDULED',
          scheduledTo: new Date(started + 5 * 60 * 60_000),
          preparationStartAt: new Date(started + 4 * 60 * 60_000),
        },
      });
      // B: o cliente pedindo cancelamento leva o pedido para open em
      // QUALQUER status (regra 1 do orderGroup)
      await open('cancelado-com-cliente-pendente', {
        ...ifood(OrderStatus.CANCELLED, 'CFM'),
        logisticsEvents: [consumerRequest(2, 5)],
      });
      await open('entregue-com-cliente-pendente', {
        ...ifood(OrderStatus.DELIVERED, 'CFM', OrderChannel.TAKEAWAY),
        logisticsEvents: [consumerRequest(2, 5)],
      });
      // ...e o pedido do cliente ja vencido nao segura o pedido em open
      await done('entregue-com-cliente-vencido', {
        ...ifood(OrderStatus.DELIVERED, 'CFM', OrderChannel.TAKEAWAY),
        logisticsEvents: [consumerRequest(10, -5)],
      });

      // D: vinculo e disputa de ESPELHO (orderId nulo) na MESMA filial. Se a
      // subconsulta devolvesse NULL, `NOT IN (..., NULL)` sumiria com pedidos
      // das duas visoes; a soma abertos + concluidos === sem view pega isso.
      await prisma.channelOrderLink.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          merchantRef: 'fixture',
          externalId: `espelho-${randomUUID().slice(0, 8)}`,
          orderId: null,
          externalStatus: 'CON',
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'fixture',
          logisticsEvents: [consumerRequest(2, 5)] as never,
        },
      });
      await prisma.channelOrderDispute.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          orderId: null,
          externalId: `espelho-${randomUUID().slice(0, 8)}`,
          disputeId: randomUUID(),
          status: 'OPEN',
          expiresAt: new Date(started + 10 * 60_000),
          payload: {},
        },
      });

      // ---- fora do recorte ----------------------------------------------
      // outra filial do MESMO tenant, com cancelamento recusado
      const outraFilial = await order('outra-filial-recusado', {
        ...ifood(OrderStatus.CANCELLED, 'CFM'),
        branch: otherBranchId,
        connection: otherConnectionId,
      });
      await journal(outraFilial, ProviderCommandStatus.REJECTED, 5);
      await order('outra-filial-ativo', {
        status: OrderStatus.SENT,
        branch: otherBranchId,
      });
      // ativo de ontem: fora do periodo nas duas visoes
      await order('ativo-de-ontem', {
        status: OrderStatus.SENT,
        createdAt: new Date(started - 26 * 60 * 60_000),
      });
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const names = (rows: Array<{ id: string }>) => {
    const byId = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
    return rows.map((row) => byId.get(row.id) ?? row.id);
  };
  const page = (query: Record<string, unknown>) =>
    service.findAll(user(), {
      from,
      to,
      page: 1,
      limit: 200,
      sort: 'recent',
      ...query,
    } as never);

  ti(
    'view=open e view=done sao exatamente as duas metades da fila do painel',
    async () => {
      const abertos = await page({ view: 'open' });
      const concluidos = await page({ view: 'done' });

      expect(names(abertos.data).sort()).toEqual([...expectedOpen].sort());
      expect(names(concluidos.data).sort()).toEqual([...expectedDone].sort());
      expect(abertos.total).toBe(expectedOpen.length);
      expect(concluidos.total).toBe(expectedDone.length);
    },
  );

  ti(
    'sem view: os mesmos pedidos, na mesma ordem, e o total e a soma das duas visoes',
    async () => {
      for (const sort of ['recent', 'status', 'oldest']) {
        const semView = await page({ sort });
        // A ordem de referencia sai de uma consulta INDEPENDENTE do servico.
        const referencia = await prisma.order.findMany({
          where: {
            tenantId,
            branchId,
            createdAt: { gte: new Date(from), lte: new Date(to) },
          },
          orderBy:
            sort === 'status'
              ? [{ status: 'asc' }, { createdAt: 'desc' }]
              : [{ createdAt: sort === 'oldest' ? 'asc' : 'desc' }],
          select: { id: true },
        });
        expect(semView.data.map((row) => row.id)).toEqual(
          referencia.map((row) => row.id),
        );
        expect(semView.total).toBe(expectedOpen.length + expectedDone.length);
      }
    },
  );

  ti(
    'paginar dentro do recorte devolve o recorte inteiro, sem repetir, com o total do recorte',
    async () => {
      const vistos: string[] = [];
      // Todas as paginas do recorte (a massa cresce: o numero sai do total),
      // mais uma alem do fim, que tem de vir vazia.
      const paginas = Math.ceil(expectedOpen.length / 4) + 1;
      for (let numero = 1; numero <= paginas; numero += 1) {
        const pagina = await page({
          view: 'open',
          page: numero,
          limit: 4,
          sort: 'status',
        });
        expect(pagina.total).toBe(expectedOpen.length);
        vistos.push(...names(pagina.data));
      }
      expect(vistos).toHaveLength(expectedOpen.length);
      expect([...vistos].sort()).toEqual([...expectedOpen].sort());
    },
  );

  ti(
    'o recorte combina com status: CANCELLED em open sao os cancelamentos que pedem voce',
    async () => {
      const result = await page({
        view: 'open',
        status: OrderStatus.CANCELLED,
      });
      expect(names(result.data).sort()).toEqual(
        [
          'cancelado-com-cliente-pendente',
          'cancelado-com-disputa-sem-prazo',
          'cancelado-negado',
          'cancelado-nao-avisado',
          'cancelado-sem-resposta',
        ].sort(),
      );
    },
  );

  ti(
    'o resumo com view conta o recorte, e as duas visoes somam o resumo sem view',
    async () => {
      const semView = await service.summary(user(), { from, to });
      const abertos = await service.summary(user(), {
        from,
        to,
        view: 'open',
      } as never);
      const concluidos = await service.summary(user(), {
        from,
        to,
        view: 'done',
      } as never);

      expect(abertos.total).toBe(expectedOpen.length);
      expect(concluidos.total).toBe(expectedDone.length);
      expect(abertos.total + concluidos.total).toBe(semView.total);
      // O ativo concluido no iFood conta em done; o rascunho, em open.
      expect(concluidos.byStatus.READY).toBe(1);
      expect(abertos.byStatus.DRAFT).toBe(1);
      expect(concluidos.byStatus.DRAFT).toBeUndefined();
      expect(abertos.byStatus.CANCELLED).toBe(5);
    },
  );

  ti(
    'consumerCancellation: o pedido do cliente sai da linha do tempo, com o estado da logistica',
    async () => {
      const result = await page({});
      const byName = new Map(
        result.data.map((row) => [names([row])[0], row] as const),
      );
      const of = (name: string) =>
        (
          byName.get(name)?.channelLink as {
            consumerCancellation?: unknown;
          } | null
        )?.consumerCancellation;

      expect(of('cliente-pediu')).toEqual({
        state: 'PENDING',
        pending: true,
        requestedAt: new Date(started - 2 * 60_000).toISOString(),
        expiresAt: new Date(started + 3 * 60_000).toISOString(),
      });
      expect(of('cliente-pediu-e-loja-negou')).toMatchObject({
        state: 'DECISION_SENT',
        pending: false,
      });
      expect(of('ifood-sem-pedido-do-cliente')).toBeNull();
      expect(of('cancelado-negado')).toBeNull();
      expect(byName.get('na-cozinha')?.channelLink).toBeNull();
      expect(JSON.stringify(result)).not.toContain('logisticsEvents');
    },
  );

  ti(
    'numero fixo de consultas: a pagina cheia tem a conta exata, e a menor nunca custa mais',
    async () => {
      const calls: string[] = [];
      const watched = new Set([
        'order',
        'channelOrderLink',
        'providerCommandJournal',
      ]);
      const counting = new Proxy(prisma, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (typeof prop === 'string' && watched.has(prop)) {
            return new Proxy(value as object, {
              get(delegate, op) {
                const fn = Reflect.get(delegate, op, delegate) as unknown;
                return typeof fn === 'function'
                  ? (...args: unknown[]) => {
                      calls.push(`${prop}.${String(op)}`);
                      return (fn as (...a: unknown[]) => unknown).apply(
                        delegate,
                        args,
                      );
                    }
                  : fn;
              },
            });
          }
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value;
        },
      });
      const watchedService = new OrdersService(
        counting,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const run = async (limit: number, view?: string) => {
        calls.length = 0;
        const result = await watchedService.findAll(user(), {
          from,
          to,
          page: 1,
          limit,
          sort: 'status',
          ...(view ? { view } : {}),
        } as never);
        return { rows: result.data.length, calls: [...calls].sort() };
      };

      const tally = (calls: string[]) =>
        calls.reduce<Record<string, number>>((acc, call) => {
          acc[call] = (acc[call] ?? 0) + 1;
          return acc;
        }, {});
      // A pagina inteira do periodo: tem pedido cancelado, pedido do iFood e
      // pedido com cancelamento do cliente — todas as consultas condicionais
      // acontecem, e o numero de cada uma nao depende de quantas linhas vem.
      const full = await run(50);
      expect(full.rows).toBe(expectedOpen.length + expectedDone.length);
      expect(tally(full.calls)).toEqual({
        'order.findMany': 1,
        'order.count': 1,
        // estado do cancelamento de canal (ja existia) + decisoes do cliente
        // + aviso de pronto ao parceiro (`withReadyNotice`, pronto pelo tempo:
        // uma consulta por pagina, porque ha pedido de canal READY/DELIVERED)
        'providerCommandJournal.findMany': 3,
        'channelOrderLink.findMany': 1,
      });
      const fullView = await run(50, 'open');
      expect(tally(fullView.calls)).toEqual({
        'order.findMany': 1,
        'order.count': 1,
        // + recorte: 2 ao diario (cancelamentos com problema), 1 vinculo do
        // periodo com pedido do cliente e 1 com as decisoes desses vinculos
        // + aviso de pronto (open tambem tem pedido de canal READY/DELIVERED:
        // `pronto-cancelado-no-ifood`, `entregue-em-rota-no-ifood`)
        'providerCommandJournal.findMany': 6,
        'channelOrderLink.findMany': 2,
      });
      // Pagina menor nunca custa MAIS: as consultas condicionais so caem.
      for (const [limit, view, ceiling] of [
        [5, undefined, full],
        [12, undefined, full],
        [5, 'open', fullView],
        [12, 'open', fullView],
      ] as const) {
        const small = tally((await run(limit, view)).calls);
        for (const [call, count] of Object.entries(small)) {
          expect(count).toBeLessThanOrEqual(tally(ceiling.calls)[call] ?? 0);
        }
      }
    },
  );

  ti('view sem from responde 400 e nao consulta (C)', async () => {
    await expect(
      service.findAll(user(), { view: 'open', page: 1, limit: 30 } as never),
    ).rejects.toMatchObject({ response: { code: 'ORDER_VIEW_REQUIRES_FROM' } });
    await expect(
      service.summary(user(), { view: 'done' } as never),
    ).rejects.toMatchObject({ response: { code: 'ORDER_VIEW_REQUIRES_FROM' } });
  });
});
