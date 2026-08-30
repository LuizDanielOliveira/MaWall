import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationMode,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import {
  ChannelFinanceReconciliationService,
  RECONCILE_CURSOR_STREAM,
  type IfoodFinancialEvent,
} from './channel-finance-reconciliation.service';

/**
 * O LIVRO DO REPASSE contra o Postgres de verdade.
 *
 * O que so o banco pode provar, e que nenhum duble prova:
 *
 * 1. a linha do livro, a escrita do vinculo e a pendencia acontecem JUNTAS —
 *    a conciliacao sobrescrevia o vinculo e o valor anterior evaporava;
 * 2. o livro e append-only DE VERDADE (trigger PL/pgSQL): um livro que o
 *    proprio servico pode reescrever nao prova nada;
 * 3. a chave `(channelOrderLinkId, revision)` impede duas versoes da mesma
 *    verdade quando duas rodadas decidem a mesma mudanca ao mesmo tempo.
 */

jest.setTimeout(30_000);

/** 31/07 as 12:00 UTC: a janela aberta da rodada e [25/07 .. 31/07]. */
const NOW = new Date('2026-07-31T12:00:00.000Z');
/** Pedido de ontem — dentro da janela aberta, que e a cobertura D+1. */
const LINK_CREATED_AT = new Date('2026-07-30T10:00:00.000Z');

const EXTERNAL_ORDER_ID = 'pedido-do-livro';

/** Extrato do parceiro: sacola 96,00 e comissao 11,52. */
const PARTNER_EVENTS: IfoodFinancialEvent[] = [
  {
    name: 'ORDER_PAYMENT',
    amount: { value: '96.00' },
    reference: { type: 'ORDER', id: EXTERNAL_ORDER_ID },
    hasTransferImpact: true,
  },
  {
    name: 'ORDER_COMMISSION',
    amount: { value: '-11.52' },
    billing: { baseValue: '96.00', feePercentage: '12' },
    reference: { type: 'ORDER', id: EXTERNAL_ORDER_ID },
    hasTransferImpact: true,
  },
];

