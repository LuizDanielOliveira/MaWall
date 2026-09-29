import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  AlertStatus,
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryPhysicalCompletion } from './physical-completion';
import { runRepairCli } from './physical-completion-repair.cli';
import {
  DeliveryPhysicalRepairRunner,
  type RepairReport,
} from './physical-completion-repair.runner';
import { physicalPendingAlertInput } from './physical-completion-selector';

jest.setTimeout(90_000);

const ESTOQUE = 10;
const PRECO = 3_000;

/**
 * V3-PHY08 — REPARAR O LEGADO JA ENTREGUE E AINDA NAO CONCLUIDO POR DENTRO.
 *
 * O cenario e o banco de uma filial que viveu antes da V3: entregas que o
 * motoboy relatou (DELIVERED, sem acerto) com pedido, itens e comanda ainda
 * PRONTOS e o insumo ainda no estoque — mais o que NAO deve ser tocado (iFood,
 * pedido cancelado, producao viva, entrega sem evidencia, entrega recente) e
 * um pedido que falta so uma linha no razao. O que se prova:
 *
 *   1. o DRY-RUN explica cada linha e nao grava nada (contagens e retrato das
 *      tabelas identicos antes e depois);
 *   2. o APPLY conclui com a hora FISICA, baixa so o que falta, nunca escreve
 *      `DeliveryOrder` (a linha inteira byte a byte igual) e assina como
 *      `system:delivery-physical-repair`;
 *   3. a segunda execucao nao encontra nada a aplicar e nao duplica razao.
 */
