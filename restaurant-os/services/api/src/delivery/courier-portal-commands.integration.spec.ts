import { randomUUID } from 'node:crypto';
import { HttpException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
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
import {
  CourierLinkGuard,
  type CourierRunContext,
  type CourierRunRequest,
} from './courier-link.guard';
import {
  CourierLinkService,
  type CourierPortalView,
} from './courier-link.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(90_000);

const ESTOQUE_INICIAL = 20;
const PRECO = 3_000;
const CODIGO_DA_PORTA = '482915';
let guardContext: TenantContextService;

/**
 * OS COMANDOS DO PORTAL COM A TENTATIVA (Entregas V3 3.3), NO POSTGRES DE
 * VERDADE.
 *
 * Tudo aqui passa pelo controller publico e pelo kernel de idempotencia de
 * verdade, com o contexto que o `CourierLinkGuard` resolve de um link EMITIDO
 * pela Central (token real, hash conferido pelo guard) — nenhum contexto
 * montado a mao, nenhum JWT fabricado. O que se prova:
 *
 *   - V3-RUN03: a intencao de uma tentativa anterior recebe 409
 *     `COURIER_STOP_ATTEMPT_STALE` com o token VALIDO, nao escreve nada (nem a
 *     tentativa do codigo), e a intencao legitima da tentativa atual passa;
 *   - o portal antigo (sem tentativa): 409 `COURIER_CLIENT_OUTDATED` numa
 *     saida seguinte, e continua valendo na primeira saida e na linha legada;
 *   - V3-CMD01: o "Entreguei" commitou e o aparelho nao soube (timeout). O
 *     reenvio da MESMA intencao com o primeiro ainda nas travas recebe
 *     `IDEMPOTENCY_COMMAND_PENDING` (o incerto do portal), e depois do commit
 *     recebe o recibo (`replayed`) — efeito unico;
 *   - V3-CMD08: dois aparelhos, chaves diferentes, a MESMA tentativa, ao mesmo
 *     tempo: um fato so (um movimento por item), e os dois recebem a vista;
 *   - V3-CMD05 no servidor: o reenvio do codigo errado devolve a MESMA recusa
 *     sem gastar outra tentativa; um gesto novo e cobrado de novo;
 *   - o "Voltei" com a corrida fica dentro dela.
 */
describe('comandos do portal com a tentativa (integracao, Entregas V3 3.3)', () => {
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
    // Dois pools = dois aparelhos com transacoes de verdade ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Comandos do portal',
        slug: `comandos-portal-${randomUUID()}`,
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
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // =======================================================================
  // V3-RUN03 — a intencao antiga nao atinge a tentativa nova
  // =======================================================================

  ti(
    'V3-RUN03: a intencao da tentativa anterior recebe 409 com o token valido, nao escreve nada, e a da tentativa atual passa',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      // A entrega saiu, voltou e saiu DE NOVO: corrida R2, tentativa 2.
      const s = await seedStop(prismaB, w, {
        attemptNo: 2,
        deliveryCode: CODIGO_DA_PORTA,
      });
      // A corrida da tentativa 1 saiu ANTES da atual. Uma hora de saida
      // posterior diria que ele esteve na loja depois da R2 (regra do 5.1).
      const antiga = await seedDeliveryRun(
        prismaB,
        w,
        s.courierId,
        new Date(Date.now() - 180 * 60_000),
      );
      const { portal, links } = buildPortal(prismaB);
      const run = await courierRun(links, w, s.courierId);
      // O TOKEN E VALIDO: a vista abre, com a tentativa atual.
      const vista = await portal.read(run);
      expect(stopOf(vista, s.deliveryId).attempt).toEqual({
        runId: s.runId,
        no: 2,
      });
      const velha = { runId: antiga, attempt: 1 };
      const atual = { runId: s.runId, attempt: 2 };
      const recusaVelha = {
        status: 409,
        body: {
          code: 'COURIER_STOP_ATTEMPT_STALE',
          message:
            'Esta entrega mudou (outra tentativa ou corrida). Atualize a tela.',
          current: atual,
        },
      };

      // O "Conferir" da tentativa velha: recusado ANTES do codigo, e a
      // tentativa da porta NAO e gasta.
      await expect(
        refusalOf(
          portal.code(
            run,
            s.deliveryId,
            { code: '000000', ...velha },
            v2Key('code', velha.runId, s.deliveryId, 1),
          ),
        ),
      ).resolves.toEqual(recusaVelha);
      // "Cheguei" e "Entreguei" da tentativa velha, e a MESMA corrida com o
      // numero velho: todos recusados.
      await expect(
        refusalOf(
          portal.arrived(
            run,
            s.deliveryId,
            v2Key('arrive', velha.runId, s.deliveryId, 1),
            velha,
          ),
        ),
      ).resolves.toEqual(recusaVelha);
      await expect(
        refusalOf(
          portal.delivered(
            run,
            s.deliveryId,
            { runId: s.runId, attempt: 1 },
            v2Key('deliver', s.runId, s.deliveryId, 1),
          ),
        ),
      ).resolves.toEqual(recusaVelha);
      expect(await row(prismaB, tenantId, s.deliveryId)).toEqual({
        status: 'DISPATCHED',
        arrivedAt: null,
        courierReportedDeliveredAt: null,
        deliveryCodeAttempts: 0,
        deliveryCodeVerifiedAt: null,
      });
      await expectMovements(prismaB, tenantId, []);

      // A NOVA INTENCAO LEGITIMA, com a tentativa atual, passa normalmente.
      const chegou = await portal.arrived(
        run,
        s.deliveryId,
        v2Key('arrive', s.runId, s.deliveryId, 2),
        atual,
      );
      expect(chegou.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: s.deliveryId, ...atual },
      });
      const conferido = await portal.code(
        run,
        s.deliveryId,
        { code: CODIGO_DA_PORTA, ...atual },
        v2Key('code', s.runId, s.deliveryId, 2),
      );
      expect(conferido.command.outcome).toBe('applied');
      const entregue = await portal.delivered(
        run,
        s.deliveryId,
        atual,
        v2Key('deliver', s.runId, s.deliveryId, 2),
      );
      expect(entregue.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: s.deliveryId, ...atual },
      });
      expect(stopOf(entregue, s.deliveryId).status).toBe('DELIVERED');
      await expectMovements(prismaB, tenantId, s.itemIds);
    },
  );

  ti(
    'portal antigo (sem tentativa): 409 de tela desatualizada numa saida seguinte; primeira saida e linha legada continuam valendo',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const segunda = await seedStop(prismaB, w, { attemptNo: 2 });
      const { portal, links } = buildPortal(prismaB);
      const run = await courierRun(links, w, segunda.courierId);
      const desatualizada = {
        status: 409,
        body: {
          code: 'COURIER_CLIENT_OUTDATED',
          message:
            'Esta tela está desatualizada para esta entrega. Recarregue a página.',
        },
      };
      // As chaves DETERMINISTICAS do portal antigo, sem corpo.
      await expect(
        refusalOf(
          portal.arrived(
            run,
            segunda.deliveryId,
            `courier.arrived.${segunda.deliveryId}`,
          ),
        ),
      ).resolves.toEqual(desatualizada);
      await expect(
        refusalOf(
          portal.delivered(
            run,
            segunda.deliveryId,
            {},
            `courier.delivered.${segunda.deliveryId}`,
          ),
        ),
      ).resolves.toEqual(desatualizada);
      expect((await row(prismaB, tenantId, segunda.deliveryId)).status).toBe(
        'DISPATCHED',
      );
      await expectMovements(prismaB, tenantId, []);

      // A PRIMEIRA SAIDA (attemptNo 1) e a LINHA LEGADA (0): o portal antigo
      // continua entregando, com as mesmas chaves de sempre.
      for (const attemptNo of [1, 0]) {
        const s = await seedStop(prismaB, w, { attemptNo });
        const outro = await courierRun(links, w, s.courierId);
        const entregue = await portal.delivered(
          outro,
          s.deliveryId,
          {},
          `courier.delivered.${s.deliveryId}`,
        );
        expect(entregue.command).toEqual({
          outcome: 'applied',
          target: { deliveryId: s.deliveryId, runId: null, attempt: null },
        });
        expect((await row(prismaB, tenantId, s.deliveryId)).status).toBe(
          'DELIVERED',
        );
      }
    },
  );

  // =======================================================================
  // V3-CMD01 — o timeout depois do commit recupera o recibo
  // =======================================================================

  ti(
    'V3-CMD01: o reenvio da mesma intencao com o primeiro nas travas e PENDING; depois do commit e o recibo, com efeito unico',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { attemptNo: 1 });
      const gate = createGate();
      const aparelho = buildPortal(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
        new IdempotencyService(prismaA),
      );
      const reenvio = buildPortal(prismaB);
      const run = await courierRun(reenvio.links, w, s.courierId);
      const identidade = { runId: s.runId, attempt: 1 };
      // UMA intencao: a mesma chave e o mesmo corpo em todo envio.
      const chave = v2Key('deliver', s.runId, s.deliveryId, 1);
      const corpo = Object.freeze({
        ...identidade,
        paymentMethod: 'CASH' as const,
      });

      const primeiro = swallow(
        aparelho.portal.delivered(run, s.deliveryId, { ...corpo }, chave),
      );
      // O servidor ja gravou DELIVERED e segura conta -> entrega -> insumos;
      // do lado do celular, a espera estourou (timeout): ele nao sabe.
      await gate.hit;

      // Reenvio da MESMA intencao enquanto o primeiro ainda nao commitou: o
      // kernel espera a identidade e, passado o prazo dele, responde PENDING
      // — o que o portal trata como incerto, nunca como "nao registrado".
      await expect(
        refusalOf(
          reenvio.portal.delivered(run, s.deliveryId, { ...corpo }, chave),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'IDEMPOTENCY_COMMAND_PENDING' },
      });

      gate.release();
      const original = await primeiro;
      expectNoFailure(original);
      expect((original as CommandView).command.outcome).toBe('applied');

      // Depois do commit: o MESMO envelope recupera o recibo, sem reexecutar.
      const recuperado = await reenvio.portal.delivered(
        run,
        s.deliveryId,
        { ...corpo },
        chave,
      );
      expect(recuperado.command).toEqual({
        outcome: 'replayed',
        target: { deliveryId: s.deliveryId, ...identidade },
      });
      const parada = stopOf(recuperado, s.deliveryId);
      expect(parada.status).toBe('DELIVERED');
      expect(parada.payment.declared?.method).toBe('CASH');
      await expectMovements(prismaB, tenantId, s.itemIds);
      await expect(
        prismaB.idempotencyKey.findFirstOrThrow({
          where: { tenantId, key: chave },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: 'COMPLETED', attemptCount: 1 });
      // A mesma chave com OUTRA tentativa nao e o mesmo comando.
      await expect(
        refusalOf(
          reenvio.portal.delivered(
            run,
            s.deliveryId,
            { ...corpo, attempt: 2 },
            chave,
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'IDEMPOTENCY_FINGERPRINT_MISMATCH' },
      });
    },
  );

  // =======================================================================
  // V3-CMD08 — dois aparelhos, duas chaves, a mesma tentativa
  // =======================================================================

  ti(
    'V3-CMD08: dois aparelhos concluem a MESMA tentativa com chaves diferentes ao mesmo tempo: um fato, e os dois recebem a vista',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { attemptNo: 1, dishes: 2 });
      const gate = createGate();
      const um = buildPortal(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
        new IdempotencyService(prismaA),
      );
      const dois = buildPortal(prismaB);
      const run = await courierRun(dois.links, w, s.courierId);
      const identidade = { runId: s.runId, attempt: 1 };

      const ladoUm = swallow(
        um.portal.delivered(
          run,
          s.deliveryId,
          { ...identidade },
          v2Key('deliver', s.runId, s.deliveryId, 1),
        ),
      );
      // O primeiro aparelho ja segura conta -> entrega -> insumos.
      await gate.hit;
      const ladoDois = swallow(
        dois.portal.delivered(
          run,
          s.deliveryId,
          { ...identidade },
          v2Key('deliver', s.runId, s.deliveryId, 1),
        ),
      );
      // CONTENCAO DE VERDADE: o segundo esta ESPERANDO a trava do primeiro.
      expect(await stillPending(ladoDois, 1_000)).toBe(true);
      gate.release();

      const [resultadoUm, resultadoDois] = await Promise.all([
        ladoUm,
        ladoDois,
      ]);
      expectNoFailure(resultadoUm);
      expectNoFailure(resultadoDois);
      const vistas = [resultadoUm, resultadoDois] as CommandView[];
      expect(vistas.map((vista) => vista.command.outcome).sort()).toEqual([
        'already-applied',
        'applied',
      ]);
      // Os dois recebem o estado recuperavel: a MESMA parada entregue, com a
      // MESMA hora de porta.
      const [a, b] = vistas.map((vista) => stopOf(vista, s.deliveryId));
      expect(a.status).toBe('DELIVERED');
      expect(b.courierReportedDeliveredAt).toBe(a.courierReportedDeliveredAt);
      for (const vista of vistas) {
        expect(vista.command.target).toEqual({
          deliveryId: s.deliveryId,
          ...identidade,
        });
      }
      await expectMovements(prismaB, tenantId, s.itemIds);
    },
  );

  // V4-CMD07 / V4-CMD12: dois aparelhos concluem com codigo e pagamento V2.
  ti(
    'V4-CMD07/CMD12: codigo e pagamento V2 em dois aparelhos mantem um fato, uma declaracao e um consumo por item, inclusive nos retries',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, {
        attemptNo: 1,
        dishes: 2,
        deliveryCode: CODIGO_DA_PORTA,
      });
      const gate = createGate();
      const um = buildPortal(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
        new IdempotencyService(prismaA),
      );
      const dois = buildPortal(prismaB);
      const run = await courierRun(dois.links, w, s.courierId);
      const identidade = { runId: s.runId, attempt: 1 };
      const total = PRECO * s.itemIds.length;
      const initial = await Promise.all([
        um.portal.read(run),
        dois.portal.read(run),
      ]);
      for (const view of initial) {
        expect(view.capabilities.doorPaymentV2).toBe(true);
        expect(stopOf(view, s.deliveryId)).toMatchObject({
          requiresCode: true,
          status: 'DISPATCHED',
          payment: {
            state: 'DUE',
            basis: { dueCents: total, state: 'DUE', declarationRevision: null },
            declaration: null,
          },
        });
      }

      // Cada aparelho conserva seus dois envelopes, sem compartilhar chaves.
      const codeBody = Object.freeze({ code: CODIGO_DA_PORTA, ...identidade });
      const codeKeys = [
        v2Key('code', s.runId, s.deliveryId, 1),
        v2Key('code', s.runId, s.deliveryId, 1),
      ];
      const deliverKeys = [
        v2Key('deliver', s.runId, s.deliveryId, 1),
        v2Key('deliver', s.runId, s.deliveryId, 1),
      ];
      const bodies = deliverKeys.map((key, index) =>
        Object.freeze({
          ...identidade,
          intentId: key.split('.').at(-1)!,
          paymentBasis: {
            ...stopOf(initial[index], s.deliveryId).payment.basis,
          },
          payment: {
            outcome: 'RECEIVED' as const,
            parts: [
              {
                method: 'CASH' as const,
                amountCents: total,
                tenderedCents: total,
              },
            ],
          },
        }),
      );
      expect(new Set([...codeKeys, ...deliverKeys]).size).toBe(4);
      const codeViews = await Promise.all([
        um.portal.code(run, s.deliveryId, { ...codeBody }, codeKeys[0]),
        dois.portal.code(run, s.deliveryId, { ...codeBody }, codeKeys[1]),
      ]);
      expect(codeViews.map((view) => view.command.outcome).sort()).toEqual([
        'already-applied',
        'applied',
      ]);
      const verified = await row(prismaB, tenantId, s.deliveryId);
      expect(verified).toMatchObject({
        status: 'DISPATCHED',
        courierReportedDeliveredAt: null,
        deliveryCodeAttempts: 0,
      });
      expect(verified.deliveryCodeVerifiedAt).toBeInstanceOf(Date);
      expect(
        await prismaB.deliveryDoorDeclaration.count({ where: { tenantId } }),
      ).toBe(0);
      await expectMovements(prismaB, tenantId, []);

      const ladoUm = swallow(
        um.portal.delivered(
          run,
          s.deliveryId,
          { ...bodies[0] },
          deliverKeys[0],
        ),
      );
      let ladoDois: Promise<CommandView | Error> | undefined;
      try {
        await Promise.race([
          gate.hit,
          ladoUm.then((result) => {
            expectNoFailure(result);
            throw new Error(
              'A primeira conclusao nao atingiu a trava de estoque',
            );
          }),
        ]);
        // O primeiro escreveu fato/declaracao, mas nada vazou antes do commit.
        expect((await row(prismaB, tenantId, s.deliveryId)).status).toBe(
          'DISPATCHED',
        );
        expect(
          await prismaB.deliveryDoorDeclaration.count({ where: { tenantId } }),
        ).toBe(0);
        ladoDois = swallow(
          dois.portal.delivered(
            run,
            s.deliveryId,
            { ...bodies[1] },
            deliverKeys[1],
          ),
        );
        expect(await stillPending(ladoDois, 1_000)).toBe(true);
      } finally {
        gate.release();
      }
      expect(ladoDois).toBeDefined();
      const results = await Promise.all([ladoUm, ladoDois!]);
      for (const result of results) expectNoFailure(result);
      const deliveredViews = results as CommandView[];
      expect(deliveredViews.map((view) => view.command.outcome).sort()).toEqual(
        ['already-applied', 'applied'],
      );
      const completed = await row(prismaB, tenantId, s.deliveryId);
      expect(completed).toMatchObject({
        status: 'DELIVERED',
        deliveryCodeAttempts: 0,
        deliveryCodeVerifiedAt: verified.deliveryCodeVerifiedAt,
      });
      expect(completed.courierReportedDeliveredAt).toBeInstanceOf(Date);
      for (const view of deliveredViews) {
        expect(view.command.target).toEqual({
          deliveryId: s.deliveryId,
          ...identidade,
        });
        expect(stopOf(view, s.deliveryId)).toMatchObject({
          status: 'DELIVERED',
          requiresCode: false,
          courierReportedDeliveredAt:
            completed.courierReportedDeliveredAt!.toISOString(),
        });
      }

      const declaration = await prismaB.deliveryDoorDeclaration.findMany({
        where: { tenantId, deliveryId: s.deliveryId },
      });
      expect(declaration).toEqual([
        expect.objectContaining({
          runId: s.runId,
          attemptNo: 1,
          revision: 1,
          supersedesId: null,
          intentId: bodies[0].intentId,
          source: 'COURIER',
          outcome: 'RECEIVED',
          receivedCents: total,
          cashAmountCents: total,
          cashTenderedCents: total,
          changeCents: 0,
          basisDueCents: total,
          basisState: 'DUE',
          basisRevision: null,
        }),
      ]);
      await expectMovements(prismaB, tenantId, s.itemIds);
      const items = await prismaB.orderItem.findMany({
        where: { tenantId, id: { in: s.itemIds } },
        select: { status: true, stockConsumedAt: true },
      });
      expect(items).toHaveLength(2);
      for (const item of items) {
        expect(item.status).toBe(OrderItemStatus.DELIVERED);
        expect(item.stockConsumedAt).toBeInstanceOf(Date);
      }
      const stock = await prismaB.ingredient.findMany({
        where: {
          tenantId,
          id: { in: w.dishes.map((dish) => dish.ingredientId) },
        },
        select: { currentStock: true },
      });
      expect(stock.map((item) => Number(item.currentStock))).toEqual([19, 19]);

      // Reenvios exatos, inclusive pelo outro pool, recuperam os quatro recibos.
      const retries = await Promise.all([
        dois.portal.code(run, s.deliveryId, { ...codeBody }, codeKeys[0]),
        um.portal.code(run, s.deliveryId, { ...codeBody }, codeKeys[1]),
        dois.portal.delivered(
          run,
          s.deliveryId,
          { ...bodies[0] },
          deliverKeys[0],
        ),
        um.portal.delivered(
          run,
          s.deliveryId,
          { ...bodies[1] },
          deliverKeys[1],
        ),
      ]);
      for (const retry of retries)
        expect(retry.command.outcome).toBe('replayed');
      expect(await row(prismaB, tenantId, s.deliveryId)).toEqual(completed);
      expect(
        await prismaB.deliveryDoorDeclaration.findMany({
          where: { tenantId, deliveryId: s.deliveryId },
        }),
      ).toEqual(declaration);
      await expectMovements(prismaB, tenantId, s.itemIds);
      const journal = await prismaB.idempotencyKey.findMany({
        where: { tenantId, key: { in: [...codeKeys, ...deliverKeys] } },
        select: {
          status: true,
          attemptCount: true,
          requestHash: true,
          response: true,
        },
      });
      expect(journal).toHaveLength(4);
      for (const receipt of journal) {
        expect(receipt).toMatchObject({ status: 'COMPLETED', attemptCount: 1 });
        expect(receipt.requestHash).toMatch(/^[a-f0-9]{64}$/);
      }
      expect(JSON.stringify(journal)).not.toContain(CODIGO_DA_PORTA);

      // Concluir na porta nunca recebe na conta antes do Recolher da loja.
      expect(
        await prismaB.bill.findFirstOrThrow({
          where: { tenantId },
          select: { paidCents: true },
        }),
      ).toEqual({ paidCents: 0 });
      expect(
        await prismaB.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
      expect(await prismaB.cashMovement.count({ where: { tenantId } })).toBe(0);
      expect(await prismaB.cashWalletEntry.count({ where: { tenantId } })).toBe(
        0,
      );
      expect(await prismaB.paymentCharge.count({ where: { tenantId } })).toBe(
        0,
      );
      expect(
        await prismaB.deliveryOrder.findFirstOrThrow({
          where: { tenantId, id: s.deliveryId },
          select: { settledAt: true, paymentStatus: true },
        }),
      ).toEqual({ settledAt: null, paymentStatus: 'PENDING' });
    },
  );

  // =======================================================================
  // V3-CMD05 no servidor — o reenvio nao gasta, o gesto novo gasta
  // =======================================================================

  ti(
    'V3-CMD05: o reenvio do codigo errado devolve a MESMA recusa sem gastar tentativa; o gesto novo e cobrado',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, {
        attemptNo: 1,
        deliveryCode: CODIGO_DA_PORTA,
      });
      const { portal, links } = buildPortal(prismaB);
      const run = await courierRun(links, w, s.courierId);
      const identidade = { runId: s.runId, attempt: 1 };
      const gesto1 = v2Key('code', s.runId, s.deliveryId, 1);
      const errado = { code: '111111', ...identidade };
      const primeira = await refusalOf(
        portal.code(run, s.deliveryId, { ...errado }, gesto1),
      );
      expect(primeira).toMatchObject({
        status: 400,
        body: { code: 'DELIVERY_CODE_WRONG', restantes: 4 },
      });
      // A retentativa HTTP do MESMO gesto: a mesma recusa, letra por letra.
      await expect(
        refusalOf(portal.code(run, s.deliveryId, { ...errado }, gesto1)),
      ).resolves.toEqual(primeira);
      expect(
        (await row(prismaB, tenantId, s.deliveryId)).deliveryCodeAttempts,
      ).toBe(1);
      // UM GESTO NOVO (outra intencao, outra chave) e outra tentativa.
      await expect(
        refusalOf(
          portal.code(
            run,
            s.deliveryId,
            { ...errado },
            v2Key('code', s.runId, s.deliveryId, 1),
          ),
        ),
      ).resolves.toMatchObject({
        status: 400,
        body: { code: 'DELIVERY_CODE_WRONG', restantes: 3 },
      });
      expect(
        (await row(prismaB, tenantId, s.deliveryId)).deliveryCodeAttempts,
      ).toBe(2);
      // E o erro legitimo novo nao fica preso no recibo antigo: o gesto com o
      // codigo certo passa.
      const certo = await portal.code(
        run,
        s.deliveryId,
        { code: CODIGO_DA_PORTA, ...identidade },
        v2Key('code', s.runId, s.deliveryId, 1),
      );
      expect(certo.command.outcome).toBe('applied');
      expect(stopOf(certo, s.deliveryId).requiresCode).toBe(false);
      // O codigo nunca entra no journal: nem no recibo nem no fingerprint.
      const journal = await prismaB.idempotencyKey.findMany({
        where: { tenantId },
        select: { requestHash: true, response: true },
      });
      expect(JSON.stringify(journal)).not.toContain('111111');
      expect(JSON.stringify(journal)).not.toContain(CODIGO_DA_PORTA);
    },
  );

  // =======================================================================
  // "Voltei" dentro da corrida
  // =======================================================================

  ti(
    'Voltei com a corrida: a parada da corrida SEGUINTE nao bloqueia, e so esta corrida e carimbada',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      // Corrida 1: entregue, ainda sem volta. Corrida 2, do MESMO entregador,
      // ja na rua com uma parada sem relato.
      const primeira = await seedStop(prismaB, w, {
        attemptNo: 1,
        status: 'DELIVERED',
      });
      const segunda = await seedStop(prismaB, w, {
        attemptNo: 1,
        courierId: primeira.courierId,
      });
      const { portal, links } = buildPortal(prismaB);
      const run = await courierRun(links, w, primeira.courierId);

      // Sem a corrida (portal antigo): a parada da corrida 2 barra o relato.
      await expect(
        refusalOf(
          portal.returned(run, `courier.return.${primeira.deliveryId}`),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'COURIER_RUN_STOPS_PENDING' },
      });
      // Com a corrida 1: relatado, e so nela.
      const volta = await portal.returned(
        run,
        `courier.v2.return.${primeira.runId}.run.0.${randomUUID().replaceAll('-', '')}`,
        { runId: primeira.runId },
      );
      expect(volta.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: null, runId: primeira.runId, attempt: null },
      });
      const carimbos = await prismaB.deliveryOrder.findMany({
        where: {
          tenantId,
          id: { in: [primeira.deliveryId, segunda.deliveryId] },
        },
        select: { id: true, courierReportedReturnAt: true },
      });
      const carimbo = new Map(
        carimbos.map((item) => [item.id, item.courierReportedReturnAt]),
      );
      expect(carimbo.get(primeira.deliveryId)).not.toBeNull();
      expect(carimbo.get(segunda.deliveryId)).toBeNull();
      const corridas = await prismaB.deliveryRun.findMany({
        where: { tenantId, id: { in: [primeira.runId, segunda.runId] } },
        select: { id: true, courierReportedReturnAt: true },
      });
      const corrida = new Map(
        corridas.map((item) => [item.id, item.courierReportedReturnAt]),
      );
      expect(corrida.get(primeira.runId)).not.toBeNull();
      expect(corrida.get(segunda.runId)).toBeNull();
    },
  );
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

