import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  StationType,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  OpaqueCursorCodec,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { ChannelOrderReviewService } from './channel-order-review.service';

/**
 * Prova o aceite CONTRA O BANCO, nao contra mocks.
 *
 * O spec unitario cobre a decisao; o que ele nao pode cobrir e exatamente onde
 * este fluxo ja quebrou antes: chaves compostas por tenant, o upsert do diario
 * de comandos e a transicao condicionada ao status. Tudo isso so falha com um
 * Postgres de verdade do outro lado.
 */
describe('channel order review (database)', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let orderId: string;
  let kitchenStationId: string;
  let barStationId: string;
  let userId: string;

  const user = (): JwtPayload => ({
    sub: userId,
    tenantId,
    branchId,
    email: 'op@test.local',
  });

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    orderId = randomUUID();
    kitchenStationId = randomUUID();
    barStationId = randomUUID();
    userId = randomUUID();

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Review tenant',
        slug: `review-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          email: `op-${randomUUID()}@test.local`,
          name: 'Operador',
          passwordHash: 'x',
        },
      });
      await prisma.kitchenStation.createMany({
        data: [
          {
            id: kitchenStationId,
            tenantId,
            branchId,
            name: 'Cozinha',
            type: StationType.KITCHEN,
          },
          {
            id: barStationId,
            tenantId,
            branchId,
            name: 'Bar',
            type: StationType.BAR,
          },
        ],
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          publicId: randomUUID(),
          provider: 'ifood',
          displayName: 'iFood',
          // `SYSTEM_OF_RECORD` nunca existiu no enum: o ts-jest (isolatedModules)
          // deixava passar `undefined` e o Prisma aplicava o default. Este e o
          // default, dito com o nome certo (26/09/2026).
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          externalAccountRef: 'merchant-1',
        },
      });

      // Matriz de autoridade: sem esta linha o aceite nao produz efeito local
      // nenhum, e os testes de comanda e estoque passariam por vacuidade.
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
          ownsOrderLifecycle: true,
          ownsStockEffects: true,
          ownsKitchenTickets: true,
          reason: 'piloto de canal no ambiente de teste',
        },
      });

      const category = await prisma.category.create({
        data: { tenantId, branchId, name: 'Geral', sortOrder: 1 },
      });
      const products = await Promise.all(
        ['Prato', 'Bebida'].map((name, index) =>
          prisma.product.create({
            data: {
              tenantId,
              branchId,
              categoryId: category.id,
              name,
              priceCents: 1000 + index,
              kitchenStationId: index === 0 ? kitchenStationId : barStationId,
            },
          }),
        ),
      );

      await prisma.order.create({
        data: {
          id: orderId,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: 'ext-order-1',
          status: OrderStatus.DRAFT,
          createdBy: userId,
          subtotalCents: 2001,
          totalCents: 2001,
        },
      });
      for (const [index, product] of products.entries()) {
        await prisma.orderItem.create({
          data: {
            tenantId,
            branchId,
            orderId,
            productId: product.id,
            kitchenStationId: index === 0 ? kitchenStationId : barStationId,
            quantity: 1,
            unitPriceCents: product.priceCents,
          },
        });
      }
      await prisma.channelOrderLink.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          merchantRef: 'merchant-1',
          externalId: 'ext-order-1',
          externalStatus: 'PLC',
          authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
          sourceChecksum: 'checksum-1',
          materializedAt: new Date(),
          orderId,
        },
      });
    });
  });

  function subject() {
    const realtime = { emitToBranch: jest.fn() } as any;
    // StockService dublado: a baixa de estoque tem suite propria e exige
    // ficha tecnica montada. Aqui o que se prova e SE ela e chamada, e com
    // quais itens — nao o efeito dela no saldo.
    const stock = { consumeOrderItemsAtTiming: jest.fn(async () => []) } as any;
    // Geocodificador dublado: rede nao entra em teste de banco. O caso sem
    // espelho cai em NO_ADDRESS e o aceite segue — que e o comportamento em
    // prova aqui.
    const addressSearch = { search: jest.fn(async () => []) } as any;
    const service = new ChannelOrderReviewService(
      prisma,
      realtime,
      new AuditLogService(prisma),
      stock,
      addressSearch,
    );
    return Object.assign(service, { __stock: stock });
  }

  ti('lista o pedido de canal aguardando decisao', async () => {
    const awaiting = await subject().listAwaiting(user());
    expect(awaiting).toHaveLength(1);
    expect(awaiting[0]).toMatchObject({
      id: orderId,
      origin: OrderOrigin.IFOOD,
      originRef: 'ext-order-1',
    });
    expect(awaiting[0].items).toHaveLength(2);
  });

  ti(
    'pagina awaiting sem duplicar ou incorporar insert posterior ao asOf',
    async () => {
      const asOf = new Date();
      const olderId = randomUUID();
      const concurrentId = randomUUID();
      await prisma.order.update({
        where: { id: orderId },
        data: { createdAt: new Date(asOf.getTime() - 1_000) },
      });
      await prisma.order.create({
        data: {
          id: olderId,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: 'ext-order-older',
          status: OrderStatus.DRAFT,
          createdBy: userId,
          createdAt: new Date(asOf.getTime() - 2_000),
        },
      });
      const codec = new OpaqueCursorCodec({
        getOrThrow: () => 'awaiting-cursor-test-secret-32-bytes-minimum',
      } as unknown as ConfigService);
      const scope = {
        tenantId,
        branchId,
        resource: 'channel-orders-awaiting',
      };
      const firstRequest = codec.prepare(
        { pagination: 'cursor', limit: 1 },
        scope,
        asOf,
      );
      const firstRows = await subject().listAwaitingPage(user(), firstRequest);
      const firstPage = codec.page(
        firstRows.rows,
        firstRequest,
        ({ createdAt, id }) => ({ createdAt, id }),
      );
      expect(firstPage.items.map(({ id }) => id)).toEqual([orderId]);
      expect(firstRows.summary.total).toBe(2);

      await prisma.order.create({
        data: {
          id: concurrentId,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: 'ext-order-concurrent',
          status: OrderStatus.DRAFT,
          createdBy: userId,
          createdAt: new Date(asOf.getTime() + 1_000),
        },
      });
      const secondRequest = codec.prepare(
        {
          pagination: 'cursor',
          limit: 1,
          cursor: firstPage.nextCursor!,
        },
        scope,
        new Date(asOf.getTime() + 2_000),
      );
      const secondRows = await subject().listAwaitingPage(
        user(),
        secondRequest,
      );
      const secondPage = codec.page(
        secondRows.rows,
        secondRequest,
        ({ createdAt, id }) => ({ createdAt, id }),
      );

      expect(secondPage.items.map(({ id }) => id)).toEqual([olderId]);
      expect(secondRows.summary.total).toBe(2);
      expect(secondPage.items.some(({ id }) => id === concurrentId)).toBe(
        false,
      );
    },
  );

  ti('pagina mais de 100 awaiting do mais antigo ao mais recente', async () => {
    const asOf = new Date();
    const oldestAt = new Date(asOf.getTime() - 200_000);
    await prisma.order.update({
      where: { id: orderId },
      data: { createdAt: oldestAt },
    });
    await prisma.order.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        id: randomUUID(),
        tenantId,
        branchId,
        channel: OrderChannel.DELIVERY,
        origin: OrderOrigin.IFOOD,
        originRef: `ext-awaiting-oldest-${index}-${randomUUID()}`,
        status: OrderStatus.DRAFT,
        createdBy: userId,
        createdAt: new Date(oldestAt.getTime() + (index + 1) * 1_000),
      })),
    });
    const codec = new OpaqueCursorCodec({
      getOrThrow: () => 'awaiting-oldest-cursor-test-secret-32-bytes',
    } as unknown as ConfigService);
    const scope = {
      tenantId,
      branchId,
      resource: 'channel-orders-awaiting',
      filters: { sort: 'oldest' },
    };
    const firstRequest = codec.prepare(
      { pagination: 'cursor', limit: 100 },
      scope,
      asOf,
    );
    const firstRows = await subject().listAwaitingPage(
      user(),
      firstRequest,
      'oldest',
    );
    const firstPage = codec.page(
      firstRows.rows,
      firstRequest,
      ({ createdAt, id }) => ({ createdAt, id }),
    );

    expect(firstPage.items).toHaveLength(100);
    expect(firstPage.items[0].id).toBe(orderId);
    expect(firstPage.hasMore).toBe(true);
    expect(firstRows.summary.total).toBe(101);

    const secondRequest = codec.prepare(
      {
        pagination: 'cursor',
        limit: 100,
        cursor: firstPage.nextCursor!,
      },
      scope,
      new Date(asOf.getTime() + 1_000),
    );
    const secondRows = await subject().listAwaitingPage(
      user(),
      secondRequest,
      'oldest',
    );
    const secondPage = codec.page(
      secondRows.rows,
      secondRequest,
      ({ createdAt, id }) => ({ createdAt, id }),
    );
    const ids = [...firstPage.items, ...secondPage.items].map(
      (order) => order.id,
    );

    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.hasMore).toBe(false);
    expect(new Set(ids).size).toBe(101);
    expect(secondPage.asOf).toBe(firstPage.asOf);
  });

  ti(
    'aceita: promove, abre uma comanda por estacao e enfileira a confirmacao',
    async () => {
      await subject().accept(user(), orderId);

      const order = await prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { status: true, sentAt: true },
      });
      expect(order.status).toBe(OrderStatus.SENT);
      expect(order.sentAt).toBeInstanceOf(Date);

      const tickets = await prisma.kitchenTicket.findMany({
        where: { orderId },
        select: { kitchenStationId: true, items: { select: { id: true } } },
      });
      expect(tickets).toHaveLength(2);
      expect(tickets.map((t) => t.kitchenStationId).sort()).toEqual(
        [kitchenStationId, barStationId].sort(),
      );
      expect(tickets.flatMap((t) => t.items)).toHaveLength(2);

      const commands = await prisma.providerCommandJournal.findMany({
        where: { connectionId },
      });
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({
        type: ProviderCommandType.ACCEPT_ORDER,
        status: ProviderCommandStatus.PENDING,
        externalId: 'ext-order-1',
      });
    },
  );

  ti('nao duplica comanda nem comando quando o aceite e repetido', async () => {
    const service = subject();
    await service.accept(user(), orderId);
    await expect(service.accept(user(), orderId)).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(2);
    expect(
      await prisma.providerCommandJournal.count({ where: { connectionId } }),
    ).toBe(1);
  });

  ti('recusa: cancela com motivo e nao abre nenhuma comanda', async () => {
    await subject().reject(user(), orderId, 'Item em falta');

    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, cancelReason: true, cancelledAt: true },
    });
    expect(order.status).toBe(OrderStatus.CANCELLED);
    expect(order.cancelReason).toBe('Item em falta');
    expect(order.cancelledAt).toBeInstanceOf(Date);
    expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(0);

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: orderId, action: 'channel_order.rejected' },
    });
    expect(audit).not.toBeNull();
  });

  ti('le a politica do banco e baixa estoque dos itens do pedido', async () => {
    const service = subject();
    await service.accept(user(), orderId);

    // Prova que a politica gravada no banco chegou a decisao — nao um mock de
    // politica, a linha real filtrada por entityType = ORDER.
    const stock = (
      service as unknown as {
        __stock: { consumeOrderItemsAtTiming: jest.Mock };
      }
    ).__stock;
    expect(stock.consumeOrderItemsAtTiming).toHaveBeenCalledTimes(1);
    const [, , itemIds, event] = stock.consumeOrderItemsAtTiming.mock.calls[0];
    expect(itemIds).toHaveLength(2);
    expect(event).toBe('ON_ORDER_SENT');
  });

  ti('nao baixa estoque quando a politica do banco nao concede', async () => {
    await prisma.integrationAuthorityPolicy.updateMany({
      where: { connectionId, entityType: IntegrationEntityType.ORDER },
      data: { ownsStockEffects: false },
    });

    const service = subject();
    await service.accept(user(), orderId);

    const stock = (
      service as unknown as {
        __stock: { consumeOrderItemsAtTiming: jest.Mock };
      }
    ).__stock;
    expect(stock.consumeOrderItemsAtTiming).not.toHaveBeenCalled();
    // O resto do aceite segue: o pedido e a comanda nao dependem do estoque.
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true },
    });
    expect(order.status).toBe(OrderStatus.SENT);
    expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(2);
  });

  ti(
    'aceite de entrega cria a rota na Central com a coordenada do payload',
    async () => {
      // Espelho REAL do parceiro semeado no banco: e dele que o aceite le o
      // endereco — provar contra mock esconderia o filtro por tenant/conexao.
      await prisma.integrationExternalRecord.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          sourceStream: 'orders',
          entityType: IntegrationEntityType.ORDER,
          externalId: 'ext-order-1',
          payload: {
            status: 'PLACED',
            deliveredBy: 'MERCHANT',
            deliveryAddress: {
              formatted: 'Av. Central, 1000',
              neighborhood: 'Jardim',
              latitude: -23.561,
              longitude: -46.655,
            },
            deliveryFeeCents: 700,
          },
          checksum: 'chk-1',
          committedAt: new Date(),
        },
      });

      await subject().accept(user(), orderId);

      const delivery = await prisma.deliveryOrder.findUnique({
        where: { orderId },
      });
      expect(delivery).toMatchObject({
        addressLine: 'Av. Central, 1000',
        neighborhood: 'Jardim',
        latitude: -23.561,
        longitude: -46.655,
        deliveryFeeCents: 700,
        status: 'PENDING',
      });
    },
  );

  ti('entrega do parceiro NAO entra na Central de Rotas', async () => {
    await prisma.integrationExternalRecord.create({
      data: {
        tenantId,
        branchId,
        connectionId,
        sourceStream: 'orders',
        entityType: IntegrationEntityType.ORDER,
        externalId: 'ext-order-1',
        payload: {
          status: 'PLACED',
          deliveredBy: 'IFOOD',
          deliveryAddress: {
            formatted: 'Av. Central, 1000',
            latitude: -23.5,
            longitude: -46.6,
          },
        },
        checksum: 'chk-2',
        committedAt: new Date(),
      },
    });

    await subject().accept(user(), orderId);

    // O motoboy e do iFood: rotear entregador alheio confundiria a Central.
    expect(
      await prisma.deliveryOrder.findUnique({ where: { orderId } }),
    ).toBeNull();
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true },
    });
    expect(order.status).toBe(OrderStatus.SENT);
  });

  it('nao enxerga pedido de outro tenant', async () => {
    const otherTenant = randomUUID();
    const otherBranch = randomUUID();
    await fixture.createTenant(prisma, {
      data: { id: otherTenant, name: 'Outro', slug: `outro-${randomUUID()}` },
    });
    await fixture.runInTenant(otherTenant, () =>
      prisma.branch.create({
        data: {
          id: otherBranch,
          tenantId: otherTenant,
          name: 'Outra filial',
          slug: `outra-${randomUUID()}`,
        },
      }),
    );
    await expect(
      fixture.runInTenant(otherTenant, () =>
        subject().accept(
          { ...user(), tenantId: otherTenant, branchId: otherBranch },
          orderId,
        ),
      ),
    ).rejects.toThrow();
    const order = await tenantFixture.runInTenant(() =>
      prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { status: true },
      }),
    );
    expect(order.status).toBe(OrderStatus.DRAFT);
  });

  /**
   * O CRONOMETRO DE ACEITE (`summary.overdueCount`), CONTRA O BANCO.
   *
   * A regra e literal na homologacao do iFood
   * (guides/modules/order/homologation, "Confirmacao de pedidos"): confirmar
   * DELIVERY e TAKEOUT em ate 8 minutos "independente do orderTiming
   * (imediato ou agendado)". O relogio e SEMPRE o da CHEGADA —
   * `partnerCreatedAt` quando o parceiro o mandou (A-06), senao o `createdAt`
   * local.
   *
   * POR QUE CONTRA POSTGRES E NAO CONTRA MOCK. O defeito morava dentro de um
   * PREDICADO Prisma (o `OR` de tres ramos do `count`). Um teste unitario so
   * poderia afirmar que o objeto passado ao mock e igual ao objeto que o
   * codigo montou — tautologia perfeita: ele passaria identico antes e depois
   * da correcao. So o banco responde a pergunta que importa, que e "quantas
   * linhas este predicado seleciona".
   *
   * SAO DOIS RELOGIOS E OS DOIS ESTAO CERTOS NO QUE MEDEM. Este mede ACEITAR.
   * O outro — `preparationStartAt` — impede a cozinha de abrir horas antes da
   * hora combinada, e o ultimo caso deste bloco existe para provar que ele
   * continua inteiro depois da correcao.
   */
  describe('vencimento do aceite (overdueCount)', () => {
    const OITO_MINUTOS_EM_SEGUNDOS = 8 * 60;

    /** Um rascunho de canal a mais, com os dois relogios sob controle. */
    async function semearAguardando(input: {
      createdAt: Date;
      /** `null` = pedido SEM vinculo de canal (link publico). */
      link: {
        partnerCreatedAt?: Date | null;
        preparationStartAt?: Date | null;
        orderTiming?: string | null;
        scheduledTo?: Date | null;
      } | null;
    }) {
      const id = randomUUID();
      const externalId = `ext-${id}`;
      await prisma.order.create({
        data: {
          id,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: input.link
            ? OrderOrigin.IFOOD
            : // Link publico: nasce sem vinculo, e o relogio so pode ser o
              // `createdAt` local — nao ha parceiro para ter um.
              OrderOrigin.PUBLIC_LINK,
          originRef: externalId,
          status: OrderStatus.DRAFT,
          createdBy: userId,
          createdAt: input.createdAt,
        },
      });
      if (input.link) {
        await prisma.channelOrderLink.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            merchantRef: 'merchant-1',
            externalId,
            externalStatus: 'PLC',
            authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
            sourceChecksum: `chk-${id}`,
            materializedAt: new Date(),
            orderId: id,
            orderTiming: input.link.orderTiming ?? null,
            scheduledTo: input.link.scheduledTo ?? null,
            preparationStartAt: input.link.preparationStartAt ?? null,
            partnerCreatedAt: input.link.partnerCreatedAt ?? null,
          },
        });
      }
      return id;
    }

    /**
     * O resumo da fila no instante `asOf`. Cursor montado a mao (a interface e
     * um objeto simples): o que esta em prova aqui e o `count`, nao a
     * paginacao — que ja tem os dois testes acima.
     */
    async function resumoEm(asOf: Date) {
      const request: PreparedCursorRequest = {
        limit: 100,
        asOf,
        after: null,
        scope: 'channel-orders-awaiting-overdue-proof',
        expiresAt: asOf.getTime() + 60_000,
      };
      const { summary } = await subject().listAwaitingPage(user(), request);
      return summary;
    }

    ti(
      'agendado que chegou ha 9 min JA venceu, mesmo com o preparo so amanha',
      async () => {
        const asOf = new Date();
        const chegouHa9Min = new Date(asOf.getTime() - 9 * 60_000);
        const preparoAmanha = new Date(asOf.getTime() + 25 * 60 * 60_000);
        const janelaAmanha = new Date(asOf.getTime() + 26 * 60 * 60_000);

        // Como o iFood manda: agendado, com o relogio do parceiro no payload.
        await semearAguardando({
          createdAt: chegouHa9Min,
          link: {
            orderTiming: 'SCHEDULED',
            scheduledTo: janelaAmanha,
            preparationStartAt: preparoAmanha,
            partnerCreatedAt: chegouHa9Min,
          },
        });
        // O MESMO agendado sem `createdAt` no payload (vinculo anterior a
        // A-06): o relogio local assume, e o vencimento e o mesmo.
        await semearAguardando({
          createdAt: chegouHa9Min,
          link: {
            orderTiming: 'SCHEDULED',
            scheduledTo: janelaAmanha,
            preparationStartAt: preparoAmanha,
            partnerCreatedAt: null,
          },
        });

        const summary = await resumoEm(asOf);

        expect(summary.overdueAfterSeconds).toBe(OITO_MINUTOS_EM_SEGUNDOS);
        // Tres na fila (os dois agendados + o imediato recem-chegado da
        // fixture), e so os dois agendados venceram.
        expect(summary.total).toBe(3);
        expect(summary.overdueCount).toBe(2);
      },
    );

    ti('agendado que chegou ha 3 min ainda NAO venceu', async () => {
      const asOf = new Date();
      const chegouHa3Min = new Date(asOf.getTime() - 3 * 60_000);
      await semearAguardando({
        createdAt: chegouHa3Min,
        link: {
          orderTiming: 'SCHEDULED',
          scheduledTo: new Date(asOf.getTime() + 26 * 60 * 60_000),
          preparationStartAt: new Date(asOf.getTime() + 25 * 60 * 60_000),
          partnerCreatedAt: chegouHa3Min,
        },
      });

      const summary = await resumoEm(asOf);

      expect(summary.total).toBe(2);
      expect(summary.overdueCount).toBe(0);
    });

    ti(
      'imediato: o relogio do PARCEIRO manda sobre o `createdAt` local (A-06)',
      async () => {
        const asOf = new Date();
        await semearAguardando({
          // O nosso registro nasceu agora, no polling...
          createdAt: new Date(asOf.getTime() - 60_000),
          link: {
            orderTiming: 'IMMEDIATE',
            // ...mas o cliente fechou o pedido ha 9 minutos, e e disso que o
            // parceiro conta os 8.
            partnerCreatedAt: new Date(asOf.getTime() - 9 * 60_000),
          },
        });

        const summary = await resumoEm(asOf);

        expect(summary.total).toBe(2);
        expect(summary.overdueCount).toBe(1);
      },
    );

    ti('pedido local sem vinculo de canal vence pelo createdAt', async () => {
      const asOf = new Date();
      await semearAguardando({
        createdAt: new Date(asOf.getTime() - 9 * 60_000),
        link: null,
      });

      const summary = await resumoEm(asOf);

      expect(summary.total).toBe(2);
      expect(summary.overdueCount).toBe(1);
    });

    ti(
      'preparo que JA comecou nao vence o aceite de quem acabou de chegar',
      async () => {
        const asOf = new Date();
        const chegouHa3Min = new Date(asOf.getTime() - 3 * 60_000);
        // Agendado para HOJE, com a janela de preparo ja aberta ha uma hora, e
        // que chegou agora: o operador tem os 8 minutos inteiros para aceitar.
        // Contar `preparationStartAt` aqui inventava um vencido que nao existe
        // — o falso POSITIVO do relogio antigo, gemeo do falso negativo do
        // agendado de amanha.
        await semearAguardando({
          createdAt: chegouHa3Min,
          link: {
            orderTiming: 'SCHEDULED',
            scheduledTo: new Date(asOf.getTime() + 20 * 60_000),
            preparationStartAt: new Date(asOf.getTime() - 60 * 60_000),
            partnerCreatedAt: chegouHa3Min,
          },
        });

        const summary = await resumoEm(asOf);

        expect(summary.total).toBe(2);
        expect(summary.overdueCount).toBe(0);
      },
    );

    ti(
      'o relogio da PRODUCAO segue intacto: agendado nao abre cozinha nem avisa pronto antes da hora',
      async () => {
        // O MESMO pedido da fixture, agora agendado para daqui a duas horas.
        const preparoDaquiA2h = new Date(Date.now() + 2 * 60 * 60_000);
        await prisma.channelOrderLink.updateMany({
          where: { orderId, tenantId, branchId },
          data: {
            orderTiming: 'SCHEDULED',
            scheduledTo: new Date(Date.now() + 2.5 * 60 * 60_000),
            preparationStartAt: preparoDaquiA2h,
          },
        });

        const service = subject();
        await service.accept(user(), orderId);

        // Aceitar e assumir o compromisso; produzir e outra decisao, do
        // relogio do preparo. Se a correcao do cronometro de aceite tivesse
        // vazado para ca, a cozinha abriria duas horas cedo.
        const order = await prisma.order.findUniqueOrThrow({
          where: { id: orderId },
          select: { status: true },
        });
        expect(order.status).toBe(OrderStatus.SENT);
        expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(
          0,
        );

        // E o servidor continua recusando "avisar que esta pronto" antes da
        // janela — chamar o cliente duas horas cedo e a mesma violacao.
        await expect(
          service.notifyReady(user(), orderId),
        ).rejects.toBeInstanceOf(ConflictException);
      },
    );
  });
});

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
