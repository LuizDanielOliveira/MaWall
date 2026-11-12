import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { Client, type Notification } from 'pg';
import type { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkPublicController } from './courier-link-public.controller';
import type { CourierRunContext } from './courier-link.guard';
import {
  COURIER_PORTAL_PROJECTION,
  COURIER_PORTAL_UNREVISIONED,
  CourierLinkService,
  type CourierPortalView,
} from './courier-link.service';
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
 *     revisao; e o canal `courier_portal` (3.6, escuta num cliente separado,
 *     com sentinela) recebe UM aviso so com ids no COMMIT e nenhum no
 *     ROLLBACK; a revogacao do link avisa `revoked:<linkId>` sem subir
 *     revisao;
 *   - reatribuir sobe os DOIS entregadores, travando as duas linhas sempre na
 *     mesma ordem — provado com duas reatribuicoes cruzadas e uma trava de
 *     porteiro, sem espera por tempo;
 *   - o despacho soma a tentativa (`attemptNo`);
 *   - o CONTRATO DE INVENTARIO: o que `readRun` le e filtra (as constantes
 *     exportadas do servico) esta nas colunas dos gatilhos;
 *   - V3-SYN03 do lado do servidor: rotulo e conteudo saem do mesmo retrato,
 *     inclusive com um commit no meio da leitura (porteiro deterministico);
 *   - o caminho do portal (controller + kernel real): a vista de cada POST e
 *     lida depois do commit, com a revisao exata, monotona no replay, e o
 *     desfecho do comando; recibo antigo `{ ok: true }` continua replayando.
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
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
      await prisma.tableSession.deleteMany({ where: { tenantId } });
      await prisma.restaurantTable.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      // O plano da corrida (Entregas V3 5.2) restringe a exclusao da corrida.
      await prisma.deliveryRunPlanRevision.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      // O kernel de idempotencia e o nucleo da conclusao fisica deixam
      // journal, alerta e eventos da conta; saem antes do tenant.
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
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
        DeliveryIncident: { id: f.incidentId },
      };
      /*
       * A OCORRENCIA tem CHECKs que amarram colunas: o desfecho so existe na
       * resolvida. As duas colunas do desfecho sao medidas numa ocorrencia
       * RESOLVIDA do mesmo entregador; o resto, na aberta com instrucao e
       * ciencia (para que cada carimbo da instrucao mude sozinho).
       */
      const targetByColumn: Record<string, { id: string }> = {
        'DeliveryIncident.resolution': { id: f.resolvedIncidentId },
        'DeliveryIncident.resolvedAt': { id: f.resolvedIncidentId },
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
        // A ocorrencia: vocabulario fechado e o alvo amarrado ao tipo.
        'DeliveryIncident.courierId': {
          set: `"courierId" = $2`,
          params: [f.courierB],
        },
        'DeliveryIncident.deliveryId': {
          set: `"deliveryId" = $2`,
          params: [f.assignedDeliveryB],
        },
        'DeliveryIncident.runId': {
          set: `"runId" = $2`,
          params: [f.otherRunId],
        },
        'DeliveryIncident.kind': {
          set: `"kind" = 'WRONG_ADDRESS'`,
          params: [],
        },
        'DeliveryIncident.status': {
          set: `"status" = 'IN_REVIEW'`,
          params: [],
        },
        'DeliveryIncident.goodsCustody': {
          set: `"goodsCustody" = 'WITH_COURIER'`,
          params: [],
        },
        'DeliveryIncident.resolution': {
          set: `"resolution" = 'RETRY_NOW'`,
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
        'DeliveryIncident.courierId': both,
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
          const id = (targetByColumn[key] ?? target[table]).id;
          const { bumps, changed } = await probe(
            f,
            {
              sql: `UPDATE "${table}" AS t SET ${set} WHERE t."id" = $1`,
              params: [id, ...(override?.params ?? [])],
            },
            { table, id },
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
      // A OCORRENCIA fora da vista do portal: a leitura da instrucao (que o
      // proprio portal carimba), quem viu, quem instruiu, o texto do relato,
      // o encaminhamento e o `updatedAt`; o fio; e a ocorrencia sem
      // entregador (a do sistema antes de a entrega ter moto).
      for (const [column, value] of [
        ['instructionFetchedAt', `CURRENT_TIMESTAMP`],
        ['seenBy', `'user:outro'`],
        ['instructionBy', `'user:outro'`],
        ['note', `'portao azul'`],
        ['reportedBy', `'courier:outro'`],
        ['routedTo', `'BILLS'`],
        ['resolutionRef', `'{"chargeId":"c1"}'::jsonb`],
        ['updatedAt', `CURRENT_TIMESTAMP + interval '1 minute'`],
      ] as const) {
        writes.push({
          name: `DeliveryIncident.${column}`,
          sql: `UPDATE "DeliveryIncident" AS t SET "${column}" = ${value} WHERE t."id" = $1`,
          params: [f.incidentId],
        });
      }
      writes.push({
        name: 'DeliveryIncidentEntry INSERT',
        sql: `INSERT INTO "DeliveryIncidentEntry"
                ("id", "tenantId", "branchId", "incidentId", "seq", "type",
                 "actor", "body")
              VALUES ($1, $2, $3, $4, 99, 'INSTRUCTION', 'user:x', 'Volte')`,
        params: [randomUUID(), f.tenantId, f.branchId, f.incidentId],
      });
      writes.push({
        name: 'DeliveryIncident INSERT sem entregador',
        sql: `INSERT INTO "DeliveryIncident"
                ("id", "tenantId", "branchId", "deliveryId", "runId",
                 "attemptNo", "courierId", "kind", "source", "reportedBy",
                 "status", "severity", "updatedAt")
              VALUES ($1, $2, $3, $4, NULL, 0, NULL, 'PAYMENT_CONFLICT',
                      'SYSTEM', 'system:teste', 'OPEN', 'CRITICAL',
                      CURRENT_TIMESTAMP)`,
        params: [randomUUID(), f.tenantId, f.branchId, f.assignedDeliveryB],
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
  // O COMMIT: uma vez por transacao, e UM aviso, so com ids, so no COMMIT
  // =======================================================================

  ti(
    'rollback nao deixa revisao nem aviso; o commit sobe UMA vez e avisa UMA vez em courier_portal, so com ids',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const listener = await extraClient();
      /*
       * O 3.1 so subia a revisao, e este caso provava que NENHUM aviso saia.
       * Desde o 3.6 (`20260928090000_courier_portal_notify`) a subida avisa o
       * canal de mudancas: este caso passa a provar o aviso CERTO — nenhum no
       * ROLLBACK (inteiro ou de savepoint), exatamente um no COMMIT, com a
       * revisao que ficou e so ids.
       */
      const heard: string[] = [];
      const sentinels = new Map<string, () => void>();
      listener.on('notification', (message: Notification) => {
        if (message.channel === 'courier_portal') {
          heard.push(message.payload ?? '');
        } else if (message.channel === 'courier_portal_sentinel') {
          sentinels.get(message.payload ?? '')?.();
        }
      });
      await listener.query('LISTEN courier_portal');
      await listener.query('LISTEN courier_portal_sentinel');
      /*
       * O SENTINELA. Os avisos chegam na ordem dos commits: um aviso commitado
       * DEPOIS de uma transacao so chega depois de qualquer aviso que ela
       * tivesse mandado. Quando ele chega, o canal ja disse tudo o que diria
       * sobre ela.
       */
      const drain = async () => {
        const token = `fim-${randomUUID()}`;
        const arrived = new Promise<void>((resolve) =>
          sentinels.set(token, resolve),
        );
        await db.query(`SELECT pg_notify('courier_portal_sentinel', $1)`, [
          token,
        ]);
        await arrived;
        return heard.splice(0);
      };
      await drain();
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
      // E a que volta so ate um SAVEPOINT, commitando o resto (nada).
      await db.query('BEGIN');
      await db.query('SAVEPOINT s1');
      await db.query(
        `UPDATE "DeliveryOrder" SET "routeSeq" = 9 WHERE "id" = $1`,
        [f.deliveryId],
      );
      await db.query('ROLLBACK TO SAVEPOINT s1');
      await db.query('COMMIT');
      expect(await revisions(f)).toEqual(before);
      expect(await drain()).toEqual([]);

      // A MESMA transacao, agora commitada: quatro escritas que a vista le, em
      // tres tabelas — a revisao do entregador sobe UMA vez.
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

      const after = await revisions(f);
      const revisionA = before.get(f.courierA) ?? 0;
      expect(after.get(f.courierA)).toBe(revisionA + 1);
      expect(after.get(f.courierB)).toBe(before.get(f.courierB));
      // UM aviso, do entregador certo, com a revisao que ficou — e so ids.
      const avisos = await drain();
      expect(avisos).toEqual([
        `${f.tenantId}:${f.branchId}:${f.courierA}:${revisionA + 1}`,
      ]);
      expect(avisos[0]).toMatch(
        /^[0-9a-f-]{36}:[0-9a-f-]{36}:[0-9a-f-]{36}:\d+$/,
      );

      // A REVOGACAO do link avisa `revoked:<linkId>` — e a posicao nao avisa.
      await db.query(
        `UPDATE "CourierRunToken" SET "lastLatitude" = -23.5, "lastSeenAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
        [f.linkId],
      );
      expect(await drain()).toEqual([]);
      await db.query(
        `UPDATE "CourierRunToken" SET "revokedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
        [f.linkId],
      );
      expect(await drain()).toEqual([`revoked:${f.linkId}`]);
      // E nao sobe revisao nenhuma: o link nao e projecao.
      expect(await revisions(f)).toEqual(after);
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

  // =======================================================================
  // O contrato de inventario: o que a vista le, os gatilhos observam
  // =======================================================================

  ti(
    'contrato de inventario: toda coluna que readRun le ou filtra esta no gatilho da tabela',
    async () => {
      const observed = await triggerColumns(db);
      /*
       * O QUE O GATILHO OBSERVA E A VISTA AINDA NAO LE — cada uma com o
       * motivo. Uma coluna nova aqui sem motivo e uma decisao que ninguem
       * tomou; uma coluna que a vista passa a ler sai daqui sozinha.
       */
      const triggerOnly: Record<string, string[]> = {
        // Estado da parada que decide comando antes de decidir tela: o
        // cancelamento com hora, o motivo do codigo e as tentativas gastas
        // (validacao de tentativa 3.3, retry do incremento 4).
        // (`cancelledAt` saiu daqui no 5.3: a vista passou a le-lo nas
        // paradas tiradas da corrida na rua.)
        // A revisao do plano de cada perna (5.5): o replanejamento aplicado
        // carimba a revisao nova em toda parada que fica, e e isso que acorda
        // o portal mesmo quando nenhuma outra coluna observada muda. A vista
        // passa a le-la com o aviso de rota atualizada (5.7).
        DeliveryOrder: [
          'deliveryCodeAttempts',
          'deliveryCodeReason',
          'legPlanRevision',
        ],
        // O dinheiro da corrida: o recolhimento e o painel leem. A fase
        // (fechada, volta, recolhida) a vista le desde o 3.4, a previsao de
        // volta desde o 5.3, o motivo do acerto pendente
        // (`settlementPendingReason`) desde o 4.5 (INC07, `run.settlement`) e
        // a revisao do plano (o aviso de rota atualizada) desde o 5.7 — as
        // duas sairam daqui sozinhas, como o contrato diz.
        DeliveryRun: ['changeFundCents'],
        // A conta fechada/cancelada muda o que a porta cobra junto com o total.
        Bill: ['status'],
        PublicOrderTicket: [],
        Courier: [],
        DeliveryIncident: [],
      };
      expect(Object.keys(observed).sort()).toEqual(
        Object.keys(COURIER_PORTAL_PROJECTION).sort(),
      );
      for (const [table, projection] of Object.entries(
        COURIER_PORTAL_PROJECTION,
      )) {
        const read = new Set<string>([
          ...projection.selects.flatMap((select) => Object.keys(select)),
          ...projection.filters,
        ]);
        for (const identity of ['id', 'tenantId', 'branchId']) {
          read.delete(identity);
        }
        const watched = observed[table] ?? [];
        expect({
          table,
          lidasSemGatilho: [...read].filter((c) => !watched.includes(c)),
          soNoGatilho: watched.filter((c) => !read.has(c)).sort(),
        }).toEqual({
          table,
          lidasSemGatilho: [],
          soNoGatilho: [...triggerOnly[table]].sort(),
        });
      }

      // As tabelas que a vista le SEM revisao nao tem gatilho de revisao — e
      // isso e declarado, com motivo, no servico. A lista e EXATA, com a
      // funcao de cada gatilho: nenhum chama a revisao do portal. Os que
      // existem sao o AVISO de revogacao do link (3.6), que nao toca a
      // revisao (provado no caso do COMMIT acima), e duas regras de negocio
      // anteriores ao portal nas tabelas que o 4.2 passou a ler (a
      // regionalizacao da filial e a reconciliacao de integracao do pedido).
      const semRevisao = await db.query<{
        table: string;
        name: string;
        fn: string;
      }>(
        `SELECT c.relname AS "table", t.tgname AS name,
                p.proname AS fn
           FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_proc p ON p.oid = t.tgfoid
          WHERE NOT t.tgisinternal AND c.relname = ANY($1)
            AND c.relnamespace = to_regnamespace(current_schema())::oid
          ORDER BY 1, 2`,
        [Object.keys(COURIER_PORTAL_UNREVISIONED)],
      );
      expect(semRevisao.rows).toEqual([
        {
          table: 'BranchSettings',
          name: 'BranchSettings_money01_regionalization_compat',
          fn: 'money01_sync_branch_regionalization_from_settings',
        },
        {
          table: 'CourierRunToken',
          name: 'CourierRunToken_link_revoked_delete',
          fn: 'courier_link_revoked_notify',
        },
        {
          table: 'CourierRunToken',
          name: 'CourierRunToken_link_revoked_update',
          fn: 'courier_link_revoked_notify',
        },
        {
          table: 'Order',
          name: 'Order_change_invalidate_integration_reconciliation_trigger',
          fn: 'invalidate_reconciliation_for_changed_target',
        },
      ]);
      for (const reason of Object.values(COURIER_PORTAL_UNREVISIONED)) {
        expect(reason.length).toBeGreaterThan(40);
      }

      // E todo gatilho da revisao e de restricao, adiado ate o COMMIT, por
      // linha e AFTER — o que torna a trava tardia e o rollback silencioso.
      const shape = await db.query<{
        name: string;
        constraint: boolean;
        deferrable: boolean;
        deferred: boolean;
        rowLevel: boolean;
        after: boolean;
      }>(
        `SELECT t.tgname AS name,
                t.tgconstraint <> 0 AS "constraint",
                t.tgdeferrable AS deferrable,
                t.tginitdeferred AS deferred,
                (t.tgtype & 1) = 1 AS "rowLevel",
                (t.tgtype & 2) = 0 AND (t.tgtype & 64) = 0 AS after
           FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
          WHERE t.tgname LIKE '%courier\\_portal%'
            AND c.relnamespace = to_regnamespace(current_schema())::oid
          ORDER BY t.tgname`,
      );
      // Os dez do 3.1 (INSERT e UPDATE em cinco tabelas), os dois da
      // ocorrencia (Entregas V3 4.4, na tabela nova) e os dois da revisao do
      // plano (5.5, `20260928140000_revisao_do_plano_no_portal`), que observam
      // `legPlanRevision` e `planRevision` e chamam as mesmas funcoes.
      expect(shape.rows.map((row) => row.name).sort()).toEqual([
        'Bill_courier_portal_insert',
        'Bill_courier_portal_update',
        'Courier_courier_portal_insert',
        'Courier_courier_portal_update',
        'DeliveryIncident_courier_portal_insert',
        'DeliveryIncident_courier_portal_update',
        'DeliveryOrder_courier_portal_insert',
        'DeliveryOrder_courier_portal_plan_update',
        // Ajustes do pedido (11/11/2026): o portal le a taxa cotada.
        'DeliveryOrder_courier_portal_quote_update',
        'DeliveryOrder_courier_portal_update',
        'DeliveryRun_courier_portal_insert',
        'DeliveryRun_courier_portal_plan_update',
        'DeliveryRun_courier_portal_update',
        'PublicOrderTicket_courier_portal_insert',
        'PublicOrderTicket_courier_portal_update',
      ]);
      for (const row of shape.rows) {
        expect(row).toEqual({
          name: row.name,
          constraint: true,
          deferrable: true,
          deferred: true,
          rowLevel: true,
          after: true,
        });
      }
    },
  );

  // =======================================================================
  // V3-SYN03: o rotulo e exatamente o do conteudo
  // =======================================================================

  ti(
    'V3-SYN03: com a escrita aberta a vista e a de antes (mesma revisao); commitada, revisao e conteudo sobem juntos',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const { links } = buildPortal(prisma);
      const run = runOf(f);
      const antes = await links.readRun(run);
      const pagamentoAntes = stopOf(antes, f.deliveryId).payment;

      const writer = await extraClient();
      await writer.query('BEGIN');
      await writer.query(
        `UPDATE "Bill" SET "paidCents" = "totalCents" WHERE "id" = $1`,
        [f.billId],
      );
      // A ESCRITA ESTA ABERTA: a leitura nao espera por ela nem a enxerga, e a
      // revisao que desce e a do que ela mostra.
      const durante = await links.readRun(run);
      expect(durante.sync.revision).toBe(antes.sync.revision);
      expect(stopOf(durante, f.deliveryId).payment).toEqual(pagamentoAntes);

      await writer.query('COMMIT');
      const depois = await links.readRun(run);
      expect(depois.sync.revision).toBe(antes.sync.revision + 1);
      expect(stopOf(depois, f.deliveryId).payment).not.toEqual(pagamentoAntes);
      expect(depois.sync.revision).toBe((await revisions(f)).get(f.courierA));
    },
  );

  ti(
    'V3-SYN03: um commit no MEIO da leitura nao entra nela — a vista inteira sai do retrato em que a revisao foi lida',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const baseline = await buildPortal(prisma).links.readRun(runOf(f));
      const pagamentoAntes = stopOf(baseline, f.deliveryId).payment;

      /*
       * O PORTEIRO: ticket e conta so saem da leitura depois que o teste
       * deixar. Revisao, entregador e paradas ja foram lidos — o retrato ja
       * existe — quando a leitura para aqui. Nenhum tempo e esperado: a
       * leitura avisa que chegou e o teste avisa quando pode seguir.
       */
      const gate = openGate();
      const { links } = buildPortal(gatedPrisma(prisma, gate));
      const leitura = links.readRun(runOf(f));
      await gate.reached;

      await db.query(
        `UPDATE "Bill" SET "paidCents" = "totalCents" WHERE "id" = $1`,
        [f.billId],
      );
      const commitada = (await revisions(f)).get(f.courierA);
      expect(commitada).toBe(baseline.sync.revision + 1);

      gate.release();
      const vista = await leitura;
      // A conta foi lida DEPOIS do commit, mas no retrato de ANTES: rotulo e
      // conteudo continuam os mesmos da leitura de base.
      expect(vista.sync.revision).toBe(baseline.sync.revision);
      expect(stopOf(vista, f.deliveryId).payment).toEqual(pagamentoAntes);

      // A leitura seguinte traz os dois juntos.
      const nova = await buildPortal(prisma).links.readRun(runOf(f));
      expect(nova.sync.revision).toBe(commitada);
      expect(stopOf(nova, f.deliveryId).payment).not.toEqual(pagamentoAntes);
    },
  );

  ti('a vista recusa ser lida dentro de uma transacao ambiente', async () => {
    const f = await seedScope(prisma, tenantId);
    const { links } = buildPortal(prisma);
    await expect(
      prisma.$transaction((tx) =>
        prisma.runWithTransaction(tx, () => links.readRun(runOf(f))),
      ),
    ).rejects.toMatchObject({ name: 'COURIER_PORTAL_READ_INSIDE_TRANSACTION' });
  });

  // =======================================================================
  // O caminho do portal: comando no kernel, vista depois do commit
  // =======================================================================

  ti(
    'portal: cada POST devolve a vista lida DEPOIS do commit, com revisao exata, monotona no replay, e o desfecho do comando',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const { links, portal, idempotency } = buildPortal(prisma);
      const run = runOf(f);
      const revisaoAgora = async () => (await revisions(f)).get(f.courierA);
      const r0 = (await links.readRun(run)).sync.revision;

      // CODIGO DA PORTA: chave sorteada, desfecho `applied`.
      const codigo = await portal.code(
        run,
        f.deliveryId,
        { code: '123456' },
        `courier.code.${randomUUID().replaceAll('-', '')}`,
      );
      expect(codigo.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: f.deliveryId, runId: null, attempt: null },
      });
      expect(stopOf(codigo, f.deliveryId).requiresCode).toBe(false);
      expect(codigo.sync.revision).toBeGreaterThan(r0);
      // O ROTULO E O DO COMMIT: lida dentro do kernel, a vista traria r0 com
      // o codigo ja conferido.
      expect(codigo.sync.revision).toBe(await revisaoAgora());

      // UM RECIBO ANTIGO ({ ok: true }, sem desfecho) continua replayando.
      const chaveAntiga = `courier.arrived.${f.deliveryId}`;
      await runCriticalPublicCommand<unknown>(
        idempotency,
        { tenantId: f.tenantId, branchId: f.branchId },
        {
          scope: 'courier-run.arrived',
          key: chaveAntiga,
          request: { deliveryId: f.deliveryId, courierId: f.courierA },
          resourceType: 'CourierRunToken',
          resourceId: run.linkId,
          serializeResult: () => ({ ok: true }),
          replayResult: () => ({ ok: true }),
          handler: () => links.reportArrived(run, f.deliveryId),
        },
      );
      const chegada = await portal.arrived(run, f.deliveryId, chaveAntiga);
      expect(chegada.command.outcome).toBe('replayed');
      expect(stopOf(chegada, f.deliveryId).arrivedAt).toEqual(
        expect.any(String),
      );
      expect(chegada.sync.revision).toBe(await revisaoAgora());
      expect(chegada.sync.revision).toBeGreaterThan(codigo.sync.revision);

      // ENTREGUEI: aplicado, revisao nova e exata.
      const chave = `courier.delivered.${f.deliveryId}`;
      const entregue = await portal.delivered(run, f.deliveryId, {}, chave);
      expect(entregue.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: f.deliveryId, runId: null, attempt: null },
      });
      expect(stopOf(entregue, f.deliveryId).status).toBe('DELIVERED');
      expect(entregue.sync.revision).toBeGreaterThan(chegada.sync.revision);
      expect(entregue.sync.revision).toBe(await revisaoAgora());

      // O REPLAY do mesmo toque: nada executa, a revisao nao anda para tras e
      // a vista e a mesma.
      const replay = await portal.delivered(run, f.deliveryId, {}, chave);
      expect(replay.command.outcome).toBe('replayed');
      expect(replay.sync.revision).toBe(entregue.sync.revision);
      expect(replay.run.stops).toEqual(entregue.run.stops);

      // OUTRO aparelho, outra chave: o handler roda e nao ha o que aplicar.
      const outro = await portal.delivered(
        run,
        f.deliveryId,
        {},
        `courier.delivered.${randomUUID()}`,
      );
      expect(outro.command.outcome).toBe('already-applied');
      expect(outro.sync.revision).toBe(entregue.sync.revision);

      // VOLTEI: alvo e a corrida, nao uma entrega.
      const volta = await portal.returned(
        run,
        `courier.return.${randomUUID()}`,
      );
      expect(volta.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: null, runId: null, attempt: null },
      });
      expect(volta.sync.revision).toBeGreaterThan(entregue.sync.revision);
      expect(volta.sync.revision).toBe(await revisaoAgora());

      // O recibo gravado e so o desfecho: nada da vista no journal.
      const recibo = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId: f.tenantId, key: chave },
        select: { response: true },
      });
      const gravado = JSON.stringify(recibo.response);
      expect(gravado).toContain('"outcome":"applied"');
      expect(gravado).not.toContain('Cliente Revisao');
      expect(gravado).not.toContain('Rua Um');
    },
  );

  // =======================================================================
  // A identidade da corrida e a tentativa na vista
  // =======================================================================

  ti(
    'a vista diz a corrida da saida na tela (uma so, nunca duas misturadas), e diz legado quando a saida nao tem corrida',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const { links } = buildPortal(prisma);
      const run = runOf(f);
      const saida = (
        await db.query<{ dispatchedAt: Date }>(
          `SELECT "dispatchedAt" FROM "DeliveryRun" WHERE "id" = $1`,
          [f.runId],
        )
      ).rows[0].dispatchedAt;

      const uma = await links.readRun(run);
      expect(pick(uma.run)).toEqual({
        id: f.runId,
        dispatchedAt: saida.toISOString(),
        legacy: false,
      });
      expect(stopOf(uma, f.deliveryId).attempt).toEqual({
        runId: f.runId,
        no: 0,
      });

      /*
       * Uma segunda parada NA RUA, de OUTRA corrida com a MESMA hora de saida:
       * duas saidas. Ate o 3.1 a vista as misturava e so confessava `legacy`
       * sem id; desde o 3.4 ela mostra UMA saida (no empate de hora decide o
       * id, sempre o mesmo) e a parada da outra nao entra (V3-RUN01).
       */
      const segunda = randomUUID();
      await prisma.deliveryOrder.create({
        data: {
          id: segunda,
          tenantId: f.tenantId,
          branchId: f.branchId,
          code: `#D-${randomUUID().slice(0, 4)}`,
          customerName: 'Cliente Dois',
          addressLine: 'Rua Dois, 200',
          latitude: -23.53,
          longitude: -46.64,
          courierId: f.courierA,
          status: 'DISPATCHED',
          runId: f.otherRunId,
          dispatchedAt: saida,
          attemptNo: 3,
        },
      });
      const mostrada = [f.runId, f.otherRunId].sort().reverse()[0];
      const paradaMostrada = mostrada === f.runId ? f.deliveryId : segunda;
      const duas = await links.readRun(run);
      expect(pick(duas.run)).toEqual({
        id: mostrada,
        dispatchedAt: saida.toISOString(),
        legacy: false,
      });
      expect(duas.run.stops.map((stop) => stop.deliveryId)).toEqual([
        paradaMostrada,
      ]);
      expect(stopOf(duas, paradaMostrada).attempt).toEqual({
        runId: mostrada,
        no: mostrada === f.runId ? 0 : 3,
      });
      // A mesma escolha na leitura seguinte: nada de alternar entre as duas.
      expect(pick((await links.readRun(run)).run).id).toBe(mostrada);

      // So paradas legadas (sem corrida), com a mesma saida: o par do
      // adaptador legado, sem id — e a mesma hora e a mesma saida.
      await db.query(
        `UPDATE "DeliveryOrder" SET "runId" = NULL WHERE "id" = ANY($1)`,
        [[f.deliveryId, segunda]],
      );
      const legado = await links.readRun(run);
      expect(pick(legado.run)).toEqual({
        id: null,
        dispatchedAt: saida.toISOString(),
        legacy: true,
      });
      expect(legado.run.stops.map((stop) => stop.deliveryId).sort()).toEqual(
        [f.deliveryId, segunda].sort(),
      );

      // Nada fora da loja: nada a identificar, nada legado — as atribuidas
      // sao a rota de agora, e nao ha reserva.
      await db.query(
        `UPDATE "DeliveryOrder" SET "status" = 'ASSIGNED' WHERE "id" = ANY($1)`,
        [[f.deliveryId, segunda]],
      );
      const naLoja = await links.readRun(run);
      expect(pick(naLoja.run)).toEqual({
        id: null,
        dispatchedAt: null,
        legacy: false,
      });
      expect(naLoja.run.stops).toHaveLength(2);
      expect(naLoja.reservation).toBeNull();
    },
  );

  ti(
    'V3-RUN01 no portal: duas saidas do mesmo entregador com a mesma hora nunca viram uma viagem; a proxima saida e reserva; o "Voltei" da tela fica na corrida dela e a vista passa para a outra',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const { links, portal } = buildPortal(prisma);
      const run = runOf(f);
      const saida = (
        await db.query<{ dispatchedAt: Date }>(
          `SELECT "dispatchedAt" FROM "DeliveryRun" WHERE "id" = $1`,
          [f.runId],
        )
      ).rows[0].dispatchedAt;
      // D1 (corrida `runId`) nao pede mais o codigo: o assunto e a corrida.
      await db.query(
        `UPDATE "DeliveryOrder" SET "deliveryCodeVerifiedAt" = CURRENT_TIMESTAMP WHERE "id" = $1`,
        [f.deliveryId],
      );
      // D2 na rua pela OUTRA corrida, com a MESMA hora de saida.
      const d2 = randomUUID();
      await prisma.deliveryOrder.create({
        data: {
          id: d2,
          tenantId: f.tenantId,
          branchId: f.branchId,
          code: `#D-${randomUUID().slice(0, 4)}`,
          customerName: 'Cliente Dois',
          addressLine: 'Rua Dois, 200',
          latitude: -23.53,
          longitude: -46.64,
          courierId: f.courierA,
          status: 'DISPATCHED',
          runId: f.otherRunId,
          dispatchedAt: saida,
          routeSeq: 1,
        },
      });
      // D3 ATRIBUIDA a A para a proxima saida, com a MENOR sequencia de todas:
      // ate o 3.4 ela virava a "proxima entrega" no meio da corrida.
      const d3 = randomUUID();
      const codigoD3 = `#D-${randomUUID().slice(0, 4)}`;
      await prisma.deliveryOrder.create({
        data: {
          id: d3,
          tenantId: f.tenantId,
          branchId: f.branchId,
          code: codigoD3,
          customerName: 'Cliente Reserva',
          phone: '11999990077',
          addressLine: 'Rua Reserva, 7',
          neighborhood: 'Vila Nova',
          latitude: -23.54,
          longitude: -46.65,
          items: [{ name: 'Pizza', qty: 2 }],
          courierId: f.courierA,
          status: 'ASSIGNED',
          routeSeq: 0,
        },
      });
      const paradaDe: Record<string, string> = {
        [f.runId]: f.deliveryId,
        [f.otherRunId]: d2,
      };
      const [primeira, segunda] = [f.runId, f.otherRunId].sort().reverse();

      const vista = await portal.read(run);
      expect(pick(vista.run)).toEqual({
        id: primeira,
        dispatchedAt: saida.toISOString(),
        legacy: false,
      });
      expect(vista.run.stops.map((stop) => stop.deliveryId)).toEqual([
        paradaDe[primeira],
      ]);
      expect(vista.run.remaining).toBe(1);
      // A reserva: so codigo, bairro e itens — nada do cliente.
      expect(vista.reservation).toEqual({
        stops: [
          {
            deliveryId: d3,
            code: codigoD3,
            neighborhood: 'Vila Nova',
            items: [{ name: 'Pizza', quantity: 2 }],
          },
        ],
      });
      const reserva = JSON.stringify(vista.reservation);
      for (const pii of ['Cliente Reserva', 'Rua Reserva', '11999990077']) {
        expect(reserva).not.toContain(pii);
      }

      // "Entreguei" e "Voltei" da saida NA TELA, com a corrida que ela diz.
      await links.reportDelivered(
        run,
        paradaDe[primeira],
        new Date(),
        {},
        { runId: primeira, attempt: 0 },
      );
      const volta = await portal.returned(
        run,
        `courier.v2.return.${primeira}.run.0.${randomUUID().replaceAll('-', '')}`,
        { runId: vista.run.id },
      );
      expect(volta.command).toEqual({
        outcome: 'applied',
        target: { deliveryId: null, runId: primeira, attempt: null },
      });
      // So a corrida da tela foi carimbada — a outra continua na rua.
      const carimbos = await db.query<{
        id: string;
        courierReportedReturnAt: Date | null;
      }>(
        `SELECT "id", "courierReportedReturnAt" FROM "DeliveryRun" WHERE "id" = ANY($1)`,
        [[primeira, segunda]],
      );
      expect(
        Object.fromEntries(
          carimbos.rows.map((row) => [
            row.id,
            row.courierReportedReturnAt !== null,
          ]),
        ),
      ).toEqual({ [primeira]: true, [segunda]: false });
      // A de cima voltou (AT_STORE); a ativa agora e a outra: a vista troca
      // de corrida inteira, sem levar nada da anterior.
      expect(pick(volta.run)).toEqual({
        id: segunda,
        dispatchedAt: saida.toISOString(),
        legacy: false,
      });
      expect(volta.run.stops.map((stop) => stop.deliveryId)).toEqual([
        paradaDe[segunda],
      ]);
      expect(volta.run).toMatchObject({
        canReturn: false,
        courierReportedReturnAt: null,
      });
      expect(volta.reservation?.stops.map((stop) => stop.deliveryId)).toEqual([
        d3,
      ]);
    },
  );

  // =======================================================================
  // Presenca: fora do retrato, no maximo uma escrita por minuto
  // =======================================================================

  ti(
    'abrir o portal grava lastSeenAt no maximo uma vez por minuto, nunca para tras, e sem subir a revisao',
    async () => {
      const f = await seedScope(prisma, tenantId);
      const { links } = buildPortal(prisma);
      const run = runOf(f);
      const visto = async () =>
        (
          await db.query<{ lastSeenAt: Date | null }>(
            `SELECT "lastSeenAt" FROM "CourierRunToken" WHERE "id" = $1`,
            [f.linkId],
          )
        ).rows[0].lastSeenAt?.toISOString() ?? null;
      const t0 = new Date('2026-09-27T20:00:00.000Z');
      const at = (seconds: number) => new Date(t0.getTime() + seconds * 1_000);

      const primeira = await links.readRun(run, t0);
      expect(await visto()).toBe(t0.toISOString());
      await links.readRun(run, at(30));
      expect(await visto()).toBe(t0.toISOString());
      await links.readRun(run, at(61));
      expect(await visto()).toBe(at(61).toISOString());
      // Um relogio mais velho nao apaga a presenca mais nova.
      await links.readRun(run, t0);
      expect(await visto()).toBe(at(61).toISOString());

      const ultima = await links.readRun(run, at(200));
      expect(ultima.sync.revision).toBe(primeira.sync.revision);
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
  /**
   * Ocorrencia ABERTA de A na parada D1 (com ciencia e instrucao, para que
   * cada carimbo mude sozinho) e uma RESOLVIDA de A na mesma parada.
   */
  incidentId: string;
  resolvedIncidentId: string;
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
  const incident = (
    extra: Partial<Prisma.DeliveryIncidentUncheckedCreateInput> &
      Pick<Prisma.DeliveryIncidentUncheckedCreateInput, 'kind' | 'status'>,
  ): Prisma.DeliveryIncidentUncheckedCreateInput => ({
    id: randomUUID(),
    tenantId,
    branchId,
    deliveryId,
    runId,
    attemptNo: 1,
    courierId: courierA,
    source: 'COURIER',
    reportedBy: `courier:${courierA}`,
    intentId: `gesto-${randomUUID()}`,
    severity: 'WARNING',
    ...extra,
  });
  const incidentOpen = await prisma.deliveryIncident.create({
    data: incident({
      kind: 'CUSTOMER_ABSENT',
      status: 'OPEN',
      seenAt: saida,
      seenBy: 'user:operador',
      instruction: 'Aguarde cinco minutos na portaria',
      instructionSeq: 1,
      instructionAt: saida,
      instructionBy: 'user:operador',
    }),
    select: { id: true },
  });
  const incidentResolved = await prisma.deliveryIncident.create({
    data: incident({
      kind: 'ACCESS_BLOCKED',
      status: 'RESOLVED',
      resolution: 'NO_ACTION',
      resolvedAt: saida,
      resolvedBy: 'user:operador',
    }),
    select: { id: true },
  });
  return {
    incidentId: incidentOpen.id,
    resolvedIncidentId: incidentResolved.id,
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
 * As colunas que os gatilhos de UPDATE de cada tabela observam, lidas do
 * catalogo (`pg_trigger.tgattr`) — e nao de uma copia da migration. Desde o
 * 5.5 uma tabela pode ter mais de um (`<Tabela>_courier_portal_update`, do
 * 3.1, e `<Tabela>_courier_portal_plan_update`, da revisao do plano): a lista
 * da tabela e a uniao, e todos chamam a funcao de revisao do portal.
 */
async function triggerColumns(
  client: Client,
): Promise<Record<string, string[]>> {
  const result = await client.query<{ table: string; columns: string[] }>(
    `SELECT c.relname AS "table",
            array(
              SELECT DISTINCT a.attname::text
                FROM pg_trigger t
                CROSS JOIN LATERAL unnest(t.tgattr::int2[]) AS k(attnum)
                JOIN pg_attribute a
                  ON a.attrelid = t.tgrelid AND a.attnum = k.attnum
               WHERE t.tgrelid = c.oid
                 AND t.tgname LIKE '%\\_courier\\_portal\\_%update'
               ORDER BY 1
            ) AS columns
       FROM pg_class c
      WHERE c.relnamespace = to_regnamespace(current_schema())::oid
        AND EXISTS (
          SELECT 1 FROM pg_trigger t
           WHERE t.tgrelid = c.oid
             AND t.tgname LIKE '%\\_courier\\_portal\\_%update'
        )`,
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

/** O contexto que o guard entregaria para o link do entregador A. */
function runOf(f: Fixture): CourierRunContext {
  return {
    linkId: f.linkId,
    tenantId: f.tenantId,
    branchId: f.branchId,
    courierId: f.courierA,
  };
}

function stopOf(view: CourierPortalView, deliveryId: string) {
  const stop = view.run.stops.find((item) => item.deliveryId === deliveryId);
  if (!stop) throw new Error(`parada ${deliveryId} fora da vista`);
  return stop;
}

function pick(run: CourierPortalView['run']) {
  return { id: run.id, dispatchedAt: run.dispatchedAt, legacy: run.legacy };
}

/**
 * O portal inteiro sobre o banco de verdade: servico, kernel de idempotencia e
 * controller — os mesmos objetos que o Nest monta, sem os guards (o token nao
 * e o assunto daqui).
 */
function buildPortal(prisma: PrismaService) {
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
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? ''),
    audit,
    realtime,
    delivery,
  );
  const idempotency = new IdempotencyService(prisma);
  const portal = new CourierLinkPublicController(links, idempotency);
  return { links, portal, idempotency };
}

type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

type Gate = {
  reached: Promise<void>;
  arrive: () => void;
  released: Promise<void>;
  release: () => void;
};

function openGate(): Gate {
  let arrive = () => undefined as void;
  let release = () => undefined as void;
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { reached, arrive, released, release };
}

/**
 * O MESMO PrismaService, com um porteiro nas consultas de ticket e conta da
 * transacao do retrato: elas avisam que chegaram e so seguem quando o teste
 * soltar. Todo o resto passa direto para o servico de verdade.
 */
function gatedPrisma(prisma: PrismaService, gate: Gate): PrismaService {
  const gated = <T extends object>(delegate: T): T =>
    new Proxy(delegate, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop);
        if (prop !== 'findMany' || typeof value !== 'function') return value;
        return async (...args: unknown[]) => {
          gate.arrive();
          await gate.released;
          return (value as (...inner: unknown[]) => unknown).apply(
            target,
            args,
          );
        };
      },
    });
  return new Proxy(prisma, {
    get(target, prop) {
      if (prop !== '$transaction') {
        const value: unknown = Reflect.get(target, prop);
        return value;
      }
      return (
        operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: TransactionOptions,
      ) =>
        target.$transaction(
          (tx) =>
            operation(
              new Proxy(tx, {
                get(inner, name) {
                  const value: unknown = Reflect.get(inner, name);
                  return name === 'publicOrderTicket' || name === 'bill'
                    ? gated(value as object)
                    : value;
                },
              }),
            ),
          options,
        );
    },
  });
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
