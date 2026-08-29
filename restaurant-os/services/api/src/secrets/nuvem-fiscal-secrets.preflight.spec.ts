import {
  NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE,
  NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR,
  NuvemFiscalSecretsPreflight,
} from './nuvem-fiscal-secrets.preflight';
import { SYSTEM_SCOPE_ALLOWLIST } from '../database/tenant-context.service';

function config(values: Record<string, string | undefined>) {
  return {
    get: jest.fn((name: string) => values[name]),
  };
}

/*
 * O DUPLO PRECISA COBRAR O ESCOPO, e nao so registra-lo.
 *
 * Ate 29/08/2026 este arquivo entregava um Prisma falso direto ao preflight.
 * O duplo respondia a `findFirst` sem passar pelo tenant-guard, entao a suite
 * ficava verde enquanto a consulta real morria de `TenantScopeRequiredError`
 * no primeiro processo que subisse com `TENANT_GUARD_MODE=enforce` — que foi
 * exatamente o que derrubou o worker no CI. Aqui o duplo recusa a consulta
 * fora de escopo, do mesmo jeito que o guarda de verdade recusa.
 */
function harness(values: Record<string, string | undefined>) {
  const escoposUsados: Array<Record<string, unknown>> = [];
  let dentroDoEscopo = false;
  const tenantContext = {
    runWithSystemScope: jest.fn(
      (request: Record<string, unknown>, callback: () => unknown) => {
        escoposUsados.push(request);
        dentroDoEscopo = true;
        try {
          return callback();
        } finally {
          dentroDoEscopo = false;
        }
      },
    ),
  };
  let resultado: { id: string } | null = null;
  const findFirst = jest.fn(() => {
    if (!dentroDoEscopo) {
      throw new Error(
        'TENANT_SCOPE_REQUIRED IntegrationConnection.findFirst: use TenantScope ou SystemScope allowlisted antes de acessar dados tenant-scoped.',
      );
    }
    return Promise.resolve(resultado);
  });
  const preflight = new NuvemFiscalSecretsPreflight(
    config(values) as never,
    { integrationConnection: { findFirst } } as never,
    tenantContext as never,
  );
  return {
    preflight,
    findFirst,
    escoposUsados,
    tenantContext,
    encontrarConexao(valor: { id: string } | null) {
      resultado = valor;
    },
  };
}

describe('NuvemFiscalSecretsPreflight', () => {
  it('fails before serving production when an active fiscal connection has no master key', async () => {
    const cenario = harness({ NODE_ENV: 'production' });
    cenario.encontrarConexao({ id: 'not-logged' });

    await expect(cenario.preflight.onApplicationBootstrap()).rejects.toThrow(
      NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR,
    );
    expect(cenario.findFirst).toHaveBeenCalledWith({
      where: {
        provider: 'nuvem-fiscal',
        status: { in: ['ACTIVE', 'DEGRADED'] },
      },
      select: { id: true },
    });
  });

  it('does not require a key when production has no active Nuvem Fiscal connection', async () => {
    const cenario = harness({ NODE_ENV: 'production' });
    cenario.encontrarConexao(null);

    await expect(
      cenario.preflight.onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });

  it('does not query active configuration outside production or with a configured key', async () => {
    const development = harness({ NODE_ENV: 'development' });
    const configured = harness({
      NODE_ENV: 'production',
      SECRETS_MASTER_KEY: '11'.repeat(32),
    });

    await development.preflight.onApplicationBootstrap();
    await configured.preflight.onApplicationBootstrap();

    expect(development.findFirst).not.toHaveBeenCalled();
    expect(configured.findFirst).not.toHaveBeenCalled();
    expect(development.escoposUsados).toEqual([]);
    expect(configured.escoposUsados).toEqual([]);
  });

  /*
   * A CONSULTA ATRAVESSA TENANTS POR DEFINICAO — e por isso ela precisa
   * declarar o escopo de sistema, nao escapar do guarda. Este teste e o que
   * teria pegado o defeito: sem `runWithSystemScope`, o duplo levanta o mesmo
   * `TENANT_SCOPE_REQUIRED` que o worker levantou no CI.
   */
  it('reads every tenant from inside an allowlisted system scope', async () => {
    const cenario = harness({ NODE_ENV: 'production' });
    cenario.encontrarConexao(null);

    await cenario.preflight.onApplicationBootstrap();

    expect(cenario.escoposUsados).toEqual([
      NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE,
    ]);
    expect(cenario.tenantContext.runWithSystemScope).toHaveBeenCalledTimes(1);
  });

  it('keeps the declared scope inside the compiled allowlist', () => {
    const owners: readonly string[] =
      SYSTEM_SCOPE_ALLOWLIST[NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE.name];

    expect(owners).toContain(NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE.owner);
    // `assertSystemScopeRequest` recusa justificativa curta; o teto e 12.
    expect(
      NUVEM_FISCAL_PREFLIGHT_SYSTEM_SCOPE.reason.trim().length,
    ).toBeGreaterThanOrEqual(12);
  });
});
