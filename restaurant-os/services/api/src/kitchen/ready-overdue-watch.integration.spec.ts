import { randomUUID } from 'node:crypto';
import {
  AlertSeverity,
  AlertStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderStatus,
  Prisma,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import {
  BackgroundJobLeaseLostError,
  BackgroundJobLeaseService,
} from '../background-jobs/background-job-lease.service';
import { BackgroundJobName } from '../background-jobs/background-jobs.types';
import type { PrismaService } from '../database/prisma.service';
import { ORDER_READY_OVERDUE } from '../operational-alerts/alert.constants';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  addMinutes,
  clockFrom,
  configService,
  createReadyClockTenant,
  purgeReadyClockWorld,
  readTickets,
  scopeOf,
  seedOpenTable,
  seedOrder,
  seedReadyClockWorld,
  settingsRowCount,
  type ReadyClockWorld,
  type ReadyWorldBranchKey,
  type SeedLinkInput,
  type SeededOrder,
} from '../testing/ready-clock-world';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { KitchenService } from './kitchen.service';
import { ReadyOverdueWatchService } from './ready-overdue-watch.service';

jest.setTimeout(120_000);

/**
 * O VIGIA DO PRONTO VENCIDO CONTRA O POSTGRES (pronto pelo tempo, 15/11/2026,
 * S6).
 *
 * O vigia roda aqui COMO O JOB RODA: dentro do escopo de sistema do processor
 * (`background-job-execution`, assunto `kitchen.ready-overdue.scan`). Um
 * assunto fora da lista recusaria o escopo antes da primeira consulta.
 *
 * O que se prova com banco de verdade:
 *  - a FOTO: todas as colunas de `Order`, `KitchenTicket` e `OrderItem` (com
 *    `updatedAt`) iguais depois de dois tiques, e exatamente 1 aviso;
 *  - a eleicao em SQL: a folga da filial, o bar que so governa sem cozinha
 *    viva, a comanda viva sem prazo e o "Nao avisar";
 *  - o nucleo do pronto fecha o aviso NA MESMA transacao, e o vigia nao reabre;
 *  - as duas corridas com o confirmar: pedido travado (SKIP LOCKED) e commit
 *    entre a eleicao e a releitura;
 *  - a filial com UM pedido so: CAN, CON, anulacao e alteracao que leva a
 *    READY fecham o aviso no tique seguinte (pela lista dos avisos abertos);
 *  - lease tomada por outro dono: nada escrito;
 *  - filial sem linha de `BranchSettings`: o aviso nasce no padrao e a linha
 *    continua sem existir.
 *
 * Todas as contas sao do tenant do mundo: a eleicao e global, e outra suite
 * do mesmo banco pode ter deixado pedidos noutros tenants.
 */

