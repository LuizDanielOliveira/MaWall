import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
  UserStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';
import {
  INTEGRATION_EVENT_PUBLISHER,
  type IntegrationEventPublisher,
} from '../src/domain-events/integration-event-publisher';
import { OutboxService } from '../src/domain-events/outbox.service';
import { hashTrackingToken } from '../src/public-store/public-order.service';
import { CourierPortalDriver } from './support/courier-portal-driver';
import { RealtimeProbe } from './support/realtime-probe';

jest.setTimeout(180_000);

/**
 * OS CONSUMIDORES DE UM MESMO FATO, A RECUPERACAO DEPOIS DE QUEDA E O
 * ISOLAMENTO ENTRE LOJAS, PELO HTTP E PELO SOCKET DE VERDADE (Entregas V3,
 * incremento 9).
 *
 * `AppModule` inteiro numa porta local; o tempo real pelo `socket.io-client`
 * (o transporte do painel), autenticado com o token que `AuthService.login`
 * emitiu para cada papel — o gateway escolhe as salas pelas permissoes REAIS
 * dele. O portal do entregador e o cliente real (`app.ts` num JSDOM de um
 * processo filho). O acompanhamento do cliente e a rota publica da loja.
 *
 *   - V3-SYN10: Central (so `delivery.view`), KDS (so `kitchen.queue.view`),
 *     caixa (`bill.view` + `cash_register.view`), cliente e portal abertos no
 *     "Entreguei": cada um recebe so o que o contrato do seu dominio lhe da,
 *     nenhum corpo carrega nome, telefone ou endereco, e todos convergem para
 *     o MESMO fato (a mesma entrega, o mesmo horario fisico).
 *   - V3-SYN11: o socket e o worker caem; duas entregas acontecem no buraco.
 *     Na volta, nada e reprisado pelo socket; o estado vem do mecanismo
 *     duravel — o instantaneo HTTP, a revisao do portal, a fila do outbox
 *     escoada UMA vez — e o portal mostra o agora sem anunciar o passado.
 *   - V3-MIG05: outra filial do mesmo tenant e outro tenant, abertos ao mesmo
 *     tempo: nenhum socket, canal do portal, recibo, consulta, cache ou evento
 *     do outbox atravessa a fronteira.
 */

const PORTAL_ORIGIN = 'https://pedir.mawall.test';
const CENTRAL_ORIGIN = 'http://localhost:5173';
const TOTAL = 3_500;
const CUSTOMER = {
  name: 'Beatriz Consumidora',
  phone: '11977776666',
  address: 'Rua das Acacias, 742',
};

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  COURIER_LINK: 'true',
  PUBLIC_STOREFRONT: 'true',
  PUBLIC_STORE_ENABLED: 'true',
  TRUST_PROXY: '127.0.0.1/32',
  PUBLIC_STORE_TOKEN_SECRET: '3d'.repeat(32),
  PUBLIC_STORE_ORIGIN: PORTAL_ORIGIN,
  BACKGROUND_JOBS_MODE: 'off',
} as const;

type Session = { authorization: string; token: string };

type World = {
  tenantId: string;
  branchId: string;
  slug: string;
  stationId: string;
  productId: string;
  ingredientId: string;
  dispatcher: Session;
};

type Stop = {
  deliveryId: string;
  orderId: string;
  itemId: string;
  ticketId: string;
  trackingToken: string;
};

