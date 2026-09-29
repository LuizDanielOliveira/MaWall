import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import type { AuditLogService } from '../audit/audit.service';
import type { BillsService } from '../bills/bills.service';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DeliveryRunReceiptService } from './delivery-run-receipt.service';
import type { RunHistoryQueryDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

jest.setTimeout(300_000);

/**
 * V2-P30 — O HISTORICO DE CORRIDAS EM CARGA, contra o Postgres de verdade
 * (Entregas V3 6.2).
 *
 * O historico e lido pela doca e pelo caixa, e a loja acumula corridas todo
 * dia: o que nao pode acontecer e a leitura crescer com a loja (uma consulta
 * por corrida, por revisao ou por entregador). A mesma filial e semeada em
 * dois tamanhos — 10 e 10.000 corridas fechadas, cada uma com parada e
 * revisao do recibo, algumas pendentes — e cada leitura do historico conta os
 * STATEMENTS SQL no driver (`pg.Client#query`, a tecnica de
 * `delivery-snapshot-load.integration.spec.ts`). A contagem tem de ser a
 * MESMA nos dois tamanhos, para todo filtro, e o numero de SELECTs fica no
 * teto do projeto (5). O mapa (`map-snapshot`) tambem nao pode crescer com as
 * corridas fechadas: elas nao sao dele.
 */

const SIZES = [10, 10_000] as const;
const NOW = new Date();

type Semeada = {
  branchId: string;
  courierId: string;
  cashRegisterId: string;
  size: number;
};

type Medida = {
  count: number;
  selects: number;
  medianMs: number;
  statements: string[];
};

describe('P30: historico de corridas em carga (integracao)', () => {
  let prisma: PrismaService;
  let client: Client;
  let tenantId: string;
  const branches = new Map<number, Semeada>();
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  let queries: jest.SpyInstance;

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
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    client = new Client({ connectionString: pgUrl.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Delivery run history load tenant',
        slug: `delivery-run-history-load-${randomUUID()}`,
      },
    });
    await harness.runInTenant(tenantId, async () => {
      for (const size of SIZES) {
        branches.set(size, await seedBranch(prisma, client, tenantId, size));
      }
    });
    /*
     * ESTATISTICA, como em producao. A carga acabou de entrar em lote: sem
     * ANALYZE o planejador acha que as tabelas tem uma linha e escolhe planos
     * que nenhuma loja real teria (medido: a busca pela parada levou 70 s com
     * a estatistica vazia). O autovacuum faria o mesmo, mais tarde.
     */
    await client.query(
      `ANALYZE "DeliveryRun", "DeliveryOrder", "DeliveryRunReceiptRevision"`,
    );
    // Cada statement que o Prisma manda ao banco passa por aqui (o pool do
    // adaptador cria `pg.Client`); o spy chama o original.
    queries = jest.spyOn(Client.prototype, 'query');
  });

  afterAll(async () => {
    queries?.mockRestore();
    if (tenantId) {
      await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
      await client.query(`DELETE FROM "DeliveryOrder" WHERE "tenantId" = $1`, [
        tenantId,
      ]);
      await client.query(`DELETE FROM "DeliveryRun" WHERE "tenantId" = $1`, [
        tenantId,
      ]);
      await harness.runInTenant(tenantId, async () => {
        await prisma.cashRegister.deleteMany({ where: { tenantId } });
        await prisma.courier.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    if (client) await client.end();
    if (prisma) await prisma.onModuleDestroy();
  });

  async function medir(run: () => Promise<unknown>): Promise<Medida> {
    // Aquecimento: conexoes do pool e planos preparados nao entram na conta.
    await run();
    queries.mockClear();
    await run();
    const statements = queries.mock.calls.map(([arg]) => sqlText(arg));
    const tempos: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const started = performance.now();
      await run();
      tempos.push(performance.now() - started);
    }
    tempos.sort((a, b) => a - b);
    return {
      count: statements.length,
      selects: statements.filter((sql) => /^\s*SELECT\b/i.test(sql)).length,
      medianMs: Math.round(tempos[2] * 10) / 10,
      statements,
    };
  }

  ti(
    'list() emite o MESMO numero de statements com 10 e com 10.000 corridas, em todo filtro, e no maximo 5 SELECTs',
    async () => {
      const receipts = buildReceipts(prisma);
      // A primeira pagina de 5 nos dois tamanhos: ha segunda pagina nos dois.
      const primeiraPagina = new Map<number, string>();
      for (const size of SIZES) {
        const semeada = branches.get(size)!;
        const pagina = await receipts.list(tenantId, semeada.branchId, {
          limit: 5,
        });
        expect(pagina.items).toHaveLength(5);
        expect(pagina.hasMore).toBe(true);
        expect(pagina.nextCursor).toEqual(expect.any(String));
        primeiraPagina.set(size, pagina.nextCursor ?? '');
        const padrao = await receipts.list(tenantId, semeada.branchId, {});
        expect(padrao.items).toHaveLength(size === 10 ? 10 : 30);
        expect(padrao.pendingCount).toBe(size === 10 ? 1 : 11);
      }
      const dia = (offsetDays: number) =>
        new Date(NOW.getTime() + offsetDays * 24 * 60 * 60 * 1_000)
          .toISOString()
          .slice(0, 10);
      const leituras: Record<
        string,
        (semeada: Semeada) => RunHistoryQueryDto & { cashRegisterId?: string }
      > = {
        padrao: () => ({}),
        pendentes: () => ({ state: 'PENDING' }),
        'fechadas, 100 por pagina': () => ({ state: 'CLOSED', limit: 100 }),
        'entregador + periodo + codigo da parada': (semeada) => ({
          courierId: semeada.courierId,
          from: dia(-30),
          to: dia(1),
          q: '#L-5',
        }),
        'codigo de seis (corrida/recibo)': () => ({ q: 'ABC123' }),
        'caixa (financeiro)': (semeada) => ({
          cashRegisterId: semeada.cashRegisterId,
          state: 'CLOSED',
        }),
      };
      const linhas: string[] = [];
      const medidas = new Map<string, Map<number, Medida>>();
      for (const [nome, query] of Object.entries(leituras)) {
        const porTamanho = new Map<number, Medida>();
        for (const size of SIZES) {
          const semeada = branches.get(size)!;
          porTamanho.set(
            size,
            await medir(() =>
              receipts.list(tenantId, semeada.branchId, query(semeada)),
            ),
          );
        }
        medidas.set(nome, porTamanho);
      }
      // A segunda pagina (cursor da primeira): o keyset nao muda a conta.
      const paginaDois = new Map<number, Medida>();
      for (const size of SIZES) {
        const semeada = branches.get(size)!;
        const cursor = primeiraPagina.get(size) ?? '';
        paginaDois.set(
          size,
          await medir(() =>
            receipts.list(tenantId, semeada.branchId, { limit: 5, cursor }),
          ),
        );
      }
      medidas.set('pagina seguinte (cursor)', paginaDois);

      for (const [nome, porTamanho] of medidas) {
        const pequeno = porTamanho.get(SIZES[0])!;
        const grande = porTamanho.get(SIZES[1])!;
        linhas.push(
          `${nome}: N=${SIZES[0]} -> ${pequeno.count} statements (${pequeno.selects} SELECT), mediana ${pequeno.medianMs} ms; ` +
            `N=${SIZES[1]} -> ${grande.count} statements (${grande.selects} SELECT), mediana ${grande.medianMs} ms`,
        );
        if (process.env.P30_STATEMENTS === '1') {
          linhas.push(
            ...grande.statements.map(
              (sql, i) => `  ${nome} #${i + 1}: ${sql.slice(0, 160)}`,
            ),
          );
        }
        if (grande.count !== pequeno.count) {
          throw new Error(
            `${nome}: ${pequeno.count} statements com N=${SIZES[0]} e ${grande.count} com N=${SIZES[1]}\n` +
              `N=${SIZES[0]}:\n${pequeno.statements.join('\n')}\n` +
              `N=${SIZES[1]}:\n${grande.statements.join('\n')}`,
          );
        }
        expect(grande.count).toBe(pequeno.count);
        expect(grande.selects).toBe(pequeno.selects);
        // O teto do projeto: 5 — a filial (fuso e selo), a pagina, o
        // entregador, as paradas e as revisoes. Nada mais, em filtro nenhum.
        expect(grande.selects).toBeLessThanOrEqual(5);
        expect(grande.count).toBe(grande.selects);
      }
      process.stdout.write(`\n[P30] ${linhas.join('\n[P30] ')}\n`);
    },
  );

  ti(
    'o mapa nao cresce com as corridas fechadas: map-snapshot emite o mesmo numero de statements nos dois tamanhos',
    async () => {
      const delivery = buildDelivery(prisma);
      const porTamanho = new Map<number, Medida>();
      for (const size of SIZES) {
        const semeada = branches.get(size)!;
        porTamanho.set(
          size,
          await medir(() =>
            delivery.mapSnapshot(tenantId, semeada.branchId, false),
          ),
        );
      }
      const pequeno = porTamanho.get(SIZES[0])!;
      const grande = porTamanho.get(SIZES[1])!;
      process.stdout.write(
        `\n[P30] map-snapshot: N=${SIZES[0]} -> ${pequeno.count} statements, mediana ${pequeno.medianMs} ms; N=${SIZES[1]} -> ${grande.count} statements, mediana ${grande.medianMs} ms\n`,
      );
      expect(grande.count).toBe(pequeno.count);
    },
  );
});

