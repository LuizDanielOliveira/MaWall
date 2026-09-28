import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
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
import { CourierLinkService } from './courier-link.service';
import type { DeliveryRunDto } from './delivery-run-collect';
import { DeliveryService } from './delivery.service';
import type { ReturnLegOutcome } from './run-return-leg';

jest.setTimeout(90_000);

let guardContext: TenantContextService;

/**
 * A REFERENCIA OPERACIONAL NO SERVIDOR, CONTRA O POSTGRES DE VERDADE (Entregas
 * V3, subpasso 5.3), com os horarios do roteiro: loja->A 10 min, A->B 6 min,
 * volta de B 9 min, saida as 20:00.
 *
 * O relogio e FALSO so no `Date` (`jest.useFakeTimers` com todo o resto real):
 * o despacho e o "Entreguei" gravam a hora do relogio, e o Postgres, o pool e
 * as promessas continuam de verdade. O "Entreguei" passa pelo controller
 * publico e pelo kernel de idempotencia, com o contexto que o guard resolve de
 * um link EMITIDO — nenhum contexto montado a mao.
 *
 *   - V3-RUN04: A as 20:07 (cedo) e as 20:18 (tarde): a perna A->B nasce do
 *     fato; B nunca vira entregue por relogio; as 20:25 a volta e de B e
 *     `returnDueAt` = 20:34, na corrida e na parada, sem nenhum dinheiro.
 *   - V3-RUN05: B antes de A: A sem geometria e ORDER_DIFFERS; A as 20:30 sem
 *     replanejar: a volta de B NUNCA e usada, a de A e derivada depois do
 *     commit e `returnDueAt` vem de A; com o roteirizador so em linha reta,
 *     nada e gravado e a volta fica pendente.
 */
