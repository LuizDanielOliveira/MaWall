/**
 * CONCILIACAO D+1 DO MERCADO PAGO — prova LOCAL ponta a ponta em PostgreSQL.
 *
 * Roda as classes de producao (`PaymentSettlementService`, parser, casador,
 * `PrismaService` com o guard de tenant em `enforce`) contra um banco
 * descartavel criado AQUI, com as migrations do repositorio aplicadas por
 * `prisma migrate deploy`. Nao fala com o Mercado Pago, com a Railway nem com
 * banco de producao; os relatorios sao fixtures SINTETICAS do repositorio
 * (setembro: transcricao sanitizada de 25/09; outubro: divergencias
 * injetadas), sem nome, e-mail ou documento de ninguem.
 *
 * O que ela prova, e grava em `--report`:
 *   A. setembro (casa com a leitura manual): importa, REIMPORTA o mesmo texto
 *      (`duplicate: true`, nenhuma linha/trilha nova) e cada dia le
 *      "sem divergencia" pela mesma regra da tela (`toneDe` do painel);
 *   B. outubro (divergencias injetadas): pagamento ausente do relatorio,
 *      valor bruto diferente, taxa diferente, estorno com valor diferente,
 *      estorno sem intencao, liberacao sem cobranca e um chargeback (linha
 *      ignorada) — cada um acusado no seu dia —, um dia limpo com pagamento
 *      e estorno casados, e um cartao com recebimento em 30 dias que NAO pode
 *      virar "cobranca sem liberacao" (`settlementDate` = money_release_date).
 *
 * Por que montado a mao e nao pelo container do Nest: `tsx` usa esbuild, que
 * nao emite `emitDecoratorMetadata` (mesma razao de `prova-mail-001.ts`).
 * NODE_ENV=development de proposito: o guard de teste do PrismaService exige
 * banco `mawall_test_*`, e este roda no prefixo que o operador escolher num
 * servidor local; a protecao aqui e o loopback + o nome criado pela propria
 * prova, apagado no fim.
 *
 * Uso (de services/api):
 *   npx tsx scripts/prova-conciliacao-d1-local.ts \
 *     --admin-url postgresql://postgres@127.0.0.1:5432/postgres \
 *     --database-prefix rec --report <arquivo-novo.json>
 *
 * Arquivo de prova operada, fora de src/: nao entra no build nem no gate.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import type { JwtPayload } from '../src/auth/auth.types';
import type { PrismaService } from '../src/database/prisma.service';
import { sha256Hex } from '../src/payments/settlement/mercadopago-released-money.parser';
import { PaymentSettlementService } from '../src/payments/settlement/payment-settlement.service';
import type { SettlementDaySummary } from '../src/payments/settlement/settlement-matcher';
import { TenantIntegrationHarness } from '../src/testing/tenant-integration-harness';

const API = resolve(__dirname, '..');
const FIXTURES = join(API, 'test/fixtures/providers/mercadopago');
const SEPTEMBER = join(FIXTURES, 'released-money-2026-09.csv');
const OCTOBER = join(FIXTURES, 'released-money-2026-10-divergencias.csv');

type Verdict = 'SEM_DIVERGENCIA' | 'DIVERGENCIA' | 'ATENCAO';

/** A MESMA regra do painel (`SettlementReconciliationPanel.tsx`, `toneDe`). */
export function verdictOf(day: SettlementDaySummary): Verdict {
  if (
    day.unmatchedNoCharge > 0 ||
    day.chargesWithoutRelease > 0 ||
    day.amountMismatch > 0 ||
    day.refundMismatch > 0 ||
    day.refundWithoutIntent > 0
  )
    return 'DIVERGENCIA';
  if (day.ignored > 0) return 'ATENCAO';
  return 'SEM_DIVERGENCIA';
}