function sqlText(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object' && 'text' in arg) {
    const text = arg.text;
    return typeof text === 'string' ? text : '';
  }
  return '';
}

function buildReceipts(prisma: PrismaService) {
  return new DeliveryRunReceiptService(
    prisma,
    buildDelivery(prisma),
    new OpaqueCursorCodec({
      getOrThrow: () => 'segredo-do-cursor-da-carga-do-historico',
    } as unknown as ConfigService),
  );
}

function buildDelivery(prisma: PrismaService) {
  return new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService,
    {} as unknown as BillsService,
  );
}

/**
 * Uma filial com `size` corridas recolhidas, uma por minuto para tras: cada
 * uma com UMA parada entregue e UMA revisao COLLECT do recibo. A terceira e
 * uma em cada mil ficaram PENDENTES (caixa fechado): parada sem acerto,
 * revisao PENDING. As
 * outras fecharam, com o pagamento no caixa da filial. Semeadura em SQL de
 * conjunto (`generate_series`), para os 10.000 nao dominarem o tempo do spec.
 */
async function seedBranch(
  prisma: PrismaService,
  client: Client,
  tenantId: string,
  size: number,
): Promise<Semeada> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: `Filial ${size}`,
      slug: `run-history-load-${size}-${randomUUID()}`,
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
      name: `Entregador ${size}`,
      status: 'AVAILABLE',
      isActive: true,
    },
  });
  const cashRegisterId = randomUUID();
  await prisma.cashRegister.create({
    data: {
      id: cashRegisterId,
      tenantId,
      branchId,
      name: 'Caixa da carga',
      status: 'OPEN',
      openedAt: new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1_000),
      openedBy: 'carga',
    },
  });
  const prefix = `p30-${size}-${branchId.slice(0, 8)}`;
  const params = [
    tenantId,
    branchId,
    prefix,
    courierId,
    NOW.toISOString(),
    size,
  ];
  // A saida: g minutos antes de agora; volta e recolhimento 30 min depois.
  const saida = `(($5::timestamptz AT TIME ZONE 'UTC') - make_interval(mins => g))`;
  // Pendentes: a 3a e uma a cada mil — ha corrida aberta no mapa nos dois
  // tamanhos (1 e 11), para o mapa ler as mesmas fontes.
  const pendente = `(g = 3 OR g % 1000 = 0)`;
  await client.query(
    `INSERT INTO "DeliveryRun" (
       "id", "tenantId", "branchId", "courierId", "version", "dispatchedAt",
       "dispatchedBy", "changeFundCents", "returnedAt", "returnedBy",
       "returnSource", "collectedAt", "collectedBy", "collectedCashCents",
       "collectionReceiptId", "settlementPendingReason", "closedAt",
       "receiptSeq", "createdAt", "updatedAt")
     SELECT $3 || '-r-' || g, $1, $2, $4, 1, ${saida},
       'operador-carga', 3000, ${saida} + interval '30 minutes', 'operador-carga',
       'COLLECT', ${saida} + interval '30 minutes', 'operador-carga', 10000,
       $3 || '-v-' || g,
       CASE WHEN ${pendente} THEN 'CASH_REGISTER_CLOSED' END,
       CASE WHEN ${pendente} THEN NULL ELSE ${saida} + interval '30 minutes' END,
       1, now(), now()
     FROM generate_series(1, $6::int) AS g`,
    params,
  );
  await client.query(
    `INSERT INTO "DeliveryOrder" (
       "id", "tenantId", "branchId", "code", "customerName", "addressLine",
       "latitude", "longitude", "totalCents", "status", "courierId", "runId",
       "routeSeq", "distanceMeters", "dispatchedAt", "deliveredAt",
       "returnedAt", "settledAt", "paymentStatus", "paymentMethod",
       "amountReceivedCents", "createdAt", "updatedAt")
     SELECT $3 || '-s-' || g, $1, $2, '#L-' || g, 'Cliente da carga',
       'Rua da carga, ' || g, -23.55, -46.63, 7000,
       'DELIVERED'::"DeliveryStatus", $4, $3 || '-r-' || g, 1, 2000,
       ${saida}, ${saida} + interval '20 minutes',
       ${saida} + interval '30 minutes',
       CASE WHEN ${pendente} THEN NULL ELSE ${saida} + interval '30 minutes' END,
       CASE WHEN ${pendente} THEN 'PENDING' ELSE 'PAID_AT_DOOR' END,
       'CASH'::"PaymentMethod",
       CASE WHEN ${pendente} THEN NULL ELSE 7000 END,
       now(), now()
     FROM generate_series(1, $6::int) AS g`,
    params,
  );
  // Sem o entregador: cada parametro do comando tem de ser usado.
  const saidaRev = `(($4::timestamptz AT TIME ZONE 'UTC') - make_interval(mins => g))`;
  await client.query(
    `INSERT INTO "DeliveryRunReceiptRevision" (
       "id", "tenantId", "branchId", "runId", "seq", "kind", "supersedesId",
       "commandId", "actorId", "createdAt", "settlement",
       "settlementPendingReason", "expectedCashCents", "countKind",
       "countedCashCents", "differenceCents", "countReason", "cashSalesCents",
       "changeFundCents", "prepaidCents", "electronicCents",
       "notReceivedCents", "cashRegisterIds", "body")
     SELECT $3 || '-v-' || g, $1, $2, $3 || '-r-' || g, 1, 'COLLECT', NULL,
       $3 || '-v-' || g, 'operador-carga', ${saidaRev} + interval '30 minutes',
       CASE WHEN ${pendente} THEN 'PENDING' ELSE 'SETTLED' END,
       CASE WHEN ${pendente} THEN 'CASH_REGISTER_CLOSED' END,
       10000, 'CONFIRMED_EXPECTED', 10000, 0, NULL, 7000, 3000, 0, 0, 0,
       CASE WHEN ${pendente} THEN ARRAY[]::text[] ELSE ARRAY[$6::text] END,
       jsonb_build_object(
         'schema', 2,
         'collectedAt', to_char(${saidaRev} + interval '30 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'returnedAt', to_char(${saidaRev} + interval '30 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'summaryVersion', md5(g::text),
         'alreadySettledCents', 0,
         'electronic', '[]'::jsonb,
         'notReceived', '[]'::jsonb,
         'stops', jsonb_build_array(jsonb_build_object(
           'deliveryId', $3 || '-s-' || g,
           'code', '#L-' || g,
           'kind', 'CASH',
           'remainingCents', 7000,
           'parts', jsonb_build_array(jsonb_build_object(
             'method', 'CASH', 'amountCents', 7000,
             'tenderedCents', 7000, 'changeCents', 0)),
           'declared', false,
           'declaredTenderedCents', NULL,
           'settled', NOT ${pendente},
           'paymentStatus', CASE WHEN ${pendente} THEN 'PENDING' ELSE 'PAID_AT_DOOR' END,
           'receivedCents', CASE WHEN ${pendente} THEN NULL ELSE 7000 END,
           'changeCents', 0,
           'paymentIds', '[]'::jsonb,
           'cashRegisterId', CASE WHEN ${pendente} THEN NULL ELSE $6::text END,
           'declaration', NULL)),
         'stopsChanged', '[]'::jsonb,
         'resolvedPendingReason', NULL,
         'closedByStopId', NULL,
         'legacyMaterialized', false,
         'supersedesLegacyReceiptId', NULL)
     FROM generate_series(1, $5::int) AS g`,
    [tenantId, branchId, prefix, NOW.toISOString(), size, cashRegisterId],
  );
  return { branchId, courierId, cashRegisterId, size };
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
