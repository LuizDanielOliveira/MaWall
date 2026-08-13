import type { PrismaClient } from '@prisma/client';
import {
  REVOCATION_AUDIT_ACTION,
  argvForGate,
  parseSelection,
  refuseAmbiguousExecute,
  segregateCashDuty,
} from '../../prisma/segregate-cash-duty';
import {
  CASH_ADJUST_KEY,
  CASH_MANAGE_KEY,
  CASH_WITHDRAW_KEY,
  type CashRoleSnapshot,
  type CashSegregationSelection,
  type CashTenantSnapshot,
  DEFAULT_SELECTION,
  factoryCashPosture,
  planCashSegregation,
  renderCashSegregationReport,
} from './cash-duty-segregation-plan';
import {
  type DestructiveScriptPlan,
  resolveDestructiveScriptPlan,
} from './reset-target-gate';

/**
 * PROVA DO PLANEJADOR DA SEGREGACAO DE CAIXA.
 *
 * A pergunta nao e "o script roda?" -- e "dado ESTE conjunto de cargos, o que
 * ele tira e o que ele preserva?". Cada caso abaixo e uma conta inteira
 * descrita a mao, porque o julgamento e sobre a conta e nao sobre o cargo
 * isolado: a guarda do ultimo portador so existe quando se olha para todos os
 * cargos ao mesmo tempo.
 *
 * O caso que motivou a guarda: restaurante de uma pessoa so. O unico cargo com
 * gente e o Caixa; aplicar a postura de fabrica ali tira o ajuste de quem e a
 * unica pessoa que pode ajustar. "Segregar funcao" entre uma pessoa e ela mesma
 * nao segrega nada -- so tranca a porta. Entao o plano AVISA e nao revoga sem
 * `--confirm-no-holder`.
 */

const TODAS = [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY, CASH_ADJUST_KEY];

function cargo(
  key: string,
  overrides: Partial<CashRoleSnapshot> = {},
): CashRoleSnapshot {
  return {
    id: `role-${key}`,
    key,
    name: key,
    isSystem: true,
    userCount: 1,
    cashKeys: TODAS,
    ...overrides,
  };
}

function conta(roles: CashRoleSnapshot[]): CashTenantSnapshot {
  return { id: 'tenant-1', slug: 'demo', name: 'Restaurante Demo', roles };
}

/** O mundo que a migracao compativel deixou: todo cargo com manage tem tudo. */
const MUNDO_POS_MIGRACAO = conta([
  cargo('owner', { name: 'Proprietario', userCount: 1 }),
  cargo('manager', { name: 'Gerente', userCount: 2 }),
  cargo('cashier', { name: 'Caixa', userCount: 3 }),
  cargo('waiter', { name: 'Garcom', userCount: 6, cashKeys: [] }),
]);