function argument(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

const hash = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

async function main(): Promise<void> {
  const adminUrl = argument('--admin-url');
  const prefix = argument('--database-prefix');
  const reportPath = argument('--report');
  if (!adminUrl || !prefix || !reportPath)
    throw new Error(
      'uso: --admin-url <postgresql://...@127.0.0.1:porta/postgres> --database-prefix <prefixo> --report <arquivo>',
    );
  const admin = new URL(adminUrl);
  if (
    admin.protocol !== 'postgresql:' ||
    admin.hostname !== '127.0.0.1' ||
    admin.search ||
    !/^[a-z][a-z0-9]{0,15}$/u.test(prefix)
  )
    throw new Error('LOCAL_LOOPBACK_SERVER_AND_PREFIX_REQUIRED');
  const report: Record<string, unknown> = {
    schemaVersion: 1,
    scope: 'LOCAL_POSTGRES_SETTLEMENT_RECONCILIATION_PROOF',
    label:
      'LOCAL — banco descartavel num PostgreSQL de desenvolvimento; fixtures sinteticas; nenhuma chamada ao Mercado Pago, a Railway ou a producao.',
    startedAt: new Date().toISOString(),
    providerRequests: 0,
    productionRead: false,
    payerPersonalDataRecorded: false,
    fixtures: {
      september: {
        path: 'services/api/test/fixtures/providers/mercadopago/released-money-2026-09.csv',
        sha256: hash(readFileSync(SEPTEMBER)),
      },
      october: {
        path: 'services/api/test/fixtures/providers/mercadopago/released-money-2026-10-divergencias.csv',
        sha256: hash(readFileSync(OCTOBER)),
      },
    },
  };
  const database = `${prefix}_settle_${randomBytes(16).toString('hex')}`;
  const databaseUrl = new URL(admin.href);
  databaseUrl.pathname = `/${database}`;
  const adminClient = new Client({ connectionString: admin.href });
  await adminClient.connect();
  let created = false;
  let prisma: PrismaService | null = null;
  const scratch = mkdtempSync(join(tmpdir(), 'mawall-settlement-proof-'));
  try {
    await adminClient.query(`CREATE DATABASE "${database}"`);
    created = true;
    report.database = {
      name: database,
      server: (await adminClient.query<{ v: string }>('SHOW server_version'))
        .rows[0].v,
    };

    // Migrations do repositorio, pelo mesmo binario do deploy.
    const config = join(scratch, 'prisma.config.mjs');
    writeFileSync(
      config,
      `export default {schema:${JSON.stringify(join(API, 'prisma/schema.prisma'))},migrations:{path:${JSON.stringify(join(API, 'prisma/migrations'))}},datasource:{url:process.env.DATABASE_URL}};\n`,
    );
    const migrateStarted = Date.now();
    const migrated = spawnSync(
      process.execPath,
      [
        require.resolve('prisma/build/index.js'),
        'migrate',
        'deploy',
        '--config',
        config,
      ],
      {
        env: {
          PATH: process.env.PATH,
          DATABASE_URL: databaseUrl.href,
          CHECKPOINT_DISABLE: '1',
          PRISMA_HIDE_UPDATE_MESSAGE: 'true',
        },
        encoding: 'utf8',
        timeout: 300_000,
      },
    );
    if (migrated.status !== 0) throw new Error('MIGRATE_DEPLOY_FAILED');
    const ledger = new Client({ connectionString: databaseUrl.href });
    await ledger.connect();
    const migrations = (
      await ledger.query<{ migration_name: string }>(
        'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
      )
    ).rows;
    await ledger.end();
    report.migrations = {
      count: migrations.length,
      head: migrations.at(-1)?.migration_name,
      seconds: Math.round((Date.now() - migrateStarted) / 10) / 100,
    };

    const harness = new TenantIntegrationHarness();
    prisma = harness.createPrisma(
      new ConfigService({
        DATABASE_URL: databaseUrl.href,
        DATABASE_POOL_SIZE: 4,
        NODE_ENV: 'development',
        TENANT_GUARD_MODE: 'enforce',
      }),
    );
    await prisma.onModuleInit();
    const db = prisma;
    const service = new PaymentSettlementService(db);

    const seedTenant = async (label: string) => {
      const tenantId = randomUUID();
      await harness.createTenant(db, {
        data: {
          id: tenantId,
          name: `Prova D+1 ${label}`,
          slug: `prova-d1-${tenantId}`,
        },
      });
      const branch = await harness.runInTenant(tenantId, () =>
        db.branch.create({
          data: { tenantId, name: `Filial ${label}`, slug: randomUUID() },
        }),
      );
      const user: JwtPayload = {
        sub: `operador-${label}`,
        tenantId,
        branchId: branch.id,
        email: `operador-${label}@example.test`,
      };
      return { tenantId, branchId: branch.id, user };
    };

    type ChargeSeed = {
      sourceId: string;
      rail: 'CARD' | 'PIX';
      amountCents: number;
      paidAt: string;
      feeCents?: number | null;
      settlementDate?: string | null;
      refund?: {
        amountCents: number;
        providerRefundedCents: number;
        at: string;
      };
    };
    const seedCharge = (tenantId: string, branchId: string, seed: ChargeSeed) =>
      harness.runInTenant(tenantId, async () => {
        const ticket = await db.publicOrderTicket.create({
          data: {
            tenantId,
            branchId,
            clientRequestId: randomUUID(),
            trackingTokenHash: randomUUID(),
            channel: 'TAKEAWAY',
            customerName: 'Fixture',
            customerPhone: '11999990000',
            paymentIntent: seed.rail === 'PIX' ? 'PIX_ONLINE' : 'CARD_ONLINE',
            itemsSnapshot: [],
            subtotalCents: seed.amountCents,
            totalCents: seed.amountCents,
            menuEtag: 'fixture',
            expiresAt: new Date(),
            sourceIpHash: 'fixture',
          },
        });
        const charge = await db.paymentCharge.create({
          data: {
            tenantId,
            branchId,
            publicOrderTicketId: ticket.id,
            provider: 'mercadopago',
            providerChargeId: seed.sourceId,
            environment: 'production',
            rail: seed.rail,
            amountCents: seed.amountCents,
            feeCents: seed.feeCents ?? null,
            status: 'SETTLED',
            createdBy: 'fixture',
            paidAt: new Date(seed.paidAt),
            settledAt: new Date(seed.paidAt),
            settlementDate: seed.settlementDate
              ? new Date(seed.settlementDate)
              : null,
          },
        });
        if (seed.refund) {
          await db.refundIntent.create({
            data: {
              tenantId,
              branchId,
              paymentChargeId: charge.id,
              publicOrderTicketId: ticket.id,
              commandId: randomUUID(),
              reason: 'Estorno da cobranca de prova',
              amountCents: seed.refund.amountCents,
              provider: 'mercadopago',
              providerChargeId: seed.sourceId,
              status: 'SUCCEEDED',
              outcome: 'REFUNDED',
              providerRefundedCents: seed.refund.providerRefundedCents,
              providerConfirmedAt: new Date(seed.refund.at),
              completedAt: new Date(seed.refund.at),
              createdBy: 'fixture',
            },
          });
        }
        return charge;
      });

    const counts = (tenantId: string) =>
      harness.runInTenant(tenantId, async () => ({
        imports: await db.paymentSettlementImport.count({
          where: { tenantId },
        }),
        entries: await db.paymentSettlementEntry.count({ where: { tenantId } }),
        auditTrails: await db.auditLog.count({
          where: { tenantId, action: 'payment.settlement.imported' },
        }),
      }));

    const daysTable = (days: SettlementDaySummary[]) =>
      days.map((day) => ({ ...day, verdict: verdictOf(day) }));

    // A. SETEMBRO — casa com a leitura manual; reimportar e idempotente.
    const september = await seedTenant('setembro');
    for (const [sourceId, rail, paidAt] of [
      ['180264030918', 'CARD', '2026-09-22T02:02:28.000Z'],
      ['180561088968', 'CARD', '2026-09-23T22:15:43.000Z'],
      ['180817615060', 'PIX', '2026-09-25T14:32:40.000Z'],
    ] as const)
      await seedCharge(september.tenantId, september.branchId, {
        sourceId,
        rail,
        amountCents: 100,
        paidAt,
        refund: { amountCents: 100, providerRefundedCents: 100, at: paidAt },
      });
    const septemberText = readFileSync(SEPTEMBER, 'utf8');
    const dto = (csvText: string, fileName: string) => ({
      csvText,
      fileName,
      reason: 'Prova local da conciliacao D+1',
      expectedSha256: sha256Hex(csvText),
    });
    let at = Date.now();
    const first = await harness.runInTenant(september.tenantId, () =>
      service.import(
        september.user,
        dto(septemberText, 'released-money-2026-09.csv'),
      ),
    );
    const firstSeconds = (Date.now() - at) / 1000;
    const afterFirst = await counts(september.tenantId);
    at = Date.now();
    const second = await harness.runInTenant(september.tenantId, () =>
      service.import(
        september.user,
        dto(septemberText, 'released-money-2026-09.csv'),
      ),
    );
    const secondSeconds = (Date.now() - at) / 1000;
    const afterSecond = await counts(september.tenantId);
    const septemberDays = await harness.runInTenant(september.tenantId, () =>
      service.listDays(september.user, {
        from: '2026-09-01',
        to: '2026-09-30',
      }),
    );
    const septemberTable = daysTable(septemberDays.days);
    const septemberResult = {
      import: {
        duplicate: first.duplicate,
        importId: first.id,
        fileSha256: first.fileSha256,
        rowCount: first.rowCount,
        ledgerRowCount: first.ledgerRowCount,
        byStatus: first.byStatus,
        openingBalanceCents: first.openingBalanceCents,
        closingBalanceCents: first.closingBalanceCents,
        balanceConsistent: first.balanceConsistent,
        chargesWithoutRelease: first.chargesWithoutRelease,
        warnings: first.warnings,
        seconds: firstSeconds,
      },
      reimport: {
        duplicate: second.duplicate,
        sameImportId: second.id === first.id,
        countsBefore: afterFirst,
        countsAfter: afterSecond,
        nothingWritten:
          JSON.stringify(afterFirst) === JSON.stringify(afterSecond),
        seconds: secondSeconds,
      },
      days: septemberTable,
      everyDaySemDivergencia:
        septemberTable.length > 0 &&
        septemberTable.every((day) => day.verdict === 'SEM_DIVERGENCIA'),
    };
    report.september = septemberResult;

    // B. OUTUBRO — divergencias injetadas, cada uma no seu dia.
    const october = await seedTenant('outubro');
    const octoberCharges: ChargeSeed[] = [
      // 01/10: dia limpo — dois pagamentos e um pagamento estornado, casados.
      {
        sourceId: '910000000001',
        rail: 'PIX',
        amountCents: 5000,
        feeCents: 50,
        paidAt: '2026-10-01T15:00:00.000Z',
      },
      {
        sourceId: '910000000002',
        rail: 'CARD',
        amountCents: 8000,
        paidAt: '2026-10-01T18:00:00.000Z',
        settlementDate: '2026-10-01T18:00:00.000Z',
      },
      {
        sourceId: '910000000006',
        rail: 'PIX',
        amountCents: 1500,
        feeCents: 15,
        paidAt: '2026-10-01T19:00:00.000Z',
        refund: {
          amountCents: 1500,
          providerRefundedCents: 1500,
          at: '2026-10-01T20:00:00.000Z',
        },
      },
      // 02/10: pagamento AUSENTE do relatorio + bruto divergente.
      {
        sourceId: '910000000003',
        rail: 'PIX',
        amountCents: 3000,
        paidAt: '2026-10-02T16:00:00.000Z',
      },
      {
        sourceId: '910000000004',
        rail: 'CARD',
        amountCents: 4500,
        paidAt: '2026-10-02T16:00:00.000Z',
      },
      // 03/10: taxa conhecida e diferente da do relatorio.
      {
        sourceId: '910000000005',
        rail: 'PIX',
        amountCents: 2000,
        feeCents: 20,
        paidAt: '2026-10-03T12:00:00.000Z',
      },
      // 04/10: estorno com valor diferente da intencao e estorno sem intencao.
      {
        sourceId: '910000000007',
        rail: 'CARD',
        amountCents: 6000,
        paidAt: '2026-10-04T12:00:00.000Z',
        refund: {
          amountCents: 3000,
          providerRefundedCents: 3000,
          at: '2026-10-04T13:00:00.000Z',
        },
      },
      {
        sourceId: '910000000008',
        rail: 'PIX',
        amountCents: 1000,
        paidAt: '2026-10-04T15:00:00.000Z',
      },
      // 04/10: cartao com recebimento em 30 dias — fora do relatorio POR DIREITO.
      {
        sourceId: '910000000010',
        rail: 'CARD',
        amountCents: 7000,
        paidAt: '2026-10-04T20:00:00.000Z',
        settlementDate: '2026-11-03T20:00:00.000Z',
      },
    ];
    for (const seed of octoberCharges)
      await seedCharge(october.tenantId, october.branchId, seed);
    const octoberText = readFileSync(OCTOBER, 'utf8');
    const octoberReceipt = await harness.runInTenant(october.tenantId, () =>
      service.import(
        october.user,
        dto(octoberText, 'released-money-2026-10-divergencias.csv'),
      ),
    );
    const octoberDetail = await harness.runInTenant(october.tenantId, () =>
      service.getImport(october.user, octoberReceipt.id, {
        page: 1,
        limit: 100,
      }),
    );
    const octoberDays = await harness.runInTenant(october.tenantId, () =>
      service.listDays(october.user, { from: '2026-10-01', to: '2026-10-31' }),
    );
    const octoberTable = daysTable(octoberDays.days);
    const expected: Record<string, Verdict> = {
      '2026-10-01': 'SEM_DIVERGENCIA',
      '2026-10-02': 'DIVERGENCIA',
      '2026-10-03': 'DIVERGENCIA',
      '2026-10-04': 'DIVERGENCIA',
      '2026-10-05': 'DIVERGENCIA',
    };
    const deferredFlagged = octoberDetail.import.days.some(
      (day) => day.day === '2026-10-04' && day.chargesWithoutRelease > 0,
    );
    report.october = {
      import: {
        duplicate: octoberReceipt.duplicate,
        byStatus: octoberReceipt.byStatus,
        balanceConsistent: octoberReceipt.balanceConsistent,
        openingBalanceCents: octoberReceipt.openingBalanceCents,
        closingBalanceCents: octoberReceipt.closingBalanceCents,
        chargesWithoutRelease: octoberReceipt.chargesWithoutRelease,
        warnings: octoberReceipt.warnings,
      },
      entries: octoberDetail.entries.data
        .filter((entry) => entry.matchStatus !== 'BALANCE_ROW')
        .map((entry) => ({
          line: entry.lineNumber,
          sourceId: entry.sourceId,
          description: entry.description,
          settlementDay: entry.settlementDay,
          grossCents: entry.grossCents,
          feeCents: entry.feeCents,
          matchStatus: entry.matchStatus,
          mismatchDetail: entry.mismatchDetail,
        })),
      days: octoberTable,
      expectedVerdicts: expected,
      verdictsMatchExpected:
        Object.entries(expected).every(
          ([day, verdict]) =>
            octoberTable.find((entry) => entry.day === day)?.verdict ===
            verdict,
        ) && octoberTable.length === Object.keys(expected).length,
      deferredCardFlaggedAsWithoutRelease: deferredFlagged,
    };
    const ok =
      septemberResult.import.duplicate === false &&
      septemberResult.import.byStatus.MATCHED === 3 &&
      septemberResult.import.byStatus.REFUND_MATCHED === 3 &&
      septemberResult.import.byStatus.RESERVE === 6 &&
      septemberResult.import.byStatus.BALANCE_ROW === 2 &&
      septemberResult.import.balanceConsistent &&
      septemberResult.reimport.duplicate &&
      septemberResult.reimport.sameImportId &&
      septemberResult.reimport.nothingWritten &&
      septemberResult.everyDaySemDivergencia &&
      (report.october as { verdictsMatchExpected: boolean })
        .verdictsMatchExpected &&
      !deferredFlagged &&
      octoberReceipt.balanceConsistent;
    report.status = ok ? 'VERIFIED' : 'FAILED';
    if (!ok) process.exitCode = 1;
  } catch (error) {
    report.status = 'FAILED';
    report.error =
      error instanceof Error ? error.message.slice(0, 300) : String(error);
    process.exitCode = 1;
  } finally {
    await prisma?.onModuleDestroy().catch(() => undefined);
    if (created) {
      await adminClient
        .query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
        .then(() => {
          report.cleanup = { database: 'DROPPED' };
        })
        .catch(() => {
          report.cleanup = { database: 'FAILED' };
          process.exitCode = 1;
        });
    }
    await adminClient.end();
    rmSync(scratch, { recursive: true, force: true });
    report.finishedAt = new Date().toISOString();
    report.runnerSha256 = hash(readFileSync(__filename));
    report.sources = [
      'src/payments/settlement/mercadopago-released-money.parser.ts',
      'src/payments/settlement/settlement-matcher.ts',
      'src/payments/settlement/payment-settlement.service.ts',
    ].map((path) => ({ path, sha256: hash(readFileSync(join(API, path))) }));
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
      flag: 'wx',
    });
    console.log(
      JSON.stringify({
        status: report.status,
        error: report.error,
        report: reportPath,
      }),
    );
  }
}

void main();
