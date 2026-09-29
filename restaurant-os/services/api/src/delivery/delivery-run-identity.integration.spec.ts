import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { CourierStatus, DeliveryStatus } from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { MetricsService } from '../observability/metrics.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { legacyRunKey } from './delivery-run-collect';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

/**
 * A IDENTIDADE DA CORRIDA E O ESTADO FISICO, CONTRA O POSTGRES DE VERDADE
 * (Entregas V3, subpassos 5.0 e 5.1).
 *
 *   - V3-RUN01: duas corridas do mesmo entregador com a MESMA saida continuam
 *     duas no painel; o grupo legado misto nao e fundido com a corrida
 *     persistida; o gauge do legado conta os grupos.
 *   - V3-RUN07b: cancelar tudo com o motoboy na rua deixa a pessoa ON_ROUTE e
 *     a corrida no painel como RETURNING ate a presenca ser registrada.
 *   - V3-RUN09: `includeReturned` e o retorno legado por parada nao mudam a
 *     composicao da corrida.
 *   - Retrato unico: `runs[]` e `deliveries` saem do MESMO RepeatableRead — um
 *     escritor que commita entre as duas leituras nao produz corrida com
 *     parada de outro instante (coordenacao por portao, sem sleep).
 *   - V2-C07: despacho recusado com a corrida ON_ROUTE; com a corrida VOLTANDO
 *     exige `courierPresent`, que registra presenca e NADA de dinheiro;
 *     entregador disponivel despacha como sempre; a corrida de despacho
 *     concorrente nao produz duas saidas.
 *   - O otimizador escreve com tenant/filial/estado no WHERE e sobe `version`.
 */