describe('referencia operacional da corrida (integracao, Entregas V3 5.3)', () => {
  let prisma: PrismaService;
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
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Referencia da corrida',
        slug: `run-progress-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    jest.useRealTimers();
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      // Cancelar na rua abre a custodia da mercadoria (Entregas V3 4.5), e a
      // ocorrencia aponta para a entrega com chave RESTRICT: o fio e a
      // ocorrencia saem antes dela (juncao do inc. 5 com o 4.5).
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  it.each([
    ['20:07', 'cedo'],
    ['20:18', 'tarde'],
  ])(
    'V3-RUN04: A entregue as %s (%s): A->B nasce do fato; 20:25 B: returnDueAt 20:34 sem dinheiro',
    (hora) =>
      tenantFixture.runInTenant(async () => {
        const w = await seedWorld(prisma, tenantId);
        const trechos = legRouter(w, { A_STORE: ['osrm', 720] });
        const { portal, links, delivery } = buildPortal(prisma, trechos);
        relogio('20:00');
        const { a, b, runId } = await despachaAB(delivery, w);
        const corrida0 = await corridaDoPainel(delivery, w, runId);
        expect(corrida0.progress?.activeLeg).toMatchObject({
          toDeliveryId: a,
          from: { kind: 'STORE' },
          startsAt: t('20:00').toISOString(),
          positionState: 'ON_PLAN',
        });

        const run = await courierRun(links, w);
        relogio(hora);
        const depoisDeA = await portal.delivered(
          run,
          a,
          {},
          `courier.delivered.${a}`,
        );
        expect(depoisDeA.run.next).toEqual({ kind: 'STOP', deliveryId: b });
        const corrida1 = await corridaDoPainel(delivery, w, runId);
        expect(corrida1.progress?.reference).toEqual({
          kind: 'STOP_COMPLETED',
          deliveryId: a,
          at: t(hora).toISOString(),
        });
        expect(corrida1.progress?.activeLeg).toMatchObject({
          kind: 'TO_STOP',
          toDeliveryId: b,
          from: { kind: 'STOP', deliveryId: a },
          startsAt: t(hora).toISOString(),
          startsAtBasis: 'STOP_COMPLETED',
          geometry: { deliveryId: b, column: 'route' },
          geometryQuality: 'ROUTED',
          durationSec: 360,
          positionState: 'ON_PLAN',
        });

        // B NUNCA e marcada por relogio: passado o horario planejado dela,
        // continua DISPATCHED ate o fato.
        relogio('20:24');
        expect((await linha(prisma, w, b)).status).toBe('DISPATCHED');
        const corrida2 = await corridaDoPainel(delivery, w, runId);
        expect(corrida2.progress?.next).toEqual({
          kind: 'STOP',
          deliveryId: b,
        });

        relogio('20:25');
        const depoisDeB = await portal.delivered(
          run,
          b,
          {},
          `courier.delivered.${b}`,
        );
        expect(depoisDeB.run.next).toEqual({ kind: 'RETURN' });
        expect(depoisDeB.run.returnInfo).toMatchObject({
          fromDeliveryId: b,
          dueAt: t('20:34').toISOString(),
          basis: 'ROUTER',
        });
        const cabeca = await prisma.deliveryRun.findFirstOrThrow({
          where: { id: runId, tenantId, branchId: w.branchId },
        });
        expect(cabeca.returnDueAt?.toISOString()).toBe(
          t('20:34').toISOString(),
        );
        expect((await linha(prisma, w, b)).returnDueAt?.toISOString()).toBe(
          t('20:34').toISOString(),
        );
        // Nenhum dinheiro nasceu do fato fisico.
        expect(
          await prisma.deliveryOrder.count({
            where: { tenantId, branchId: w.branchId, settledAt: { not: null } },
          }),
        ).toBe(0);
        expect(
          await prisma.externalPaymentRecord.count({
            where: { tenantId, branchId: w.branchId },
          }),
        ).toBe(0);
        expect(await prisma.cashMovement.count({ where: { tenantId } })).toBe(
          0,
        );
        expect(
          await prisma.cashWalletEntry.count({ where: { tenantId } }),
        ).toBe(0);
        // Ninguem derivou nada: a volta planejada saia de B, onde terminou.
        expect(trechos.pedidos()).not.toContain('A_STORE');
      }),
  );

  ti(
    'V3-RUN09: includeReturned verdadeiro ou falso, com A retornada por parada, da o MESMO progress da corrida',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const trechos = legRouter(w, {});
      const { portal, links, delivery } = buildPortal(prisma, trechos);
      relogio('20:00');
      const { a, b, runId } = await despachaAB(delivery, w);
      const run = await courierRun(links, w);
      relogio('20:07');
      await portal.delivered(run, a, {}, `courier.delivered.${a}`);
      // O retorno POR PARADA do legado: A acertada e confirmada na loja
      // enquanto B ainda esta na rua. O filtro do painel
      // (`includeReturned=false`) tira A da lista (vira historico); a corrida
      // nao pode mudar por isso.
      relogio('20:09');
      await prisma.deliveryOrder.update({
        where: { id: a },
        data: { returnedAt: t('20:09'), settledAt: t('20:09') },
      });

      const semRetornadas = await delivery.mapSnapshot(
        w.tenantId,
        w.branchId,
        false,
      );
      const comRetornadas = await delivery.mapSnapshot(
        w.tenantId,
        w.branchId,
        true,
      );
      expect(semRetornadas.deliveries.map((d) => d.id)).not.toContain(a);
      expect(comRetornadas.deliveries.map((d) => d.id)).toContain(a);
      const corridaSem = semRetornadas.runs.find((r) => r.id === runId);
      const corridaCom = comRetornadas.runs.find((r) => r.id === runId);
      expect(corridaSem?.stopIds).toEqual([a, b]);
      expect(corridaSem?.progress).toEqual(corridaCom?.progress);
      expect(corridaSem?.plan).toEqual(corridaCom?.plan);
      // E o progress e o do FATO: A as 20:07, a perna A->B no plano.
      expect(corridaSem?.progress?.reference).toEqual({
        kind: 'STOP_COMPLETED',
        deliveryId: a,
        at: t('20:07').toISOString(),
      });
      expect(corridaSem?.progress?.activeLeg).toMatchObject({
        toDeliveryId: b,
        from: { kind: 'STOP', deliveryId: a },
        startsAt: t('20:07').toISOString(),
        geometry: { deliveryId: b, column: 'route' },
        positionState: 'ON_PLAN',
      });
    },
  );

  ti(
    'V3-RUN05: B antes de A: A sem geometria e ORDER_DIFFERS; A as 20:30: a volta de B nunca e usada, a de A e derivada depois do commit',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const trechos = legRouter(w, { A_STORE: ['osrm', 720] });
      const { portal, links, delivery } = buildPortal(prisma, trechos);
      const derivacoes = capturaDerivacoes(delivery);
      relogio('20:00');
      const { a, b, runId } = await despachaAB(delivery, w);
      const run = await courierRun(links, w);

      relogio('20:09');
      const depoisDeB = await portal.delivered(
        run,
        b,
        {},
        `courier.delivered.${b}`,
      );
      expect(depoisDeB.run.next).toEqual({ kind: 'STOP', deliveryId: a });
      const corrida1 = await corridaDoPainel(delivery, w, runId);
      expect(corrida1.progress?.activeLeg).toMatchObject({
        toDeliveryId: a,
        from: { kind: 'STOP', deliveryId: b },
        geometry: null,
        geometryQuality: 'NONE',
      });
      expect(corrida1.progress?.divergence).toContain('ORDER_DIFFERS');
      expect(corrida1.progress?.needsReview).toBe(true);
      expect(derivacoes.chamadas).toBe(0);

      relogio('20:30');
      const depoisDeA = await portal.delivered(
        run,
        a,
        {},
        `courier.delivered.${a}`,
      );
      // A volta sai de A. A hora nasce da derivacao DEPOIS do commit — a
      // resposta do toque (lida depois do commit) pode ou nao ja ve-la, e a
      // prova da hora vem abaixo, com a derivacao terminada.
      expect(depoisDeA.run.returnInfo?.fromDeliveryId).toBe(a);
      expect(await derivacoes.ultima()).toBe('DERIVED');

      const paradaA = await linha(prisma, w, a);
      expect(paradaA.returnRouteSource).toBe('osrm');
      expect(paradaA.returnRouteDurationSec).toBe(720);
      // Nenhuma distancia paga escrita pela estimativa.
      expect(paradaA.returnDistanceMeters).toBe(0);
      expect(paradaA.totalTravelMeters).toBeNull();
      const cabeca = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: runId, tenantId, branchId: w.branchId },
      });
      expect(cabeca.returnDueAt?.toISOString()).toBe(t('20:42').toISOString());
      const corrida2 = await corridaDoPainel(delivery, w, runId);
      expect(corrida2.progress?.activeLeg).toMatchObject({
        kind: 'RETURN',
        from: { kind: 'STOP', deliveryId: a },
        geometry: { deliveryId: a, column: 'return' },
      });
      expect(corrida2.progress?.returnEstimate).toEqual({
        fromDeliveryId: a,
        dueAt: t('20:42').toISOString(),
        basis: 'ROUTER',
      });
      // A volta de B (a planejada) continua gravada e NUNCA e a desenhada.
      expect((await linha(prisma, w, b)).returnRouteSource).toBe('osrm');
    },
  );

  ti(
    'V3-RUN05: com o roteirizador so em linha reta nada e gravado e a volta fica pendente, sem returnDueAt',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const trechos = legRouter(w, { A_STORE: ['straight', 700] });
      const { portal, links, delivery } = buildPortal(prisma, trechos);
      const derivacoes = capturaDerivacoes(delivery);
      relogio('20:00');
      const { a, b, runId } = await despachaAB(delivery, w);
      const run = await courierRun(links, w);
      relogio('20:09');
      await portal.delivered(run, b, {}, `courier.delivered.${b}`);
      relogio('20:30');
      await portal.delivered(run, a, {}, `courier.delivered.${a}`);
      expect(await derivacoes.ultima()).toBe('NO_ROUTER');

      const paradaA = await linha(prisma, w, a);
      expect(paradaA.returnRouteSource).toBeNull();
      expect(paradaA.returnDueAt).toBeNull();
      const cabeca = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: runId, tenantId, branchId: w.branchId },
      });
      expect(cabeca.returnDueAt).toBeNull();
      const corrida = await corridaDoPainel(delivery, w, runId);
      expect(corrida.progress?.returnEstimate).toEqual({
        fromDeliveryId: a,
        dueAt: null,
        basis: 'PENDING',
      });
      const vista = await portal.read(run);
      expect(vista.run.returnInfo).toMatchObject({
        fromDeliveryId: a,
        basis: 'PENDING',
        dueAt: null,
      });
    },
  );

  ti(
    'V3-RUN07b no portal: tudo cancelado na rua, a vista mostra as paradas tiradas com a mercadoria e a volta de origem desconhecida',
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const { portal, links, delivery } = buildPortal(prisma, legRouter(w, {}));
      relogio('20:00');
      const { a, b } = await despachaAB(delivery, w);
      const run = await courierRun(links, w);
      relogio('20:05');
      for (const id of [a, b]) {
        await delivery.cancelDelivery(
          tenantId,
          w.branchId,
          id,
          { reason: 'Cliente desistiu' },
          'gerente-integration',
        );
      }
      const vista = await portal.read(run);
      expect(vista.run.next).toEqual({ kind: 'RETURN' });
      expect(vista.run.returnInfo).toMatchObject({
        fromDeliveryId: null,
        basis: 'UNKNOWN_ORIGIN',
      });
      expect(
        (vista.run.removedStops ?? []).map((item) => [
          item.deliveryId,
          item.goodsOnBoard,
          item.visited,
        ]),
      ).toEqual(
        expect.arrayContaining([
          [a, true, false],
          [b, true, false],
        ]),
      );
      // Nada de endereco, nome ou telefone na parada tirada.
      for (const item of vista.run.removedStops ?? []) {
        expect(Object.keys(item).sort()).toEqual(
          [
            'code',
            'deliveryId',
            'goodsOnBoard',
            'neighborhood',
            'removedByStore',
            'status',
            'visited',
          ].sort(),
        );
      }
    },
  );
});

// ---------------------------------------------------------------------------
// Relogio (so o Date e falso)
// ---------------------------------------------------------------------------

const DIA = '2026-09-28';
function t(hhmm: string) {
  return new Date(`${DIA}T${hhmm}:00.000Z`);
}
function relogio(hhmm: string) {
  jest.useFakeTimers({
    now: t(hhmm),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
}

// ---------------------------------------------------------------------------
// Mundo e servicos
// ---------------------------------------------------------------------------

type World = {
  tenantId: string;
  branchId: string;
  courierId: string;
  loja: { lat: number; lng: number };
  a: { lat: number; lng: number };
  b: { lat: number; lng: number };
};

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina da Referencia',
      slug: `run-progress-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const courierId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'AVAILABLE',
      isActive: true,
    },
  });
  return {
    tenantId,
    branchId,
    courierId,
    loja: { lat: -23.55, lng: -46.63 },
    // A mais perto da loja: o otimizador poe A primeiro.
    a: { lat: -23.54, lng: -46.63 },
    b: { lat: -23.52, lng: -46.63 },
  };
}

