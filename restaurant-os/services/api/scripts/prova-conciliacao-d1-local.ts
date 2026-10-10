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
 *      virar "cobranca sem liberacao" (`settlementDate` = money_release_date);
 *      e, desde 10/10/2026: liquido diferente da cobranca (`NET`), chargeback
 *      e saque no saldo do dia (abertura + soma dos dias = fechamento), a
 *      venda da filial IRMA na mesma conta Mercado Pago casada (e a de outro
 *      tenant com o mesmo `collector_id` nunca lida), o REENVIO do mesmo
 *      arquivo recasando contra o razao de agora sem inserir linha, e um valor
 *      ilegivel (`1.960,00`) recusando o arquivo sem gravar nada.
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

    const seedBranch = async (tenantId: string, label: string) =>
      (
        await harness.runInTenant(tenantId, () =>
          db.branch.create({
            data: { tenantId, name: `Filial ${label}`, slug: randomUUID() },
          }),
        )
      ).id;

    /** Conta Mercado Pago vinculada (so o `collector_id`; nenhum segredo). */
    const linkAccount = (tenantId: string, branchId: string, ref: string) =>
      harness.runInTenant(tenantId, () =>
        db.paymentProviderAccount.create({
          data: {
            tenantId,
            branchId,
            provider: 'mercadopago',
            status: 'ACTIVE',
            externalAccountRef: ref,
            credentialRef: 'fixture-credential-reference',
            createdBy: 'fixture',
          },
        }),
      );

    type ChargeSeed = {
      sourceId: string;
      rail: 'CARD' | 'PIX';
      amountCents: number;
      paidAt: string;
      feeCents?: number | null;
      settlementDate?: string | null;
      accountRef?: string | null;
      branch?: 'sibling';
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
            accountRef: seed.accountRef ?? null,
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
        rematchTrails: await db.auditLog.count({
          where: { tenantId, action: 'payment.settlement.rematched' },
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

    // B. OUTUBRO — divergencias injetadas, cada uma no seu dia; conta Mercado
    // Pago compartilhada por DUAS filiais do mesmo tenant; e um terceiro
    // tenant com o MESMO collector_id, que nao pode vazar para ca.
    const ACCOUNT = '777000111';
    const october = await seedTenant('outubro');
    const sibling = await seedBranch(october.tenantId, 'outubro-irma');
    await linkAccount(october.tenantId, october.branchId, ACCOUNT);
    await linkAccount(october.tenantId, sibling, ACCOUNT);
    const stranger = await seedTenant('outro-tenant');
    await linkAccount(stranger.tenantId, stranger.branchId, ACCOUNT);
    // Paga na janela, na MESMA conta, em OUTRO tenant: se o escopo vazasse,
    // viraria "cobranca sem liberacao" no fechamento do tenant de outubro.
    await seedCharge(stranger.tenantId, stranger.branchId, {
      sourceId: '920000000001',
      rail: 'PIX',
      amountCents: 9900,
      paidAt: '2026-10-02T15:00:00.000Z',
      accountRef: ACCOUNT,
    });
    const octoberCharges: ChargeSeed[] = [
      // 01/10: dia limpo — pagamentos e um pagamento estornado, casados; um
      // deles e da filial IRMA (mesma conta Mercado Pago).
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
      {
        sourceId: '910000000012',
        rail: 'PIX',
        amountCents: 1200,
        paidAt: '2026-10-01T16:00:00.000Z',
        branch: 'sibling',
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
      // 03/10: taxa conhecida e diferente; liquido diferente de bruto - taxa.
      {
        sourceId: '910000000005',
        rail: 'PIX',
        amountCents: 2000,
        feeCents: 20,
        paidAt: '2026-10-03T12:00:00.000Z',
      },
      {
        sourceId: '910000000011',
        rail: 'CARD',
        amountCents: 3000,
        feeCents: 60,
        paidAt: '2026-10-03T13:00:00.000Z',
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
    const seeded = new Map<
      string,
      { id: string; publicOrderTicketId: string | null }
    >();
    for (const seed of octoberCharges) {
      const charge = await seedCharge(
        october.tenantId,
        seed.branch === 'sibling' ? sibling : october.branchId,
        { ...seed, accountRef: ACCOUNT },
      );
      seeded.set(seed.sourceId, charge);
    }
    const octoberText = readFileSync(OCTOBER, 'utf8');
    const octoberReceipt = await harness.runInTenant(october.tenantId, () =>
      service.import(
        october.user,
        dto(octoberText, 'released-money-2026-10-divergencias.csv'),
      ),
    );
    const readOctober = async () => {
      const detail = await harness.runInTenant(october.tenantId, () =>
        service.getImport(october.user, octoberReceipt.id, {
          page: 1,
          limit: 100,
        }),
      );
      const days = await harness.runInTenant(october.tenantId, () =>
        service.listDays(october.user, {
          from: '2026-10-01',
          to: '2026-10-31',
        }),
      );
      return {
        entries: detail.entries.data
          .filter((entry) => entry.matchStatus !== 'BALANCE_ROW')
          .map((entry) => ({
            line: entry.lineNumber,
            sourceId: entry.sourceId,
            description: entry.description,
            settlementDay: entry.settlementDay,
            grossCents: entry.grossCents,
            netCreditCents: entry.netCreditCents,
            netDebitCents: entry.netDebitCents,
            feeCents: entry.feeCents,
            matchStatus: entry.matchStatus,
            paymentChargeId: entry.paymentChargeId,
            mismatchDetail: entry.mismatchDetail,
          })),
        importDays: detail.import.days,
        days: daysTable(days.days),
      };
    };
    const verdictsMatch = (
      table: Array<{ day: string; verdict: Verdict }>,
      expected: Record<string, Verdict>,
    ) =>
      Object.entries(expected).every(
        ([day, verdict]) =>
          table.find((entry) => entry.day === day)?.verdict === verdict,
      ) && table.length === Object.keys(expected).length;
    const octFirst = await readOctober();
    const expectedFirst: Record<string, Verdict> = {
      '2026-10-01': 'SEM_DIVERGENCIA',
      '2026-10-02': 'DIVERGENCIA',
      '2026-10-03': 'DIVERGENCIA',
      '2026-10-04': 'DIVERGENCIA',
      '2026-10-05': 'DIVERGENCIA',
    };
    const deferredFlagged = octFirst.importDays.some(
      (day) => day.day === '2026-10-04' && day.chargesWithoutRelease > 0,
    );
    const strangerLeaked =
      octoberReceipt.chargesWithoutRelease > 1 ||
      octFirst.days.some(
        (day) => day.day === '2026-10-02' && day.chargesWithoutRelease !== 1,
      );
    const siblingEntry = octFirst.entries.find(
      (entry) => entry.sourceId === '910000000012',
    );
    const netEntry = octFirst.entries.find(
      (entry) => entry.sourceId === '910000000011',
    );
    const balanceFromDays = octFirst.days.reduce(
      (total, day) => total + day.netCents,
      0,
    );
    const day05 = octFirst.days.find((day) => day.day === '2026-10-05');

    // C. O RAZAO ANDA DEPOIS DO IMPORT: o estorno de 910000000008 e
    // confirmado e a venda 910000000099 (feita por outro canal) entra no
    // razao. Reenviar o MESMO arquivo recasa sem inserir linha.
    const countsBefore = await counts(october.tenantId);
    const p8 = seeded.get('910000000008');
    if (!p8) throw new Error('P8_NOT_SEEDED');
    await harness.runInTenant(october.tenantId, () =>
      db.refundIntent.create({
        data: {
          tenantId: october.tenantId,
          branchId: october.branchId,
          paymentChargeId: p8.id,
          publicOrderTicketId: p8.publicOrderTicketId,
          commandId: randomUUID(),
          reason: 'Estorno confirmado depois do import',
          amountCents: 1000,
          provider: 'mercadopago',
          providerChargeId: '910000000008',
          status: 'SUCCEEDED',
          outcome: 'REFUNDED',
          providerRefundedCents: 1000,
          providerConfirmedAt: new Date('2026-10-04T16:00:00.000Z'),
          completedAt: new Date('2026-10-04T16:00:00.000Z'),
          createdBy: 'fixture',
        },
      }),
    );
    await seedCharge(october.tenantId, october.branchId, {
      sourceId: '910000000099',
      rail: 'PIX',
      amountCents: 2500,
      paidAt: '2026-10-05T13:00:00.000Z',
      accountRef: ACCOUNT,
    });
    const rematch = await harness.runInTenant(october.tenantId, () =>
      service.import(
        october.user,
        dto(octoberText, 'released-money-2026-10-divergencias.csv'),
      ),
    );
    const countsAfterRematch = await counts(october.tenantId);
    const again = await harness.runInTenant(october.tenantId, () =>
      service.import(
        october.user,
        dto(octoberText, 'released-money-2026-10-divergencias.csv'),
      ),
    );
    const countsAfterAgain = await counts(october.tenantId);
    const octSecond = await readOctober();
    const expectedSecond: Record<string, Verdict> = {
      ...expectedFirst,
      // 04/10 continua vermelho pelo estorno de 910000000007 (valor errado).
      // 05/10 sai do vermelho: so sobram chargeback e saque, em "atencao".
      '2026-10-05': 'ATENCAO',
    };

    // D. VALOR ILEGIVEL RECUSA o arquivo inteiro, com a linha e a coluna.
    const unreadable = octoberText.replace(
      ';910000000005;payment;19.60;',
      ';910000000005;payment;1.960,00;',
    );
    let unreadableError: { code?: string; line?: number; message?: string } =
      {};
    const countsBeforeUnreadable = await counts(october.tenantId);
    try {
      await harness.runInTenant(october.tenantId, () =>
        service.import(
          october.user,
          dto(unreadable, 'released-money-2026-10-excel.csv'),
        ),
      );
    } catch (error) {
      const response = (
        error as { getResponse?: () => Record<string, unknown> }
      ).getResponse?.();
      unreadableError = {
        code: response?.code as string | undefined,
        line: response?.line as number | undefined,
        message: response?.message as string | undefined,
      };
    }
    const countsAfterUnreadable = await counts(october.tenantId);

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
      entries: octFirst.entries,
      days: octFirst.days,
      expectedVerdicts: expectedFirst,
      verdictsMatchExpected: verdictsMatch(octFirst.days, expectedFirst),
      deferredCardFlaggedAsWithoutRelease: deferredFlagged,
      netMismatch: netEntry ?? null,
      sharedAccount: {
        externalAccountRef: ACCOUNT,
        siblingBranchEntry: siblingEntry ?? null,
        siblingMatched:
          siblingEntry?.matchStatus === 'MATCHED' &&
          siblingEntry.paymentChargeId === null &&
          siblingEntry.mismatchDetail === `SIBLING_BRANCH:${sibling}`,
        otherTenantSameAccountChargeLeaked: strangerLeaked,
      },
      dayBalance: {
        openingPlusDaysEqualsClosing:
          (octoberReceipt.openingBalanceCents ?? 0) + balanceFromDays ===
          octoberReceipt.closingBalanceCents,
        day05: day05
          ? {
              chargebacks: day05.chargebacks,
              chargebackDebitsCents: day05.chargebackDebitsCents,
              withdrawals: day05.withdrawals,
              withdrawalDebitsCents: day05.withdrawalDebitsCents,
              ignored: day05.ignored,
              netCents: day05.netCents,
            }
          : null,
      },
    };
    report.rematch = {
      afterLedgerChanged: {
        duplicate: rematch.duplicate,
        rematch: rematch.rematch ?? null,
        sameImportId: rematch.id === octoberReceipt.id,
        countsBefore,
        countsAfter: countsAfterRematch,
        noRowsInserted: countsBefore.entries === countsAfterRematch.entries,
        rematchTrails:
          countsAfterRematch.rematchTrails - countsBefore.rematchTrails,
      },
      againWithoutChanges: {
        rematch: again.rematch ?? null,
        nothingWritten:
          JSON.stringify(countsAfterRematch) ===
          JSON.stringify(countsAfterAgain),
      },
      entries: octSecond.entries.filter((entry) =>
        ['910000000008', '910000000099'].includes(entry.sourceId ?? ''),
      ),
      days: octSecond.days,
      expectedVerdicts: expectedSecond,
      verdictsMatchExpected: verdictsMatch(octSecond.days, expectedSecond),
    };
    report.unreadableAmount = {
      error: unreadableError,
      cellNotEchoed: !(unreadableError.message ?? '').includes('1.960,00'),
      nothingWritten:
        JSON.stringify(countsBeforeUnreadable) ===
        JSON.stringify(countsAfterUnreadable),
    };
    const rematchReport = report.rematch as {
      afterLedgerChanged: {
        rematch: { status: string; changedRows: number } | null;
        noRowsInserted: boolean;
        rematchTrails: number;
      };
      againWithoutChanges: {
        rematch: { status: string } | null;
        nothingWritten: boolean;
      };
      verdictsMatchExpected: boolean;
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
      verdictsMatch(octFirst.days, expectedFirst) &&
      !deferredFlagged &&
      !strangerLeaked &&
      octoberReceipt.balanceConsistent &&
      netEntry?.matchStatus === 'AMOUNT_MISMATCH' &&
      netEntry.mismatchDetail === 'NET:2880/2940' &&
      siblingEntry?.matchStatus === 'MATCHED' &&
      siblingEntry.mismatchDetail === `SIBLING_BRANCH:${sibling}` &&
      (octoberReceipt.openingBalanceCents ?? 0) + balanceFromDays ===
        octoberReceipt.closingBalanceCents &&
      day05?.chargebackDebitsCents === 8000 &&
      day05.withdrawalDebitsCents === 5000 &&
      rematchReport.afterLedgerChanged.rematch?.status === 'UPDATED' &&
      rematchReport.afterLedgerChanged.rematch.changedRows === 2 &&
      rematchReport.afterLedgerChanged.noRowsInserted &&
      rematchReport.afterLedgerChanged.rematchTrails === 1 &&
      rematchReport.againWithoutChanges.rematch?.status === 'UNCHANGED' &&
      rematchReport.againWithoutChanges.nothingWritten &&
      rematchReport.verdictsMatchExpected &&
      unreadableError.code === 'SETTLEMENT_CSV_INVALID' &&
      typeof unreadableError.line === 'number' &&
      !(unreadableError.message ?? '').includes('1.960,00') &&
      JSON.stringify(countsBeforeUnreadable) ===
        JSON.stringify(countsAfterUnreadable);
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
