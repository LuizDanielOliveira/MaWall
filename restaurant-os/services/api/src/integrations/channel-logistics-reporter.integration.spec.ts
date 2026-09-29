import { randomUUID } from 'node:crypto';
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
import { BackgroundJobWatermarkService } from '../background-jobs/background-job-watermark.service';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import {
  ChannelLogisticsReporterService,
  LOGISTICS_REPORTER_WATERMARK,
} from './channel-logistics-reporter.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

jest.setTimeout(180_000);

/**
 * A LOGISTICA REVERSA CONTRA O POSTGRES DE VERDADE.
 *
 * O spec unitario prova a decisao e o protocolo com dubles; o que so o banco
 * prova e onde esta varredura ja quebrou ou quebraria: a paginacao por
 * (`updatedAt`, `id`) com comparacao por linha e binds de data, o `COALESCE`
 * com `DeliveryRun.returnedAt` pela chave composta, o checkpoint durado na
 * mesma tabela que o `BackgroundJobWatermarkService` administra (com o prefixo
 * `scheduler:` que ele impoe), e o upsert do diario que nao reabre uma linha
 * `ABANDONED` real.
 *
 * O checkpoint e UMA linha global (`scheduler:channel-logistics-reporter`), e
 * o banco descartavel e partilhado com a suite inteira: cada caso a apaga
 * antes de comecar e as asserts filtram pela PROPRIA conexao, porque a
 * varredura e cross-tenant por natureza e pode ler entregas de outras fixtures.
 */
