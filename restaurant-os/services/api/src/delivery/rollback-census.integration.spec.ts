import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { DeliveryStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { runRollbackCensusCli } from './rollback-census.cli';
import { DeliveryV3RollbackCensus } from './rollback-census';

jest.setTimeout(60_000);

const MIN = 60_000;

/**
 * O CENSO ANTES DO ROLLBACK DE CODIGO DA V3 CONTRA O POSTGRES (Entregas V3,
 * incremento 9, V3-MIG04).
 *
 * Filial 1 tem cada estado que so a V3 entende, com os vizinhos que NAO podem
 * contar (a tentativa anterior de uma parada ja reenviada, a parada acertada,
 * a ocorrencia resolvida com a comida de volta, a parada que nunca saiu).
 * Filial 2 e a forma do ensaio `drill-delivery-v3-code-rollback.mjs` — a
 * corrida da V3 em andamento na primeira tentativa, com a historia fechada —
 * e precisa dar zero. Um SEGUNDO tenant tem bloqueios e nao pode entrar. O
 * que se prova: contagens EXATAS por filial e no total, NO_GO nomeando os
 * bloqueios, o relatorio sem dado pessoal, o CLI dentro do escopo do tenant,
 * NADA escrito — e a forma do ensaio sozinha e GO.
 */
describe('delivery:rollback-census (integracao, Entregas V3 V3-MIG04)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };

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
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await harness.createTenant(prisma, {
        data: {
          id,
          name: 'Censo do rollback',
          slug: `rollback-census-${randomUUID()}`,
        },
      });
    }
  });

  afterEach(async () => {
    for (const id of [tenantId, otherTenantId]) {
      // O recibo e so de acrescimo e RESTRICT para a corrida e o tenant: sai
      // primeiro, pelo atalho que so existe no banco descartavel.
      await purgeDeliveryRunReceiptRevisionsForTest(id);
      await harness.runInTenant(id, async () => {
        await prisma.deliveryDoorDeclaration.deleteMany({
          where: { tenantId: id },
        });
        await prisma.deliveryIncidentEntry.deleteMany({
          where: { tenantId: id },
        });
        await prisma.deliveryIncident.deleteMany({ where: { tenantId: id } });
        await prisma.deliveryOrder.deleteMany({ where: { tenantId: id } });
        await prisma.deliveryRunPlanRevision.deleteMany({
          where: { tenantId: id },
        });
        await prisma.deliveryRun.deleteMany({ where: { tenantId: id } });
        await prisma.courier.deleteMany({ where: { tenantId: id } });
        await prisma.tenant.deleteMany({ where: { id } });
      });
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it('conta exato por filial e no total, so do tenant pedido, NO_GO com os bloqueios nomeados, sem PII, no escopo do tenant e sem escrever nada', async () => {
    const seed = await tenantFixture.runInTenant(async () => {
      const b1 = await seedBranch(prisma, tenantId, 'Filial com estados da V3');
      const k1 = await addCourier(prisma, tenantId, b1);
      const r1 = await seedRun(prisma, tenantId, b1, k1, { open: true });
      const stop = (extra: StopSeed) =>
        seedStop(prisma, tenantId, b1, { courierId: k1, runId: r1, ...extra });

      // A COMIDA VOLTANDO: na rua com a tentativa encerrada pela loja.
      await stop({ status: 'DISPATCHED', attemptNo: 1, attemptEnded: true });
      // REENVIADAS ABERTAS: tentativa 2 na rua; tentativa 3 entregue sem
      // retorno. A tentativa 2 entregue E retornada NAO conta.
      const reenviada = await stop({ status: 'DISPATCHED', attemptNo: 2 });
      await stop({ status: 'DELIVERED', attemptNo: 3 });
      await stop({ status: 'DELIVERED', attemptNo: 2, returned: true });
      // DE VOLTA A FILA depois de sair pela V3. A que nunca saiu (tentativa 0)
      // NAO conta.
      await stop({ status: 'ASSIGNED', attemptNo: 1 });
      await stop({ status: 'PENDING', attemptNo: 1 });
      await stop({ status: 'PENDING', attemptNo: 0, runId: null });

      // DECLARACOES que o N-1 nao le, em paradas SEM acerto: duas formas,
      // revisada, nao recebido. As que NAO contam: a de uma forma so na
      // revisao 1, a da tentativa ANTERIOR de uma parada ja na seguinte, e a
      // parcial de uma parada ja acertada.
      const duasFormas = await stop({ status: 'DELIVERED', attemptNo: 1 });
      await declare(prisma, tenantId, b1, duasFormas, 1, 1, {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: 2_000 },
          { method: 'PIX_EXTERNAL', amountCents: 2_000 },
        ],
        receivedCents: 4_000,
        cashAmountCents: 2_000,
      });
      const revisada = await stop({ status: 'DELIVERED', attemptNo: 1 });
      const rev1 = await declare(prisma, tenantId, b1, revisada, 1, 1, CASH);
      await declare(prisma, tenantId, b1, revisada, 1, 2, {
        ...CASH,
        supersedesId: rev1,
      });
      const naoRecebido = await stop({ status: 'DELIVERED', attemptNo: 1 });
      await declare(prisma, tenantId, b1, naoRecebido, 1, 1, {
        outcome: 'NOT_RECEIVED',
        reasonCode: 'CUSTOMER_REFUSED',
        parts: [],
        receivedCents: 0,
        cashAmountCents: 0,
      });
      const legivel = await stop({ status: 'DELIVERED', attemptNo: 1 });
      await declare(prisma, tenantId, b1, legivel, 1, 1, CASH);
      const naSegunda = await stop({
        status: 'DELIVERED',
        attemptNo: 2,
        returned: true,
      });
      await declare(prisma, tenantId, b1, naSegunda, 1, 1, {
        ...CASH,
        outcome: 'PARTIAL',
        receivedCents: 1_000,
        cashAmountCents: 1_000,
        parts: [{ method: 'CASH', amountCents: 1_000 }],
      });
      await declare(prisma, tenantId, b1, naSegunda, 2, 1, CASH);
      const acertada = await stop({
        status: 'DELIVERED',
        attemptNo: 1,
        returned: true,
        settled: true,
      });
      await declare(prisma, tenantId, b1, acertada, 1, 1, {
        ...CASH,
        outcome: 'PARTIAL',
        receivedCents: 1_000,
        cashAmountCents: 1_000,
        parts: [{ method: 'CASH', amountCents: 1_000 }],
      });

      // OCORRENCIAS: aberta, encaminhada e em analise com a comida na moto
      // contam; a resolvida com a comida de volta nao.
      await incident(prisma, tenantId, b1, reenviada, 2, { status: 'OPEN' });
      await incident(prisma, tenantId, b1, reenviada, 2, {
        status: 'ROUTED',
        kind: 'ORDER_PROBLEM',
        routedTo: 'ORDERS',
      });
      const cancelada = await stop({ status: 'CANCELLED', attemptNo: 1 });
      await incident(prisma, tenantId, b1, cancelada, 1, {
        status: 'IN_REVIEW',
        kind: 'STORE_CANCELLED_IN_ROUTE',
        source: 'OPERATOR',
        goodsCustody: 'WITH_COURIER',
      });
      await incident(prisma, tenantId, b1, naSegunda, 1, {
        status: 'RESOLVED',
        resolution: 'RETURN_TO_STORE',
        goodsCustody: 'RETURNED_TO_STORE',
      });

      // A corrida ANTERIOR, recolhida e corrigida: fechada, com uma correcao.
      const r0 = await seedRun(prisma, tenantId, b1, k1, { open: false });
      await receipts(prisma, tenantId, b1, r0);

      const b2 = await seedBranch(
        prisma,
        tenantId,
        'Filial na forma do ensaio',
      );
      await seedDrillShape(prisma, tenantId, b2);
      return { b1, b2 };
    });
    // O OUTRO tenant tem de tudo um pouco: nao pode entrar.
    await harness.runInTenant(otherTenantId, async () => {
      const b = await seedBranch(prisma, otherTenantId, 'Outra casa');
      const k = await addCourier(prisma, otherTenantId, b);
      const r = await seedRun(prisma, otherTenantId, b, k, { open: true });
      const s = await seedStop(prisma, otherTenantId, b, {
        courierId: k,
        runId: r,
        status: 'DISPATCHED',
        attemptNo: 2,
        attemptEnded: true,
      });
      await incident(prisma, otherTenantId, b, s, 2, {
        status: 'OPEN',
        goodsCustody: 'WITH_COURIER',
      });
    });

    const antes = await tenantFixture.runInTenant(() =>
      retrato(prisma, tenantId),
    );
    const escopos: string[] = [];
    const saida: string[] = [];
    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        saida.push(String(chunk));
        return true;
      });
    const stderr = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    const previousExitCode = process.exitCode;
    // FORA de qualquer escopo: quem abre o escopo do tenant e o CLI.
    const report = await runRollbackCensusCli(['--tenant=' + tenantId], () =>
      Promise.resolve({
        census: new DeliveryV3RollbackCensus(prisma),
        tenantContext: {
          runWithTenant: <T>(id: string, callback: () => T): T => {
            escopos.push(id);
            return harness.runInTenant(id, callback);
          },
        },
        close: () => Promise.resolve(),
      }),
    ).finally(() => {
      stdout.mockRestore();
      stderr.mockRestore();
    });
    const exitCode = process.exitCode;
    process.exitCode = previousExitCode;
    expect(escopos).toEqual([tenantId]);
    expect(exitCode).toBe(2);

    const porFilial = Object.fromEntries(
      report.branches.map((row) => [row.branchId, row]),
    );
    expect(porFilial[seed.b1]).toEqual({
      branchId: seed.b1,
      blockers: {
        returningGoods: 1,
        redispatchedOpen: 2,
        awaitingRedispatch: 2,
        activeIncidents: 3,
        goodsWithCourier: 1,
        unreadableDoorDeclarations: 3,
      },
      info: {
        openRuns: 1,
        // A terceira tentativa sem retorno, as duas segundas tentativas
        // retornadas sem acerto e as quatro com declaracao sem acerto.
        deliveredAwaitingSettlement: 7,
        receiptCorrections: 1,
      },
    });
    expect(porFilial[seed.b2]).toEqual({
      branchId: seed.b2,
      blockers: {
        returningGoods: 0,
        redispatchedOpen: 0,
        awaitingRedispatch: 0,
        activeIncidents: 0,
        goodsWithCourier: 0,
        unreadableDoorDeclarations: 0,
      },
      info: {
        openRuns: 1,
        deliveredAwaitingSettlement: 1,
        receiptCorrections: 1,
      },
    });
    expect(report.branches).toHaveLength(2);
    expect(report).toMatchObject({
      mode: 'read-only',
      tenantId,
      totals: {
        returningGoods: 1,
        redispatchedOpen: 2,
        awaitingRedispatch: 2,
        activeIncidents: 3,
        goodsWithCourier: 1,
        unreadableDoorDeclarations: 3,
        openRuns: 2,
        deliveredAwaitingSettlement: 8,
        receiptCorrections: 2,
      },
      blocking: [
        'returningGoods',
        'redispatchedOpen',
        'awaitingRedispatch',
        'activeIncidents',
        'goodsWithCourier',
        'unreadableDoorDeclarations',
      ],
      verdict: 'NO_GO',
    });
    // O que saiu no stdout e o proprio relatorio, sem dado de cliente.
    const impresso = saida.join('');
    expect(JSON.parse(impresso)).toEqual(report);
    expect(impresso).not.toMatch(/Cliente|Rua |1199|#D-|Joao|Volte/);
    expect(impresso).not.toContain(otherTenantId);

    // NADA escrito: as linhas do tenant, byte a byte.
    expect(
      await tenantFixture.runInTenant(() => retrato(prisma, tenantId)),
    ).toEqual(antes);
  });

  it('a forma do ensaio de rollback (corrida da V3 na primeira tentativa, historia fechada) e GO', async () => {
    await tenantFixture.runInTenant(async () => {
      const b = await seedBranch(prisma, tenantId, 'So a forma do ensaio');
      await seedDrillShape(prisma, tenantId, b);
    });
    const report = await tenantFixture.runInTenant(() =>
      new DeliveryV3RollbackCensus(prisma).run({ tenantId }),
    );
    expect(report).toMatchObject({
      verdict: 'GO',
      blocking: [],
      totals: {
        returningGoods: 0,
        redispatchedOpen: 0,
        awaitingRedispatch: 0,
        activeIncidents: 0,
        goodsWithCourier: 0,
        unreadableDoorDeclarations: 0,
        openRuns: 1,
        deliveredAwaitingSettlement: 1,
        receiptCorrections: 1,
      },
    });
  });
});

