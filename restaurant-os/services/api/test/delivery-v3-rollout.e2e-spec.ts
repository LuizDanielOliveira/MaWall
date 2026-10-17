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
import { courierIncidentIdempotencyKey } from '../src/delivery/delivery-incident';
import { CourierPortalDriver } from './support/courier-portal-driver';

jest.setTimeout(180_000);

/**
 * ROLLOUT, CONVIVENCIA DE VERSOES E O RECOLHER DEPOIS DA CONCLUSAO FISICA,
 * PELO HTTP DE VERDADE (Entregas V3, incremento 9).
 *
 * `AppModule` inteiro numa porta local: `CsrfOriginGuard`, `JwtAuthGuard`,
 * `PermissionGuard`, `ReleaseCapabilityGuard`, o `CourierLinkGuard` do portal,
 * o kernel HTTP de idempotencia e o journal de cada comando. As sessoes da
 * Central saem de `AuthService.login` (senha argon2 no banco descartavel);
 * nenhum token e assinado aqui. O link do entregador e EMITIDO pela Central.
 *
 * O PORTAL NOVO e o cliente real (`apps/menu/src/courier/app.ts`) num processo
 * filho com JSDOM (`support/courier-portal-client.mjs`), falando HTTP com este
 * servidor. O PORTAL ANTIGO e o envelope de antes da V3, byte a byte: a chave
 * deterministica `courier.<acao>.<entrega>` e o corpo sem corrida nem
 * tentativa (`commandKey`/`commandBody` com identidade nula, que
 * `apps/menu/src/courier/api.test.ts` prende como o de antes).
 *
 *   - V3-FIN01: o Recolher normal depois do "Entreguei": um gesto, um comando
 *     canonico, um conjunto de efeitos financeiros; pedido, itens, comanda e
 *     estoque nao sao refeitos; 403 sem as permissoes do dinheiro, 400 sem
 *     chave, 428 sem `If-Match`; a mesma chave repete a resposta.
 *   - V3-RUN02: o MESMO link atravessa a corrida nova. O rascunho do codigo e
 *     o comando incerto da corrida velha nao entram na nova; a intencao velha
 *     nao atinge a tentativa nova; o link continua valendo para a pessoa.
 *   - V3-MIG01 / V2-F01: o portal antigo numa corrida V3 — compativel na
 *     primeira saida, recusa recuperavel (409 `COURIER_CLIENT_OUTDATED`) na
 *     tentativa nova, sem mutacao; o novo, no mesmo link, segue.
 *   - V3-MIG02 / V2-F01: uma corrida despachada pela geracao anterior
 *     atravessa o rollout: a V3 conclui o que a anterior deixou, com um
 *     movimento de estoque por item e um recebimento por conta.
 */

const PORTAL_ORIGIN = 'https://pedir.mawall.test';
const CENTRAL_ORIGIN = 'http://localhost:5173';
const TOTAL = 4_000;
const DOOR_CODE = '482913';

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
  COURIER_LINK: 'true',
  PUBLIC_STOREFRONT: 'true',
  PUBLIC_STORE_ENABLED: 'true',
  TRUST_PROXY: '127.0.0.1/32',
  PUBLIC_STORE_TOKEN_SECRET: '9a'.repeat(32),
  PUBLIC_STORE_ORIGIN: PORTAL_ORIGIN,
  BACKGROUND_JOBS_MODE: 'off',
} as const;

type Session = { authorization: string };

type RunDto = {
  id: string;
  version: number;
  collect: {
    summaryVersion: string;
    expectedCashCents: number | null;
    cashSalesCents: number;
    changeFundCents: number;
    blockers: Array<{ code: string }>;
  };
};

type Stop = {
  deliveryId: string;
  orderId: string;
  billId: string;
  itemId: string;
  ticketId: string;
};

