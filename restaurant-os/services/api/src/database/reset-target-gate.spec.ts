import {
  assertSafeResetTarget,
  describeDestructivePlan,
  effectiveResetHost,
  effectiveResetPort,
  resolveDestructiveScriptPlan,
} from './reset-target-gate';

describe('assertSafeResetTarget', () => {
  const emptyEnv = {} as NodeJS.ProcessEnv;

  it.each(['localhost', '127.0.0.1', '[::1]', 'postgres'])(
    'permite host local %s sem escape',
    (host) => {
      expect(() =>
        assertSafeResetTarget(`postgresql://app@${host}:5432/db`, emptyEnv),
      ).not.toThrow();
    },
  );

  it('permite `?host=::1` (forma sem colchetes so existe no override)', () => {
    // `::1` cru nao e URL valida como hostname — por isso o set local tem as
    // DUAS grafias: `[::1]` para o hostname, `::1` para o override do driver.
    expect(() =>
      assertSafeResetTarget(
        'postgresql://app@localhost:5432/db?host=::1',
        emptyEnv,
      ),
    ).not.toThrow();
  });

  it('permite host local em caixa alta (comparacao case-insensitive)', () => {
    expect(() =>
      assertSafeResetTarget('postgresql://app@LOCALHOST:5432/db', emptyEnv),
    ).not.toThrow();
  });

  it('bloqueia hostname remoto sem escape', () => {
    expect(() =>
      assertSafeResetTarget(
        'postgresql://app@db.producao.example.com:5432/db',
        emptyEnv,
      ),
    ).toThrow(
      /Reset bloqueado para banco remoto \(db\.producao\.example\.com\)/,
    );
  });

  it('julga o host EFETIVO: `?host=` remoto vence hostname localhost', () => {
    // A armadilha que motivou o gate: o driver conecta em `?host=`, nao no
    // hostname da URL. Um gate que olhasse `url.hostname` aprovaria isto.
    expect(() =>
      assertSafeResetTarget(
        'postgresql://app@localhost:5432/db?host=db.producao.example.com',
        emptyEnv,
      ),
    ).toThrow(/db\.producao\.example\.com/);
  });

  it('julga o host EFETIVO: `?host=` local sobre hostname remoto conecta local, logo passa', () => {
    expect(() =>
      assertSafeResetTarget(
        'postgresql://app@db.producao.example.com:5432/db?host=127.0.0.1',
        emptyEnv,
      ),
    ).not.toThrow();
  });

  it('escape exige o token exato ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA', () => {
    const url = 'postgresql://app@db.producao.example.com:5432/db';
    expect(() =>
      assertSafeResetTarget(url, {
        ALLOW_REMOTE_RESET: 'RESET_OPERATIONAL_DATA',
      }),
    ).not.toThrow();
    expect(() =>
      assertSafeResetTarget(url, {
        ALLOW_REMOTE_RESET: 'yes',
      }),
    ).toThrow(/Reset bloqueado/);
    expect(() =>
      assertSafeResetTarget(url, {
        ALLOW_REMOTE_RESET: 'reset_operational_data',
      }),
    ).toThrow(/Reset bloqueado/);
  });

  it('o escape nao silencia URL invalida', () => {
    expect(() =>
      assertSafeResetTarget('nao-e-uma-url', {
        ALLOW_REMOTE_RESET: 'RESET_OPERATIONAL_DATA',
      }),
    ).toThrow();
  });
});

describe('effectiveResetHost', () => {
  it('sem override devolve o hostname em minusculas', () => {
    expect(effectiveResetHost('postgresql://app@MeuHost:5432/db')).toBe(
      'meuhost',
    );
  });

  it('com `?host=` devolve o override em minusculas', () => {
    expect(
      effectiveResetHost('postgresql://app@localhost:5432/db?host=Remoto.X'),
    ).toBe('remoto.x');
  });
});

describe('effectiveResetPort', () => {
  it('`?port=` vence a porta da URL, como no driver', () => {
    expect(
      effectiveResetPort('postgresql://app@localhost:5432/db?port=6543'),
    ).toBe('6543');
    expect(effectiveResetPort('postgresql://app@localhost:5432/db')).toBe(
      '5432',
    );
  });
});

