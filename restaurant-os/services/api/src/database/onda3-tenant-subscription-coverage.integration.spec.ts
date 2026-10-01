import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import {
  inspectOnda3Schema,
  type Onda3SchemaPreflightResult,
} from './onda3-schema-preflight';
import { onda3SchemaPreflightCli } from './onda3-schema-preflight.cli';

/**
 * A ARESTA COMERCIAL DO PREFLIGHT, PROVADA NOS DOIS SENTIDOS CONTRA POSTGRES.
 *
 * `db:preflight:onda3:strict` roda no `startCommand` de TODOS os servicos do
 * Railway, encadeado com `&&`: API e os cinco workers so sobem se ele devolver
 * 0. Isso faz a pergunta que ele faz sobre DADO ser tao critica quanto o
 * schema — e ate 15/08/2026 ela estava errada. A cobertura contava como
 * violacao todo tenant sem assinatura em TRIAL/ACTIVE/PAST_DUE/SUSPENDED, e
 * CANCELLED e terminal por decisao declarada em commercial.types.ts. O
 * PRIMEIRO cliente que cancelasse armava a bomba: no proximo deploy ou restart
 * a frota inteira recusava a partida, com um sintoma que parecia "deploy
 * quebrado" em vez de "um cliente cancelou".
 *
 * A regra correta e a EXISTENCIA de uma linha de `TenantSubscription`, com
 * qualquer status: "todo tenant nasceu com vida comercial" e a aresta que o
 * backfill da Onda 3 fechou. Quem cancela encerra a propria vida comercial
 * legitimamente; quem NUNCA teve linha nenhuma continua sendo o buraco de
 * provisionamento que precisa travar a partida.
 *
 * OS DOIS SENTIDOS SAO OBRIGATORIOS. Um arquivo que so provasse (a) deixaria
 * alguem afrouxar a regra ate ela nao proteger mais nada — apagar a checagem
 * inteira passaria verde. Um que so provasse (b) deixaria a bomba voltar.
 *
 * POR QUE A FOTO DE AMBIENTE. A suite inteira divide UM banco descartavel, e
 * varias fixtures criam tenants direto por `prisma.tenant.create`, sem a
 * assinatura de trial que o provisionamento real cria na mesma transacao. Sem
 * neutralizar esse ruido, o veredito deste arquivo dependeria de QUAL arquivo o
 * sequenciador do Jest colocou antes — a mesma loteria descrita em
 * `src/testing/onda3-preflight-snapshot.ts`. Por isso a transacao (que termina
 * SEMPRE em ROLLBACK, sem tocar em nada que outro arquivo enxergue) primeiro
 * devolve o banco ao estado que um deploy encontra — todo tenant com linha de
 * assinatura — e so entao introduz os dois tenants em julgamento. O que o teste
 * mede continua sendo o preflight de verdade, com o SQL de verdade, no
 * PostgreSQL de verdade.
 *
 * O codigo de saida vem do CLI de producao (`onda3-schema-preflight.cli.ts`),
 * que e quem traduz `ready` para 0/2 no `startCommand`. So a conexao e
 * injetada, para que a leitura aconteca dentro da transacao descartavel.
 */

const COVERAGE_EDGE = 'data.tenant.current-subscription';
const LEGACY_PLAN_VERSION = 'plan_version_legacy_full_v1';

