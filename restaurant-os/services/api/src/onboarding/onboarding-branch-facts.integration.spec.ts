import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { OnboardingStepStatus, ProductType } from '@prisma/client';
import {
  findDefaultStation,
  saleAvailabilityBlocker,
} from '../products/sale-availability';
import { AuditLogService } from '../audit/audit.service';
import type { EntitlementsService } from '../commercial/entitlements.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { OnboardingService } from './onboarding.service';
import { FiscalReadinessService } from '../fiscal/fiscal-readiness.service';

jest.setTimeout(60_000);

/**
 * ONB-ASSISTED-002 — os verificadores de sistema que leem a FILIAL, contra
 * banco real.
 *
 * O defeito que originou este arquivo: `branch_operations` e `payments_setup`
 * exigiam uma linha de `BranchSettings` que o provisionamento nunca criava, e a
 * unica frase de reprovacao ("Configure a filial e salve o mapa do salao")
 * misturava tres causas diferentes. A conta nova ficava bloqueada por um
 * pre-requisito invisivel, com uma mensagem que apontava para o lugar errado.
 *
 * Invariantes provados aqui:
 *  (A) RECONCILIACAO — a linha de configuracoes deixa de ser pre-requisito
 *      fantasma: o verificador garante a linha (mesma receita usada pelo resto
 *      do sistema) em vez de reprovar por ausencia dela.
 *  (B) UMA FRASE POR CAUSA — sem filial, sem planta e nao-revisado produzem
 *      mensagens distintas, cada uma nomeando o gesto que resolve.
 *  (C) REVISAO DE PAGAMENTOS E REVISAO — depois que a conta passou a nascer com
 *      `BranchSettings`, "a linha existe" nao prova mais nada; o que aprova a
 *      etapa e a gravacao registrada por `updateBranchSettings`.
 */

