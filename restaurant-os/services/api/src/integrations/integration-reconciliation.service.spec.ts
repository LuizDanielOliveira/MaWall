import { ConflictException } from '@nestjs/common';
import { IntegrationEntityType, type Prisma } from '@prisma/client';
import { CsvBrPosAdapter } from './adapters/csv-br-pos.adapter';
import { FixtureBrPosAdapter } from './adapters/fixture-br-pos.adapter';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
import { productNameKey } from './channel-order-materializer';
import type { IntegrationAdapter } from './contracts/integration-adapter';
import {
  hasReconcilableBaseline,
  IntegrationReconciliationService,
} from './integration-reconciliation.service';

/**
 * Prova unitaria (sem Postgres) do defeito medido na homologacao do iFood em
 * 11/09/2026: o botao "Mapear" de uma pendencia MAPPING_MISSING respondia 409
 * "O adapter nao declarou streams de baseline reconciliaveis." e NADA ficava
 * gravado.
 *
 * Por que unitaria: o gate local pula as etapas de banco sem
 * `TEST_DATABASE_URL`. A prova com a topologia real (transacao do kernel HTTP
 * de idempotencia) mora em `integration-replay-reconciliation.integration.spec.ts`.
 *
 * O `$transaction` falso executa o callback no MESMO `tx`, que e exatamente o
 * que o proxy do `PrismaService` faz quando existe transacao ambiente: e por
 * isso que o 409 do `reconcile()` desfazia o vinculo ja escrito.
 */

type AdapterStreams = Pick<
  IntegrationAdapter,
  | 'provider'
  | 'contractVersion'
  | 'mode'
  | 'streams'
  | 'baselineStreams'
  | 'streamContracts'
>;

/** Contrato de stream do adapter do iFood, igual a `ifood.adapter.ts`. */
const IFOOD_LIKE_ADAPTER: AdapterStreams = {
  provider: 'ifood',
  contractVersion: 1,
  mode: 'READ_ONLY',
  streams: ['orders'],
  baselineStreams: [],
  streamContracts: [
    { stream: 'orders', mode: 'DELTA', entityTypes: ['ORDER'] },
  ],
};

/** Baseline declarado que nao casa com nenhum contrato de stream. */
const MISMATCHED_BASELINE_ADAPTER: AdapterStreams = {
  ...IFOOD_LIKE_ADAPTER,
  baselineStreams: ['products'],
};

const TENANT_ID = 'tenant-1';
const BRANCH_ID = 'branch-1';
const CONNECTION_ID = 'connection-1';
const PRODUCT_NAME = 'X-Burger Duplo';
const NO_BASELINE_MESSAGE =
  'O adapter nao declarou streams de baseline reconciliaveis.';

/** Pendencia com a forma exata que `raiseProductMappingIssues` grava. */
const ORDER_BORN_PRODUCT_ISSUE = {
  id: 'issue-1',
  tenantId: TENANT_ID,
  branchId: BRANCH_ID,
  connectionId: CONNECTION_ID,
  executionRevision: 1,
  issueKey: 'PRODUCT_MAPPING_MISSING:7847',
  issueType: 'MAPPING_MISSING',
  severity: 'WARNING',
  entityType: IntegrationEntityType.PRODUCT,
  externalId: '7847',
  localEntityType: null,
  localEntityId: null,
  expected: { productName: PRODUCT_NAME, mappableByReference: true },
  actual: { externalOrderId: 'ifood-order-1', quantity: 1 },
  status: 'OPEN',
};

type WriteArgs = { where?: { id: string }; data: Record<string, unknown> };

