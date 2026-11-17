import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { NINETYNINE_FOOD_PROVIDER } from '../integrations/adapters/ninetynine-food.protocol';
import { resolveAuthority } from '../integrations/integration-authority';
import { deriveCommandIdempotencyKey } from '../integrations/provider-command-journal';
import {
  READY_CLOCK_DEFAULTS,
  readyClockConfigOf,
} from '../kitchen/ready-clock';
import { loadListConsumerCancellations } from '../orders/order-list-consumer-cancellation';
import { UsersService } from '../users/users.service';
import {
  addPerson,
  bandClock,
  clockFrom,
  configService,
  consumerCancellationRequested,
  createReadyClockTenant,
  purgeReadyClockWorld,
  READY_WORLD_BAND,
  READY_WORLD_PERSON_KEYS,
  readTickets,
  scopeOf,
  seedOpenTable,
  seedOrder,
  seedProviderCommand,
  seedReadyClockWorld,
  settingsRowCount,
  type ReadyClockWorld,
  type ReadyWorldPersonKey,
} from './ready-clock-world';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from './tenant-integration-harness';

jest.setTimeout(120_000);

/**
 * O MUNDO DO PRONTO PELO TEMPO PROVADO CONTRA O POSTGRES (onda B, B5).
 *
 * As suites do nascimento, do confirmar, do vigia e dos canais partem deste
 * mundo. Se ele mentir (a faixa nao for 40-60, o Caixa da Tela de Tudo marcar
 * pronto, a conexao nao ser dona do pedido, a limpeza deixar sobra), cada uma
 * delas falha longe da causa. Aqui ele e conferido pelos leitores DE VERDADE:
 * `readyClockConfigOf`, `UsersService.findAuthUserById` (o que o guarda le),
 * `resolveAuthority`, `loadListConsumerCancellations` e
 * `deriveCommandIdempotencyKey`.
 */