describe('Rollout, convivencia de versoes e o Recolher (e2e, Entregas V3 inc. 9)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let serverBase: string;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const stationId = randomUUID();
  const productId = randomUUID();
  const ingredientId = randomUUID();
  let operator: Session;
  const portals: CourierPortalDriver[] = [];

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
      // Uma porta de verdade: o portal do processo filho fala HTTP com ela.
      await app.listen(0, '127.0.0.1');
      const server = app.getHttpServer() as unknown as {
        address(): AddressInfo;
      };
      const address = server.address();
      serverBase = `http://127.0.0.1:${address.port}`;
      prisma = app.get(PrismaService);
      tenantContext = app.get(TenantContextService);
      await seedBranch();
      operator = await seedRoleUser([
        'delivery.view',
        'delivery.dispatch',
        'delivery.assign',
        'delivery.deliver',
        'delivery.return',
      ]);
    } catch (error) {
      restoreEnvironment();
      throw error;
    }
  });

  afterEach(async () => {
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
  // V3-FIN01
  // =========================================================================

  it('V3-FIN01: o Recolher depois do "Entreguei" e um gesto, um comando e um conjunto de efeitos financeiros — pedido, comanda e estoque nao sao refeitos; 403/400/428 sem nada gravado; a mesma chave repete', async () => {
    const courierId = await seedCourier('ON_ROUTE');
    const runId = await seedRun(courierId, { changeFundCents: 2_000 });
    const a = await seedStop({ courierId, runId, seq: 1, attemptNo: 1 });
    const b = await seedStop({ courierId, runId, seq: 2, attemptNo: 1 });
    const runToken = await issueLink(courierId);
    const inicio = (await ledger([a, b])).estoque;

    // O "Entreguei" do portal V3 (envelope v2 da porta), em dinheiro.
    for (const stop of [a, b]) {
      const entregue = await deliverV2(runToken, runId, stop.deliveryId, {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: TOTAL }],
      });
      expect(outcome(entregue)).toMatchObject({
        status: 200,
        body: { command: { outcome: 'applied' } },
      });
    }
    const fisico = await ledger([a, b]);
    // A conclusao fisica ja fez o dela, antes de qualquer Recolher.
    expect(fisico).toMatchObject({
      pedidos: ['DELIVERED', 'DELIVERED'],
      comandas: ['DELIVERED', 'DELIVERED'],
      consumos: 2,
      estoque: inicio - 2,
      recebimentos: 0,
      contas: ['PAYMENT_REQUESTED', 'PAYMENT_REQUESTED'],
    });

    const shown = await readRun(runId);
    expect(shown.collect.expectedCashCents).toBe(2 * TOTAL + 2_000);
    const body = {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: shown.collect.expectedCashCents,
    };

    // SEM AS PERMISSOES DO DINHEIRO: quem so despacha nao recolhe (403).
    const despachante = await seedRoleUser([
      'delivery.view',
      'delivery.dispatch',
    ]);
    const barrado = await collect(runId, shown.version, body, {
      who: despachante,
    });
    expect(barrado.status).toBe(403);
    // SEM CHAVE: 400 legivel. SEM If-Match: 428.
    const semChave = await collect(runId, shown.version, body, { key: null });
    expect(semChave.status).toBe(400);
    const semVersao = await collect(runId, null, body);
    expect(semVersao.status).toBe(428);
    expect(await ledger([a, b])).toEqual(fisico);

    // O GESTO: um POST, uma chave.
    const key = `delivery.run.collect.${runId}.${randomUUID()}`;
    const recolhido = await collect(runId, shown.version, body, { key });
    expect(outcome(recolhido)).toMatchObject({
      status: 201,
      body: {
        ok: true,
        runId,
        settlement: 'SETTLED',
        cashCollectedCents: 2 * TOTAL + 2_000,
        changeFundReturnedCents: 2_000,
        differenceCents: 0,
        closed: true,
      },
    });
    const depois = await ledger([a, b]);
    // O CONJUNTO FINANCEIRO: um recebimento em dinheiro por conta, as contas
    // fechadas e a corrida recolhida — e so ele mudou.
    expect(depois).toEqual({
      ...fisico,
      recebimentos: 2,
      metodos: ['CASH', 'CASH'],
      contas: ['CLOSED', 'CLOSED'],
      corrida: {
        collectedBy: expect.any(String) as unknown,
        collected: true,
        closed: true,
      },
    });
    expect(typeof depois.corrida?.collectedBy).toBe('string');
    // Nada de pedido, comanda, item ou estoque refeito: os mesmos eventos de
    // conclusao e os mesmos movimentos que o "Entreguei" gravou.
    expect(depois.consumos).toBe(fisico.consumos);
    expect(depois.eventosDeConclusao).toBe(fisico.eventosDeConclusao);

    // A MESMA CHAVE (a rede caiu e o painel repetiu): a mesma resposta e
    // nenhuma linha nova.
    const repetido = await collect(runId, shown.version, body, { key });
    expect(outcome(repetido)).toMatchObject({
      status: 201,
      body: recolhido.body as Record<string, unknown>,
    });
    expect(await ledger([a, b])).toEqual(depois);
    // OUTRO GESTO sobre a corrida ja recolhida: recusado, nada novo.
    const outro = await collect(runId, shown.version, body);
    expect(outro.status).toBe(409);
    expect(await ledger([a, b])).toEqual(depois);
  });

  // =========================================================================
  // V3-RUN02
  // =========================================================================

  it('V3-RUN02: o MESMO link na corrida nova — o rascunho e o comando incerto da corrida velha nao entram na nova; a intencao velha nao atinge a tentativa nova; o link continua valendo', async () => {
    const courierId = await seedCourier('ON_ROUTE');
    const r1 = await seedRun(courierId);
    // Acima de R$ 100 o codigo da porta nasce em TODO despacho: a tentativa
    // 2 tambem pede codigo, e o rascunho so pode sair por ser de outra
    // corrida.
    const x = await seedStop({
      courierId,
      runId: r1,
      seq: 1,
      attemptNo: 1,
      deliveryCode: DOOR_CODE,
      totalCents: 12_000,
    });
    const runToken = await issueLink(courierId);
    const { driver: portal, first } = await openPortal(runToken);
    const xSelector = `[data-id="${x.deliveryId}"]`;

    // CORRIDA 1: o portal real mostra R1 e pede o codigo em X.
    expect(first).toMatchObject({
      phase: 'ready',
      sync: { runId: r1 },
      view: {
        runId: r1,
        stops: [
          {
            deliveryId: x.deliveryId,
            attempt: { runId: r1, no: 1 },
            requiresCode: true,
          },
        ],
      },
    });
    // A SAIDA (Portal v2): a corrida nova abre pela conferencia das sacolas,
    // e o "Cheguei" so nasce depois do "Conferi tudo, vou sair". O codigo da
    // porta mora na porta, que abre depois da chegada.
    await sair(portal, [x.deliveryId]);
    await portal.click(`button[data-action="arrive"]${xSelector}`);
    expect((await stopRow(x.deliveryId)).arrivedAt).not.toBeNull();
    await portal.click(`button[data-action="door"]${xSelector}`);
    await portal.requests();
    // Ele comeca a digitar o codigo da porta: o rascunho e da corrida 1.
    const digitando = await portal.input(
      `input[data-action="code"]${xSelector}`,
      '48',
    );
    expect(digitando.codeDraft).toEqual({ stopId: x.deliveryId, value: '48' });

    // Ele termina e confere, e a resposta se perde no caminho: o servidor
    // conferiu, o aparelho ficou sem desfecho.
    await portal.input(`input[data-action="code"]${xSelector}`, DOOR_CODE);
    await portal.drop('/code');
    const incerto = await portal.click(
      `button[data-action="code-go"]${xSelector}`,
    );
    const comandoVelho = incerto.commands.find((c) => c.kind === 'code');
    expect(comandoVelho).toMatchObject({
      phase: 'uncertain',
      target: { deliveryId: x.deliveryId, runId: r1, attempt: 1 },
    });
    expect(comandoVelho?.key).toMatch(
      new RegExp(`^courier\\.v2\\.code\\.${r1}\\.${x.deliveryId}\\.1\\.`),
    );
    const enviado = (await portal.requests()).find((r) => r.method === 'POST');
    expect(enviado).toMatchObject({ status: 200, dropped: true });

    // A LOJA traz X de volta e o despacha de novo, para a MESMA pessoa: R2,
    // tentativa 2. O link (o token) e o mesmo.
    const r2 = await voltaERedespacha(runToken, courierId, r1, x.deliveryId);
    expect(r2).not.toBe(r1);
    expect(await stopRow(x.deliveryId)).toMatchObject({
      runId: r2,
      attemptNo: 2,
      status: 'DISPATCHED',
      arrivedAt: null,
    });

    // O PORTAL rele: corrida 2. O rascunho da corrida 1 nao entrou, e o
    // comando incerto dela e encerrado pela propria leitura — a parada ja e
    // outra tentativa (`observeCommand` = stale) — SEM mandar nada.
    await portal.requests();
    const nova = await portal.refresh();
    expect(nova).toMatchObject({
      phase: 'ready',
      sync: { runId: r2 },
      view: {
        runId: r2,
        stops: [
          {
            deliveryId: x.deliveryId,
            attempt: { runId: r2, no: 2 },
            requiresCode: true,
            arrivedAt: null,
          },
        ],
      },
      codeDraft: null,
    });
    // A porta da corrida 1 fechou: a corrida nova abre pela saida, sem campo.
    expect(nova.codeFields).toEqual([]);
    expect(nova.commands).toEqual([]);
    // So leituras: a da corrida e, na saida nova, o recibo da anterior
    // (Portal v2). Nenhuma escrita.
    const lidas = (await portal.requests()).map((r) => [
      r.method,
      r.path.split('/').pop(),
    ]);
    expect(lidas[0]).toEqual(['GET', '<token>']);
    expect(lidas.filter(([method]) => method !== 'GET')).toEqual([]);
    // E a conferencia do foco (a volta do aparelho a pagina) tambem nao manda.
    const conferido = await portal.focus();
    expect(conferido.commands).toEqual([]);
    expect(
      (await portal.requests()).filter((r) => r.method === 'POST'),
    ).toEqual([]);
    expect((await stopRow(x.deliveryId)).arrivedAt).toBeNull();

    // A MESMA intencao reenviada a mao (mesma chave, mesmo corpo): o recibo
    // do envio original, SEM tocar a tentativa 2.
    const reenvio = await request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${x.deliveryId}/code`)
      .set('Origin', PORTAL_ORIGIN)
      .set('Idempotency-Key', comandoVelho!.key)
      .send(enviado!.body as object);
    expect(outcome(reenvio)).toMatchObject({
      status: 200,
      body: {
        command: {
          outcome: 'replayed',
          target: { deliveryId: x.deliveryId, runId: r1, attempt: 1 },
        },
      },
    });
    // Uma intencao NOVA mirando a tentativa velha: 409 com a atual.
    const velha = await request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${x.deliveryId}/arrived`)
      .set('Origin', PORTAL_ORIGIN)
      .set(
        'Idempotency-Key',
        `courier.v2.arrive.${r1}.${x.deliveryId}.1.${randomUUID().replaceAll('-', '')}`,
      )
      .send({ runId: r1, attempt: 1 });
    expect(outcome(velha)).toMatchObject({
      status: 409,
      body: {
        code: 'COURIER_STOP_ATTEMPT_STALE',
        current: { runId: r2, attempt: 2 },
      },
    });
    expect((await stopRow(x.deliveryId)).arrivedAt).toBeNull();

    // O LINK CONTINUA VALENDO para a pessoa: a saida nova, o "Cheguei" novo
    // grava na tentativa 2, e o rascunho novo e dela.
    await sair(portal, [x.deliveryId]);
    const chegou = await portal.click(
      `button[data-action="arrive"]${xSelector}`,
    );
    expect(chegou.commands.filter((c) => c.phase !== 'confirmed')).toEqual([]);
    const post = (await portal.requests()).find((r) => r.method === 'POST');
    expect(post).toMatchObject({
      status: 200,
      body: { runId: r2, attempt: 2 },
    });
    expect(post?.key).toMatch(
      new RegExp(`^courier\\.v2\\.arrive\\.${r2}\\.${x.deliveryId}\\.2\\.`),
    );
    expect((await stopRow(x.deliveryId)).arrivedAt).not.toBeNull();
    await portal.click(`button[data-action="door"]${xSelector}`);
    const deNovo = await portal.input(
      `input[data-action="code"]${xSelector}`,
      '4829',
    );
    expect(deNovo.codeDraft).toEqual({ stopId: x.deliveryId, value: '4829' });
  });

  // =========================================================================
  // V3-MIG01 / V2-F01
  // =========================================================================

  it('V3-MIG01 / V2-F01: o portal ANTIGO numa corrida V3 — compativel na primeira saida; na tentativa nova, 409 COURIER_CLIENT_OUTDATED sem mutacao, mesmo com a chave que ja tinha recibo; o portal novo no mesmo link segue', async () => {
    const courierId = await seedCourier('ON_ROUTE');
    const r1 = await seedRun(courierId);
    const x = await seedStop({ courierId, runId: r1, seq: 1, attemptNo: 1 });
    const runToken = await issueLink(courierId);

    // A LEITURA do portal antigo: a vista V3 so ACRESCENTA campos.
    const vista = await request(app.getHttpServer())
      .get(`/api/public/v1/run/${runToken}`)
      .set('Origin', PORTAL_ORIGIN);
    expect(outcome(vista)).toMatchObject({
      status: 200,
      body: {
        run: {
          stops: [
            {
              deliveryId: x.deliveryId,
              code: expect.any(String) as unknown,
              status: 'DISPATCHED',
            },
          ],
        },
      },
    });

    // PRIMEIRA SAIDA: o "Cheguei" antigo (chave deterministica, sem corpo)
    // continua valendo.
    const chegou = await legacy(runToken, 'arrived', x.deliveryId);
    expect(outcome(chegou)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });
    expect((await stopRow(x.deliveryId)).arrivedAt).not.toBeNull();

    // A LOJA autoriza a volta com a comida; o portal antigo diz "Voltei" (a
    // chave deterministica da ultima parada, `courier.return.<X>`) e vale.
    // A loja recolhe e sai de novo com X: tentativa 2.
    const r2 = await voltaERedespacha(runToken, courierId, r1, x.deliveryId, {
      antesDoRecolher: async () => {
        const voltou = await legacy(runToken, 'return', x.deliveryId);
        expect(outcome(voltou)).toMatchObject({
          status: 200,
          body: { command: { outcome: 'applied' } },
        });
      },
    });
    const antes = await stopRow(x.deliveryId);
    expect(antes).toMatchObject({ runId: r2, attemptNo: 2, arrivedAt: null });
    const consumosAntes = await saleConsumptions([x.itemId]);

    // O "CHEGUEI" ANTIGO na tentativa nova, com a MESMA chave que ja tem
    // recibo da primeira saida: recusa recuperavel, nunca o recibo velho.
    const chegouDeNovo = await legacy(runToken, 'arrived', x.deliveryId);
    expect(outcome(chegouDeNovo)).toMatchObject({
      status: 409,
      body: { code: 'COURIER_CLIENT_OUTDATED' },
    });
    // O "ENTREGUEI" ANTIGO: a mesma recusa, e nenhum efeito.
    const entregou = await legacy(runToken, 'delivered', x.deliveryId);
    expect(outcome(entregou)).toMatchObject({
      status: 409,
      body: { code: 'COURIER_CLIENT_OUTDATED' },
    });
    // O "VOLTEI" ANTIGO na corrida 2: a MESMA chave da corrida 1 (a ultima
    // parada e a mesma) — recusa recuperavel, nunca o recibo da volta velha.
    const voltouDeNovo = await legacy(runToken, 'return', x.deliveryId);
    expect(outcome(voltouDeNovo)).toMatchObject({
      status: 409,
      body: { code: 'COURIER_CLIENT_OUTDATED' },
    });
    expect(await stopRow(x.deliveryId)).toEqual(antes);
    expect(await saleConsumptions([x.itemId])).toBe(consumosAntes);
    expect(
      await inTenant(() =>
        prisma.deliveryRun.findFirstOrThrow({
          where: { tenantId, branchId, id: r2 },
          select: { courierReportedReturnAt: true },
        }),
      ),
    ).toEqual({ courierReportedReturnAt: null });

    // O PORTAL NOVO (o cliente real, depois de recarregar) no MESMO link:
    // corrida 2, tentativa 2, e o "Cheguei" grava.
    const { driver: portal, first } = await openPortal(runToken);
    expect(first).toMatchObject({
      sync: { runId: r2 },
      view: {
        stops: [{ deliveryId: x.deliveryId, attempt: { runId: r2, no: 2 } }],
      },
    });
    await sair(portal, [x.deliveryId]);
    const novo = await portal.click(
      `button[data-action="arrive"][data-id="${x.deliveryId}"]`,
    );
    expect(novo.commands.filter((c) => c.phase !== 'confirmed')).toEqual([]);
    expect((await stopRow(x.deliveryId)).arrivedAt).not.toBeNull();
  });

  // =========================================================================
  // V3-MIG02 / V2-F01
  // =========================================================================

  it('V3-MIG02 / V2-F01: a corrida despachada pela geracao anterior atravessa o rollout — o "Entreguei" antigo e o novo portal convivem, o Recolher V3 aplica o que a anterior deixou, um movimento por item e um recebimento por conta', async () => {
    const courierId = await seedCourier('ON_ROUTE');
    // A CORRIDA COMO A GERACAO ANTERIOR A DEIXOU: `DeliveryRun` sem plano
    // gravado, paradas com a tentativa legada (0) e nenhuma revisao do
    // portal. A foi relatada pelo portal antigo ANTES do rollout: DELIVERED
    // com o horario fisico, mas pedido, comanda e estoque intactos — a
    // geracao anterior so os concluia no acerto.
    const runId = await seedRun(courierId);
    const a = await seedStop({ courierId, runId, seq: 1, attemptNo: 0 });
    const b = await seedStop({ courierId, runId, seq: 2, attemptNo: 0 });
    const relatoDeA = new Date(Date.now() - 12 * 60_000);
    await inTenant(() =>
      prisma.deliveryOrder.updateMany({
        where: { tenantId, branchId, id: a.deliveryId },
        data: {
          status: 'DELIVERED',
          arrivedAt: relatoDeA,
          deliveredAt: relatoDeA,
          courierReportedDeliveredAt: relatoDeA,
        },
      }),
    );
    const inicio = await ledger([a, b]);
    expect(inicio).toMatchObject({
      pedidos: ['READY', 'READY'],
      consumos: 0,
    });
    const runToken = await issueLink(courierId);

    // DEPOIS DO ROLLOUT, o aparelho ainda com o portal ANTIGO toca
    // "Entreguei" em B: a tentativa legada (0) continua valendo, e a
    // conclusao fisica V3 faz o de B — so o de B.
    const entregouB = await legacy(runToken, 'delivered', b.deliveryId);
    expect(outcome(entregouB)).toMatchObject({
      status: 200,
      body: { command: { outcome: 'applied' } },
    });
    const meio = await ledger([a, b]);
    expect(meio).toMatchObject({
      pedidos: ['READY', 'DELIVERED'],
      consumos: 1,
      estoque: inicio.estoque - 1,
      recebimentos: 0,
    });

    // O PORTAL NOVO no mesmo link (depois de recarregar) ve a MESMA corrida,
    // com a tentativa legada e as duas entregues.
    const { driver: portal, first } = await openPortal(runToken);
    expect(first).toMatchObject({
      sync: { runId },
      view: {
        runId,
        stops: expect.arrayContaining([
          expect.objectContaining({
            deliveryId: a.deliveryId,
            status: 'DELIVERED',
            attempt: { runId, no: 0 },
          }),
          expect.objectContaining({
            deliveryId: b.deliveryId,
            status: 'DELIVERED',
            attempt: { runId, no: 0 },
          }),
        ]) as unknown,
      },
    });
    await portal.close();

    // O RECOLHER V3: aplica os efeitos que a geracao anterior deixou em A
    // (uma vez), recebe as duas contas e nao refaz B.
    const shown = await readRun(runId);
    const key = `delivery.run.collect.${runId}.${randomUUID()}`;
    const body = {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: shown.collect.expectedCashCents,
    };
    const recolhido = await collect(runId, shown.version, body, { key });
    expect(outcome(recolhido)).toMatchObject({
      status: 201,
      body: { ok: true, runId, closed: true },
    });
    const fim = await ledger([a, b]);
    expect(fim).toMatchObject({
      pedidos: ['DELIVERED', 'DELIVERED'],
      comandas: ['DELIVERED', 'DELIVERED'],
      consumos: 2,
      estoque: inicio.estoque - 2,
      recebimentos: 2,
      contas: ['CLOSED', 'CLOSED'],
    });
    // Um movimento por item e o horario fisico de A preservado.
    expect(await saleConsumptions([a.itemId])).toBe(1);
    expect(await saleConsumptions([b.itemId])).toBe(1);
    expect((await stopRow(a.deliveryId)).deliveredAt?.toISOString()).toBe(
      relatoDeA.toISOString(),
    );
    // Repetir o gesto nao grava nada.
    const repetido = await collect(runId, shown.version, body, { key });
    expect(repetido.status).toBe(201);
    expect(await ledger([a, b])).toEqual(fim);
  });

  // -------------------------------------------------------------------------
  // Apoio
  // -------------------------------------------------------------------------

  /**
   * A SAIDA NO PORTAL v2: a corrida nova abre pela conferencia das sacolas
   * (uma por pedido) e pelo "Conferi tudo, vou sair" — so entao o botao preso
   * embaixo vira "Cheguei". E local: nada sai do aparelho.
   */
  async function sair(
    portal: CourierPortalDriver,
    deliveryIds: readonly string[],
  ) {
    for (const id of deliveryIds)
      await portal.click(`button[data-action="bag"][data-id="${id}"]`);
    await portal.click('button[data-action="depart"]');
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

  /**
   * A LOJA TRAZ X DE VOLTA E SAI DE NOVO COM ELE, tudo pelo HTTP: o motoboy
   * relata "cliente ausente" pelo portal (envelope v2), a Central autoriza a
   * volta com a mercadoria, recolhe a corrida (a comida volta, X volta a
   * fila) e despacha X de novo para a MESMA pessoa, com a presenca
   * confirmada. Devolve a corrida nova.
   */
  async function voltaERedespacha(
    runToken: string,
    courierId: string,
    runId: string,
    deliveryId: string,
    hooks: { antesDoRecolher?: () => Promise<void> } = {},
  ): Promise<string> {
    const intentId = randomUUID().replaceAll('-', '');
    const relato = await request(app.getHttpServer())
      .post(`/api/public/v1/run/${runToken}/stops/${deliveryId}/incidents`)
      .set('Origin', PORTAL_ORIGIN)
      .set(
        'Idempotency-Key',
        courierIncidentIdempotencyKey({
          runId,
          deliveryId,
          attempt: 1,
          intentId,
        }),
      )
      .send({ runId, attempt: 1, intentId, kind: 'CUSTOMER_ABSENT' });
    expect(outcome(relato)).toMatchObject({ status: 200 });
    const incidentId = (relato.body as { command: { incidentId: string } })
      .command.incidentId;
    const detalhe = await request(app.getHttpServer())
      .get(`/api/delivery/incidents/${incidentId}`)
      .set('Authorization', operator.authorization);
    expect(outcome(detalhe)).toMatchObject({ status: 200 });
    const volta = await central(`/delivery/incidents/${incidentId}/resolve`, {
      action: 'RETURN_TO_STORE',
      expectedVersion: (detalhe.body as { incident: { version: number } })
        .incident.version,
    });
    expect(outcome(volta)).toMatchObject({ status: 201 });
    await hooks.antesDoRecolher?.();

    const shown = await readRun(runId);
    const recolhido = await collect(runId, shown.version, {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: shown.collect.expectedCashCents,
    });
    expect(outcome(recolhido)).toMatchObject({ status: 201 });
    expect(await stopRow(deliveryId)).toMatchObject({
      status: 'PENDING',
      runId: null,
    });

    const atribuido = await central(`/delivery/${deliveryId}/assign`, {
      courierId,
    });
    expect(outcome(atribuido).status).toBeLessThan(300);
    const despachado = await central(`/delivery/${deliveryId}/dispatch`, {
      courierPresent: true,
    });
    expect(outcome(despachado).status).toBeLessThan(300);
    const runNova = (await stopRow(deliveryId)).runId;
    if (!runNova) throw new Error('o despacho nao criou a corrida nova');
    return runNova;
  }

  /**
   * O envelope do portal ANTERIOR a V3: chave deterministica, sem corpo. O
   * "Voltei" vai na rota da corrida com a chave da ULTIMA parada.
   */
  function legacy(
    runToken: string,
    action: 'arrived' | 'delivered' | 'return',
    deliveryId: string,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .post(
        action === 'return'
          ? `/api/public/v1/run/${runToken}/return`
          : `/api/public/v1/run/${runToken}/stops/${deliveryId}/${action}`,
      )
      .set('Origin', PORTAL_ORIGIN)
      .set('Idempotency-Key', `courier.${action}.${deliveryId}`)
      .send({});
  }

  /** O "Entreguei" do portal V3 (porta v2): base lida da vista, intencao na chave. */
  async function deliverV2(
    runToken: string,
    runId: string,
    deliveryId: string,
    payment: Record<string, unknown>,
  ): Promise<Response> {
    const vista = await request(app.getHttpServer())
      .get(`/api/public/v1/run/${runToken}`)
      .set('Origin', PORTAL_ORIGIN)
      .expect(200);
    const stop = (
      vista.body as {
        run: {
          stops: Array<{
            deliveryId: string;
            payment: { basis: unknown } | null;
          }>;
        };
      }
    ).run.stops.find((entry) => entry.deliveryId === deliveryId);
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
        payment,
      });
  }

  function central(path: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/api${path}`)
      .set('Authorization', operator.authorization)
      .set('Origin', CENTRAL_ORIGIN)
      .set('Idempotency-Key', `inc9.${randomUUID()}`)
      .send(body);
  }

  async function readRun(runId: string): Promise<RunDto> {
    const response = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${runId}`)
      .set('Authorization', operator.authorization);
    expect(outcome(response)).toMatchObject({ status: 200 });
    return response.body as RunDto;
  }

  /** O POST do Recolher como `api.deliveryRunCollect` o faz. */
  function collect(
    runId: string,
    version: number | null,
    body: Record<string, unknown>,
    options: { key?: string | null; who?: Session } = {},
  ): Promise<Response> {
    let call = request(app.getHttpServer())
      .post(`/api/delivery/runs/${runId}/collect`)
      .set('Authorization', (options.who ?? operator).authorization)
      .set('Origin', CENTRAL_ORIGIN);
    const key =
      options.key === undefined
        ? `delivery.run.collect.${runId}.${randomUUID()}`
        : options.key;
    if (key !== null) call = call.set('Idempotency-Key', key);
    if (version !== null) call = call.set('If-Match', `"${version}"`);
    return call.send(body);
  }

  async function issueLink(courierId: string): Promise<string> {
    const link = await central(`/delivery/couriers/${courierId}/link`, {});
    expect(outcome(link).status).toBeLessThan(300);
    const { href } = link.body as { href: string };
    return href.slice(href.lastIndexOf('/') + 1);
  }

  function outcome(response: Response) {
    return { status: response.status, body: response.body as unknown };
  }

  function inTenant<T>(callback: () => Promise<T>): Promise<T> {
    return tenantContext.runWithTenant(tenantId, callback);
  }

  function stopRow(deliveryId: string) {
    return inTenant(() =>
      prisma.deliveryOrder.findFirstOrThrow({
        where: { tenantId, branchId, id: deliveryId },
        select: {
          status: true,
          runId: true,
          attemptNo: true,
          arrivedAt: true,
          deliveredAt: true,
          courierReportedDeliveredAt: true,
          settledAt: true,
          version: true,
        },
      }),
    );
  }

  function saleConsumptions(itemIds: string[]) {
    return inTenant(() =>
      prisma.stockMovement.count({
        where: {
          tenantId,
          branchId,
          type: StockMovementType.SALE_CONSUMPTION,
          referenceId: { in: itemIds },
        },
      }),
    );
  }

  /** Pedido, comanda, itens, estoque e dinheiro das paradas, num retrato. */
  function ledger(stops: Stop[]) {
    return inTenant(async () => {
      const orderIds = stops.map((stop) => stop.orderId);
      const billIds = stops.map((stop) => stop.billId);
      const itemIds = stops.map((stop) => stop.itemId);
      const [
        orders,
        tickets,
        consumos,
        ingredient,
        payments,
        bills,
        eventos,
        run,
      ] = await Promise.all([
        prisma.order.findMany({
          where: { tenantId, branchId, id: { in: orderIds } },
          select: { id: true, status: true },
        }),
        prisma.kitchenTicket.findMany({
          where: { tenantId, branchId, orderId: { in: orderIds } },
          select: { orderId: true, status: true },
        }),
        prisma.stockMovement.count({
          where: {
            tenantId,
            branchId,
            type: StockMovementType.SALE_CONSUMPTION,
            referenceId: { in: itemIds },
          },
        }),
        prisma.ingredient.findFirstOrThrow({
          where: { tenantId, branchId, id: ingredientId },
          select: { currentStock: true },
        }),
        prisma.externalPaymentRecord.findMany({
          where: { tenantId, branchId, billId: { in: billIds } },
          select: { billId: true, method: true },
        }),
        prisma.bill.findMany({
          where: { tenantId, branchId, id: { in: billIds } },
          select: { id: true, status: true },
        }),
        prisma.eventStoreEntry.count({
          where: {
            tenantId,
            aggregateId: { in: orderIds },
            eventType: 'order.status.changed',
          },
        }),
        prisma.deliveryRun.findMany({
          where: {
            tenantId,
            branchId,
            id: {
              in: (
                await prisma.deliveryOrder.findMany({
                  where: {
                    tenantId,
                    branchId,
                    id: { in: stops.map((s) => s.deliveryId) },
                  },
                  select: { runId: true },
                })
              )
                .map((row) => row.runId)
                .filter((id): id is string => id !== null),
            },
          },
          select: { collectedBy: true, collectedAt: true, closedAt: true },
        }),
      ]);
      const byOrder = (id: string) =>
        orders.find((order) => order.id === id)?.status ?? null;
      const byBill = (id: string) =>
        bills.find((bill) => bill.id === id)?.status ?? null;
      const head = run[0] ?? null;
      return {
        pedidos: orderIds.map(byOrder),
        comandas: orderIds.map(
          (id) => tickets.find((ticket) => ticket.orderId === id)?.status,
        ),
        consumos,
        estoque: Number(ingredient.currentStock),
        recebimentos: payments.length,
        metodos: payments.map((payment) => payment.method).sort(),
        contas: billIds.map(byBill),
        eventosDeConclusao: eventos,
        corrida: head
          ? {
              collectedBy: head.collectedBy,
              collected: head.collectedAt !== null,
              closed: head.closedAt !== null,
            }
          : null,
      };
    });
  }

  function restoreEnvironment() {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  /** Um usuario real com UM papel e so as permissoes pedidas; login de verdade. */
  async function seedRoleUser(keys: readonly string[]): Promise<Session> {
    const id = randomUUID();
    const email = `rollout.${id}@mawall.invalid`;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await argon2.hash(password);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear papel do e2e de rollout (inc. 9)',
      },
      async () => {
        await prisma.user.create({
          data: {
            id,
            tenantId,
            branchId,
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
            tenantId,
            key: `rollout-${randomUUID().slice(0, 8)}`,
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
          data: { tenantId, userId: id, roleId: role.id },
        });
      },
    );
    const auth = app.get(AuthService);
    const result = await tenantContext.runWithTenant(tenantId, () =>
      auth.login(email, password),
    );
    if (result.mfaRequired) {
      throw new Error('o papel do e2e nao tem segundo fator cadastrado');
    }
    return { authorization: `Bearer ${result.accessToken}` };
  }

  /** Tenant, filial, caixa aberto, cozinha e a receita (um insumo, estoque 20). */
  async function seedBranch() {
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant e filial do e2e de rollout (inc. 9)',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Rollout da V3 E2E',
            slug: `rollout-v3-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina do Rollout',
            slug: `rollout-v3-e2e-${randomUUID()}`,
            latitude: -23.55,
            longitude: -46.63,
          },
        });
        await prisma.user.create({
          data: {
            id: operatorId,
            tenantId,
            branchId,
            name: 'Dona da cantina',
            email: `dona.${operatorId}@mawall.invalid`,
            passwordHash: 'nao-usado-pelo-e2e',
            authVersion: 1,
            status: UserStatus.ACTIVE,
          },
        });
        await prisma.cashRegister.create({
          data: {
            tenantId,
            branchId,
            name: 'Caixa 1',
            status: 'OPEN',
            openedAt: new Date(),
            openedBy: operatorId,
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
  }

  function seedCourier(status: 'ON_ROUTE' | 'AVAILABLE'): Promise<string> {
    return inTenant(async () => {
      const id = randomUUID();
      await prisma.courier.create({
        data: {
          id,
          tenantId,
          branchId,
          name: 'Joao da moto',
          phone: '11988880000',
          status,
          isActive: true,
        },
      });
      return id;
    });
  }

  function seedRun(
    courierId: string,
    options: { changeFundCents?: number } = {},
  ): Promise<string> {
    return inTenant(async () => {
      const id = randomUUID();
      await prisma.deliveryRun.create({
        data: {
          id,
          tenantId,
          branchId,
          courierId,
          dispatchedAt: new Date(Date.now() - 40 * 60_000),
          dispatchedBy: operatorId,
          changeFundCents: options.changeFundCents ?? null,
        },
      });
      return id;
    });
  }

  /**
   * Uma parada NA RUA de um pedido do link publico, em dinheiro na entrega:
   * pedido e comanda prontos, um item `ON_ITEM_DELIVERED` de um insumo, conta
   * aberta. `attemptNo: 0` e a linha da geracao anterior (sem contador).
   */
  function seedStop(input: {
    courierId: string;
    runId: string;
    seq: number;
    attemptNo: number;
    deliveryCode?: string;
    totalCents?: number;
  }): Promise<Stop> {
    const total = input.totalCents ?? TOTAL;
    return inTenant(async () => {
      const orderId = randomUUID();
      const itemId = randomUUID();
      const ticketId = randomUUID();
      const billId = randomUUID();
      const deliveryId = randomUUID();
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
          subtotalCents: total,
          totalCents: total,
        },
      });
      await prisma.orderItem.create({
        data: {
          id: itemId,
          tenantId,
          branchId,
          orderId,
          productId,
          kitchenStationId: stationId,
          quantity: 1,
          unitPriceCents: total,
          status: OrderItemStatus.READY,
          stockTimingSnapshot: 'ON_ITEM_DELIVERED',
          recipeSnapshot: [
            {
              ingredientId,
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
          kitchenStationId: stationId,
          status: 'READY',
          readyAt: new Date(Date.now() - 45 * 60_000),
          items: { create: [{ orderItemId: itemId }] },
        },
      });
      await prisma.bill.create({
        data: {
          id: billId,
          tenantId,
          branchId,
          orderId,
          channel: 'DELIVERY',
          status: 'PAYMENT_REQUESTED',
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
          cashTenderedCents: total,
          cashChangeCents: 0,
        },
      });
      const dispatchedAt = new Date(Date.now() - 40 * 60_000);
      await prisma.deliveryOrder.create({
        data: {
          id: deliveryId,
          tenantId,
          branchId,
          orderId,
          code: `#D-${deliveryId.slice(0, 4)}`,
          customerName: 'Cliente',
          phone: '11999990000',
          addressLine: `Rua ${input.seq}, ${input.seq}00`,
          neighborhood: 'Centro',
          latitude: -23.52 + input.seq * 0.001,
          longitude: -46.63,
          items: [{ name: 'Lanche', qty: 1 }],
          totalCents: total,
          courierId: input.courierId,
          runId: input.runId,
          attemptNo: input.attemptNo,
          routeSeq: input.seq,
          distanceMeters: 2_000,
          returnDistanceMeters: 2_000,
          dispatchedAt,
          status: 'DISPATCHED',
          paymentStatus: 'PENDING',
          paymentMethod: 'CASH',
          deliveryCode: input.deliveryCode ?? null,
          version: 1,
        },
      });
      return { deliveryId, orderId, billId, itemId, ticketId };
    });
  }
});