describe('resolveDestructiveScriptPlan', () => {
  const emptyEnv = {} as NodeJS.ProcessEnv;
  const local = 'postgresql://app:senha@localhost:5432/restaurant_os';
  const remote = 'postgresql://app:senha@db.producao.example.com:5432/prod_os';

  const plan = (
    argv: string[],
    overrides: Partial<Parameters<typeof resolveDestructiveScriptPlan>[0]> = {},
  ) =>
    resolveDestructiveScriptPlan({
      scriptName: 'script-x',
      databaseUrl: local,
      argv,
      env: emptyEnv,
      ...overrides,
    });

  it('exige alvo explicito de tenant e filial', () => {
    expect(() => plan([])).toThrow(/exige --tenant=<slug>/);
    expect(() => plan(['--tenant=demo'])).toThrow(/exige --branch=<slug>/);
  });

  it('e DRY-RUN por padrao; so `--execute` arma a escrita', () => {
    expect(plan(['--tenant=demo', '--branch=matriz']).execute).toBe(false);
    expect(
      plan(['--tenant=demo', '--branch=matriz', '--execute']).execute,
    ).toBe(true);
  });

  it('bloqueia banco remoto sem o token, e exige --confirm-db com ele', () => {
    expect(() =>
      plan(['--tenant=demo', '--branch=matriz'], { databaseUrl: remote }),
    ).toThrow(/nao e um banco local/);

    const withToken = {
      databaseUrl: remote,
      env: {
        ALLOW_REMOTE_RESET: 'RESET_OPERATIONAL_DATA',
      } as NodeJS.ProcessEnv,
    };
    expect(() => plan(['--tenant=demo', '--branch=matriz'], withToken)).toThrow(
      /--confirm-db=prod_os/,
    );
    expect(
      plan(
        ['--tenant=demo', '--branch=matriz', '--confirm-db=prod_os'],
        withToken,
      ).database,
    ).toBe('prod_os');
  });

  it('julga o host EFETIVO tambem aqui: `?host=` remoto sobre localhost', () => {
    expect(() =>
      plan(['--tenant=demo', '--branch=matriz'], {
        databaseUrl: `${local}?host=db.producao.example.com`,
      }),
    ).toThrow(/db\.producao\.example\.com nao e um banco local/);
  });

  it('--whole-environment so existe para quem foi autorizado a oferece-la', () => {
    expect(() => plan(['--whole-environment'])).toThrow(
      /nao aceita --whole-environment/,
    );

    const wide = plan(['--whole-environment'], {
      allowWholeEnvironment: true,
    });
    expect(wide.scope).toBe('whole-environment');
    expect(wide.tenantSlug).toBe('');
    // Continua sendo dry-run: declarar o escopo nao arma o gatilho.
    expect(wide.execute).toBe(false);
  });

  it('recusa URL ausente, invalida ou sem nome de banco', () => {
    expect(() => plan([], { databaseUrl: undefined })).toThrow(
      /DATABASE_URL nao configurado/,
    );
    expect(() => plan([], { databaseUrl: 'nao-e-url' })).toThrow(
      /nao e uma URL valida/,
    );
    expect(() =>
      plan([], { databaseUrl: 'mysql://app@localhost:3306/db' }),
    ).toThrow(/postgresql:\/\//);
    expect(() =>
      plan([], { databaseUrl: 'postgresql://app@localhost:5432/' }),
    ).toThrow(/precisa nomear um banco/);
  });
});

describe('describeDestructivePlan', () => {
  it('afirma o escopo de ambiente inteiro em caixa alta e nao vaza senha', () => {
    const wide = resolveDestructiveScriptPlan({
      scriptName: 'reset-operational-data',
      databaseUrl:
        'postgresql://app:senha-secreta@localhost:5432/restaurant_os',
      argv: ['--whole-environment', '--execute'],
      env: {},
      allowWholeEnvironment: true,
    });

    const line = describeDestructivePlan(wide);
    expect(line).toContain('escopo=AMBIENTE INTEIRO');
    expect(line).toContain('modo=EXECUTAR');
    expect(line).not.toContain('senha-secreta');
  });

  it('nomeia tenant e filial quando o escopo e de filial', () => {
    const line = describeDestructivePlan(
      resolveDestructiveScriptPlan({
        scriptName: 'seed-delivery',
        databaseUrl: 'postgresql://app@localhost:5432/restaurant_os',
        argv: ['--tenant=demo', '--branch=matriz'],
        env: {},
      }),
    );
    expect(line).toContain('escopo=tenant=demo filial=matriz');
    expect(line).toContain('modo=DRY-RUN');
  });

  it('nao deixa o log dizer "filial" quando o script escreve no tenant inteiro', () => {
    // Cargo nao tem `branchId`. Se o operador digitar `--branch=matriz` por
    // habito, o plano tem de IGNORAR: um log dizendo "filial=matriz" enquanto a
    // escrita alcanca todas as filiais e pior do que nao dizer nada.
    const plan = resolveDestructiveScriptPlan({
      scriptName: 'seed-documents-permissions',
      databaseUrl: 'postgresql://app@localhost:5432/restaurant_os',
      argv: ['--tenant=demo', '--branch=matriz', '--execute'],
      env: {},
      allowWholeEnvironment: true,
      scopeGranularity: 'tenant',
    });

    expect(plan.scope).toBe('tenant');
    expect(plan.branchSlug).toBe('');
    expect(describeDestructivePlan(plan)).toContain(
      'escopo=tenant=demo (TODAS as filiais deste tenant)',
    );
  });
});

describe('resolveDestructiveScriptPlan: granularidade de tenant', () => {
  const localUrl = 'postgresql://app@localhost:5432/restaurant_os';

  it('dispensa --branch para quem escreve em tabela sem filial', () => {
    const plan = resolveDestructiveScriptPlan({
      scriptName: 'seed-documents-permissions',
      databaseUrl: localUrl,
      argv: ['--tenant=demo'],
      env: {},
      scopeGranularity: 'tenant',
    });
    expect(plan.tenantSlug).toBe('demo');
    expect(plan.execute).toBe(false);
  });

  it('mas continua exigindo --tenant: escopo nenhum nunca e o padrao', () => {
    expect(() =>
      resolveDestructiveScriptPlan({
        scriptName: 'seed-documents-permissions',
        databaseUrl: localUrl,
        argv: ['--execute'],
        env: {},
        allowWholeEnvironment: true,
        scopeGranularity: 'tenant',
      }),
    ).toThrow(/exige --tenant/);
  });

  it('a granularidade padrao continua exigindo filial', () => {
    expect(() =>
      resolveDestructiveScriptPlan({
        scriptName: 'recompute-closed-registers',
        databaseUrl: localUrl,
        argv: ['--tenant=demo'],
        env: {},
      }),
    ).toThrow(/exige --branch/);
  });
});
