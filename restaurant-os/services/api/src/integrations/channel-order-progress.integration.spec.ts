import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationMode,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import {
  ChannelOrderProgressService,
  SWEEP_LIMIT,
} from './channel-order-progress.service';

jest.setTimeout(180_000);

/**
 * NENHUM VINCULO SEGURA A FILA DOS OUTROS — CONTRA O POSTGRES (27/09/2026).
 *
 * O spec unitario prova o laco (erro por item, recuo) com um duble que
 * respeita a exclusao. O que so o banco prova e o SQL: a eleicao justa por
 * `ROW_NUMBER()` por conexao, o bind do array de recuo (`ANY(...::text[])`)
 * e a interacao dos dois com o teto de `SWEEP_LIMIT`.
 *
 * O defeito que estes casos prendem foi medido na suite de integracao: as 300
 * entregas do caso C10 da logistica reversa ficavam elegiveis e ocupavam as 50
 * vagas de cada rodada, e o pedido do piloto do iFood (outra conexao) nao era
 * eleito na rodada que o teste esperava.
 *
 * O banco descartavel e partilhado com a suite inteira e a varredura e
 * cross-tenant por natureza: as asserts filtram pelas PROPRIAS conexoes, e os
 * vinculos criados aqui sao apagados no fim de cada caso para nao virarem o
 * acumulo de outra suite.
 */