// ---------------------------------------------------------------------------

type StopSeed = {
  status: DeliveryStatus;
  attemptNo: number;
  runId?: string | null;
  courierId?: string;
  attemptEnded?: boolean;
  returned?: boolean;
  settled?: boolean;
};

const CASH = {
  outcome: 'RECEIVED',
  parts: [{ method: 'CASH', amountCents: 4_000 }],
  receivedCents: 4_000,
  cashAmountCents: 4_000,
};

/**
 * A forma que o ensaio do rollback semeia no N-1
 * (`scripts/rollback/n1-com-fatos-v3.rollback.ts`): corrida da V3 em
 * andamento com A entregue (declaracao de uma forma, recebida, revisao 1) e B
 * na rua, os dois na PRIMEIRA tentativa; C na segunda tentativa, entregue,
 * retornada e acertada, com a ocorrencia da primeira resolvida e a comida de
 * volta; a corrida anterior recolhida e corrigida.
 */
async function seedDrillShape(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
) {
  const k = await addCourier(prisma, tenantId, branchId);
  const r0 = await seedRun(prisma, tenantId, branchId, k, { open: false });
  await receipts(prisma, tenantId, branchId, r0);
  const c = await seedStop(prisma, tenantId, branchId, {
    courierId: k,
    runId: r0,
    status: 'DELIVERED',
    attemptNo: 2,
    returned: true,
    settled: true,
  });
  await incident(prisma, tenantId, branchId, c, 1, {
    status: 'RESOLVED',
    resolution: 'RETURN_TO_STORE',
    goodsCustody: 'RETURNED_TO_STORE',
  });
  const r = await seedRun(prisma, tenantId, branchId, k, { open: true });
  const a = await seedStop(prisma, tenantId, branchId, {
    courierId: k,
    runId: r,
    status: 'DELIVERED',
    attemptNo: 1,
  });
  await declare(prisma, tenantId, branchId, a, 1, 1, CASH);
  await seedStop(prisma, tenantId, branchId, {
    courierId: k,
    runId: r,
    status: 'DISPATCHED',
    attemptNo: 1,
  });
}

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  name: string,
): Promise<string> {
  const id = randomUUID();
  await prisma.branch.create({
    data: {
      id,
      tenantId,
      name,
      slug: `rollback-census-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  return id;
}

async function addCourier(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
): Promise<string> {
  const id = randomUUID();
  await prisma.courier.create({
    data: {
      id,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  return id;
}

async function seedRun(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  courierId: string,
  { open }: { open: boolean },
): Promise<string> {
  const id = randomUUID();
  const closedAt = open ? null : new Date(Date.now() - 120 * MIN);
  await prisma.deliveryRun.create({
    data: {
      id,
      tenantId,
      branchId,
      courierId,
      dispatchedAt: new Date(Date.now() - (open ? 40 : 180) * MIN),
      returnedAt: closedAt,
      collectedAt: closedAt,
      collectionReceiptId: open ? null : randomUUID(),
      closedAt,
    },
  });
  return id;
}

async function seedStop(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  seed: StopSeed,
): Promise<string> {
  const id = randomUUID();
  const now = Date.now();
  const delivered = seed.status === 'DELIVERED';
  await prisma.deliveryOrder.create({
    data: {
      id,
      tenantId,
      branchId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente do censo',
      phone: '11999990000',
      addressLine: 'Rua do Censo, 10',
      latitude: -23.53,
      longitude: -46.63,
      totalCents: 4_000,
      courierId: seed.courierId ?? null,
      runId: seed.runId ?? null,
      status: seed.status,
      attemptNo: seed.attemptNo,
      dispatchedAt:
        seed.status === 'PENDING' || seed.status === 'ASSIGNED'
          ? null
          : new Date(now - 40 * MIN),
      deliveredAt: delivered ? new Date(now - 20 * MIN) : null,
      attemptEndedAt: seed.attemptEnded ? new Date(now - 10 * MIN) : null,
      attemptEndedBy: seed.attemptEnded ? 'user:operador' : null,
      returnedAt: seed.returned ? new Date(now - 5 * MIN) : null,
      settledAt: seed.settled ? new Date(now - 5 * MIN) : null,
    },
  });
  return id;
}

async function declare(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  deliveryId: string,
  attemptNo: number,
  revision: number,
  body: {
    outcome: string;
    parts: Prisma.InputJsonValue;
    receivedCents: number;
    cashAmountCents: number;
    reasonCode?: string;
    supersedesId?: string;
  },
): Promise<string> {
  const id = randomUUID();
  await prisma.deliveryDoorDeclaration.create({
    data: {
      id,
      tenantId,
      branchId,
      deliveryId,
      attemptNo,
      revision,
      supersedesId: body.supersedesId ?? null,
      source: 'COURIER',
      actor: 'courier:fixture',
      intentId: `gesto-${randomUUID()}`,
      outcome: body.outcome,
      reasonCode: body.reasonCode ?? null,
      parts: body.parts,
      receivedCents: body.receivedCents,
      cashAmountCents: body.cashAmountCents,
      changeCents: 0,
      basisDueCents: 4_000,
      basisState: 'DUE',
    },
  });
  return id;
}

async function incident(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  deliveryId: string,
  attemptNo: number,
  seed: {
    status: string;
    kind?: string;
    source?: string;
    goodsCustody?: string;
    resolution?: string;
    routedTo?: string;
  },
) {
  const resolved = seed.status === 'RESOLVED';
  const source = seed.source ?? 'COURIER';
  await prisma.deliveryIncident.create({
    data: {
      tenantId,
      branchId,
      deliveryId,
      attemptNo,
      kind: seed.kind ?? 'CUSTOMER_ABSENT',
      source,
      reportedBy: source === 'COURIER' ? 'courier:fixture' : 'user:operador',
      intentId: `gesto-${randomUUID()}`,
      status: seed.status,
      severity: 'WARNING',
      goodsCustody: seed.goodsCustody ?? null,
      routedTo: seed.routedTo ?? null,
      resolution: resolved ? (seed.resolution ?? 'NO_ACTION') : null,
      resolvedAt: resolved ? new Date() : null,
      resolvedBy: resolved ? 'user:operador' : null,
    },
  });
}

/** O recibo recolhido (revisao 1) e a correcao da contagem (revisao 2). */
async function receipts(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  runId: string,
) {
  const collect = randomUUID();
  const base = {
    tenantId,
    branchId,
    runId,
    actorId: 'user:operador',
    settlement: 'SETTLED',
    expectedCashCents: 1_000,
    cashSalesCents: 1_000,
    changeFundCents: 0,
    prepaidCents: 0,
    electronicCents: 0,
    notReceivedCents: 0,
    body: { schema: 2 },
  };
  await prisma.deliveryRunReceiptRevision.create({
    data: {
      ...base,
      id: collect,
      commandId: collect,
      seq: 1,
      kind: 'COLLECT',
      countKind: 'COUNTED',
      countedCashCents: 990,
      differenceCents: -10,
      countReason: 'faltou uma nota',
    },
  });
  const correction = randomUUID();
  await prisma.deliveryRunReceiptRevision.create({
    data: {
      ...base,
      id: correction,
      commandId: correction,
      seq: 2,
      kind: 'COUNT_CORRECTION',
      supersedesId: collect,
      countKind: 'CORRECTED',
      countedCashCents: 1_000,
      differenceCents: 0,
      countReason: 'a nota estava no bolso',
    },
  });
}

async function retrato(prisma: PrismaService, tenantId: string) {
  const [stops, runs, declarations, incidents, receiptRows] = await Promise.all(
    [
      prisma.deliveryOrder.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.deliveryRun.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.deliveryDoorDeclaration.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.deliveryIncident.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
      prisma.deliveryRunReceiptRevision.findMany({
        where: { tenantId },
        orderBy: { id: 'asc' },
      }),
    ],
  );
  return { stops, runs, declarations, incidents, receiptRows };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
