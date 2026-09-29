import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ConfigService as ConfigServiceToken } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { Client, type ClientConfig } from 'pg';
import request from 'supertest';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkPublicController } from './courier-link-public.controller';
import { CourierLinkGuard } from './courier-link.guard';
import { CourierLinkService } from './courier-link.service';
import {
  COURIER_PORTAL_CHANGES_OPTIONS,
  CourierPortalChanges,
  type CourierPortalChangesOptions,
} from './courier-portal-changes';
import {
  COURIER_PORTAL_SIGNALS_OPTIONS,
  CourierPortalSignals,
  type CourierPortalSignalsOptions,
} from './courier-portal-signals';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

const ORIGIN = 'https://pedir.mawall.test';

/**
 * O CANAL DE MUDANCAS DO PORTAL CONTRA O POSTGRES DE VERDADE (Entregas V3
 * 3.6): `GET /public/v1/run/:token/changes?after=<revisao>` pelo caminho HTTP,
 * com os guards reais (capacidade e link), o token EMITIDO pela Central e o
 * `LISTEN courier_portal` num cliente proprio. Nada de contexto montado a mao.
 *
 *   - a vista atras da revisao responde NA HORA (V3-SYN04: o cursor e o da
 *     vista mostrada, entao o que mudou entre ler e escutar ja e maior);
 *   - segurado, o COMMIT de quem escreveu acorda o pedido — e o ROLLBACK nao
 *     (o aviso de outro entregador, commitado depois, chega sem acordar este);
 *   - link revogado, ou entregador desativado, COM o pedido segurado: o mesmo
 *     404 do guard, sem clique (V3-SYN07);
 *   - teto por instancia: 503 com `Retry-After`;
 *   - corpo so `{ revision, serverNow }`, nada do cliente;
 *   - o backend do LISTEN derrubado: reconecta, e a mudanca do buraco chega;
 *   - sem ouvido nenhum, a releitura periodica ainda entrega a mudanca, e o
 *     prazo devolve a mesma revisao.
 */