function harness(adapter: AdapterStreams = IFOOD_LIKE_ADAPTER) {
  const tx = {
    $queryRaw: jest.fn((query: Prisma.Sql) =>
      Promise.resolve(
        query.sql.includes('FOR UPDATE')
          ? [{ executionRevision: 1, provider: 'ifood', adapterVersion: 1 }]
          : [],
      ),
    ),
    integrationConnection: {
      findFirst: jest.fn().mockResolvedValue({
        id: CONNECTION_ID,
        provider: 'ifood',
        adapterVersion: 1,
        executionRevision: 1,
        reconciliationRevision: 1,
      }),
    },
    integrationReconciliationIssue: {
      findFirst: jest.fn().mockResolvedValue(ORDER_BORN_PRODUCT_ISSUE),
      update: jest.fn((args: WriteArgs) =>
        Promise.resolve({ id: args.where?.id, ...args.data }),
      ),
    },
    product: { findFirst: jest.fn().mockResolvedValue({ id: 'p1' }) },
    integrationMapping: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn((args: WriteArgs) =>
        Promise.resolve({ id: 'mapping-1', ...args.data }),
      ),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn((args: WriteArgs) =>
        Promise.resolve({ id: 'audit-1', ...args.data }),
      ),
    },
    integrationSyncRun: { findMany: jest.fn().mockResolvedValue([]) },
    integrationReconciliationAssessment: { create: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
      operation(tx),
    ),
  };
  const registry = { get: jest.fn().mockReturnValue(adapter) };
  const service = new IntegrationReconciliationService(
    prisma as never,
    registry as never,
  );
  return { tx, prisma, registry, service };
}

function mapOrderBornIssue(service: IntegrationReconciliationService) {
  return service.mapIssue({
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    connectionId: CONNECTION_ID,
    issueId: ORDER_BORN_PRODUCT_ISSUE.id,
    localEntityId: 'p1',
    confirm: '7847',
    actorId: 'operator-1',
    reason: 'Vincular item do pedido iFood ao produto local.',
  });
}