describe('Onda 3 preflight: cobertura de assinatura do tenant', () => {
  let client: Client;
  let databaseUrl: string;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    databaseUrl = connectionString;
    const url = new URL(connectionString);
    url.searchParams.delete('schema');
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  beforeEach(async () => {
    await client.query('BEGIN');
    // Foto do estado de deploy: todo tenant que outra fixture deixou sem
    // NENHUMA linha ganha uma assinatura viva. Some o ruido de ordenacao, e
    // nada mais: o ROLLBACK do afterEach desfaz ate isto.
    await client.query(
      `INSERT INTO "TenantSubscription"
         ("id", "tenantId", "planVersionId", "status", "startsAt",
          "currentPeriodStart", "currentPeriodEnd", "updatedAt")
       SELECT gen_random_uuid()::text, tenant."id", $1, 'ACTIVE', NOW(),
              NOW(), NOW() + INTERVAL '30 days', NOW()
       FROM "Tenant" AS tenant
       WHERE NOT EXISTS (
         SELECT 1 FROM "TenantSubscription" AS subscription
         WHERE subscription."tenantId" = tenant."id"
       )`,
      [LEGACY_PLAN_VERSION],
    );
  });

  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  afterAll(async () => {
    if (client) await client.end();
  });

  it('deixa a frota subir quando a unica assinatura do tenant esta CANCELLED', async () => {
    const tenantId = await criarTenant('cancelado');
    await client.query(
      `INSERT INTO "TenantSubscription"
         ("id", "tenantId", "planVersionId", "status", "startsAt",
          "currentPeriodStart", "currentPeriodEnd", "cancelledAt", "updatedAt")
       VALUES ($1, $2, $3, 'CANCELLED', NOW() - INTERVAL '90 days',
               NOW() - INTERVAL '30 days', NOW(), NOW(), NOW())`,
      [randomUUID(), tenantId, LEGACY_PLAN_VERSION],
    );
    // A vida comercial existiu e terminou: NENHUMA linha viva sobra.
    await expect(assinaturasVivas(tenantId)).resolves.toBe(0);
    await expect(assinaturas(tenantId)).resolves.toBe(1);

    const { exitCode, report } = await preflight();

    expect(exitCode).toBe(0);
    expect(report).toMatchObject({ ready: true, findings: [] });
  });

  it('trava a partida no tenant sem NENHUMA linha de assinatura, citando a aresta', async () => {
    const tenantId = await criarTenant('sem-vida-comercial');
    await expect(assinaturas(tenantId)).resolves.toBe(0);

    const { exitCode, report } = await preflight();

    expect(exitCode).toBe(2);
    expect(report.ready).toBe(false);
    expect(report.findings).toContainEqual({
      edge: COVERAGE_EDGE,
      violations: 1,
    });
  });

  it('e a EXISTENCIA da linha que decide: o mesmo tenant destrava com CANCELLED', async () => {
    const tenantId = await criarTenant('churn-do-mesmo-tenant');
    await expect(preflight()).resolves.toMatchObject({ exitCode: 2 });

    await client.query(
      `INSERT INTO "TenantSubscription"
         ("id", "tenantId", "planVersionId", "status", "startsAt",
          "currentPeriodStart", "currentPeriodEnd", "cancelledAt", "updatedAt")
       VALUES ($1, $2, $3, 'CANCELLED', NOW() - INTERVAL '90 days',
               NOW() - INTERVAL '30 days', NOW(), NOW(), NOW())`,
      [randomUUID(), tenantId, LEGACY_PLAN_VERSION],
    );

    const { exitCode, report } = await preflight();

    expect(exitCode).toBe(0);
    expect(report.findings).toEqual([]);
  });

  /** Verify startup barrier, using the actual CLI and transaction-local DDL. */
  it('blocks every process before the Verify migration is authoritative, even with its columns installed', async () => {
    await expect(preflight()).resolves.toMatchObject({ exitCode: 0 });
    await client.query(
      'DELETE FROM "_prisma_migrations" WHERE migration_name = $1',
      ['20260930230000_customer_verify_provider'],
    );
    const { exitCode, report } = await preflight();
    expect(exitCode).toBe(2);
    expect(report.findings).toContainEqual({
      edge: 'migration.20260930230000_customer_verify_provider.authoritative',
      violations: 1,
    });
  });

  it.each([
    'verificationProvider',
    'providerServiceSid',
    'providerVerificationSid',
    'providerApprovedAt',
  ])(
    'blocks missing Verify runtime column %s despite a complete ledger',
    async (column) => {
      await expect(preflight()).resolves.toMatchObject({ exitCode: 0 });
      // Closed fixture-only identifier list; transaction rollback restores DDL.
      await client.query(
        `ALTER TABLE "StoreCustomerOtp" DROP COLUMN "${column}" CASCADE`,
      );
      const { exitCode, report } = await preflight();
      expect(exitCode).toBe(2);
      expect(report.findings).toContainEqual({
        edge: `catalog.column.StoreCustomerOtp.${column}`,
        violations: 1,
      });
    },
  );

  it('blocks missing Verify CHECK even with the table, columns and exact migration present', async () => {
    await expect(preflight()).resolves.toMatchObject({ exitCode: 0 });
    await client.query(
      'ALTER TABLE "StoreCustomerOtp" DROP CONSTRAINT "StoreCustomerOtp_verify_provider_check"',
    );
    const { exitCode, report } = await preflight();
    expect(exitCode).toBe(2);
    expect(report.findings).toContainEqual({
      edge: 'catalog.constraint.StoreCustomerOtp_verify_provider_check',
      violations: 1,
    });
  });

  /** O CLI de producao, lendo dentro da transacao descartavel. */
  it.each([
    '20261001000500_customer_password_auth',
    '20261001002000_builder_size_pricing',
    '20261001003000_loyalty_reward_product',
    '20261001004000_customer_payment_profile',
  ])(
    'blocks startup when newly required migration %s is not authoritative',
    async (name) => {
      await expect(preflight()).resolves.toMatchObject({ exitCode: 0 });
      await client.query(
        'DELETE FROM "_prisma_migrations" WHERE migration_name = $1',
        [name],
      );
      const { exitCode, report } = await preflight();
      expect(exitCode).toBe(2);
      expect(report.findings).toContainEqual({
        edge: `migration.${name}.authoritative`,
        violations: 1,
      });
    },
  );

  it.each([
    ['StoreCustomerAccount', 'passwordHash'],
    ['StoreCustomerAccount', 'recoveryEmailVerifiedAt'],
    ['StoreCustomerAuthToken', 'tokenHash'],
    ['ModifierGroup', 'builderRole'],
    ['Modifier', 'priceMultiplierBps'],
    ['Coupon', 'rewardProductId'],
    ['StoreCustomerPaymentProfile', 'providerCustomerId'],
    ['StoreCustomerPaymentProfile', 'merchantAccountRef'],
  ])(
    'blocks startup without %s.%s despite the migration ledger',
    async (table, column) => {
      await expect(preflight()).resolves.toMatchObject({ exitCode: 0 });
      await client.query(
        `ALTER TABLE "${table}" DROP COLUMN "${column}" CASCADE`,
      );
      const { exitCode, report } = await preflight();
      expect(exitCode).toBe(2);
      expect(report.findings).toContainEqual({
        edge: `catalog.column.${table}.${column}`,
        violations: 1,
      });
    },
  );

  async function preflight(): Promise<{
    exitCode: 0 | 1 | 2;
    report: Onda3SchemaPreflightResult;
  }> {
    const lines: string[] = [];
    const exitCode = await onda3SchemaPreflightCli(
      ['strict'],
      { DATABASE_URL: databaseUrl },
      (line) => lines.push(line),
      (line) => lines.push(line),
      () => inspectOnda3Schema(client),
    );
    const emitted = JSON.parse(lines[0] ?? '{}') as {
      event?: string;
      ready?: boolean;
      mode?: string;
      findings?: Onda3SchemaPreflightResult['findings'];
    };
    expect(emitted.event).toBe('onda3_schema_preflight');
    return {
      exitCode,
      report: {
        ready: emitted.ready === true,
        databaseMode:
          emitted.mode as Onda3SchemaPreflightResult['databaseMode'],
        findings: emitted.findings ?? [],
      },
    };
  }

  async function criarTenant(rotulo: string): Promise<string> {
    const tenantId = randomUUID();
    await client.query(
      `INSERT INTO "Tenant" ("id", "name", "slug", "updatedAt")
       VALUES ($1, $2, $3, NOW())`,
      [tenantId, `Preflight ${rotulo}`, `preflight-${rotulo}-${tenantId}`],
    );
    return tenantId;
  }

  async function assinaturas(tenantId: string): Promise<number> {
    const rows = await client.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM "TenantSubscription"
       WHERE "tenantId" = $1`,
      [tenantId],
    );
    return rows.rows[0]?.total ?? -1;
  }

  async function assinaturasVivas(tenantId: string): Promise<number> {
    const rows = await client.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM "TenantSubscription"
       WHERE "tenantId" = $1
         AND "status" IN (
           'TRIAL'::"SubscriptionStatus",
           'ACTIVE'::"SubscriptionStatus",
           'PAST_DUE'::"SubscriptionStatus",
           'SUSPENDED'::"SubscriptionStatus"
         )`,
      [tenantId],
    );
    return rows.rows[0]?.total ?? -1;
  }
});