async function despachaAB(delivery: DeliveryService, w: World) {
  const ids: string[] = [];
  for (const ponto of [w.a, w.b]) {
    const id = randomUUID();
    await (
      delivery as unknown as { prisma: PrismaService }
    ).prisma.deliveryOrder.create({
      data: {
        id,
        tenantId: w.tenantId,
        branchId: w.branchId,
        code: `#D-${randomUUID().slice(0, 6)}`,
        customerName: 'Cliente da parada',
        addressLine: 'Rua das Paradas, 10',
        neighborhood: 'Centro',
        latitude: ponto.lat,
        longitude: ponto.lng,
        totalCents: 3_000,
        paymentStatus: 'PAID',
        status: 'PENDING',
      },
    });
    await delivery.assign(w.tenantId, w.branchId, id, w.courierId);
    ids.push(id);
  }
  const [a, b] = ids;
  const despacho = await delivery.dispatch(w.tenantId, w.branchId, a);
  expect(despacho.stops.map((stop) => stop.id)).toEqual([a, b]);
  return { a, b, runId: despacho.runId as string };
}

async function corridaDoPainel(
  delivery: DeliveryService,
  w: World,
  runId: string,
): Promise<DeliveryRunDto> {
  const snapshot = await delivery.mapSnapshot(w.tenantId, w.branchId, false);
  const corrida = snapshot.runs.find((run) => run.id === runId);
  if (!corrida) throw new Error('corrida fora do painel');
  return corrida;
}