describe('planejador: postura de fabrica', () => {
  it('tira apenas o ajuste do Caixa e preserva o resto', () => {
    const plan = planCashSegregation(MUNDO_POS_MIGRACAO);

    expect(
      plan.revocations.map((item) => `${item.roleKey}:${item.permissionKey}`),
    ).toEqual(['cashier:cash_register.adjust']);
    expect(plan.revocations[0].origin).toBe('factory-posture');
    expect(plan.revocations[0].userCount).toBe(3);
    expect(plan.blocked).toEqual([]);
  });

  it('nunca revoga cash_register.manage -- fechar caixa nao esta em jogo', () => {
    const plan = planCashSegregation(MUNDO_POS_MIGRACAO);
    const chaves = plan.revocations.map((item) => item.permissionKey as string);
    expect(chaves).not.toContain(CASH_MANAGE_KEY);
  });

  it('nunca planeja chave que o cargo nao tem: so revoga, nunca concede', () => {
    const semAjuste = conta([
      cargo('cashier', {
        name: 'Caixa',
        cashKeys: [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY],
      }),
      cargo('owner', { userCount: 1 }),
    ]);
    const plan = planCashSegregation(semAjuste);
    expect(plan.revocations).toEqual([]);
  });

  it('idempotente no papel: conta ja segregada nao gera revogacao nenhuma', () => {
    const jaSegregada = conta([
      cargo('owner', { name: 'Proprietario' }),
      cargo('cashier', {
        name: 'Caixa',
        cashKeys: [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY],
      }),
    ]);
    expect(planCashSegregation(jaSegregada).revocations).toEqual([]);
  });

  it('cargo criado pela conta tem postura DESCONHECIDA: avisa e nao toca', () => {
    const comCargoProprio = conta([
      cargo('owner', { name: 'Proprietario' }),
      cargo('cashier', { name: 'Caixa', userCount: 3 }),
      cargo('supervisor_noturno', {
        name: 'Supervisor Noturno',
        isSystem: false,
        userCount: 2,
      }),
    ]);

    const plan = planCashSegregation(comCargoProprio);

    expect(plan.revocations.map((item) => item.roleKey)).not.toContain(
      'supervisor_noturno',
    );
    expect(plan.warnings.join('\n')).toContain('--role=supervisor_noturno');
    const linha = plan.roles.find(
      (role) => role.roleKey === 'supervisor_noturno',
    );
    expect(linha?.posture).toBeNull();
    expect(linha?.proposed).toEqual([]);
  });

  it('a postura de fabrica vem do catalogo, nao de uma lista paralela', () => {
    // Se alguem devolver `cash_register.adjust` ao Caixa em SEED_ROLES, este
    // teste fica vermelho junto com rbac-catalog.spec.ts -- e nao existe uma
    // segunda copia da postura para envelhecer sozinha.
    expect(factoryCashPosture('cashier')).toEqual([CASH_WITHDRAW_KEY]);
    expect(factoryCashPosture('owner')).toEqual([
      CASH_WITHDRAW_KEY,
      CASH_ADJUST_KEY,
    ]);
    expect(factoryCashPosture('supervisor_noturno')).toBeNull();
  });
});

describe('planejador: escolha explicita do dono', () => {
  const escolha = (
    overrides: Partial<CashSegregationSelection>,
  ): CashSegregationSelection => ({ ...DEFAULT_SELECTION, ...overrides });

  it('--role=cashier --revoke=withdraw tira a sangria de quem confere', () => {
    const plan = planCashSegregation(
      MUNDO_POS_MIGRACAO,
      escolha({ roleKeys: ['cashier'], keys: [CASH_WITHDRAW_KEY] }),
    );

    expect(
      plan.revocations.map((item) => `${item.roleKey}:${item.permissionKey}`),
    ).toEqual(['cashier:cash_register.withdraw']);
    expect(plan.revocations[0].origin).toBe('owner-selected');
  });

  it('cargo nomeado que nao existe na conta vira aviso, nao silencio', () => {
    const plan = planCashSegregation(
      MUNDO_POS_MIGRACAO,
      escolha({ roleKeys: ['conferente'] }),
    );
    expect(plan.revocations).toEqual([]);
    expect(plan.warnings.join('\n')).toContain('--role=conferente nao existe');
  });

  it('escolha explicita nao arrasta cargo vizinho', () => {
    const plan = planCashSegregation(
      MUNDO_POS_MIGRACAO,
      escolha({ roleKeys: ['cashier'] }),
    );
    expect(new Set(plan.revocations.map((item) => item.roleKey))).toEqual(
      new Set(['cashier']),
    );
  });
});