describe('reparo do legado da conclusao fisica (integracao, V3-PHY08)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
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
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Reparo do legado',
        slug: `reparo-legado-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti('dry-run explica cada linha e NAO grava nada', async () => {
    const w = await seedLegacy(prisma, tenantId);
    const runner = buildRunner(prisma);
    const antes = await retrato(prisma, tenantId);

    const report = await runner.run({
      mode: 'dry-run',
      tenantId,
      deliveredBefore: new Date(Date.now() - 10 * 60_000),
      max: 50,
    });

    expect(await retrato(prisma, tenantId)).toEqual(antes);
    expect(planos(report)).toEqual({
      [w.apply]: 'APPLY',
      [w.partial]: 'APPLY',
      [w.floor]: 'PENDING_STOCK_FLOOR',
      [w.ifood]: 'SKIP_OUT_OF_AUTHORITY',
      [w.cancelled]: 'SKIP_ORDER_CANCELLED',
      [w.live]: 'SKIP_BLOCKED_LIVE_PRODUCTION',
      [w.noEvidence]: 'SKIP_NO_EVIDENCE',
    });
    // A entrega recente e a ja concluida nem sao candidatas.
    expect(report.rows.map((row) => row.deliveryId)).not.toContain(w.recent);
    expect(report.rows.map((row) => row.deliveryId)).not.toContain(w.done);
    expect(report).toMatchObject({ mode: 'dry-run', applied: 0 });

    const apply = report.rows.find((row) => row.deliveryId === w.apply);
    expect(apply).toMatchObject({
      evidence: 'COURIER_REPORT',
      orderStatusFrom: 'READY',
      counts: {
        readyTickets: 1,
        readyItems: 1,
        existingSaleMovements: 0,
        partialLedger: false,
      },
      effect: {
        concludedTickets: 1,
        concludedItems: 1,
        orderStatusTo: 'DELIVERED',
        consumedItems: 1,
        pendingReason: null,
      },
      applied: false,
    });
    const partial = report.rows.find((row) => row.deliveryId === w.partial);
    expect(partial?.counts).toMatchObject({
      existingSaleMovements: 1,
      partialLedger: true,
    });
    // O relatorio nao carrega dado de cliente.
    expect(JSON.stringify(report)).not.toMatch(/Cliente|11999990000|Rua /);
  });

  ti(
    'apply conclui com a hora FISICA, completa so o que falta no razao, nunca escreve DeliveryOrder — e a segunda execucao nao encontra nada a aplicar',
    async () => {
      const w = await seedLegacy(prisma, tenantId);
      const runner = buildRunner(prisma);
      const entregasAntes = await entregas(prisma, tenantId);

      await expect(
        runner.run({
          mode: 'apply',
          tenantId,
          confirmTenant: 'outro-tenant',
          deliveredBefore: new Date(Date.now() - 10 * 60_000),
          max: 50,
        }),
      ).rejects.toThrow(/confirm-tenant/);

      const report = await runner.run({
        mode: 'apply',
        tenantId,
        confirmTenant: tenantId,
        deliveredBefore: new Date(Date.now() - 10 * 60_000),
        max: 50,
      });
      expect(planos(report)).toMatchObject({
        [w.apply]: 'APPLY',
        [w.partial]: 'APPLY',
        [w.floor]: 'PENDING_STOCK_FLOOR',
        [w.ifood]: 'SKIP_OUT_OF_AUTHORITY',
        [w.cancelled]: 'SKIP_ORDER_CANCELLED',
        [w.live]: 'SKIP_BLOCKED_LIVE_PRODUCTION',
        [w.noEvidence]: 'SKIP_NO_EVIDENCE',
      });

      // DeliveryOrder INTACTA, linha por linha, coluna por coluna.
      expect(await entregas(prisma, tenantId)).toEqual(entregasAntes);

      // Conclusao com a hora FISICA da entrega.
      const fisica = entregasAntes.find((row) => row.id === w.apply)
        ?.deliveredAt as Date;
      const item = await prisma.orderItem.findFirstOrThrow({
        where: { tenantId, orderId: w.orders[w.apply] },
        select: { status: true, deliveredAt: true, stockConsumedAt: true },
      });
      expect(item.status).toBe(OrderItemStatus.DELIVERED);
      expect(item.deliveredAt).toEqual(fisica);
      expect(item.stockConsumedAt).not.toBeNull();
      const comanda = await prisma.kitchenTicket.findFirstOrThrow({
        where: { tenantId, orderId: w.orders[w.apply] },
        select: { status: true, deliveredAt: true },
      });
      expect(comanda).toEqual({ status: 'DELIVERED', deliveredAt: fisica });
      await expect(
        prisma.order.findFirstOrThrow({
          where: { tenantId, id: w.orders[w.apply] },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'DELIVERED' });

      // O razao: uma linha por item, a que ja existia nao repete, e a autoria
      // e do sistema.
      const movimentos = await prisma.stockMovement.findMany({
        where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
        select: { referenceId: true, createdBy: true },
      });
      const doReparo = movimentos.filter(
        (m) => m.createdBy === 'system:delivery-physical-repair',
      );
      expect(doReparo).toHaveLength(2);
      const porItem = new Map<string, number>();
      for (const m of movimentos) {
        porItem.set(m.referenceId!, (porItem.get(m.referenceId!) ?? 0) + 1);
      }
      expect([...porItem.values()].every((count) => count === 1)).toBe(true);

      // O que ficou de fora continua como estava.
      for (const intocado of [w.ifood, w.cancelled, w.live, w.noEvidence]) {
        const itens = await prisma.orderItem.findMany({
          where: { tenantId, orderId: w.orders[intocado] },
          select: { status: true, deliveredAt: true },
        });
        expect(itens.some((i) => i.status === OrderItemStatus.DELIVERED)).toBe(
          false,
        );
      }
      // A pendencia de piso ficou gravada e alertada, sem baixa.
      await expect(
        prisma.operationalAlert.count({
          where: {
            tenantId,
            type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
            entityId: w.floor,
            status: 'OPEN',
          },
        }),
      ).resolves.toBe(1);

      // A SEGUNDA EXECUCAO: nada a aplicar, nada novo no razao nem no
      // journal do pedido, DeliveryOrder ainda intacta.
      const razaoAntes = await prisma.stockMovement.count({
        where: { tenantId },
      });
      const pedidosAntes = await prisma.eventStoreEntry.count({
        where: { tenantId, aggregateType: 'Order' },
      });
      const segunda = await runner.run({
        mode: 'apply',
        tenantId,
        confirmTenant: tenantId,
        deliveredBefore: new Date(Date.now() - 10 * 60_000),
        max: 50,
      });
      expect(segunda.totals.APPLY ?? 0).toBe(0);
      expect(segunda.rows.map((row) => row.deliveryId)).not.toContain(w.apply);
      expect(segunda.rows.map((row) => row.deliveryId)).not.toContain(
        w.partial,
      );
      await expect(
        prisma.stockMovement.count({ where: { tenantId } }),
      ).resolves.toBe(razaoAntes);
      await expect(
        prisma.eventStoreEntry.count({
          where: { tenantId, aggregateType: 'Order' },
        }),
      ).resolves.toBe(pedidosAntes);
      expect(await entregas(prisma, tenantId)).toEqual(entregasAntes);
    },
  );

  /*
   * O TETO NAO PODE SER GASTO COM O QUE NUNCA SERA REPARADO.
   *
   * A varredura trazia as linhas mais velhas primeiro (hora nula antes de
   * tudo) e cortava em `--max`. As mais velhas de um legado sao justamente as
   * que o reparo NUNCA conserta — sem evidencia, iFood, cancelada, producao
   * viva —, entao com `--max` ou mais delas o `--apply` repetido listava
   * sempre as mesmas e nunca chegava numa reparavel. E a primeira filial
   * gastava o teto sozinha: as outras nem eram lidas.
   */
  ti(
    'apply nao passa fome: >= max linhas sem conserto nao escondem as reparaveis, nem as de outra filial',
    async () => {
      const [idA, idB] = [randomUUID(), randomUUID()].sort();
      const a = await legacyBranch(prisma, tenantId, idA);
      const b = await legacyBranch(prisma, tenantId, idB);
      const muitoAntigo = new Date(Date.now() - 5 * 60 * 60_000);
      const antigo = new Date(Date.now() - 4 * 60 * 60_000);
      // A filial A (a primeira na ordem) tem MAIS linhas sem conserto do que
      // o teto, e sao as mais velhas do banco.
      for (let index = 0; index < 3; index += 1) {
        await a.entrega({
          evidence: false,
          deliveredAt: muitoAntigo,
          items: [{ dish: a.lanche }],
        });
      }
      await a.entrega({
        origin: 'IFOOD',
        deliveredAt: muitoAntigo,
        items: [{ dish: a.lanche }],
      });
      // Uma pendencia de piso JA CONHECIDA (alerta aberto): elegivel, mas
      // presa ate entrar estoque — ela tambem nao pode furar a fila das novas.
      const presa = await a.entrega({
        deliveredAt: antigo,
        items: [{ dish: a.semSaldo }],
      });
      await openPendingAlert(prisma, tenantId, a.branchId, presa);
      // As reparaveis: uma em cada filial, mais novas que todas as de cima.
      const reparavelA = await a.entrega({ items: [{ dish: a.lanche }] });
      const reparavelB = await b.entrega({ items: [{ dish: b.lanche }] });
      const runner = buildRunner(prisma);
      const opcoes = {
        mode: 'apply' as const,
        tenantId,
        confirmTenant: tenantId,
        deliveredBefore: new Date(Date.now() - 10 * 60_000),
        max: 2,
      };

      const report = await runner.run(opcoes);

      expect(planos(report)).toEqual({
        [reparavelA]: 'APPLY',
        [reparavelB]: 'APPLY',
      });
      for (const [orders, deliveryId] of [
        [a.orders, reparavelA],
        [b.orders, reparavelB],
      ] as const) {
        const item = await prisma.orderItem.findFirstOrThrow({
          where: { tenantId, orderId: orders[deliveryId] },
          select: { status: true, stockConsumedAt: true },
        });
        expect(item.status).toBe(OrderItemStatus.DELIVERED);
        expect(item.stockConsumedAt).not.toBeNull();
      }

      // A execucao seguinte, com o mesmo teto, tenta a pendencia conhecida
      // ANTES de gastar o teto com o que nunca sera reparado.
      const segunda = await runner.run(opcoes);
      expect(segunda.rows).toHaveLength(2);
      expect(segunda.rows[0]).toMatchObject({
        deliveryId: presa,
        plan: 'PENDING_STOCK_FLOOR',
      });
      expect(segunda.totals.APPLY ?? 0).toBe(0);
    },
  );

  ti(
    'o teto e dividido entre as filiais: a primeira filial nao gasta o teto sozinha',
    async () => {
      const [idA, idB] = [randomUUID(), randomUUID()].sort();
      const a = await legacyBranch(prisma, tenantId, idA);
      const b = await legacyBranch(prisma, tenantId, idB);
      const muitoAntigo = new Date(Date.now() - 5 * 60 * 60_000);
      const daA: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        daA.push(
          await a.entrega({
            deliveredAt: new Date(muitoAntigo.getTime() + index * 60_000),
            items: [{ dish: a.lanche }],
          }),
        );
      }
      const daB = await b.entrega({ items: [{ dish: b.lanche }] });

      const report = await buildRunner(prisma).run({
        mode: 'apply',
        tenantId,
        confirmTenant: tenantId,
        deliveredBefore: new Date(Date.now() - 10 * 60_000),
        max: 2,
      });

      // A mais velha de cada filial, e nao as duas mais velhas da primeira.
      expect(planos(report)).toEqual({ [daA[0]]: 'APPLY', [daB]: 'APPLY' });
      expect(report.rows.map((row) => row.branchId).sort()).toEqual(
        [idA, idB].sort(),
      );
    },
  );

  /*
   * UMA LINHA QUE FALHA NAO DERRUBA O REPARO — e tambem nao some.
   *
   * O apply rodava cada entrega numa transacao com o prazo padrao do Prisma
   * (5 s) e sem tratamento por linha: a primeira falha abortava a execucao
   * inteira, o relatorio nunca saia e o operador nao sabia o que ja tinha
   * sido aplicado. Aqui o nucleo da entrega mais velha CONCLUI e BAIXA de
   * verdade e so entao falha com o erro que o Postgres da numa disputa
   * (P2034): a transacao daquela linha e desfeita inteira, as outras seguem,
   * o relatorio sai com a falha nomeada e o processo termina com codigo 1.
   */
  ti(
    'uma entrega que falha nao derruba o reparo: o relatorio sai inteiro, a falha tem nome e o processo sai com codigo 1',
    async () => {
      const w = await legacyBranch(prisma, tenantId);
      const velha = await w.entrega({
        deliveredAt: new Date(Date.now() - 5 * 60 * 60_000),
        items: [{ dish: w.lanche }],
      });
      const nova = await w.entrega({ items: [{ dish: w.lanche }] });
      const runner = buildRunner(prisma, { failApplyFor: velha });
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
      const codigoAntes = process.exitCode;
      const executar = async () => {
        try {
          const relatorio = await runRepairCli(
            [
              `--tenant=${tenantId}`,
              '--apply',
              `--confirm-tenant=${tenantId}`,
              '--max=10',
            ],
            () =>
              Promise.resolve({
                runner,
                tenantContext: harness.tenantContext,
                close: () => Promise.resolve(),
              }),
          );
          return { report: relatorio, codigoDeSaida: process.exitCode };
        } finally {
          process.exitCode = codigoAntes;
          stdout.mockRestore();
          stderr.mockRestore();
        }
      };
      const { report, codigoDeSaida } = await executar();

      expect(codigoDeSaida).toBe(1);
      expect(report).toMatchObject({ applied: 1, failed: 1 });
      expect(report.rows.find((row) => row.deliveryId === velha)).toMatchObject(
        { plan: 'FAILED_P2034', applied: false },
      );
      expect(report.rows.find((row) => row.deliveryId === nova)).toMatchObject({
        plan: 'APPLY',
        applied: true,
      });
      // O relatorio SAIU, com a falha nele.
      const impresso = JSON.parse(saida.join('')) as RepairReport;
      expect(impresso.rows.find((row) => row.deliveryId === velha)?.plan).toBe(
        'FAILED_P2034',
      );

      // A linha que falhou foi desfeita inteira; a outra ficou aplicada.
      const itemVelho = await prisma.orderItem.findFirstOrThrow({
        where: { tenantId, orderId: w.orders[velha] },
        select: { id: true, status: true, stockConsumedAt: true },
      });
      expect(itemVelho.status).toBe(OrderItemStatus.READY);
      expect(itemVelho.stockConsumedAt).toBeNull();
      await expect(
        prisma.stockMovement.count({
          where: { tenantId, referenceId: itemVelho.id },
        }),
      ).resolves.toBe(0);
      const itemNovo = await prisma.orderItem.findFirstOrThrow({
        where: { tenantId, orderId: w.orders[nova] },
        select: { status: true, stockConsumedAt: true },
      });
      expect(itemNovo.status).toBe(OrderItemStatus.DELIVERED);
      expect(itemNovo.stockConsumedAt).not.toBeNull();
    },
  );

  /*
   * A falha DEPOIS do commit (a trilha de estoque) nao pode se passar por uma
   * transacao desfeita: o efeito ficou gravado, e a linha diz as duas coisas.
   */
  ti(
    'a falha DEPOIS do commit: a linha diz APLICADA e FALHOU, e o reparo nao aborta',
    async () => {
      const w = await legacyBranch(prisma, tenantId);
      const entrega = await w.entrega({ items: [{ dish: w.lanche }] });

      const report = await buildRunner(prisma, { failStockAudit: true }).run({
        mode: 'apply',
        tenantId,
        confirmTenant: tenantId,
        deliveredBefore: new Date(Date.now() - 10 * 60_000),
        max: 10,
      });

      expect(report).toMatchObject({ applied: 1, failed: 1 });
      expect(report.rows).toHaveLength(1);
      expect(report.rows[0]).toMatchObject({
        deliveryId: entrega,
        plan: 'FAILED_P1017',
        applied: true,
        effect: { consumedItems: 1, orderStatusTo: 'DELIVERED' },
        failure: { stage: 'AFTER_COMMIT', errorCode: 'P1017' },
      });
      // O efeito ficou: a transacao commitou antes da trilha cair.
      const item = await prisma.orderItem.findFirstOrThrow({
        where: { tenantId, orderId: w.orders[entrega] },
        select: { status: true, stockConsumedAt: true },
      });
      expect(item.status).toBe(OrderItemStatus.DELIVERED);
      expect(item.stockConsumedAt).not.toBeNull();
    },
  );
});

/** Uma pendencia de piso ja alertada: o alerta ATIVO que o nucleo abriria. */
async function openPendingAlert(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  deliveryId: string,
) {
  const input = physicalPendingAlertInput(
    { tenantId, branchId },
    { deliveryId, orderId: null, code: '#D-PRESA' },
  );
  await prisma.operationalAlert.create({
    data: {
      tenantId,
      branchId,
      type: input.type,
      severity: input.severity,
      status: AlertStatus.OPEN,
      title: input.title,
      message: input.message,
      entity: input.entity,
      entityId: input.entityId,
    },
  });
}

/**
 * O nucleo de verdade que, para UMA entrega, conclui e baixa e SO ENTAO falha
 * como uma disputa do Postgres (P2034): prova que a transacao da linha e
 * desfeita inteira e que o reparo segue.
 */
class FailingPhysicalCompletion extends DeliveryPhysicalCompletion {
  constructor(
    args: ConstructorParameters<typeof DeliveryPhysicalCompletion>,
    private readonly failFor: string,
  ) {
    super(...args);
  }

  override async applyEffectsWithin(
    tx: Prisma.TransactionClient,
    params: Parameters<DeliveryPhysicalCompletion['applyEffectsWithin']>[1],
  ) {
    const outcome = await super.applyEffectsWithin(tx, params);
    if (params.deliveryId === this.failFor) {
      throw new Prisma.PrismaClientKnownRequestError(
        'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
        { code: 'P2034', clientVersion: Prisma.prismaVersion.client },
      );
    }
    return outcome;
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type LegacyWorld = {
  branchId: string;
  apply: string;
  partial: string;
  floor: string;
  ifood: string;
  cancelled: string;
  live: string;
  noEvidence: string;
  recent: string;
  done: string;
  orders: Record<string, string>;
};

function buildRunner(
  prisma: PrismaService,
  options: { failApplyFor?: string; failStockAudit?: boolean } = {},
) {
  const audit = {
    create: options.failStockAudit
      ? // A trilha de estoque (depois do commit) cai como cai uma conexao.
        jest
          .fn<Promise<undefined>, [CreateAuditLogInput]>()
          .mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError(
              'Server has closed the connection.',
              { code: 'P1017', clientVersion: Prisma.prismaVersion.client },
            ),
          )
      : jest
          .fn<Promise<undefined>, [CreateAuditLogInput]>()
          .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  // O piso LIGADO: o insumo sem saldo vira pendencia, nunca negativo.
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: false,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
    }),
  } as unknown as SettingsService;
  const stock = new StockService(prisma, audit, realtime, settings);
  const args: ConstructorParameters<typeof DeliveryPhysicalCompletion> = [
    prisma,
    new DomainEventsService(prisma, configService('')),
    realtime,
    stock,
    new OperationalAlertsService(prisma, audit, realtime, settings),
  ];
  const physical = options.failApplyFor
    ? new FailingPhysicalCompletion(args, options.failApplyFor)
    : new DeliveryPhysicalCompletion(...args);
  return new DeliveryPhysicalRepairRunner(prisma, physical);
}

async function seedLegacy(
  prisma: PrismaService,
  tenantId: string,
): Promise<LegacyWorld> {
  const { branchId, lanche, semSaldo, entrega, orders } = await legacyBranch(
    prisma,
    tenantId,
  );

  const apply = await entrega({ items: [{ dish: lanche }] });
  // Metade do razao ja existe: o item enviado baixou no envio; o de entrega
  // ainda nao.
  const partial = await entrega({
    items: [
      { dish: lanche, consumed: true, timing: 'ON_ORDER_SENT' },
      { dish: lanche },
    ],
  });
  const floor = await entrega({ items: [{ dish: semSaldo }] });
  const ifood = await entrega({ origin: 'IFOOD', items: [{ dish: lanche }] });
  const cancelled = await entrega({
    orderStatus: 'CANCELLED',
    items: [{ dish: lanche }],
  });
  const live = await entrega({
    items: [
      { dish: lanche },
      { dish: lanche, status: OrderItemStatus.IN_PREPARATION },
    ],
  });
  const noEvidence = await entrega({
    evidence: false,
    items: [{ dish: lanche }],
  });
  const recent = await entrega({
    deliveredAt: new Date(Date.now() - 60_000),
    items: [{ dish: lanche }],
  });
  const done = await entrega({
    orderStatus: 'DELIVERED',
    ticketStatus: 'DELIVERED',
    items: [
      { dish: lanche, status: OrderItemStatus.DELIVERED, consumed: true },
    ],
  });
  return {
    branchId,
    apply,
    partial,
    floor,
    ifood,
    cancelled,
    live,
    noEvidence,
    recent,
    done,
    orders,
  };
}

type LegacyDish = { productId: string; ingredientId: string; name: string };

type LegacyDeliveryOptions = {
  origin?: 'PUBLIC_LINK' | 'IFOOD';
  orderStatus?: 'READY' | 'CANCELLED' | 'DELIVERED';
  items: Array<{
    dish: LegacyDish;
    status?: OrderItemStatus;
    consumed?: boolean;
    timing?: string;
  }>;
  evidence?: boolean;
  deliveredAt?: Date;
  ticketStatus?: 'READY' | 'DELIVERED';
};

/**
 * Uma filial vivida antes da V3: cozinha, um prato com saldo e um sem saldo, e
 * o construtor de entregas legadas (DELIVERED, relatadas, sem conclusao).
 */
async function legacyBranch(
  prisma: PrismaService,
  tenantId: string,
  branchId: string = randomUUID(),
): Promise<{
  branchId: string;
  lanche: LegacyDish;
  semSaldo: LegacyDish;
  entrega: (options: LegacyDeliveryOptions) => Promise<string>;
  orders: Record<string, string>;
}> {
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina do Legado',
      slug: `legado-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  const dish = async (name: string, stock: number) => {
    const ingredientId = randomUUID();
    await prisma.ingredient.create({
      data: {
        id: ingredientId,
        tenantId,
        branchId,
        name: `Insumo ${name}`,
        unit: UnitOfMeasure.UNIT,
        currentStock: new Prisma.Decimal(stock),
        minimumStock: new Prisma.Decimal(0),
        averageCostCents: 100,
      },
    });
    const productId = randomUUID();
    const recipeId = randomUUID();
    await prisma.product.create({
      data: { id: productId, tenantId, branchId, name, priceCents: PRECO },
    });
    await prisma.recipe.create({
      data: { id: recipeId, tenantId, branchId, productId },
    });
    await prisma.recipeItem.create({
      data: {
        tenantId,
        branchId,
        recipeId,
        ingredientId,
        quantity: new Prisma.Decimal(1),
      },
    });
    return { productId, ingredientId, name };
  };
  const lanche = await dish('Lanche', ESTOQUE);
  const semSaldo = await dish('Sem saldo', 0);
  const antigo = new Date(Date.now() - 3 * 60 * 60_000);
  const orders: Record<string, string> = {};

  const entrega = async (options: LegacyDeliveryOptions) => {
    const orderId = randomUUID();
    const deliveryId = randomUUID();
    const total = PRECO * options.items.length;
    const deliveredAt = options.deliveredAt ?? antigo;
    await prisma.order.create({
      data: {
        id: orderId,
        tenantId,
        branchId,
        code: `DLV-${randomUUID().slice(0, 8)}`,
        channel: 'DELIVERY',
        origin: options.origin ?? 'PUBLIC_LINK',
        status: options.orderStatus ?? 'READY',
        createdBy: 'integration-actor',
        subtotalCents: total,
        totalCents: total,
      },
    });
    const itemIds: string[] = [];
    for (const item of options.items) {
      const orderItemId = randomUUID();
      itemIds.push(orderItemId);
      const status = item.status ?? OrderItemStatus.READY;
      await prisma.orderItem.create({
        data: {
          id: orderItemId,
          tenantId,
          branchId,
          orderId,
          productId: item.dish.productId,
          kitchenStationId: stationId,
          quantity: 1,
          unitPriceCents: PRECO,
          status,
          deliveredAt:
            status === OrderItemStatus.DELIVERED ? deliveredAt : undefined,
          stockTimingSnapshot: item.timing ?? 'ON_ITEM_DELIVERED',
          stockConsumedAt: item.consumed ? deliveredAt : null,
          recipeSnapshot: [
            {
              ingredientId: item.dish.ingredientId,
              ingredientName: item.dish.name,
              quantityPerUnit: '1',
              unitCostCents: 100,
            },
          ],
        },
      });
      if (item.consumed) {
        await prisma.stockMovement.create({
          data: {
            tenantId,
            branchId,
            ingredientId: item.dish.ingredientId,
            type: StockMovementType.SALE_CONSUMPTION,
            quantity: new Prisma.Decimal(-1),
            unitCostCents: 100,
            totalCostCents: 100,
            reason: `Consumo de ${item.dish.name}`,
            referenceType: 'ORDER_ITEM',
            referenceId: orderItemId,
            createdBy: 'cozinha-integration',
          },
        });
      }
    }
    await prisma.kitchenTicket.create({
      data: {
        tenantId,
        branchId,
        orderId,
        kitchenStationId: stationId,
        status: options.ticketStatus ?? 'READY',
        readyAt: new Date(deliveredAt.getTime() - 20 * 60_000),
        deliveredAt:
          options.ticketStatus === 'DELIVERED' ? deliveredAt : undefined,
        items: { create: itemIds.map((orderItemId) => ({ orderItemId })) },
      },
    });
    if ((options.origin ?? 'PUBLIC_LINK') === 'PUBLIC_LINK') {
      await prisma.bill.create({
        data: {
          tenantId,
          branchId,
          orderId,
          channel: 'DELIVERY',
          status: 'OPEN',
          subtotalCents: total,
          totalCents: total,
          paidCents: 0,
        },
      });
    }
    const evidence = options.evidence ?? true;
    await prisma.deliveryOrder.create({
      data: {
        id: deliveryId,
        tenantId,
        branchId,
        orderId,
        code: `#D-${randomUUID().slice(0, 4)}`,
        customerName: 'Cliente',
        phone: '11999990000',
        addressLine: 'Rua Um, 100',
        latitude: -23.52,
        longitude: -46.63,
        items: [{ name: 'Lanche', qty: options.items.length }],
        totalCents: total,
        dispatchedAt: new Date(deliveredAt.getTime() - 15 * 60_000),
        status: 'DELIVERED',
        paymentStatus: 'PENDING',
        arrivedAt: deliveredAt,
        deliveredAt,
        courierReportedDeliveredAt: evidence ? deliveredAt : null,
        version: 3,
      },
    });
    orders[deliveryId] = orderId;
    return deliveryId;
  };

  return { branchId, lanche, semSaldo, entrega, orders };
}