describe('identidade da corrida e estado fisico (integracao, Entregas V3 5.1)', () => {
  let prisma: PrismaService;
  let prismaB: PrismaService;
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
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Identidade da corrida',
        slug: `run-identity-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      // As ocorrencias (Entregas V3 4.5) apontam para a entrega com chave
      // RESTRICT: o fio e a ocorrencia saem antes dela.
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // =======================================================================
  // V3-RUN01 — uma identidade por saida
  // =======================================================================

  ti(
    'RUN01: duas corridas do mesmo entregador com a MESMA saida sao duas no painel; o grupo legado misto nao se funde; o gauge conta o legado',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ON_ROUTE');
      const saida = new Date(Date.now() - 20 * 60_000);
      const r1 = await seedRun(prisma, f, f.courierId, saida);
      const r2 = await seedRun(prisma, f, f.courierId, saida);
      const a = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId: r1,
        dispatchedAt: saida,
        status: 'DISPATCHED',
        routeSeq: 1,
      });
      const b = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId: r2,
        dispatchedAt: saida,
        status: 'DISPATCHED',
        routeSeq: 1,
      });
      // O grupo MISTO: mesmo entregador e mesma saida, uma linha sem `runId`
      // (legado) e outra ligada a uma corrida persistida.
      const outro = await addCourier(prisma, f, 'ON_ROUTE');
      const saidaLegada = new Date(Date.now() - 50 * 60_000);
      const r3 = await seedRun(prisma, f, outro, saidaLegada);
      const x = await seedStop(prisma, f, {
        courierId: outro,
        runId: null,
        dispatchedAt: saidaLegada,
        status: 'DISPATCHED',
        routeSeq: 1,
      });
      const y = await seedStop(prisma, f, {
        courierId: outro,
        runId: r3,
        dispatchedAt: saidaLegada,
        status: 'DISPATCHED',
        routeSeq: 2,
      });

      const metrics = new MetricsService();
      const delivery = buildDelivery(prisma, { metrics });
      const snapshot = await delivery.mapSnapshot(tenantId, f.branchId, false);

      const composicao = Object.fromEntries(
        snapshot.runs.map((run) => [run.id, run.stopIds]),
      );
      expect(composicao).toEqual({
        [r1]: [a],
        [r2]: [b],
        [r3]: [y],
        [legacyRunKey(outro, saidaLegada)]: [x],
      });
      expect(snapshot.runs).toHaveLength(4);
      const legado = snapshot.runs.find((run) => run.legacy);
      expect(legado).toMatchObject({ courierId: outro, phase: 'ON_ROUTE' });
      expect(metrics.renderPrometheus()).toMatch(
        /^restaurant_os_delivery_legacy_run_groups 1$/m,
      );
    },
  );

  // =======================================================================
  // V3-RUN07b — cancelar tudo com a moto na rua
  // =======================================================================

  ti(
    'RUN07b: cancelar TODAS as paradas com o motoboy na rua deixa a pessoa ON_ROUTE, a corrida RETURNING no painel, e a presenca registrada fecha o ciclo',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'AVAILABLE');
      const a = await seedStop(prisma, f, { status: 'PENDING' });
      const b = await seedStop(prisma, f, { status: 'PENDING' });
      const delivery = buildDelivery(prisma);
      await delivery.assign(tenantId, f.branchId, a, f.courierId);
      await delivery.assign(tenantId, f.branchId, b, f.courierId);
      const despacho = await delivery.dispatch(tenantId, f.branchId, a);
      const runId = despacho.runId as string;
      expect(despacho.stops.map((stop) => stop.id).sort()).toEqual(
        [a, b].sort(),
      );

      const primeira = await delivery.cancelDelivery(
        tenantId,
        f.branchId,
        a,
        { reason: 'Cliente desistiu pelo telefone' },
        'gerente-integration',
      );
      const segunda = await delivery.cancelDelivery(
        tenantId,
        f.branchId,
        b,
        { reason: 'Endereco inexistente' },
        'gerente-integration',
      );
      expect(primeira.courierReleased).toBe(false);
      // A mercadoria das duas continua na moto: ninguem viu a pessoa voltar.
      expect(segunda.courierReleased).toBe(false);
      expect(await courierStatus(prisma, f)).toBe('ON_ROUTE');

      const snapshot = await delivery.mapSnapshot(tenantId, f.branchId, false);
      const corrida = snapshot.runs.find((run) => run.id === runId);
      expect(corrida).toMatchObject({
        phase: 'RETURNING',
        returnedAt: null,
        closedAt: null,
        // A composicao e a da saida, canceladas incluidas: a volta nao e
        // inventada e nenhuma parada some da corrida.
        stopIds: [a, b].sort((left, right) =>
          sortBySeq(despacho.stops, left, right),
        ),
      });
      // Nenhum destino cancelado virou visita.
      const linhas = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: f.branchId, id: { in: [a, b] } },
        select: { status: true, arrivedAt: true, runId: true },
      });
      expect(linhas).toEqual([
        { status: 'CANCELLED', arrivedAt: null, runId },
        { status: 'CANCELLED', arrivedAt: null, runId },
      ]);

      // A PRESENCA FECHA O CICLO: o Recolher de hoje registra a volta (sem
      // dinheiro nenhum a receber) e so entao a pessoa fica disponivel.
      const runs = buildRuns(prisma, delivery);
      await runs.collect(
        tenantId,
        f.branchId,
        runId,
        {
          summaryVersion: corrida!.collect.summaryVersion,
          expectedCashCents: corrida!.collect.expectedCashCents,
        },
        operador(f),
        `run07b-${randomUUID()}`,
        corrida!.version,
      );
      expect(await courierStatus(prisma, f)).toBe('AVAILABLE');
      const depois = await delivery.mapSnapshot(tenantId, f.branchId, false);
      expect(depois.runs.map((run) => run.id)).not.toContain(runId);
      const linha = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: runId, tenantId, branchId: f.branchId },
        select: { returnSource: true, closedAt: true },
      });
      expect(linha.returnSource).toBe('COLLECT');
      expect(linha.closedAt).not.toBeNull();
    },
  );

  // =======================================================================
  // V3-RUN09 — filtro e retorno legado nao mudam a corrida
  // =======================================================================

  ti(
    'RUN09: includeReturned true/false e o retorno legado por parada devolvem a MESMA composicao da corrida',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ON_ROUTE');
      const saida = new Date(Date.now() - 40 * 60_000);
      const entregue = new Date(saida.getTime() + 15 * 60_000);
      const runId = await seedRun(prisma, f, f.courierId, saida);
      const a = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId,
        dispatchedAt: saida,
        status: 'DELIVERED',
        routeSeq: 1,
        deliveredAt: entregue,
        courierReportedDeliveredAt: entregue,
        settledAt: entregue,
        paymentStatus: 'PAID',
      });
      const b = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId,
        dispatchedAt: saida,
        status: 'DISPATCHED',
        routeSeq: 2,
      });
      const delivery = buildDelivery(prisma);
      const corridaDe = async (includeReturned: boolean) => {
        const snapshot = await delivery.mapSnapshot(
          tenantId,
          f.branchId,
          includeReturned,
        );
        return snapshot.runs.find((run) => run.id === runId);
      };

      const antesSem = await corridaDe(false);
      const antesCom = await corridaDe(true);
      expect(antesSem?.stopIds).toEqual([a, b]);
      expect(antesCom).toEqual(antesSem);

      // O retorno LEGADO, parada a parada: A voltou, B continua na rua.
      await delivery.confirmReturn(tenantId, f.branchId, a, {}, 'operador');

      const depoisSem = await corridaDe(false);
      const depoisCom = await corridaDe(true);
      expect(depoisSem?.stopIds).toEqual([a, b]);
      expect(depoisCom).toEqual(depoisSem);
      expect(depoisSem?.phase).toBe('ON_ROUTE');
    },
  );

  // =======================================================================
  // O RETRATO UNICO — runs[] e deliveries do mesmo instante
  // =======================================================================

  ti(
    'um escritor que commita ENTRE a leitura das paradas e a das corridas nao produz corrida com parada de outro instante',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ON_ROUTE');
      const saida = new Date(Date.now() - 10 * 60_000);
      const runId = await seedRun(prisma, f, f.courierId, saida);
      const a = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId,
        dispatchedAt: saida,
        status: 'DISPATCHED',
        routeSeq: 1,
      });
      const agora = new Date();
      let escreveu = false;
      // O portao abre na PRIMEIRA leitura de corrida do instantaneo: ali as
      // paradas ja foram lidas. O "Entreguei" de outro processo commita
      // nesse intervalo, e so entao a leitura das corridas segue.
      const gated = gateFirstCall(prisma, 'deliveryRun', ['findMany'], () =>
        prismaB.deliveryOrder
          .updateMany({
            where: { id: a, tenantId, branchId: f.branchId },
            data: {
              status: 'DELIVERED',
              deliveredAt: agora,
              courierReportedDeliveredAt: agora,
              version: { increment: 1 },
            },
          })
          .then((result) => {
            escreveu = result.count === 1;
          }),
      );
      const snapshot = await buildDelivery(gated).mapSnapshot(
        tenantId,
        f.branchId,
        false,
      );
      expect(escreveu).toBe(true);

      const parada = snapshot.deliveries.find((item) => item.id === a);
      const corrida = snapshot.runs.find((run) => run.id === runId);
      // O MESMO instante: a parada ainda na rua nas duas projecoes.
      expect(parada?.status).toBe('DISPATCHED');
      expect(corrida?.phase).toBe('ON_ROUTE');
      expect(corrida?.collect.blockers).toContainEqual(
        expect.objectContaining({ code: 'STOP_PENDING', deliveryId: a }),
      );

      // E o instantaneo seguinte ve o fato novo nas duas.
      const seguinte = await buildDelivery(prisma).mapSnapshot(
        tenantId,
        f.branchId,
        false,
      );
      expect(seguinte.deliveries.find((item) => item.id === a)?.status).toBe(
        'DELIVERED',
      );
      expect(seguinte.runs.find((run) => run.id === runId)?.phase).toBe(
        'RETURNING',
      );
    },
  );

  // =======================================================================
  // V2-C07 — a nova saida fisica
  // =======================================================================

  ti(
    'C07: entregador com corrida ON_ROUTE nao sai de novo — 409 DELIVERY_COURIER_RUN_ACTIVE, nada gravado',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ON_ROUTE');
      const saida = new Date(Date.now() - 15 * 60_000);
      const anterior = await seedRun(prisma, f, f.courierId, saida);
      const naRua = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId: anterior,
        dispatchedAt: saida,
        status: 'DISPATCHED',
        routeSeq: 1,
      });
      const proxima = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
      });
      const antes = await retrato(prisma, f);

      const recusa = await refused(
        buildDelivery(prisma).dispatch(tenantId, f.branchId, proxima),
      );
      expect(recusa.status).toBe(409);
      expect(recusa.body).toMatchObject({
        code: 'DELIVERY_COURIER_RUN_ACTIVE',
        runId: anterior,
        openStops: [naRua],
      });
      expect(await retrato(prisma, f)).toEqual(antes);
    },
  );

  ti(
    'C07: corrida anterior VOLTANDO sem courierPresent -> 409 com mensagem legivel; com courierPresent registra presenca e NADA de dinheiro',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'ON_ROUTE');
      const saida = new Date(Date.now() - 45 * 60_000);
      const entregue = new Date(saida.getTime() + 20 * 60_000);
      const anterior = await seedRun(prisma, f, f.courierId, saida);
      const order = await seedOrderWithBill(prisma, f, 4_500);
      const entregueSemAcerto = await seedStop(prisma, f, {
        courierId: f.courierId,
        runId: anterior,
        dispatchedAt: saida,
        status: 'DELIVERED',
        routeSeq: 1,
        orderId: order.orderId,
        totalCents: 4_500,
        paymentMethod: 'CASH',
        deliveredAt: entregue,
        courierReportedDeliveredAt: entregue,
        returnDistanceMeters: 2_000,
        distanceMeters: 2_000,
      });
      const proxima = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
      });
      const delivery = buildDelivery(prisma);
      const antes = await retrato(prisma, f);

      const recusa = await refused(
        delivery.dispatch(tenantId, f.branchId, proxima),
      );
      expect(recusa.status).toBe(409);
      expect(recusa.body).toMatchObject({
        code: 'DELIVERY_COURIER_PRESENCE_REQUIRED',
        runId: anterior,
      });
      // A frase chega ao operador pela traducao de erro do painel: 4xx,
      // curta e sem cara de diagnostico.
      expect(String(recusa.body.message)).toMatch(/ainda n[aã]o voltou/i);
      expect(String(recusa.body.message).length).toBeLessThanOrEqual(240);
      expect(await retrato(prisma, f)).toEqual(antes);

      const saiu = await delivery.dispatch(
        tenantId,
        f.branchId,
        proxima,
        0,
        'operador-despacho',
        null,
        { courierPresent: true },
      );
      expect(saiu.runId).not.toBe(anterior);

      const linha = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: anterior, tenantId, branchId: f.branchId },
      });
      expect(linha.returnSource).toBe('DISPATCH_ATTESTED');
      expect(linha.returnedBy).toBe('operador-despacho');
      expect(linha.returnedAt).not.toBeNull();
      // A corrida continua aberta para o Recolher: presenca nao e dinheiro.
      expect(linha.closedAt).toBeNull();
      expect(linha.collectedAt).toBeNull();
      expect(linha.version).toBe(1);
      // A parada anterior e o dinheiro dela, byte a byte como estavam.
      const depois = await retrato(prisma, f);
      expect(depois.stops.get(entregueSemAcerto)).toEqual(
        antes.stops.get(entregueSemAcerto),
      );
      expect(depois.bills).toEqual(antes.bills);
      expect(depois.money).toEqual({
        externalPayments: 0,
        cashMovements: 0,
        cashWalletEntries: 0,
        paymentCharges: 0,
      });

      const snapshot = await delivery.mapSnapshot(tenantId, f.branchId, false);
      const fases = Object.fromEntries(
        snapshot.runs.map((run) => [run.id, run.phase]),
      );
      expect(fases).toEqual({
        [anterior]: 'AT_STORE',
        [saiu.runId!]: 'ON_ROUTE',
      });
    },
  );

  ti(
    'C07: entregador disponivel despacha como sempre — sem corrida, com a anterior fechada, ou com legado superado por saida posterior',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'AVAILABLE');
      const delivery = buildDelivery(prisma);

      // 1. Sem corrida nenhuma.
      const primeira = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
      });
      const r1 = await delivery.dispatch(tenantId, f.branchId, primeira);
      expect(r1.stops.map((stop) => stop.id)).toEqual([primeira]);

      // 2. A anterior fechada (recolhida) e a saida seguinte.
      await prisma.deliveryOrder.updateMany({
        where: { id: primeira, tenantId, branchId: f.branchId },
        data: {
          status: 'DELIVERED',
          deliveredAt: new Date(),
          settledAt: new Date(),
          returnedAt: new Date(),
        },
      });
      await prisma.deliveryRun.updateMany({
        where: { id: r1.runId!, tenantId, branchId: f.branchId },
        data: {
          returnedAt: new Date(),
          // Fechada pelo caminho unitario (baixa e retorno por parada).
          returnSource: 'LEGACY_STOP',
          closedAt: new Date(),
        },
      });
      await prisma.courier.updateMany({
        where: { id: f.courierId, tenantId, branchId: f.branchId },
        data: { status: 'AVAILABLE' },
      });
      const segunda = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
      });
      const r2 = await delivery.dispatch(tenantId, f.branchId, segunda);
      expect(r2.runId).not.toBe(r1.runId);

      // 3. LEGADO: uma corrida antiga entregue e nunca recolhida (dinheiro
      //    pendente, sem presenca) ANTES de r2. A saida de r2 prova que a
      //    pessoa esteve na loja depois dela: nao prende o despacho.
      const velha = await seedRun(
        prisma,
        f,
        f.courierId,
        new Date(Date.now() - 3 * 60 * 60_000),
      );
      await seedStop(prisma, f, {
        courierId: f.courierId,
        runId: velha,
        dispatchedAt: new Date(Date.now() - 3 * 60 * 60_000),
        status: 'DELIVERED',
        deliveredAt: new Date(Date.now() - 170 * 60_000),
      });
      await prisma.deliveryOrder.updateMany({
        where: { id: segunda, tenantId, branchId: f.branchId },
        data: {
          status: 'DELIVERED',
          deliveredAt: new Date(),
          settledAt: new Date(),
          returnedAt: new Date(),
        },
      });
      await prisma.deliveryRun.updateMany({
        where: { id: r2.runId!, tenantId, branchId: f.branchId },
        data: {
          returnedAt: new Date(),
          // Fechada pelo caminho unitario (baixa e retorno por parada).
          returnSource: 'LEGACY_STOP',
          closedAt: new Date(),
        },
      });
      await prisma.courier.updateMany({
        where: { id: f.courierId, tenantId, branchId: f.branchId },
        data: { status: 'AVAILABLE' },
      });
      const terceira = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
      });
      const r3 = await delivery.dispatch(tenantId, f.branchId, terceira);
      expect(r3.stops.map((stop) => stop.id)).toEqual([terceira]);
      // A velha nao ganhou presenca inventada: continua como estava.
      const linhaVelha = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: velha, tenantId, branchId: f.branchId },
        select: { returnedAt: true, returnSource: true },
      });
      expect(linhaVelha).toEqual({ returnedAt: null, returnSource: null });
    },
  );

  ti(
    'C07 sob concorrencia: a saida que commita entre a checagem e a escrita de outra NAO produz duas corridas na rua',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'AVAILABLE');
      const x = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
      });
      const y = await seedStop(prisma, f, { status: 'PENDING' });
      const primeiraTravada = createGate();
      const segundaTravada = createGate();
      // D1 le a fila {x} e para ANTES de criar a corrida, dentro da transacao.
      const d1Service = buildDelivery(
        gateFirstCall(prismaB, 'deliveryRun', ['create'], () =>
          primeiraTravada.waitIfArmed(),
        ),
      );
      const d1 = swallow(d1Service.dispatch(tenantId, f.branchId, x));
      await primeiraTravada.hit;
      // y e atribuida DEPOIS da leitura de D1: as filas nao se cruzam.
      await buildDelivery(prisma).assign(tenantId, f.branchId, y, f.courierId);
      // D2 passa pela checagem (D1 ainda nao commitou) e para antes de ler a
      // fila.
      const d2Service = buildDelivery(
        gateFirstCall(prisma, 'deliveryOrder', ['findMany'], () =>
          segundaTravada.waitIfArmed(),
        ),
      );
      const d2 = swallow(d2Service.dispatch(tenantId, f.branchId, y));
      await segundaTravada.hit;
      primeiraTravada.release();
      const primeira = await d1;
      expect(primeira).not.toBeInstanceOf(Error);
      segundaTravada.release();
      const segunda = await d2;

      expect(segunda).toBeInstanceOf(HttpException);
      const erro = segunda as HttpException;
      expect(erro.getStatus()).toBe(409);
      expect(erro.getResponse()).toMatchObject({
        code: 'DELIVERY_COURIER_RUN_ACTIVE',
        runId: (primeira as { runId: string }).runId,
      });
      const naRua = await prisma.deliveryRun.findMany({
        where: { tenantId, branchId: f.branchId, courierId: f.courierId },
        select: { id: true },
      });
      expect(naRua).toEqual([{ id: (primeira as { runId: string }).runId }]);
      const linhaY = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: y, tenantId, branchId: f.branchId },
        select: { status: true, runId: true },
      });
      expect(linhaY).toEqual({ status: 'ASSIGNED', runId: null });
    },
  );

  // =======================================================================
  // O OTIMIZADOR — escopo literal e versao
  // =======================================================================

  ti(
    'optimize: a fila e renumerada e cada linha escrita ganha versao nova',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'AVAILABLE');
      const c1 = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
        version: 3,
        latitude: -23.52,
      });
      const c2 = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
        version: 3,
        latitude: -23.5,
      });

      const plano = await buildDelivery(prisma).optimizeCourierRoute(
        tenantId,
        f.branchId,
        f.courierId,
      );
      expect(plano.order).toEqual([c1, c2]);
      const escritas = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: f.branchId, id: { in: [c1, c2] } },
        select: { id: true, version: true, routeSeq: true },
        orderBy: { routeSeq: 'asc' },
      });
      expect(escritas).toEqual([
        { id: c1, version: 4, routeSeq: 1 },
        { id: c2, version: 4, routeSeq: 2 },
      ]);
    },
  );

  ti(
    'optimize: a parada que saiu da fila entre a leitura e a escrita do otimizador NAO e reescrita',
    async () => {
      const f = await seedBranch(prisma, tenantId, 'AVAILABLE');
      const c1 = await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
        latitude: -23.52,
      });
      await seedStop(prisma, f, {
        courierId: f.courierId,
        status: 'ASSIGNED',
        latitude: -23.5,
      });
      // A escrita do otimizador para no portao; nesse intervalo c1 e
      // cancelada por outro tablet. A escrita depois do portao nao pode
      // devolver a c1 cancelada a fila.
      const portao = createGate();
      const gated = gateFirstCall(
        prisma,
        'deliveryOrder',
        ['update', 'updateMany'],
        () => portao.waitIfArmed(),
      );
      const otimizando = swallow(
        buildDelivery(gated).optimizeCourierRoute(
          tenantId,
          f.branchId,
          f.courierId,
        ),
      );
      await portao.hit;
      await buildDelivery(prismaB).cancelDelivery(
        tenantId,
        f.branchId,
        c1,
        { reason: 'Cliente desistiu' },
        'gerente',
      );
      const cancelada = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: c1, tenantId, branchId: f.branchId },
      });
      portao.release();
      expect(await otimizando).not.toBeInstanceOf(Error);
      const depois = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: c1, tenantId, branchId: f.branchId },
      });
      expect(depois).toEqual(cancelada);
    },
  );
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type Branch = { tenantId: string; branchId: string; courierId: string };

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  status: CourierStatus,
): Promise<Branch> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina da Corrida',
      slug: `run-identity-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const f = { tenantId, branchId, courierId: '' };
  f.courierId = await addCourier(prisma, f, status);
  return f;
}

async function addCourier(
  prisma: PrismaService,
  f: Pick<Branch, 'tenantId' | 'branchId'>,
  status: CourierStatus,
): Promise<string> {
  const id = randomUUID();
  await prisma.courier.create({
    data: {
      id,
      tenantId: f.tenantId,
      branchId: f.branchId,
      name: 'Joao da moto',
      status,
      isActive: true,
    },
  });
  return id;
}

async function seedRun(
  prisma: PrismaService,
  f: Branch,
  courierId: string,
  dispatchedAt: Date,
): Promise<string> {
  const id = randomUUID();
  await prisma.deliveryRun.create({
    data: {
      id,
      tenantId: f.tenantId,
      branchId: f.branchId,
      courierId,
      dispatchedAt,
      dispatchedBy: 'operador-despacho',
    },
  });
  return id;
}

type StopSeed = {
  status: DeliveryStatus;
  courierId?: string | null;
  runId?: string | null;
  dispatchedAt?: Date | null;
  routeSeq?: number | null;
  orderId?: string | null;
  totalCents?: number;
  latitude?: number;
  version?: number;
  paymentMethod?: 'CASH';
  paymentStatus?: 'PAID';
  deliveredAt?: Date;
  courierReportedDeliveredAt?: Date;
  settledAt?: Date;
  distanceMeters?: number;
  returnDistanceMeters?: number;
};

async function seedStop(
  prisma: PrismaService,
  f: Branch,
  seed: StopSeed,
): Promise<string> {
  const id = randomUUID();
  const { latitude, ...rest } = seed;
  await prisma.deliveryOrder.create({
    data: {
      id,
      tenantId: f.tenantId,
      branchId: f.branchId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da parada',
      addressLine: 'Rua das Paradas, 10',
      latitude: latitude ?? -23.53,
      longitude: -46.63,
      totalCents: 3_000,
      ...rest,
    },
  });
  return id;
}

async function seedOrderWithBill(
  prisma: PrismaService,
  f: Branch,
  totalCents: number,
) {
  const orderId = randomUUID();
  const billId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId: f.tenantId,
      branchId: f.branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin: 'PUBLIC_LINK',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: totalCents,
      totalCents,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId: f.tenantId,
      branchId: f.branchId,
      orderId,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: totalCents,
      totalCents,
      paidCents: 0,
    },
  });
  return { orderId, billId };
}