describe('channel finance ledger database invariants', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let client: Client;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let linkId: string;
  /** Fixture e asserts entram no tenant, como qualquer leitura da loja. */
  const noTenant = <T>(callback: () => T) =>
    fixture.runInTenant(tenantId, callback);
  /**
   * A RODADA, NAO. `reconcileDueConnections` varre as conexoes de TODOS os
   * tenants em SQL cru — em producao ela roda dentro do escopo de sistema do
   * `BackgroundJobProcessor`. Chama-la de dentro de um tenant seria provar
   * outra coisa: o guard recusaria o SQL cru, e com razao.
   */
  const noSistema = <T>(callback: () => T) =>
    fixture.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Rodar a conciliacao de canal como o scheduler a roda',
      },
      callback,
    );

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
    prisma = fixture.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    client = new Client({ connectionString: pgUrl.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    linkId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Livro do repasse',
        slug: `livro-repasse-${randomUUID()}`,
      },
    });
    await noTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId: randomUUID(),
          tenantId,
          branchId,
          provider: 'ifood',
          adapterVersion: 1,
          displayName: 'iFood da fixture',
          mode: IntegrationMode.READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: { merchantId: 'merchant-do-livro' },
        },
      });
      await prisma.channelOrderLink.create({
        data: {
          id: linkId,
          tenantId,
          branchId,
          connectionId,
          merchantRef: 'merchant-do-livro',
          externalId: EXTERNAL_ORDER_ID,
          externalStatus: 'CONCLUDED',
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'checksum-da-fixture',
          createdAt: LINK_CREATED_AT,
          grossCents: 9_600,
          deliveredBy: 'MERCHANT',
          // A ESTIMATIVA: comissao de 5% sobre o total pago. O parceiro cobra
          // 12% da sacola — e essa diferenca e o caso.
          commissionCents: 480,
          paymentFeeCents: 0,
          deliveryFeeCents: 0,
          netCents: 9_120,
          financeSource: 'ESTIMATE',
        },
      });
    });
  });

  afterEach(async () => {
    await noTenant(async () => {
      // O livro NAO cai junto: ele nao tem chave estrangeira para conexao nem
      // para vinculo, exatamente para sobreviver ao desligamento. A limpeza da
      // fixture o remove com SQL cru, pelo mesmo caminho de quem audita.
      await prisma.integrationSyncCursor.deleteMany({ where: { tenantId } });
      await prisma.integrationReconciliationIssue.deleteMany({
        where: { tenantId },
      });
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await client.query(
      `ALTER TABLE "ChannelFinanceLedgerEntry" DISABLE TRIGGER "ChannelFinanceLedgerEntry_append_only"`,
    );
    await client.query(
      `DELETE FROM "ChannelFinanceLedgerEntry" WHERE "tenantId" = $1`,
      [tenantId],
    );
    await client.query(
      `ALTER TABLE "ChannelFinanceLedgerEntry" ENABLE TRIGGER "ChannelFinanceLedgerEntry_append_only"`,
    );
  });

  afterAll(async () => {
    if (client) await client.end();
    if (prisma) await prisma.onModuleDestroy();
  });

  it('a conciliacao grava vinculo, livro e pendencia na MESMA transacao', async () => {
    const summary = await noSistema(() =>
      buildService(prisma).reconcileDueConnections(NOW),
    );
    expect(summary.updated).toBe(1);
    expect(summary.issues).toBe(1);

    await noTenant(async () => {
      await expect(
        prisma.channelOrderLink.findUniqueOrThrow({ where: { id: linkId } }),
      ).resolves.toMatchObject({
        commissionCents: 1_152,
        netCents: 8_448,
        financeSource: 'PARTNER',
      });

      const entries = await prisma.channelFinanceLedgerEntry.findMany({
        where: { tenantId, branchId, channelOrderLinkId: linkId },
        orderBy: { revision: 'asc' },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        revision: 1,
        source: 'PARTNER',
        externalId: EXTERNAL_ORDER_ID,
        windowBegin: '2026-07-25',
        windowEnd: '2026-07-31',
        previousFinanceSource: 'ESTIMATE',
        previousCommissionCents: 480,
        previousNetCents: 9_120,
        commissionCents: 1_152,
        netCents: 8_448,
        // 8448 - 9120: a casa recebe R$ 6,72 a menos do que a estimativa dizia.
        netDeltaCents: -672,
      });

      const issues = await prisma.integrationReconciliationIssue.findMany({
        where: { tenantId, branchId, connectionId },
      });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        issueType: 'CHANNEL_FINANCE_DIVERGENCE',
        status: 'OPEN',
        // A pendencia e da CONEXAO (a sentinela nomeia a fonte); o pedido
        // aparece DENTRO dela. Por pedido, a pilha nunca fecharia.
        externalId: RECONCILE_CURSOR_STREAM,
      });
      expect(issues[0].actual).toMatchObject({
        orders: 1,
        worstOrderExternalId: EXTERNAL_ORDER_ID,
        netDeltaCents: -672,
      });
    });

    // IDEMPOTENCIA CONTRA O BANCO: o mesmo extrato numa rodada seguinte nao
    // acrescenta linha nenhuma ao livro — a altura dele e o numero de vezes
    // que o dinheiro mudou, nao o numero de rodadas.
    const segunda = await noSistema(() =>
      buildService(prisma).reconcileDueConnections(
        new Date(NOW.getTime() + 2 * 60 * 60_000),
      ),
    );
    expect(segunda.updated).toBe(0);
    expect(segunda.unchanged).toBe(1);
    await noTenant(async () => {
      await expect(
        prisma.channelFinanceLedgerEntry.count({
          where: { tenantId, channelOrderLinkId: linkId },
        }),
      ).resolves.toBe(1);
      // E a pendencia FECHA sozinha: a rodada que nao acha divergencia
      // material resolve o que ela mesma abriu. Sem isto a pendencia ficaria
      // aberta para sempre — nao existe rota de resolucao manual para este
      // tipo, e uma pilha que so cresce vira ruido.
      await expect(
        prisma.integrationReconciliationIssue.findMany({
          where: { tenantId, connectionId },
        }),
      ).resolves.toMatchObject([{ status: 'RESOLVED' }]);
    });
  });

  it('o parceiro mudando de ideia empilha a versao 2 no livro', async () => {
    await noSistema(() => buildService(prisma).reconcileDueConnections(NOW));
    // Mesmo pedido, comissao de 12,52: um real a mais depois de ja publicado.
    const corrigido = await noSistema(() =>
      buildService(prisma, [
        PARTNER_EVENTS[0],
        { ...PARTNER_EVENTS[1], amount: { value: '-12.52' } },
      ]).reconcileDueConnections(new Date(NOW.getTime() + 2 * 60 * 60_000)),
    );
    expect(corrigido.updated).toBe(1);

    await noTenant(async () => {
      const entries = await prisma.channelFinanceLedgerEntry.findMany({
        where: { tenantId, channelOrderLinkId: linkId },
        orderBy: { revision: 'asc' },
      });
      expect(entries.map((entry) => entry.revision)).toEqual([1, 2]);
      expect(entries[1]).toMatchObject({
        previousFinanceSource: 'PARTNER',
        previousCommissionCents: 1_152,
        commissionCents: 1_252,
      });
      // E a pendencia SOBE de tom: reescrever o proprio numero e CRITICAL.
      await expect(
        prisma.integrationReconciliationIssue.findMany({
          where: { tenantId, issueType: 'CHANNEL_FINANCE_RESTATED' },
        }),
      ).resolves.toMatchObject([{ severity: 'CRITICAL', status: 'OPEN' }]);
      // A da rodada anterior (estimativa x parceiro) fechou: a segunda rodada
      // ja escreve contra um numero do PARCEIRO, e a queixa passa a ser outra.
      await expect(
        prisma.integrationReconciliationIssue.findMany({
          where: { tenantId, issueType: 'CHANNEL_FINANCE_DIVERGENCE' },
        }),
      ).resolves.toMatchObject([{ status: 'RESOLVED' }]);
    });
  });

  it('o livro recusa UPDATE, DELETE e TRUNCATE no Postgres', async () => {
    await noSistema(() => buildService(prisma).reconcileDueConnections(NOW));
    await expect(
      client.query(
        `UPDATE "ChannelFinanceLedgerEntry" SET "netCents" = 1 WHERE "tenantId" = $1`,
        [tenantId],
      ),
    ).rejects.toMatchObject({ code: '55000' });
    await expect(
      client.query(
        `DELETE FROM "ChannelFinanceLedgerEntry" WHERE "tenantId" = $1`,
        [tenantId],
      ),
    ).rejects.toMatchObject({ code: '55000' });
    await expect(
      client.query(`TRUNCATE TABLE "ChannelFinanceLedgerEntry"`),
    ).rejects.toMatchObject({ code: '55000' });
    await expect(
      noTenant(() =>
        prisma.channelFinanceLedgerEntry.count({
          where: { tenantId, channelOrderLinkId: linkId },
        }),
      ),
    ).resolves.toBe(1);
  });

  it('duas rodadas simultaneas nao gravam duas versoes 1', async () => {
    await noSistema(() => buildService(prisma).reconcileDueConnections(NOW));
    await expect(
      client.query(
        `INSERT INTO "ChannelFinanceLedgerEntry"
           ("id","tenantId","branchId","connectionId","channelOrderLinkId",
            "externalId","revision","source","windowBegin","windowEnd")
         VALUES ($1,$2,$3,$4,$5,$6,1,'PARTNER','2026-07-25','2026-07-31')`,
        [
          randomUUID(),
          tenantId,
          branchId,
          connectionId,
          linkId,
          EXTERNAL_ORDER_ID,
        ],
      ),
      // 23505 = unique_violation: a rodada perdedora volta inteira, e a
      // proxima rele. Duas linhas com a mesma revisao leriam como se o
      // parceiro tivesse mudado de ideia duas vezes.
    ).rejects.toMatchObject({ code: '23505' });
  });

  function buildService(
    client: PrismaService,
    events: IfoodFinancialEvent[] = PARTNER_EVENTS,
  ) {
    const adapter = {
      fetchFinancialEvents: jest.fn(() =>
        Promise.resolve({
          page: 1,
          hasNextPage: false,
          financialEvents: events,
        }),
      ),
    };
    // O alvo deste arquivo e o BANCO: registro e resolucao de contexto entram
    // como dubles, e o que se prova aqui e o que so o Postgres decide.
    const registry = { get: jest.fn(() => adapter) };
    const connections = {
      context: jest.fn(
        (connection: { id: string; config: unknown; secretRef: unknown }) => ({
          tenantId,
          branchId,
          connectionId: connection.id,
          secretRef: connection.secretRef,
          config: connection.config,
        }),
      ),
    };
    return new ChannelFinanceReconciliationService(
      client,
      connections as never,
      registry as never,
    );
  }
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
