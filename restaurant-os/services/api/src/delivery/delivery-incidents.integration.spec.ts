import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod, StockMovementType } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { SettingsService } from '../settings/settings.service';
import { AlertsEngineService } from '../operational-alerts/alerts-engine.service';
import {
  DELIVERY_INCIDENT_ROUTED_BILLS,
  DELIVERY_INCIDENT_UNATTENDED,
  DELIVERY_PAYMENT_PENDING,
} from '../operational-alerts/alert.constants';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  actor,
  buildServices,
  configService,
  corpo,
  courierRun,
  createGate,
  expectNoFailure,
  gatedPrisma,
  identity,
  newIntent,
  openCashRegister,
  purgeDoorIncidentWorld,
  refusalOf,
  seedStop,
  seedWorld,
  stillPending,
  stopOf,
  swallow,
  TOTAL,
  v2Key,
  type SeededStop,
  type World,
} from '../testing/door-incident-world';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { courierIncidentIdempotencyKey } from './delivery-incident';
import type { CourierPortalCommandView } from './courier-link.service';
import type { CourierRunContext } from './courier-link.guard';

jest.setTimeout(120_000);

/**
 * AS OCORRENCIAS DA ENTREGA NO POSTGRES DE VERDADE (Entregas V3 4.5).
 *
 * O portal pelo controller publico com o link EMITIDO pela Central e o
 * `CourierLinkGuard` de verdade; a Central pelo `DeliveryIncidentService`; o
 * Recolher pelo `DeliveryRunService`; o motor de alertas pelas passadas reais.
 * Nenhum JWT fabricado (o HTTP das rotas mora no e2e do 4.5).
 *
 *   - INC01 (servidor): o relato congela corrida, tentativa e entregador;
 *     `notifiedAt` depois do commit, `seenAt` nulo; a Central lista;
 *   - INC05: a mesma chave duas vezes ao mesmo tempo = uma linha e um alerta;
 *     duas intencoes do mesmo tipo = uma ativa e um `REPEATED`;
 *   - INC04 (servidor): instrucao, "recebida no celular" sem laco de revisao,
 *     "Entendi"; seq velha = 409;
 *   - INC03: a volta autorizada nunca entrega nem baixa estoque; o "Voltei"
 *     passa; o Recolher recebe a comida (GOODS_RETURN) e a parada volta a fila
 *     para a tentativa 2; a custodia segura o entregador; concorrencias;
 *   - INC06: pedir estorno e encaminhar ao caixa nao move dinheiro nem
 *     estoque; a prova alheia e recusada, a valida fecha;
 *   - INC07 e PAY03: nao recebido / recebido em parte depois do Recolher.
 */