async function courierStatus(prisma: PrismaService, f: Branch) {
  const courier = await prisma.courier.findFirstOrThrow({
    where: { id: f.courierId, tenantId: f.tenantId, branchId: f.branchId },
    select: { status: true },
  });
  return courier.status;
}

/** O retrato do que um despacho recusado nao pode ter mudado. */
async function retrato(prisma: PrismaService, f: Branch) {
  const scope = { tenantId: f.tenantId, branchId: f.branchId };
  const [stops, runs, bills, couriers, money] = await Promise.all([
    prisma.deliveryOrder.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.deliveryRun.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.bill.findMany({ where: scope, orderBy: { id: 'asc' } }),
    prisma.courier.findMany({ where: scope, orderBy: { id: 'asc' } }),
    Promise.all([
      prisma.externalPaymentRecord.count({ where: scope }),
      prisma.cashMovement.count({ where: { tenantId: f.tenantId } }),
      prisma.cashWalletEntry.count({ where: { tenantId: f.tenantId } }),
      prisma.paymentCharge.count({ where: scope }),
    ]),
  ]);
  return {
    stops: new Map(stops.map((stop) => [stop.id, stop])),
    runs,
    bills,
    couriers,
    money: {
      externalPayments: money[0],
      cashMovements: money[1],
      cashWalletEntries: money[2],
      paymentCharges: money[3],
    },
  };
}

