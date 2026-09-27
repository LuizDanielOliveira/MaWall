import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client, type Notification } from 'pg';
import type { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { hashRunToken } from './courier-run';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

/**
 * A REVISAO DO PORTAL DO ENTREGADOR CONTRA O POSTGRES DE VERDADE (Entregas V3
 * 3.1).
 *
 * A revisao existe para ORDENAR as leituras do portal: a tela nunca aceita uma
 * vista com revisao menor que a que mostra. Isso so vale se toda escrita que
 * muda o que a vista le subir a revisao — e se nada mais subir. Quem garante
 * sao gatilhos de restricao adiados; o que so o banco prova esta aqui:
 *
 *   - cada coluna da projecao sobe a revisao do entregador certo, e so ela
 *     (tabela dirigida pelas colunas que o GATILHO instalado observa, com
 *     autoconferencia de que cada linha mexe exatamente na coluna dela);
 *   - GPS, presenca, tracking, conta de mesa e colunas fora da vista NAO sobem
 *     (V3-SYN09);
 *   - a revisao sobe UMA vez por transacao e so no COMMIT: rollback nao deixa
 *     revisao nem NOTIFY (escuta num cliente separado);
 *   - reatribuir sobe os DOIS entregadores, travando as duas linhas sempre na
 *     mesma ordem — provado com duas reatribuicoes cruzadas e uma trava de
 *     porteiro, sem espera por tempo;
 *   - o despacho soma a tentativa (`attemptNo`).
 */
describe('a revisao do portal do entregador (integracao)', () => {
  let prisma: PrismaService;
  let db: Client;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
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
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Courier portal revision tenant',
        slug: `courier-portal-revision-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    while (extraClients.length > 0) {
      const client = extraClients.pop();
      await client?.end().catch(() => undefined);
    }
    await tenantFixture.runInTenant(async () => {
      await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.tableSession.deleteMany({ where: { tenantId } });
      await prisma.restaurantTable.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.courierPortalRevision.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await db.end();
    await prisma.onModuleDestroy();
  });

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

  /** A revisao de cada entregador desta filial, como o banco a ve agora. */
  async function revisions(
    f: Fixture,
    client: Client = db,
  ): Promise<Map<string, number>> {
    const rows = await client.query<{ courierId: string; revision: number }>(
      `SELECT "courierId", "revision" FROM "CourierPortalRevision"
        WHERE "tenantId" = $1 AND "branchId" = $2`,
      [f.tenantId, f.branchId],
    );
    return new Map(rows.rows.map((row) => [row.courierId, row.revision]));
  }

  /**
   * UMA escrita, medida por dentro: BEGIN, a escrita, `SET CONSTRAINTS ALL
   * IMMEDIATE` (os gatilhos adiados disparam ali mesmo, com a mesma logica do
   * COMMIT), a leitura das revisoes e das linhas — e ROLLBACK, para a proxima
   * linha da tabela partir do MESMO fixture. O caminho real do COMMIT tem os
   * seus proprios casos abaixo.
   */
  async function probe(
    f: Fixture,
    write: { sql: string; params: unknown[] },
    watch?: { table: string; id: string },
  ): Promise<{ bumps: Record<string, number>; changed: string[] }> {
    await db.query('BEGIN');
    try {
      const before = await revisions(f);
      const rowBefore = watch ? await rowOf(watch.table, watch.id) : null;
      await db.query(write.sql, write.params);
      const rowAfter = watch ? await rowOf(watch.table, watch.id) : null;
      await db.query('SET CONSTRAINTS ALL IMMEDIATE');
      const after = await revisions(f);
      const bumps: Record<string, number> = {};
      for (const [courierId, revision] of after) {
        const delta = revision - (before.get(courierId) ?? 0);
        if (delta !== 0) bumps[courierId] = delta;
      }
      const changed =
        rowBefore && rowAfter
          ? Object.keys(rowAfter).filter(
              (key) =>
                JSON.stringify(rowBefore[key]) !==
                JSON.stringify(rowAfter[key]),
            )
          : [];
      return { bumps, changed };
    } finally {
      await db.query('ROLLBACK');
    }
  }

  async function rowOf(table: string, id: string) {
    const result = await db.query<{ row: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS row FROM "${table}" AS t WHERE t."id" = $1`,
      [id],
    );
    return result.rows[0]?.row ?? null;
  }

  // =======================================================================
  // V3-SYN09: cada coluna da projecao sobe; o resto nao
  // =======================================================================

  ti(
    'cada coluna observada pelos gatilhos sobe a revisao do entregador certo — uma vez, e so por ela',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const observed = await triggerColumns(db);
      const columnTypes = await typesOf(db, Object.keys(observed));

      /*
       * A LINHA DE CADA TABELA e quem espera subir. O padrao e o entregador A
       * (dono da entrega D1); as colunas que TROCAM o dono sobem os dois lados
       * que existem — a entrega reatribuida, a corrida de outro entregador —,
       * e a conta/o ticket que passam para um pedido SEM entrega sobem so o
       * lado antigo.
       */
      const target: Record<string, { id: string }> = {
        DeliveryOrder: { id: f.deliveryId },
        DeliveryRun: { id: f.runId },
        Bill: { id: f.billId },
        PublicOrderTicket: { id: f.ticketId },
        Courier: { id: f.courierA },
      };
      const both = [f.courierA, f.courierB].sort();
      const overrides: Record<string, { set: string; params: unknown[] }> = {
        'DeliveryOrder.courierId': {
          set: `"courierId" = $2`,
          params: [f.courierB],
        },
        'DeliveryOrder.runId': { set: `"runId" = $2`, params: [f.otherRunId] },
        'DeliveryOrder.orderId': {
          set: `"orderId" = $2`,
          params: [f.spareOrderForDelivery],
        },
        'DeliveryRun.courierId': {
          set: `"courierId" = $2`,
          params: [f.courierB],
        },
        // O CHECK `DeliveryRun_collected_check` casa o carimbo com o recibo:
        // o recibo nao e coluna observada, entao a linha continua isolada.
        'DeliveryRun.collectedAt': {
          set: `"collectedAt" = CURRENT_TIMESTAMP, "collectionReceiptId" = $2`,
          params: [randomUUID()],
        },
        'Bill.orderId': {
          set: `"orderId" = $2`,
          params: [f.spareOrderForBill],
        },
        'PublicOrderTicket.orderId': {
          set: `"orderId" = $2`,
          params: [randomUUID()],
        },
        // O CHECK do ticket amarra nota, troco e total: nota +1 com o total +1
        // mantem o troco; troco +1 com o total -1 mantem a nota. Total e
        // subtotal nao sao observados, entao cada linha mexe numa coluna so.
        'PublicOrderTicket.cashTenderedCents': {
          set: `"cashTenderedCents" = t."cashTenderedCents" + 1,
                "totalCents" = t."totalCents" + 1,
                "subtotalCents" = t."subtotalCents" + 1`,
          params: [],
        },
        'PublicOrderTicket.cashChangeCents': {
          set: `"cashChangeCents" = t."cashChangeCents" + 1,
                "totalCents" = t."totalCents" - 1,
                "subtotalCents" = t."subtotalCents" - 1`,
          params: [],
        },
      };
      const expectedBumps: Record<string, string[]> = {
        'DeliveryOrder.courierId': both,
        'DeliveryRun.courierId': both,
      };

      const results: Array<{
        column: string;
        bumps: Record<string, number>;
        changed: string[];
      }> = [];
      for (const [table, columns] of Object.entries(observed)) {
        for (const column of columns) {
          const key = `${table}.${column}`;
          const override = overrides[key];
          const set =
            override?.set ?? genericSet(column, columnTypes[table][column]);
          const { bumps, changed } = await probe(
            f,
            {
              sql: `UPDATE "${table}" AS t SET ${set} WHERE t."id" = $1`,
              params: [target[table].id, ...(override?.params ?? [])],
            },
            { table, id: target[table].id },
          );
          results.push({
            column: key,
            bumps,
            changed: changed.filter((name) => columns.includes(name)),
          });
        }
      }

      // Toda coluna observada teve a sua linha — e a lista nao e vazia.
      expect(results.length).toBeGreaterThan(50);
      for (const result of results) {
        const expected = expectedBumps[result.column] ?? [f.courierA];
        expect({
          column: result.column,
          changed: result.changed,
          bumps: result.bumps,
        }).toEqual({
          column: result.column,
          // AUTOCONFERENCIA: a escrita mexeu exatamente na coluna da linha.
          changed: [result.column.split('.')[1]],
          // E subiu UMA vez cada entregador esperado, e nenhum outro.
          bumps: Object.fromEntries(expected.map((id) => [id, 1])),
        });
      }
    },
  );

  ti(
    'V3-SYN09: GPS, presenca, tracking, trilha, conta de mesa, conta sem entrega e colunas fora da vista NAO sobem',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const writes: Array<{ name: string; sql: string; params: unknown[] }> =
        [];
      const gps = [
        ['lastLatitude', `-23.5`],
        ['lastLongitude', `-46.6`],
        ['lastPositionAt', `CURRENT_TIMESTAMP`],
        ['lastSeenAt', `CURRENT_TIMESTAMP`],
        ['trackingEnabled', `NOT t."trackingEnabled"`],
        ['trackingConsentVersion', `'v9'`],
        ['trackingConsentAt', `CURRENT_TIMESTAMP`],
        ['trackingRevokedAt', `CURRENT_TIMESTAMP`],
      ] as const;
      for (const [column, value] of gps) {
        writes.push({
          name: `CourierRunToken.${column}`,
          sql: `UPDATE "CourierRunToken" AS t SET "${column}" = ${value} WHERE t."id" = $1`,
          params: [f.linkId],
        });
      }
      writes.push({
        name: 'CourierDeliveryTrace INSERT',
        sql: `INSERT INTO "CourierDeliveryTrace"
                ("id", "tenantId", "branchId", "courierId", "deliveryId",
                 "outbound", "returning", "updatedAt")
              VALUES ($1, $2, $3, $4, $5, '[[-46.6,-23.5,1]]', '[]', CURRENT_TIMESTAMP)`,
        params: [
          randomUUID(),
          f.tenantId,
          f.branchId,
          f.courierA,
          f.deliveryId,
        ],
      });
      for (const [column, value] of [
        ['routeGeometry', `'[[-46.6,-23.5],[-46.61,-23.51]]'::jsonb`],
        ['returnGeometry', `'[[-46.61,-23.51],[-46.6,-23.5]]'::jsonb`],
        ['etaMinutes', `coalesce(t."etaMinutes", 0) + 5`],
        ['arrivedLatitude', `-23.51`],
        ['arrivedLongitude', `-46.61`],
        ['version', `t."version" + 1`],
        ['updatedAt', `CURRENT_TIMESTAMP + interval '1 minute'`],
      ] as const) {
        writes.push({
          name: `DeliveryOrder.${column}`,
          sql: `UPDATE "DeliveryOrder" AS t SET "${column}" = ${value} WHERE t."id" = $1`,
          params: [f.deliveryId],
        });
      }
      // A escrita que repete o valor que ja esta la nao e mudanca.
      writes.push({
        name: 'DeliveryOrder.status (mesmo valor)',
        sql: `UPDATE "DeliveryOrder" AS t SET "status" = t."status" WHERE t."id" = $1`,
        params: [f.deliveryId],
      });
      writes.push({
        name: 'Bill.subtotalCents (fora da vista)',
        sql: `UPDATE "Bill" AS t SET "subtotalCents" = t."subtotalCents" + 1 WHERE t."id" = $1`,
        params: [f.billId],
      });
      for (const column of ['totalCents', 'paidCents']) {
        writes.push({
          name: `Bill de MESA.${column}`,
          sql: `UPDATE "Bill" AS t SET "${column}" = t."${column}" + 1 WHERE t."id" = $1`,
          params: [f.dineInBillId],
        });
        writes.push({
          name: `Bill do BALCAO (sem entrega).${column}`,
          sql: `UPDATE "Bill" AS t SET "${column}" = t."${column}" + 1 WHERE t."id" = $1`,
          params: [f.counterBillId],
        });
      }
      writes.push({
        name: 'Bill de MESA.status',
        sql: `UPDATE "Bill" SET "status" = 'PAYMENT_REQUESTED' WHERE "id" = $1`,
        params: [f.dineInBillId],
      });
      for (const column of ['phone', 'photoUrl', 'notes']) {
        writes.push({
          name: `Courier.${column}`,
          sql: `UPDATE "Courier" AS t SET "${column}" = coalesce(t."${column}", '') || 'x' WHERE t."id" = $1`,
          params: [f.courierA],
        });
      }

      const results: Array<{ name: string; bumps: Record<string, number> }> =
        [];
      for (const write of writes) {
        const { bumps } = await probe(f, write);
        results.push({ name: write.name, bumps });
      }
      expect(results).toEqual(
        writes.map((write) => ({ name: write.name, bumps: {} })),
      );
    },
  );

  // =======================================================================
  // O COMMIT: uma vez por transacao, NOTIFY so do que commitou
  // =======================================================================

  ti(
    'rollback nao deixa revisao nem NOTIFY; o commit sobe UMA vez e avisa so com ids',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const listener = await extraClient();
      const heard: string[] = [];
      let wake: (() => void) | null = null;
      listener.on('notification', (message: Notification) => {
        if (message.channel !== 'courier_portal') return;
        if (!message.payload?.startsWith(`${f.tenantId}:`)) return;
        heard.push(message.payload);
        wake?.();
      });
      await listener.query('LISTEN courier_portal');
      const before = await revisions(f);

      // A TRANSACAO QUE VOLTA ATRAS: conta paga e chegada, e ROLLBACK.
      await db.query('BEGIN');
      await db.query(
        `UPDATE "Bill" SET "paidCents" = "paidCents" + 100 WHERE "id" = $1`,
        [f.billId],
      );
      await db.query(
        `UPDATE "DeliveryOrder" SET "arrivedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
        [f.deliveryId],
      );
      await db.query('ROLLBACK');
      expect(await revisions(f)).toEqual(before);

      // A MESMA transacao, agora commitada: quatro escritas que a vista le, em
      // tres tabelas — a revisao do entregador sobe UMA vez, e um aviso so.
      const arrived = new Promise<void>((resolve) => {
        wake = resolve;
      });
      await db.query('BEGIN');
      await db.query(
        `UPDATE "Bill" SET "paidCents" = "paidCents" + 100 WHERE "id" = $1`,
        [f.billId],
      );
      await db.query(
        `UPDATE "DeliveryOrder" SET "arrivedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
        [f.deliveryId],
      );
      await db.query(
        `UPDATE "DeliveryOrder" SET "routeSeq" = 7 WHERE "id" = $1`,
        [f.deliveryId],
      );
      await db.query(
        `UPDATE "PublicOrderTicket" SET "customerNote" = 'Portao azul' WHERE "id" = $1`,
        [f.ticketId],
      );
      await db.query('COMMIT');
      await arrived;

      const after = await revisions(f);
      const revisionA = before.get(f.courierA) ?? 0;
      expect(after.get(f.courierA)).toBe(revisionA + 1);
      expect(after.get(f.courierB)).toBe(before.get(f.courierB));
      /*
       * Os avisos chegam na ordem dos commits: se o ROLLBACK tivesse avisado,
       * o aviso dele teria chegado ANTES deste. So ids e o numero — nenhum
       * nome, telefone, endereco ou valor.
       */
      expect(heard).toEqual([
        `${f.tenantId}:${f.branchId}:${f.courierA}:${revisionA + 1}`,
      ]);
      expect(heard[0]).toMatch(
        /^[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}:\d+$/,
      );
    },
  );

  // =======================================================================
  // Reatribuir: os dois entregadores, travados sempre na mesma ordem
  // =======================================================================

  ti(
    'reatribuicoes cruzadas (A->B e B->A) sobem os dois lados e nao se travam em ciclo',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const before = await revisions(f);
      expect(before.has(f.courierA)).toBe(true);
      expect(before.has(f.courierB)).toBe(true);
      const [first] = [f.courierA, f.courierB].sort((a, b) =>
        `${f.tenantId}:${f.branchId}:${a}` < `${f.tenantId}:${f.branchId}:${b}`
          ? -1
          : 1,
      );

      /*
       * O PORTEIRO segura a linha de revisao que vem PRIMEIRO na ordem de
       * chave. Com a ordem certa, as duas reatribuicoes param nela e passam
       * uma depois da outra. Com a ordem ingenua (antigo -> novo), a que vai
       * de B para A travaria B primeiro e esperaria A enquanto a outra, com A,
       * esperaria B: ciclo, e o PostgreSQL mataria uma delas no COMMIT.
       */
      const gate = await extraClient();
      await gate.query('BEGIN');
      await gate.query(
        `SELECT 1 FROM "CourierPortalRevision"
          WHERE "tenantId" = $1 AND "branchId" = $2 AND "courierId" = $3
          FOR UPDATE`,
        [f.tenantId, f.branchId, first],
      );
      const gatePid = await pidOf(gate);

      // Os pids saem ANTES dos COMMITs: um cliente parado no COMMIT nao
      // responde a mais nada ate a trava soltar.
      const toB = await extraClient();
      const toBPid = await pidOf(toB);
      await toB.query('BEGIN');
      await toB.query(
        `UPDATE "DeliveryOrder" SET "courierId" = $2 WHERE "id" = $1`,
        [f.deliveryId, f.courierB],
      );
      const toA = await extraClient();
      const toAPid = await pidOf(toA);
      await toA.query('BEGIN');
      await toA.query(
        `UPDATE "DeliveryOrder" SET "courierId" = $2 WHERE "id" = $1`,
        [f.assignedDeliveryB, f.courierA],
      );

      // Os dois COMMITs saem e param no porteiro — nesta ordem, observada no
      // proprio banco, e nao suposta por tempo.
      const commitToB = toB.query('COMMIT').then(
        () => 'ok',
        (error: { code?: string }) => error.code ?? 'erro',
      );
      await waitUntilBlockedBy(db, toBPid, [gatePid]);
      const commitToA = toA.query('COMMIT').then(
        () => 'ok',
        (error: { code?: string }) => error.code ?? 'erro',
      );
      // A segunda para na fila da MESMA linha: atras do porteiro ou atras da
      // primeira, que ja segura a vez na trava da tupla.
      await waitUntilBlockedBy(db, toAPid, [gatePid, toBPid]);

      await gate.query('ROLLBACK');
      expect(await Promise.all([commitToB, commitToA])).toEqual(['ok', 'ok']);

      // Cada transacao subiu os DOIS entregadores, uma vez cada.
      const after = await revisions(f);
      expect(after.get(f.courierA)).toBe((before.get(f.courierA) ?? 0) + 2);
      expect(after.get(f.courierB)).toBe((before.get(f.courierB) ?? 0) + 2);
      const donos = await db.query<{ id: string; courierId: string }>(
        `SELECT "id", "courierId" FROM "DeliveryOrder" WHERE "id" = ANY($1)`,
        [[f.deliveryId, f.assignedDeliveryB]],
      );
      expect(
        Object.fromEntries(donos.rows.map((row) => [row.id, row.courierId])),
      ).toEqual({
        [f.deliveryId]: f.courierB,
        [f.assignedDeliveryB]: f.courierA,
      });
    },
  );

  // =======================================================================
  // A tentativa: o despacho soma 1
  // =======================================================================

  ti(
    'cada saida soma uma tentativa na mesma escrita que grava a corrida',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const delivery = buildDeliveryService(prisma);
      const attemptOf = async () =>
        (
          await db.query<{ attemptNo: number; runId: string | null }>(
            `SELECT "attemptNo", "runId" FROM "DeliveryOrder" WHERE "id" = $1`,
            [f.assignedDeliveryB],
          )
        ).rows[0];

      // Linha nascida sem despacho: zero, o valor LEGADO — nenhum backfill.
      expect(await attemptOf()).toEqual({ attemptNo: 0, runId: null });
      const column = await db.query<{ column_default: string | null }>(
        `SELECT column_default FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'DeliveryOrder' AND column_name = 'attemptNo'`,
      );
      expect(column.rows).toEqual([{ column_default: '0' }]);

      const primeira = await delivery.dispatch(
        f.tenantId,
        f.branchId,
        f.assignedDeliveryB,
      );
      expect(await attemptOf()).toEqual({
        attemptNo: 1,
        runId: primeira.runId,
      });

      // A entrega VOLTA PARA A FILA (o que `unassign` + `assign` fazem) e sai
      // de novo: a tentativa SOMA — nao volta a 1 —, numa corrida nova.
      await db.query(
        `UPDATE "DeliveryOrder"
            SET "status" = 'ASSIGNED', "runId" = NULL, "dispatchedAt" = NULL
          WHERE "id" = $1`,
        [f.assignedDeliveryB],
      );
      const segunda = await delivery.dispatch(
        f.tenantId,
        f.branchId,
        f.assignedDeliveryB,
      );
      expect(segunda.runId).not.toBe(primeira.runId);
      expect(await attemptOf()).toEqual({ attemptNo: 2, runId: segunda.runId });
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
  /** Corrida de A com a entrega D1; `otherRunId` e outra corrida de A. */
  runId: string;
  otherRunId: string;
  /** D1: despachada, de A, na corrida `runId`, com conta e ticket. */
  deliveryId: string;
  /** Uma entrega ATRIBUIDA a B (para a reatribuicao cruzada). */
  assignedDeliveryB: string;
  billId: string;
  ticketId: string;
  /** Conta de mesa (DINE_IN, sem pedido) e de balcao (pedido sem entrega). */
  dineInBillId: string;
  counterBillId: string;
  /** Pedidos sem conta, ticket nem entrega, para as trocas de `orderId`. */
  spareOrderForDelivery: string;
  spareOrderForBill: string;
  linkId: string;
};

