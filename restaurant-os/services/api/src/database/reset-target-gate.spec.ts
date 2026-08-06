import { assertSafeResetTarget, effectiveResetHost } from './reset-target-gate';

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
      } as NodeJS.ProcessEnv),
    ).not.toThrow();
    expect(() =>
      assertSafeResetTarget(url, {
        ALLOW_REMOTE_RESET: 'yes',
      } as NodeJS.ProcessEnv),
    ).toThrow(/Reset bloqueado/);
    expect(() =>
      assertSafeResetTarget(url, {
        ALLOW_REMOTE_RESET: 'reset_operational_data',
      } as NodeJS.ProcessEnv),
    ).toThrow(/Reset bloqueado/);
  });

  it('o escape nao silencia URL invalida', () => {
    expect(() =>
      assertSafeResetTarget('nao-e-uma-url', {
        ALLOW_REMOTE_RESET: 'RESET_OPERATIONAL_DATA',
      } as NodeJS.ProcessEnv),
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
