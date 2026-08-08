import type { PrismaClient } from '@prisma/client';
import { cleanupStaleOperational } from '../../prisma/cleanup-stale-operational';
import { recomputeClosedRegisters } from '../../prisma/recompute-closed-registers';
import { resetOperationalData } from '../../prisma/reset-operational-data';
import { seedDelivery } from '../../prisma/seed-delivery';
import { seedDocumentsPermissions } from '../../prisma/seed-documents-permissions';
import {
  type DestructiveScriptPlan,
  resolveDestructiveScriptPlan,
} from './reset-target-gate';

/**
 * TESTE DE MUTACAO DOS SCRIPTS DESTRUTIVOS.
 *
 * A pergunta nao e "o script roda?" — e "sem `--execute`, quantas escritas ele
 * emite?". A resposta tem de ser ZERO, e a unica forma honesta de prova-la e
 * contar as chamadas: um client falso que registra toda operacao Prisma e
 * devolve valores neutros. Se alguem mover um `deleteMany` para antes do
 * `if (!plan.execute)`, este arquivo fica vermelho.
 *
 * A segunda pergunta e a que derrubou a versao anterior do reset: mesmo COM
 * `--execute`, nenhum `deleteMany` pode sair sem `where` — `deleteMany()` seco
 * em `cashMovement` e `auditLog` apagava o caixa e a auditoria de todos os
 * tenants do banco.
 */

type RecordedCall = { model: string; op: string; args: unknown };

/** Toda operacao Prisma que ESCREVE. Nenhuma delas pode aparecer em dry-run. */
const WRITE_OPS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'delete',
  'deleteMany',
  'update',
  'updateMany',
  'upsert',
  '$executeRaw',
  '$executeRawUnsafe',
]);

function recordingClient(fixtures: Record<string, unknown> = {}): {
  client: PrismaClient;
  calls: RecordedCall[];
  writes: () => RecordedCall[];
} {
  const calls: RecordedCall[] = [];

  const respond = (model: string, op: string): unknown => {
    const fixture = `${model}.${op}`;
    if (fixture in fixtures) return fixtures[fixture];
    if (op === 'count') return 0;
    if (op === 'findMany') return [];
    if (op === 'findFirst' || op === 'findUnique') {
      if (model === 'tenant') return { id: 'tenant-alvo' };
      if (model === 'branch') return { id: 'branch-alvo', name: 'Matriz' };
      return null;
    }
    if (WRITE_OPS.has(op)) return { count: 0, id: 'gerado' };
    return null;
  };

  const client: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property !== 'string') return undefined;
        // Awaited em algum ponto? Nao somos uma promise.
        if (property === 'then') return undefined;
        if (property === '$transaction') {
          return (fn: (tx: unknown) => Promise<unknown>) => fn(client);
        }
        if (property === '$disconnect') return () => undefined;
        if (property.startsWith('$')) {
          return (...args: unknown[]) => {
            calls.push({ model: '$root', op: property, args });
            return { count: 0 };
          };
        }

        const model = property;
        return new Proxy(
          {},
          {
            get(_modelTarget, operation) {
              if (typeof operation !== 'string') return undefined;
              return (args: unknown) => {
                calls.push({ model, op: operation, args });
                return respond(model, operation);
              };
            },
          },
        );
      },
    },
  );

  return {
    client: client as PrismaClient,
    calls,
    writes: () => calls.filter((call) => WRITE_OPS.has(call.op)),
  };
}

const LOCAL_URL = 'postgresql://app:app@localhost:5432/restaurant_os';

function planFor(scriptName: string, argv: string[]): DestructiveScriptPlan {
  return resolveDestructiveScriptPlan({
    scriptName,
    databaseUrl: LOCAL_URL,
    argv,
    env: {},
    allowWholeEnvironment:
      scriptName === 'reset-operational-data' ||
      scriptName === 'seed-documents-permissions',
    // Cargo e do TENANT (`@@unique([tenantId, key])`): nao existe filial de
    // cargo, entao o alvo desse script para na fronteira do tenant.
    scopeGranularity:
      scriptName === 'seed-documents-permissions' ? 'tenant' : 'tenant-branch',
  });
}

/** Dois caixas fechados com o esperado/diferenca ERRADOS no banco. */
const DRIFTED_REGISTERS = [
  {
    id: 'caixa-1',
    name: 'Caixa 1',
    tenantId: 'tenant-alvo',
    branchId: 'branch-alvo',
    openingAmountCents: 10_000,
    closingAmountCents: 30_000,
    expectedCashCents: 0,
    differenceCents: 0,
    movements: [{ type: 'IN', amountCents: 5_000 }],
    paymentRecords: [{ method: 'CASH', amountCents: 12_000 }],
  },
  {
    id: 'caixa-2',
    name: 'Caixa 2',
    tenantId: 'tenant-alvo',
    branchId: 'branch-alvo',
    openingAmountCents: 20_000,
    closingAmountCents: 20_000,
    expectedCashCents: 20_000,
    differenceCents: 0,
    movements: [],
    paymentRecords: [],
  },
];

