import { randomBytes, randomUUID } from 'node:crypto';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/database/prisma.service';
import { TenantContextService } from '../src/database/tenant-context.service';

jest.setTimeout(120_000);

/**
 * O RECIBO DA CORRIDA PELA PORTA HTTP DE VERDADE (Entregas V3, incremento 6).
 *
 * `AppModule` inteiro: `CsrfOriginGuard`, `JwtAuthGuard`, `PermissionGuard`,
 * `ReleaseCapabilityGuard`, o kernel HTTP de idempotencia e o journal do
 * comando.
 *
 * A SESSAO NAO E FORJADA. Nenhum token e assinado por este arquivo: o
 * operador tem senha argon2 no banco descartavel e a credencial sai de
 * `AuthService.login` — o MESMO servico que `POST /api/auth/login` chama,
 * com a verificacao da senha, o segundo fator e a emissao do access token.
 * A rota HTTP de login fica de fora por um motivo so: `AuthController` e
 * `@RateLimitFailClosed()` e esta suite roda, de proposito, sem Redis
 * (`run-db-suite.mjs` zera `REDIS_URL` fora das suites de Redis) — ali o
 * login responde 503 `RATE_LIMIT_DEPENDENCY_UNAVAILABLE`, como deve. O token
 * emitido viaja em `Authorization: Bearer`, o transporte nao-cookie que o
 * `CsrfOriginGuard` reconhece, e passa por todos os guards da rota.
 *
 * 6.0 / D-A. O painel resolve a parada de forma desconhecida e manda no
 * corpo o esperado PROJETADO (`projectedExpectedCashCents`, a unica conta da
 * tela). Ate este passo o servidor comparava esse numero com o resumo de
 * ANTES das resolucoes — que e nulo sempre que ha parada desconhecida — e
 * todo recolhimento pelo caminho da resolucao morria em 409
 * `DELIVERY_RUN_SUMMARY_CHANGED`. Os testes de servico mandavam sempre
 * `null`, entao o caminho que o painel usa nunca era exercitado.
 */

const ORIGIN = 'http://localhost:5173';

/** A: conta de R$ 70 em dinheiro, nota de R$ 100 combinada no pedido publico. */
const A_TOTAL = 7_000;
const A_NOTA = 10_000;
/** B: R$ 50 em Pix online que NAO se confirmou — a forma na porta e desconhecida. */
const B_TOTAL = 5_000;
/** O fundo de troco que saiu com o motoboy. */
const FUNDO = 3_000;

const TEST_ENVIRONMENT = {
  DELIVERY_ENABLED: 'true',
} as const;

type Session = { authorization: string };

type RunFixture = {
  runId: string;
  courierId: string;
  deliveryA: string;
  deliveryB: string;
  billA: string;
  billB: string;
};

type CollectBlock = {
  expectedCashCents: number | null;
  cashSalesCents: number;
  changeFundCents: number;
  unknown: Array<{
    deliveryId: string;
    remainingCents: number;
    reason: string | null;
  }>;
  summaryVersion: string;
};

type RunDto = { id: string; version: number; collect: CollectBlock };