describe('planejador: guarda do ultimo portador', () => {
  /** Restaurante de uma pessoa so: o unico cargo com gente e o Caixa. */
  const UMA_PESSOA_SO = conta([
    cargo('owner', { name: 'Proprietario', userCount: 0 }),
    cargo('cashier', { name: 'Caixa', userCount: 1 }),
  ]);

  it('AVISA e nao revoga quando ninguem mais poderia ajustar', () => {
    const plan = planCashSegregation(UMA_PESSOA_SO);

    expect(plan.revocations).toEqual([]);
    expect(plan.blocked).toHaveLength(1);
    expect(plan.blocked[0].permissionKey).toBe(CASH_ADJUST_KEY);
    expect(plan.blocked[0].withheld).toHaveLength(1);
    expect(plan.blocked[0].reason).toContain('--confirm-no-holder');
    expect(plan.warnings.join('\n')).toContain('BLOQUEADO');
  });

  it('revoga a sangria so quando o dono confirma a orfandade por escrito', () => {
    const plan = planCashSegregation(UMA_PESSOA_SO, {
      keys: [CASH_WITHDRAW_KEY],
      roleKeys: ['cashier'],
      confirmedNoHolder: [CASH_WITHDRAW_KEY],
    });

    expect(plan.revocations.map((item) => item.permissionKey)).toEqual([
      CASH_WITHDRAW_KEY,
    ]);
    expect(plan.blocked).toEqual([]);
    expect(plan.warnings.join('\n')).toContain('CONFIRMADO PELO DONO');
  });

  it('cargo sem usuario nao segura a guarda: nao ha poder operacional a perder', () => {
    // O Caixa aqui existe e tem as chaves, mas ninguem esta nele. Tirar o
    // ajuste de um cargo vazio nao deixa turno nenhum sem saida.
    const semGenteNoCaixa = conta([
      cargo('owner', { name: 'Proprietario', userCount: 0 }),
      cargo('cashier', { name: 'Caixa', userCount: 0 }),
    ]);
    const plan = planCashSegregation(semGenteNoCaixa);
    expect(plan.revocations.map((item) => item.permissionKey)).toEqual([
      CASH_ADJUST_KEY,
    ]);
    expect(plan.blocked).toEqual([]);
  });

  it('a guarda e por chave: bloquear o ajuste nao bloqueia a sangria', () => {
    // Gerente com gente segura a sangria; ninguem alem do Caixa ajusta.
    const mundo = conta([
      cargo('manager', {
        name: 'Gerente',
        userCount: 2,
        cashKeys: [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY],
      }),
      cargo('cashier', { name: 'Caixa', userCount: 1 }),
    ]);

    const plan = planCashSegregation(mundo, {
      keys: [CASH_WITHDRAW_KEY, CASH_ADJUST_KEY],
      roleKeys: ['cashier'],
      confirmedNoHolder: [],
    });

    expect(plan.revocations.map((item) => item.permissionKey)).toEqual([
      CASH_WITHDRAW_KEY,
    ]);
    expect(plan.blocked.map((block) => block.permissionKey)).toEqual([
      CASH_ADJUST_KEY,
    ]);
  });
});

describe('relatorio de evidencia', () => {
  it('imprime a matriz e diz, em diagnostico, que nada foi escrito', () => {
    const plan = planCashSegregation(MUNDO_POS_MIGRACAO);
    const markdown = renderCashSegregationReport([plan], {
      target: '[rbac-segregate-cash] escopo=tenant=demo banco=x@localhost',
      generatedAt: new Date('2026-08-08T12:00:00.000Z'),
      executed: false,
      selection: DEFAULT_SELECTION,
    });

    expect(markdown).toContain('# Matriz de segregacao de funcao no caixa');
    expect(markdown).toContain('DIAGNOSTICO (nada foi escrito)');
    expect(markdown).toContain('| Caixa | `cashier` | 3 |');
    expect(markdown).toContain('revogar `cash_register.adjust`');
    expect(markdown).toContain('Revogacoes planejadas: 1');
    // A saida viaja por e-mail para o dono aprovar: sem acento, para nao
    // chegar embaralhada pela pagina de codigo do console.
    expect(markdown).not.toMatch(/[À-ɏ]/u);
  });

  it('mostra o bloqueio como bloco citado, com o caminho de confirmacao', () => {
    const plan = planCashSegregation(
      conta([
        cargo('owner', { name: 'Proprietario', userCount: 0 }),
        cargo('cashier', { name: 'Caixa', userCount: 1 }),
      ]),
    );
    const markdown = renderCashSegregationReport([plan], {
      target: 'alvo',
      generatedAt: new Date('2026-08-08T12:00:00.000Z'),
      executed: false,
      selection: DEFAULT_SELECTION,
    });

    expect(markdown).toContain('> BLOQUEADO -- `cash_register.adjust`');
    expect(markdown).toContain('--confirm-no-holder=cash_register.adjust');
    // O bloqueio aparece na PROPRIA linha do cargo: uma matriz que diz
    // "mantem" onde a verdade e "seria revogado, mas nao pode" esconde
    // exatamente a decisao que o dono precisa tomar.
    expect(markdown).toContain('| BLOQUEADO `cash_register.adjust` |');
    expect(markdown).toContain(
      'Chaves bloqueadas pela guarda do ultimo portador: 1',
    );
  });
});