async function linha(prisma: PrismaService, w: World, id: string) {
  return prisma.deliveryOrder.findFirstOrThrow({
    where: { id, tenantId: w.tenantId, branchId: w.branchId },
  });
}

/**
 * O roteirizador por trecho, com os tempos do roteiro: loja->A 600 s, A->B
 * 360 s, B->loja 540 s; `extra` define a volta de A (usada so pela derivacao).
 */
function legRouter(w: World, extra: { A_STORE?: [string, number] }) {
  const nome = (p: { lat: number; lng: number }) =>
    p.lat === w.loja.lat
      ? 'STORE'
      : p.lat === w.a.lat
        ? 'A'
        : p.lat === w.b.lat
          ? 'B'
          : '?';
  const tabela: Record<string, [string, number]> = {
    STORE_A: ['osrm', 600],
    A_B: ['osrm', 360],
    B_STORE: ['osrm', 540],
    STORE_B: ['osrm', 1_000],
    ...extra,
  };
  const pedidos: string[] = [];
  return {
    pedidos: () => [...pedidos],
    routes: jest.fn(
      (
        de: { lat: number; lng: number },
        para: { lat: number; lng: number },
      ) => {
        const chave = `${nome(de)}_${nome(para)}`;
        pedidos.push(chave);
        const [source, durationSec] = tabela[chave] ?? ['osrm', 300];
        return Promise.resolve([
          {
            geometry: [
              [de.lng, de.lat],
              [para.lng, para.lat],
            ],
            durationSec,
            distanceMeters: durationSec * 4,
            source,
            liveTraffic: false,
            index: 0,
            label: 'Mais rapida',
            congestion: 'LOW',
            trafficDelaySec: null,
          },
        ]);
      },
    ),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
}

/** A derivacao pos-commit, observada: a promessa de cada chamada. */
function capturaDerivacoes(delivery: DeliveryService) {
  const promessas: Array<Promise<ReturnLegOutcome | 'FAILED'>> = [];
  const original = delivery.returnLeg.ensureWithRetry.bind(delivery.returnLeg);
  jest
    .spyOn(delivery.returnLeg, 'ensureWithRetry')
    .mockImplementation((scope) => {
      const promessa = original(scope);
      promessas.push(promessa);
      return promessa;
    });
  return {
    get chamadas() {
      return promessas.length;
    },
    async ultima() {
      // O aviso pos-commit agenda a derivacao numa microtarefa: espera ela
      // existir sem relogio (o setImmediate e real).
      for (let i = 0; i < 50 && promessas.length === 0; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      const ultima = promessas.at(-1);
      if (!ultima) throw new Error('nenhuma derivacao pedida');
      return ultima;
    },
  };
}

function buildPortal(
  prisma: PrismaService,
  routing: ReturnType<typeof legRouter>,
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
    routing as never,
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
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-da-referencia-da-corrida',
    }),
    audit,
    realtime,
    delivery,
  );
  const portal = new CourierLinkPublicController(
    links,
    new IdempotencyService(prisma),
  );
  return { links, portal, delivery };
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

/** O link emitido pela Central, resolvido pelo guard DE VERDADE. */
async function courierRun(
  links: CourierLinkService,
  w: World,
): Promise<CourierRunContext> {
  const issued = await links.issue(actor(w), w.courierId);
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