describe('channel logistics reporter (database)', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let service: ChannelLogisticsReporterService;
  let watermarks: BackgroundJobWatermarkService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let courierId: string;
  let merchantRef: string;

  /** Fixture e asserts entram no tenant, como qualquer leitura da loja. */
  const noTenant = <T>(callback: () => T) =>
    fixture.runInTenant(tenantId, callback);
  /**
   * A VARREDURA, NAO. Ela le entregas de TODOS os tenants em SQL cru — em
   * producao roda dentro do escopo de sistema do `BackgroundJobProcessor`
   * (`processPending` do integration-sync). Chama-la de dentro de um tenant
   * seria provar outra coisa: o guard recusaria o SQL cru, e com razao.
   */
  const noSistema = <T>(callback: () => T) =>
    fixture.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Rodar a logistica reversa como o scheduler a roda',
      },
      callback,
    );

  const WATERMARK_ROW = `scheduler:${LOGISTICS_REPORTER_WATERMARK}`;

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
    watermarks = new BackgroundJobWatermarkService(
      prisma,
      fixture.tenantContext,
    );
    service = new ChannelLogisticsReporterService(prisma, watermarks);
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    courierId = randomUUID();
    merchantRef = `merchant-${randomUUID().slice(0, 8)}`;

    // O checkpoint e global: um caso nao pode herdar o de outro.
    await noSistema(() =>
      prisma.backgroundJobWatermark.deleteMany({
        where: { name: WATERMARK_ROW },
      }),
    );

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Logistica reversa',
        slug: `logistica-${randomUUID()}`,
      },
    });
    await noTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          publicId: randomUUID(),
          provider: 'ifood',
          displayName: 'iFood da fixture',
          mode: IntegrationMode.READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          externalAccountRef: merchantRef,
        },
      });
      await prisma.courier.create({
        data: {
          id: courierId,
          tenantId,
          branchId,
          name: 'Joana da moto',
          phone: '11988880000',
          vehicle: 'MOTO',
        },
      });
    });
  });

  type Stamps = {
    assignedAt?: Date | null;
    dispatchedAt?: Date | null;
    arrivedAt?: Date | null;
    returnedAt?: Date | null;
    updatedAt: Date;
    courierId?: string | null;
    runId?: string | null;
    /** Sem vinculo de canal: a entrega existe, mas nao e de parceiro. */
    linked?: boolean;
  };

  /**
   * UMA entrega propria de canal: pedido + vinculo (`deliveredBy: MERCHANT`)
   * + `DeliveryOrder` com os carimbos pedidos. `updatedAt` e gravado
   * explicitamente porque e o cursor da varredura e o caso precisa controlar
   * onde a linha cai.
   */
  async function seedDelivery(externalId: string, stamps: Stamps) {
    const orderId = randomUUID();
    const deliveryId = randomUUID();
    await noTenant(async () => {
      await prisma.order.create({
        data: {
          id: orderId,
          tenantId,
          branchId,
          channel: OrderChannel.DELIVERY,
          origin: OrderOrigin.IFOOD,
          originRef: externalId,
          status: OrderStatus.SENT,
          createdBy: 'fixture',
        },
      });
      if (stamps.linked !== false) {
        await prisma.channelOrderLink.create({
          data: {
            tenantId,
            branchId,
            connectionId,
            merchantRef,
            externalId,
            orderId,
            externalStatus: 'CONFIRMED',
            authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
            sourceChecksum: 'checksum-da-fixture',
            deliveredBy: 'MERCHANT',
          },
        });
      }
      await prisma.deliveryOrder.create({
        data: {
          id: deliveryId,
          tenantId,
          branchId,
          orderId,
          code: `#D-${externalId.slice(-6)}`,
          customerName: 'Cliente',
          addressLine: 'Rua Um, 100',
          latitude: -23.55,
          longitude: -46.63,
          status: stamps.dispatchedAt
            ? DeliveryStatus.DISPATCHED
            : stamps.assignedAt
              ? DeliveryStatus.ASSIGNED
              : DeliveryStatus.PENDING,
          courierId:
            stamps.courierId === undefined ? courierId : stamps.courierId,
          runId: stamps.runId ?? null,
          assignedAt: stamps.assignedAt ?? null,
          dispatchedAt: stamps.dispatchedAt ?? null,
          arrivedAt: stamps.arrivedAt ?? null,
          returnedAt: stamps.returnedAt ?? null,
          updatedAt: stamps.updatedAt,
        },
      });
    });
    return { orderId, deliveryId };
  }

  function keyFor(externalId: string, type: ProviderCommandType) {
    return deriveCommandIdempotencyKey({
      connectionId,
      merchantRef,
      externalId,
      type,
    });
  }

  /** Os comandos DESTA conexao, na ordem de criacao. */
  function journalOf(externalId?: string) {
    return noTenant(() =>
      prisma.providerCommandJournal.findMany({
        where: {
          tenantId,
          connectionId,
          ...(externalId ? { externalId } : {}),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          externalId: true,
          type: true,
          status: true,
          idempotencyKey: true,
          createdAt: true,
          abandonReason: true,
        },
      }),
    );
  }

  function watermarkRow() {
    return noSistema(() =>
      prisma.backgroundJobWatermark.findUnique({
        where: { name: WATERMARK_ROW },
      }),
    );
  }

  const minutesAgo = (now: Date, minutes: number) =>
    new Date(now.getTime() - minutes * 60_000);

  const ESCADA = [
    ProviderCommandType.REPORT_DRIVER_ASSIGNED,
    ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
    ProviderCommandType.REPORT_DISPATCHED,
    ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
  ];

  it('C10: 300 entregas pendentes — nenhuma perdida, nenhuma repetida, escada por pedido, em paginas de 200', async () => {
    const now = new Date();
    const base = minutesAgo(now, 60);
    // 100 so atribuidas (2 degraus), 100 despachadas (3), 100 chegadas (4):
    // 900 comandos, com `updatedAt` crescendo um segundo por linha para a
    // paginacao ter o que ordenar.
    const externalIds: string[] = [];
    for (let index = 0; index < 300; index += 1) {
      const at = new Date(base.getTime() + index * 1_000);
      const externalId = `c10-${String(index).padStart(3, '0')}`;
      externalIds.push(externalId);
      await seedDelivery(externalId, {
        assignedAt: at,
        dispatchedAt: index >= 100 ? at : null,
        arrivedAt: index >= 200 ? at : null,
        updatedAt: at,
      });
    }

    const sweep = await noSistema(() => service.reportRecentTransitions(now));

    // Pelo menos duas paginas: 200 cheias e o resto. (Outras fixtures do
    // banco partilhado podem acrescentar linhas, nunca tirar.)
    expect(sweep.pages).toBeGreaterThanOrEqual(2);
    expect(sweep.scanned).toBeGreaterThanOrEqual(300);
    expect(sweep.drained).toBe(true);

    const journal = await journalOf();
    expect(journal).toHaveLength(200 + 300 + 400);
    expect(new Set(journal.map((row) => row.idempotencyKey)).size).toBe(900);
    expect(journal.every((row) => row.status === 'PENDING')).toBe(true);

    // A escada de CADA pedido, na ordem em que o drain a lera (createdAt).
    const porPedido = new Map<string, typeof journal>();
    for (const row of journal) {
      const lista = porPedido.get(row.externalId) ?? [];
      lista.push(row);
      porPedido.set(row.externalId, lista);
    }
    expect(porPedido.size).toBe(300);
    for (const [externalId, rows] of porPedido) {
      const index = Number(externalId.slice(4));
      const esperado = ESCADA.slice(0, index >= 200 ? 4 : index >= 100 ? 3 : 2);
      expect(rows.map((row) => row.type)).toEqual(esperado);
      for (let step = 1; step < rows.length; step += 1) {
        expect(rows[step].createdAt.getTime()).toBeGreaterThanOrEqual(
          rows[step - 1].createdAt.getTime(),
        );
      }
    }

    // O checkpoint foi durado na linha que o servico de watermark administra,
    // com o prefixo dele, e alcancou (pelo menos) a ultima entrega daqui.
    const watermark = await watermarkRow();
    expect(watermark?.lastCompletedAt?.getTime()).toBeGreaterThanOrEqual(
      base.getTime() + 299 * 1_000,
    );
    expect(sweep.checkpoint?.getTime()).toBe(
      watermark?.lastCompletedAt?.getTime(),
    );

    // Segunda passada sem nada novo: nenhum comando a mais, nenhum repetido.
    const segunda = await noSistema(() => service.reportRecentTransitions(now));
    expect(segunda.enqueued).toBe(0);
    expect(await journalOf()).toHaveLength(900);
  });

  it('C09: transicoes de um intervalo de 40 minutos sem varredura sao recuperadas a partir do checkpoint', async () => {
    const now = new Date();
    const checkpoint = minutesAgo(now, 40);
    // O checkpoint de 40 minutos atras, escrito pelo protocolo real.
    await expect(
      watermarks.claim(LOGISTICS_REPORTER_WATERMARK, checkpoint),
    ).resolves.toBe(true);
    await watermarks.complete(LOGISTICS_REPORTER_WATERMARK, checkpoint);

    // Antes do checkpoint: ja reportada na epoca. Nao pode voltar.
    await seedDelivery('c09-antiga', {
      assignedAt: minutesAgo(now, 50),
      updatedAt: minutesAgo(now, 50),
    });
    await noTenant(() =>
      prisma.providerCommandJournal.createMany({
        data: [
          ProviderCommandType.REPORT_DRIVER_ASSIGNED,
          ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
        ].map((type) => ({
          tenantId,
          branchId,
          connectionId,
          merchantRef,
          externalId: 'c09-antiga',
          type,
          idempotencyKey: keyFor('c09-antiga', type),
          status: ProviderCommandStatus.SUCCEEDED,
          requestedBy: 'logistica-reversa',
        })),
      }),
    );
    // Dentro do buraco: o worker estava parado quando aconteceram.
    await seedDelivery('c09-a', {
      assignedAt: minutesAgo(now, 38),
      updatedAt: minutesAgo(now, 38),
    });
    await seedDelivery('c09-b', {
      assignedAt: minutesAgo(now, 39),
      dispatchedAt: minutesAgo(now, 25),
      updatedAt: minutesAgo(now, 25),
    });
    await seedDelivery('c09-c', {
      assignedAt: minutesAgo(now, 39),
      dispatchedAt: minutesAgo(now, 30),
      arrivedAt: minutesAgo(now, 3),
      updatedAt: minutesAgo(now, 3),
    });

    const sweep = await noSistema(() =>
      service.reportRecentTransitions(now, { overlapMs: 0 }),
    );

    expect(sweep.expired).toBe(0);
    const journal = await journalOf();
    const novos = journal.filter((row) => row.externalId !== 'c09-antiga');
    expect(novos.map((row) => `${row.externalId}:${row.type}`)).toEqual([
      'c09-a:REPORT_DRIVER_ASSIGNED',
      'c09-a:REPORT_ARRIVED_AT_ORIGIN',
      'c09-b:REPORT_DRIVER_ASSIGNED',
      'c09-b:REPORT_ARRIVED_AT_ORIGIN',
      'c09-b:REPORT_DISPATCHED',
      'c09-c:REPORT_DRIVER_ASSIGNED',
      'c09-c:REPORT_ARRIVED_AT_ORIGIN',
      'c09-c:REPORT_DISPATCHED',
      'c09-c:REPORT_ARRIVED_AT_DESTINATION',
    ]);
    // A antiga continua com as duas linhas SUCCEEDED de antes, e so elas.
    expect(
      journal
        .filter((row) => row.externalId === 'c09-antiga')
        .map((row) => row.status),
    ).toEqual(['SUCCEEDED', 'SUCCEEDED']);

    const watermark = await watermarkRow();
    expect(watermark?.lastCompletedAt?.getTime()).toBeGreaterThanOrEqual(
      minutesAgo(now, 3).getTime(),
    );
  });

  it('C07: reserva com o motoboy na rua so reporta o assign; a corrida RECOLHIDA devolve a base ao assign', async () => {
    const now = new Date();
    // A corrida anterior de Joana: saiu ha 30 min, ninguem registrou a volta.
    await seedDelivery('c07-anterior', {
      assignedAt: minutesAgo(now, 35),
      dispatchedAt: minutesAgo(now, 30),
      updatedAt: minutesAgo(now, 30),
    });
    // Reservada ha 5 min, com ela ainda na rua.
    const reservada = await seedDelivery('c07-reservada', {
      assignedAt: minutesAgo(now, 5),
      updatedAt: minutesAgo(now, 5),
    });

    await noSistema(() => service.reportRecentTransitions(now));
    expect((await journalOf('c07-reservada')).map((row) => row.type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
    ]);

    // Ela saiu com a sacola: a presenca na loja e fato AGORA, e o degrau da
    // origem sai antes do dispatch, com o mesmo carimbo.
    await noTenant(() =>
      prisma.deliveryOrder.update({
        where: { id: reservada.deliveryId, tenantId },
        data: {
          status: DeliveryStatus.DISPATCHED,
          dispatchedAt: minutesAgo(now, 1),
        },
      }),
    );
    await noSistema(() => service.reportRecentTransitions(now));
    const escada = await journalOf('c07-reservada');
    expect(escada.map((row) => row.type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
    ]);
    expect(escada[1].createdAt.getTime()).toBeLessThanOrEqual(
      escada[2].createdAt.getTime(),
    );

    // Outro entregador cuja corrida anterior foi RECOLHIDA: a parada nao tem
    // `returnedAt` proprio, mas a CORRIDA tem (`DeliveryRun.returnedAt`). O
    // `COALESCE` pela chave composta e o que faz o assign valer como presenca.
    const outroCourierId = randomUUID();
    const runId = randomUUID();
    await noTenant(async () => {
      await prisma.courier.create({
        data: {
          id: outroCourierId,
          tenantId,
          branchId,
          name: 'Pedro da bike',
          phone: '11977770000',
          vehicle: 'BIKE',
        },
      });
      await prisma.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId,
          courierId: outroCourierId,
          dispatchedAt: minutesAgo(now, 40),
          returnedAt: minutesAgo(now, 12),
          returnedBy: 'fixture',
          returnSource: 'COLLECT',
        },
      });
    });
    await seedDelivery('c07-recolhida', {
      courierId: outroCourierId,
      runId,
      assignedAt: minutesAgo(now, 45),
      dispatchedAt: minutesAgo(now, 40),
      arrivedAt: minutesAgo(now, 20),
      updatedAt: minutesAgo(now, 60 * 30),
      linked: false,
    });
    // `updatedAt` de AGORA, e nao de 4 min atras: as duas varreduras acima ja
    // duraram um checkpoint no `updatedAt` real do despacho da reservada, e uma
    // linha nova com carimbo anterior ao checkpoint menos a sobreposicao nao
    // seria relida — que e exatamente o contrato. No mundo real o assign novo
    // carimba `updatedAt` no proprio instante da escrita, como aqui.
    await seedDelivery('c07-pedro', {
      courierId: outroCourierId,
      assignedAt: minutesAgo(now, 4),
      updatedAt: new Date(),
    });
    await noSistema(() => service.reportRecentTransitions(now));
    expect((await journalOf('c07-pedro')).map((row) => row.type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
    ]);
  });

  it('comando abandonado por decisao nao reabre — nem quando a linha e relida', async () => {
    const now = new Date();
    await seedDelivery('abandonado', {
      assignedAt: minutesAgo(now, 5),
      updatedAt: minutesAgo(now, 5),
    });
    const motivo = 'Operador desistiu: pedido reatribuido ao parceiro.';
    await noTenant(() =>
      prisma.providerCommandJournal.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          merchantRef,
          externalId: 'abandonado',
          type: ProviderCommandType.REPORT_DRIVER_ASSIGNED,
          idempotencyKey: keyFor(
            'abandonado',
            ProviderCommandType.REPORT_DRIVER_ASSIGNED,
          ),
          status: ProviderCommandStatus.ABANDONED,
          abandonReason: motivo,
          requestedBy: 'operador',
        },
      }),
    );

    await noSistema(() => service.reportRecentTransitions(now));
    // Segunda passada com sobreposicao total: a linha e relida.
    const sweep = await noSistema(() =>
      service.reportRecentTransitions(now, { overlapMs: 60 * 60_000 }),
    );

    const journal = await journalOf('abandonado');
    expect(journal.map((row) => [row.type, row.status])).toEqual([
      [ProviderCommandType.REPORT_DRIVER_ASSIGNED, 'ABANDONED'],
      [ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN, 'PENDING'],
    ]);
    expect(journal[0].abandonReason).toBe(motivo);
    expect(sweep.alreadyJournaled).toBeGreaterThanOrEqual(2);
  });

  it('transicao mais velha que a idade maxima nao vira comando, e a linha ainda assim avanca o checkpoint', async () => {
    const now = new Date();
    // Atribuida ha 25 h, nunca reportada, e tocada agora (a linha e relida
    // porque `updatedAt` e recente). Chegou ha 2 min: isso e novidade.
    await seedDelivery('velha', {
      assignedAt: minutesAgo(now, 25 * 60),
      dispatchedAt: minutesAgo(now, 25 * 60 - 10),
      arrivedAt: minutesAgo(now, 2),
      updatedAt: minutesAgo(now, 2),
    });

    const sweep = await noSistema(() => service.reportRecentTransitions(now));

    expect(sweep.expired).toBe(3);
    expect((await journalOf('velha')).map((row) => row.type)).toEqual([
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]);
    const watermark = await watermarkRow();
    expect(watermark?.lastCompletedAt?.getTime()).toBeGreaterThanOrEqual(
      minutesAgo(now, 2).getTime(),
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