describe('IntegrationReconciliationService.mapIssue sem baseline reconciliavel', () => {
  it('grava o vinculo por nome, resolve a pendencia e audita sem rodar a reconciliacao completa', async () => {
    const { tx, prisma, registry, service } = harness();

    const result = await mapOrderBornIssue(service);

    expect(result.assessment).toBeNull();
    expect(result.mapping).toMatchObject({
      localEntityId: 'p1',
      externalNameKey: productNameKey(PRODUCT_NAME),
    });
    expect(registry.get).toHaveBeenCalledWith('ifood', 1);
    // O adapter consultado antes de escrever sai do SELECT de trava, nao do
    // mock do registry: sem estas colunas, o `registry.get` acima seria so eco.
    const lockingSql = tx.$queryRaw.mock.calls
      .map(([query]) => query.sql)
      .find((sql) => sql.includes('FOR UPDATE'));
    expect(lockingSql).toContain('provider');
    expect(lockingSql).toContain('adapterVersion');
    expect(tx.integrationMapping.create).toHaveBeenCalledTimes(1);
    expect(tx.integrationMapping.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        externalEntityType: IntegrationEntityType.PRODUCT,
        externalId: '7847',
        localEntityType: 'Product',
        localEntityId: 'p1',
        externalNameKey: productNameKey(PRODUCT_NAME),
      },
    });
    expect(tx.integrationReconciliationIssue.update).toHaveBeenCalledTimes(1);
    expect(
      tx.integrationReconciliationIssue.update.mock.calls[0]?.[0],
    ).toMatchObject({
      where: { id: ORDER_BORN_PRODUCT_ISSUE.id },
      data: { status: 'RESOLVED', resolvedBy: 'operator-1' },
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        action: 'integration.mapping.resolved',
        entity: 'IntegrationMapping',
        entityId: 'mapping-1',
      },
    });
    // Uma transacao so, e nenhuma avaliacao completa fingindo baseline.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.integrationSyncRun.findMany).not.toHaveBeenCalled();
    expect(
      tx.integrationReconciliationAssessment.create,
    ).not.toHaveBeenCalled();
  });

  it('descobre o adapter ANTES de escrever: sem adapter, nada e gravado', async () => {
    const { tx, registry, service } = harness();
    registry.get.mockImplementation(() => {
      throw new Error('Adapter indisponivel para ifood v1.');
    });

    await expect(mapOrderBornIssue(service)).rejects.toThrow(
      'Adapter indisponivel para ifood v1.',
    );
    expect(tx.integrationMapping.create).not.toHaveBeenCalled();
    expect(tx.integrationReconciliationIssue.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('IntegrationReconciliationService.reconcile sem baseline reconciliavel', () => {
  it('continua recusando a avaliacao completa em vez de afirmar completude', async () => {
    const { tx, service } = harness();

    await expect(
      service.reconcile(TENANT_ID, BRANCH_ID, CONNECTION_ID),
    ).rejects.toThrow(new ConflictException(NO_BASELINE_MESSAGE));
    expect(
      tx.integrationReconciliationAssessment.create,
    ).not.toHaveBeenCalled();
  });
});

describe('IntegrationReconciliationService.mapIssue nos dois sentidos do predicado', () => {
  // O outro lado da tabela de `hasReconcilableBaseline`: um adapter COM
  // baseline continua recebendo a avaliacao completa depois de mapear. Sem
  // este caso, desligar o `reconcile()` para todo adapter passaria calado.
  it('com baseline, grava o vinculo e devolve a avaliacao completa', async () => {
    const { tx, service } = harness(new FixtureBrPosAdapter());
    const assessment = { gatePassed: true, coverage: 1 };
    const reconcile = jest
      .spyOn(service, 'reconcile')
      .mockResolvedValue(assessment as never);

    const result = await mapOrderBornIssue(service);

    expect(tx.integrationMapping.create).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledWith(TENANT_ID, BRANCH_ID, CONNECTION_ID);
    expect(result.assessment).toBe(assessment);
  });

  it('sem baseline, a avaliacao completa nem e chamada', async () => {
    const { service } = harness();
    const reconcile = jest.spyOn(service, 'reconcile');

    const result = await mapOrderBornIssue(service);

    expect(reconcile).not.toHaveBeenCalled();
    expect(result.assessment).toBeNull();
  });
});

describe('hasReconcilableBaseline', () => {
  it.each<[string, AdapterStreams, boolean]>([
    ['o adapter REAL do iFood', new IfoodAdapter(), false],
    ['um adapter igual ao iFood', IFOOD_LIKE_ADAPTER, false],
    [
      'baseline sem contrato de stream correspondente',
      MISMATCHED_BASELINE_ADAPTER,
      false,
    ],
    ['fixture-br-pos', new FixtureBrPosAdapter(), true],
    ['csv-br-pos', new CsvBrPosAdapter(), true],
    ['nuvem-fiscal', new NuvemFiscalAdapter(), true],
  ])('%s -> %s', (_label, adapter, expected) => {
    expect(hasReconcilableBaseline(adapter)).toBe(expected);
  });

  // O predicado e derivado da condicao do 409 de `currentRecords`: quando ele
  // diz "nao", a avaliacao completa TEM de recusar do mesmo jeito. Se alguem
  // mudar um sem o outro, esta tabela reprova.
  it.each<[string, AdapterStreams]>([
    ['um adapter igual ao iFood', IFOOD_LIKE_ADAPTER],
    [
      'baseline sem contrato de stream correspondente',
      MISMATCHED_BASELINE_ADAPTER,
    ],
  ])(
    'falso equivale ao 409 da avaliacao completa: %s',
    async (_label, adapter) => {
      const { tx, service } = harness(adapter);

      expect(hasReconcilableBaseline(adapter)).toBe(false);
      await expect(
        service.reconcile(TENANT_ID, BRANCH_ID, CONNECTION_ID),
      ).rejects.toThrow(new ConflictException(NO_BASELINE_MESSAGE));
      expect(
        tx.integrationReconciliationAssessment.create,
      ).not.toHaveBeenCalled();
    },
  );
});