describe('o mundo do pronto pelo tempo (integracao)', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let world: ReadyClockWorld;
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = await createReadyClockTenant(harness, prisma);
    world = await tenantFixture.runInTenant(() =>
      seedReadyClockWorld(prisma, tenantId),
    );
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      purgeReadyClockWorld(prisma, tenantId),
    );
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  ti(
    'a filial principal guarda a faixa 40-60 e o resto no padrao; a outra nasce sem linha',
    async () => {
      const row = await prisma.branchSettings.findFirst({
        where: { tenantId, branchId: world.main.branchId },
      });
      expect(row).toMatchObject({
        publicStorePrepMinutesMin: READY_WORLD_BAND.min,
        publicStorePrepMinutesMax: READY_WORLD_BAND.max,
        lateOrderThresholdMinutes: 20,
        publicDeliveryExtraMinutes: 15,
        readyAuthority: 'KITCHEN_SCREEN',
        readyClockCounter: false,
        readyOverdueAlert: 'AT_DEADLINE',
        enableOperationalAlerts: true,
      });
      expect(world.main.hasSettingsRow).toBe(true);
      expect(readyClockConfigOf(row)).toEqual(world.main.clock);
      expect(world.main.clock).toMatchObject({ prepMin: 40, prepMax: 60 });
      // A faixa da principal e diferente do padrao: e isso que faz um relogio
      // que lesse o padrao no lugar da linha reprovar.
      expect(world.main.clock.prepMin).not.toBe(READY_CLOCK_DEFAULTS.prepMin);

      expect(await settingsRowCount(prisma, world, 'bare')).toBe(0);
      expect(world.bare.hasSettingsRow).toBe(false);
      expect(world.bare.clock).toEqual(READY_CLOCK_DEFAULTS);
    },
  );

  ti(
    'cada pessoa sai do leitor do guarda com as chaves do proprio cargo',
    async () => {
      const users = new UsersService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        harness.tenantContext,
      );
      for (const branchKey of ['main', 'bare'] as const) {
        for (const key of READY_WORLD_PERSON_KEYS) {
          const person = world[branchKey].people[key];
          const auth = await users.findAuthUserById(person.userId);
          expect({
            key,
            branchId: auth?.branchId,
            roles: auth?.roles,
            permissions: [...(auth?.permissions ?? [])].sort(),
          }).toEqual({
            key,
            branchId: world[branchKey].branchId,
            roles: [person.roleKey],
            permissions: [...person.permissions].sort(),
          });
        }
      }

      // A matriz que o guarda do pronto, a cobranca por praca e a Tela de Tudo
      // leem: ver pedidos, pronto da cozinha, pronto do bar, avisar o parceiro.
      const can = (key: ReadyWorldPersonKey, permission: string) =>
        world.main.people[key].permissions.includes(permission);
      expect(
        READY_WORLD_PERSON_KEYS.map((key) => [
          key,
          can(key, 'order.view'),
          can(key, 'kitchen.item.ready'),
          can(key, 'bar.item.ready'),
          can(key, 'order.notify_ready'),
        ]),
      ).toEqual([
        ['gerente', true, true, true, true],
        ['cozinha', true, true, false, true],
        ['bar', true, false, true, true],
        ['garcom', true, false, false, true],
        ['caixa', false, false, false, false],
        ['caixaTudo', true, false, false, false],
      ]);

      // Cargo sob medida (C19): a Cozinha sem o aviso ao parceiro.
      const semAviso = await addPerson(prisma, world, {
        key: 'cozinhaSemAviso',
        name: 'Cozinha sem aviso do teste',
        roleKey: 'cozinha-sem-aviso',
        roleName: 'Cozinha sem aviso',
        permissions: world.main.people.cozinha.permissions.filter(
          (permission) => permission !== 'order.notify_ready',
        ),
      });
      const auth = await users.findAuthUserById(semAviso.userId);
      expect(auth?.permissions).toContain('kitchen.item.ready');
      expect(auth?.permissions).not.toContain('order.notify_ready');
    },
  );

  ti(
    'as conexoes falsas do iFood e da 99Food estao vivas e sao donas do pedido',
    async () => {
      const cases = [
        { connection: world.ifood, provider: 'ifood' },
        { connection: world.ninetyNine, provider: NINETYNINE_FOOD_PROVIDER },
      ];
      for (const { connection, provider } of cases) {
        const row = await prisma.integrationConnection.findFirst({
          where: {
            tenantId,
            branchId: world.main.branchId,
            id: connection.connectionId,
          },
          select: {
            provider: true,
            status: true,
            externalAccountRef: true,
            config: true,
          },
        });
        expect(row).toMatchObject({
          provider,
          status: 'ACTIVE',
          externalAccountRef: connection.merchantRef,
        });
        const config = row?.config as Record<string, unknown> | null;
        expect(config?.merchantId).toBe(connection.merchantRef);

        const policy = await prisma.integrationAuthorityPolicy.findFirst({
          where: {
            tenantId,
            branchId: world.main.branchId,
            connectionId: connection.connectionId,
            entityType: 'ORDER',
          },
        });
        if (!policy) throw new Error(`sem matriz de autoridade: ${provider}`);
        expect(resolveAuthority(policy)).toMatchObject({
          mayMaterializeOrder: true,
          mayCreateKitchenTickets: true,
          mayApplyStockEffects: true,
          mayCommandProvider: true,
        });
      }
      expect(world.ifood.merchantRef).not.toBe(world.ninetyNine.merchantRef);
    },
  );

  ti(
    'o pedido semeado traz o relogio, o vinculo e o pedido de cancelamento do cliente como o codigo os le',
    async () => {
      const startedAt = new Date(Date.now() - 10 * 60_000);
      const order = await seedOrder(prisma, world, {
        channel: 'TAKEAWAY',
        tickets: [
          {
            station: 'kitchen',
            startedAt,
            clock: bandClock(world.main, startedAt),
            items: [{ product: 'prato' }],
          },
          {
            station: 'bar',
            startedAt,
            clock: clockFrom(startedAt, 7, 7),
            items: [{ product: 'bebida', quantity: 2 }],
          },
        ],
        link: {
          partner: 'IFOOD',
          logisticsEvents: [consumerCancellationRequested(new Date())],
        },
      });

      const tickets = await readTickets(prisma, scopeOf(world), order.orderId);
      const byStation = new Map(
        tickets.map((ticket) => [ticket.kitchenStation.type, ticket] as const),
      );
      expect(tickets).toHaveLength(2);
      expect(byStation.get('KITCHEN')).toMatchObject({
        status: 'IN_PREPARATION',
        readyDueAt: new Date(startedAt.getTime() + 40 * 60_000),
        readyDeadlineAt: new Date(startedAt.getTime() + 60 * 60_000),
        readyHow: null,
        readyById: null,
        readySnoozedAt: null,
      });
      expect(byStation.get('BAR')).toMatchObject({
        readyDueAt: new Date(startedAt.getTime() + 7 * 60_000),
        readyDeadlineAt: new Date(startedAt.getTime() + 7 * 60_000),
      });
      expect(
        await prisma.kitchenTicketItem.count({
          where: { kitchenTicket: { tenantId, orderId: order.orderId } },
        }),
      ).toBe(2);

      const link = order.link;
      if (!link) throw new Error('o pedido de canal nasceu sem vinculo');
      expect(
        await prisma.order.findFirst({
          where: { tenantId, id: order.orderId },
          select: {
            status: true,
            origin: true,
            originRef: true,
            totalCents: true,
          },
        }),
      ).toEqual({
        status: 'IN_PREPARATION',
        origin: 'IFOOD',
        originRef: link.externalId,
        totalCents: 3_200 + 2 * 900,
      });

      // A mesma fonte que a lista e a regra 3 do aviso ao canal leem.
      const open = await loadListConsumerCancellations(prisma, scopeOf(world), [
        order.orderId,
      ]);
      expect(open.get(order.orderId)).toMatchObject({
        state: 'PENDING',
        pending: true,
      });

      // A chave do diario e a do enfileirar de verdade: epoch 0, depois 1.
      const rejected = await seedProviderCommand(prisma, link, {
        type: ProviderCommandType.READY_TO_PICKUP,
        status: ProviderCommandStatus.REJECTED,
      });
      expect(rejected.idempotencyKey).toBe(
        deriveCommandIdempotencyKey({
          connectionId: world.ifood.connectionId,
          merchantRef: world.ifood.merchantRef,
          externalId: link.externalId,
          type: ProviderCommandType.READY_TO_PICKUP,
        }),
      );
      const retry = await seedProviderCommand(prisma, link, {
        type: ProviderCommandType.READY_TO_PICKUP,
        status: ProviderCommandStatus.PENDING,
        attemptEpoch: 1,
      });
      expect(retry.idempotencyKey).not.toBe(rejected.idempotencyKey);
    },
  );

  ti(
    'a limpeza tira tudo do tenant e deixa o catalogo global de permissoes',
    async () => {
      const table = await seedOpenTable(prisma, world);
      await seedOrder(prisma, world, {
        channel: 'DINE_IN',
        tableSessionId: table.tableSessionId,
        tickets: [{ station: 'kitchen', items: [{ product: 'prato' }] }],
      });
      const delivery = await seedOrder(prisma, world, {
        channel: 'DELIVERY',
        tickets: [
          {
            station: 'kitchen',
            clock: bandClock(world.main, new Date()),
            items: [{ product: 'prato' }],
          },
        ],
        link: { partner: 'NINETYNINE_FOOD' },
      });
      if (!delivery.link)
        throw new Error('o pedido da 99Food nasceu sem vinculo');
      await seedProviderCommand(prisma, delivery.link, {
        type: ProviderCommandType.REQUEST_CANCELLATION,
        status: ProviderCommandStatus.PENDING,
      });

      await purgeReadyClockWorld(prisma, tenantId);

      const where = { tenantId };
      expect({
        orders: await prisma.order.count({ where }),
        tickets: await prisma.kitchenTicket.count({ where }),
        sessions: await prisma.tableSession.count({ where }),
        tables: await prisma.restaurantTable.count({ where }),
        links: await prisma.channelOrderLink.count({ where }),
        commands: await prisma.providerCommandJournal.count({ where }),
        connections: await prisma.integrationConnection.count({ where }),
        users: await prisma.user.count({ where }),
        roles: await prisma.role.count({ where }),
        settings: await prisma.branchSettings.count({ where }),
        branches: await prisma.branch.count({ where }),
        tenants: await prisma.tenant.count({ where: { id: tenantId } }),
      }).toEqual({
        orders: 0,
        tickets: 0,
        sessions: 0,
        tables: 0,
        links: 0,
        commands: 0,
        connections: 0,
        users: 0,
        roles: 0,
        settings: 0,
        branches: 0,
        tenants: 0,
      });
      expect(
        await prisma.permission.count({
          where: { key: { in: ['order.view', 'kitchen.item.ready'] } },
        }),
      ).toBe(2);
    },
  );
});