describe('channel order progress sweeps (database)', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  const createdTenants: string[] = [];

  /** A varredura roda no escopo de sistema, como o scheduler a roda. */
  const noSistema = <T>(callback: () => T) =>
    fixture.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Rodar as varreduras de progresso como o scheduler as roda',
      },
      callback,
    );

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
    prisma = fixture.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  afterEach(async () => {
    // Os vinculos deste caso nao podem virar acumulo de outra suite.
    for (const tenantId of createdTenants.splice(0)) {
      await fixture.runInTenant(tenantId, () =>
        prisma.channelOrderLink.deleteMany({ where: { tenantId } }),
      );
    }
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  type Store = {
    tenantId: string;
    branchId: string;
    connectionId: string;
    merchantRef: string;
  };

  /** Uma loja com a sua conexao do iFood. */
  async function seedStore(label: string): Promise<Store> {
    const store: Store = {
      tenantId: randomUUID(),
      branchId: randomUUID(),
      connectionId: randomUUID(),
      merchantRef: `merchant-${randomUUID().slice(0, 8)}`,
    };
    createdTenants.push(store.tenantId);
    await fixture.createTenant(prisma, {
      data: {
        id: store.tenantId,
        name: `Varredura ${label}`,
        slug: `varredura-${randomUUID()}`,
      },
    });
    await fixture.runInTenant(store.tenantId, async () => {
      await prisma.branch.create({
        data: {
          id: store.branchId,
          tenantId: store.tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: store.connectionId,
          tenantId: store.tenantId,
          branchId: store.branchId,
          publicId: randomUUID(),
          provider: 'ifood',
          displayName: `iFood ${label}`,
          mode: IntegrationMode.READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          externalAccountRef: store.merchantRef,
        },
      });
    });
    return store;
  }

  /**
   * Um pedido de entrega do parceiro, elegivel para as DUAS varreduras: sem
   * item com praca (o marco do preparo e o aceite), sem ACCEPT_ORDER no
   * diario (confirmado pelo parceiro) e ja despachado com frota propria.
   */
  async function seedOrder(store: Store, externalId: string, at: Date) {
    const orderId = randomUUID();
    await fixture.runInTenant(store.tenantId, async () => {
      await prisma.order.create({
        data: {
          id: orderId,
          tenantId: store.tenantId,
          branchId: store.branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: externalId,
          status: OrderStatus.SENT,
          createdBy: 'fixture',
        },
      });
      await prisma.channelOrderLink.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          connectionId: store.connectionId,
          merchantRef: store.merchantRef,
          externalId,
          orderId,
          externalStatus: 'CONFIRMED',
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'checksum-da-fixture',
          deliveredBy: 'MERCHANT',
          createdAt: at,
        },
      });
      await prisma.deliveryOrder.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          orderId,
          code: `#D-${externalId.slice(-6)}`,
          customerName: 'Cliente',
          addressLine: 'Rua Um, 100',
          latitude: -23.55,
          longitude: -46.63,
          status: DeliveryStatus.DISPATCHED,
          dispatchedAt: at,
        },
      });
    });
  }

  /** Os comandos que a varredura escreveu para ESTA loja. */
  function commandsOf(store: Store, type: ProviderCommandType) {
    return fixture.runInTenant(store.tenantId, () =>
      prisma.providerCommandJournal.findMany({
        where: {
          tenantId: store.tenantId,
          connectionId: store.connectionId,
          type,
        },
        select: { externalId: true },
      }),
    );
  }

  const minutesAgo = (now: Date, minutes: number) =>
    new Date(now.getTime() - minutes * 60_000);

  /**
   * Uma RETIRADA do parceiro ja PRONTA (pronto pelo tempo, 15/11/2026): a
   * forma que a varredura do pronto elege. Sem ACCEPT_ORDER no diario
   * (confirmada pelo parceiro), e o vinculo com o que cada caso precisa.
   */
  async function seedPickup(
    store: Store,
    externalId: string,
    link: {
      createdAt: Date;
      preparationStartAt?: Date | null;
      externalStatus?: string;
      logisticsEvents?: Array<{ fullCode: string; at: string }>;
    },
  ) {
    const orderId = randomUUID();
    await fixture.runInTenant(store.tenantId, async () => {
      await prisma.order.create({
        data: {
          id: orderId,
          tenantId: store.tenantId,
          branchId: store.branchId,
          channel: OrderChannel.TAKEAWAY,
          origin: OrderOrigin.IFOOD,
          originRef: externalId,
          status: OrderStatus.READY,
          createdBy: 'fixture',
        },
      });
      await prisma.channelOrderLink.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          connectionId: store.connectionId,
          merchantRef: store.merchantRef,
          externalId,
          orderId,
          externalStatus: link.externalStatus ?? 'CONFIRMED',
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'checksum-da-fixture',
          createdAt: link.createdAt,
          preparationStartAt: link.preparationStartAt ?? null,
          ...(link.logisticsEvents
            ? { logisticsEvents: link.logisticsEvents }
            : {}),
        },
      });
    });
  }

  it('o acumulo de uma conexao nao segura o pedido novo de outra: preparo e despacho na MESMA rodada', async () => {
    const now = new Date();
    const acumulo = await seedStore('com acumulo');
    const nova = await seedStore('pedido novo');
    // Mais velhos que o pedido novo e em numero maior que o teto: pela regra
    // antiga ("os 50 mais velhos da plataforma") ocupavam as vagas todas.
    const backlog = SWEEP_LIMIT + 10;
    for (let index = 0; index < backlog; index += 1) {
      await seedOrder(
        acumulo,
        `acumulo-${String(index).padStart(3, '0')}`,
        minutesAgo(now, 120 - index),
      );
    }
    await seedOrder(nova, 'pedido-novo', minutesAgo(now, 1));

    const service = new ChannelOrderProgressService(prisma);
    const preparo = await noSistema(() =>
      service.startPreparationForProducingOrders(now),
    );
    const despacho = await noSistema(() => service.dispatchDepartedOrders(now));

    expect(preparo.scanned).toBe(SWEEP_LIMIT);
    expect(despacho.scanned).toBe(SWEEP_LIMIT);
    for (const type of [
      ProviderCommandType.START_PREPARATION,
      ProviderCommandType.DISPATCH_ORDER,
    ]) {
      // O pedido novo entrou na primeira rodada...
      expect(await commandsOf(nova, type)).toEqual([
        { externalId: 'pedido-novo' },
      ]);
      // ...e a loja com acumulo continuou andando, mas sem levar as vagas
      // todas: pelo menos uma a menos (a do pedido novo).
      const doAcumulo = await commandsOf(acumulo, type);
      expect(doAcumulo.length).toBeGreaterThan(0);
      expect(doAcumulo.length).toBeLessThan(SWEEP_LIMIT);
    }
  });

  it('vinculos que falham na mesma conexao nao seguram o novo, e nenhuma rodada lanca', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      const now = new Date();
      const loja = await seedStore('com vinculos que falham');
      const venenos = SWEEP_LIMIT + 5;
      for (let index = 0; index < venenos; index += 1) {
        await seedOrder(
          loja,
          `veneno-${String(index).padStart(3, '0')}`,
          minutesAgo(now, 120 - index),
        );
      }
      await seedOrder(loja, 'pedido-novo', minutesAgo(now, 1));

      // O upsert do diario lanca para os `veneno-*` (o caso real e a trigger
      // de revisao ou uma permissao que falta); a eleicao, o recuo e o resto
      // sao o banco de verdade.
      const service = new ChannelOrderProgressService(
        poisonedPrisma(prisma, (externalId) =>
          externalId.startsWith('veneno-'),
        ),
      );

      // Todos os `veneno-*` estao na frente do novo na MESMA conexao. Cada
      // rodada elege no maximo SWEEP_LIMIT; os que falham recuam e a rodada
      // seguinte ja nao os elege. Duas rodadas bastam para 55 + 1 com uma
      // conexao so; com vinculos de outras fixtures no banco, algumas a mais.
      let rodadas = 0;
      while (rodadas < 5) {
        rodadas += 1;
        await noSistema(() =>
          service.startPreparationForProducingOrders(
            new Date(now.getTime() + rodadas * 1_000),
          ),
        );
        const enfileirados = await commandsOf(
          loja,
          ProviderCommandType.START_PREPARATION,
        );
        if (enfileirados.length > 0) break;
      }

      expect(
        await commandsOf(loja, ProviderCommandType.START_PREPARATION),
      ).toEqual([{ externalId: 'pedido-novo' }]);
      expect(rodadas).toBeGreaterThan(1);
      // Cada `veneno-*` falhou UMA vez (o recuo o tirou das rodadas seguintes)
      // e virou log estruturado.
      const falhas = warn.mock.calls
        .map(
          ([line]) =>
            JSON.parse(String(line)) as {
              event?: string;
              connectionId?: string;
              linkId?: string;
            },
        )
        .filter(
          (entry) =>
            entry.event === 'channel_progress_enqueue_failed' &&
            entry.connectionId === loja.connectionId,
        );
      expect(falhas).toHaveLength(venenos);
      expect(new Set(falhas.map((entry) => entry.linkId)).size).toBe(venenos);
    } finally {
      warn.mockRestore();
    }
  });

  /**
   * A VARREDURA DO PRONTO CONTRA O POSTGRES (pronto pelo tempo, 15/11/2026).
   *
   * Na mesma loja, dois pedidos que DEVEM ser avisados (o agendado criado
   * ontem com o preparo liberado ha 1 h, e um imediato de agora) e quatro que
   * NAO: o velho sem preparo carimbado (fora da janela), o que o parceiro ja
   * marcou pronto por fora (RTP), o do cliente pedindo cancelamento sem
   * resposta e o do nosso REQUEST_CANCELLATION pendente. Os dois avisados
   * provam que a rodada rodou; os quatro ausentes provam cada clausula.
   */
  it('pronto de retirada: a janela conta do preparo, e nada avisa com o parceiro ja avisado ou cancelamento aberto', async () => {
    const now = new Date();
    const hoursAgo = (hours: number) =>
      new Date(now.getTime() - hours * 60 * 60_000);
    const loja = await seedStore('pronto de retirada');

    await seedPickup(loja, 'agendado-ontem', {
      createdAt: hoursAgo(30),
      preparationStartAt: hoursAgo(1),
    });
    await seedPickup(loja, 'imediato', { createdAt: minutesAgo(now, 5) });
    await seedPickup(loja, 'velho-sem-preparo', { createdAt: hoursAgo(30) });
    await seedPickup(loja, 'rtp-por-fora', {
      createdAt: minutesAgo(now, 6),
      externalStatus: 'RTP',
    });
    await seedPickup(loja, 'cliente-cancelando', {
      createdAt: minutesAgo(now, 2),
      logisticsEvents: [
        {
          fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
          at: minutesAgo(now, 3).toISOString(),
        },
      ],
    });
    await seedPickup(loja, 'cancelamento-pendente', {
      createdAt: minutesAgo(now, 4),
    });
    await fixture.runInTenant(loja.tenantId, () =>
      prisma.providerCommandJournal.create({
        data: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          connectionId: loja.connectionId,
          merchantRef: loja.merchantRef,
          externalId: 'cancelamento-pendente',
          type: ProviderCommandType.REQUEST_CANCELLATION,
          idempotencyKey: `cancelamento-${randomUUID()}`,
          status: ProviderCommandStatus.PENDING,
          requestedBy: 'fixture',
        },
      }),
    );

    const service = new ChannelOrderProgressService(prisma);
    // Com vinculos de outras fixtures no banco, a eleicao justa pode precisar
    // de mais de uma rodada para chegar aos dois desta loja.
    for (let rodada = 0; rodada < 5; rodada += 1) {
      await noSistema(() =>
        service.notifyReadyForPickupOrders(
          new Date(now.getTime() + rodada * 1_000),
        ),
      );
      const feitos = await commandsOf(
        loja,
        ProviderCommandType.READY_TO_PICKUP,
      );
      if (feitos.length >= 2) break;
    }
    // Mais uma rodada: o segurado pelo cliente continua segurado.
    await noSistema(() =>
      service.notifyReadyForPickupOrders(new Date(now.getTime() + 10_000)),
    );

    const avisados = (
      await commandsOf(loja, ProviderCommandType.READY_TO_PICKUP)
    )
      .map((command) => command.externalId)
      .sort();
    expect(avisados).toEqual(['agendado-ontem', 'imediato']);
  });
});

