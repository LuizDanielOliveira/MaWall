import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma, ProvisionAttemptStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { IdentityActionService } from '../auth/identity-action.service';
import { SEED_ROLES, seedRolePermissionKeys } from '../auth/rbac-catalog';
import { CommercialProvisioningService } from '../commercial/commercial-provisioning.service';
import type { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { resolveFactoryRoles } from './factory-roles';
import { TenantsService } from './tenants.service';

jest.setTimeout(60_000);

/**
 * ONB-ASSISTED-001 — provisionamento assistido idempotente por chave de run.
 *
 * Invariantes contra banco real, com DUAS conexoes independentes:
 *  (A) CORRIDA — duas conexoes com a mesma `onboardingRunId` convergem para UM
 *      tenant; a perdedora reverte a transacao inteira (sem orfaos) e recebe o
 *      tenant original do vencedor.
 *  (B) REPLAY — a mesma chave apos o commit devolve o tenant original, sem
 *      duplicar subscription/branch/owner; o convite e reemitido mantendo UM
 *      token valido.
 *  (C) JOURNAL — cada etapa do run fica registrada com timestamp e ator.
 *  (D) ROLLBACK — apenas provisionamento nunca ativado e removivel; conta
 *      ativada e fail-closed e o journal registra o desfecho.
 *  (E) POSTURA DE FABRICA — o clone dos cargos aplica a segregacao de funcao no
 *      caixa: a conta nova nasce com o Caixa SEM `cash_register.adjust` mesmo
 *      que a conta-modelo (mundo pre-separacao) tenha a chave.
 *  (F) INTERRUPCAO — falha no meio da transacao nao deixa conta meio-criada, e
 *      um POST que commitou depois de o cliente desistir continua enderecavel:
 *      o 409 da repeticao devolve a chave do run que criou a conta.
 */

/**
 * O Caixa da conta-modelo, na forma que a migracao compativel deixa: quem tinha
 * `cash_register.manage` recebeu `withdraw` e `adjust`.
 */
const CAIXA_TEMPLATE_KEYS = [
  'cash_register.view',
  'cash_register.manage',
  'cash_register.withdraw',
  'cash_register.adjust',
] as const;

/**
 * Cargo que SO o tenant mais antigo tem. Ele e a prova direta de que a conta
 * nova nao copia mais o vizinho: se a consulta por `createdAt asc` voltar, este
 * cargo reaparece na conta recem-criada.
 */
const TEMPLATE_ONLY_ROLE_KEY = 'cargo-inventado-pelo-vizinho';

const EXPECTED_JOURNAL_STEPS = [
  'run.accepted',
  'tenant.created',
  'trial.provisioned',
  'branch.created',
  'branch_settings.created',
  'floor_map.seeded',
  'roles.cloned',
  'owner.created',
  'owner_role.assigned',
  'invite.issued',
  'run.completed',
];

describe('provisionamento assistido — idempotencia, journal e rollback', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let guardedPrismaA: PrismaService;
  let guardedPrismaB: PrismaService;
  let config: ConfigService;
  let templateTenantId: string;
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
    config = configService(databaseUrl);
    const fixtureConfig = configService(databaseUrl, 'off');
    prismaA = new PrismaService(fixtureConfig);
    prismaB = new PrismaService(fixtureConfig);
    guardedPrismaA = new PrismaService(config);
    guardedPrismaB = new PrismaService(config);
    await prismaA.onModuleInit();
    await prismaB.onModuleInit();
    await guardedPrismaA.onModuleInit();
    await guardedPrismaB.onModuleInit();
    templateTenantId = await seedTemplateTenant(prismaA);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    if (tenantIds.size > 0) {
      const ids = [...tenantIds];
      await prismaA.provisionAttempt.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.onboardingRun.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.tenantSubscription.deleteMany({
        where: { tenantId: { in: ids } },
      });
      await prismaA.tenant.deleteMany({ where: { id: { in: ids } } });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prismaA.tenant.deleteMany({ where: { id: templateTenantId } });
    await prismaA.onModuleDestroy();
    await prismaB.onModuleDestroy();
    await guardedPrismaA.onModuleDestroy();
    await guardedPrismaB.onModuleDestroy();
  });

  it('catalogo global incompleto: duas conexoes leem as mesmas lacunas e convergem sem trocar ids ou metadados', async () => {
    // Isola somente o catálogo desta disputa. Nenhuma Permission da suite ou
    // cargo do tenant vizinho precisa ser apagado para produzir a lacuna.
    const schema = `mawall_test_factory_${randomUUID().replace(/-/g, '')}`;
    const isolatedUrl = new URL(process.env.DATABASE_URL as string);
    isolatedUrl.searchParams.set('schema', schema);
    const fixtureConfig = configService(isolatedUrl.toString(), 'off');
    const firstClient = new PrismaService(fixtureConfig);
    const secondClient = new PrismaService(fixtureConfig);
    await prismaA.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    let barrierTimeout: ReturnType<typeof setTimeout> | undefined;

    try {
      await prismaA.$executeRawUnsafe(
        `CREATE TABLE "${schema}"."Permission" (LIKE "Permission" INCLUDING ALL)`,
      );
      await firstClient.onModuleInit();
      await secondClient.onModuleInit();
      const existing = await firstClient.permission.create({
        data: {
          id: randomUUID(),
          key: 'system.access',
          name: 'Nome existente preservado',
          module: 'modulo-existente',
          description: 'Metadados que o provisionamento não pode sobrescrever',
        },
      });

      const initialReads: Array<Array<{ id: string; key: string }>> = [];
      let releaseBarrier: () => void = () => undefined;
      const bothRead = new Promise<void>((resolve, reject) => {
        releaseBarrier = resolve;
        barrierTimeout = setTimeout(
          () =>
            reject(
              new Error(
                'As duas conexões não alcançaram a barreira de leitura',
              ),
            ),
          5_000,
        );
      });
      const synchronizeFirstRead = (client: PrismaService) => {
        let firstRead = true;
        return client.$extends({
          query: {
            permission: {
              async findMany({ args, query }) {
                const rows = await query(args);
                if (firstRead) {
                  firstRead = false;
                  initialReads.push(rows);
                  if (initialReads.length === 2) releaseBarrier();
                  await bothRead;
                }
                return rows;
              },
            },
          },
        });
      };

      // allSettled impede que uma perdedora deixe a vencedora escrevendo
      // depois da limpeza ou durante o próximo teste.
      const results = await Promise.allSettled([
        resolveFactoryRoles(synchronizeFirstRead(firstClient)),
        resolveFactoryRoles(synchronizeFirstRead(secondClient)),
      ]);
      expect(initialReads).toEqual([
        [{ id: existing.id, key: existing.key }],
        [{ id: existing.id, key: existing.key }],
      ]);
      expect(results.map((result) => result.status)).toEqual([
        'fulfilled',
        'fulfilled',
      ]);
      if (
        results[0].status !== 'fulfilled' ||
        results[1].status !== 'fulfilled'
      ) {
        throw new Error('A disputa real do catálogo não convergiu');
      }
      expect(results[1].value).toEqual(results[0].value);

      const persisted = await firstClient.permission.findMany();
      const wanted = [
        ...new Set(SEED_ROLES.flatMap((role) => [...role.permissions])),
      ];
      expect(persisted.map((row) => row.key).sort()).toEqual(wanted.sort());
      const persistedIds = new Map(persisted.map((row) => [row.key, row.id]));
      for (const definition of SEED_ROLES) {
        expect(
          results[0].value.roles.find((role) => role.key === definition.key)
            ?.permissions,
        ).toEqual(
          definition.permissions.map((key) => ({
            permissionId: persistedIds.get(key),
          })),
        );
      }
      expect(persisted.find((row) => row.id === existing.id)).toEqual(existing);
      await expect(resolveFactoryRoles(secondClient)).resolves.toEqual(
        results[0].value,
      );
      await expect(firstClient.permission.count()).resolves.toBe(wanted.length);
    } finally {
      clearTimeout(barrierTimeout);
      await firstClient.onModuleDestroy();
      await secondClient.onModuleDestroy();
      await prismaA.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    }
  });

  it('corrida: duas conexoes com a mesma chave convergem para UM tenant, sem orfaos', async () => {
    const serviceA = tenantsService(guardedPrismaA, config);
    const serviceB = tenantsService(guardedPrismaB, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const [first, second] = await Promise.all([
      serviceA.provision(input, 'admin@mawall.invalid'),
      serviceB.provision(input, 'admin@mawall.invalid'),
    ]);
    tenantIds.add(first.id);
    tenantIds.add(second.id);

    // As duas chamadas devolvem o MESMO tenant.
    expect(second.id).toBe(first.id);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);

    // Exatamente um de cada recurso: nada duplicado, nada orfao.
    await expect(
      prismaA.provisionAttempt.count({
        where: { onboardingRunId, tenantId: first.id },
      }),
    ).resolves.toBe(1);
    await expect(
      prismaA.user.count({ where: { email: input.ownerEmail } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.tenantSubscription.count({ where: { tenantId: first.id } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.branch.count({ where: { tenantId: first.id } }),
    ).resolves.toBe(1);
    // A perdedora nao deixou um segundo tenant com slug derivado do mesmo nome.
    await expect(
      prismaA.tenant.count({
        where: { slug: { startsWith: first.slug.slice(0, 20) } },
      }),
    ).resolves.toBe(1);
  });

  it('runs distintos criam duas contas usando os mesmos ids globais sem alterar cargos existentes', async () => {
    const templateBefore = await prismaA.role.findMany({
      where: { tenantId: templateTenantId },
      include: { permissions: { orderBy: { permissionId: 'asc' } } },
      orderBy: { id: 'asc' },
    });
    const permissionsBefore = await prismaA.permission.findMany({
      orderBy: { key: 'asc' },
    });
    const inputs = [
      provisionInput(`run-${randomUUID()}`),
      provisionInput(`run-${randomUUID()}`),
    ];
    const results = await Promise.allSettled([
      tenantsService(guardedPrismaA, config).provision(
        inputs[0],
        'admin@mawall.invalid',
      ),
      tenantsService(guardedPrismaB, config).provision(
        inputs[1],
        'admin@mawall.invalid',
      ),
    ]);
    for (const result of results) {
      if (result.status === 'fulfilled') tenantIds.add(result.value.id);
    }
    expect(results.map((result) => result.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    if (
      results[0].status !== 'fulfilled' ||
      results[1].status !== 'fulfilled'
    ) {
      throw new Error('Os dois runs independentes não foram provisionados');
    }
    const tenants = results.map((result) => {
      if (result.status !== 'fulfilled')
        throw new Error('Provisionamento incompleto');
      return result.value;
    });
    expect(tenants[0].id).not.toBe(tenants[1].id);
    expect(tenants.map((tenant) => tenant.replayed)).toEqual([false, false]);
    const persisted = await prismaA.permission.findMany({
      orderBy: { key: 'asc' },
    });
    const persistedById = new Map(persisted.map((row) => [row.id, row]));
    for (const existing of permissionsBefore)
      expect(persistedById.get(existing.id)).toEqual(existing);
    const idByKey = new Map(persisted.map((row) => [row.key, row.id]));
    for (const tenant of tenants) {
      const roles = await prismaA.role.findMany({
        where: { tenantId: tenant.id },
        include: { permissions: true },
      });
      expect(roles).toHaveLength(SEED_ROLES.length);
      for (const definition of SEED_ROLES) {
        expect(
          roles
            .find((role) => role.key === definition.key)
            ?.permissions.map((row) => row.permissionId)
            .sort(),
        ).toEqual(definition.permissions.map((key) => idByKey.get(key)).sort());
      }
    }
    await expect(
      prismaA.role.findMany({
        where: { tenantId: templateTenantId },
        include: { permissions: { orderBy: { permissionId: 'asc' } } },
        orderBy: { id: 'asc' },
      }),
    ).resolves.toEqual(templateBefore);
  });

  it('replay apos o commit devolve o tenant original e reemite o convite mantendo UM token valido', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const original = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(original.id);
    expect(original.replayed).toBe(false);
    expect(original.activation?.actionUrl).toContain('token=');

    const replay = await service.provision(input, 'admin@mawall.invalid');
    expect(replay.id).toBe(original.id);
    expect(replay.replayed).toBe(true);
    expect(replay.onboardingRunId).toBe(onboardingRunId);
    // Convite reemitido: um novo link valido, o anterior revogado.
    expect(replay.activation?.actionUrl).toContain('token=');
    const owner = await prismaA.user.findUniqueOrThrow({
      where: { email: input.ownerEmail },
      select: { id: true },
    });
    await expect(
      prismaA.accountActionToken.count({
        where: {
          userId: owner.id,
          type: 'OWNER_INVITE',
          consumedAt: null,
          revokedAt: null,
        },
      }),
    ).resolves.toBe(1);

    // Journal do run: etapas ordenadas, cada uma com timestamp e ator.
    const attempt = await prismaA.provisionAttempt.findUniqueOrThrow({
      where: { onboardingRunId },
      select: { tenantId: true, journal: true, status: true },
    });
    expect(attempt.status).toBe(ProvisionAttemptStatus.COMPLETED);
    const journal = attempt.journal as Array<{
      step: string;
      at: string;
      actor: string;
    }>;
    expect(journal.map((entry) => entry.step)).toEqual([
      ...EXPECTED_JOURNAL_STEPS,
      'invite.reissued',
    ]);
    for (const entry of journal) {
      expect(Number.isFinite(new Date(entry.at).getTime())).toBe(true);
      expect(entry.actor).toBe('admin@mawall.invalid');
    }

    // Nada foi duplicado pelo replay.
    await expect(
      prismaA.user.count({ where: { tenantId: original.id } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.tenantSubscription.count({ where: { tenantId: original.id } }),
    ).resolves.toBe(1);
    // Inclusive a linha operacional da filial: o `upsert` do provisionamento e
    // idempotente, e reprovisionar nao pode gerar uma segunda.
    await expect(
      prismaA.branchSettings.count({ where: { tenantId: original.id } }),
    ).resolves.toBe(1);
  });

  it('conta nova nasce com o kit operacional completo (planta com FloorObject vinculado, estacoes, cargos, trial)', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const result = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(result.id);

    const branch = await prismaA.branch.findFirstOrThrow({
      where: { tenantId: result.id },
      select: { id: true, timezone: true, currency: true, locale: true },
    });

    // Configuracoes operacionais da filial: a conta NASCE com a linha, com a
    // mesma receita de `ensureBranchSettings` (regionalizacao lida da filial).
    // Sem ela os verificadores de onboarding cobravam da conta nova um
    // pre-requisito que o proprio provisionamento nunca criava.
    const settings = await prismaA.branchSettings.findUniqueOrThrow({
      where: {
        tenantId_branchId: { tenantId: result.id, branchId: branch.id },
      },
      select: { timezone: true, currency: true, locale: true },
    });
    expect(settings).toEqual({
      timezone: branch.timezone,
      currency: branch.currency,
      locale: branch.locale,
    });

    // Planta: mapa ativo + area + 8 mesas, e — o que faltava ate esta onda —
    // um FloorObject VINCULADO por mesa mais os fixos (bar/cozinha/entrada).
    // Sem as linhas, a conta nova dependia da geometria legada de
    // `FloorMap.data` e nao tinha a forma do gabarito de conta nova.
    const map = await prismaA.floorMap.findFirstOrThrow({
      where: { tenantId: result.id, branchId: branch.id, isActive: true },
      select: { id: true, version: true },
    });
    expect(map.version).toBe(1);
    await expect(
      prismaA.floorArea.count({ where: { floorMapId: map.id } }),
    ).resolves.toBe(1);
    const tables = await prismaA.restaurantTable.findMany({
      where: { tenantId: result.id, branchId: branch.id },
      select: { id: true },
    });
    expect(tables).toHaveLength(8);
    const objects = await prismaA.floorObject.findMany({
      where: { floorMapId: map.id },
      select: { type: true, tableId: true },
    });
    const tableObjects = objects.filter((object) => object.type === 'table');
    expect(new Set(tableObjects.map((object) => object.tableId))).toEqual(
      new Set(tables.map((table) => table.id)),
    );
    expect(
      objects
        .filter((object) => object.type !== 'table')
        .map((object) => object.type)
        .sort(),
    ).toEqual(['bar', 'entrance', 'kitchen']);

    // Restante do kit: estacoes de producao, cargos clonados, dono e trial.
    await expect(
      prismaA.kitchenStation.count({ where: { branchId: branch.id } }),
    ).resolves.toBe(2);
    await expect(
      prismaA.role.count({ where: { tenantId: result.id } }),
    ).resolves.toBeGreaterThan(0);
    await expect(
      prismaA.user.count({ where: { tenantId: result.id } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.tenantSubscription.count({ where: { tenantId: result.id } }),
    ).resolves.toBe(1);
  });

  /**
   * (F1) A metade "ou o rollback e integral" do invariante de interrupcao.
   *
   * A falha e injetada no ULTIMO instante util da transacao — depois de tenant,
   * trial, filial, configuracoes da filial, planta, cargos e dono ja escritos.
   * E o pior momento possivel para a conexao cair, e e exatamente o momento em
   * que uma conta meio-criada seria mais convincente.
   */
  it('interrupcao no meio da transacao nao deixa conta meio-criada, e a mesma chave retoma do zero', async () => {
    const { service, identity } = tenantsServiceParts(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    jest.spyOn(identity, 'issueWithin').mockImplementationOnce(() => {
      throw new Error('conexao caiu ao emitir o convite');
    });
    await expect(
      service.provision(input, 'admin@mawall.invalid'),
    ).rejects.toThrow('conexao caiu ao emitir o convite');

    // Nada meio-criado: nem conta, nem dono, nem filial, nem configuracoes da
    // filial, nem registro do run.
    await expect(
      prismaA.tenant.count({ where: { name: input.name } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.user.count({ where: { email: input.ownerEmail } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.branch.count({ where: { tenant: { name: input.name } } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.branchSettings.count({
        where: { branch: { tenant: { name: input.name } } },
      }),
    ).resolves.toBe(0);
    await expect(
      prismaA.provisionAttempt.count({ where: { onboardingRunId } }),
    ).resolves.toBe(0);

    // E a MESMA chave retoma: como nada sobreviveu, o run nasce agora inteiro —
    // um tenant, um dono, uma linha de configuracoes, um convite valido.
    const retomado = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(retomado.id);
    expect(retomado.replayed).toBe(false);
    expect(retomado.activation?.actionUrl).toContain('token=');
    await expect(
      prismaA.provisionAttempt.count({ where: { onboardingRunId } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.user.count({ where: { email: input.ownerEmail } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.branchSettings.count({ where: { tenantId: retomado.id } }),
    ).resolves.toBe(1);
  });

  /**
   * (F2) A metade "ou existe um jeito de enxergar/retomar a tentativa".
   *
   * O caso de campo: o console aborta em 25s, o servidor tem ate 30s e COMMITA
   * a conta depois. A resposta — com a chave do run e o link de ativacao de uso
   * unico — foi para o lixo. O operador repete o formulario identico.
   *
   * Sem a chave, o servidor NAO cria duplicata: recusa. O que muda nesta onda e
   * que a recusa deixou de ser um beco — ela devolve a chave do run que criou a
   * conta, e com essa chave o mesmo POST vira replay (conta original + convite
   * novo) e o journal fica enderecavel.
   */
  it('POST que commitou depois do cliente desistir: a repeticao recusa sem duplicar e devolve a chave do run', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const suffix = randomUUID();
    // Sem `onboardingRunId`: e assim que o console envia hoje.
    const form = {
      name: `Conta Interrompida ${suffix}`,
      ownerName: 'Dona Fundadora',
      ownerEmail: `owner-${suffix}@mawall.invalid`,
    };

    const perdido = await service.provision(form, 'admin@mawall.invalid');
    tenantIds.add(perdido.id);

    const erro = await service
      .provision(form, 'admin@mawall.invalid')
      .then(() => null)
      .catch((caught: unknown) => caught);
    expect(erro).toBeInstanceOf(ConflictException);
    const payload = (erro as ConflictException).getResponse() as Record<
      string,
      unknown
    >;
    expect(payload).toMatchObject({
      code: 'PROVISION_OWNER_EMAIL_TAKEN',
      onboardingRunId: perdido.onboardingRunId,
      tenantId: perdido.id,
      tenantName: perdido.name,
      runStatus: ProvisionAttemptStatus.COMPLETED,
    });

    // A segunda tentativa nao criou nada: um tenant, um dono, um run.
    await expect(
      prismaA.tenant.count({ where: { name: form.name } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.user.count({ where: { email: form.ownerEmail } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.provisionAttempt.count({ where: { tenantId: perdido.id } }),
    ).resolves.toBe(1);

    // Com a chave que o proprio 409 entregou, a conta orfa volta a ser
    // alcancavel: journal legivel e convite de ativacao novo.
    // O escopo aqui existe porque em producao a leitura chega dentro do escopo
    // aberto pela requisicao autenticada do super-admin.
    const chave = String(payload.onboardingRunId);
    await expect(
      new TenantContextService().runWithTenant(perdido.id, () =>
        service.provisionRun(chave),
      ),
    ).resolves.toMatchObject({
      tenantId: perdido.id,
      status: ProvisionAttemptStatus.COMPLETED,
    });
    const retomado = await service.provision(
      { ...form, onboardingRunId: chave },
      'admin@mawall.invalid',
    );
    expect(retomado.id).toBe(perdido.id);
    expect(retomado.replayed).toBe(true);
    expect(retomado.activation?.actionUrl).toContain('token=');
    await expect(
      prismaA.tenant.count({ where: { name: form.name } }),
    ).resolves.toBe(1);
  });

  it('replay aborta a reemissao se o titular ativa a conta durante a transacao (TOCTOU)', async () => {
    const { service, identity } = tenantsServiceParts(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const original = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(original.id);
    const owner = await prismaA.user.findUniqueOrThrow({
      where: { email: input.ownerEmail },
      select: { id: true, tenantId: true },
    });

    // Injeta a ativacao concorrente NO MEIO da transacao de reemissao: em outra
    // conexao (commit imediato), o titular consome o convite — senha definida e
    // tokens revogados, como o complete() faz — logo antes de o replay criar o
    // token novo. O snapshot pre-transacao do replay ja leu "sem senha".
    const realIssueWithin = identity.issueWithin.bind(identity);
    jest.spyOn(identity, 'issueWithin').mockImplementation(async (tx, args) => {
      await prismaB.user.updateMany({
        where: { tenantId: owner.tenantId, id: owner.id },
        data: { passwordConfiguredAt: new Date() },
      });
      await prismaB.accountActionToken.updateMany({
        where: { userId: owner.id, consumedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return realIssueWithin(tx, args);
    });

    const replay = await service.provision(input, 'admin@mawall.invalid');
    expect(replay.id).toBe(original.id);
    expect(replay.replayed).toBe(true);
    // A conta ja e do titular: reemitir agora criaria um link vivo capaz de
    // sobrescrever a senha recem-definida. O replay devolve SEM convite.
    expect(replay.activation).toBeNull();
    await expect(
      prismaA.accountActionToken.count({
        where: { userId: owner.id, consumedAt: null, revokedAt: null },
      }),
    ).resolves.toBe(0);
    // A transacao de reemissao foi revertida: o journal nao ganhou entrada.
    const attempt = await prismaA.provisionAttempt.findUniqueOrThrow({
      where: { onboardingRunId },
      select: { journal: true, tenantId: true },
    });
    const steps = (attempt.journal as Array<{ step: string }>).map(
      (entry) => entry.step,
    );
    expect(steps).toEqual(EXPECTED_JOURNAL_STEPS);
  });

  it('replay que perde a corrida para um rollback concorrente recebe 409 mapeado, nao erro cru', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const original = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(original.id);

    // Conexao B segura o advisory lock do run e executa o equivalente ao
    // rollback SEM commitar: o replay em A le o snapshot pre-lock (attempt
    // COMPLETED, dono sem senha), entra na transacao e estaciona no lock.
    let releaseHolder!: () => void;
    const holderGate = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    let signalHolderReady!: () => void;
    const holderReady = new Promise<void>((resolve) => {
      signalHolderReady = resolve;
    });
    const holder = prismaB.$transaction(
      async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant-provision:${onboardingRunId}`}, 0)) IS NULL AS "locked"`,
        );
        await tx.user.deleteMany({
          where: { tenantId: original.id, passwordConfiguredAt: null },
        });
        await tx.onboardingRun.deleteMany({
          where: { tenantId: original.id },
        });
        await tx.tenantSubscription.deleteMany({
          where: { tenantId: original.id },
        });
        await tx.tenant.delete({ where: { id: original.id } });
        await tx.provisionAttempt.update({
          where: { onboardingRunId, tenantId: original.id },
          data: {
            status: ProvisionAttemptStatus.ROLLED_BACK,
            rolledBackAt: new Date(),
            rolledBackBy: 'admin@mawall.invalid',
          },
        });
        signalHolderReady();
        await holderGate;
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
    await holderReady;

    const replayPromise = service.provision(input, 'admin@mawall.invalid');
    // Da tempo de o replay ler o snapshot stale e bloquear no advisory lock.
    await new Promise((resolve) => setTimeout(resolve, 750));
    releaseHolder();
    await holder;

    await expect(replayPromise).rejects.toBeInstanceOf(ConflictException);
    const error = await replayPromise.catch(
      (caught: ConflictException) => caught,
    );
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'PROVISION_RUN_ROLLED_BACK',
    });
  });

  it('a mesma chave com payload divergente e recusada sem criar nada', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const original = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(original.id);

    const divergentEmail = `divergent-${randomUUID()}@mawall.invalid`;
    await expect(
      service.provision(
        { ...input, ownerEmail: divergentEmail },
        'admin@mawall.invalid',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      prismaA.user.count({ where: { email: divergentEmail } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.tenant.count({ where: { id: original.id } }),
    ).resolves.toBe(1);
  });

  /**
   * SEGREGACAO DE FUNCAO NO CAIXA (P0-06, item 10) + A FABRICA E CODIGO, NAO O
   * VIZINHO MAIS ANTIGO.
   *
   * Ate a onda anterior, o molde de uma conta nova era `tenant.findFirst({
   * orderBy: { createdAt: 'asc' } })` entre TODOS os tenants com cargos. O
   * `seedTemplateTenant` deste arquivo e exatamente esse vizinho: backdatado
   * para 2000-01-01, com um Caixa permissivo do mundo pre-separacao
   * (`manage`+`withdraw`+`adjust`) e um cargo de fantasia que nenhuma conta
   * deveria herdar. Bastava a conta semeada sair do banco para que um CLIENTE
   * REAL ocupasse esse lugar e os cargos dele nascessem em toda conta nova da
   * plataforma — inclusive nas dos concorrentes dele.
   *
   * As duas afirmacoes deste teste:
   *  1. o Caixa da conta nova e o de `SEED_ROLES` (sem `cash_register.adjust`);
   *  2. NADA do vizinho mais antigo atravessa — nem o `adjust` que ele tem no
   *     Caixa, nem o cargo de fantasia que so ele tem.
   */
  it('conta nova nasce da fabrica versionada: Caixa segregado e nada do tenant mais antigo', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;

    const created = await service.provision(
      provisionInput(onboardingRunId),
      'admin@mawall.invalid',
    );
    tenantIds.add(created.id);

    const caixa = await prismaA.role.findFirstOrThrow({
      where: { tenantId: created.id, key: 'cashier' },
      select: { id: true, permissions: { select: { permissionId: true } } },
    });
    const chaves = (
      await prismaA.permission.findMany({
        where: {
          id: { in: caixa.permissions.map((entry) => entry.permissionId) },
        },
        select: { key: true },
      })
    )
      .map((permission) => permission.key)
      .sort();

    // A postura de fabrica, chave por chave — nao um subconjunto qualquer.
    expect(chaves).toEqual([...seedRolePermissionKeys('cashier')].sort());
    expect(chaves).not.toContain('cash_register.adjust');
    expect(chaves).toContain('cash_register.manage');
    expect(chaves).toContain('cash_register.withdraw');

    // 2. O vizinho mais antigo nao e mais molde de ninguem: o cargo que so ele
    // tem nao existe na conta nova.
    await expect(
      prismaA.role.count({
        where: { tenantId: created.id, key: TEMPLATE_ONLY_ROLE_KEY },
      }),
    ).resolves.toBe(0);
    // E os cargos da conta nova sao EXATAMENTE os de `SEED_ROLES`.
    const cargos = (
      await prismaA.role.findMany({
        where: { tenantId: created.id },
        select: { key: true },
      })
    )
      .map((role) => role.key)
      .sort();
    expect(cargos).toEqual(SEED_ROLES.map((role) => role.key).sort());

    // O vizinho continua como estava: a fabrica nunca reescreve quem ja opera.
    const moldeCaixa = await prismaA.role.findFirstOrThrow({
      where: { tenantId: templateTenantId, key: 'cashier' },
      select: { permissions: { select: { permissionId: true } } },
    });
    await expect(
      prismaA.permission.count({
        where: {
          key: 'cash_register.adjust',
          id: { in: moldeCaixa.permissions.map((entry) => entry.permissionId) },
        },
      }),
    ).resolves.toBe(1);

    // O journal continua registrando o passo; `withheld` agora e vazio porque a
    // fabrica ja nasce segregada — a retencao do clone virou cinto sobre
    // suspensorio, nao a unica linha de defesa.
    const attempt = await prismaA.provisionAttempt.findUniqueOrThrow({
      where: { onboardingRunId },
      select: { journal: true },
    });
    // O journal guarda `{ step, at, actor, details }` — o que o passo registra
    // vive DENTRO de `details`, nunca no topo da entrada.
    const journal = attempt.journal as Array<{
      step: string;
      details?: { withheld?: string[]; count?: number };
    }>;
    const cloned = journal.find((entry) => entry.step === 'roles.cloned');
    expect(cloned?.details?.withheld).toEqual([]);
    expect(cloned?.details?.count).toBe(SEED_ROLES.length);
  });

  it('rollback remove o provisionamento nunca ativado, registra o journal e e idempotente', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const original = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(original.id);

    const rollback = await service.rollbackProvision(
      onboardingRunId,
      'admin@mawall.invalid',
      'conta criada por engano',
    );
    expect(rollback.status).toBe(ProvisionAttemptStatus.ROLLED_BACK);
    expect(rollback.alreadyRolledBack).toBe(false);
    expect(rollback.deleted).toMatchObject({
      users: 1,
      subscriptions: 1,
      branches: 1,
    });

    // Tudo que o provisionamento criou desapareceu.
    await expect(
      prismaA.tenant.count({ where: { id: original.id } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.user.count({ where: { email: input.ownerEmail } }),
    ).resolves.toBe(0);
    await expect(
      prismaA.tenantSubscription.count({ where: { tenantId: original.id } }),
    ).resolves.toBe(0);

    // O registro forense do run sobrevive, fechado e atribuido.
    const attempt = await prismaA.provisionAttempt.findUniqueOrThrow({
      where: { onboardingRunId },
      select: {
        tenantId: true,
        status: true,
        rolledBackAt: true,
        rolledBackBy: true,
        rollbackReason: true,
        journal: true,
      },
    });
    expect(attempt.status).toBe(ProvisionAttemptStatus.ROLLED_BACK);
    expect(attempt.rolledBackBy).toBe('admin@mawall.invalid');
    expect(attempt.rollbackReason).toBe('conta criada por engano');
    const steps = (attempt.journal as Array<{ step: string }>).map(
      (entry) => entry.step,
    );
    expect(steps).toEqual([
      ...EXPECTED_JOURNAL_STEPS,
      'rollback.requested',
      'rollback.completed',
    ]);

    // A trilha de auditoria sobrevive ao tenant removido.
    await expect(
      prismaA.auditLog.count({
        where: {
          tenantId: original.id,
          action: 'platform.tenant_provision_rolled_back',
          entityId: original.id,
        },
      }),
    ).resolves.toBe(1);

    // Idempotente: repetir o rollback nao falha nem apaga mais nada.
    const repeat = await service.rollbackProvision(
      onboardingRunId,
      'admin@mawall.invalid',
    );
    expect(repeat.alreadyRolledBack).toBe(true);

    // Replay de chave revertida e fail-closed.
    await expect(
      service.provision(input, 'admin@mawall.invalid'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rollback recusa conta ja ativada pelo titular, sem apagar nada', async () => {
    const service = tenantsService(guardedPrismaA, config);
    const onboardingRunId = `run-${randomUUID()}`;
    const input = provisionInput(onboardingRunId);

    const original = await service.provision(input, 'admin@mawall.invalid');
    tenantIds.add(original.id);
    await prismaA.user.updateMany({
      where: { tenantId: original.id, email: input.ownerEmail },
      data: { passwordConfiguredAt: new Date() },
    });

    await expect(
      service.rollbackProvision(onboardingRunId, 'admin@mawall.invalid'),
    ).rejects.toThrow('Rollback recusado: o titular ja ativou a conta.');

    await expect(
      prismaA.tenant.count({ where: { id: original.id } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.user.count({ where: { tenantId: original.id } }),
    ).resolves.toBe(1);
    await expect(
      prismaA.provisionAttempt.findUniqueOrThrow({
        where: { onboardingRunId },
        select: { status: true, tenantId: true },
      }),
    ).resolves.toMatchObject({ status: ProvisionAttemptStatus.COMPLETED });
  });
});

function provisionInput(onboardingRunId: string) {
  const suffix = randomUUID();
  return {
    name: `Conta Assistida ${suffix}`,
    ownerName: 'Dona Fundadora',
    ownerEmail: `owner-${suffix}@mawall.invalid`,
    onboardingRunId,
  };
}

async function seedTemplateTenant(prisma: PrismaService) {
  const tenantId = randomUUID();
  // Backdate: a conta-modelo precisa ser a MAIS ANTIGA com cargos, mesmo que
  // outra suite tenha deixado tenants para tras no schema compartilhado.
  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: 'Conta modelo provisionamento',
      slug: `template-provision-${randomUUID()}`,
      createdAt: new Date('2000-01-01T00:00:00.000Z'),
    },
  });
  const permissionKeys = ['system.access', 'settings.manage', 'user.manage'];
  for (const key of [...permissionKeys, ...CAIXA_TEMPLATE_KEYS]) {
    await prisma.permission.upsert({
      where: { key },
      update: {},
      create: { key, name: key, module: key.split('.')[0] ?? 'core' },
    });
  }
  const permissions = await prisma.permission.findMany({
    where: { key: { in: permissionKeys } },
    select: { id: true },
  });
  const ownerRole = await prisma.role.create({
    data: {
      tenantId,
      key: 'owner',
      name: 'Dono',
      isSystem: true,
    },
  });
  await prisma.rolePermission.createMany({
    data: permissions.map(({ id }) => ({
      roleId: ownerRole.id,
      permissionId: id,
    })),
  });
  await prisma.role.create({
    data: { tenantId, key: 'waiter', name: 'Garcom', isSystem: true },
  });
  // Cargo de fantasia: nenhuma conta nova pode herda-lo. Ele existe para que a
  // volta da consulta por `createdAt asc` fique VERMELHA em vez de silenciosa.
  await prisma.role.create({
    data: {
      tenantId,
      key: TEMPLATE_ONLY_ROLE_KEY,
      name: 'Cargo do vizinho',
      isSystem: false,
    },
  });
  // O Caixa do MUNDO ANTIGO dentro do molde: e assim que a conta-modelo de uma
  // instalacao viva fica depois da migracao compativel 20260807230000 (quem
  // tinha `manage` ganhou `withdraw` e `adjust`). E dele que a conta nova
  // copia — por isso a retencao precisa ser provada AQUI, e nao so no seed.
  const caixaRole = await prisma.role.create({
    data: { tenantId, key: 'cashier', name: 'Caixa', isSystem: true },
  });
  const caixaPermissions = await prisma.permission.findMany({
    where: { key: { in: [...CAIXA_TEMPLATE_KEYS] } },
    select: { id: true },
  });
  await prisma.rolePermission.createMany({
    data: caixaPermissions.map(({ id }) => ({
      roleId: caixaRole.id,
      permissionId: id,
    })),
  });
  return tenantId;
}

function tenantsService(prisma: PrismaService, config: ConfigService) {
  return tenantsServiceParts(prisma, config).service;
}

function tenantsServiceParts(prisma: PrismaService, config: ConfigService) {
  const audit = new AuditLogService(prisma);
  const identity = new IdentityActionService(prisma, config, audit);
  const capacity = {
    assertBranchCreationAllowedWithin: jest.fn().mockResolvedValue(undefined),
    assertUserActivationAllowedWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as ResourceCapacityService;
  const service = new TenantsService(
    prisma,
    audit,
    new CommercialProvisioningService(),
    capacity,
    identity,
    new TenantContextService(),
  );
  return { service, identity };
}

function configService(
  databaseUrl: string,
  tenantGuardMode: 'off' | 'enforce' = 'enforce',
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'TENANT_GUARD_MODE') return tenantGuardMode;
      if (key === 'FRONTEND_URL') return 'http://localhost:5173';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