describe('linha de comando', () => {
  it('diagnostico sem alvo vira leitura do ambiente inteiro', () => {
    expect(argvForGate([])).toEqual(['--whole-environment']);
    expect(argvForGate(['--tenant=demo'])).toEqual(['--tenant=demo']);
    expect(argvForGate(['--all'])).toEqual(['--whole-environment']);
  });

  it('com --execute nada e traduzido: o gate cobra o alvo', () => {
    expect(argvForGate(['--execute'])).toEqual(['--execute']);
    expect(() =>
      resolveDestructiveScriptPlan({
        scriptName: 'rbac-segregate-cash',
        databaseUrl: LOCAL_URL,
        argv: argvForGate(['--execute']),
        env: {},
        allowWholeEnvironment: true,
        scopeGranularity: 'tenant',
      }),
    ).toThrow(/exige --tenant/);
  });

  it('a recusa do CLI nao oferece uma porta que este comando nao abre', () => {
    // O gate da familia responde `--execute` sem alvo oferecendo
    // `--whole-environment`; aqui essa saida nao existe, entao a recusa precisa
    // vem antes dele -- e precisa dizer, na mesma frase, qual e a saida real.
    expect(() => refuseAmbiguousExecute(['--execute'])).toThrow(
      /exige --tenant=<slug>/,
    );
    expect(() => refuseAmbiguousExecute(['--execute'])).toThrow(
      /nao aceita --whole-environment com --execute/,
    );

    for (const alvo of ['--all', '--whole-environment']) {
      expect(() => refuseAmbiguousExecute([alvo, '--execute'])).toThrow(
        /nao escreve em todas as contas/,
      );
    }

    // Diagnostico do ambiente inteiro continua livre, e o alvo nomeado passa.
    expect(() => refuseAmbiguousExecute([])).not.toThrow();
    expect(() => refuseAmbiguousExecute(['--all'])).not.toThrow();
    expect(() =>
      refuseAmbiguousExecute(['--tenant=demo', '--execute']),
    ).not.toThrow();
  });

  it('--revoke aceita o atalho e recusa qualquer chave nao revogavel', () => {
    expect(parseSelection(['--revoke=adjust']).keys).toEqual([CASH_ADJUST_KEY]);
    expect(parseSelection(['--revoke=cash_register.withdraw']).keys).toEqual([
      CASH_WITHDRAW_KEY,
    ]);
    expect(() => parseSelection(['--revoke=cash_register.manage'])).toThrow(
      /nao e revogavel/,
    );
    expect(() => parseSelection(['--revoke=tenant.manage'])).toThrow(
      /nao e revogavel/,
    );
  });

  it('sem --revoke, as duas chaves ficam elegiveis', () => {
    expect(parseSelection([]).keys).toEqual([
      CASH_WITHDRAW_KEY,
      CASH_ADJUST_KEY,
    ]);
    expect(
      parseSelection(['--role=cashier', '--role=manager']).roleKeys,
    ).toEqual(['cashier', 'manager']);
  });
});

/* ------------------------------------------------------------------ *
 * MUTACAO: quantas escritas cada modo emite
 * ------------------------------------------------------------------ */

type RecordedCall = { model: string; op: string; args: unknown };

const WRITE_OPS = new Set([
  'create',
  'createMany',
  'delete',
  'deleteMany',
  'update',
  'updateMany',
  'upsert',
  '$executeRaw',
  '$executeRawUnsafe',
]);

const LOCAL_URL = 'postgresql://app@localhost:5432/restaurant_os';

const TENANT_ROW = { id: 'tenant-1', slug: 'demo', name: 'Restaurante Demo' };