const TOTAL = 5_080;
const TROCO = 1_920;

async function seedScope(
  prisma: PrismaService,
  tenantId: string,
): Promise<Fixture> {
  const branchId = randomUUID();
  const courierA = randomUUID();
  const courierB = randomUUID();
  const runId = randomUUID();
  const otherRunId = randomUUID();
  const deliveryId = randomUUID();
  const assignedDeliveryB = randomUUID();
  const [orderD1, orderB, orderCounter, spareForDelivery, spareForBill] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Revisao do portal',
      slug: `courier-portal-revision-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  for (const [id, name] of [
    [courierA, 'Entregador A'],
    [courierB, 'Entregador B'],
  ]) {
    await prisma.courier.create({
      data: {
        id,
        tenantId,
        branchId,
        name,
        status: 'ON_ROUTE',
        isActive: true,
        payModel: 'FIXED_PER_DELIVERY',
        payFixedCents: 700,
      },
    });
  }
  for (const [id, channel] of [
    [orderD1, 'DELIVERY'],
    [orderB, 'DELIVERY'],
    [orderCounter, 'COUNTER'],
    [spareForDelivery, 'DELIVERY'],
    [spareForBill, 'DELIVERY'],
  ] as const) {
    await prisma.order.create({
      data: {
        id,
        tenantId,
        branchId,
        code: `REV-${randomUUID().slice(0, 8)}`,
        channel,
        status: 'READY',
        createdBy: 'integration-actor',
        subtotalCents: TOTAL,
        totalCents: TOTAL,
      },
    });
  }
  const saida = new Date();
  for (const id of [runId, otherRunId]) {
    await prisma.deliveryRun.create({
      data: {
        id,
        tenantId,
        branchId,
        courierId: courierA,
        dispatchedAt: saida,
        dispatchedBy: 'integration-actor',
      },
    });
  }
  const stop = (
    id: string,
    orderId: string,
    courierId: string,
    extra: Record<string, unknown>,
  ) => ({
    id,
    tenantId,
    branchId,
    orderId,
    code: `#D-${randomUUID().slice(0, 4)}`,
    customerName: 'Cliente Revisao',
    phone: '11999990001',
    addressLine: 'Rua Um, 100',
    neighborhood: 'Centro',
    latitude: -23.52,
    longitude: -46.63,
    items: [{ name: 'Burger', qty: 2 }],
    totalCents: TOTAL,
    deliveryFeeCents: 890,
    courierId,
    routeSeq: 1,
    distanceMeters: 2_100,
    ...extra,
  });
  await prisma.deliveryOrder.create({
    data: stop(deliveryId, orderD1, courierA, {
      status: 'DISPATCHED',
      runId,
      dispatchedAt: saida,
      deliveryCode: '123456',
      deliveryCodeReason: 'VALOR',
    }),
  });
  await prisma.deliveryOrder.create({
    data: stop(assignedDeliveryB, orderB, courierB, { status: 'ASSIGNED' }),
  });
  const bill = await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      orderId: orderD1,
      channel: 'DELIVERY',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
    select: { id: true },
  });
  const counterBill = await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      orderId: orderCounter,
      channel: 'COUNTER',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
    select: { id: true },
  });
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId,
      branchId,
      orderId: orderD1,
      clientRequestId: randomUUID(),
      trackingTokenHash: hashRunToken(randomUUID()),
      channel: 'DELIVERY',
      status: 'ACCEPTED',
      customerName: 'Cliente Revisao',
      customerPhone: '11999990001',
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: TOTAL + TROCO,
      cashChangeCents: TROCO,
      itemsSnapshot: [],
      subtotalCents: TOTAL,
      totalCents: TOTAL,
      menuEtag: 'etag',
      expiresAt: new Date(Date.now() + 60 * 60_000),
      sourceIpHash: 'hash',
    },
    select: { id: true },
  });
  const table = await prisma.restaurantTable.create({
    data: {
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 4)}`,
      capacity: 4,
    },
    select: { id: true },
  });
  const session = await prisma.tableSession.create({
    data: {
      tenantId,
      branchId,
      tableId: table.id,
      openedBy: 'integration-actor',
    },
    select: { id: true },
  });
  const dineInBill = await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      tableSessionId: session.id,
      channel: 'DINE_IN',
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
    select: { id: true },
  });
  const link = await prisma.courierRunToken.create({
    data: {
      tenantId,
      branchId,
      courierId: courierA,
      tokenHash: hashRunToken(randomUUID()),
      expiresAt: new Date(Date.now() + 60 * 60_000),
    },
    select: { id: true },
  });
  return {
    tenantId,
    branchId,
    courierA,
    courierB,
    runId,
    otherRunId,
    deliveryId,
    assignedDeliveryB,
    billId: bill.id,
    ticketId: ticket.id,
    dineInBillId: dineInBill.id,
    counterBillId: counterBill.id,
    spareOrderForDelivery: spareForDelivery,
    spareOrderForBill: spareForBill,
    linkId: link.id,
  };
}

/**
 * As colunas que o gatilho de UPDATE de cada tabela observa, lidas do
 * catalogo (`pg_trigger.tgattr`) — e nao de uma copia da migration.
 */
async function triggerColumns(
  client: Client,
): Promise<Record<string, string[]>> {
  const result = await client.query<{ table: string; columns: string[] }>(
    `SELECT c.relname AS "table",
            array(
              SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(attnum)
              JOIN pg_attribute a
                ON a.attrelid = t.tgrelid AND a.attnum = k.attnum
              ORDER BY a.attname
            ) AS columns
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
      WHERE t.tgname LIKE '%\\_courier\\_portal\\_update'
        AND c.relnamespace = to_regnamespace(current_schema())::oid`,
  );
  return Object.fromEntries(result.rows.map((row) => [row.table, row.columns]));
}

type ColumnType = { dataType: string; udtName: string };

async function typesOf(
  client: Client,
  tables: string[],
): Promise<Record<string, Record<string, ColumnType>>> {
  const result = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    udt_name: string;
  }>(
    `SELECT table_name, column_name, data_type, udt_name
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ANY($1)`,
    [tables],
  );
  const types: Record<string, Record<string, ColumnType>> = {};
  for (const row of result.rows) {
    types[row.table_name] ??= {};
    types[row.table_name][row.column_name] = {
      dataType: row.data_type,
      udtName: row.udt_name,
    };
  }
  return types;
}

/** Uma mudanca real de valor para o tipo da coluna, sem saber o valor atual. */
function genericSet(column: string, type: ColumnType): string {
  const c = `t."${column}"`;
  switch (type.dataType) {
    case 'text':
    case 'character varying':
      return `"${column}" = coalesce(${c}, '') || '-x'`;
    case 'integer':
      return `"${column}" = coalesce(${c}, 0) + 1`;
    case 'double precision':
      return `"${column}" = coalesce(${c}, 0) + 0.0001`;
    case 'timestamp without time zone':
      return `"${column}" = coalesce(${c}, CURRENT_TIMESTAMP) + interval '1 minute'`;
    case 'boolean':
      return `"${column}" = NOT coalesce(${c}, false)`;
    case 'jsonb':
      return `"${column}" = coalesce(${c}, '[]'::jsonb) || '[{"name":"x"}]'::jsonb`;
    case 'ARRAY':
      return `"${column}" = array_append(coalesce(${c}, '{}'), 1)`;
    case 'USER-DEFINED':
      return `"${column}" = (SELECT v FROM unnest(enum_range(NULL::"${type.udtName}")) AS v WHERE v IS DISTINCT FROM ${c} LIMIT 1)`;
    default:
      throw new Error(`Tipo sem valor generico: ${column} ${type.dataType}`);
  }
}

async function pidOf(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>(
    'SELECT pg_backend_pid() AS pid',
  );
  return result.rows[0].pid;
}

/**
 * Espera o banco DIZER que `pid` esta parado atras de um dos `blockers` —
 * observacao, nao tempo: o laco so pergunta de novo, e desiste com erro num
 * prazo largo.
 */
async function waitUntilBlockedBy(
  observer: Client,
  pid: number,
  blockers: number[],
): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ blocked: boolean }>(
      'SELECT pg_blocking_pids($1::int) && $2::int[] AS blocked',
      [pid, blockers],
    );
    if (result.rows[0].blocked) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error(`pid ${pid} nunca esperou por ${blockers.join(', ')}`);
}

/**
 * O despacho de verdade, com o roteirizador dublado (o mesmo desenho de
 * `delivery-charged-distance.integration.spec.ts`): o que interessa aqui e a
 * escrita do despacho, nao a rua.
 */
function buildDeliveryService(prisma: PrismaService) {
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
  const routing = {
    routes: jest.fn().mockResolvedValue([route]),
    route: jest.fn().mockResolvedValue(route),
    hasLiveTraffic: false,
    publicMapboxToken: null,
  };
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  return new DeliveryService(
    prisma,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    {} as never,
  );
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
