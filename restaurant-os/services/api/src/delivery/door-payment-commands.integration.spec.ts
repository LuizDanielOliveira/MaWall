import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  HttpException,
  ValidationPipe,
  type ExecutionContext,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  PaymentMethod,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
  type PublicOrderPaymentIntent,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkPublicController } from './courier-link-public.controller';
import { CourierDeliveredDeclarationDto } from './courier-link.dto';
import {
  CourierLinkGuard,
  type CourierRunContext,
  type CourierRunRequest,
} from './courier-link.guard';
import {
  CourierLinkService,
  type CourierPortalView,
} from './courier-link.service';
import { readRevisionBody } from './delivery-run-receipt';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
} from './delivery-run-receipt.service';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(120_000);

let guardContext: TenantContextService;

/**
 * O PAGAMENTO DA PORTA PELOS COMANDOS DO PORTAL (Entregas V3 4.3), NO POSTGRES
 * DE VERDADE.
 *
 * Tudo passa pelo controller publico e pelo kernel de idempotencia reais, com
 * o contexto que o `CourierLinkGuard` resolve de um link EMITIDO pela Central
 * (token real, hash conferido pelo guard) — nenhum JWT fabricado. O que se
 * prova:
 *
 *   - PAY01/PAY02: o split declarado vira a revisao 1, sem dinheiro nenhum na
 *     porta, e o Recolher SEM resolucao baixa as partes (dois recebimentos,
 *     especie so da parte em dinheiro, troco do fundo); estoque debitado uma
 *     vez so;
 *   - PAY04: "nao recebi" conclui a entrega sem recebimento e o Recolher
 *     planeja NOT_RECEIVED sozinho;
 *   - PAY06, nas duas ordens, com o porteiro de um lado so: o pagamento que
 *     segura a conta faz o "Concluir" velho receber 409 sem escrever nada; o
 *     "Concluir" que segura as travas faz o pagamento esperar, e os dois fatos
 *     ficam;
 *   - PAY09: a forma que a loja nao aceita (corpo v2 E corpo legado), o
 *     parceiro pre-pago e o PIX_ONLINE — recusas sem linha e sem recibo
 *     COMPLETED;
 *   - PAY10 no servidor: a base velha e 409 com a base atual, zero escritas;
 *   - D2: a correcao pela revisao, com CAS, teto de tres e fim no acerto;
 *   - a revisao do portal sobe em TODA escrita da declaracao (sem gatilho
 *     proprio) e `recordDoorDeclarationWithin` e o unico escritor.
 */