const ROLE_ROWS = [
  {
    id: 'role-owner',
    tenantId: 'tenant-1',
    key: 'owner',
    name: 'Proprietario',
    isSystem: true,
    _count: { users: 1 },
    permissions: TODAS.map((key) => ({ permission: { key } })),
  },
  {
    id: 'role-cashier',
    tenantId: 'tenant-1',
    key: 'cashier',
    name: 'Caixa',
    isSystem: true,
    _count: { users: 3 },
    permissions: TODAS.map((key) => ({ permission: { key } })),
  },
];

function recordingClient(fixtures: Record<string, unknown> = {}): {
  client: PrismaClient;
  calls: RecordedCall[];
  writes: () => RecordedCall[];
} {
  const calls: RecordedCall[] = [];

  const respond = (model: string, op: string): unknown => {
    const fixture = `${model}.${op}`;
    if (fixture in fixtures) return fixtures[fixture];
    if (op === 'findMany') return [];
    if (op === 'findFirst' || op === 'findUnique') return null;
    if (op === 'deleteMany' || op === 'updateMany') return { count: 1 };
    if (WRITE_OPS.has(op)) return { id: 'gerado' };
    return null;
  };

  const client: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property !== 'string') return undefined;
        if (property === 'then') return undefined;
        if (property === '$transaction') {
          return (fn: (tx: unknown) => Promise<unknown>) => fn(client);
        }
        if (property === '$queryRaw') {
          return (...args: unknown[]) => {
            calls.push({ model: '$raw', op: '$queryRaw', args });
            return [];
          };
        }
        if (property === '$disconnect') return () => undefined;
        return new Proxy(
          {},
          {
            get(_modelTarget, operation) {
              if (typeof operation !== 'string') return undefined;
              return (args: unknown) => {
                calls.push({ model: property, op: operation, args });
                return respond(property, operation);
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

function planFor(argv: string[]): DestructiveScriptPlan {
  return resolveDestructiveScriptPlan({
    scriptName: 'rbac-segregate-cash',
    databaseUrl: LOCAL_URL,
    argv: argvForGate(argv),
    env: {},
    allowWholeEnvironment: true,
    scopeGranularity: 'tenant',
  });
}

const MUNDO_NO_BANCO = {
  'tenant.findMany': [TENANT_ROW],
  'tenant.findUniqueOrThrow': TENANT_ROW,
  'role.findMany': ROLE_ROWS,
  'permission.findMany': [
    { id: 'perm-adjust', key: CASH_ADJUST_KEY },
    { id: 'perm-withdraw', key: CASH_WITHDRAW_KEY },
  ],
  'userRole.findMany': [{ userId: 'user-1' }, { userId: 'user-2' }],
};

const OPCOES = {
  selection: DEFAULT_SELECTION,
  actor: 'dono@restaurante.invalid',
  reason: 'aprovacao por e-mail 08/08/2026',
  now: new Date('2026-08-08T12:00:00.000Z'),
};

describe('CLI: dry-run e recusas', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const silence = () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  };

  it('sem --execute nao emite NENHUMA escrita, mas olha o banco', async () => {
    silence();
    const { client, writes, calls } = recordingClient(MUNDO_NO_BANCO);

    const report = await segregateCashDuty(client, planFor([]), OPCOES);

    expect(report.executed).toBe(false);
    expect(writes()).toEqual([]);
    expect(report.plans[0].revocations).toHaveLength(1);
    expect(calls.some((call) => call.model === 'role')).toBe(true);
    expect(report.markdown).toContain('DIAGNOSTICO');
  });

  it('--execute --whole-environment e recusado: aprovacao e por dono', async () => {
    const { client, calls } = recordingClient(MUNDO_NO_BANCO);

    await expect(
      segregateCashDuty(
        client,
        planFor(['--whole-environment', '--execute']),
        OPCOES,
      ),
    ).rejects.toThrow(/nao escreve em todas as contas/);

    // Recusou antes de LER: nenhuma varredura precedeu a negativa.
    expect(calls).toEqual([]);
  });

  it('--execute sem ator e sem motivo e recusado', async () => {
    const { client, writes } = recordingClient(MUNDO_NO_BANCO);

    await expect(
      segregateCashDuty(client, planFor(['--tenant=demo', '--execute']), {
        ...OPCOES,
        actor: '',
        reason: '',
      }),
    ).rejects.toThrow(/--actor/);
    expect(writes()).toEqual([]);
  });

  it('conta inexistente aborta antes de qualquer escrita', async () => {
    const { client, writes } = recordingClient({
      ...MUNDO_NO_BANCO,
      'tenant.findMany': [],
    });

    await expect(
      segregateCashDuty(
        client,
        planFor(['--tenant=fantasma', '--execute']),
        OPCOES,
      ),
    ).rejects.toThrow(/nao existe neste banco/);
    expect(writes()).toEqual([]);
  });
});

describe('CLI: com --execute, so DELETE escopado e trilha por revogacao', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('revoga por (cargo, chave), audita e derruba a sessao dos afetados', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls } = recordingClient(MUNDO_NO_BANCO);

    const report = await segregateCashDuty(
      client,
      planFor(['--tenant=demo', '--execute']),
      OPCOES,
    );

    const deletes = calls.filter(
      (call) => call.model === 'rolePermission' && call.op === 'deleteMany',
    );
    expect(deletes).toHaveLength(1);
    expect(deletes[0].args).toEqual({
      where: { roleId: 'role-cashier', permissionId: 'perm-adjust' },
    });

    const trilha = calls.filter(
      (call) => call.model === 'auditLog' && call.op === 'create',
    );
    expect(trilha).toHaveLength(1);
    const data = (trilha[0].args as { data: Record<string, unknown> }).data;
    expect(data.action).toBe(REVOCATION_AUDIT_ACTION);
    expect(data.entity).toBe('Role');
    expect(data.entityId).toBe('role-cashier');
    expect(data.tenantId).toBe('tenant-1');
    expect(data.metadata).toMatchObject({
      actor: 'dono@restaurante.invalid',
      reason: 'aprovacao por e-mail 08/08/2026',
      roleKey: 'cashier',
      origin: 'factory-posture',
    });

    // Revogar sem derrubar sessao seria revogar so a partir do proximo login.
    expect(
      calls.some(
        (call) => call.model === 'refreshToken' && call.op === 'deleteMany',
      ),
    ).toBe(true);
    const bump = calls.find(
      (call) => call.model === 'user' && call.op === 'updateMany',
    );
    expect(bump?.args).toEqual({
      where: { tenantId: 'tenant-1', id: { in: ['user-1', 'user-2'] } },
      data: { authVersion: { increment: 1 } },
    });

    expect(report.revoked).toBe(1);
    expect(report.sessionsReset).toBe(2);
    expect(report.markdown).toContain('EXECUCAO');
  });

  it('idempotente: vinculo ja ausente nao audita nem derruba sessao', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    // Segunda rodada: o `deleteMany` nao encontra mais o vinculo.
    const { client, calls } = recordingClient({
      ...MUNDO_NO_BANCO,
      'rolePermission.deleteMany': { count: 0 },
    });

    const report = await segregateCashDuty(
      client,
      planFor(['--tenant=demo', '--execute']),
      OPCOES,
    );

    expect(report.revoked).toBe(0);
    expect(report.alreadyAbsent).toBe(1);
    expect(report.sessionsReset).toBe(0);
    expect(
      calls.filter((call) => call.model === 'auditLog' && call.op === 'create'),
    ).toEqual([]);
    expect(
      calls.filter(
        (call) => call.model === 'refreshToken' && call.op === 'deleteMany',
      ),
    ).toEqual([]);
  });

  it('nada planejado revalida sob locks sem emitir escrita', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { client, calls, writes } = recordingClient({
      ...MUNDO_NO_BANCO,
      'role.findMany': [
        {
          ...ROLE_ROWS[0],
        },
        {
          ...ROLE_ROWS[1],
          permissions: [CASH_MANAGE_KEY, CASH_WITHDRAW_KEY].map((key) => ({
            permission: { key },
          })),
        },
      ],
    });

    const report = await segregateCashDuty(
      client,
      planFor(['--tenant=demo', '--execute']),
      OPCOES,
    );

    expect(report.revoked).toBe(0);
    expect(
      calls.filter((call) => call.model === '$raw' && call.op === '$queryRaw'),
    ).toHaveLength(4);
    expect(writes()).toEqual([]);
  });
});