type CommandView = Awaited<ReturnType<CourierLinkPublicController['arrived']>>;

type World = {
  tenantId: string;
  branchId: string;
  stationId: string;
  dishes: Array<{ productId: string; ingredientId: string; name: string }>;
};

type SeededStop = {
  courierId: string;
  runId: string;
  deliveryId: string;
  itemIds: string[];
};

/** A chave do envelope v2, como o portal a monta (`commandKey`). */
function v2Key(
  kind: 'arrive' | 'deliver' | 'code',
  runId: string,
  deliveryId: string,
  attempt: number,
): string {
  return `courier.v2.${kind}.${runId}.${deliveryId}.${attempt}.${randomUUID().replaceAll('-', '')}`;
}

function actor(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina dos Comandos',
      slug: `comandos-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  const dishes: World['dishes'] = [];
  for (const name of ['Prato A', 'Prato B']) {
    const ingredientId = randomUUID();
    const productId = randomUUID();
    const recipeId = randomUUID();
    await prisma.ingredient.create({
      data: {
        id: ingredientId,
        tenantId,
        branchId,
        name: `Insumo ${name}`,
        unit: UnitOfMeasure.UNIT,
        currentStock: new Prisma.Decimal(ESTOQUE_INICIAL),
        minimumStock: new Prisma.Decimal(0),
        averageCostCents: 100,
      },
    });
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
    dishes.push({ productId, ingredientId, name });
  }
  return { tenantId, branchId, stationId, dishes };
}

async function seedDeliveryRun(
  prisma: PrismaService,
  w: World,
  courierId: string,
  dispatchedAt: Date = new Date(Date.now() - 90 * 60_000),
): Promise<string> {
  const runId = randomUUID();
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      courierId,
      dispatchedAt,
      dispatchedBy: 'operador-despacho',
    },
  });
  return runId;
}

/**
 * Uma parada na rua (ou entregue sem volta), com pedido, comanda, conta de
 * dinheiro na porta e itens de estoque `ON_ITEM_DELIVERED` — o que o fato do
 * "Entreguei" conclui. A tentativa e escrita direto na linha: o que se prova
 * aqui e a guarda, nao o despacho (que `courier-portal-revision` ja prova).
 */
async function seedStop(
  prisma: PrismaService,
  w: World,
  options: {
    attemptNo: number;
    courierId?: string;
    deliveryCode?: string;
    status?: 'DISPATCHED' | 'DELIVERED';
    dishes?: number;
  },
): Promise<SeededStop> {
  const { tenantId, branchId } = w;
  const courierId = options.courierId ?? randomUUID();
  if (!options.courierId) {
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
  }
  const runId = await seedDeliveryRun(prisma, w, courierId);
  const dishes = w.dishes.slice(0, options.dishes ?? 1);
  const total = PRECO * dishes.length;
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin: 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: total,
      totalCents: total,
    },
  });
  const itemIds: string[] = [];
  for (const dish of dishes) {
    const orderItemId = randomUUID();
    itemIds.push(orderItemId);
    await prisma.orderItem.create({
      data: {
        id: orderItemId,
        tenantId,
        branchId,
        orderId,
        productId: dish.productId,
        kitchenStationId: w.stationId,
        quantity: 1,
        unitPriceCents: PRECO,
        status: OrderItemStatus.READY,
        stockTimingSnapshot: 'ON_ITEM_DELIVERED',
        recipeSnapshot: [
          {
            ingredientId: dish.ingredientId,
            ingredientName: dish.name,
            quantityPerUnit: '1',
            unitCostCents: 100,
          },
        ],
      },
    });
  }
  await prisma.kitchenTicket.create({
    data: {
      tenantId,
      branchId,
      orderId,
      kitchenStationId: w.stationId,
      status: 'READY',
      readyAt: new Date(Date.now() - 30 * 60_000),
      items: { create: itemIds.map((orderItemId) => ({ orderItemId })) },
    },
  });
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
      subtotalCents: total,
      totalCents: total,
      menuEtag: 'etag',
      expiresAt: new Date(Date.now() + 60 * 60_000),
      sourceIpHash: 'hash',
      paymentIntent: 'CASH_ON_DELIVERY',
    },
  });
  const deliveryId = randomUUID();
  const dispatchedAt = new Date(Date.now() - 40 * 60_000);
  const delivered = options.status === 'DELIVERED';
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
      items: dishes.map((dish) => ({ name: dish.name, qty: 1 })),
      totalCents: total,
      courierId,
      runId,
      attemptNo: options.attemptNo,
      routeSeq: 1,
      distanceMeters: 2_000,
      returnDistanceMeters: 2_000,
      dispatchedAt,
      status: delivered ? 'DELIVERED' : 'DISPATCHED',
      paymentStatus: 'PENDING',
      ...(delivered
        ? {
            arrivedAt: dispatchedAt,
            deliveredAt: dispatchedAt,
            courierReportedDeliveredAt: dispatchedAt,
          }
        : {}),
      ...(options.deliveryCode
        ? { deliveryCode: options.deliveryCode, deliveryCodeReason: 'VALOR' }
        : {}),
      version: 1,
    },
  });
  return { courierId, runId, deliveryId, itemIds };
}

async function row(
  prisma: PrismaService,
  tenantId: string,
  deliveryId: string,
) {
  const found = await prisma.deliveryOrder.findFirstOrThrow({
    where: { id: deliveryId, tenantId },
    select: {
      status: true,
      arrivedAt: true,
      courierReportedDeliveredAt: true,
      deliveryCodeAttempts: true,
      deliveryCodeVerifiedAt: true,
    },
  });
  return found;
}

/** Um movimento de consumo por item concluido — e nenhum a mais. */
async function expectMovements(
  prisma: PrismaService,
  tenantId: string,
  itemIds: string[],
) {
  const movimentos = await prisma.stockMovement.findMany({
    where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
    select: { referenceId: true },
  });
  expect(movimentos.map((m) => m.referenceId).sort()).toEqual(
    [...itemIds].sort(),
  );
}

function stopOf(view: CourierPortalView, deliveryId: string) {
  const stop = view.run.stops.find((item) => item.deliveryId === deliveryId);
  if (!stop) throw new Error(`parada ${deliveryId} fora da vista`);
  return stop;
}

/** A recusa HTTP do comando: status e corpo, como a tela os recebe. */
async function refusalOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return { status: error.getStatus(), body: error.getResponse() };
    }
    throw error;
  }
  throw new Error('o comando deveria ter sido recusado');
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

/** Servico, kernel e controller — os mesmos objetos que o Nest monta. */
function buildPortal(
  prisma: PrismaService,
  kernel: IdempotencyService = new IdempotencyService(prisma),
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
    new IdempotencyService(prisma),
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
    new IdempotencyService(prisma),
    undefined,
    undefined,
    stock,
    NOOP_DOMAIN_EVENTS,
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-dos-comandos-do-portal',
    }),
    audit,
    realtime,
    delivery,
  );
  return { links, portal: new CourierLinkPublicController(links, kernel) };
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