describe('o pagamento da porta pelos comandos do portal (integracao, Entregas V3 4.3)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  guardContext = harness.tenantContext;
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
    const config = configService(databaseUrl);
    // Dois pools = o aparelho e o caixa com transacoes de verdade ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Pagamento da porta',
        slug: `porta-comandos-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      const prisma = prismaB;
      await prisma.deliveryDoorDeclaration.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.cashMovement.deleteMany({ where: { tenantId } });
      // As ocorrencias (Entregas V3 4.5) apontam para a entrega com chave
      // RESTRICT: o fio e a ocorrencia saem antes dela.
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.billItem.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.channelOrderLink.deleteMany({ where: { tenantId } });
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.branchSettings.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // =======================================================================
  // PAY01 / PAY02 — o split declarado e o Recolher sem resolucao
  // =======================================================================

  ti(
    'V3-PAY02/PAY01: o split na porta vira a revisao 1 (sem dinheiro nenhum), sobe a revisao do portal, e o Recolher SEM resolucao baixa as duas partes',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, {
        intent: 'CARD_ON_DELIVERY',
        changeFundCents: FUNDO,
      });
      await openCashRegister(prismaB, w);
      const { portal, links, runs } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);

      const antes = await portal.read(run);
      const porta = stopOf(antes, s.deliveryId).payment;
      // As ocorrencias (Entregas V3 4.5) sao anunciadas ao lado.
      expect(antes.capabilities).toEqual({
        doorPaymentV2: true,
        incidents: true,
      });
      expect(porta).toMatchObject({
        state: 'DUE',
        dueCents: TOTAL,
        basis: { dueCents: TOTAL, state: 'DUE', declarationRevision: null },
        declaration: null,
      });

      const intentId = newIntent();
      const resposta = await portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [
              { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
              { method: 'DEBIT_MACHINE', amountCents: 4_000 },
            ],
          },
        }),
        v2Key('deliver', s, intentId),
      );
      expect(resposta.command.outcome).toBe('applied');

      // A REVISAO 1, com o que foi dito — e a base que o motoboy viu.
      const [linha] = await declarations(prismaB, tenantId, s.deliveryId);
      expect(linha).toMatchObject({
        runId: s.runId,
        attemptNo: 1,
        courierId: s.courierId,
        revision: 1,
        supersedesId: null,
        source: 'COURIER',
        actor: `courier:${s.courierId}`,
        intentId,
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
          { method: 'DEBIT_MACHINE', amountCents: 4_000, tenderedCents: null },
        ],
        receivedCents: TOTAL,
        cashAmountCents: 3_000,
        cashTenderedCents: 5_000,
        changeCents: 2_000,
        basisDueCents: TOTAL,
        basisState: 'DUE',
        basisRevision: null,
        dueAtAcceptCents: TOTAL,
      });
      // O split nao cabe nas colunas antigas: a projecao fica NULA (nunca uma
      // forma so, que o recolhimento de antes leria como o todo).
      const entregue = await stopRow(prismaB, tenantId, s.deliveryId);
      expect(entregue).toMatchObject({
        status: 'DELIVERED',
        settledAt: null,
        paymentStatus: 'PENDING',
        courierDeclaredPaymentMethod: null,
        courierDeclaredTenderedCents: null,
      });
      expect(entregue.courierDeclaredAt?.getTime()).toBe(
        linha.createdAt.getTime(),
      );
      // DECLARACAO NAO E RECEBIMENTO (PAY04 tambem vale aqui).
      await expectNoMoney(prismaB, tenantId, s.billId);
      await expectMovements(prismaB, tenantId, s.itemIds);

      // A REVISAO DO PORTAL SUBIU, e a vista mostra a declaracao.
      const depois = await portal.read(run);
      expect(depois.sync.revision).toBeGreaterThan(antes.sync.revision);
      expect(stopOf(depois, s.deliveryId).payment).toMatchObject({
        basis: { dueCents: TOTAL, state: 'DUE', declarationRevision: 1 },
        declaration: {
          id: linha.id,
          revision: 1,
          outcome: 'RECEIVED',
          receivedCents: TOTAL,
          changeCents: 2_000,
          correctable: true,
        },
      });

      // O RECOLHER, SEM RESOLUCAO NENHUMA: a declaracao decide as partes.
      const visto = await runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        eligible: true,
        unknown: [],
        cashSalesCents: 3_000,
        changeFundCents: FUNDO,
        expectedCashCents: 3_000 + FUNDO,
        electronic: [
          {
            deliveryId: s.deliveryId,
            method: 'DEBIT_MACHINE',
            cents: 4_000,
            declared: true,
          },
        ],
      });
      await runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      const recebimentos = await prismaB.externalPaymentRecord.findMany({
        where: { tenantId, billId: s.billId },
        orderBy: { amountCents: 'asc' },
        select: {
          method: true,
          amountCents: true,
          tenderedCents: true,
          changeCents: true,
        },
      });
      expect(recebimentos).toEqual([
        {
          method: PaymentMethod.CASH,
          amountCents: 3_000,
          tenderedCents: 5_000,
          changeCents: 2_000,
        },
        {
          method: PaymentMethod.DEBIT_MACHINE,
          amountCents: 4_000,
          tenderedCents: 4_000,
          changeCents: 0,
        },
      ]);
      const conta = await prismaB.bill.findFirstOrThrow({
        where: { id: s.billId, tenantId },
        select: { paidCents: true, status: true },
      });
      expect(conta).toEqual({ paidCents: TOTAL, status: 'CLOSED' });
      expect(
        (await stopRow(prismaB, tenantId, s.deliveryId)).settledAt,
      ).not.toBeNull();
      // ESTOQUE UMA VEZ SO: a baixa do Recolher nao debita de novo.
      await expectMovements(prismaB, tenantId, s.itemIds);

      // D2: depois do acerto a correcao e da loja.
      const tarde = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, tarde, 1, [
                { method: 'CREDIT_MACHINE', amountCents: TOTAL },
              ]),
              v2Key('payment', s, tarde),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'COURIER_DECLARATION_NOT_CORRECTABLE',
          reason: 'SETTLED',
        },
      });
      expect(await declarations(prismaB, tenantId, s.deliveryId)).toHaveLength(
        1,
      );
    },
  );

  // =======================================================================
  // PAY04 — nao recebi
  // =======================================================================

  ti(
    'V3-PAY04: NOT_RECEIVED conclui a entrega (pedido, estoque) sem recebimento; o Recolher planeja NOT_RECEIVED sem resolucao e fica pendente',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      const { portal, links, runs } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);
      const porta = stopOf(await portal.read(run), s.deliveryId).payment;

      const intentId = newIntent();
      await portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId,
          paymentBasis: porta.basis,
          payment: { outcome: 'NOT_RECEIVED', reasonCode: 'CUSTOMER_REFUSED' },
        }),
        v2Key('deliver', s, intentId),
      );

      expect(await declarations(prismaB, tenantId, s.deliveryId)).toEqual([
        expect.objectContaining({
          outcome: 'NOT_RECEIVED',
          reasonCode: 'CUSTOMER_REFUSED',
          parts: [],
          receivedCents: 0,
          cashAmountCents: 0,
          changeCents: 0,
        }),
      ]);
      // O FATO FISICO aconteceu: pedido entregue e um SALE por item.
      expect(await stopRow(prismaB, tenantId, s.deliveryId)).toMatchObject({
        status: 'DELIVERED',
        settledAt: null,
        courierDeclaredPaymentMethod: null,
      });
      const pedido = await prismaB.order.findFirstOrThrow({
        where: { id: s.orderId, tenantId },
        select: { status: true },
      });
      expect(pedido.status).toBe('DELIVERED');
      await expectMovements(prismaB, tenantId, s.itemIds);
      // O DINHEIRO NAO: nenhum recebimento, conta em zero.
      await expectNoMoney(prismaB, tenantId, s.billId);
      // A PENDENCIA NASCE AQUI (Entregas V3 4.5): a ocorrencia
      // PAYMENT_NOT_RECEIVED do sistema, na tentativa, ligada a declaracao. O
      // alerta de BILLS e da varredura (V3-INC07, delivery-incidents spec).
      const pendencias = await prismaB.deliveryIncident.findMany({
        where: { tenantId, deliveryId: s.deliveryId },
        select: {
          id: true,
          kind: true,
          source: true,
          status: true,
          reasonCode: true,
          runId: true,
          attemptNo: true,
        },
      });
      expect(pendencias).toEqual([
        {
          id: expect.any(String) as unknown,
          kind: 'PAYMENT_NOT_RECEIVED',
          source: 'SYSTEM',
          status: 'OPEN',
          reasonCode: 'CUSTOMER_REFUSED',
          runId: s.runId,
          attemptNo: 1,
        },
      ]);
      expect(
        (
          await prismaB.deliveryDoorDeclaration.findFirstOrThrow({
            where: { tenantId, deliveryId: s.deliveryId },
            select: { incidentId: true },
          })
        ).incidentId,
      ).toBe(pendencias[0].id);

      const visto = await runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        eligible: true,
        unknown: [],
        blockers: [],
        cashSalesCents: 0,
        electronic: [],
      });
      const recolhido = await runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(recolhido).toMatchObject({
        settlement: 'PENDING',
        settlementPendingReason: 'STOP_NOT_RECEIVED',
      });
      await expectNoMoney(prismaB, tenantId, s.billId);
      expect(
        (await stopRow(prismaB, tenantId, s.deliveryId)).settledAt,
      ).toBeNull();
      await expectMovements(prismaB, tenantId, s.itemIds);

      // D2: a corrida recolhida fecha a correcao do motoboy.
      const intent = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, intent, 1, [
                { method: 'CASH', amountCents: TOTAL },
              ]),
              v2Key('payment', s, intent),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'COURIER_DECLARATION_NOT_CORRECTABLE',
          reason: 'COLLECTED',
        },
      });
    },
  );

  // =======================================================================
  // A DECLARACAO NO RECIBO DA CORRIDA (Entregas V3 6.5 sobre 4.1-4.3)
  // =======================================================================

  ti(
    'recibo: a revisao do Recolher carrega a declaracao da porta que valia (a CORRIGIDA, por id e revisao); declarar e corrigir pelo /payment nao cria revisao do recibo, e a correcao depois do Recolher e recusada sem revisao nova',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, {
        intent: 'CASH_ON_DELIVERY',
        changeFundCents: FUNDO,
      });
      await openCashRegister(prismaB, w);
      const { portal, links, runs, delivery } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);
      const porta = stopOf(await portal.read(run), s.deliveryId).payment;

      const intentId = newIntent();
      await portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [
              { method: 'CASH', amountCents: TOTAL, tenderedCents: 10_000 },
            ],
          },
        }),
        v2Key('deliver', s, intentId),
      );
      // A correcao do motoboy (D2) pelo endpoint do 4.3: revisao 2.
      const fix = newIntent();
      await portal.payment(
        run,
        s.deliveryId,
        correction(s, fix, 1, [
          { method: 'CASH', amountCents: TOTAL, tenderedCents: 8_000 },
        ]),
        v2Key('payment', s, fix),
      );
      const lidas = await declarations(prismaB, tenantId, s.deliveryId);
      expect(lidas.map((d) => d.revision)).toEqual([1, 2]);

      // Declarar e corrigir a declaracao nao sao fatos de dinheiro: o recibo
      // so nasce no Recolher (secao 2.2), e nao ha revisao nenhuma ainda.
      expect(await receiptRevisions(prismaB, tenantId, s.runId)).toEqual([]);
      expect(
        (
          await prismaB.deliveryRun.findFirstOrThrow({
            where: { id: s.runId, tenantId },
            select: { receiptSeq: true },
          })
        ).receiptSeq,
      ).toBe(0);

      const visto = await runs.readRun(tenantId, w.branchId, s.runId);
      const recolhido = await runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      const [r1] = await receiptRevisions(prismaB, tenantId, s.runId);
      expect(r1.id).toBe(recolhido.receiptId);
      // A identidade da declaracao que o plano LEU (a revisao 2), no corpo.
      expect(readRevisionBody(r1.body)?.stops).toEqual([
        expect.objectContaining({
          deliveryId: s.deliveryId,
          declared: true,
          declaration: { id: lidas[1].id, revision: 2 },
        }),
      ]);

      // A projecao da equipe mostra a mesma identidade; a do entregador nao.
      const receipts = new DeliveryRunReceiptService(prismaB, delivery);
      const equipe = await receipts.receipt(
        tenantId,
        w.branchId,
        s.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(equipe.current.stops).toEqual([
        expect.objectContaining({
          deliveryId: s.deliveryId,
          declaration: { id: lidas[1].id, revision: 2 },
        }),
      ]);
      const doEntregador = await receipts.receipt(
        tenantId,
        w.branchId,
        s.runId,
        {
          kind: 'COURIER',
          courierId: s.courierId,
        },
      );
      expect(doEntregador.current.stops[0]).not.toHaveProperty('declaration');

      // Depois do Recolher a correcao e da loja: recusada, sem revisao nova.
      const tarde = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, tarde, 2, [{ method: 'CASH', amountCents: TOTAL }]),
              v2Key('payment', s, tarde),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'COURIER_DECLARATION_NOT_CORRECTABLE' },
      });
      expect(await receiptRevisions(prismaB, tenantId, s.runId)).toHaveLength(
        1,
      );
      expect(await declarations(prismaB, tenantId, s.deliveryId)).toHaveLength(
        2,
      );
    },
  );

  ti(
    'recibo: o fechamento pelo caminho unitario (STOP_CLOSURE) carrega a declaracao relida pelo MESMO leitor do Recolher',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      await openCashRegister(prismaB, w);
      const { portal, links, delivery } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);
      const porta = stopOf(await portal.read(run), s.deliveryId).payment;
      const intentId = newIntent();
      await portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [
              { method: 'CASH', amountCents: TOTAL, tenderedCents: 10_000 },
            ],
          },
        }),
        v2Key('deliver', s, intentId),
      );
      const [declaracao] = await declarations(prismaB, tenantId, s.deliveryId);

      // A volta e a baixa pela unidade: a corrida fecha sem Recolher.
      await delivery.confirmReturn(
        tenantId,
        w.branchId,
        s.deliveryId,
        {},
        'operador-integration',
      );
      await delivery.completeDelivery(
        tenantId,
        w.branchId,
        s.deliveryId,
        { paymentMethod: 'CASH', tenderedCents: 10_000 },
        actor(w),
        `baixa-${randomUUID()}`,
      );
      const [fechamento] = await receiptRevisions(prismaB, tenantId, s.runId);
      expect(fechamento).toMatchObject({ seq: 1, kind: 'STOP_CLOSURE' });
      expect(readRevisionBody(fechamento.body)?.stops).toEqual([
        expect.objectContaining({
          deliveryId: s.deliveryId,
          declaration: { id: declaracao.id, revision: 1 },
        }),
      ]);
    },
  );

  // =======================================================================
  // PAY10 (servidor) — a base velha
  // =======================================================================

  ti(
    'V3-PAY10: a base velha e 409 COURIER_PAYMENT_BASIS_CHANGED com a base atual, sem escrita nenhuma; a intencao nova com a base atual conclui',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      const { portal, links } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);

      // O motoboy viu R$ 100,00; a conta e de R$ 70,00.
      const velha = newIntent();
      const chaveVelha = v2Key('deliver', s, velha);
      const recusa = await refusalOf(
        call(() =>
          portal.delivered(
            run,
            s.deliveryId,
            body({
              ...identity(s),
              intentId: velha,
              paymentBasis: {
                dueCents: 10_000,
                state: 'DUE',
                declarationRevision: null,
              },
              payment: {
                outcome: 'RECEIVED',
                parts: [{ method: 'CASH', amountCents: 10_000 }],
              },
            }),
            chaveVelha,
          ),
        ),
      );
      expect(recusa).toEqual({
        status: 409,
        body: expect.objectContaining({
          code: 'COURIER_PAYMENT_BASIS_CHANGED',
          current: { dueCents: TOTAL, state: 'DUE', declarationRevision: null },
          payment: expect.objectContaining({
            state: 'DUE',
            dueCents: TOTAL,
          }) as unknown,
        }) as unknown,
      });
      await expectUntouched(prismaB, tenantId, s, chaveVelha);

      // Sem pagamento numa porta que pede dinheiro, a base tambem e conferida.
      const semPagamento = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.delivered(
              run,
              s.deliveryId,
              body({
                ...identity(s),
                intentId: semPagamento,
                paymentBasis: {
                  dueCents: null,
                  state: 'PAID',
                  declarationRevision: null,
                },
              }),
              v2Key('deliver', s, semPagamento),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'COURIER_PAYMENT_BASIS_CHANGED' },
      });
      await expectUntouched(prismaB, tenantId, s);

      // O gesto seguinte e uma intencao NOVA, com a base atual.
      const nova = newIntent();
      const aceito = await portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId: nova,
          paymentBasis: {
            dueCents: TOTAL,
            state: 'DUE',
            declarationRevision: null,
          },
          payment: {
            outcome: 'RECEIVED',
            parts: [
              { method: 'CASH', amountCents: TOTAL, tenderedCents: 10_000 },
            ],
          },
        }),
        v2Key('deliver', s, nova),
      );
      expect(aceito.command.outcome).toBe('applied');
      // RECEBIDO DE UMA FORMA SO: a projecao de compatibilidade (revisao 1).
      expect(await stopRow(prismaB, tenantId, s.deliveryId)).toMatchObject({
        status: 'DELIVERED',
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
      });
    },
  );

  // =======================================================================
  // PAY06 — a porta e o pagamento que chegou, nas duas ordens
  // =======================================================================

  ti(
    'V3-PAY06 (a): o pagamento segura a conta; o Concluir espera, recebe 409 sem escrever nada, e a intencao nova conclui sem dinheiro',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      const gate = createGate();
      // O CAIXA congela ja segurando conta -> entrega (o recebimento e a
      // primeira escrita depois das duas travas).
      const caixa = buildServices(
        gatedPrisma(prismaA, gate, 'externalPaymentRecord', 'create'),
        prismaA,
      );
      const toque = buildServices(prismaB);
      const run = await courierRun(toque.links, w, s.courierId);
      const porta = stopOf(await toque.portal.read(run), s.deliveryId).payment;
      expect(porta.basis).toEqual({
        dueCents: TOTAL,
        state: 'DUE',
        declarationRevision: null,
      });

      const ladoPagamento = swallow(
        caixa.bills.registerPayment(
          actor(w),
          s.billId,
          { method: PaymentMethod.PIX_EXTERNAL, amountCents: TOTAL },
          `pagamento-${randomUUID()}`,
        ),
      );
      await gate.hit;
      const intentId = newIntent();
      const chave = v2Key('deliver', s, intentId);
      const ladoToque = swallow(
        toque.portal.delivered(
          run,
          s.deliveryId,
          body({
            ...identity(s),
            intentId,
            paymentBasis: porta.basis,
            payment: {
              outcome: 'RECEIVED',
              parts: [{ method: 'CASH', amountCents: TOTAL }],
            },
          }),
          chave,
        ),
      );
      // CONTENCAO DE VERDADE: o Concluir esta ESPERANDO a conta do pagamento.
      expect(await stillPending(ladoToque, 1_000)).toBe(true);
      gate.release();
      const [pagamento, toqueResultado] = await Promise.all([
        ladoPagamento,
        ladoToque,
      ]);
      expectNoFailure(pagamento);
      expect(asRefusal(toqueResultado)).toEqual({
        status: 409,
        body: expect.objectContaining({
          code: 'COURIER_PAYMENT_BASIS_CHANGED',
          current: { dueCents: null, state: 'PAID', declarationRevision: null },
        }) as unknown,
      });
      // ZERO ESCRITAS do toque: nem fato, nem declaracao, nem estoque.
      await expectUntouched(prismaB, tenantId, s, chave);

      // A intencao NOVA, com a base atual (pago), conclui — sem dinheiro.
      const nova = newIntent();
      const aceito = await toque.portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId: nova,
          paymentBasis: {
            dueCents: null,
            state: 'PAID',
            declarationRevision: null,
          },
        }),
        v2Key('deliver', s, nova),
      );
      expect(aceito.command.outcome).toBe('applied');
      expect(await stopRow(prismaB, tenantId, s.deliveryId)).toMatchObject({
        status: 'DELIVERED',
        courierDeclaredPaymentMethod: null,
      });
      expect(await declarations(prismaB, tenantId, s.deliveryId)).toEqual([]);
      await expectMovements(prismaB, tenantId, s.itemIds);
      // So o recebimento do pagamento — nenhum da porta.
      expect(
        await prismaB.externalPaymentRecord.findMany({
          where: { tenantId, billId: s.billId },
          select: { method: true, amountCents: true },
        }),
      ).toEqual([{ method: PaymentMethod.PIX_EXTERNAL, amountCents: TOTAL }]);
    },
  );

  ti(
    'V3-PAY06 (b): o Concluir segura as travas; o pagamento espera; os dois fatos ficam, e a Central ouve delivery.updated payment depois do commit',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      const gate = createGate();
      // O TOQUE congela na escrita da declaracao: conta e entrega travadas,
      // CAS feito, nada commitado.
      const toque = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryDoorDeclaration', 'create'),
        prismaA,
      );
      const caixa = buildServices(prismaB);
      const run = await courierRun(toque.links, w, s.courierId);
      const porta = stopOf(await toque.portal.read(run), s.deliveryId).payment;

      const intentId = newIntent();
      const ladoToque = swallow(
        toque.portal.delivered(
          run,
          s.deliveryId,
          body({
            ...identity(s),
            intentId,
            paymentBasis: porta.basis,
            payment: {
              outcome: 'RECEIVED',
              parts: [{ method: 'CASH', amountCents: TOTAL }],
            },
          }),
          v2Key('deliver', s, intentId),
        ),
      );
      await gate.hit;
      const ladoPagamento = swallow(
        caixa.bills.registerPayment(
          actor(w),
          s.billId,
          { method: PaymentMethod.PIX_EXTERNAL, amountCents: TOTAL },
          `pagamento-${randomUUID()}`,
        ),
      );
      expect(await stillPending(ladoPagamento, 1_000)).toBe(true);
      // Nenhum aviso de pagamento antes do commit dele.
      expect(paymentNotices(caixa.realtime)).toEqual([]);
      gate.release();
      const [toqueResultado, pagamento] = await Promise.all([
        ladoToque,
        ladoPagamento,
      ]);
      expectNoFailure(toqueResultado);
      expectNoFailure(pagamento);

      // OS DOIS FATOS: a declaracao em dinheiro e o recebimento na conta.
      expect(await declarations(prismaB, tenantId, s.deliveryId)).toEqual([
        expect.objectContaining({ outcome: 'RECEIVED', receivedCents: TOTAL }),
      ]);
      expect(
        await prismaB.externalPaymentRecord.findMany({
          where: { tenantId, billId: s.billId },
          select: { method: true, amountCents: true },
        }),
      ).toEqual([{ method: PaymentMethod.PIX_EXTERNAL, amountCents: TOTAL }]);
      await expectMovements(prismaB, tenantId, s.itemIds);
      expect(paymentNotices(caixa.realtime)).toEqual([
        [
          tenantId,
          w.branchId,
          'delivery.updated',
          { deliveryOrderId: s.deliveryId, transition: 'payment' },
        ],
      ]);
      // A vista diz o que prova. O conflito (a varredura abre
      // PAYMENT_CONFLICT; o Recolher planeja DOUBLE_PAID e guarda a custodia)
      // e provado em `door-payment-conflict.integration.spec.ts` (4.4).
      expect(
        stopOf(await caixa.portal.read(run), s.deliveryId).payment,
      ).toMatchObject({
        state: 'PAID',
        declaration: { revision: 1, outcome: 'RECEIVED' },
      });
    },
  );

  // =======================================================================
  // PAY09 — a politica da loja e do parceiro
  // =======================================================================

  ti(
    'V3-PAY09: forma que a loja nao aceita (v2 e legado), parceiro pre-pago e PIX_ONLINE: 400 sem linha, sem fato e sem recibo COMPLETED',
    async () => {
      const w = await seedWorld(prismaB, tenantId, {
        publicOrderAcceptsPixOnDelivery: false,
      });
      const s = await seedStop(prismaB, w, { intent: 'PIX_ON_DELIVERY' });
      const { portal, links } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);
      const porta = stopOf(await portal.read(run), s.deliveryId).payment;
      // A tela nem oferece a forma desligada.
      expect(porta.allowedMethods).toEqual([
        'CASH',
        'CREDIT_MACHINE',
        'DEBIT_MACHINE',
      ]);

      const intentId = newIntent();
      const chave = v2Key('deliver', s, intentId);
      await expect(
        refusalOf(
          call(() =>
            portal.delivered(
              run,
              s.deliveryId,
              body({
                ...identity(s),
                intentId,
                paymentBasis: porta.basis,
                payment: {
                  outcome: 'RECEIVED',
                  parts: [{ method: 'PIX_EXTERNAL', amountCents: TOTAL }],
                },
              }),
              chave,
            ),
          ),
        ),
      ).resolves.toEqual({
        status: 400,
        body: {
          code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
          method: 'PIX_EXTERNAL',
          allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
          message: 'Esta loja não recebe Pix na entrega.',
        },
      });
      await expectUntouched(prismaB, tenantId, s, chave);

      // O CORPO LEGADO nao contorna a politica.
      const legado = `courier.delivered.${s.deliveryId}`;
      await expect(
        refusalOf(
          call(() =>
            portal.delivered(
              run,
              s.deliveryId,
              body({ ...identity(s), paymentMethod: 'PIX_EXTERNAL' }),
              legado,
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 400,
        body: {
          code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
          message: 'Esta loja não recebe Pix na entrega.',
        },
      });
      await expectUntouched(prismaB, tenantId, s, legado);

      // PIX_ONLINE nao e forma da porta: 400 de validacao, antes do kernel.
      await expect(
        validated({
          ...identity(s),
          intentId: newIntent(),
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'PIX_ONLINE', amountCents: TOTAL }],
          },
        }).catch((error: unknown) =>
          error instanceof HttpException ? error.getStatus() : error,
        ),
      ).resolves.toBe(400);

      // O PARCEIRO PRE-PAGO: quem responde pelo pagamento e o iFood.
      const ifood = await seedStop(prismaB, w, {
        origin: 'IFOOD',
        intent: null,
        ifoodPrepaid: true,
      });
      const runIfood = await courierRun(links, w, ifood.courierId);
      const portaIfood = stopOf(
        await portal.read(runIfood),
        ifood.deliveryId,
      ).payment;
      expect(portaIfood).toMatchObject({
        state: 'PARTNER',
        allowedMethods: [],
      });
      const intentIfood = newIntent();
      const chaveIfood = v2Key('deliver', ifood, intentIfood);
      await expect(
        refusalOf(
          call(() =>
            portal.delivered(
              runIfood,
              ifood.deliveryId,
              body({
                ...identity(ifood),
                intentId: intentIfood,
                paymentBasis: portaIfood.basis,
                payment: {
                  outcome: 'RECEIVED',
                  parts: [{ method: 'CASH', amountCents: TOTAL }],
                },
              }),
              chaveIfood,
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 400,
        body: { code: 'COURIER_PAYMENT_PARTNER_AUTHORITY' },
      });
      await expectUntouched(prismaB, tenantId, ifood, chaveIfood);
    },
  );

  // =======================================================================
  // A borda: formatos misturados e a intencao da chave
  // =======================================================================

  ti(
    'a borda recusa antes do kernel: legado + pagamento (AMBIGUOUS), pagamento sem base, base sem intencao, intencao de outra chave',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      const { portal, links } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);
      const basis = {
        dueCents: TOTAL,
        state: 'DUE',
        declarationRevision: null,
      };
      const payment = {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: TOTAL }],
      };
      const intentId = newIntent();
      const chave = v2Key('deliver', s, intentId);
      const casos: Array<[Record<string, unknown>, string, string]> = [
        [
          { intentId, paymentBasis: basis, payment, paymentMethod: 'CASH' },
          chave,
          'COURIER_DECLARATION_AMBIGUOUS',
        ],
        [{ intentId, payment }, chave, 'COURIER_PAYMENT_BASIS_REQUIRED'],
        [{ paymentBasis: basis, payment }, chave, 'COURIER_INTENT_REQUIRED'],
        [
          { intentId, paymentBasis: basis, payment },
          v2Key('deliver', s, newIntent()),
          'IDEMPOTENCY_KEY_INTENT_MISMATCH',
        ],
      ];
      for (const [extra, key, code] of casos) {
        await expect(
          refusalOf(
            call(() =>
              portal.delivered(
                run,
                s.deliveryId,
                body({ ...identity(s), ...extra }),
                key,
              ),
            ),
          ),
        ).resolves.toMatchObject({ status: 400, body: { code } });
      }
      // Nada chegou ao kernel: nenhum recibo, nenhuma escrita.
      expect(await prismaB.idempotencyKey.count({ where: { tenantId } })).toBe(
        0,
      );
      await expectUntouched(prismaB, tenantId, s);
    },
  );

  // =======================================================================
  // D2 — a correcao pela revisao
  // =======================================================================

  ti(
    'D2: a correcao grava a revisao seguinte (supersedes), a projecao a acompanha, a revisao do portal sobe; CAS pela revisao, replay sem linha nova, teto de tres',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CARD_ON_DELIVERY' });
      const { portal, links } = buildServices(prismaB);
      const run = await courierRun(links, w, s.courierId);

      // Ainda na rua: nao ha o que corrigir.
      const cedo = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, cedo, null, [
                { method: 'CREDIT_MACHINE', amountCents: TOTAL },
              ]),
              v2Key('payment', s, cedo),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'COURIER_DECLARATION_NOT_CORRECTABLE',
          reason: 'NOT_DELIVERED',
        },
      });

      const porta = stopOf(await portal.read(run), s.deliveryId).payment;
      const primeira = newIntent();
      await portal.delivered(
        run,
        s.deliveryId,
        body({
          ...identity(s),
          intentId: primeira,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'CREDIT_MACHINE', amountCents: TOTAL }],
          },
        }),
        v2Key('deliver', s, primeira),
      );
      const r1 = await stopRow(prismaB, tenantId, s.deliveryId);
      expect(r1.courierDeclaredPaymentMethod).toBe('CREDIT_MACHINE');
      const vista1 = await portal.read(run);

      // "Era debito": a revisao 2, a partir da 1.
      const segunda = newIntent();
      const chaveSegunda = v2Key('payment', s, segunda);
      const corpoSegunda = correction(s, segunda, 1, [
        { method: 'DEBIT_MACHINE', amountCents: TOTAL },
      ]);
      const corrigido = await portal.payment(
        run,
        s.deliveryId,
        corpoSegunda,
        chaveSegunda,
      );
      expect(corrigido.command.outcome).toBe('applied');
      const [rev1, rev2] = await declarations(prismaB, tenantId, s.deliveryId);
      expect(rev2).toMatchObject({
        revision: 2,
        supersedesId: rev1.id,
        intentId: segunda,
        basisRevision: 1,
        parts: [
          { method: 'DEBIT_MACHINE', amountCents: TOTAL, tenderedCents: null },
        ],
      });
      const r2 = await stopRow(prismaB, tenantId, s.deliveryId);
      expect(r2.courierDeclaredPaymentMethod).toBe('DEBIT_MACHINE');
      // `courierDeclaredAt` SO CRESCE — e e ele que sobe a revisao do portal.
      expect(r2.courierDeclaredAt!.getTime()).toBeGreaterThan(
        r1.courierDeclaredAt!.getTime(),
      );
      const vista2 = await portal.read(run);
      expect(vista2.sync.revision).toBeGreaterThan(vista1.sync.revision);
      expect(stopOf(vista2, s.deliveryId).payment).toMatchObject({
        basis: { declarationRevision: 2 },
        declaration: { revision: 2, correctable: true },
      });
      // Dinheiro nenhum, estoque uma vez so.
      await expectNoMoney(prismaB, tenantId, s.billId);
      await expectMovements(prismaB, tenantId, s.itemIds);

      // O REENVIO da mesma intencao: o recibo, sem linha nova.
      const replay = await portal.payment(
        run,
        s.deliveryId,
        corpoSegunda,
        chaveSegunda,
      );
      expect(replay.command.outcome).toBe('replayed');
      expect(await declarations(prismaB, tenantId, s.deliveryId)).toHaveLength(
        2,
      );

      // O OUTRO APARELHO ainda na revisao 1: 409 com a atual, sem escrita.
      const velha = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, velha, 1, [
                { method: 'PIX_EXTERNAL', amountCents: TOTAL },
              ]),
              v2Key('payment', s, velha),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'COURIER_PAYMENT_BASIS_CHANGED',
          current: { declarationRevision: 2 },
        },
      });
      expect(await declarations(prismaB, tenantId, s.deliveryId)).toHaveLength(
        2,
      );

      // A intencao de OUTRA chave e 400 na borda.
      const errada = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, errada, 2, [
                { method: 'CASH', amountCents: TOTAL },
              ]),
              v2Key('payment', s, newIntent()),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 400,
        body: { code: 'IDEMPOTENCY_KEY_INTENT_MISMATCH' },
      });

      // A revisao 3 (dinheiro, com nota) e a ultima.
      const terceira = newIntent();
      await portal.payment(
        run,
        s.deliveryId,
        correction(s, terceira, 2, [
          { method: 'CASH', amountCents: TOTAL, tenderedCents: 10_000 },
        ]),
        v2Key('payment', s, terceira),
      );
      expect(await stopRow(prismaB, tenantId, s.deliveryId)).toMatchObject({
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
      });
      const quarta = newIntent();
      await expect(
        refusalOf(
          call(() =>
            portal.payment(
              run,
              s.deliveryId,
              correction(s, quarta, 3, [
                { method: 'CREDIT_MACHINE', amountCents: TOTAL },
              ]),
              v2Key('payment', s, quarta),
            ),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'COURIER_DECLARATION_NOT_CORRECTABLE',
          reason: 'REVISION_LIMIT',
        },
      });
      const todas = await declarations(prismaB, tenantId, s.deliveryId);
      expect(todas.map((row) => [row.revision, row.supersedesId])).toEqual([
        [1, null],
        [2, todas[0].id],
        [3, todas[1].id],
      ]);
      expect(
        stopOf(await portal.read(run), s.deliveryId).payment.declaration,
      ).toMatchObject({ revision: 3, correctable: false });
    },
  );

  // =======================================================================
  // O unico escritor
  // =======================================================================

  it('recordDoorDeclarationWithin e o UNICO escritor de DeliveryDoorDeclaration (a revisao do portal depende disso)', () => {
    const root = join(__dirname, '..');
    const writers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          walk(path);
          continue;
        }
        if (!name.endsWith('.ts') || name.endsWith('.spec.ts')) continue;
        const text = readFileSync(path, 'utf8');
        const pattern =
          /deliveryDoorDeclaration\s*\.\s*(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\b/g;
        for (const match of text.matchAll(pattern)) {
          writers.push(
            `${relative(root, path).split(sep).join('/')}:${match[1]}`,
          );
        }
      }
    };
    walk(root);
    expect(writers.sort()).toEqual([
      'delivery/door-declaration-write.ts:create',
      // A limpeza do harness de jornada (banco descartavel), nao produto.
      'journey/journey-harness.ts:deleteMany',
      // A limpeza do mundo de teste da porta e das ocorrencias (4.4, banco
      // descartavel), nao produto.
      'testing/door-incident-world.ts:deleteMany',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

const TOTAL = 7_000;
const FUNDO = 3_000;

type World = {
  tenantId: string;
  branchId: string;
  stationId: string;
  productId: string;
  ingredientId: string;
};

type SeededStop = {
  courierId: string;
  runId: string;
  deliveryId: string;
  orderId: string;
  billId: string;
  itemIds: string[];
};

function actor(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

function newIntent(): string {
  return randomUUID().replaceAll('-', '');
}

/** A chave do envelope v2, como o portal a monta (`commandKey`). */
function v2Key(
  kind: 'deliver' | 'payment',
  s: SeededStop,
  intentId: string,
): string {
  return `courier.v2.${kind}.${s.runId}.${s.deliveryId}.1.${intentId}`;
}

function identity(s: SeededStop) {
  return { runId: s.runId, attempt: 1 };
}

/** O corpo como o `ValidationPipe` o entrega ao controller. */
function body(value: Record<string, unknown>): CourierDeliveredDeclarationDto {
  return value;
}

function correction(
  s: SeededStop,
  intentId: string,
  declarationRevision: number | null,
  parts: Array<{ method: string; amountCents: number; tenderedCents?: number }>,
) {
  return {
    ...identity(s),
    intentId,
    paymentBasis: { dueCents: TOTAL, state: 'DUE', declarationRevision },
    payment: { outcome: 'RECEIVED', parts },
  } as unknown as Parameters<CourierLinkPublicController['payment']>[2];
}

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

/** O corpo pelo MESMO pipe global da API (`api.bootstrap.ts`). */
function validated(value: Record<string, unknown>): Promise<unknown> {
  return pipe.transform(value, {
    type: 'body',
    metatype: CourierDeliveredDeclarationDto,
    data: '',
  });
}

/** O handler que recusa na borda lanca sincrono; aqui vira promessa. */
function call<T>(run: () => Promise<T>): Promise<T> {
  return Promise.resolve().then(run);
}

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
  settings: Record<string, boolean> | null = null,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina da Porta',
      slug: `porta-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  if (settings) {
    await prisma.branchSettings.create({
      data: { tenantId, branchId, ...settings },
    });
  }
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  const ingredientId = randomUUID();
  const productId = randomUUID();
  const recipeId = randomUUID();
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Insumo do prato',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(20),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Prato',
      priceCents: TOTAL,
    },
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
  return { tenantId, branchId, stationId, productId, ingredientId };
}