const JOB_SCOPE = {
  name: 'background-job-execution',
  owner: 'BackgroundJobProcessor.process',
  reason: `Executar job global allowlisted ${BackgroundJobName.ReadyOverdueScan}`,
  subject: BackgroundJobName.ReadyOverdueScan,
} as const;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function hhmmInBranch(at: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

describe('vigia do pronto vencido (banco real)', () => {
  const harness = new TenantIntegrationHarness();
  let databaseUrl: string;
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let watch: ReadyOverdueWatchService;
  let kitchen: KitchenService;
  let tenantId: string;
  let world: ReadyClockWorld;
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  /** Como o job roda: o escopo de sistema do processor, assunto do vigia. */
  const asJob = <T>(callback: () => T): T =>
    harness.tenantContext.runWithSystemScope(JOB_SCOPE, callback);
  /** A sessao "de fora": segura o pedido ou rouba a lease. */
  const fixtureScope = <T>(callback: () => T): T =>
    harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Segurar o pedido e tomar a lease na prova do vigia',
      },
      callback,
    );

  beforeAll(async () => {
    const url = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !url ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    databaseUrl = url;
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    // O emissor e um duble: aqui se prova o que ficou GRAVADO.
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const audit = new AuditLogService(prisma);
    const settings = new SettingsService(prisma, audit, realtime);
    const alerts = new OperationalAlertsService(
      prisma,
      audit,
      realtime,
      settings,
    );
    watch = new ReadyOverdueWatchService(prisma, alerts);
    kitchen = new KitchenService(prisma, audit, realtime, {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
      auditConsumption: jest.fn(),
    } as never);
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
    await Promise.all(
      [prisma, prismaControl]
        .filter((client): client is PrismaService => Boolean(client))
        .map((client) => client.onModuleDestroy()),
    );
  });

  /**
   * Um pedido de retirada com a comanda da cozinha viva e o relogio da faixa
   * 40-60 contado de 70 min atras: o prazo venceu ha 10 min.
   */
  function seedOverdue(
    input: { branch?: ReadyWorldBranchKey; link?: SeedLinkInput } = {},
  ): Promise<SeededOrder> {
    const now = new Date();
    const startedAt = addMinutes(now, -70);
    return seedOrder(prisma, world, {
      branch: input.branch ?? 'main',
      channel: OrderChannel.TAKEAWAY,
      now,
      createdAt: startedAt,
      tickets: [
        {
          station: 'kitchen',
          items: [{ product: 'prato' }],
          startedAt,
          clock: clockFrom(startedAt, 40, 60),
        },
      ],
      ...(input.link ? { link: input.link } : {}),
    });
  }

  function activeAlerts() {
    return prisma.operationalAlert.findMany({
      where: {
        tenantId,
        type: ORDER_READY_OVERDUE,
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async function productionPhoto() {
    return {
      orders: await prisma.order.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      tickets: await prisma.kitchenTicket.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      items: await prisma.orderItem.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
    };
  }

  /** O confirmar como o nucleo do pronto o grava (comanda, itens, pedido e aviso). */
  function confirmReady(order: SeededOrder) {
    const user = world.main.people.cozinha.payload;
    return prisma.$transaction(async (tx) => {
      const live = await kitchen.liveReadyTicketsWithin(
        tx,
        user,
        order.orderId,
      );
      const result = await kitchen.readyTicketsWithin(tx, user, {
        tickets: live,
        howOf: () => 'TIME_CONFIRMED',
        now: new Date(),
      });
      const seenInside = await tx.operationalAlert.findMany({
        where: {
          tenantId,
          branchId: order.branchId,
          type: ORDER_READY_OVERDUE,
          entityId: order.orderId,
        },
        select: { status: true },
      });
      return { result, seenInside };
    });
  }

  ti(
    'foto: dois tiques nao mudam nenhuma coluna de pedido, comanda ou item, e abrem exatamente 1 aviso',
    async () => {
      const vencido = await seedOverdue();
      const now = new Date();
      // Ainda no prazo (entrou ha 5 min).
      await seedOrder(prisma, world, {
        channel: OrderChannel.DELIVERY,
        now,
        tickets: [
          {
            station: 'kitchen',
            items: [{ product: 'prato' }],
            startedAt: addMinutes(now, -5),
            clock: clockFrom(addMinutes(now, -5), 40, 60),
          },
        ],
      });
      // Mesa: fora do relogio, por mais velha que seja.
      const mesa = await seedOpenTable(prisma, world);
      await seedOrder(prisma, world, {
        channel: OrderChannel.DINE_IN,
        tableSessionId: mesa.tableSessionId,
        now,
        tickets: [
          {
            station: 'kitchen',
            items: [{ product: 'prato' }],
            startedAt: addMinutes(now, -120),
            clock: null,
          },
        ],
      });
      // Ja pronto, com o prazo vencido: nada a avisar.
      await seedOrder(prisma, world, {
        channel: OrderChannel.TAKEAWAY,
        now,
        tickets: [
          {
            station: 'kitchen',
            status: KitchenTicketStatus.READY,
            items: [{ product: 'prato' }],
            startedAt: addMinutes(now, -120),
            clock: clockFrom(addMinutes(now, -120), 40, 60),
            readyHow: 'KITCHEN',
          },
        ],
      });

      const before = await productionPhoto();
      const first = await asJob(() => watch.scan(new Date()));
      await asJob(() => watch.scan(new Date()));
      const after = await productionPhoto();

      expect(after).toEqual(before);
      expect(first.raised).toBeGreaterThanOrEqual(1);
      const avisos = await activeAlerts();
      expect(avisos).toHaveLength(1);
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        vencido.orderId,
      );
      const deadlineAt = ticket.readyDeadlineAt;
      if (!deadlineAt) throw new Error('a comanda semeada perdeu o prazo');
      expect(avisos[0]).toMatchObject({
        branchId: world.main.branchId,
        entity: 'Order',
        entityId: vencido.orderId,
        severity: AlertSeverity.WARNING,
        status: AlertStatus.OPEN,
        title: 'Passou do prazo sem confirmar o pronto',
        message: `Cliente do teste · Painel Retirada · prazo era ${hhmmInBranch(deadlineAt)}`,
      });
      expect(avisos[0].metadata).toMatchObject({
        orderId: vencido.orderId,
        deadlineAt: deadlineAt.toISOString(),
        authority: 'KITCHEN_SCREEN',
        origin: 'INTERNAL',
        channel: 'TAKEAWAY',
        module: 'KITCHEN',
      });
    },
  );

  ti(
    'a eleicao em SQL: a folga da filial, o bar so sem cozinha viva e a comanda viva sem prazo',
    async () => {
      await prisma.branchSettings.updateMany({
        where: { tenantId, branchId: world.main.branchId },
        data: { readyOverdueAlert: 'AFTER_10' },
      });
      const now = new Date();
      const seed = (
        tickets: Array<{
          station: 'kitchen' | 'bar';
          startedMinutesAgo: number;
          clock: boolean;
        }>,
      ) =>
        seedOrder(prisma, world, {
          channel: OrderChannel.TAKEAWAY,
          now,
          tickets: tickets.map((ticket) => {
            const startedAt = addMinutes(now, -ticket.startedMinutesAgo);
            return {
              station: ticket.station,
              items: [
                {
                  product:
                    ticket.station === 'bar'
                      ? ('bebida' as const)
                      : ('prato' as const),
                },
              ],
              startedAt,
              clock: ticket.clock ? clockFrom(startedAt, 40, 60) : null,
            };
          }),
        });
      // Prazo vencido ha 5 min, folga de 10: ainda nao.
      const dentroDaFolga = await seed([
        { station: 'kitchen', startedMinutesAgo: 65, clock: true },
      ]);
      // Prazo vencido ha 12 min: passou da folga.
      const passou = await seed([
        { station: 'kitchen', startedMinutesAgo: 72, clock: true },
      ]);
      // Bar vencido, cozinha no prazo: a cozinha governa.
      const barComCozinha = await seed([
        { station: 'kitchen', startedMinutesAgo: 10, clock: true },
        { station: 'bar', startedMinutesAgo: 90, clock: true },
      ]);
      // Bar sozinho e vencido: o bar governa.
      const soBar = await seed([
        { station: 'bar', startedMinutesAgo: 90, clock: true },
      ]);
      // Comanda viva sem prazo junto: o pedido sai do relogio.
      const semPrazoJunto = await seed([
        { station: 'kitchen', startedMinutesAgo: 90, clock: true },
        { station: 'bar', startedMinutesAgo: 90, clock: false },
      ]);

      const plan = await asJob(() => watch.collect(new Date()));
      const elected = new Set(
        plan.elected
          .filter((row) => row.tenantId === tenantId)
          .map((row) => row.orderId),
      );

      expect(elected.has(passou.orderId)).toBe(true);
      expect(elected.has(soBar.orderId)).toBe(true);
      expect(elected.has(dentroDaFolga.orderId)).toBe(false);
      expect(elected.has(barComCozinha.orderId)).toBe(false);
      expect(elected.has(semPrazoJunto.orderId)).toBe(false);

      await asJob(() => watch.settle(plan, new Date()));
      expect(
        (await activeAlerts()).map((alert) => alert.entityId).sort(),
      ).toEqual([passou.orderId, soBar.orderId].sort());
    },
  );

  ti(
    'o nucleo do pronto fecha o aviso na mesma transacao, e o vigia nao reabre',
    async () => {
      const vencido = await seedOverdue();
      await asJob(() => watch.scan(new Date()));
      expect(await activeAlerts()).toHaveLength(1);

      const { result, seenInside } = await confirmReady(vencido);

      expect(result.resolvedOverdueOrderIds).toEqual([vencido.orderId]);
      expect(seenInside).toEqual([{ status: AlertStatus.RESOLVED }]);
      await asJob(() => watch.scan(new Date()));
      expect(await activeAlerts()).toHaveLength(0);
      const [ticket] = await readTickets(
        prisma,
        scopeOf(world),
        vencido.orderId,
      );
      expect(ticket).toMatchObject({
        status: KitchenTicketStatus.READY,
        readyHow: 'TIME_CONFIRMED',
      });
    },
  );

  ti(
    'corrida: com o pedido travado por quem grava, o vigia pula (SKIP LOCKED) e nao cria aviso',
    async () => {
      const vencido = await seedOverdue();
      const locked = deferred<void>();
      const release = deferred<void>();
      const holder = fixtureScope(() =>
        prismaControl.$transaction(
          async (tx) => {
            await tx.$queryRaw(Prisma.sql`
              SELECT "id" FROM "Order"
              WHERE "id" = ${vencido.orderId}
                AND "tenantId" = ${tenantId}
                AND "branchId" = ${world.main.branchId}
              FOR UPDATE
            `);
            locked.resolve();
            await release.promise;
          },
          { maxWait: 10_000, timeout: 60_000 },
        ),
      );
      try {
        await locked.promise;
        const result = await asJob(() => watch.scan(new Date()));
        expect(result.skippedLocked).toBeGreaterThanOrEqual(1);
        expect(await activeAlerts()).toHaveLength(0);
      } finally {
        release.resolve();
        await holder;
      }

      // Solto o pedido, o tique seguinte avisa.
      await asJob(() => watch.scan(new Date()));
      expect(await activeAlerts()).toHaveLength(1);
    },
  );

  ti(
    'corrida: o confirmar que comita entre a eleicao e a releitura nao deixa aviso nascer',
    async () => {
      const vencido = await seedOverdue();
      const plan = await asJob(() => watch.collect(new Date()));
      expect(plan.elected.map((row) => row.orderId)).toContain(vencido.orderId);

      await confirmReady(vencido);
      await asJob(() => watch.settle(plan, new Date()));

      expect(await activeAlerts()).toHaveLength(0);
    },
  );

  const endings: Array<{
    label: string;
    finish: (order: SeededOrder) => Promise<unknown>;
  }> = [
    {
      label: 'CAN do parceiro',
      finish: (order) =>
        prisma.channelOrderLink.updateMany({
          where: { tenantId, orderId: order.orderId },
          data: { externalStatus: 'CAN' },
        }),
    },
    {
      label: 'CON do parceiro',
      finish: (order) =>
        prisma.channelOrderLink.updateMany({
          where: { tenantId, orderId: order.orderId },
          data: { externalStatus: 'CON' },
        }),
    },
    {
      label: 'anulacao',
      finish: async (order) => {
        await prisma.kitchenTicket.updateMany({
          where: { tenantId, orderId: order.orderId },
          data: {
            status: KitchenTicketStatus.CANCELLED,
            cancelledAt: new Date(),
          },
        });
        await prisma.order.updateMany({
          where: { tenantId, id: order.orderId },
          data: { status: OrderStatus.CANCELLED },
        });
      },
    },
    {
      label: 'alteracao que leva o pedido a READY',
      finish: async (order) => {
        // A remocao do que faltava: a comanda antiga cai por vazia e o
        // pedido fica pronto (`order-amend.service.ts`, `nextStatus`).
        await prisma.kitchenTicket.updateMany({
          where: { tenantId, orderId: order.orderId },
          data: {
            status: KitchenTicketStatus.CANCELLED,
            cancelledAt: new Date(),
          },
        });
        await prisma.order.updateMany({
          where: { tenantId, id: order.orderId },
          data: { status: OrderStatus.READY },
        });
      },
    },
  ];

  for (const ending of endings) {
    ti(
      `filial com UM pedido so: ${ending.label} fecha o aviso no tique seguinte`,
      async () => {
        const vencido = await seedOverdue({ link: { partner: 'IFOOD' } });
        await asJob(() => watch.scan(new Date()));
        const [aberto] = await activeAlerts();
        expect(aberto?.entityId).toBe(vencido.orderId);

        await ending.finish(vencido);
        // A eleicao ja nao traz o pedido: e a lista dos avisos abertos que o
        // leva de volta a releitura.
        const plan = await asJob(() => watch.collect(new Date()));
        expect(
          plan.elected.some((row) => row.orderId === vencido.orderId),
        ).toBe(false);
        await asJob(() => watch.settle(plan, new Date()));

        expect(await activeAlerts()).toHaveLength(0);
        const fechado = await prisma.operationalAlert.findFirst({
          where: { tenantId, id: aberto.id },
        });
        expect(fechado).toMatchObject({
          status: AlertStatus.RESOLVED,
          autoResolved: true,
        });
      },
    );
  }

  ti(
    '"Nao avisar" na linha da filial: a eleicao nao traz o pedido e o aviso aberto fecha',
    async () => {
      const vencido = await seedOverdue();
      await asJob(() => watch.scan(new Date()));
      expect(await activeAlerts()).toHaveLength(1);

      await prisma.branchSettings.updateMany({
        where: { tenantId, branchId: world.main.branchId },
        data: { readyOverdueAlert: 'OFF' },
      });
      const plan = await asJob(() => watch.collect(new Date()));
      expect(plan.elected.some((row) => row.orderId === vencido.orderId)).toBe(
        false,
      );
      await asJob(() => watch.settle(plan, new Date()));

      expect(await activeAlerts()).toHaveLength(0);
    },
  );

  ti(
    'lease tomada por outro dono no meio do tique: nada e escrito',
    async () => {
      await seedOverdue();
      const leaseName = `${BackgroundJobName.ReadyOverdueScan}:prova-${randomUUID()}`;
      const lease = new BackgroundJobLeaseService(
        prisma,
        configService(databaseUrl),
        harness.tenantContext,
      );
      try {
        await expect(
          asJob(() =>
            lease.runExclusive(leaseName, async (execution) => {
              // Outra replica recuperou a lease: dono e cerca novos.
              await fixtureScope(() =>
                prismaControl.$executeRaw(Prisma.sql`
                  UPDATE "BackgroundJobLease"
                  SET "ownerToken" = ${randomUUID()}, "fence" = "fence" + 1
                  WHERE "name" = ${leaseName}
                `),
              );
              return watch.scan(new Date(), execution);
            }),
          ),
        ).rejects.toBeInstanceOf(BackgroundJobLeaseLostError);
      } finally {
        await fixtureScope(() =>
          prismaControl.$executeRaw(Prisma.sql`
            DELETE FROM "BackgroundJobLease" WHERE "name" = ${leaseName}
          `),
        );
      }

      expect(
        await prisma.operationalAlert.count({
          where: { tenantId, type: ORDER_READY_OVERDUE },
        }),
      ).toBe(0);
    },
  );

  ti(
    'filial sem linha de BranchSettings: o aviso nasce no padrao (no fim do prazo) e a linha continua sem existir',
    async () => {
      const vencido = await seedOverdue({ branch: 'bare' });

      await asJob(() => watch.scan(new Date()));

      const avisos = await activeAlerts();
      expect(avisos).toHaveLength(1);
      expect(avisos[0]).toMatchObject({
        branchId: world.bare.branchId,
        entityId: vencido.orderId,
        severity: AlertSeverity.WARNING,
      });
      expect(await settingsRowCount(prisma, world, 'bare')).toBe(0);
    },
  );
});