function sortBySeq(
  stops: ReadonlyArray<{ id: string; routeSeq: number | null }>,
  left: string,
  right: string,
) {
  const seq = (id: string) =>
    stops.find((stop) => stop.id === id)?.routeSeq ?? Number.MAX_SAFE_INTEGER;
  return seq(left) - seq(right) || left.localeCompare(right);
}

function operador(f: Branch): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: f.tenantId,
    branchId: f.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

// ---------------------------------------------------------------------------
// Servicos
// ---------------------------------------------------------------------------

function routingStub() {
  const route = {
    geometry: [
      [-46.63, -23.55],
      [-46.63, -23.53],
    ],
    durationSec: 600,
    distanceMeters: 2_400,
    source: 'osrm',
    liveTraffic: false,
    index: 0,
    label: 'Mais rapida',
    congestion: 'LOW',
    trafficDelaySec: null,
  };
  return {
    routes: jest.fn().mockResolvedValue([route]),
    route: jest.fn().mockResolvedValue(route),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

function buildAudit() {
  return {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
}

const realtimeStub = {
  emitToBranch: jest.fn(),
  emitToSession: jest.fn(),
} as unknown as RealtimeService;

function buildDelivery(
  prisma: PrismaService,
  options: { metrics?: MetricsService } = {},
): DeliveryService {
  return new DeliveryService(
    prisma,
    routingStub() as never,
    {} as never,
    {} as never,
    {} as never,
    buildAudit() as unknown as AuditLogService,
    realtimeStub,
    {} as never,
    new IdempotencyService(prisma),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.metrics,
  );
}

function buildRuns(prisma: PrismaService, delivery: DeliveryService) {
  return new DeliveryRunService(
    prisma,
    delivery,
    buildAudit() as unknown as AuditLogService,
    realtimeStub,
    new IdempotencyService(prisma),
  );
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

async function refused(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return {
        status: error.getStatus(),
        body: error.getResponse() as Record<string, unknown>,
      };
    }
    throw error;
  }
  throw new Error('esperava recusa');
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

// ---------------------------------------------------------------------------
// Portao de um lado so: a PRIMEIRA chamada do metodo espera; as outras nao.
// Vale fora e dentro de transacao (o `tx` entregue ao callback tambem e
// embrulhado) — o mesmo molde de `delivery-run-collect.integration.spec.ts`.
// ---------------------------------------------------------------------------

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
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

type AnyFunction = (...args: unknown[]) => unknown;

function gateFirstCall<T extends object>(
  client: T,
  model: string,
  methods: readonly string[],
  onFirstCall: () => Promise<void>,
): T {
  let armed = true;
  const fire = async () => {
    if (!armed) return;
    armed = false;
    await onFirstCall();
  };
  const wrapDelegate = (delegate: object) =>
    new Proxy(delegate, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (
          typeof property !== 'string' ||
          !methods.includes(property) ||
          typeof value !== 'function'
        ) {
          return value;
        }
        return async (...args: unknown[]) => {
          await fire();
          return (value as AnyFunction).apply(target, args);
        };
      },
    });
  const wrapClient = <C extends object>(inner: C): C =>
    new Proxy(inner, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (property === model && value && typeof value === 'object') {
          return wrapDelegate(value);
        }
        if (property === '$transaction' && typeof value === 'function') {
          return (handler: unknown, options?: unknown) =>
            typeof handler === 'function'
              ? (value as AnyFunction).call(
                  target,
                  (tx: object) => (handler as AnyFunction)(wrapClient(tx)),
                  options,
                )
              : (value as AnyFunction).call(target, handler, options);
        }
        return value;
      },
    });
  return wrapClient(client);
}