/**
 * Uma parada NA RUA (tentativa 1 de uma corrida), com pedido, comanda, item
 * `ON_ITEM_DELIVERED`, conta com a linha e — no link publico — o ticket com a
 * intencao de pagamento. `IFOOD` pre-pago ganha o vinculo do parceiro.
 */
async function seedStop(
  prisma: PrismaService,
  w: World,
  options: {
    intent?: PublicOrderPaymentIntent | null;
    origin?: 'PUBLIC_LINK' | 'IFOOD';
    ifoodPrepaid?: boolean;
    changeFundCents?: number;
  },
): Promise<SeededStop> {
  const { tenantId, branchId } = w;
  const courierId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: `Entregador ${courierId.slice(0, 4)}`,
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  const runId = randomUUID();
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId,
      branchId,
      courierId,
      dispatchedAt: new Date(Date.now() - 45 * 60_000),
      dispatchedBy: 'operador-despacho',
      changeFundCents: options.changeFundCents ?? null,
    },
  });
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin: options.origin ?? 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
  });
  const itemId = randomUUID();
  await prisma.orderItem.create({
    data: {
      id: itemId,
      tenantId,
      branchId,
      orderId,
      productId: w.productId,
      kitchenStationId: w.stationId,
      quantity: 1,
      unitPriceCents: TOTAL,
      status: OrderItemStatus.READY,
      stockTimingSnapshot: 'ON_ITEM_DELIVERED',
      recipeSnapshot: [
        {
          ingredientId: w.ingredientId,
          ingredientName: 'Insumo do prato',
          quantityPerUnit: '1',
          unitCostCents: 100,
        },
      ],
    },
  });
  await prisma.kitchenTicket.create({
    data: {
      tenantId,
      branchId,
      orderId,
      kitchenStationId: w.stationId,
      status: 'READY',
      readyAt: new Date(Date.now() - 30 * 60_000),
      items: { create: [{ orderItemId: itemId }] },
    },
  });
  const bill = await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      orderId,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
      paidCents: 0,
    },
    select: { id: true },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId: bill.id,
      nameSnapshot: 'Prato',
      quantity: 1,
      unitPriceCents: TOTAL,
      totalCents: TOTAL,
    },
  });
  const intent =
    options.intent === undefined ? 'CASH_ON_DELIVERY' : options.intent;
  if (intent !== null) {
    await prisma.publicOrderTicket.create({
      data: {
        tenantId,
        branchId,
        orderId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        channel: 'DELIVERY',
        status: 'ACCEPTED',
        customerName: 'Cliente',
        customerPhone: '11999990000',
        itemsSnapshot: [],
        subtotalCents: TOTAL,
        totalCents: TOTAL,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        paymentIntent: intent,
      },
    });
  }
  if (options.ifoodPrepaid) {
    const connection = await prisma.integrationConnection.create({
      data: {
        tenantId,
        branchId,
        provider: 'ifood',
        displayName: 'iFood da porta',
      },
      select: { id: true },
    });
    await prisma.channelOrderLink.create({
      data: {
        tenantId,
        branchId,
        connectionId: connection.id,
        merchantRef: 'merchant-porta',
        externalId: randomUUID(),
        orderId,
        externalStatus: 'CONFIRMED',
        authorityMode: 'CONTROL_PLANE_READ',
        sourceChecksum: 'checksum-porta',
        orderTiming: 'IMMEDIATE',
        prepaid: true,
      },
    });
  }
  const deliveryId = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#D-${randomUUID().slice(0, 4)}`,
      customerName: 'Cliente',
      addressLine: 'Rua Um, 100',
      latitude: -23.52,
      longitude: -46.63,
      items: [{ name: 'Prato', qty: 1 }],
      totalCents: TOTAL,
      courierId,
      runId,
      attemptNo: 1,
      routeSeq: 1,
      distanceMeters: 2_000,
      returnDistanceMeters: 2_000,
      dispatchedAt: new Date(Date.now() - 40 * 60_000),
      status: 'DISPATCHED',
      paymentStatus: 'PENDING',
      version: 1,
    },
  });
  return {
    courierId,
    runId,
    deliveryId,
    orderId,
    billId: bill.id,
    itemIds: [itemId],
  };
}