const TENANT_ROLES = [
  { id: 'role-waiter', key: 'waiter', tenantId: 'tenant-alvo' },
  { id: 'role-cashier', key: 'cashier', tenantId: 'tenant-alvo' },
];

function hasScope(args: unknown): boolean {
  const where = (args as { where?: unknown } | undefined)?.where;
  if (!where || typeof where !== 'object') return false;
  const text = JSON.stringify(where);
  // Escopo direto (`tenantId`) ou herdado por relacao (`{ split: { tenantId }}`).
  return text.includes('tenantId') && text.includes('branchId');
}

describe('scripts destrutivos: dry-run por padrao', () => {
  const silence = () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reset-operational-data sem --execute nao emite NENHUMA escrita', async () => {
    silence();
    const { client, writes, calls } = recordingClient();

    const report = await resetOperationalData(
      client,
      planFor('reset-operational-data', ['--tenant=demo', '--branch=matriz']),
    );

    expect(report.executed).toBe(false);
    expect(writes()).toEqual([]);
    // E ainda assim ele OLHOU: um dry-run que nao conta nada nao informa nada.
    expect(calls.filter((call) => call.op === 'count').length).toBeGreaterThan(
      30,
    );
  });

  it('seed-delivery sem --execute nao emite NENHUMA escrita', async () => {
    silence();
    const { client, writes } = recordingClient();

    await seedDelivery(
      client,
      planFor('seed-delivery', ['--tenant=demo', '--branch=matriz']),
    );

    expect(writes()).toEqual([]);
  });

  it('cleanup-stale-operational sem --execute nao emite NENHUMA escrita', async () => {
    silence();
    const { client, writes } = recordingClient();

    const report = await cleanupStaleOperational(
      client,
      planFor('cleanup-stale-operational', [
        '--tenant=demo',
        '--branch=matriz',
      ]),
    );

    expect(report.executed).toBe(false);
    expect(writes()).toEqual([]);
  });

  it('recompute-closed-registers sem --execute nao reescreve conferencia de caixa', async () => {
    silence();
    const { client, writes } = recordingClient({
      'cashRegister.findMany': DRIFTED_REGISTERS,
    });

    const report = await recomputeClosedRegisters(
      client,
      planFor('recompute-closed-registers', [
        '--tenant=demo',
        '--branch=matriz',
      ]),
    );

    expect(report.executed).toBe(false);
    // Ele VIU a divergencia (caixa-1: esperado 0 -> 27000) e nao escreveu.
    expect(report.drifted).toBe(1);
    expect(writes()).toEqual([]);
  });

  it('seed-documents-permissions sem --execute nao concede NENHUMA permissao', async () => {
    silence();
    const { client, writes } = recordingClient({
      'role.findMany': TENANT_ROLES,
    });

    const report = await seedDocumentsPermissions(
      client,
      planFor('seed-documents-permissions', ['--tenant=demo']),
    );

    expect(report.executed).toBe(false);
    expect(writes()).toEqual([]);
  });
});

describe('scripts destrutivos: com --execute, todo DELETE e escopado', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reset-operational-data nunca chama deleteMany sem where de tenant+filial', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient();

    await resetOperationalData(
      client,
      planFor('reset-operational-data', [
        '--tenant=demo',
        '--branch=matriz',
        '--execute',
      ]),
    );

    const deletes = calls.filter((call) => call.op === 'deleteMany');
    expect(deletes.length).toBeGreaterThan(30);

    const unscoped = deletes.filter((call) => !hasScope(call.args));
    expect(unscoped.map((call) => `${call.model}.${call.op}`)).toEqual([]);

    // O que motivou o achado: estes dois saiam com `deleteMany()` seco.
    for (const model of ['cashMovement', 'auditLog']) {
      const hit = deletes.find((call) => call.model === model);
      expect(hit).toBeDefined();
      expect(hit!.args).toEqual({
        where: { tenantId: 'tenant-alvo', branchId: 'branch-alvo' },
      });
    }

    // A liberacao das mesas tambem e escopada.
    const tableUpdate = calls.find(
      (call) => call.model === 'restaurantTable' && call.op === 'updateMany',
    );
    expect(tableUpdate).toBeDefined();
    expect((tableUpdate!.args as { where: unknown }).where).toEqual({
      tenantId: 'tenant-alvo',
      branchId: 'branch-alvo',
    });
  });

  it('--whole-environment apaga sem where, mas so quando declarado', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient();

    await resetOperationalData(
      client,
      planFor('reset-operational-data', ['--whole-environment', '--execute']),
    );

    const deletes = calls.filter((call) => call.op === 'deleteMany');
    expect(deletes.length).toBeGreaterThan(30);
    for (const call of deletes) {
      expect(call.args).toEqual({ where: {} });
    }
    // E nao houve resolucao de tenant: o escopo e o banco inteiro, por decisao.
    expect(calls.some((call) => call.model === 'tenant')).toBe(false);
  });

  it('seed-delivery apaga apenas dentro do tenant e da filial declarados', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient();

    await seedDelivery(
      client,
      planFor('seed-delivery', [
        '--tenant=demo',
        '--branch=matriz',
        '--execute',
      ]),
    );

    const deletes = calls.filter((call) => call.op === 'deleteMany');
    expect(deletes.map((call) => call.model).sort()).toEqual([
      'courier',
      'deliveryOrder',
    ]);
    for (const call of deletes) {
      expect(call.args).toEqual({
        where: { tenantId: 'tenant-alvo', branchId: 'branch-alvo' },
      });
    }
  });
});