describe('as ocorrencias da entrega (integracao, Entregas V3 4.5)', () => {
  let prismaA: PrismaService;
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
    // Dois pools = dois aparelhos (ou o aparelho e a Central) ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Ocorrencias da entrega',
        slug: `ocorrencias-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(() =>
      purgeDoorIncidentWorld(prismaB, tenantId),
    );
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // ---------------------------------------------------------------------
  // Apoio
  // ---------------------------------------------------------------------

  type Services = ReturnType<typeof buildServices>;

  function scopeOf(w: World) {
    return { tenantId: w.tenantId, branchId: w.branchId };
  }

  function linkOf(services: Services, w: World, s: SeededStop) {
    return courierRun(services.links, w, s.courierId, harness.tenantContext);
  }

  /** "Tive um problema" na parada, com a chave da intencao, como o portal. */
  function relatar(
    services: Services,
    run: CourierRunContext,
    s: SeededStop,
    input: {
      kind: string;
      intentId?: string;
      reasonCode?: string;
      note?: string;
      requestedAction?: string;
      attempt?: number;
    },
  ): Promise<CourierPortalCommandView> {
    const intentId = input.intentId ?? newIntent();
    const attempt = input.attempt ?? 1;
    return services.portal.incident(
      run,
      s.deliveryId,
      {
        runId: s.runId,
        attempt,
        intentId,
        kind: input.kind,
        ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
        ...(input.note ? { note: input.note } : {}),
        ...(input.requestedAction
          ? { requestedAction: input.requestedAction }
          : {}),
      } as never,
      courierIncidentIdempotencyKey({
        runId: s.runId,
        deliveryId: s.deliveryId,
        attempt,
        intentId,
      }),
    );
  }

  /** "Voltei" do envelope v2, na corrida da parada. */
  function voltei(services: Services, run: CourierRunContext, s: SeededStop) {
    return services.portal.returned(
      run,
      `courier.v2.return.${s.runId}.run.0.${newIntent()}`,
      { runId: s.runId },
    );
  }

  function incidentRows(deliveryId: string) {
    return prismaB.deliveryIncident.findMany({
      where: { tenantId, deliveryId },
      include: { entries: { orderBy: { seq: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  function stopRow(deliveryId: string) {
    return prismaB.deliveryOrder.findFirstOrThrow({
      where: { tenantId, id: deliveryId },
      select: {
        status: true,
        runId: true,
        courierId: true,
        attemptNo: true,
        attemptEndedAt: true,
        attemptEndIncidentId: true,
        settledAt: true,
        returnedAt: true,
        deliveredAt: true,
        version: true,
      },
    });
  }

  function courierStatus(courierId: string) {
    return prismaB.courier
      .findFirstOrThrow({
        where: { tenantId, id: courierId },
        select: { status: true },
      })
      .then((row) => row.status);
  }

  /** O que NENHUM gesto de ocorrencia pode criar (INC06). */
  async function moneyAndStock() {
    const where = { where: { tenantId } };
    return {
      refundIntent: await prismaB.refundIntent.count(where),
      paymentReversal: await prismaB.paymentReversal.count(where),
      stockMovement: await prismaB.stockMovement.count(where),
      externalPaymentRecord: await prismaB.externalPaymentRecord.count(where),
      cashMovement: await prismaB.cashMovement.count(where),
    };
  }

  /** A conta e os recebimentos das paradas (V3-RUN07: as canceladas ficam como estavam). */
  async function contasDe(stops: SeededStop[]) {
    const billIds = stops.map((s) => s.billId);
    const [bills, recebimentos] = await Promise.all([
      prismaB.bill.findMany({
        where: { tenantId, id: { in: billIds } },
        select: { id: true, status: true, paidCents: true, closedAt: true },
        orderBy: { id: 'asc' },
      }),
      prismaB.externalPaymentRecord.count({
        where: { tenantId, billId: { in: billIds } },
      }),
    ]);
    return { bills, recebimentos };
  }

  function saleConsumptions(itemIds: string[]) {
    return prismaB.stockMovement.count({
      where: {
        tenantId,
        type: StockMovementType.SALE_CONSUMPTION,
        referenceId: { in: itemIds },
      },
    });
  }

  function incidentEvents(services: Services) {
    return (services.realtime.emitToBranch as jest.Mock).mock.calls.filter(
      ([, , event]) => event === 'delivery.incident.updated',
    ) as Array<[string, string, string, Record<string, unknown>]>;
  }

  /** O motor de alertas REAL, com o servico de alertas de verdade. */
  function buildEngine(prisma: PrismaService, services: Services) {
    const settings = {
      ensureBranchSettings: jest
        .fn()
        .mockResolvedValue({ enableOperationalAlerts: true }),
    } as unknown as SettingsService;
    return new AlertsEngineService(
      { get: jest.fn() } as unknown as ConfigService,
      prisma,
      settings,
      services.alerts,
      services.audit,
      {} as never,
      undefined,
      undefined,
      services.realtime,
    );
  }

  type Claim = { tenantId: string; branchId: string };
  type EngineInternals = {
    claimBranchScan(
      tenantId: string,
      branchId: string,
      scheduledAt: Date,
    ): Promise<Claim | null>;
    checkDeliveryIncidentsUnattended(
      ctx: Claim,
      now: Date,
      claim: Claim,
    ): Promise<void>;
    checkDoorPaymentConflicts(
      ctx: Claim,
      now: Date,
      claim: Claim,
    ): Promise<void>;
  };

  /**
   * Uma passada do motor. A cerca da varredura recusa um horario agendado que
   * nao avanca (`claimBranchScan`): cada passada agenda um instante depois da
   * anterior, e o `now` das regras de idade e o do teste.
   */
  let lastScheduledMs = 0;
  async function passada(
    services: Services,
    w: World,
    check: 'checkDeliveryIncidentsUnattended' | 'checkDoorPaymentConflicts',
    now: Date,
  ) {
    const engine = buildEngine(prismaB, services) as unknown as EngineInternals;
    lastScheduledMs = Math.max(now.getTime(), lastScheduledMs + 1_000);
    const claim = await engine.claimBranchScan(
      tenantId,
      w.branchId,
      new Date(lastScheduledMs),
    );
    if (!claim) throw new Error('Expected integration scan claim');
    await engine[check](scopeOf(w), now, claim);
  }

  function activeAlerts(type: string, entityId: string) {
    return prismaB.operationalAlert.count({
      where: {
        tenantId,
        type,
        entityId,
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      },
    });
  }

  /** O roteador dublado do despacho da segunda tentativa. */
  function routing() {
    const route = {
      geometry: [
        [-46.63, -23.55],
        [-46.63, -23.52],
      ],
      durationSec: 900,
      distanceMeters: 5_100,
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

  // =======================================================================
  // INC01 (servidor)
  // =======================================================================

  ti(
    'V3-INC01: "cliente ausente" congela corrida, tentativa e entregador; notifiedAt depois do commit, seenAt nulo; a Central lista; o recibo nao guarda a nota',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      const intentId = newIntent();
      const nota = 'Portao fechado, interfone mudo';

      const vista = await relatar(services, run, s, {
        kind: 'CUSTOMER_ABSENT',
        intentId,
        note: nota,
      });

      expect(vista.command).toMatchObject({
        outcome: 'applied',
        target: { deliveryId: s.deliveryId, runId: s.runId, attempt: 1 },
      });
      const [linha] = await incidentRows(s.deliveryId);
      expect(vista.command.incidentId).toBe(linha.id);
      expect(linha).toMatchObject({
        kind: 'CUSTOMER_ABSENT',
        source: 'COURIER',
        status: 'OPEN',
        severity: 'WARNING',
        runId: s.runId,
        attemptNo: 1,
        courierId: s.courierId,
        intentId,
        note: nota,
        seenAt: null,
      });
      // NOTIFICADA NAO E VISTA: o aviso saiu depois do commit, com o carimbo.
      expect(linha.notifiedAt).not.toBeNull();
      expect(linha.entries.map((entry) => entry.type)).toEqual([
        'REPORTED',
        'NOTIFIED',
      ]);
      // O aviso da sala leva so ids e estado — nunca a nota.
      const avisos = incidentEvents(services);
      expect(avisos).toEqual([
        [
          tenantId,
          w.branchId,
          'delivery.incident.updated',
          {
            incidentId: linha.id,
            deliveryId: s.deliveryId,
            runId: s.runId,
            status: 'OPEN',
            version: linha.version,
          },
        ],
      ]);
      // A faixa do cartao no portal: "Loja avisada" (nao e toast, e estado).
      const noCartao = stopOf(vista, s.deliveryId).incidents;
      expect(noCartao).toEqual([
        expect.objectContaining({
          id: linha.id,
          intentId,
          kind: 'CUSTOMER_ABSENT',
          stage: 'NOTIFIED',
          seenAt: null,
        }),
      ]);
      expect(JSON.stringify(noCartao)).not.toContain(nota);
      // O RECIBO guarda so o desfecho e o id, nunca a nota.
      const recibo = await prismaB.idempotencyKey.findFirstOrThrow({
        where: {
          tenantId,
          key: courierIncidentIdempotencyKey({
            runId: s.runId,
            deliveryId: s.deliveryId,
            attempt: 1,
            intentId,
          }),
        },
        select: { scope: true, status: true, response: true },
      });
      expect(recibo).toMatchObject({
        scope: expect.stringMatching(/:courier-run\.incident$/) as unknown,
        status: 'COMPLETED',
      });
      expect(JSON.stringify(recibo.response)).not.toContain(nota);
      expect(JSON.stringify(recibo.response)).toContain(linha.id);

      // A CENTRAL lista, com o codigo da entrega e o nome do entregador.
      const lista = await services.incidents.list(scopeOf(w), {});
      expect(lista.items).toEqual([
        expect.objectContaining({
          id: linha.id,
          deliveryCode: s.code,
          courierName: expect.stringContaining('Entregador') as unknown,
          note: nota,
          seenAt: null,
          notifiedAt: expect.any(String) as unknown,
        }),
      ]);
      // "Vi" leva a "Em analise" e a faixa do portal acompanha.
      await services.incidents.seen(actor(w), scopeOf(w), linha.id);
      const depois = await services.portal.read(run);
      expect(stopOf(depois, s.deliveryId).incidents[0].stage).toBe('SEEN');
      const [vista2] = await incidentRows(s.deliveryId);
      expect(vista2.status).toBe('IN_REVIEW');
      expect(vista2.seenAt).not.toBeNull();
      // Relato nao e poder: nada de dinheiro, estoque, entrega mexida.
      expect(await moneyAndStock()).toEqual({
        refundIntent: 0,
        paymentReversal: 0,
        stockMovement: 0,
        externalPaymentRecord: 0,
        cashMovement: 0,
      });
      expect(await stopRow(s.deliveryId)).toMatchObject({
        status: 'DISPATCHED',
        attemptEndedAt: null,
      });
    },
  );

  // =======================================================================
  // INC05 — idempotencia por intencao e um alerta so
  // =======================================================================

  ti(
    'V3-INC05: a mesma chave duas vezes ao mesmo tempo = uma linha e UM alerta; duas intencoes do mesmo tipo = uma ativa e um REPEATED',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      const gate = createGate();
      const aparelho = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryIncidentEntry', 'create'),
        prismaA,
      );
      const reenvio = buildServices(prismaB);
      const run = await linkOf(reenvio, w, s);
      const intentId = newIntent();

      // O primeiro toque segura a entrega e a ocorrencia recem-inserida...
      const primeiro = swallow(
        relatar(aparelho, run, s, { kind: 'CUSTOMER_ABSENT', intentId }),
      );
      await gate.hit;
      // ...e o reenvio da MESMA intencao chega junto (duplo toque, timeout).
      const segundo = swallow(
        relatar(reenvio, run, s, { kind: 'CUSTOMER_ABSENT', intentId }),
      );
      expect(await stillPending(segundo, 300)).toBe(true);
      gate.release();
      const [um, dois] = await Promise.all([primeiro, segundo]);
      expectNoFailure(um);
      const aplicado = um as CourierPortalCommandView;
      expect(aplicado.command.outcome).toBe('applied');
      if (dois instanceof HttpException) {
        // O kernel pode responder "ainda em andamento": incerto, nunca "nao
        // registrado" — o reenvio abaixo confirma pela intencao.
        expect(dois.getStatus()).toBe(409);
        expect(dois.getResponse()).toMatchObject({
          code: 'IDEMPOTENCY_COMMAND_PENDING',
        });
      } else {
        expectNoFailure(dois);
        expect((dois as CourierPortalCommandView).command.incidentId).toBe(
          aplicado.command.incidentId,
        );
      }
      const confirmado = await relatar(reenvio, run, s, {
        kind: 'CUSTOMER_ABSENT',
        intentId,
      });
      expect(confirmado.command).toMatchObject({
        outcome: 'replayed',
        incidentId: aplicado.command.incidentId,
      });
      expect(await incidentRows(s.deliveryId)).toHaveLength(1);

      // Duas INTENCOES diferentes do mesmo tipo, dos dois aparelhos ao mesmo
      // tempo: a ativa e uma so; a outra vira REPEATED nela.
      const [a, b] = await Promise.all([
        swallow(relatar(aparelho, run, s, { kind: 'CUSTOMER_ABSENT' })),
        swallow(relatar(reenvio, run, s, { kind: 'CUSTOMER_ABSENT' })),
      ]);
      expectNoFailure(a);
      expectNoFailure(b);
      const vistas = [a, b] as CourierPortalCommandView[];
      expect(vistas.map((vista) => vista.command.outcome)).toEqual([
        'already-applied',
        'already-applied',
      ]);
      expect(new Set(vistas.map((vista) => vista.command.incidentId))).toEqual(
        new Set([aplicado.command.incidentId]),
      );
      const [unica] = await incidentRows(s.deliveryId);
      expect(await incidentRows(s.deliveryId)).toHaveLength(1);
      expect(
        unica.entries.filter((entry) => entry.type === 'REPEATED'),
      ).toHaveLength(2);
      expect(
        unica.entries.filter((entry) => entry.type === 'REPORTED'),
      ).toHaveLength(1);

      // UM ALERTA SO: duas passadas do detector depois dos 2 minutos.
      const depois = new Date(Date.now() + 3 * 60_000);
      await passada(reenvio, w, 'checkDeliveryIncidentsUnattended', depois);
      await passada(reenvio, w, 'checkDeliveryIncidentsUnattended', depois);
      expect(await activeAlerts(DELIVERY_INCIDENT_UNATTENDED, unica.id)).toBe(
        1,
      );
      expect(
        await prismaB.operationalAlert.count({ where: { tenantId } }),
      ).toBe(1);
      // Alguem abriu: o detector fecha o alerta.
      await reenvio.incidents.seen(actor(w), scopeOf(w), unica.id);
      await passada(reenvio, w, 'checkDeliveryIncidentsUnattended', depois);
      expect(await activeAlerts(DELIVERY_INCIDENT_UNATTENDED, unica.id)).toBe(
        0,
      );
    },
  );

  // =======================================================================
  // INC04 (servidor) — instrucao, recebida no celular, "Entendi"
  // =======================================================================

  ti(
    'V3-INC04: instrucao -> "recebida no celular" sem laco de revisao -> "Entendi"; tres estagios distintos; seq velha e versao velha sao 409',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      const relato = await relatar(services, run, s, {
        kind: 'ACCESS_BLOCKED',
      });
      const incidentId = relato.command.incidentId!;
      const scope = scopeOf(w);
      const versao = async () =>
        (
          await prismaB.deliveryIncident.findFirstOrThrow({
            where: { tenantId, id: incidentId },
          })
        ).version;

      // A versao velha na mao da Central e 409 com a atual.
      await expect(
        refusalOf(
          services.incidents.instruction(actor(w), scope, incidentId, {
            text: 'Toque o interfone 12',
            expectedVersion: (await versao()) - 1,
          }),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_INCIDENT_VERSION_CONFLICT' },
      });
      const enviada = await services.incidents.instruction(
        actor(w),
        scope,
        incidentId,
        { text: '  Toque o interfone 12  ', expectedVersion: await versao() },
      );
      expect(enviada).toEqual({
        ok: true,
        incidentId,
        status: expect.any(String) as unknown,
        version: expect.any(Number) as unknown,
      });
      const estagio = async () =>
        (await services.incidents.detail(scope, incidentId)).incident
          .instruction;
      expect(await estagio()).toMatchObject({
        text: 'Toque o interfone 12',
        seq: 1,
        stage: 'SENT',
        fetchedAt: null,
        ackedAt: null,
      });

      // A LEITURA do portal carimba "recebida no celular" — e a revisao do
      // portal NAO se move por causa disso (sem laco).
      const revisao = async () =>
        (
          await prismaB.courierPortalRevision.findFirst({
            where: { tenantId, courierId: s.courierId },
            select: { revision: true },
          })
        )?.revision ?? 0;
      const antes = await revisao();
      const lida = await services.portal.read(run);
      expect(stopOf(lida, s.deliveryId).incidents[0].instruction).toEqual({
        text: 'Toque o interfone 12',
        seq: 1,
        at: expect.any(String) as unknown,
        acked: false,
        ackedAt: null,
      });
      expect(await revisao()).toBe(antes);
      expect(await estagio()).toMatchObject({
        stage: 'FETCHED',
        fetchedAt: expect.any(String) as unknown,
      });
      const relida = await services.portal.read(run);
      expect(relida.sync).toEqual(lida.sync);
      expect(await revisao()).toBe(antes);
      const fio = async () =>
        (await incidentRows(s.deliveryId))[0].entries.map(
          (entry) => entry.type,
        );
      expect(
        (await fio()).filter((type) => type === 'INSTRUCTION_FETCHED'),
      ).toHaveLength(1);

      // "Entendi" da instrucao 1.
      const ackIntent = newIntent();
      const ack = await services.portal.incidentAck(
        run,
        incidentId,
        { intentId: ackIntent, instructionSeq: 1 },
        v2Key('incident-ack', s, ackIntent),
      );
      expect(ack.command).toMatchObject({ outcome: 'applied', incidentId });
      expect(await estagio()).toMatchObject({
        stage: 'ACKED',
        ackedAt: expect.any(String) as unknown,
      });
      expect(stopOf(ack, s.deliveryId).incidents[0].instruction).toMatchObject({
        seq: 1,
        acked: true,
      });

      // Uma instrucao NOVA enquanto ele lia a velha: o "Entendi" da 1 e 409.
      await services.incidents.instruction(actor(w), scope, incidentId, {
        text: 'Deixe na portaria',
        expectedVersion: await versao(),
      });
      expect(await estagio()).toMatchObject({ seq: 2, stage: 'SENT' });
      const velho = newIntent();
      await expect(
        refusalOf(
          services.portal.incidentAck(
            run,
            incidentId,
            { intentId: velho, instructionSeq: 1 },
            v2Key('incident-ack', s, velho),
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'DELIVERY_INCIDENT_INSTRUCTION_CHANGED',
          current: { instructionSeq: 2 },
        },
      });
      // Os tres estagios sao fatos distintos no fio.
      expect(await fio()).toEqual(
        expect.arrayContaining([
          'INSTRUCTION',
          'INSTRUCTION_FETCHED',
          'COURIER_ACK',
        ]),
      );
    },
  );

  // =======================================================================
  // INC03 — a volta autorizada e a mercadoria que volta
  // =======================================================================

  ti(
    'V3-INC03: RETURN_TO_STORE mantem DISPATCHED com attemptEndedAt, sem entregar, sem estoque e sem conta; "Voltei" passa; o Recolher recebe a comida e a parada volta a fila; tentativa 2 no despacho',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB, prismaB, { routing: routing() });
      const run = await linkOf(services, w, s);
      const relato = await relatar(services, run, s, {
        kind: 'CUSTOMER_ABSENT',
      });
      const incidentId = relato.command.incidentId!;
      const conta = () =>
        prismaB.bill.findFirstOrThrow({
          where: { tenantId, id: s.billId },
          select: { status: true, paidCents: true, totalCents: true },
        });
      const contaAntes = await conta();
      const versao = (
        await prismaB.deliveryIncident.findFirstOrThrow({
          where: { tenantId, id: incidentId },
        })
      ).version;

      await services.incidents.resolve(actor(w), scopeOf(w), incidentId, {
        action: 'RETURN_TO_STORE',
        expectedVersion: versao,
      });

      const parada = await stopRow(s.deliveryId);
      expect(parada).toMatchObject({
        status: 'DISPATCHED',
        deliveredAt: null,
        settledAt: null,
        attemptEndIncidentId: incidentId,
      });
      expect(parada.attemptEndedAt).not.toBeNull();
      const [resolvida] = await incidentRows(s.deliveryId);
      expect(resolvida).toMatchObject({
        status: 'RESOLVED',
        resolution: 'RETURN_TO_STORE',
        goodsCustody: 'WITH_COURIER',
      });
      expect(await conta()).toEqual(contaAntes);
      expect(await saleConsumptions(s.itemIds)).toBe(0);
      expect(await moneyAndStock()).toMatchObject({
        stockMovement: 0,
        externalPaymentRecord: 0,
        cashMovement: 0,
      });

      // O operador nao "baixa" uma tentativa encerrada, nem a devolve a fila
      // com a comida na moto.
      await expect(
        refusalOf(
          services.delivery.unassign(
            tenantId,
            w.branchId,
            s.deliveryId,
            'operador-integration',
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_ATTEMPT_ENDED' },
      });

      // O PORTAL: a parada vira "voltando com a mercadoria", sem "Cheguei";
      // o "Entreguei" continua (D9); a volta aparece na corrida.
      const vista = await services.portal.read(run);
      expect(stopOf(vista, s.deliveryId)).toMatchObject({
        returningGoods: true,
        canArrive: false,
        canDeliver: true,
        attemptEndedAt: expect.any(String) as unknown,
      });
      expect(vista.run.goodsToReturn).toEqual([
        {
          deliveryId: s.deliveryId,
          code: s.code,
          reason: 'RETURN_AUTHORIZED',
          incidentId,
        },
      ]);
      // "Voltei" com a comida: passa.
      const volta = await voltei(services, run, s);
      expect(volta.command.outcome).toBe('applied');
      // O entregador ainda carrega a comida: continua na rua.
      expect(await courierStatus(s.courierId)).toBe('ON_ROUTE');

      // O RECOLHER: GOODS_RETURN, sem dinheiro.
      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        eligible: true,
        blockers: [],
        cashSalesCents: 0,
        goodsToReturn: [expect.objectContaining({ deliveryId: s.deliveryId })],
      });
      const recolhido = await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(recolhido).toMatchObject({ cashCollectedCents: 0 });
      // A parada voltou a fila, sem corrida nem entregador, e sem o carimbo.
      expect(await stopRow(s.deliveryId)).toMatchObject({
        status: 'PENDING',
        runId: null,
        courierId: null,
        attemptNo: 1,
        attemptEndedAt: null,
        deliveredAt: null,
        settledAt: null,
      });
      // A ocorrencia guarda a corrida e a tentativa; a comida esta na loja.
      const [recebida] = await incidentRows(s.deliveryId);
      expect(recebida).toMatchObject({
        runId: s.runId,
        attemptNo: 1,
        goodsCustody: 'RETURNED_TO_STORE',
        status: 'RESOLVED',
        resolution: 'RETURN_TO_STORE',
      });
      expect(await courierStatus(s.courierId)).toBe('AVAILABLE');
      expect(await conta()).toEqual(contaAntes);
      expect(await saleConsumptions(s.itemIds)).toBe(0);
      expect(await prismaB.stockMovement.count({ where: { tenantId } })).toBe(
        0,
      );

      // A SEGUNDA TENTATIVA: o despacho soma 1, numa corrida nova.
      await services.delivery.assign(
        tenantId,
        w.branchId,
        s.deliveryId,
        s.courierId,
        'operador-integration',
      );
      const saida = await services.delivery.dispatch(
        tenantId,
        w.branchId,
        s.deliveryId,
        0,
        'operador-integration',
      );
      const segunda = await stopRow(s.deliveryId);
      expect(segunda).toMatchObject({
        status: 'DISPATCHED',
        attemptNo: 2,
        runId: saida.runId,
        attemptEndedAt: null,
      });
      expect(saida.runId).not.toBe(s.runId);
      // A ocorrencia da tentativa 1 nao aparece na tentativa 2.
      const run2 = await linkOf(services, w, {
        ...s,
        runId: saida.runId as string,
      });
      expect(
        stopOf(await services.portal.read(run2), s.deliveryId).incidents,
      ).toEqual([]);
    },
  );

  ti(
    'V3-INC03: cancelar NA RUA abre a custodia; a presenca registrada por outra parada nao solta a pessoa com a comida; o Recolher recebe e solta — e nenhum SALE_CONSUMPTION da cancelada',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const a = await seedStop(prismaB, w, { routeSeq: 1 });
      const b = await seedStop(prismaB, w, {
        courierId: a.courierId,
        runId: a.runId,
        routeSeq: 2,
      });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, a);

      // A: entregue pelo portal em dinheiro (o caminho de sempre baixa o
      // estoque DELA).
      const porta = stopOf(
        await services.portal.read(run),
        a.deliveryId,
      ).payment;
      const intent = newIntent();
      await services.portal.delivered(
        run,
        a.deliveryId,
        {
          ...identity(a),
          intentId: intent,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'CASH', amountCents: TOTAL }],
          },
        } as never,
        v2Key('deliver', a, intent),
      );
      // B: a loja cancela com a comida na moto.
      const cancelado = await services.delivery.cancelDelivery(
        tenantId,
        w.branchId,
        b.deliveryId,
        { reason: 'Cliente desistiu' },
        'operador-integration',
      );
      expect(cancelado.courierReleased).toBe(false);
      const [custodia] = await incidentRows(b.deliveryId);
      expect(custodia).toMatchObject({
        kind: 'STORE_CANCELLED_IN_ROUTE',
        source: 'OPERATOR',
        status: 'RESOLVED',
        resolution: 'CANCELLED',
        goodsCustody: 'WITH_COURIER',
        runId: a.runId,
        attemptNo: 1,
        courierId: a.courierId,
      });
      // O portal mostra a comida que volta.
      expect((await services.portal.read(run)).run.goodsToReturn).toEqual([
        {
          deliveryId: b.deliveryId,
          code: b.code,
          reason: 'CANCELLED_IN_ROUTE',
          incidentId: custodia.id,
        },
      ]);

      // A PRESENCA pela parada entregue (retorno unitario): sem a custodia, a
      // corrida "voltou" e a pessoa seria solta com a comida de B na garupa.
      await services.delivery.confirmReturn(
        tenantId,
        w.branchId,
        a.deliveryId,
        {},
        'operador-integration',
      );
      expect(await courierStatus(a.courierId)).toBe('ON_ROUTE');

      // O RECOLHER recebe a comida: custodia na loja, pessoa solta.
      const visto = await services.runs.readRun(tenantId, w.branchId, a.runId);
      await services.runs.collect(
        tenantId,
        w.branchId,
        a.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      const [recebida] = await incidentRows(b.deliveryId);
      expect(recebida.goodsCustody).toBe('RETURNED_TO_STORE');
      expect(await courierStatus(a.courierId)).toBe('AVAILABLE');
      expect((await services.portal.read(run)).run.goodsToReturn).toEqual([]);

      // ESTOQUE: so o de A (o caminho de sempre); nenhum da cancelada, e
      // nenhum caminho novo baixou nada.
      expect(await saleConsumptions(a.itemIds)).toBe(1);
      expect(await saleConsumptions(b.itemIds)).toBe(0);
      expect(
        await prismaB.stockMovement.count({
          where: {
            tenantId,
            type: { not: StockMovementType.SALE_CONSUMPTION },
          },
        }),
      ).toBe(0);
    },
  );

  /*
   * V3-RUN07 COM A OCORRENCIA E O DESTINO DA MERCADORIA (incremento 9). O
   * replanejamento (5.x) ja provava a volta e a rota; faltava a custodia que o
   * 4.5 trouxe: cancelar a ULTIMA e depois TODAS as restantes, cada sacola com
   * a sua ocorrencia, o portal dizendo o que volta, o "Voltei" aceito e o
   * Recolher recebendo a comida — sem que nada afirme visita aos destinos
   * cancelados.
   */
  ti(
    'V3-RUN07: cancelar a ULTIMA e depois TODAS as restantes na rua — uma custodia por sacola, o portal lista o que volta e a volta sai do ultimo fato; nenhuma chegada, entrega, conta ou estoque das canceladas; "Voltei" aceito e o Recolher recebe as duas',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const a = await seedStop(prismaB, w, { routeSeq: 1 });
      const b = await seedStop(prismaB, w, {
        courierId: a.courierId,
        runId: a.runId,
        routeSeq: 2,
      });
      const c = await seedStop(prismaB, w, {
        courierId: a.courierId,
        runId: a.runId,
        routeSeq: 3,
      });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, a);

      // A: entregue pelo portal, em dinheiro.
      const porta = stopOf(
        await services.portal.read(run),
        a.deliveryId,
      ).payment;
      const intent = newIntent();
      await services.portal.delivered(
        run,
        a.deliveryId,
        {
          ...identity(a),
          intentId: intent,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'CASH', amountCents: TOTAL }],
          },
        } as never,
        v2Key('deliver', a, intent),
      );
      const contasAntes = await contasDe([b, c]);

      // (1) A ULTIMA: a loja cancela C com a comida na moto.
      await services.delivery.cancelDelivery(
        tenantId,
        w.branchId,
        c.deliveryId,
        { reason: 'Cliente desistiu' },
        'operador-integration',
      );
      const [custodiaC] = await incidentRows(c.deliveryId);
      expect(custodiaC).toMatchObject({
        kind: 'STORE_CANCELLED_IN_ROUTE',
        resolution: 'CANCELLED',
        goodsCustody: 'WITH_COURIER',
        runId: a.runId,
        attemptNo: 1,
      });
      const depoisDaUltima = (await services.portal.read(run)).run;
      expect(depoisDaUltima.next).toEqual({
        kind: 'STOP',
        deliveryId: b.deliveryId,
      });
      expect(depoisDaUltima.removedStops).toEqual([
        expect.objectContaining({
          deliveryId: c.deliveryId,
          status: 'CANCELLED',
          removedByStore: true,
          visited: false,
          goodsOnBoard: true,
        }),
      ]);
      expect(depoisDaUltima.goodsToReturn).toEqual([
        {
          deliveryId: c.deliveryId,
          code: c.code,
          reason: 'CANCELLED_IN_ROUTE',
          incidentId: custodiaC.id,
        },
      ]);

      // (2) TODAS AS RESTANTES: B tambem sai. A volta sai de A, o ultimo fato
      // fisico — nunca de B ou C, que ninguem visitou.
      await services.delivery.cancelDelivery(
        tenantId,
        w.branchId,
        b.deliveryId,
        { reason: 'Pedido cancelado pela loja' },
        'operador-integration',
      );
      const [custodiaB] = await incidentRows(b.deliveryId);
      expect(custodiaB).toMatchObject({
        kind: 'STORE_CANCELLED_IN_ROUTE',
        goodsCustody: 'WITH_COURIER',
      });
      const tudoCancelado = (await services.portal.read(run)).run;
      expect(tudoCancelado.next).toEqual({ kind: 'RETURN' });
      expect(tudoCancelado.returnInfo?.fromDeliveryId).toBe(a.deliveryId);
      expect(tudoCancelado.canReturn).toBe(true);
      expect(
        (tudoCancelado.removedStops ?? [])
          .map((stop) => [stop.deliveryId, stop.visited, stop.goodsOnBoard])
          .sort(),
      ).toEqual(
        [
          [b.deliveryId, false, true],
          [c.deliveryId, false, true],
        ].sort(),
      );
      expect(
        tudoCancelado.goodsToReturn.map((item) => item.incidentId).sort(),
      ).toEqual([custodiaB.id, custodiaC.id].sort());
      // A central le a mesma corrida: as duas tiradas, nao visitadas.
      const naCentral = await services.runs.readRun(
        tenantId,
        w.branchId,
        a.runId,
      );
      expect(
        (naCentral.progress?.removed ?? [])
          .map((item) => [item.deliveryId, item.visited])
          .sort(),
      ).toEqual(
        [
          [b.deliveryId, false],
          [c.deliveryId, false],
        ].sort(),
      );

      // (3) O "VOLTEI" do motoboy e aceito com as duas sacolas a bordo.
      await voltei(services, run, a);
      expect(
        (await services.portal.read(run)).run.courierReportedReturnAt,
      ).not.toBeNull();

      // (4) O RECOLHER recebe as duas sacolas e solta a pessoa.
      const visto = await services.runs.readRun(tenantId, w.branchId, a.runId);
      await services.runs.collect(
        tenantId,
        w.branchId,
        a.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      for (const s of [b, c]) {
        const [recebida] = await incidentRows(s.deliveryId);
        expect(recebida.goodsCustody).toBe('RETURNED_TO_STORE');
      }
      expect(await courierStatus(a.courierId)).toBe('AVAILABLE');
      expect((await services.portal.read(run)).run.goodsToReturn).toEqual([]);

      // (5) NADA AFIRMA VISITA OU VENDA DAS CANCELADAS: nem chegada, nem
      // entrega, nem relato, nem conta mexida, nem estoque.
      for (const s of [b, c]) {
        expect(
          await prismaB.deliveryOrder.findFirstOrThrow({
            where: { tenantId, id: s.deliveryId },
            select: {
              status: true,
              arrivedAt: true,
              deliveredAt: true,
              courierReportedDeliveredAt: true,
              settledAt: true,
            },
          }),
        ).toEqual({
          status: 'CANCELLED',
          arrivedAt: null,
          deliveredAt: null,
          courierReportedDeliveredAt: null,
          settledAt: null,
        });
      }
      expect(await contasDe([b, c])).toEqual(contasAntes);
      expect(await saleConsumptions([...b.itemIds, ...c.itemIds])).toBe(0);
      expect(await saleConsumptions(a.itemIds)).toBe(1);
    },
  );

  ti(
    'juncao 4.5 x 5.3: a parada com a tentativa encerrada nao segura a volta — o "Entreguei" da outra carimba a previsao pela referencia da corrida',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const a = await seedStop(prismaB, w, { routeSeq: 1 });
      const b = await seedStop(prismaB, w, {
        courierId: a.courierId,
        runId: a.runId,
        routeSeq: 2,
      });
      await openCashRegister(prismaB, w);
      // O plano do despacho (5.2): loja -> A -> B, e a volta medida em B.
      const VOLTA_SEC = 540;
      await prismaB.deliveryOrder.update({
        where: { id: a.deliveryId },
        data: {
          legFromKind: 'STORE',
          legPlanRevision: 1,
          routeSource: 'osrm',
          routeDurationSec: 600,
          routeGeometry: [
            [-46.6, -23.5],
            [-46.63, -23.52],
          ],
        },
      });
      await prismaB.deliveryOrder.update({
        where: { id: b.deliveryId },
        data: {
          legFromKind: 'STOP',
          legFromDeliveryId: a.deliveryId,
          legPlanRevision: 1,
          routeSource: 'osrm',
          routeDurationSec: 360,
          routeGeometry: [
            [-46.63, -23.52],
            [-46.63, -23.52],
          ],
          returnRouteSource: 'osrm',
          returnRouteDurationSec: VOLTA_SEC,
          returnGeometry: [
            [-46.63, -23.52],
            [-46.6, -23.5],
          ],
        },
      });
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, a);

      // A: cliente ausente, e a loja manda a comida voltar (4.5).
      const relato = await relatar(services, run, a, {
        kind: 'CUSTOMER_ABSENT',
      });
      const incidentId = relato.command.incidentId!;
      const { version } = await prismaB.deliveryIncident.findFirstOrThrow({
        where: { tenantId, id: incidentId },
      });
      await services.incidents.resolve(actor(w), scopeOf(w), incidentId, {
        action: 'RETURN_TO_STORE',
        expectedVersion: version,
      });
      expect((await stopRow(a.deliveryId)).attemptEndedAt).not.toBeNull();

      // O portal (5.3/5.7): a proxima e B, nunca a que volta com a comida.
      const antes = await services.portal.read(run);
      expect(antes.run.next).toEqual({
        kind: 'STOP',
        deliveryId: b.deliveryId,
      });
      expect(stopOf(antes, a.deliveryId)).toMatchObject({
        returningGoods: true,
      });

      // B: entregue pelo portal. Ninguem mais PARA ENTREGAR na rua: a
      // referencia da corrida diz "volta", e a previsao nasce da volta
      // medida em B — o efeito do 4.5 ("a parada cuja comida volta nao e
      // ainda na rua") dentro da regra do 5.3 (a volta sai da referencia).
      const porta = stopOf(antes, b.deliveryId).payment;
      const intent = newIntent();
      await services.portal.delivered(
        run,
        b.deliveryId,
        {
          ...identity(b),
          intentId: intent,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method: 'CASH', amountCents: TOTAL }],
          },
        } as never,
        v2Key('deliver', b, intent),
      );
      const entregue = await prismaB.deliveryOrder.findFirstOrThrow({
        where: { tenantId, id: b.deliveryId },
        select: {
          deliveredAt: true,
          courierReportedDeliveredAt: true,
          returnDueAt: true,
        },
      });
      const fato = Math.min(
        entregue.deliveredAt!.getTime(),
        entregue.courierReportedDeliveredAt!.getTime(),
      );
      const esperado = new Date(fato + VOLTA_SEC * 1_000);
      expect(entregue.returnDueAt).toEqual(esperado);
      const corrida = await prismaB.deliveryRun.findFirstOrThrow({
        where: { tenantId, id: a.runId },
        select: { returnDueAt: true },
      });
      expect(corrida.returnDueAt).toEqual(esperado);
      // A de A continua de pe: DISPATCHED, com a comida, sem entregar.
      expect(await stopRow(a.deliveryId)).toMatchObject({
        status: 'DISPATCHED',
        deliveredAt: null,
      });
      const depois = await services.portal.read(run);
      expect(depois.run.next).toEqual({ kind: 'RETURN' });
      expect(depois.run.returnInfo).toMatchObject({
        fromDeliveryId: b.deliveryId,
        dueAt: esperado.toISOString(),
        basis: 'ROUTER',
      });
    },
  );

  ti(
    'V3-INC03 (concorrencia): "Entreguei" x volta autorizada na mesma parada — sem 40P01, um fato so, e nenhuma custodia sobra',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'PIX_ONLINE' });
      await prismaB.bill.update({
        where: { id: s.billId },
        data: { status: 'PAID', paidCents: TOTAL },
      });
      const gate = createGate();
      const central = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryIncident', 'updateMany'),
        prismaA,
      );
      const aparelho = buildServices(prismaB);
      const run = await linkOf(aparelho, w, s);
      const relato = await relatar(aparelho, run, s, {
        kind: 'CUSTOMER_ABSENT',
      });
      const incidentId = relato.command.incidentId!;
      const versao = (
        await prismaB.deliveryIncident.findFirstOrThrow({
          where: { tenantId, id: incidentId },
        })
      ).version;

      // A Central segura a entrega (trava) e para antes de fechar a ocorrencia.
      const volta = swallow(
        central.incidents.resolve(actor(w), scopeOf(w), incidentId, {
          action: 'RETURN_TO_STORE',
          expectedVersion: versao,
        }),
      );
      await gate.hit;
      const porta = stopOf(
        await aparelho.portal.read(run),
        s.deliveryId,
      ).payment;
      const intent = newIntent();
      const entregue = swallow(
        aparelho.portal.delivered(
          run,
          s.deliveryId,
          { ...identity(s), intentId: intent, paymentBasis: porta.basis },
          v2Key('deliver', s, intent),
        ),
      );
      // CONTENCAO: o "Entreguei" espera a trava da entrega.
      expect(await stillPending(entregue, 500)).toBe(true);
      gate.release();
      const [resolvido, toque] = await Promise.all([volta, entregue]);
      expectNoFailure(resolvido);
      expectNoFailure(toque);

      // D9: o fato fisico vence — entregue, tentativa limpa, ocorrencia
      // encerrada como entregue e SEM custodia pendurada.
      expect(await stopRow(s.deliveryId)).toMatchObject({
        status: 'DELIVERED',
        attemptEndedAt: null,
      });
      const [linha] = await incidentRows(s.deliveryId);
      expect(linha.status).toBe('RESOLVED');
      expect(linha.goodsCustody).not.toBe('WITH_COURIER');
    },
  );

  ti(
    'V3-INC03 (concorrencia): Recolher x volta autorizada — sem 40P01; o Recolher que viu o resumo velho e 409, e o seguinte recebe a comida',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      await openCashRegister(prismaB, w);
      const gate = createGate();
      const central = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryIncident', 'updateMany'),
        prismaA,
      );
      const caixa = buildServices(prismaB);
      const run = await linkOf(caixa, w, s);
      const relato = await relatar(caixa, run, s, { kind: 'CUSTOMER_ABSENT' });
      const incidentId = relato.command.incidentId!;
      // "Voltei" com a comida, antes de a loja responder (o relaxado).
      await voltei(caixa, run, s);
      const visto = await caixa.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect.blockers).toEqual([
        expect.objectContaining({ code: 'INCIDENT_OPEN' }),
      ]);
      const versao = (
        await prismaB.deliveryIncident.findFirstOrThrow({
          where: { tenantId, id: incidentId },
        })
      ).version;

      const volta = swallow(
        central.incidents.resolve(actor(w), scopeOf(w), incidentId, {
          action: 'RETURN_TO_STORE',
          expectedVersion: versao,
        }),
      );
      await gate.hit;
      const recolher = swallow(
        caixa.runs.collect(
          tenantId,
          w.branchId,
          s.runId,
          {
            summaryVersion: visto.collect.summaryVersion,
            // O numero do botao com a resolucao (6.0, D-A): a comida que volta
            // nao traz dinheiro.
            expectedCashCents: 0,
            resolutions: [
              { deliveryId: s.deliveryId, outcome: 'GOODS_RETURNED' },
            ],
          } as never,
          actor(w),
          `recolhe-${randomUUID()}`,
          visto.version,
        ),
      );
      expect(await stillPending(recolher, 500)).toBe(true);
      gate.release();
      const [resolvido, recolhido] = await Promise.all([volta, recolher]);
      expectNoFailure(resolvido);
      // O resumo que o caixa viu mudou (a tentativa acabou): 409, nada gravado.
      expect(recolhido).toBeInstanceOf(HttpException);
      expect((recolhido as HttpException).getResponse()).toMatchObject({
        code: 'DELIVERY_RUN_SUMMARY_CHANGED',
      });
      expect(await stopRow(s.deliveryId)).toMatchObject({
        status: 'DISPATCHED',
        runId: s.runId,
      });

      // O caixa rele e recolhe: GOODS_RETURN pela tentativa encerrada.
      const relido = await caixa.runs.readRun(tenantId, w.branchId, s.runId);
      expect(relido.collect).toMatchObject({ eligible: true, blockers: [] });
      await caixa.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(relido),
        actor(w),
        `recolhe-${randomUUID()}`,
        relido.version,
      );
      expect(await stopRow(s.deliveryId)).toMatchObject({
        status: 'PENDING',
        runId: null,
      });
      const [linha] = await incidentRows(s.deliveryId);
      expect(linha).toMatchObject({
        resolution: 'RETURN_TO_STORE',
        goodsCustody: 'RETURNED_TO_STORE',
      });
    },
  );

  ti(
    'V3-INC03: o Recolher resolve a ocorrencia aberta na hora ("mercadoria voltou"), num gesto so',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      await relatar(services, run, s, { kind: 'WRONG_ADDRESS' });
      await voltei(services, run, s);
      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect.eligible).toBe(false);
      await expect(
        refusalOf(
          services.runs.collect(
            tenantId,
            w.branchId,
            s.runId,
            corpo(visto),
            actor(w),
            `recolhe-${randomUUID()}`,
            visto.version,
          ),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_STOPS_PENDING' },
      });
      await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        {
          summaryVersion: visto.collect.summaryVersion,
          // O numero do botao PROJETADO com a resolucao (6.0, D-A): a parada
          // ainda na rua somava o dinheiro dela; a comida que volta, zero.
          expectedCashCents: 0,
          resolutions: [
            { deliveryId: s.deliveryId, outcome: 'GOODS_RETURNED' },
          ],
        } as never,
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(await stopRow(s.deliveryId)).toMatchObject({
        status: 'PENDING',
        runId: null,
      });
      const [linha] = await incidentRows(s.deliveryId);
      expect(linha).toMatchObject({
        status: 'RESOLVED',
        resolution: 'RETURN_TO_STORE',
        goodsCustody: 'RETURNED_TO_STORE',
      });
      expect(await saleConsumptions(s.itemIds)).toBe(0);
    },
  );

  ti(
    'V3-INC03: parada LEGADA (sem corrida) nao ganha custodia — a volta autorizada e recusada com o motivo, e o cancelamento na rua segue a regra do 5.1',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      // A parada de antes das corridas: sem `runId`, tentativa zero.
      await prismaB.deliveryOrder.update({
        where: { id: s.deliveryId },
        data: { runId: null, attemptNo: 0 },
      });
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      const intentId = newIntent();
      const vista = await services.portal.incident(
        run,
        s.deliveryId,
        { attempt: 0, intentId, kind: 'CUSTOMER_ABSENT' } as never,
        courierIncidentIdempotencyKey({
          runId: null,
          deliveryId: s.deliveryId,
          attempt: 0,
          intentId,
        }),
      );
      const incidentId = vista.command.incidentId!;
      const [linha] = await incidentRows(s.deliveryId);
      expect(linha).toMatchObject({ runId: null, attemptNo: 0 });

      await expect(
        refusalOf(
          services.incidents.resolve(actor(w), scopeOf(w), incidentId, {
            action: 'RETURN_TO_STORE',
            expectedVersion: linha.version,
          }),
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_INCIDENT_RETURN_NEEDS_RUN' },
      });
      expect((await stopRow(s.deliveryId)).attemptEndedAt).toBeNull();

      // Cancelar na rua: a ocorrencia fecha, sem custodia — nao ha Recolher
      // para receber a comida, e a regra do 5.1 solta a pessoa.
      const cancelado = await services.delivery.cancelDelivery(
        tenantId,
        w.branchId,
        s.deliveryId,
        { reason: 'Cliente desistiu', incidentId },
        'operador-integration',
      );
      expect(cancelado.courierReleased).toBe(true);
      expect(await courierStatus(s.courierId)).toBe('AVAILABLE');
      const [fechada] = await incidentRows(s.deliveryId);
      expect(fechada).toMatchObject({
        status: 'RESOLVED',
        resolution: 'CANCELLED',
        goodsCustody: null,
      });
      expect(
        await prismaB.deliveryIncident.count({
          where: { tenantId, goodsCustody: 'WITH_COURIER' },
        }),
      ).toBe(0);
    },
  );

  // =======================================================================
  // INC06 — encaminhar nao e executar
  // =======================================================================

  ti(
    'V3-INC06: "pedir estorno" + ENCAMINHAR ao caixa = zero RefundIntent, PaymentReversal, StockMovement, ExternalPaymentRecord e CashMovement; alerta no dono; prova alheia recusada, prova valida fecha',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w);
      const outra = await seedStop(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      const relato = await relatar(services, run, s, {
        kind: 'ORDER_PROBLEM',
        reasonCode: 'DAMAGED',
        requestedAction: 'REFUND',
      });
      const incidentId = relato.command.incidentId!;
      const scope = scopeOf(w);
      const versao = async () =>
        (
          await prismaB.deliveryIncident.findFirstOrThrow({
            where: { tenantId, id: incidentId },
          })
        ).version;

      const encaminhada = await services.incidents.resolve(
        actor(w),
        scope,
        incidentId,
        { action: 'ROUTE', routeTo: 'BILLS', expectedVersion: await versao() },
      );
      expect(encaminhada).toMatchObject({ ok: true, status: 'ROUTED' });
      expect(await moneyAndStock()).toEqual({
        refundIntent: 0,
        paymentReversal: 0,
        stockMovement: 0,
        externalPaymentRecord: 0,
        cashMovement: 0,
      });
      const [linha] = await incidentRows(s.deliveryId);
      expect(linha).toMatchObject({
        status: 'ROUTED',
        routedTo: 'BILLS',
        requestedAction: 'REFUND',
      });
      // O alerta no modulo do dono, um so.
      expect(
        await activeAlerts(DELIVERY_INCIDENT_ROUTED_BILLS, incidentId),
      ).toBe(1);
      await passada(
        services,
        w,
        'checkDeliveryIncidentsUnattended',
        new Date(),
      );
      expect(
        await activeAlerts(DELIVERY_INCIDENT_ROUTED_BILLS, incidentId),
      ).toBe(1);

      // A PROVA: estorno de OUTRA conta, id inventado e estorno anterior a
      // ocorrencia sao recusados; o desta conta, depois dela, fecha.
      const estorno = async (
        target: SeededStop,
        createdAt: Date = new Date(),
      ) => {
        const charge = await prismaB.paymentCharge.create({
          data: {
            tenantId,
            branchId: w.branchId,
            billId: target.billId,
            amountCents: TOTAL,
            createdBy: 'caixa-integration',
          },
          select: { id: true },
        });
        return prismaB.refundIntent.create({
          data: {
            tenantId,
            branchId: w.branchId,
            paymentChargeId: charge.id,
            // Uma origem so (CHECK `RefundIntent_exactly_one_origin`): a
            // entrega, como o estorno do cancelamento.
            deliveryOrderId: target.deliveryId,
            commandId: randomUUID(),
            reason: 'Estorno do caixa',
            amountCents: TOTAL,
            provider: 'pagseguro',
            createdBy: 'caixa-integration',
            createdAt,
          },
          select: { id: true },
        });
      };
      const alheio = await estorno(outra);
      const antigo = await estorno(
        s,
        new Date(linha.createdAt.getTime() - 60_000),
      );
      for (const id of [alheio.id, randomUUID(), antigo.id]) {
        await expect(
          refusalOf(
            services.incidents.resolve(actor(w), scope, incidentId, {
              action: 'CLOSE_WITH_EVIDENCE',
              evidence: { type: 'refundIntent', id },
              expectedVersion: await versao(),
            }),
          ),
        ).resolves.toMatchObject({
          status: 409,
          body: { code: 'DELIVERY_INCIDENT_EVIDENCE_REFUSED' },
        });
      }
      expect((await incidentRows(s.deliveryId))[0].status).toBe('ROUTED');
      const valido = await estorno(s);
      const fechada = await services.incidents.resolve(
        actor(w),
        scope,
        incidentId,
        {
          action: 'CLOSE_WITH_EVIDENCE',
          evidence: { type: 'refundIntent', id: valido.id },
          expectedVersion: await versao(),
        },
      );
      expect(fechada).toMatchObject({ ok: true, status: 'RESOLVED' });
      const [final] = await incidentRows(s.deliveryId);
      expect(final).toMatchObject({
        resolution: 'CLOSE_WITH_EVIDENCE',
        resolutionRef: { type: 'refundIntent', id: valido.id },
      });
      // Saiu de ROUTED: a passada fecha o alerta do dono.
      await passada(
        services,
        w,
        'checkDeliveryIncidentsUnattended',
        new Date(),
      );
      expect(
        await activeAlerts(DELIVERY_INCIDENT_ROUTED_BILLS, incidentId),
      ).toBe(0);
    },
  );

  // =======================================================================
  // INC07 e PAY03 — o dinheiro pendente depois do Recolher
  // =======================================================================

  ti(
    'V3-INC07: Recolher com parada NAO RECEBIDA = presenca, acerto pendente, entregador AVAILABLE, corrida no painel e no portal; a conta quitada fecha a ocorrencia na varredura e o novo Recolher fecha a corrida',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      const porta = stopOf(
        await services.portal.read(run),
        s.deliveryId,
      ).payment;
      const intent = newIntent();
      await services.portal.delivered(
        run,
        s.deliveryId,
        {
          ...identity(s),
          intentId: intent,
          paymentBasis: porta.basis,
          payment: { outcome: 'NOT_RECEIVED', reasonCode: 'CUSTOMER_REFUSED' },
        } as never,
        v2Key('deliver', s, intent),
      );
      const [pendencia] = await incidentRows(s.deliveryId);
      expect(pendencia).toMatchObject({
        kind: 'PAYMENT_NOT_RECEIVED',
        source: 'SYSTEM',
        status: 'OPEN',
        reasonCode: 'CUSTOMER_REFUSED',
        runId: s.runId,
        attemptNo: 1,
      });

      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      const recolhido = await services.runs.collect(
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
      expect((await stopRow(s.deliveryId)).returnedAt).not.toBeNull();
      expect((await stopRow(s.deliveryId)).settledAt).toBeNull();
      // D7 — a presenca e o dinheiro sao separados: a pessoa fica livre.
      expect(await courierStatus(s.courierId)).toBe('AVAILABLE');
      // A corrida continua no painel e o portal lista a pendencia.
      const painel = await services.delivery.overview(tenantId, w.branchId);
      expect(painel.runs.map((item) => item.id)).toContain(s.runId);
      const vista = await services.portal.read(run);
      expect(vista.run.settlement).toEqual({
        runId: s.runId,
        collectedAt: expect.any(String) as unknown,
        reason: 'STOP_NOT_RECEIVED',
        pending: [
          {
            deliveryId: s.deliveryId,
            code: s.code,
            kind: 'PAYMENT_NOT_RECEIVED',
            incidentId: pendencia.id,
            openCents: TOTAL,
          },
        ],
      });
      // O financeiro e avisado (BILLS), uma vez.
      await passada(services, w, 'checkDoorPaymentConflicts', new Date());
      await passada(services, w, 'checkDoorPaymentConflicts', new Date());
      expect(await activeAlerts(DELIVERY_PAYMENT_PENDING, pendencia.id)).toBe(
        1,
      );

      // O cliente paga depois (Pix), pelo caminho da conta.
      await services.bills.registerPayment(
        actor(w),
        s.billId,
        { method: PaymentMethod.PIX_ONLINE, amountCents: TOTAL },
        `pix-${randomUUID()}`,
      );
      await passada(services, w, 'checkDoorPaymentConflicts', new Date());
      const [quitada] = await incidentRows(s.deliveryId);
      expect(quitada).toMatchObject({
        status: 'RESOLVED',
        resolution: 'PAYMENT_SETTLED',
      });
      expect(quitada.entries.map((entry) => entry.type)).toContain(
        'AUTO_RESOLVED',
      );
      expect(await activeAlerts(DELIVERY_PAYMENT_PENDING, pendencia.id)).toBe(
        0,
      );

      // O novo Recolher fecha a corrida.
      const relido = await services.runs.readRun(tenantId, w.branchId, s.runId);
      const fechado = await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(relido),
        actor(w),
        `recolhe-${randomUUID()}`,
        relido.version,
      );
      expect(fechado).toMatchObject({ settlement: 'SETTLED', closed: true });
      expect((await stopRow(s.deliveryId)).settledAt).not.toBeNull();
      expect((await services.portal.read(run)).run.settlement).toBeNull();
    },
  );

  ti(
    'V3-PAY03: RECEBIDO EM PARTE 30 de 70 = efeitos fisicos, PAYMENT_PARTIAL; o Recolher lanca os 30 (conta PARTIALLY_PAID), settledAt nulo, pendencia STOP_PARTIALLY_RECEIVED, sem desconto',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { intent: 'CASH_ON_DELIVERY' });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      const run = await linkOf(services, w, s);
      const porta = stopOf(
        await services.portal.read(run),
        s.deliveryId,
      ).payment;
      const intent = newIntent();
      await services.portal.delivered(
        run,
        s.deliveryId,
        {
          ...identity(s),
          intentId: intent,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'PARTIAL',
            reasonCode: 'CUSTOMER_REFUSED',
            parts: [{ method: 'CASH', amountCents: 3_000 }],
          },
        } as never,
        v2Key('deliver', s, intent),
      );
      expect(await saleConsumptions(s.itemIds)).toBe(1);
      const [parcial] = await incidentRows(s.deliveryId);
      expect(parcial).toMatchObject({
        kind: 'PAYMENT_PARTIAL',
        source: 'SYSTEM',
        status: 'OPEN',
      });

      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        eligible: true,
        cashSalesCents: 3_000,
        partial: [
          { deliveryId: s.deliveryId, receivedCents: 3_000, openCents: 4_000 },
        ],
      });
      const recolhido = await services.runs.collect(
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
        settlementPendingReason: 'STOP_PARTIALLY_RECEIVED',
      });
      const conta = await prismaB.bill.findFirstOrThrow({
        where: { tenantId, id: s.billId },
        select: {
          status: true,
          paidCents: true,
          totalCents: true,
          discountCents: true,
        },
      });
      expect(conta).toMatchObject({
        status: 'PARTIALLY_PAID',
        paidCents: 3_000,
        totalCents: TOTAL,
        discountCents: 0,
      });
      expect(
        await prismaB.externalPaymentRecord.findMany({
          where: { tenantId, billId: s.billId },
          select: { method: true, amountCents: true },
        }),
      ).toEqual([{ method: PaymentMethod.CASH, amountCents: 3_000 }]);
      const parada = await stopRow(s.deliveryId);
      expect(parada.settledAt).toBeNull();
      expect(parada.returnedAt).not.toBeNull();
      const [aindaAberta] = await incidentRows(s.deliveryId);
      expect(aindaAberta.status).not.toBe('RESOLVED');
      expect(aindaAberta.kind).toBe('PAYMENT_PARTIAL');
    },
  );
});
