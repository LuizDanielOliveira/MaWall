import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONFIG_FINGERPRINT_KEYS,
  computeConfigFingerprint,
  observabilityAccessGranted,
  resolveBuildIdentity,
} from './build-identity';

describe('computeConfigFingerprint', () => {
  const baseline = {
    NODE_ENV: 'production',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'worker',
    KAFKA_CONSUMER_ENABLED: 'false',
  };

  it('e deterministico e tem 16 hex', () => {
    const first = computeConfigFingerprint(baseline);
    const second = computeConfigFingerprint({ ...baseline });
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  });

  it('muda quando uma configuracao da allowlist muda', () => {
    expect(
      computeConfigFingerprint({ ...baseline, BACKGROUND_JOBS_MODE: 'inline' }),
    ).not.toBe(computeConfigFingerprint(baseline));
  });

  it('vincula o limite operacional de storage PostgreSQL ao deploy', () => {
    expect(
      computeConfigFingerprint({
        ...baseline,
        DATABASE_STORAGE_LIMIT_BYTES: 10_737_418_240,
      }),
    ).not.toBe(
      computeConfigFingerprint({
        ...baseline,
        DATABASE_STORAGE_LIMIT_BYTES: 21_474_836_480,
      }),
    );
  });

  /**
   * A garantia central: o hash viaja em resposta HTTP e log de boot, entao
   * NENHUM segredo pode influencia-lo — nem por presenca, nem por valor.
   */
  it('ignora segredos por construcao: trocar segredo nao altera o hash', () => {
    const withoutSecrets = computeConfigFingerprint(baseline);
    const withSecrets = computeConfigFingerprint({
      ...baseline,
      DATABASE_URL: 'postgresql://app@host:5432/restaurant_os',
      METRICS_TOKEN: 'a'.repeat(40),
      JWT_ACCESS_SECRET: 'b'.repeat(40),
      JWT_REFRESH_SECRET: 'c'.repeat(40),
      SECRETS_MASTER_KEY: 'd'.repeat(64),
      KAFKA_SASL_PASSWORD: 'sasl-secret',
      ANTHROPIC_API_KEY: 'sk-ant-000',
    });
    const withOtherSecrets = computeConfigFingerprint({
      ...baseline,
      DATABASE_URL: 'postgresql://app@other-host:5432/other',
      METRICS_TOKEN: 'z'.repeat(64),
    });
    expect(withSecrets).toBe(withoutSecrets);
    expect(withOtherSecrets).toBe(withoutSecrets);
  });

  it('a propria allowlist nao contem chave com cara de segredo', () => {
    for (const key of CONFIG_FINGERPRINT_KEYS) {
      // A capacidade e um booleano publico, nunca uma senha ou referencia de cofre.
      if (key === 'PUBLIC_CUSTOMER_PASSWORD_LOGIN') continue;
      // Token count budget, a public bounded integer; never an access token.
      if (key === 'AI_CHAT_HISTORY_TOKENS') continue;
      expect(key).not.toMatch(/SECRET|TOKEN|KEY|PASSWORD|URL|PEPPER/);
    }
  });

  it('identifica a capacidade de senha sem incluir credenciais de clientes', () => {
    const disabled = { ...baseline, PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'false' };
    const enabled = { ...baseline, PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true' };
    expect(computeConfigFingerprint(enabled)).not.toBe(
      computeConfigFingerprint(disabled),
    );
    expect(
      computeConfigFingerprint({
        ...enabled,
        CUSTOMER_PASSWORD: 'never-public',
      }),
    ).toBe(computeConfigFingerprint(enabled));
  });

  it('alinha valor coagido pelo zod com valor cru do process.env', () => {
    expect(
      computeConfigFingerprint({ ...baseline, BACKGROUND_JOBS_CONCURRENCY: 3 }),
    ).toBe(
      computeConfigFingerprint({
        ...baseline,
        BACKGROUND_JOBS_CONCURRENCY: '3',
      }),
    );
  });

  it('trata chave ausente e chave undefined como o mesmo estado', () => {
    expect(
      computeConfigFingerprint({ ...baseline, TENANT_GUARD_MODE: undefined }),
    ).toBe(computeConfigFingerprint(baseline));
  });
});

describe('resolveBuildIdentity', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'build-identity-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  function buildInfoFile(content: string) {
    const path = join(directory, 'build-info.json');
    writeFileSync(path, content);
    return path;
  }

  it('APP_GIT_SHA vence plataforma e arquivo', () => {
    const path = buildInfoFile(
      JSON.stringify({
        commit: 'c'.repeat(40),
        builtAt: '2026-08-01T00:00:00.000Z',
        migrationHead: '20260811180000_desistencia_do_cliente',
        schemaFingerprint: 'sha256:1234567890abcdef',
      }),
    );
    const identity = resolveBuildIdentity(
      {
        APP_GIT_SHA: '1'.repeat(40),
        RAILWAY_GIT_COMMIT_SHA: '2'.repeat(40),
        APP_BUILD_AT: '2026-08-06T12:00:00.000Z',
      },
      path,
    );
    expect(identity.commit).toBe('1'.repeat(40));
    expect(identity.commitSource).toBe('APP_GIT_SHA');
    expect(identity.builtAt).toBe('2026-08-06T12:00:00.000Z');
  });

  it('cai para build-info.json quando nenhuma variavel declara o commit', () => {
    const path = buildInfoFile(
      JSON.stringify({
        commit: 'abcdef0123456789abcdef0123456789abcdef01',
        builtAt: '2026-08-05T03:00:00.000Z',
        migrationHead: '20260811180000_desistencia_do_cliente',
        schemaFingerprint: 'sha256:1234567890abcdef',
      }),
    );
    const identity = resolveBuildIdentity({}, path);
    expect(identity.commit).toBe('abcdef0123456789abcdef0123456789abcdef01');
    expect(identity.commitSource).toBe('build-info.json');
    expect(identity.builtAt).toBe('2026-08-05T03:00:00.000Z');
    expect(identity.migrationHead).toBe(
      '20260811180000_desistencia_do_cliente',
    );
    expect(identity.schemaFingerprint).toBe('sha256:1234567890abcdef');
  });

  it('usa o builtAt do arquivo mesmo quando o commit vem da plataforma', () => {
    const path = buildInfoFile(
      JSON.stringify({
        commit: 'f'.repeat(40),
        builtAt: '2026-08-05T03:00:00.000Z',
      }),
    );
    const identity = resolveBuildIdentity(
      { RAILWAY_GIT_COMMIT_SHA: '2'.repeat(40) },
      path,
    );
    expect(identity.commit).toBe('2'.repeat(40));
    expect(identity.commitSource).toBe('RAILWAY_GIT_COMMIT_SHA');
    expect(identity.builtAt).toBe('2026-08-05T03:00:00.000Z');
  });

  it('admite nao saber diante de arquivo ausente ou corrompido', () => {
    for (const identity of [
      resolveBuildIdentity({}, join(directory, 'missing.json')),
      resolveBuildIdentity({}, buildInfoFile('{corrompido')),
    ]) {
      expect(identity.commit).toBeNull();
      expect(identity.commitSource).toBeNull();
      expect(identity.builtAt).toBeNull();
      expect(identity.migrationHead).toBeNull();
      expect(identity.schemaFingerprint).toBeNull();
    }
  });

  it('rejeita commit que nao e hex e builtAt que nao e data', () => {
    const path = buildInfoFile(
      JSON.stringify({ commit: 'rm -rf /; not-a-sha', builtAt: 'ontem' }),
    );
    const identity = resolveBuildIdentity({}, path);
    expect(identity.commit).toBeNull();
    expect(identity.builtAt).toBeNull();
  });

  it('ignora espaco em branco vindo do painel de variaveis', () => {
    const identity = resolveBuildIdentity(
      { APP_GIT_SHA: '   ', RAILWAY_GIT_COMMIT_SHA: `  ${'a'.repeat(40)}  ` },
      join(directory, 'missing.json'),
    );
    expect(identity.commit).toBe('a'.repeat(40));
    expect(identity.commitSource).toBe('RAILWAY_GIT_COMMIT_SHA');
  });

  it('rejeita SHA invalido vindo do ambiente e aceita identidade de schema explicita', () => {
    const identity = resolveBuildIdentity(
      {
        APP_GIT_SHA: 'nao-e-sha',
        APP_SCHEMA_MIGRATION_HEAD: '20260811180000_desistencia_do_cliente',
        APP_SCHEMA_FINGERPRINT: 'sha256:abcdef0123456789',
      },
      join(directory, 'missing.json'),
    );
    expect(identity.commit).toBeNull();
    expect(identity.migrationHead).toBe(
      '20260811180000_desistencia_do_cliente',
    );
    expect(identity.schemaFingerprint).toBe('sha256:abcdef0123456789');
  });
});

describe('observabilityAccessGranted', () => {
  const token = 'b'.repeat(40);

  it('falha fechado em producao sem token configurado', () => {
    expect(
      observabilityAccessGranted({
        authorization: undefined,
        configuredToken: undefined,
        nodeEnv: 'production',
      }),
    ).toBe(false);
  });

  it('permanece aberto fora de producao sem token configurado', () => {
    expect(
      observabilityAccessGranted({
        authorization: undefined,
        configuredToken: '',
        nodeEnv: 'development',
      }),
    ).toBe(true);
  });

  it('recusa token errado e aceita o correto', () => {
    expect(
      observabilityAccessGranted({
        authorization: 'Bearer token-errado',
        configuredToken: token,
        nodeEnv: 'production',
      }),
    ).toBe(false);
    expect(
      observabilityAccessGranted({
        authorization: `Bearer ${token}`,
        configuredToken: token,
        nodeEnv: 'production',
      }),
    ).toBe(true);
  });
});