describe('scripts destrutivos: escrita de conferencia e de autoridade', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('recompute-closed-registers le e escreve apenas dentro do tenant e da filial', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient({
      'cashRegister.findMany': DRIFTED_REGISTERS,
    });

    const report = await recomputeClosedRegisters(
      client,
      planFor('recompute-closed-registers', [
        '--tenant=demo',
        '--branch=matriz',
        '--execute',
      ]),
    );

    // A leitura nao pode varrer o banco: `where: { status: 'CLOSED' }` seco era
    // TODO caixa fechado de TODOS os restaurantes.
    const read = calls.find(
      (call) => call.model === 'cashRegister' && call.op === 'findMany',
    );
    expect((read!.args as { where: unknown }).where).toEqual({
      tenantId: 'tenant-alvo',
      branchId: 'branch-alvo',
      status: 'CLOSED',
    });

    // E a escrita — que reescreve a diferenca AUDITADA de fechamento — carrega
    // o escopo no filtro, nao so o id.
    const writesOfRegister = calls.filter(
      (call) => call.model === 'cashRegister' && call.op === 'updateMany',
    );
    expect(writesOfRegister).toHaveLength(1);
    expect(writesOfRegister[0].args).toEqual({
      where: {
        tenantId: 'tenant-alvo',
        branchId: 'branch-alvo',
        id: 'caixa-1',
      },
      data: { expectedCashCents: 27_000, differenceCents: 3_000 },
    });
    expect(report.fixed).toBe(1);
  });

  it('seed-documents-permissions concede cargo apenas do tenant declarado', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient({
      'role.findMany': TENANT_ROLES,
    });

    await seedDocumentsPermissions(
      client,
      planFor('seed-documents-permissions', ['--tenant=demo', '--execute']),
    );

    const roleRead = calls.find(
      (call) => call.model === 'role' && call.op === 'findMany',
    );
    expect(roleRead!.args).toEqual({
      where: { tenantId: 'tenant-alvo' },
      select: { id: true, key: true },
    });

    // Devolver `document.print_cash` ao caixa de um tenant que removeu essa
    // permissao de proposito e escrita de AUTORIDADE: so acontece dentro do
    // alvo nomeado.
    const grants = calls.filter(
      (call) => call.model === 'rolePermission' && call.op === 'upsert',
    );
    expect(grants.length).toBeGreaterThan(0);
  });

  it('seed-documents-permissions so atravessa tenants com --whole-environment', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient({
      'role.findMany': TENANT_ROLES,
    });

    await seedDocumentsPermissions(
      client,
      planFor('seed-documents-permissions', [
        '--whole-environment',
        '--execute',
      ]),
    );

    const roleRead = calls.find(
      (call) => call.model === 'role' && call.op === 'findMany',
    );
    expect(roleRead!.args).toEqual({ select: { id: true, key: true } });
    // Sem a flag, este mesmo script exige --tenant: e o teste abaixo.
    expect(() => planFor('seed-documents-permissions', ['--execute'])).toThrow(
      /exige --tenant/,
    );
  });

  it('recompute-closed-registers nao aceita --whole-environment', () => {
    expect(() =>
      planFor('recompute-closed-registers', [
        '--whole-environment',
        '--execute',
      ]),
    ).toThrow(/nao aceita --whole-environment/);
  });
});

describe('scripts destrutivos: alvo inexistente nao vira "sem filtro"', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('tenant que nao existe aborta antes de qualquer escrita', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, writes } = recordingClient();
    const missingTenant = new Proxy(client, {
      get(target, property) {
        if (property === 'tenant') {
          return { findFirst: () => null };
        }
        return Reflect.get(target, property) as unknown;
      },
    });

    await expect(
      resetOperationalData(
        missingTenant,
        planFor('reset-operational-data', [
          '--tenant=fantasma',
          '--branch=matriz',
          '--execute',
        ]),
      ),
    ).rejects.toThrow(/Tenant "fantasma" nao existe/);

    expect(writes()).toEqual([]);
  });
});