describe('Recibo da corrida (e2e HTTP)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  const originalEnvironment: Record<string, string | undefined> = {};

  const tenantId = randomUUID();
  const branchId = randomUUID();
  const operatorId = randomUUID();
  const operatorEmail = `recolhe.${randomUUID()}@mawall.invalid`;
  // Gerada a cada execucao: nenhuma credencial fica no fonte.
  const operatorPassword = randomBytes(18).toString('base64url');
  let cashRegisterId: string;
  let session: Session;

  beforeAll(async () => {
    applyTestEnvironment();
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
      await app.init();

      prisma = app.get(PrismaService);
      tenantContext = app.get(TenantContextService);
      await seedOperator();
      session = await login(app.get(AuthService));
    } catch (error) {
      restoreEnvironment();
      throw error;
    }
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } finally {
      restoreEnvironment();
    }
  });

  it('V3-FIN01 / D-A: resolver a forma desconhecida com o esperado PROJETADO pelo painel recolhe e fecha a corrida', async () => {
    const f = await seedRun();

    // O que o painel le antes do toque: o resumo do servidor, sem numero.
    const shown = await readRun(f.runId);
    expect(shown.collect.expectedCashCents).toBeNull();
    expect(shown.collect.cashSalesCents).toBe(A_TOTAL);
    expect(shown.collect.changeFundCents).toBe(FUNDO);
    expect(shown.collect.unknown).toEqual([
      expect.objectContaining({
        deliveryId: f.deliveryB,
        remainingCents: B_TOTAL,
        reason: 'ONLINE_NOT_CONFIRMED',
      }),
    ]);

    /*
     * O CORPO QUE `buildCollectBody` (apps/web/src/components/delivery/
     * run-collect.ts) MONTA quando o operador escolhe "Dinheiro" para B e
     * digita a nota: `summaryVersion` do resumo mostrado, `expectedCashCents`
     * = `projectedExpectedCashCents` (vendas em dinheiro + fundo + o restante
     * de cada parada resolvida em dinheiro) e a resolucao com a nota. E a
     * mesma forma que `delivery-run-dock.behavior.test.mjs` (U08) prende no
     * POST do cartao montado.
     */
    const projected =
      shown.collect.cashSalesCents +
      shown.collect.changeFundCents +
      shown.collect.unknown[0].remainingCents;
    expect(projected).toBe(A_TOTAL + FUNDO + B_TOTAL);
    const body = {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: projected,
      resolutions: [
        {
          deliveryId: f.deliveryB,
          paymentMethod: 'CASH',
          tenderedCents: B_TOTAL,
        },
      ],
    };

    // Um numero projetado ERRADO continua recusado: a trava nao afrouxa.
    const stale = await collect(f.runId, shown.version, {
      ...body,
      expectedCashCents: projected + 100,
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      code: 'DELIVERY_RUN_SUMMARY_CHANGED',
    });

    const response = await collect(f.runId, shown.version, body);
    expect(outcome(response)).toMatchObject({
      status: 201,
      body: {
        ok: true,
        runId: f.runId,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        cashCollectedCents: A_TOTAL + FUNDO + B_TOTAL,
        changeFundReturnedCents: FUNDO,
        differenceCents: 0,
        closed: true,
      },
    });
    const receiptId = (response.body as { receiptId: string }).receiptId;

    await tenantContext.runWithTenant(tenantId, async () => {
      // Dois recebimentos em dinheiro, um por conta, no caixa aberto; a
      // chave do comando na primeira parcela.
      const payments = await prisma.externalPaymentRecord.findMany({
        where: { tenantId, branchId, billId: { in: [f.billA, f.billB] } },
        orderBy: { amountCents: 'desc' },
      });
      expect(
        payments.map((p) => ({
          billId: p.billId,
          method: p.method,
          amountCents: p.amountCents,
          tenderedCents: p.tenderedCents,
          cashRegisterId: p.cashRegisterId,
        })),
      ).toEqual([
        {
          billId: f.billA,
          method: 'CASH',
          amountCents: A_TOTAL,
          tenderedCents: A_NOTA,
          cashRegisterId,
        },
        {
          billId: f.billB,
          method: 'CASH',
          amountCents: B_TOTAL,
          tenderedCents: B_TOTAL,
          cashRegisterId,
        },
      ]);
      const bills = await prisma.bill.findMany({
        where: { tenantId, id: { in: [f.billA, f.billB] } },
        select: { status: true },
      });
      expect(bills.map((b) => b.status)).toEqual(['CLOSED', 'CLOSED']);
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { tenantId, id: f.runId },
      });
      expect(run).toMatchObject({
        collectionReceiptId: receiptId,
        collectedBy: operatorId,
        collectedCashCents: A_TOTAL + FUNDO + B_TOTAL,
        settlementPendingReason: null,
      });
      expect(run.closedAt).not.toBeNull();
    });

    // O recibo gravado diz o esperado DEPOIS da resolucao, o mesmo do botao.
    const receipt = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${f.runId}/receipt`)
      .set('Authorization', session.authorization)
      .expect(200);
    expect(receipt.body).toMatchObject({
      receiptId,
      runId: f.runId,
      summary: {
        schema: 1,
        expectedCashCents: A_TOTAL + FUNDO + B_TOTAL,
        cashSalesCents: A_TOTAL + B_TOTAL,
        changeFundCents: FUNDO,
        receivedCashCents: A_TOTAL + FUNDO + B_TOTAL,
        differenceCents: 0,
      },
    });
  });

  it('P10: a tela antiga que ainda manda `expectedCashCents: null` com as resolucoes continua recolhendo por uma versao', async () => {
    const f = await seedRun();
    const shown = await readRun(f.runId);
    expect(shown.collect.expectedCashCents).toBeNull();

    const response = await collect(f.runId, shown.version, {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: null,
      resolutions: [
        {
          deliveryId: f.deliveryB,
          paymentMethod: 'CASH',
          tenderedCents: B_TOTAL,
        },
      ],
    });
    expect(outcome(response)).toMatchObject({
      status: 201,
      body: {
        settlement: 'SETTLED',
        cashCollectedCents: A_TOTAL + FUNDO + B_TOTAL,
        closed: true,
      },
    });
  });

  /*
   * 6.2 — O RECIBO CANONICO E O HISTORICO PELAS DUAS PORTAS (FIN02, P3).
   *
   * Cada papel com a permissao MINIMA e login de verdade: a doca
   * (`delivery.view`) le a operacao e e barrada no caixa; o caixa
   * (`cash_register.view`) le o financeiro e e barrado na operacao; e o que
   * as duas leem e o MESMO objeto. Outro tenant, com as duas permissoes, nao
   * ve a corrida: 404, e nao 403 — a existencia dela nao vaza.
   */
  it('V3-FIN02 / P3: delivery.view le as rotas da operacao e leva 403 no caixa; cash_register.view o contrario; o recibo e o MESMO; outro tenant 404', async () => {
    const f = await seedRun();
    const shown = await readRun(f.runId);
    const collected = await collect(f.runId, shown.version, {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents:
        shown.collect.cashSalesCents +
        shown.collect.changeFundCents +
        (shown.collect.unknown[0]?.remainingCents ?? 0),
      resolutions: [
        {
          deliveryId: f.deliveryB,
          paymentMethod: 'CASH',
          tenderedCents: B_TOTAL,
        },
      ],
    });
    expect(outcome(collected)).toMatchObject({ status: 201 });
    const receiptId = (collected.body as { receiptId: string }).receiptId;

    const viewer = await seedRoleUser(tenantId, branchId, ['delivery.view']);
    const cashier = await seedRoleUser(tenantId, branchId, [
      'cash_register.view',
    ]);
    const otherTenant = randomUUID();
    const otherBranch = randomUUID();
    await seedTenant(otherTenant, otherBranch);
    const outsider = await seedRoleUser(otherTenant, otherBranch, [
      'delivery.view',
      'cash_register.view',
    ]);

    const get = (who: Session, path: string) =>
      request(app.getHttpServer())
        .get(`/api${path}`)
        .set('Authorization', who.authorization);

    // A operacao: a doca le; o caixa nao.
    const docaRecibo = await get(viewer, `/delivery/runs/${f.runId}/receipt`);
    expect(outcome(docaRecibo)).toMatchObject({
      status: 200,
      body: {
        schema: 2,
        scope: 'STAFF',
        run: { id: f.runId },
        state: { financial: 'SETTLED', settlement: 'SETTLED' },
        current: { receiptId, seq: 1 },
        times: {
          collectedBy: {
            kind: 'USER',
            id: operatorId,
            name: 'Operadora da Central',
          },
        },
        // v1 (P1): a doca de hoje continua lendo.
        receiptId,
        runId: f.runId,
        summary: { schema: 1, expectedCashCents: A_TOTAL + FUNDO + B_TOTAL },
      },
    });
    const docaLista = await get(viewer, '/delivery/runs');
    expect(outcome(docaLista)).toMatchObject({ status: 200 });
    const docaItem = (
      docaLista.body as { items: Array<{ runId: string }> }
    ).items.find((item) => item.runId === f.runId);
    expect(docaItem).toMatchObject({
      runId: f.runId,
      latestReceiptId: receiptId,
      financialState: 'SETTLED',
      expectedCashCents: A_TOTAL + FUNDO + B_TOTAL,
      countedCashCents: A_TOTAL + FUNDO + B_TOTAL,
      differenceCents: 0,
    });
    for (const path of [
      '/delivery/finance/runs',
      `/delivery/finance/runs/${f.runId}/receipt`,
    ]) {
      const barrado = await get(viewer, path);
      expect({ path, status: barrado.status }).toEqual({ path, status: 403 });
    }

    // O caixa: le o financeiro; a operacao nao.
    const caixaRecibo = await get(
      cashier,
      `/delivery/finance/runs/${f.runId}/receipt`,
    );
    expect(outcome(caixaRecibo)).toMatchObject({ status: 200 });
    // A MESMA resposta pelas duas portas (P3).
    expect(caixaRecibo.body).toEqual(docaRecibo.body);
    const caixaLista = await get(
      cashier,
      `/delivery/finance/runs?cashRegisterId=${cashRegisterId}&state=CLOSED`,
    );
    expect(outcome(caixaLista)).toMatchObject({ status: 200 });
    expect(
      (caixaLista.body as { items: Array<{ runId: string }> }).items.map(
        (item) => item.runId,
      ),
    ).toContain(f.runId);
    expect(
      (caixaLista.body as { items: unknown[] }).items.find(
        (item) => (item as { runId: string }).runId === f.runId,
      ),
    ).toEqual(docaItem);
    for (const path of [
      '/delivery/runs',
      `/delivery/runs/${f.runId}/receipt`,
      `/delivery/runs/${f.runId}`,
    ]) {
      const barrado = await get(cashier, path);
      expect({ path, status: barrado.status }).toEqual({ path, status: 403 });
    }

    // Outro tenant, com as duas permissoes: a corrida nao existe para ele.
    for (const path of [
      `/delivery/runs/${f.runId}/receipt`,
      `/delivery/finance/runs/${f.runId}/receipt`,
    ]) {
      const fora = await get(outsider, path);
      expect({ path, status: fora.status }).toEqual({ path, status: 404 });
    }
    const listaDeFora = await get(outsider, '/delivery/runs');
    expect(outcome(listaDeFora)).toMatchObject({
      status: 200,
      body: { items: [], pendingCount: 0 },
    });

    // A chave legada: um grupo legado nunca foi recolhido.
    const legada = await get(
      viewer,
      `/delivery/runs/${encodeURIComponent(
        `legacy:${f.courierId}@2026-09-26T19:00:00.000Z`,
      )}/receipt`,
    );
    expect(legada.status).toBe(404);

    // A query e fechada: campo do caixa na rota da operacao, busca fora do
    // alfabeto de codigo e limite fora de 1..100 sao 400.
    for (const path of [
      `/delivery/runs?cashRegisterId=${cashRegisterId}`,
      '/delivery/runs?q=Rua%20das%20Flores%2C%2012',
      `/delivery/runs?q=${'A'.repeat(41)}`,
      '/delivery/runs?limit=101',
      '/delivery/runs?state=QUALQUER',
      '/delivery/runs?from=27-09-2026',
    ]) {
      const recusado = await get(viewer, path);
      expect({ path, status: recusado.status }).toEqual({ path, status: 400 });
    }
  });

  /*
   * 6.5 — A CORRECAO DA CONTAGEM PELA PORTA HTTP DE VERDADE (FIN03, P5).
   *
   * Papeis minimos com login real: quem so baixa entrega (sem
   * `cash_register.adjust`) e barrado no guard; quem tem as duas corrige. O
   * contrato e o do Recolher: chave obrigatoria (400), `If-Match` obrigatorio
   * (428), versao velha e 409 com o recibo ATUAL, e a mesma chave devolve a
   * mesma resposta. O R1 continua na linha do tempo como foi gravado.
   */
  it('V3-FIN03 (6.5): sem cash_register.adjust 403; sem chave 400; sem If-Match 428; If-Match velho 409 com o recibo atual; a correcao vira R2 e a mesma chave repete a resposta', async () => {
    const f = await seedRun();
    const shown = await readRun(f.runId);
    const projected =
      shown.collect.cashSalesCents +
      shown.collect.changeFundCents +
      (shown.collect.unknown[0]?.remainingCents ?? 0);
    // R1: contou R$ 10 a menos, com motivo.
    const collected = await collect(f.runId, shown.version, {
      summaryVersion: shown.collect.summaryVersion,
      expectedCashCents: projected,
      receivedCashCents: projected - 1_000,
      note: 'Faltou uma nota de 10',
      resolutions: [
        {
          deliveryId: f.deliveryB,
          paymentMethod: 'CASH',
          tenderedCents: B_TOTAL,
        },
      ],
    });
    expect(outcome(collected)).toMatchObject({
      status: 201,
      body: { differenceCents: -1_000, settlement: 'SETTLED' },
    });
    const r1 = (collected.body as { receiptId: string }).receiptId;
    const before = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${f.runId}/receipt`)
      .set('Authorization', session.authorization)
      .expect(200);
    const version = (before.body as { run: { version: number } }).run.version;
    expect(before.body).toMatchObject({ current: { receiptId: r1, seq: 1 } });

    const body = {
      countedCashCents: projected,
      reason: 'A nota de 10 estava no bolso do motoboy',
      baseReceiptId: r1,
    };
    const soBaixa = await seedRoleUser(tenantId, branchId, [
      'delivery.view',
      'delivery.deliver',
    ]);
    const corretor = await seedRoleUser(tenantId, branchId, [
      'delivery.view',
      'delivery.deliver',
      'cash_register.adjust',
    ]);

    // Sem a autoridade de ajuste de caixa: o guard barra, nada e gravado.
    const barrado = await correct(soBaixa, f.runId, body, {
      version,
      key: correctionKey(f.runId),
    });
    expect(outcome(barrado)).toMatchObject({ status: 403 });
    // Sem chave: 400 legivel. Sem If-Match: 428.
    const semChave = await correct(corretor, f.runId, body, {
      version,
      key: null,
    });
    expect(semChave.status).toBe(400);
    const semVersao = await correct(corretor, f.runId, body, {
      version: null,
      key: correctionKey(f.runId),
    });
    expect(semVersao.status).toBe(428);
    // Versao velha: 409 com o recibo ATUAL (a tela redesenha com ele).
    const velha = await correct(corretor, f.runId, body, {
      version: version - 1,
      key: correctionKey(f.runId),
    });
    expect(outcome(velha)).toMatchObject({
      status: 409,
      body: {
        code: 'DELIVERY_RUN_VERSION_CONFLICT',
        current: { run: { id: f.runId, version }, current: { receiptId: r1 } },
      },
    });

    // A correcao: R2, contada de novo, medida contra o esperado da cabeca.
    const key = correctionKey(f.runId);
    const aceita = await correct(corretor, f.runId, body, { version, key });
    expect(outcome(aceita)).toMatchObject({
      status: 201,
      body: {
        ok: true,
        runId: f.runId,
        seq: 2,
        supersedesId: r1,
        expectedCashCents: projected,
        countedCashCents: projected,
        differenceCents: 0,
      },
    });
    // A mesma chave: a mesma resposta, nenhuma revisao a mais.
    const repetida = await correct(corretor, f.runId, body, { version, key });
    expect(outcome(repetida)).toMatchObject({
      status: 201,
      body: aceita.body as Record<string, unknown>,
    });

    const after = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${f.runId}/receipt`)
      .set('Authorization', session.authorization)
      .expect(200);
    const receipt = after.body as {
      run: { version: number };
      current: { receiptId: string; custody: { count: unknown } };
      revisions: Array<{
        seq: number;
        kind: string;
        actor: unknown;
        custody: { count: unknown };
      }>;
    };
    expect(receipt.run.version).toBe(version + 1);
    expect(receipt.current.receiptId).toBe(
      (aceita.body as { receiptId: string }).receiptId,
    );
    expect(receipt.revisions.map((r) => [r.seq, r.kind])).toEqual([
      [1, 'COLLECT'],
      [2, 'COUNT_CORRECTION'],
    ]);
    // O R1 como foi gravado; o R2 com o nome de quem corrigiu.
    expect(receipt.revisions[0].custody.count).toMatchObject({
      kind: 'COUNTED',
      countedCashCents: projected - 1_000,
      differenceCents: -1_000,
      reason: 'Faltou uma nota de 10',
    });
    expect(receipt.revisions[1]).toMatchObject({
      actor: {
        kind: 'USER',
        name: 'Papel delivery.view + delivery.deliver + cash_register.adjust',
      },
      custody: {
        count: {
          kind: 'CORRECTED',
          countedCashCents: projected,
          differenceCents: 0,
          reason: 'A nota de 10 estava no bolso do motoboy',
        },
      },
    });
    await tenantContext.runWithTenant(tenantId, async () => {
      await expect(
        prisma.deliveryRunReceiptRevision.count({
          where: { tenantId, branchId, runId: f.runId },
        }),
      ).resolves.toBe(2);
    });
  });

  // -----------------------------------------------------------------------

  function correctionKey(runId: string): string {
    return `delivery.run.receipt.correct.${runId}.${randomUUID()}`;
  }

  /** O POST da correcao como o painel o faz (chave do gesto, `If-Match`). */
  function correct(
    who: Session,
    runId: string,
    body: Record<string, unknown>,
    headers: { version: number | null; key: string | null },
  ): Promise<Response> {
    let call = request(app.getHttpServer())
      .post(`/api/delivery/runs/${runId}/receipt/corrections`)
      .set('Authorization', who.authorization)
      .set('Origin', ORIGIN);
    if (headers.key !== null) call = call.set('Idempotency-Key', headers.key);
    if (headers.version !== null) {
      call = call.set('If-Match', `"${headers.version}"`);
    }
    return call.send(body);
  }

  async function readRun(runId: string): Promise<RunDto> {
    const response = await request(app.getHttpServer())
      .get(`/api/delivery/runs/${runId}`)
      .set('Authorization', session.authorization)
      .expect(200);
    return response.body as RunDto;
  }

  /**
   * O POST como `api.deliveryRunCollect` o faz: `Origin` do painel,
   * `If-Match` com a versao entre aspas e a chave do gesto no formato de
   * `createRunCollectAttempts`.
   */
  function collect(
    runId: string,
    version: number,
    body: Record<string, unknown>,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .post(`/api/delivery/runs/${runId}/collect`)
      .set('Authorization', session.authorization)
      .set('Origin', ORIGIN)
      .set('Idempotency-Key', `delivery.run.collect.${runId}.${randomUUID()}`)
      .set('If-Match', `"${version}"`)
      .send(body);
  }

  /** Status e corpo juntos: a falha mostra o corpo da recusa, nao so o numero. */
  function outcome(response: Response) {
    return { status: response.status, body: response.body as unknown };
  }

  /** A credencial emitida pelo servico de login real, depois da senha conferida. */
  async function login(auth: AuthService): Promise<Session> {
    const result = await tenantContext.runWithTenant(tenantId, () =>
      auth.login(operatorEmail, operatorPassword),
    );
    if (result.mfaRequired) {
      throw new Error('o operador do e2e nao tem segundo fator cadastrado');
    }
    return { authorization: `Bearer ${result.accessToken}` };
  }

  function applyTestEnvironment() {
    for (const [key, value] of Object.entries(TEST_ENVIRONMENT)) {
      originalEnvironment[key] = process.env[key];
      process.env[key] = value;
    }
  }

  function restoreEnvironment() {
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  /**
   * Um usuario de verdade, com senha argon2 no banco descartavel e UM papel
   * com as permissoes pedidas — e so elas. A credencial sai de
   * `AuthService.login`, como a do operador; nada e assinado aqui.
   */
  async function seedRoleUser(
    tenant: string,
    branch: string,
    keys: readonly string[],
  ): Promise<Session> {
    const id = randomUUID();
    const email = `papel.${id}@mawall.invalid`;
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await argon2.hash(password);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear papel minimo do e2e do recibo da corrida',
      },
      async () => {
        await prisma.user.create({
          data: {
            id,
            tenantId: tenant,
            branchId: branch,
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
            tenantId: tenant,
            key: `recibo-papel-${randomUUID().slice(0, 8)}`,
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
          data: { tenantId: tenant, userId: id, roleId: role.id },
        });
      },
    );
    const auth = app.get(AuthService);
    const result = await tenantContext.runWithTenant(tenant, () =>
      auth.login(email, password),
    );
    if (result.mfaRequired) {
      throw new Error('o papel do e2e nao tem segundo fator cadastrado');
    }
    return { authorization: `Bearer ${result.accessToken}` };
  }

  /** Outro tenant, com filial: o vizinho que nao pode ver a corrida. */
  async function seedTenant(tenant: string, branch: string) {
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear o outro tenant do e2e do recibo da corrida',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenant,
            name: 'Vizinho do recibo E2E',
            slug: `recibo-vizinho-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branch,
            tenantId: tenant,
            name: 'Loja vizinha E2E',
            slug: `recibo-vizinha-e2e-${randomUUID()}`,
            latitude: -23.56,
            longitude: -46.64,
          },
        });
      },
    );
  }

  /** O operador da central: `delivery.view` + `delivery.deliver` + `delivery.return`, senha real. */
  async function seedOperator() {
    const passwordHash = await argon2.hash(operatorPassword);
    await tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Semear tenant, operador e caixa do e2e do recibo da corrida',
      },
      async () => {
        await prisma.tenant.create({
          data: {
            id: tenantId,
            name: 'Recibo da corrida E2E',
            slug: `recibo-corrida-e2e-${randomUUID()}`,
          },
        });
        await prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Cantina do Recolhimento E2E',
            slug: `recibo-corrida-e2e-${randomUUID()}`,
            latitude: -23.55,
            longitude: -46.63,
          },
        });
        await prisma.user.create({
          data: {
            id: operatorId,
            tenantId,
            branchId,
            name: 'Operadora da Central',
            email: operatorEmail,
            passwordHash,
            passwordConfiguredAt: new Date(),
            authVersion: 1,
            status: UserStatus.ACTIVE,
          },
        });
        const role = await prisma.role.create({
          data: {
            tenantId,
            key: `recibo-corrida-e2e-${randomUUID().slice(0, 8)}`,
            name: 'Central de entregas E2E',
          },
        });
        for (const [key, name] of [
          ['delivery.view', 'Ver entregas'],
          ['delivery.deliver', 'Baixar entregas'],
          ['delivery.return', 'Registrar retorno'],
        ] as const) {
          const permission = await prisma.permission.upsert({
            where: { key },
            update: {},
            create: { key, name, module: 'delivery' },
          });
          await prisma.rolePermission.create({
            data: { roleId: role.id, permissionId: permission.id },
          });
        }
        await prisma.userRole.create({
          data: { tenantId, userId: operatorId, roleId: role.id },
        });
        cashRegisterId = randomUUID();
        await prisma.cashRegister.create({
          data: {
            id: cashRegisterId,
            tenantId,
            branchId,
            name: 'Caixa 1',
            status: 'OPEN',
            openedAt: new Date(),
            openedBy: operatorId,
          },
        });
      },
    );
  }

  /**
   * A corrida de duas paradas ENTREGUES (relato do motoboy, sem acerto): A em
   * dinheiro com nota de 100 combinada; B com Pix online que NAO se confirmou
   * — conta com saldo, forma na porta desconhecida. Fundo de 30.
   */
  function seedRun(): Promise<RunFixture> {
    return tenantContext.runWithTenant(tenantId, async () => {
      const courierId = randomUUID();
      const runId = randomUUID();
      const dispatchedAt = new Date(Date.now() - 45 * 60_000);
      const delivered = new Date(dispatchedAt.getTime() + 20 * 60_000);
      const deliveryA = randomUUID();
      const deliveryB = randomUUID();
      const orderA = randomUUID();
      const orderB = randomUUID();
      const billA = randomUUID();
      const billB = randomUUID();

      await prisma.courier.create({
        data: {
          id: courierId,
          tenantId,
          branchId,
          name: 'Joao da moto',
          status: 'ON_ROUTE',
          isActive: true,
        },
      });
      for (const [orderId, total] of [
        [orderA, A_TOTAL],
        [orderB, B_TOTAL],
      ] as const) {
        await prisma.order.create({
          data: {
            id: orderId,
            tenantId,
            branchId,
            code: `DLV-${randomUUID().slice(0, 8)}`,
            channel: 'DELIVERY',
            origin: 'PUBLIC_LINK',
            status: 'READY',
            createdBy: operatorId,
            subtotalCents: total,
            totalCents: total,
          },
        });
      }
      for (const [billId, orderId, total] of [
        [billA, orderA, A_TOTAL],
        [billB, orderB, B_TOTAL],
      ] as const) {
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
      }
      const ticket = (
        orderId: string,
        total: number,
        extra: Record<string, unknown>,
      ) => ({
        tenantId,
        branchId,
        orderId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        channel: 'DELIVERY' as const,
        status: 'ACCEPTED' as const,
        customerName: 'Cliente',
        customerPhone: '11999990000',
        itemsSnapshot: [],
        subtotalCents: total,
        totalCents: total,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        ...extra,
      });
      await prisma.publicOrderTicket.create({
        data: ticket(orderA, A_TOTAL, {
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: A_NOTA,
          cashChangeCents: A_NOTA - A_TOTAL,
        }),
      });
      await prisma.publicOrderTicket.create({
        data: ticket(orderB, B_TOTAL, { paymentIntent: 'PIX_ONLINE' }),
      });
      await prisma.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId,
          courierId,
          dispatchedAt,
          dispatchedBy: operatorId,
          changeFundCents: FUNDO,
        },
      });
      for (const [id, orderId, seq, total] of [
        [deliveryA, orderA, 1, A_TOTAL],
        [deliveryB, orderB, 2, B_TOTAL],
      ] as const) {
        await prisma.deliveryOrder.create({
          data: {
            id,
            tenantId,
            branchId,
            orderId,
            code: `#D-${randomUUID().slice(0, 4)}`,
            customerName: `Cliente ${seq}`,
            phone: `1199999000${seq}`,
            addressLine: `Rua ${seq}, ${seq}00`,
            neighborhood: 'Centro',
            latitude: -23.52,
            longitude: -46.63,
            items: [{ name: 'Prato', qty: 1 }],
            totalCents: total,
            courierId,
            runId,
            routeSeq: seq,
            distanceMeters: 2_100,
            returnDistanceMeters: seq === 2 ? 2_100 : 0,
            totalTravelMeters: seq === 2 ? 4_200 : null,
            dispatchedAt,
            status: 'DELIVERED',
            arrivedAt: delivered,
            deliveredAt: delivered,
            courierReportedDeliveredAt: delivered,
            version: 1,
          },
        });
      }
      return { runId, courierId, deliveryA, deliveryB, billA, billB };
    });
  }
});