describe('Consumidores, recuperacao e isolamento (e2e, Entregas V3 inc. 9)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let serverBase: string;
  const originalEnvironment: Record<string, string | undefined> = {};
  const probes: RealtimeProbe[] = [];
  const portals: CourierPortalDriver[] = [];

  let a1: World;
  let a2: World;
  let b1: World;

  beforeAll(async () => {
    for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
      originalEnvironment[key] = process.env[key];
      process.env[key] = value;
    }
    try {
      const { AppModule } =
        jest.requireActual<typeof import('../src/app.module')>(
          '../src/app.module',
        );
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleFixture.createNestApplication();
      app.setGlobalPrefix('api');
      app.use(cookieParser());
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
      );
      await app.listen(0, '127.0.0.1');
      const server = app.getHttpServer() as unknown as {
        address(): AddressInfo;
      };
      serverBase = `http://127.0.0.1:${server.address().port}`;
      prisma = app.get(PrismaService);
      tenantContext = app.get(TenantContextService);
      const tenantA = randomUUID();
      a1 = await seedWorld(tenantA, { createTenant: true });
      a2 = await seedWorld(tenantA, { createTenant: false });
      b1 = await seedWorld(randomUUID(), { createTenant: true });
    } catch (error) {
      restoreEnvironment();
      throw error;
    }
  });

  afterEach(async () => {
    while (probes.length > 0) probes.pop()?.close();
    while (portals.length > 0) await portals.pop()?.close();
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } finally {
      restoreEnvironment();
    }
  });

  // =========================================================================
  // V3-SYN10
  // =========================================================================

  it('V3-SYN10: Central, KDS, caixa, cliente e portal com permissoes distintas — cada um recebe so o seu contrato, sem dado pessoal no socket, e todos convergem para o MESMO fato', async () => {
    const courierId = await seedCourier(a1);
    const runId = await seedRun(a1, courierId);
    const stop = await seedStop(a1, { courierId, runId, seq: 1 });
    const runToken = await issueLink(a1, courierId);

    const central = await probe(await seedRoleUser(a1, ['delivery.view']));
    const kdsSession = await seedRoleUser(a1, ['kitchen.queue.view']);
    const kds = await probe(kdsSession);
    const caixaSession = await seedRoleUser(a1, [
      'bill.view',
      'cash_register.view',
    ]);
    const caixa = await probe(caixaSession);
    const centralSession = await seedRoleUser(a1, ['delivery.view']);

    // O PORTAL escuta o canal com a revisao que mostra.
    const r0 = await portalRevision(runToken);
    const canal = changes(runToken, r0);

    // O FATO: "Entreguei" do portal V3, em dinheiro.
    const entregue = await deliverV2(runToken, runId, stop.deliveryId);
    expect(outcome(entregue)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });

    // O CANAL DO PORTAL acorda com a revisao nova — so revisao e relogio.
    const acordou = await canal;
    expect(outcome(acordou)).toMatchObject({ status: 200 });
    expect(Object.keys(acordou.body as object).sort()).toEqual([
      'revision',
      'serverNow',
    ]);
    expect((acordou.body as { revision: number }).revision).toBeGreaterThan(r0);

    // O SOCKET: cada papel recebe o contrato do seu dominio.
    expect(
      await central.waitFor((events) =>
        events.some(
          (e) =>
            e.event === 'delivery.updated' &&
            e.envelope.data?.deliveryOrderId === stop.deliveryId,
        ),
      ),
    ).toBe(true);
    expect(
      await kds.waitFor((events) =>
        events.some(
          (e) =>
            e.event === 'kitchen.ticket.delivered' &&
            e.envelope.data?.ticketId === stop.ticketId,
        ),
      ),
    ).toBe(true);
    // Um respiro para qualquer evento atrasado chegar antes de afirmar o que
    // NAO chegou.
    await new Promise((resolve) => setTimeout(resolve, 750));

    const nomes = (who: RealtimeProbe) => [
      ...new Set(who.business().map((e) => e.event)),
    ];
    // A CENTRAL (so delivery.view): a entrega; nunca pedido, estoque ou conta.
    expect(nomes(central)).toContain('delivery.updated');
    for (const proibido of ['order.updated', 'stock.updated', 'bill.updated']) {
      expect(nomes(central)).not.toContain(proibido);
    }
    // A COZINHA (so kitchen.queue.view): a comanda entregue, so com ids — e
    // nenhum evento de entrega, entregador, pedido ou estoque.
    const comanda = kds.named('kitchen.ticket.delivered')[0];
    expect(comanda.envelope).toMatchObject({
      tenantId: a1.tenantId,
      branchId: a1.branchId,
      data: {
        ticketId: stop.ticketId,
        orderId: stop.orderId,
        deliveryId: stop.deliveryId,
        status: 'DELIVERED',
      },
    });
    expect(Object.keys(comanda.envelope.data ?? {}).sort()).toEqual([
      'deliveryId',
      'orderId',
      'status',
      'ticketId',
    ]);
    for (const nome of nomes(kds)) {
      expect(nome).not.toMatch(/^(delivery|courier|order|stock)\./);
    }
    // O CAIXA: nada de entrega, entregador, pedido ou estoque — o gesto da
    // porta e declaracao, nao recebimento.
    for (const nome of nomes(caixa)) {
      expect(nome).not.toMatch(/^(delivery|courier|order|stock)\./);
    }
    // NENHUM corpo de socket carrega o cliente.
    const tudo = JSON.stringify([central.events, kds.events, caixa.events]);
    for (const pessoal of Object.values(CUSTOMER)) {
      expect(tudo).not.toContain(pessoal);
    }

    // A CONVERGENCIA: cada um le o MESMO fato pela sua porta.
    const doca = await get(centralSession, '/delivery/overview');
    expect(outcome(doca)).toMatchObject({ status: 200 });
    const naDoca = (
      doca.body as {
        deliveries: Array<{
          id: string;
          status: string;
          deliveredAt: string | null;
        }>;
      }
    ).deliveries.find((d) => d.id === stop.deliveryId);
    expect(naDoca).toMatchObject({ status: 'DELIVERED' });
    const naCozinha = await get(
      kdsSession,
      `/kitchen/tickets/${stop.ticketId}`,
    );
    expect(outcome(naCozinha)).toMatchObject({
      status: 200,
      body: { id: stop.ticketId, status: 'DELIVERED' },
    });
    const noCliente = await request(app.getHttpServer()).get(
      `/api/public/v1/s/${a1.slug}/t/${stop.trackingToken}`,
    );
    expect(outcome(noCliente)).toMatchObject({
      status: 200,
      body: { journeyStep: 'ENTREGUE' },
    });
    const noPortal = await portalView(runToken);
    const paradaNoPortal = noPortal.run.stops.find(
      (s) => s.deliveryId === stop.deliveryId,
    );
    expect(paradaNoPortal).toMatchObject({ status: 'DELIVERED' });
    // O MESMO horario fisico na Central e no portal.
    expect(naDoca?.deliveredAt).toBe(
      paradaNoPortal?.courierReportedDeliveredAt,
    );

    // AS FRONTEIRAS: cada papel so abre a sua porta.
    expect((await get(kdsSession, '/delivery/overview')).status).toBe(403);
    expect((await get(caixaSession, '/delivery/overview')).status).toBe(403);
    expect(
      (await get(centralSession, `/kitchen/tickets/${stop.ticketId}`)).status,
    ).toBe(403);
  });

  // =========================================================================
  // V3-SYN11
  // =========================================================================

  it('V3-SYN11: socket e worker caem, duas entregas acontecem no buraco — na volta nada e reprisado; instantaneo, revisao do portal e outbox recuperam os fatos e os efeitos uma vez; o portal mostra o agora sem anunciar o passado', async () => {
    const courierId = await seedCourier(a1);
    const runId = await seedRun(a1, courierId);
    const a = await seedStop(a1, { courierId, runId, seq: 1 });
    const b = await seedStop(a1, { courierId, runId, seq: 2 });
    const runToken = await issueLink(a1, courierId);

    // O PORTAL REAL aberto no aparelho; a Central e a cozinha conectadas.
    const { driver: portal, first } = await openPortal(runToken);
    expect(first.view?.stops.map((s) => s.status)).toEqual([
      'DISPATCHED',
      'DISPATCHED',
    ]);
    const centralSession = await seedRoleUser(a1, ['delivery.view']);
    const kdsSession = await seedRoleUser(a1, ['kitchen.queue.view']);
    const central = await probe(centralSession);
    const kds = await probe(kdsSession);
    const r0 = await portalRevision(runToken);

    // A QUEDA: o socket da Central e o da cozinha caem, e o worker do outbox
    // nao esta rodando (sem Kafka e com os jobs desligados, a fila espera).
    central.close();
    kds.close();
    const orderIds = [a.orderId, b.orderId];
    expect(await outboxOf(orderIds)).toEqual([]);

    // NO BURACO: o motoboy entrega A e B (outro aparelho, pelo HTTP).
    for (const stop of [a, b]) {
      const entregue = await deliverV2(runToken, runId, stop.deliveryId);
      expect(outcome(entregue)).toMatchObject({ status: 200 });
    }
    // Os efeitos DURAVEIS ja estao gravados, na mesma transacao do fato: o
    // estoque (um movimento por item) e a fila do outbox, pendente.
    expect(await saleConsumptions([a.itemId])).toBe(1);
    expect(await saleConsumptions([b.itemId])).toBe(1);
    const pendentes = await outboxOf(orderIds);
    expect(pendentes.length).toBeGreaterThan(0);
    expect(new Set(pendentes.map((row) => row.status))).toEqual(
      new Set(['PENDING']),
    );

    // A VOLTA DO SOCKET: nada do que aconteceu no buraco e reprisado.
    await central.open();
    await kds.open();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const doBuraco = (who: RealtimeProbe) =>
      who
        .business()
        .filter((e) =>
          [a.deliveryId, b.deliveryId, a.orderId, b.orderId].some((id) =>
            JSON.stringify(e.envelope.data ?? {}).includes(id),
          ),
        );
    expect(doBuraco(central)).toEqual([]);
    expect(doBuraco(kds)).toEqual([]);
    // O que o painel faz ao reconectar (`resyncOperationalQueries`): rele o
    // instantaneo — e o instantaneo e a fonte canonica.
    const doca = await get(centralSession, '/delivery/overview');
    const naDoca = (
      doca.body as { deliveries: Array<{ id: string; status: string }> }
    ).deliveries.filter((d) => [a.deliveryId, b.deliveryId].includes(d.id));
    expect(naDoca.map((d) => d.status)).toEqual(['DELIVERED', 'DELIVERED']);
    for (const stop of [a, b]) {
      const ticket = await get(kdsSession, `/kitchen/tickets/${stop.ticketId}`);
      expect(outcome(ticket)).toMatchObject({
        status: 200,
        body: { status: 'DELIVERED' },
      });
    }

    // O PORTAL: o canal responde NA HORA com a revisao de agora (o contador
    // e do banco), e a leitura mostra o agora — sem anunciar as entregas que
    // ele nao tocou deste aparelho.
    const canal = await changes(runToken, r0);
    expect((canal.body as { revision: number }).revision).toBeGreaterThan(r0);
    const agora = await portal.refresh();
    expect(agora.view?.stops.map((s) => s.status)).toEqual([
      'DELIVERED',
      'DELIVERED',
    ]);
    expect(agora.notice).toBeNull();
    expect(agora.commands).toEqual([]);

    // A VOLTA DO WORKER: o outbox escoa cada evento UMA vez; a segunda
    // passada nao encontra nada deles.
    const publisher = app.get<IntegrationEventPublisher>(
      INTEGRATION_EVENT_PUBLISHER,
    );
    const publicados: string[] = [];
    const publish = jest
      .spyOn(publisher, 'publish')
      .mockImplementation((event) => {
        publicados.push(event.id);
        return Promise.resolve();
      });
    try {
      // O relay com o MESMO escopo do job de producao
      // (`BackgroundJobProcessor.process` -> `outbox.relay`).
      const outbox = app.get(OutboxService);
      const relay = () =>
        tenantContext.runWithSystemScope(
          {
            name: 'background-job-execution',
            owner: 'BackgroundJobProcessor.process',
            reason: 'Executar job global allowlisted outbox.relay',
            subject: 'outbox.relay',
          },
          () => outbox.flushPending(500),
        );
      await relay();
      await relay();
    } finally {
      publish.mockRestore();
    }
    const escoados = await outboxOf(orderIds);
    expect(new Set(escoados.map((row) => row.status))).toEqual(
      new Set(['PUBLISHED']),
    );
    for (const row of escoados) {
      expect(publicados.filter((id) => id === row.id)).toHaveLength(1);
    }
    // E o estoque continua um movimento por item.
    expect(await saleConsumptions([a.itemId, b.itemId])).toBe(2);
  });

  // =========================================================================
  // V3-MIG05
  // =========================================================================

  it('V3-MIG05: outra filial e outro tenant abertos ao mesmo tempo — nenhum socket, canal do portal, recibo, consulta, cache ou evento do outbox atravessa a fronteira', async () => {
    const courierA = await seedCourier(a1);
    const runA = await seedRun(a1, courierA);
    const stopA = await seedStop(a1, {
      courierId: courierA,
      runId: runA,
      seq: 1,
    });
    const tokenA = await issueLink(a1, courierA);

    const courierA2 = await seedCourier(a2);
    const runA2 = await seedRun(a2, courierA2);
    const stopA2 = await seedStop(a2, {
      courierId: courierA2,
      runId: runA2,
      seq: 1,
    });

    const courierB = await seedCourier(b1);
    const runB = await seedRun(b1, courierB);
    const stopB = await seedStop(b1, {
      courierId: courierB,
      runId: runB,
      seq: 1,
    });
    const tokenB = await issueLink(b1, courierB);

    const vizinhaSession = await seedRoleUser(a2, [
      'delivery.view',
      'kitchen.queue.view',
    ]);
    const outraContaSession = await seedRoleUser(b1, [
      'delivery.view',
      'kitchen.queue.view',
      'bill.view',
      'cash_register.view',
    ]);
    const vizinha = await probe(vizinhaSession);
    const outraConta = await probe(outraContaSession);

    // O CANAL DO PORTAL da outra conta fica segurado enquanto A1 escreve.
    const rB = await portalRevision(tokenB);
    const canalB = changes(tokenB, rB);

    const entregueA = await deliverV2(tokenA, runA, stopA.deliveryId);
    expect(outcome(entregueA)).toMatchObject({ status: 200 });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    // Nada de A1 chega a outra filial nem a outra conta.
    expect(vizinha.business()).toEqual([]);
    expect(outraConta.business()).toEqual([]);
    expect(await stillPending(canalB, 250)).toBe(true);
    // O canal de B continua vivo: o fato DELA o acorda.
    const entregueB = await deliverV2(tokenB, runB, stopB.deliveryId);
    expect(outcome(entregueB)).toMatchObject({ status: 200 });
    const acordouB = await canalB;
    expect((acordouB.body as { revision: number }).revision).toBeGreaterThan(
      rB,
    );
    // E o socket da outra conta recebe o fato DELA, com o escopo dela.
    expect(
      await outraConta.waitFor((events) =>
        events.some(
          (e) =>
            e.event === 'delivery.updated' &&
            e.envelope.data?.deliveryOrderId === stopB.deliveryId,
        ),
      ),
    ).toBe(true);
    for (const e of outraConta.business()) {
      expect(e.envelope.tenantId).toBe(b1.tenantId);
      expect(JSON.stringify(e.envelope)).not.toContain(stopA.deliveryId);
    }
    expect(vizinha.business()).toEqual([]);

    // CONSULTA E RECIBO CRUZADOS: 404, e nao 403 — a existencia nao vaza.
    for (const path of [
      `/delivery/runs/${runA}`,
      `/delivery/runs/${runA}/receipt`,
    ]) {
      expect({
        path,
        status: (await get(outraContaSession, path)).status,
      }).toEqual({ path, status: 404 });
      expect({
        path,
        status: (await get(vizinhaSession, path)).status,
      }).toEqual({
        path,
        status: 404,
      });
    }
    expect(
      (await get(outraContaSession, `/kitchen/tickets/${stopA.ticketId}`))
        .status,
    ).toBe(404);
    // O PORTAL da outra conta nao le nem escreve na corrida de A1.
    const portalCruzado = [
      await request(app.getHttpServer())
        .get(`/api/public/v1/run/${tokenB}/runs/${runA}/receipt`)
        .set('Origin', PORTAL_ORIGIN),
      await request(app.getHttpServer())
        .get(`/api/public/v1/run/${tokenB}/stops/${stopA.deliveryId}/journey`)
        .set('Origin', PORTAL_ORIGIN),
      await request(app.getHttpServer())
        .post(`/api/public/v1/run/${tokenB}/stops/${stopA.deliveryId}/arrived`)
        .set('Origin', PORTAL_ORIGIN)
        .set('Idempotency-Key', `courier.arrived.${stopA.deliveryId}`)
        .send({}),
    ];
    expect(portalCruzado.map((r) => r.status)).toEqual([404, 404, 404]);

    // O INSTANTANEO (e o cache da inteligencia do mapa, por filial): cada
    // Central so ve a sua operacao.
    const idsDe = async (session: Session) => {
      const response = await get(session, '/delivery/overview');
      expect(outcome(response)).toMatchObject({ status: 200 });
      return JSON.stringify(response.body);
    };
    const docaVizinha = await idsDe(vizinhaSession);
    expect(docaVizinha).toContain(stopA2.deliveryId);
    expect(docaVizinha).not.toContain(stopA.deliveryId);
    expect(docaVizinha).not.toContain(runA);
    const docaOutraConta = await idsDe(outraContaSession);
    expect(docaOutraConta).toContain(stopB.deliveryId);
    for (const alheio of [stopA.deliveryId, stopA2.deliveryId, runA, runA2]) {
      expect(docaOutraConta).not.toContain(alheio);
    }

    // O OUTBOX: os eventos do fato de A1 carregam o escopo de A1, e so ele.
    const eventosA = await outboxOf([stopA.orderId], a1.tenantId);
    expect(eventosA.length).toBeGreaterThan(0);
    for (const row of eventosA) {
      expect({ tenantId: row.tenantId, branchId: row.branchId }).toEqual({
        tenantId: a1.tenantId,
        branchId: a1.branchId,
      });
    }
    expect(await outboxOf([stopA.orderId], b1.tenantId)).toEqual([]);
    // E nenhum estoque de outra loja se moveu.
    expect(await saleConsumptions([stopA2.itemId], a2)).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Apoio
  // -------------------------------------------------------------------------

  async function probe(session: Session) {
    const connected = await RealtimeProbe.connect(serverBase, session.token);
    probes.push(connected);
    return connected;
  }

  async function openPortal(runToken: string) {
    const opened = await CourierPortalDriver.open({
      serverBase,
      runToken,
      portalOrigin: PORTAL_ORIGIN,
    });
    portals.push(opened.driver);
    return opened;
  }

  function outcome(response: Response) {
    return { status: response.status, body: response.body as unknown };
  }

  function get(session: Session, path: string) {
    return request(app.getHttpServer())
      .get(`/api${path}`)
      .set('Authorization', session.authorization);
  }

  function changes(runToken: string, after: number) {
    return request(app.getHttpServer())
      .get(`/api/public/v1/run/${runToken}/changes?after=${after}`)
      .set('Origin', PORTAL_ORIGIN)
      .then((response) => response);
  }

  type PortalView = {
    sync?: { revision: number };
    run: {
      stops: Array<{
        deliveryId: string;
        status: string;
        courierReportedDeliveredAt: string | null;
        payment: { basis: unknown } | null;
      }>;
    };
  };

  async function portalView(runToken: string): Promise<PortalView> {
    const response = await request(app.getHttpServer())
      .get(`/api/public/v1/run/${runToken}`)
      .set('Origin', PORTAL_ORIGIN);
    expect(outcome(response)).toMatchObject({ status: 200 });
    return response.body as PortalView;
  }

  async function portalRevision(runToken: string): Promise<number> {
    return (await portalView(runToken)).sync?.revision ?? 0;
  }

  /** O "Entreguei" do portal V3 (porta v2): base lida da vista, dinheiro. */
  async function deliverV2(
    runToken: string,
    runId: string,
    deliveryId: string,
  ): Promise<Response> {
    const stop = (await portalView(runToken)).run.stops.find(
      (entry) => entry.deliveryId === deliveryId,
    );
    const intentId = randomUUID().replaceAll('-', '');
    return request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${deliveryId}/delivered`)
      .set('Origin', PORTAL_ORIGIN)
      .set(
        'Idempotency-Key',
        `courier.v2.deliver.${runId}.${deliveryId}.1.${intentId}`,
      )
      .send({
        runId,
        attempt: 1,
        intentId,
        paymentBasis: stop?.payment?.basis,
        payment: {
          outcome: 'RECEIVED',
          parts: [{ method: 'CASH', amountCents: TOTAL }],
        },
      });
  }

  async function issueLink(world: World, courierId: string): Promise<string> {
    const link = await request(app.getHttpServer())
      .post(`/api/delivery/couriers/${courierId}/link`)
      .set('Authorization', world.dispatcher.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `link-${randomUUID()}`)
      .send({});
    expect(outcome(link).status).toBeLessThan(300);
    const { href } = link.body as { href: string };
    return href.slice(href.lastIndexOf('/') + 1);
  }

  async function stillPending(
    promise: Promise<unknown>,
    ms: number,
  ): Promise<boolean> {
    const pending = Symbol('pending');
    const result = await Promise.race([
      promise.then(() => 'settled'),
      new Promise<symbol>((resolve) => setTimeout(() => resolve(pending), ms)),
    ]);
    return result === pending;
  }

  function outboxOf(orderIds: string[], tenantId = a1.tenantId) {
    return tenantContext.runWithTenant(tenantId, () =>
      prisma.outboxEvent.findMany({
        where: { tenantId, aggregateId: { in: orderIds } },
        select: { id: true, status: true, tenantId: true, branchId: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
  }

  function saleConsumptions(itemIds: string[], world: World = a1) {
    return tenantContext.runWithTenant(world.tenantId, () =>
      prisma.stockMovement.count({
        where: {
          tenantId: world.tenantId,
          branchId: world.branchId,
          type: StockMovementType.SALE_CONSUMPTION,
          referenceId: { in: itemIds },
        },
      }),
    );
  }

  function restoreEnvironment() {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  /** Um usuario real, da filial, com UM papel e so as permissoes pedidas. */
  async function seedRoleUser(
    world: Pick<World, 'tenantId' | 'branchId'>,
    keys: readonly string[],
  ): Promise<Session> {
    const id = randomUUID();
    const email = `consumidor.${id}@mawall.invalid`;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await argon2.hash(password);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear papel do e2e de consumidores (inc. 9)',
      },
      async () => {
        await prisma.user.create({
          data: {
            id,
            tenantId: world.tenantId,
            branchId: world.branchId,
            name: `Papel ${keys.join(' + ')}`,
            email,
            passwordHash,
            passwordConfiguredAt: new Date(),
            authVersion: 1,
            status: UserStatus.ACTIVE,
          },
        });
        const role = await prisma.role.create({
          data: {
            tenantId: world.tenantId,
            key: `consumidor-${randomUUID().slice(0, 8)}`,
            name: `Papel ${keys.join(' + ')}`,
          },
        });
        for (const key of keys) {
          const permission = await prisma.permission.upsert({
            where: { key },
            update: {},
            create: { key, name: key, module: key.split('.')[0] },
          });
          await prisma.rolePermission.create({
            data: { roleId: role.id, permissionId: permission.id },
          });
        }
        await prisma.userRole.create({
          data: { tenantId: world.tenantId, userId: id, roleId: role.id },
        });
      },
    );
    const auth = app.get(AuthService);
    const result = await tenantContext.runWithTenant(world.tenantId, () =>
      auth.login(email, password),
    );
    if (result.mfaRequired) {
      throw new Error('o papel do e2e nao tem segundo fator cadastrado');
    }
    return {
      authorization: `Bearer ${result.accessToken}`,
      token: result.accessToken,
    };
  }

  /** Uma filial com vitrine, caixa, cozinha, receita e o despachante dela. */
  async function seedWorld(
    tenantId: string,
    options: { createTenant: boolean },
  ): Promise<World> {
    const branchId = randomUUID();
    const slug = `consumidores-${randomUUID().slice(0, 12)}`;
    const stationId = randomUUID();
    const productId = randomUUID();
    const ingredientId = randomUUID();
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear filial do e2e de consumidores (inc. 9)',
      },
      async () => {
        if (options.createTenant) {
          await prisma.tenant.create({
            data: {
              id: tenantId,
              name: 'Consumidores da V3 E2E',
              slug: `consumidores-v3-e2e-${randomUUID()}`,
            },
          });
        }
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: `Loja ${slug}`,
            slug,
            latitude: -23.55,
            longitude: -46.63,
            publicOrderingEnabled: true,
          },
        });
        await prisma.branchStorefrontSlug.create({
          data: { slug, tenantId, branchId, createdBy: 'e2e-fixture' },
        });
        await prisma.cashRegister.create({
          data: {
            tenantId,
            branchId,
            name: 'Caixa 1',
            status: 'OPEN',
            openedAt: new Date(),
            openedBy: 'e2e-fixture',
          },
        });
        await prisma.kitchenStation.create({
          data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
        });
        await prisma.ingredient.create({
          data: {
            id: ingredientId,
            tenantId,
            branchId,
            name: 'Pao',
            unit: UnitOfMeasure.UNIT,
            currentStock: new Prisma.Decimal(50),
            minimumStock: new Prisma.Decimal(0),
            averageCostCents: 100,
          },
        });
        await prisma.product.create({
          data: {
            id: productId,
            tenantId,
            branchId,
            name: 'Lanche',
            priceCents: TOTAL,
          },
        });
        const recipeId = randomUUID();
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
      },
    );
    const dispatcher = await seedRoleUser({ tenantId, branchId }, [
      'delivery.view',
      'delivery.dispatch',
    ]);
    return {
      tenantId,
      branchId,
      slug,
      stationId,
      productId,
      ingredientId,
      dispatcher,
    };
  }

  function seedCourier(world: World): Promise<string> {
    return tenantContext.runWithTenant(world.tenantId, async () => {
      const id = randomUUID();
      await prisma.courier.create({
        data: {
          id,
          tenantId: world.tenantId,
          branchId: world.branchId,
          name: 'Joao da moto',
          phone: '11988880000',
          status: 'ON_ROUTE',
          isActive: true,
        },
      });
      return id;
    });
  }

  function seedRun(world: World, courierId: string): Promise<string> {
    return tenantContext.runWithTenant(world.tenantId, async () => {
      const id = randomUUID();
      await prisma.deliveryRun.create({
        data: {
          id,
          tenantId: world.tenantId,
          branchId: world.branchId,
          courierId,
          dispatchedAt: new Date(Date.now() - 30 * 60_000),
          dispatchedBy: 'e2e-fixture',
          changeFundCents: null,
        },
      });
      return id;
    });
  }

  /** Um pedido do link publico na rua, com acompanhamento do cliente. */
  function seedStop(
    world: World,
    input: { courierId: string; runId: string; seq: number },
  ): Promise<Stop> {
    return tenantContext.runWithTenant(world.tenantId, async () => {
      const { tenantId, branchId } = world;
      const orderId = randomUUID();
      const itemId = randomUUID();
      const ticketId = randomUUID();
      const deliveryId = randomUUID();
      const trackingToken = `rastreio-${randomUUID()}${randomUUID()}`;
      await prisma.order.create({
        data: {
          id: orderId,
          tenantId,
          branchId,
          code: `DLV-${orderId.slice(0, 8)}`,
          channel: 'DELIVERY',
          origin: 'PUBLIC_LINK',
          status: 'READY',
          createdBy: 'e2e-fixture',
          subtotalCents: TOTAL,
          totalCents: TOTAL,
        },
      });
      await prisma.orderItem.create({
        data: {
          id: itemId,
          tenantId,
          branchId,
          orderId,
          productId: world.productId,
          kitchenStationId: world.stationId,
          quantity: 1,
          unitPriceCents: TOTAL,
          status: OrderItemStatus.READY,
          stockTimingSnapshot: 'ON_ITEM_DELIVERED',
          recipeSnapshot: [
            {
              ingredientId: world.ingredientId,
              ingredientName: 'Pao',
              quantityPerUnit: '1',
              unitCostCents: 100,
            },
          ],
        },
      });
      await prisma.kitchenTicket.create({
        data: {
          id: ticketId,
          tenantId,
          branchId,
          orderId,
          kitchenStationId: world.stationId,
          status: 'READY',
          readyAt: new Date(Date.now() - 35 * 60_000),
          items: { create: [{ orderItemId: itemId }] },
        },
      });
      await prisma.bill.create({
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
      });
      await prisma.publicOrderTicket.create({
        data: {
          tenantId,
          branchId,
          orderId,
          clientRequestId: randomUUID(),
          trackingTokenHash: hashTrackingToken(trackingToken),
          channel: 'DELIVERY',
          status: 'ACCEPTED',
          customerName: CUSTOMER.name,
          customerPhone: CUSTOMER.phone,
          itemsSnapshot: [],
          subtotalCents: TOTAL,
          totalCents: TOTAL,
          menuEtag: 'etag',
          expiresAt: new Date(Date.now() + 60 * 60_000),
          sourceIpHash: 'hash',
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: TOTAL,
          cashChangeCents: 0,
        },
      });
      await prisma.deliveryOrder.create({
        data: {
          id: deliveryId,
          tenantId,
          branchId,
          orderId,
          code: `#D-${deliveryId.slice(0, 4)}`,
          customerName: CUSTOMER.name,
          phone: CUSTOMER.phone,
          addressLine: CUSTOMER.address,
          neighborhood: 'Centro',
          latitude: -23.52 + input.seq * 0.001,
          longitude: -46.63,
          items: [{ name: 'Lanche', qty: 1 }],
          totalCents: TOTAL,
          courierId: input.courierId,
          runId: input.runId,
          attemptNo: 1,
          routeSeq: input.seq,
          distanceMeters: 2_000,
          returnDistanceMeters: 2_000,
          dispatchedAt: new Date(Date.now() - 30 * 60_000),
          status: 'DISPATCHED',
          paymentStatus: 'PENDING',
          paymentMethod: 'CASH',
          version: 1,
        },
      });
      return { deliveryId, orderId, itemId, ticketId, trackingToken };
    });
  }
});