function planos(report: RepairReport) {
  return Object.fromEntries(
    report.rows.map((row) => [row.deliveryId, row.plan]),
  );
}

async function entregas(prisma: PrismaService, tenantId: string) {
  return prisma.deliveryOrder.findMany({
    where: { tenantId },
    orderBy: { id: 'asc' },
  });
}

/** O retrato de tudo que o reparo poderia tocar: contagens e linhas. */
async function retrato(prisma: PrismaService, tenantId: string) {
  const [
    deliveryOrders,
    orders,
    items,
    tickets,
    ingredients,
    movements,
    events,
    outbox,
    alerts,
    audits,
  ] = await Promise.all([
    entregas(prisma, tenantId),
    prisma.order.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    prisma.orderItem.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    prisma.kitchenTicket.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
    }),
    prisma.ingredient.findMany({
      where: { tenantId },
      orderBy: { id: 'asc' },
      select: { id: true, currentStock: true, updatedAt: true },
    }),
    prisma.stockMovement.count({ where: { tenantId } }),
    prisma.eventStoreEntry.count({ where: { tenantId } }),
    prisma.outboxEvent.count({ where: { tenantId } }),
    prisma.operationalAlert.count({ where: { tenantId } }),
    prisma.auditLog.count({ where: { tenantId } }),
  ]);
  return {
    deliveryOrders,
    orders,
    items,
    tickets,
    ingredients: ingredients.map((row) => ({
      ...row,
      currentStock: row.currentStock.toString(),
    })),
    movements,
    events,
    outbox,
    alerts,
    audits,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