async function openCashRegister(prisma: PrismaService, w: World) {
  await prisma.cashRegister.create({
    data: {
      id: randomUUID(),
      tenantId: w.tenantId,
      branchId: w.branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
}

async function stopRow(
  prisma: PrismaService,
  tenantId: string,
  deliveryId: string,
) {
  return prisma.deliveryOrder.findFirstOrThrow({
    where: { id: deliveryId, tenantId },
    select: {
      status: true,
      settledAt: true,
      paymentStatus: true,
      courierReportedDeliveredAt: true,
      courierDeclaredPaymentMethod: true,
      courierDeclaredTenderedCents: true,
      courierDeclaredAt: true,
    },
  });
}

function declarations(
  prisma: PrismaService,
  tenantId: string,
  deliveryId: string,
) {
  return prisma.deliveryDoorDeclaration.findMany({
    where: { tenantId, deliveryId },
    orderBy: [{ attemptNo: 'asc' }, { revision: 'asc' }],
  });
}

/** As revisoes do recibo da corrida, na ordem. */
function receiptRevisions(
  prisma: PrismaService,
  tenantId: string,
  runId: string,
) {
  return prisma.deliveryRunReceiptRevision.findMany({
    where: { tenantId, runId },
    orderBy: { seq: 'asc' },
  });
}

/** Um movimento de consumo por item concluido — e nenhum a mais. */
async function expectMovements(
  prisma: PrismaService,
  tenantId: string,
  itemIds: string[],
) {
  const movimentos = await prisma.stockMovement.findMany({
    where: {
      tenantId,
      type: StockMovementType.SALE_CONSUMPTION,
      referenceId: { in: itemIds },
    },
    select: { referenceId: true },
  });
  expect(movimentos.map((m) => m.referenceId).sort()).toEqual(
    [...itemIds].sort(),
  );
}

/** A porta nao move dinheiro: nenhum recebimento, conta intocada. */
async function expectNoMoney(
  prisma: PrismaService,
  tenantId: string,
  billId: string,
) {
  expect(
    await prisma.externalPaymentRecord.count({ where: { tenantId, billId } }),
  ).toBe(0);
  expect(
    await prisma.bill.findFirstOrThrow({
      where: { id: billId, tenantId },
      select: { paidCents: true, status: true },
    }),
  ).toEqual({ paidCents: 0, status: 'PAYMENT_REQUESTED' });
}

/**
 * NADA ESCRITO: a parada continua na rua, sem declaracao, sem estoque, e o
 * recibo da chave (quando houve) nunca e COMPLETED.
 */
async function expectUntouched(
  prisma: PrismaService,
  tenantId: string,
  s: SeededStop,
  key?: string,
) {
  expect(await stopRow(prisma, tenantId, s.deliveryId)).toMatchObject({
    status: 'DISPATCHED',
    courierReportedDeliveredAt: null,
    courierDeclaredPaymentMethod: null,
    courierDeclaredAt: null,
    settledAt: null,
  });
  expect(await declarations(prisma, tenantId, s.deliveryId)).toEqual([]);
  expect(
    await prisma.stockMovement.count({
      where: {
        tenantId,
        type: StockMovementType.SALE_CONSUMPTION,
        referenceId: { in: s.itemIds },
      },
    }),
  ).toBe(0);
  if (key) {
    const journal = await prisma.idempotencyKey.findFirst({
      where: { tenantId, key },
      select: { status: true, response: true },
    });
    expect(journal?.status).not.toBe('COMPLETED');
    expect(journal?.response ?? null).toBeNull();
  }
}

function stopOf(view: CourierPortalView, deliveryId: string) {
  const stop = view.run.stops.find((item) => item.deliveryId === deliveryId);
  if (!stop) throw new Error(`parada ${deliveryId} fora da vista`);
  return stop;
}

function asRefusal(error: unknown) {
  if (error instanceof HttpException) {
    return { status: error.getStatus(), body: error.getResponse() };
  }
  throw error instanceof Error ? error : new Error(String(error));
}

/** A recusa HTTP do comando: status e corpo, como a tela os recebe. */
async function refusalOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return asRefusal(error);
  }
  throw new Error('o comando deveria ter sido recusado');
}

function paymentNotices(realtime: RealtimeService) {
  return (
    realtime.emitToBranch as jest.Mock<void, unknown[]>
  ).mock.calls.filter(
    ([, , event, data]) =>
      event === 'delivery.updated' &&
      (data as { transition?: string }).transition === 'payment',
  );
}

function corpo(visto: {
  collect: { summaryVersion: string; expectedCashCents: number | null };
}) {
  return {
    summaryVersion: visto.collect.summaryVersion,
    expectedCashCents: visto.collect.expectedCashCents,
  };
}

/** O link emitido pela Central, resolvido pelo guard DE VERDADE. */
async function courierRun(
  links: CourierLinkService,
  w: World,
  courierId: string,
): Promise<CourierRunContext> {
  const issued = await links.issue(actor(w), courierId);
  const token = issued.href.slice(issued.href.lastIndexOf('/') + 1);
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await new CourierLinkGuard(
    (links as unknown as { prisma: PrismaService }).prisma,
    guardContext,
  ).canActivate(context);
  return request.courierRun!;
}

/**
 * Servicos, kernel e controller — os mesmos objetos que o Nest monta. Com o
 * porteiro, os servicos falam com o Prisma dublado e os kernels com o de
 * verdade (`kernelPrisma`): a transacao ambiente e a dele, e o porteiro
 * intercepta so o metodo escolhido dentro dela.
 */
function buildServices(
  prisma: PrismaService,
  kernelPrisma: PrismaService = prisma,
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
      blockBillRequestWithPendingProduction: false,
      allowCourtesy: false,
      requireCourtesyReason: true,
      requireOpenCashRegisterForPayments: false,
      allowPartialPayments: true,
      allowOverpayment: false,
      allowDiscounts: true,
      requireDiscountReason: false,
      defaultDiscountLimitPercent: 100,
      serviceFeePercent: 0,
    }),
  } as unknown as SettingsService;
  const stock = new StockService(prisma, audit, realtime, settings);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(kernelPrisma),
  );
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    bills,
    new IdempotencyService(kernelPrisma),
    undefined,
    undefined,
    stock,
    NOOP_DOMAIN_EVENTS,
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-do-pagamento-da-porta',
    }),
    audit,
    realtime,
    delivery,
  );
  const runs = new DeliveryRunService(
    prisma,
    delivery,
    audit,
    realtime,
    new IdempotencyService(kernelPrisma),
  );
  return {
    links,
    portal: new CourierLinkPublicController(
      links,
      new IdempotencyService(kernelPrisma),
    ),
    runs,
    bills,
    realtime,
    delivery,
  };
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key in extra) return extra[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

// O porteiro de um lado so (o molde de
// `physical-completion-concurrency.integration.spec.ts`): o lado gated congela
// na primeira chamada do metodo escolhido, ja segurando as travas.

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((done) => (resolveHit = done));
  const released = new Promise<void>((done) => (resolveRelease = done));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}

type GatedDelegate = Record<string, (args: unknown) => Promise<unknown>>;

function gatedTx(
  tx: Prisma.TransactionClient,
  gate: Gate,
  model: string,
  method: string,
) {
  return new Proxy(tx, {
    get(target, property) {
      if (property !== model) {
        return Reflect.get(target, property, target) as unknown;
      }
      const delegate = Reflect.get(target, property, target) as GatedDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (innerProperty !== method) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (args: unknown) => {
            await gate.waitIfArmed();
            return inner[method](args);
          };
        },
      });
    },
  });
}

function gatedPrisma(
  prisma: PrismaService,
  gate: Gate,
  model: string,
  method: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (
        handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          maxWait?: number;
          timeout?: number;
          isolationLevel?: Prisma.TransactionIsolationLevel;
        },
      ) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, model, method)),
          options,
        );
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

function expectNoFailure(result: unknown) {
  if (result instanceof Error) {
    expect(result.message).not.toMatch(/deadlock|40P01/i);
    throw result;
  }
}

async function stillPending(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const pending = Symbol('pending');
  const result = await Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    new Promise<symbol>((done) => setTimeout(() => done(pending), ms)),
  ]);
  return result === pending;
}