/**
 * O Prisma de verdade com UM desvio: o upsert do diario lanca para os pedidos
 * escolhidos. Todo o resto (inclusive o `$queryRaw` da eleicao) e o original.
 */
function poisonedPrisma(
  prisma: PrismaService,
  poisoned: (externalId: string) => boolean,
): PrismaService {
  const journal = prisma.providerCommandJournal;
  const upsert = journal.upsert.bind(journal) as (
    args: unknown,
  ) => Promise<unknown>;
  const poisonedJournal = new Proxy(journal, {
    get(target, property, receiver): unknown {
      if (property === 'upsert') {
        return (args: { create: { externalId: string } }) =>
          poisoned(args.create.externalId)
            ? Promise.reject(
                Object.assign(new Error('fixture: upsert recusado'), {
                  code: 'P2010',
                }),
              )
            : upsert(args);
      }
      return bound(target, Reflect.get(target, property, receiver));
    },
  });
  return new Proxy(prisma, {
    get(target, property, receiver): unknown {
      if (property === 'providerCommandJournal') return poisonedJournal;
      return bound(target, Reflect.get(target, property, receiver));
    },
  });
}

/** Metodo do alvo continua ligado ao alvo; o resto passa como esta. */
function bound(target: object, value: unknown): unknown {
  return typeof value === 'function'
    ? (value as (...args: unknown[]) => unknown).bind(target)
    : value;
}

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
