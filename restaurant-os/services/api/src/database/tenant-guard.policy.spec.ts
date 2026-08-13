import {
  TenantGuardCanaryConfigurationError,
  TenantGuardPolicy,
  parseTenantGuardCanaryConfig,
  resolveTenantGuardMode,
} from './tenant-guard.policy';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BRANCH_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function canary(scopes: unknown[]) {
  return JSON.stringify({
    version: 1,
    change_id: 'CHG-20260813-001',
    scopes,
  });
}

describe('TenantGuardPolicy canary', () => {
  it('normaliza, ordena e gera hash sem expor IDs', () => {
    const parsed = parseTenantGuardCanaryConfig(
      canary([
        { tenant_id: TENANT_B, action: 'observe' },
        { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
      ]),
    );

    expect(parsed.changeId).toBe('CHG-20260813-001');
    expect(parsed.scopeHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(parsed.scopeHash).not.toContain(TENANT_A);
    expect(parsed.scopes[0]?.tenantId).toBe(TENANT_A);
  });

  it.each([
    undefined,
    '{}',
    canary([]),
    canary([{ tenant_id: 'TENANT', action: 'enforce' }]),
    canary([{ tenant_id: TENANT_A, action: 'enforce', unexpected: true }]),
    canary([
      { tenant_id: TENANT_A, action: 'enforce' },
      { tenant_id: TENANT_B, action: 'enforce' },
    ]),
  ])('falha fechado para JSON invalido %#', (raw) => {
    expect(() => parseTenantGuardCanaryConfig(raw)).toThrow(
      TenantGuardCanaryConfigurationError,
    );
  });

  it.each([
    '{"version":1,"version":1,"change_id":"CHG-20260813-001","scopes":[{"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","action":"enforce"}]}',
    '{"version":1,"change_id":"CHG-20260813-001","scopes":[{"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","tenant_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","action":"enforce"}]}',
    String.raw`{"version":1,"change_id":"CHG-20260813-001","scopes":[{"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","tenant\u005fid":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","action":"enforce"}]}`,
    '{"version":1,"change_id":"CHG-20260813-001","scopes":[{"tenant_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","action":"enforce","__proto__":{}}]}',
  ])(
    'recusa chave duplicada ou de prototype sem aceitar last-write-wins',
    (raw) => {
      expect(() => parseTenantGuardCanaryConfig(raw)).toThrow(
        TenantGuardCanaryConfigurationError,
      );
    },
  );

  it('recusa overlap entre tenant inteiro e filial do mesmo tenant', () => {
    expect(() =>
      parseTenantGuardCanaryConfig(
        canary([
          { tenant_id: TENANT_A, action: 'observe' },
          { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
        ]),
      ),
    ).toThrow(TenantGuardCanaryConfigurationError);
  });

  it('canonicaliza ordem sem exigir que o operador pre-ordene scopes', () => {
    const first = parseTenantGuardCanaryConfig(
      canary([
        { tenant_id: TENANT_B, action: 'observe' },
        { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
      ]),
    );
    const reversed = parseTenantGuardCanaryConfig(
      canary([
        { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
        { tenant_id: TENANT_B, action: 'observe' },
      ]),
    );
    expect(reversed.scopeHash).toBe(first.scopeHash);
  });

  it('faz match exato de branch antes de tenant e deixa o restante observe', () => {
    const policy = new TenantGuardPolicy({
      configuredMode: 'canary',
      nodeEnvironment: 'production',
      canaryScopes: canary([
        { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
        { tenant_id: TENANT_B, action: 'observe' },
      ]),
    });

    expect(
      policy.select({
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        source: 'http-jwt',
      }).action,
    ).toBe('enforce');
    expect(
      policy.select({
        tenantId: TENANT_B,
        branchId: null,
        source: 'http-jwt',
      }).action,
    ).toBe('observe');
    expect(
      policy.select({
        tenantId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        branchId: null,
        source: 'http-jwt',
      }).matched,
    ).toBe('default');
  });

  it('nao amplia canario de filial quando a porta omite branch', () => {
    const policy = new TenantGuardPolicy({
      configuredMode: 'canary',
      nodeEnvironment: 'production',
      canaryScopes: canary([
        { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
      ]),
    });
    expect(() =>
      policy.select({
        tenantId: TENANT_A,
        branchId: null,
        source: 'provider-webhook',
      }),
    ).toThrow('TENANT_GUARD_CANARY_BRANCH_CONTEXT_REQUIRED');
  });

  it('mantem public-store estrito mesmo fora do canario', () => {
    const policy = new TenantGuardPolicy({
      configuredMode: 'log',
      nodeEnvironment: 'test',
      canaryScopes: undefined,
    });
    expect(
      policy.select({
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        source: 'public-store',
      }),
    ).toEqual(
      expect.objectContaining({ action: 'enforce', matched: 'public-forced' }),
    );
  });

  it('mantem public-store estrito para tenant de controle durante canario', () => {
    const policy = new TenantGuardPolicy({
      configuredMode: 'canary',
      nodeEnvironment: 'production',
      canaryScopes: canary([
        { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
      ]),
    });
    expect(
      policy.select({
        tenantId: TENANT_B,
        branchId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        source: 'public-store',
      }),
    ).toEqual(
      expect.objectContaining({ action: 'enforce', matched: 'public-forced' }),
    );
  });

  it('aceita canary/enforce em producao e recusa log/off', () => {
    expect(resolveTenantGuardMode('canary', 'production')).toBe('canary');
    expect(resolveTenantGuardMode('enforce', 'production')).toBe('enforce');
    expect(() => resolveTenantGuardMode('log', 'production')).toThrow();
    expect(() => resolveTenantGuardMode('off', 'production')).toThrow();
  });
});