describe('o canal de mudancas do portal (integracao, Entregas V3 3.6)', () => {
  let prisma: PrismaService;
  let db: Client;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  /** O ouvido de verdade: teto de DOIS esperantes, espera de 8 s. */
  let app: INestApplication;
  /** Sem ouvido (a conexao do LISTEN nunca abre): so a releitura. */
  let deaf: INestApplication;
  const extraClients: Client[] = [];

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
    db = await rawClient();
    app = await boot(
      { holdMs: 8_000, recheckMs: 60_000, readyMs: 3_000 },
      { maxWaiters: 2, reconnectBaseMs: 20, reconnectMaxMs: 200 },
    );
    deaf = await boot(
      { holdMs: 2_500, recheckMs: 150, readyMs: 50 },
      {
        maxWaiters: 4,
        reconnectBaseMs: 60_000,
        reconnectMaxMs: 60_000,
        // Porta 1: a conexao do LISTEN e recusada, sempre.
        clientFactory: (config: ClientConfig) =>
          new Client({
            host: '127.0.0.1',
            port: 1,
            connectionTimeoutMillis: config.connectionTimeoutMillis,
          }),
      },
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Canal do portal',
        slug: `canal-portal-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    while (extraClients.length > 0) {
      await extraClients
        .pop()
        ?.end()
        .catch(() => undefined);
    }
    expect(signalsOf(app).stats().waiters).toBe(0);
    await tenantFixture.runInTenant(async () => {
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await app?.close();
    await deaf?.close();
    await db?.end();
    await prisma?.onModuleDestroy();
  });

  async function boot(
    changes: CourierPortalChangesOptions,
    signals: CourierPortalSignalsOptions,
  ): Promise<INestApplication> {
    const config = configService(process.env.DATABASE_URL ?? '', {
      COURIER_LINK: 'true',
      DELIVERY_ENABLED: 'true',
      PUBLIC_STORE_ORIGIN: ORIGIN,
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-do-canal-do-portal',
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [CourierLinkPublicController],
      providers: [
        ReleaseCapabilityGuard,
        CourierLinkGuard,
        CourierPortalSignals,
        CourierPortalChanges,
        { provide: ConfigServiceToken, useValue: config },
        { provide: TenantContextService, useValue: harness.tenantContext },
        // O MESMO PrismaService do teste, sem os ganchos de ciclo de vida: as
        // duas apps nao podem fechar o pool que o teste ainda usa.
        { provide: PrismaService, useValue: withoutLifecycle(prisma) },
        { provide: CourierLinkService, useValue: buildLinks(prisma) },
        { provide: COURIER_PORTAL_CHANGES_OPTIONS, useValue: changes },
        { provide: COURIER_PORTAL_SIGNALS_OPTIONS, useValue: signals },
      ],
    }).compile();
    const instance = moduleRef.createNestApplication();
    // O middleware do DatabaseModule: um contexto de tenant VAZIO por pedido,
    // que o guard do link vincula.
    instance.use((_req: unknown, _res: unknown, next: () => void) =>
      harness.tenantContext.open(() => next()),
    );
    await instance.init();
    return instance;
  }

  async function rawClient(): Promise<Client> {
    const url = new URL(process.env.DATABASE_URL ?? '');
    url.searchParams.delete('schema');
    const client = new Client({ connectionString: url.toString() });
    await client.connect();
    await client.query('SET search_path TO public');
    return client;
  }

  async function extraClient(): Promise<Client> {
    const client = await rawClient();
    extraClients.push(client);
    return client;
  }

  const signalsOf = (instance: INestApplication) =>
    instance.get(CourierPortalSignals);

  const server = (instance: INestApplication) =>
    instance.getHttpServer() as Server;

  async function revisionOf(f: Fixture, courierId = f.courierA) {
    const result = await db.query<{ revision: number }>(
      `SELECT "revision" FROM "CourierPortalRevision"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "courierId" = $3`,
      [f.tenantId, f.branchId, courierId],
    );
    return result.rows[0]?.revision ?? 0;
  }

  /** Um pedido segurado: a resposta, e quando ela ja chegou. */
  function held(instance: INestApplication, token: string, after: number) {
    const state = { settled: false };
    const response = request(server(instance))
      .get(`/public/v1/run/${token}/changes?after=${after}`)
      .then((result) => {
        state.settled = true;
        return result;
      });
    return { response, state };
  }

  /** Espera o servidor DIZER que o pedido esta segurado — nao um tempo. */
  async function untilWaiting(instance: INestApplication, count = 1) {
    await until(() => signalsOf(instance).stats().waiters === count);
  }

  /** Um 404 do guard, para comparar corpo com corpo. */
  async function guardNotFound() {
    return request(server(app)).get(
      `/public/v1/run/${'z'.repeat(43)}/changes?after=0`,
    );
  }

  /**
   * O SENTINELA: um esperante direto no ouvido, no escopo do entregador B. Os
   * avisos chegam na ordem dos commits; quando o commit do B acorda o
   * sentinela, o ouvido ja processou tudo o que foi commitado antes dele.
   * Os avisos velhos do B (o seed) sao drenados antes.
   */
  async function sentinel(f: Fixture) {
    const subscription = signalsOf(app).subscribe({
      tenantId: f.tenantId,
      branchId: f.branchId,
      courierId: f.courierB,
      linkId: `sentinela-${randomUUID()}`,
    });
    if (!subscription) throw new Error('sem vaga para o sentinela');
    while ((await subscription.wait(250)) === 'signal') {
      // aviso anterior ao teste
    }
    return {
      async fire() {
        await touch(f, f.deliveryB);
        const outcome = await subscription.wait(10_000);
        subscription.close();
        expect(outcome).toBe('signal');
      },
      close: () => subscription.close(),
    };
  }

  const touch = (f: Fixture, deliveryId = f.deliveryA) =>
    db.query(
      `UPDATE "DeliveryOrder" SET "routeSeq" = coalesce("routeSeq", 0) + 1 WHERE "id" = $1`,
      [deliveryId],
    );

  // =======================================================================

  ti(
    'V3-SYN04: a vista atras da revisao responde NA HORA, e o corpo e so revisao e relogio — nada do cliente',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = await revisionOf(f);
      expect(agora).toBeGreaterThan(0);
      const started = Date.now();
      const response = await request(server(app)).get(
        `/public/v1/run/${f.token}/changes?after=${agora - 1}`,
      );
      expect(response.status).toBe(200);
      expect(Date.now() - started).toBeLessThan(3_000);
      expect(Object.keys(response.body as object).sort()).toEqual([
        'revision',
        'serverNow',
      ]);
      expect(response.body).toEqual({
        revision: agora,
        serverNow: expect.any(String) as unknown,
      });
      expect(response.headers['cache-control']).toBe('no-store');
      const texto = JSON.stringify(response.body);
      for (const pii of [
        'Cliente Canal',
        'Rua do Canal',
        '11999990123',
        f.token,
        f.deliveryA,
        f.courierA,
      ]) {
        expect(texto).not.toContain(pii);
      }
      // Cursor torto e 400, depois dos guards e antes de segurar.
      const torto = await request(server(app)).get(
        `/public/v1/run/${f.token}/changes?after=-1`,
      );
      expect(torto.status).toBe(400);
    },
  );

  ti(
    'segurado, o COMMIT de quem escreveu acorda o pedido com a revisao nova — e o ROLLBACK nao acorda',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = await revisionOf(f);
      const pedido = held(app, f.token, agora);
      await untilWaiting(app);
      const sentinela = await sentinel(f);
      const antes = signalsOf(app).stats();

      // A TRANSACAO QUE VOLTA ATRAS, e a que volta so ate um savepoint.
      const writer = await extraClient();
      await writer.query('BEGIN');
      await writer.query(
        `UPDATE "DeliveryOrder" SET "routeSeq" = 40 WHERE "id" = $1`,
        [f.deliveryA],
      );
      await writer.query('ROLLBACK');
      await writer.query('BEGIN');
      await writer.query('SAVEPOINT s1');
      await writer.query(
        `UPDATE "DeliveryOrder" SET "routeSeq" = 41 WHERE "id" = $1`,
        [f.deliveryA],
      );
      await writer.query('ROLLBACK TO SAVEPOINT s1');
      await writer.query('COMMIT');
      /*
       * O aviso de OUTRO entregador, commitado depois: quando ele chegou ao
       * ouvido, qualquer aviso das transacoes de cima ja teria chegado — e
       * nenhum acordou A. So o sentinela foi entregue.
       */
      await sentinela.fire();
      expect(signalsOf(app).stats().delivered).toBe(antes.delivered + 1);
      expect(pedido.state.settled).toBe(false);
      expect(await revisionOf(f)).toBe(agora);

      // E o COMMIT de verdade acorda, com a revisao exata.
      await touch(f);
      const resposta = await pedido.response;
      expect(resposta.status).toBe(200);
      expect(resposta.body).toMatchObject({ revision: agora + 1 });
      expect(signalsOf(app).stats().delivered).toBe(antes.delivered + 2);
    },
  );

  ti(
    'o aviso sai NO COMMIT: a escrita aberta nao acorda, mesmo com outro commit passando na frente',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = await revisionOf(f);
      const pedido = held(app, f.token, agora);
      await untilWaiting(app);
      const sentinela = await sentinel(f);
      const antes = signalsOf(app).stats();
      const writer = await extraClient();
      await writer.query('BEGIN');
      await writer.query(
        `UPDATE "DeliveryOrder" SET "arrivedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
        [f.deliveryA],
      );
      // Escrito e NAO commitado. Um commit de outro entregador passa e chega
      // ao ouvido — o de A, nao.
      await sentinela.fire();
      expect(pedido.state.settled).toBe(false);
      expect(signalsOf(app).stats().delivered).toBe(antes.delivered + 1);
      const started = Date.now();
      await writer.query('COMMIT');
      const resposta = await pedido.response;
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(resposta.status).toBe(200);
      expect(resposta.body).toMatchObject({ revision: agora + 1 });
      expect(signalsOf(app).stats().delivered).toBe(antes.delivered + 2);
    },
  );

  ti(
    'V3-SYN07: o link revogado COM o pedido segurado responde o mesmo 404 do guard — sem clique',
    async () => {
      const f = await seed(prisma, tenantId);
      const pedido = held(app, f.token, await revisionOf(f));
      await untilWaiting(app);
      const started = Date.now();
      await buildLinks(prisma).revoke(actor(f), f.courierA);
      const resposta = await pedido.response;
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(resposta.status).toBe(404);
      const doGuard = await guardNotFound();
      expect(doGuard.status).toBe(404);
      expect(resposta.body).toEqual(doGuard.body);
      // E a proxima pergunta nem passa do guard.
      const depois = await request(server(app)).get(
        `/public/v1/run/${f.token}/changes?after=0`,
      );
      expect(depois.status).toBe(404);
      expect(depois.body).toEqual(doGuard.body);
    },
  );

  ti(
    'V3-SYN07: o entregador desativado com o pedido segurado tambem vira o 404 do guard',
    async () => {
      const f = await seed(prisma, tenantId);
      const pedido = held(app, f.token, await revisionOf(f));
      await untilWaiting(app);
      const started = Date.now();
      await db.query(
        `UPDATE "Courier" SET "isActive" = false WHERE "id" = $1`,
        [f.courierA],
      );
      const resposta = await pedido.response;
      // Acordado pelo aviso, e nao pelo fim da espera de 8 s.
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(resposta.status).toBe(404);
      expect(resposta.body).toEqual((await guardNotFound()).body);
    },
  );

  ti(
    'teto por instancia: com a vaga ocupada o proximo recebe 503 e Retry-After; a vaga volta depois',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = await revisionOf(f);
      const primeiro = held(app, f.token, agora);
      const segundo = held(app, f.token, agora);
      await untilWaiting(app, 2);
      const cheio = await request(server(app)).get(
        `/public/v1/run/${f.token}/changes?after=${agora}`,
      );
      expect(cheio.status).toBe(503);
      expect(cheio.headers['retry-after']).toBe('15');
      expect(cheio.body).toMatchObject({
        code: 'COURIER_PORTAL_CHANGES_BUSY',
      });
      await touch(f);
      expect((await primeiro.response).status).toBe(200);
      expect((await segundo.response).status).toBe(200);
      const vaga = await request(server(app)).get(
        `/public/v1/run/${f.token}/changes?after=${agora}`,
      );
      expect(vaga.status).toBe(200);
      expect(vaga.body).toMatchObject({ revision: agora + 1 });
    },
  );

  ti(
    'V3-SYN05: a loja libera o codigo da porta e o pedido segurado acorda pelo aviso — sem esperar a leitura de 60 s',
    async () => {
      const f = await seed(prisma, tenantId);
      // A porta pede codigo (preparo do fixture: sobe a revisao e avisa).
      await db.query(
        `UPDATE "DeliveryOrder" SET "deliveryCode" = '4821' WHERE "id" = $1`,
        [f.deliveryA],
      );
      const agora = await revisionOf(f);
      const pedido = held(app, f.token, agora);
      await untilWaiting(app);
      // Todo aviso commitado antes deste ponto ja passou pelo ouvido.
      const sentinela = await sentinel(f);
      await sentinela.fire();
      const antes = signalsOf(app).stats();
      expect(pedido.state.settled).toBe(false);

      // A MESMA escrita de `DeliveryService.waiveDeliveryCode`: o CAS "ha
      // codigo, ninguem conferiu, ninguem liberou" e as colunas da liberacao.
      const liberada = await db.query(
        `UPDATE "DeliveryOrder"
            SET "deliveryCodeWaivedAt" = now(),
                "deliveryCodeWaivedBy" = 'operador-integration',
                "deliveryCodeWaiveReason" = 'cliente sem celular',
                "version" = "version" + 1
          WHERE "id" = $1 AND "tenantId" = $2 AND "branchId" = $3
            AND "deliveryCode" IS NOT NULL
            AND "deliveryCodeVerifiedAt" IS NULL
            AND "deliveryCodeWaivedAt" IS NULL`,
        [f.deliveryA, f.tenantId, f.branchId],
      );
      expect(liberada.rowCount).toBe(1);

      const resposta = await pedido.response;
      expect(resposta.status).toBe(200);
      expect(resposta.body).toMatchObject({ revision: agora + 1 });
      // Foi o AVISO que acordou (a releitura periodica deste app e de 60 s).
      expect(signalsOf(app).stats().delivered).toBe(antes.delivered + 1);
    },
  );

  ti('o aparelho que desiste solta a vaga na hora', async () => {
    const f = await seed(prisma, tenantId);
    const req = request(server(app)).get(
      `/public/v1/run/${f.token}/changes?after=${await revisionOf(f)}`,
    );
    const pendente = req.then(
      () => 'respondeu',
      () => 'abortado',
    );
    await untilWaiting(app);
    req.abort();
    await pendente;
    await until(() => signalsOf(app).stats().waiters === 0);
  });

  ti(
    'o backend do LISTEN derrubado: o ouvido reconecta e a mudanca feita no buraco chega',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = await revisionOf(f);
      const pedido = held(app, f.token, agora);
      await untilWaiting(app);
      await until(() => signalsOf(app).stats().listening);
      const antes = signalsOf(app).stats().reconnects;
      const ouvido = await db.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
          WHERE application_name = 'mawall-courier-portal-signals'
            AND datname = current_database()`,
      );
      expect(ouvido.rows).toHaveLength(1);
      await db.query('SELECT pg_terminate_backend($1)', [ouvido.rows[0].pid]);
      // A mudanca no buraco (ou logo depois): de um jeito ou de outro, chega.
      await touch(f);
      const resposta = await pedido.response;
      expect(resposta.status).toBe(200);
      expect(resposta.body).toMatchObject({ revision: agora + 1 });
      await until(
        () =>
          signalsOf(app).stats().reconnects > antes &&
          signalsOf(app).stats().listening,
      );
      // E o ouvido NOVO entrega o proximo commit.
      const segundo = held(app, f.token, agora + 1);
      await untilWaiting(app);
      await touch(f);
      expect((await segundo.response).body).toMatchObject({
        revision: agora + 2,
      });
      const novo = await db.query<{ pid: number }>(
        `SELECT pid FROM pg_stat_activity
          WHERE application_name = 'mawall-courier-portal-signals'
            AND datname = current_database()`,
      );
      expect(novo.rows).toHaveLength(1);
      expect(novo.rows[0].pid).not.toBe(ouvido.rows[0].pid);
    },
  );

  ti(
    'sem ouvido nenhum: a releitura periodica entrega a mudanca, e o prazo devolve a MESMA revisao',
    async () => {
      const f = await seed(prisma, tenantId);
      const agora = await revisionOf(f);
      expect(signalsOf(deaf).stats().listening).toBe(false);
      const pedido = held(deaf, f.token, agora);
      await untilWaiting(deaf);
      await touch(f);
      const resposta = await pedido.response;
      expect(resposta.status).toBe(200);
      expect(resposta.body).toMatchObject({ revision: agora + 1 });

      const started = Date.now();
      const semMudanca = await request(server(deaf)).get(
        `/public/v1/run/${f.token}/changes?after=${agora + 1}`,
      );
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_000);
      expect(semMudanca.status).toBe(200);
      expect(semMudanca.body).toMatchObject({ revision: agora + 1 });
      expect(signalsOf(deaf).stats().listening).toBe(false);
    },
  );
});

// ===========================================================================
// Apoio
// ===========================================================================

type Fixture = {
  tenantId: string;
  branchId: string;
  courierA: string;
  courierB: string;
  deliveryA: string;
  deliveryB: string;
  token: string;
};

async function until(predicate: () => boolean, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condicao nunca observada');
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

function withoutLifecycle(prisma: PrismaService): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property === 'onModuleInit' || property === 'onModuleDestroy')
        return undefined;
      return Reflect.get(target, property) as unknown;
    },
  });
}

function actor(f: Fixture): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: f.tenantId,
    branchId: f.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function seed(prisma: PrismaService, tenantId: string): Promise<Fixture> {
  const branchId = randomUUID();
  const [courierA, courierB] = [randomUUID(), randomUUID()];
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina do Canal',
      slug: `canal-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  for (const id of [courierA, courierB]) {
    await prisma.courier.create({
      data: {
        id,
        tenantId,
        branchId,
        name: `Entregador ${id.slice(0, 4)}`,
        status: 'ON_ROUTE',
        isActive: true,
      },
    });
  }
  const deliveries: string[] = [];
  for (const courierId of [courierA, courierB]) {
    const runId = randomUUID();
    const saida = new Date();
    await prisma.deliveryRun.create({
      data: {
        id: runId,
        tenantId,
        branchId,
        courierId,
        dispatchedAt: saida,
        dispatchedBy: 'integration-actor',
      },
    });
    const id = randomUUID();
    await prisma.deliveryOrder.create({
      data: {
        id,
        tenantId,
        branchId,
        code: `#D-${randomUUID().slice(0, 4)}`,
        customerName: 'Cliente Canal',
        phone: '11999990123',
        addressLine: 'Rua do Canal, 1',
        latitude: -23.52,
        longitude: -46.63,
        courierId,
        runId,
        dispatchedAt: saida,
        status: 'DISPATCHED',
        routeSeq: 1,
      },
    });
    deliveries.push(id);
  }
  const issued = await buildLinks(prisma).issue(
    {
      sub: 'operador-integration',
      tenantId,
      branchId,
      email: 'operador@mawall.invalid',
      authVersion: 1,
    },
    courierA,
  );
  return {
    tenantId,
    branchId,
    courierA,
    courierB,
    deliveryA: deliveries[0],
    deliveryB: deliveries[1],
    token: issued.href.slice(issued.href.lastIndexOf('/') + 1),
  };
}

function buildLinks(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    {} as never,
  );
  return new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: ORIGIN,
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-do-canal-do-portal',
    }),
    audit,
    realtime,
    delivery,
  );
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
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