describe('onboarding — verificadores de filial (ONB-ASSISTED-002)', () => {
  let fixtures: PrismaService;
  let guarded: PrismaService;
  let service: OnboardingService;
  const tenantContext = new TenantContextService();
  const tenantIds = new Set<string>();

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
    // Fixture sem guard; servico sob prova com guard `enforce`, como em
    // producao — um escopo ausente no fluxo real continua reprovando.
    fixtures = new PrismaService(configService(databaseUrl, 'off'));
    guarded = new PrismaService(configService(databaseUrl, 'enforce'));
    await fixtures.onModuleInit();
    await guarded.onModuleInit();
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({ enabled: true }),
    } as unknown as EntitlementsService;
    service = new OnboardingService(
      guarded,
      entitlements,
      new AuditLogService(guarded),
      new FiscalReadinessService(guarded),
    );
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    const ids = [...tenantIds];
    await fixtures.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await fixtures.onboardingStep.deleteMany({
      where: { tenantId: { in: ids } },
    });
    await fixtures.onboardingRun.deleteMany({
      where: { tenantId: { in: ids } },
    });
    await fixtures.tenant.deleteMany({ where: { id: { in: ids } } });
    tenantIds.clear();
  });

  afterAll(async () => {
    await fixtures.onModuleDestroy();
    await guarded.onModuleDestroy();
  });

  it('filial sem planta: a etapa bloqueia nomeando o mapa, e a linha de configuracoes deixa de ser pre-requisito fantasma', async () => {
    const account = await seedAccount();

    const blocked = await verify(account, 'branch_operations');
    expect(blocked.status).toBe(OnboardingStepStatus.BLOCKED);
    // A causa nomeada e a planta — nao mais a frase unica que acusava filial,
    // configuracoes e mapa ao mesmo tempo.
    expect(blocked.evidence.verifier).toBe('branch.operations.v2');
    expect(blocked.evidence.summary).toContain('mapa do salao');
    expect(blocked.evidence.facts.settingsConfigured).toBe(true);
    expect(blocked.evidence.facts.floorMapId).toBeNull();

    // O verificador RECONCILIOU a conta antiga em vez de cobrar dela algo que
    // ela nunca teve como ter: a linha existe agora, com a regionalizacao da
    // propria filial.
    const settings = await fixtures.branchSettings.findUniqueOrThrow({
      where: {
        tenantId_branchId: {
          tenantId: account.tenantId,
          branchId: account.branchId,
        },
      },
      select: { timezone: true, currency: true, locale: true },
    });
    expect(settings).toEqual({
      timezone: account.branch.timezone,
      currency: account.branch.currency,
      locale: account.branch.locale,
    });

    // Com a planta salva, a mesma etapa passa — e nao criou uma segunda linha.
    await fixtures.floorMap.create({
      data: {
        tenantId: account.tenantId,
        branchId: account.branchId,
        name: 'Salao ONB-ASSISTED-002',
        isActive: true,
        data: { areas: [], objects: [] },
      },
    });
    const passed = await verify(account, 'branch_operations');
    expect(passed.status).toBe(OnboardingStepStatus.COMPLETED);
    expect(passed.evidence.summary).toContain('encontrados');
    await expect(
      fixtures.branchSettings.count({ where: { tenantId: account.tenantId } }),
    ).resolves.toBe(1);
  });

  it('conta sem nenhuma filial recebe a frase da filial, nao a do mapa', async () => {
    const account = await seedAccount({ withBranch: false });

    const blocked = await verify(account, 'branch_operations');
    expect(blocked.status).toBe(OnboardingStepStatus.BLOCKED);
    expect(blocked.evidence.summary).toContain('Nenhuma filial encontrada');
    expect(blocked.evidence.facts.branchId).toBeNull();
    expect(blocked.evidence.facts.settingsConfigured).toBe(false);
  });

  it('pagamentos: a linha de fabrica nao aprova a etapa; a gravacao revisada aprova', async () => {
    const account = await seedAccount();
    // Espelha o que o provisionamento passou a fazer nesta onda: a conta nova
    // nasce COM a linha, nos valores de fabrica. Se "a linha existe" bastasse,
    // esta etapa obrigatoria passaria sozinha no segundo zero da conta.
    await fixtures.branchSettings.create({
      data: { tenantId: account.tenantId, branchId: account.branchId },
    });

    const blocked = await verify(account, 'payments_setup');
    expect(blocked.status).toBe(OnboardingStepStatus.BLOCKED);
    expect(blocked.evidence.verifier).toBe('payments.settings.v2');
    expect(blocked.evidence.summary).toContain('valores de fabrica');
    expect(blocked.evidence.facts.configured).toBe(true);
    expect(blocked.evidence.facts.reviewedSaves).toBe(0);

    // O fato que a etapa pede e a revisao — o registro que `updateBranchSettings`
    // grava ao salvar as politicas da filial.
    await fixtures.auditLog.create({
      data: {
        tenantId: account.tenantId,
        branchId: account.branchId,
        userId: account.userId,
        action: 'settings.branch.updated',
        entity: 'BranchSettings',
        entityId: randomUUID(),
        metadata: { changedFields: ['allowOverpayment'] },
      },
    });
    const passed = await verify(account, 'payments_setup');
    expect(passed.status).toBe(OnboardingStepStatus.COMPLETED);
    expect(passed.evidence.facts.reviewedSaves).toBe(1);
    expect(passed.evidence.summary).toContain('revisadas e salvas');
  });

  type Account = Awaited<ReturnType<typeof seedAccount>>;

  it.each([
    { name: 'inactive product', isActive: false, passes: false },
    { name: 'unavailable product', isAvailable: false, passes: false },
    { name: 'inactive category', categoryActive: false, passes: false },
    { name: 'inactive station', stationActive: false, passes: false },
    // Sem praca so trava quando a filial nao tem nenhuma ativa.
    { name: 'missing station, none in branch', station: false, passes: false },
    {
      name: 'missing station, another active in branch',
      station: false,
      otherStationActive: true,
      passes: true,
    },
    {
      name: 'missing station, another inactive in branch',
      station: false,
      otherStationActive: false,
      passes: false,
    },
    { name: 'minimum valid product', passes: true },
    {
      name: 'service without station',
      station: false,
      type: ProductType.SERVICE,
      passes: true,
    },
    {
      name: 'street without station',
      station: false,
      street: true,
      passes: true,
    },
    {
      name: 'street inactive linked station',
      stationActive: false,
      street: true,
      passes: false,
    },
    { name: 'uncategorized canonical sale', category: false, passes: true },
  ])('catalog availability matches direct sale: $name', async (scenario) => {
    const account = await seedAccount();
    const scope = { tenantId: account.tenantId, branchId: account.branchId };
    if (scenario.street)
      await fixtures.user.update({
        where: { id: account.userId },
        data: { operationalView: 'STREET' },
      });
    const category =
      scenario.category === false
        ? null
        : await fixtures.category.create({
            data: {
              ...scope,
              name: 'Categoria',
              isActive: scenario.categoryActive ?? true,
            },
          });
    const station =
      scenario.station === false
        ? null
        : await fixtures.kitchenStation.create({
            data: {
              ...scope,
              name: 'Praca',
              isActive: scenario.stationActive ?? true,
            },
          });
    if (scenario.otherStationActive !== undefined) {
      await fixtures.kitchenStation.create({
        data: {
          ...scope,
          name: 'Outra',
          isActive: scenario.otherStationActive,
        },
      });
    }
    const product = await fixtures.product.create({
      data: {
        ...scope,
        name: 'Produto',
        priceCents: 1000,
        categoryId: category?.id,
        kitchenStationId: station?.id,
        type: scenario.type ?? ProductType.SIMPLE,
        isActive: scenario.isActive ?? true,
        isAvailable: scenario.isAvailable ?? true,
      },
      include: { category: true, kitchenStation: true },
    });
    const canonicalPasses =
      saleAvailabilityBlocker(
        product,
        scenario.street ?? false,
        await findDefaultStation(fixtures, scope),
      ) === null;
    expect(canonicalPasses).toBe(scenario.passes);
    const result = await verify(account, 'catalog');
    expect(result.status).toBe(
      canonicalPasses
        ? OnboardingStepStatus.COMPLETED
        : OnboardingStepStatus.BLOCKED,
    );
    expect(result.evidence.verifier).toBe('catalog.availability.v2');
  });

  /** Roda uma verificacao ponta a ponta e devolve a etapa carimbada. */
  async function verify(account: Account, key: string) {
    const run = await tenantContext.runWithTenant(account.tenantId, () =>
      service.start({
        tenantId: account.tenantId,
        branchId: account.branchIdOrNull,
        ownerId: account.userId,
      }),
    );
    const updated = await tenantContext.runWithTenant(account.tenantId, () =>
      service.verifyStep({
        tenantId: account.tenantId,
        branchId: account.branchIdOrNull,
        runId: run.id,
        key,
        actorId: account.userId,
      }),
    );
    const step = updated.steps.find((entry) => entry.key === key);
    if (!step) throw new Error(`Etapa ${key} ausente no run`);
    return {
      status: step.status,
      evidence: step.evidence as unknown as {
        verifier: string;
        summary: string;
        facts: Record<string, unknown>;
      },
    };
  }

  /**
   * Conta no estado em que o defeito aparecia: filial criada, SEM linha de
   * configuracoes e sem planta — exatamente o que o provisionamento deixava
   * antes desta onda.
   */
  async function seedAccount(options: { withBranch?: boolean } = {}) {
    const withBranch = options.withBranch ?? true;
    const suffix = randomUUID();
    const tenant = await fixtures.tenant.create({
      data: { name: `Conta verificador ${suffix}`, slug: `verif-${suffix}` },
    });
    tenantIds.add(tenant.id);
    const branch = withBranch
      ? await fixtures.branch.create({
          data: {
            tenantId: tenant.id,
            name: 'Matriz',
            slug: `matriz-${suffix}`,
          },
          select: {
            id: true,
            timezone: true,
            currency: true,
            locale: true,
          },
        })
      : null;
    const user = await fixtures.user.create({
      data: {
        tenantId: tenant.id,
        branchId: branch?.id ?? null,
        name: 'Dona Fundadora',
        email: `owner-${suffix}@mawall.invalid`,
        passwordHash: 'sentinela-nao-utilizavel',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    return {
      tenantId: tenant.id,
      branchId: branch?.id ?? '',
      branchIdOrNull: branch?.id ?? null,
      branch: {
        timezone: branch?.timezone ?? '',
        currency: branch?.currency ?? '',
        locale: branch?.locale ?? '',
      },
      userId: user.id,
    };
  }
});

function configService(
  databaseUrl: string,
  tenantGuardMode: 'off' | 'enforce',
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'TENANT_GUARD_MODE') return tenantGuardMode;
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
