import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BackgroundJobsService } from '../background-jobs/background-jobs.service';
import type { PrismaService } from '../database/prisma.service';
import type { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import { HealthController } from '../health/health.controller';
import type { FleetRegistryService } from '../observability/fleet-registry.service';
import type { MetricsService } from '../observability/metrics.service';
import type { WebPushTransport } from '../operational-alerts/alert-push.transport';
import {
  CONFIG_FINGERPRINT_KEYS,
  computeConfigFingerprint,
  observabilityAccessGranted,
  resolveBuildIdentity,
} from './build-identity';
import { checkProductionDeploy } from './production-deploy-preflight';

/**
 * REL-SHA-001 e REL-ROLLBACK-001, lado do processo.
 *
 * `build-identity.ts` e o unico dono das tres perguntas que uma sonda de
 * deploy faz a qualquer processo: qual commit, construido quando, com qual
 * configuracao. Se a rota HTTP responder por um caminho proprio, duas
 * superficies do MESMO release podem discordar sem que nada acuse.
 *
 * Os adaptadores externos deste arquivo sao dois: o ARQUIVO de procedencia
 * gravado pelo build (`build-info.json`) e o `ConfigService` — os dois entram
 * como dubles que registram o que foi lido.
 */

const RELEASE_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PLATFORM_SHA = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const BUILT_AT = '2026-08-20T11:30:00.000Z';
const MIGRATION_HEAD = '20260815170000_money01_cash_adjustment_signed_amount';
const SCHEMA_FINGERPRINT = 'sha256:06a15efa82f12a20';
/** Placeholders MAIUSCULOS: nenhum segredo real entra em fixture. */
const OBSERVABILITY_TOKEN = 'FAKE_METRICS_TOKEN_PLACEHOLDER';
const SECRET_VALUES = {
  DATABASE_URL:
    'postgresql://user@database.internal:5432/DATABASE_SECRET_PLACEHOLDER',
  JWT_ACCESS_SECRET: 'JWT_ACCESS_SECRET_PLACEHOLDER',
  METRICS_TOKEN: OBSERVABILITY_TOKEN,
};

describe('REL-SHA-001 identidade de release do processo', () => {
  let workspace: string;

  beforeAll(() => {
    workspace = mkdtempSync(join(tmpdir(), 'rel-sha-build-info-'));
  });
  afterAll(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it('CONTRACT: a identidade tem shape fixo e nomeia a origem do SHA, sem inventar procedencia', () => {
    const semNada = resolveBuildIdentity({}, join(workspace, 'ausente.json'));
    expect(Object.keys(semNada).sort()).toEqual([
      'builtAt',
      'commit',
      'commitSource',
      'migrationHead',
      'schemaFingerprint',
    ]);
    // `null` e nao 'unknown': a sonda precisa distinguir build sem procedencia
    // de um commit que por acaso se chame unknown.
    expect(semNada).toEqual({
      commit: null,
      commitSource: null,
      builtAt: null,
      migrationHead: null,
      schemaFingerprint: null,
    });

    const explicito = resolveBuildIdentity(
      { APP_GIT_SHA: RELEASE_SHA, RAILWAY_GIT_COMMIT_SHA: PLATFORM_SHA },
      join(workspace, 'ausente.json'),
    );
    expect(explicito.commit).toBe(RELEASE_SHA);
    expect(explicito.commitSource).toBe('APP_GIT_SHA');

    const daPlataforma = resolveBuildIdentity(
      { RAILWAY_GIT_COMMIT_SHA: PLATFORM_SHA },
      join(workspace, 'ausente.json'),
    );
    expect(daPlataforma.commit).toBe(PLATFORM_SHA);
    expect(daPlataforma.commitSource).toBe('RAILWAY_GIT_COMMIT_SHA');
  });

  it('CONTRACT: /health/version publica exatamente a identidade resolvida — nenhuma superficie responde por caminho proprio', () => {
    const environment = releaseEnvironment();
    const { controller } = healthController(environment);

    const payload = controller.version(`Bearer ${OBSERVABILITY_TOKEN}`);
    const identidade = resolveBuildIdentity(
      environment,
      join(workspace, 'ausente.json'),
    );

    expect(payload.service).toBe('restaurant-os-api');
    expect(payload.commit).toBe(identidade.commit);
    expect(payload.commitSource).toBe(identidade.commitSource);
    expect(payload.builtAt).toBe(identidade.builtAt);
    expect(payload.migrationHead).toBe(identidade.migrationHead);
    expect(payload.schemaFingerprint).toBe(identidade.schemaFingerprint);
    expect(payload.configFingerprint).toBe(
      computeConfigFingerprint(environment),
    );
    expect(payload.configFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(payload.commit).toBe(RELEASE_SHA);
  });

  it('CONTRACT: a resposta de versao nao carrega segredo e o fingerprint nao muda quando so o segredo muda', () => {
    const base = releaseEnvironment();
    const outroSegredo = {
      ...base,
      DATABASE_URL:
        'postgresql://outro@database.internal:5432/OUTRO_PLACEHOLDER',
      JWT_ACCESS_SECRET: 'OUTRO_JWT_PLACEHOLDER',
      METRICS_TOKEN: OBSERVABILITY_TOKEN,
    };

    expect(computeConfigFingerprint(outroSegredo)).toBe(
      computeConfigFingerprint(base),
    );

    const { controller } = healthController(base);
    const serializado = JSON.stringify(
      controller.version(`Bearer ${OBSERVABILITY_TOKEN}`),
    );
    for (const valor of Object.values(SECRET_VALUES)) {
      expect(serializado).not.toContain(valor);
    }
    // Trocar uma chave de COMPORTAMENTO muda o hash: o fingerprint continua
    // servindo para detectar deriva de configuracao no mesmo servico.
    expect(
      computeConfigFingerprint({ ...base, AI_MODE: 'read-only' }),
    ).not.toBe(computeConfigFingerprint(base));
  });

  it('CONTRACT: o preflight de producao recusa capacidade proibida e nomeia SO a variavel, nunca o valor', () => {
    const limpo = checkProductionDeploy(productionEnvironment(), 'api');
    expect(limpo).toEqual({ ok: true, issues: [] });

    // O QUE ESTE TESTE MEDE E A FORMA DO RELATORIO — duas recusas de familias
    // diferentes, cada issue com exatamente `code` e `name`, e nenhum VALOR
    // recebido no serializado. QUAL capacidade esta fechada e acidente, e por
    // isso o alvo ja mudou duas vezes sem o caso perder nada:
    //   - ate 25/08/2026 era PUBLIC_PIX_ONLINE, que virou canario;
    //   - ate 26/08/2026 era PUBLIC_CARD_ONLINE, ate o dono aprovar
    //     BLK-CARD-001 (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md);
    //   - hoje e TERMINAL_PAYMENTS, sob BLK-TEF-001. `BLOCKED_HARDWARE` nao se
    //     fecha com assinatura: a evidencia e venda, cancelamento, QUEDA,
    //     retomada e settlement em aparelho real. E a parede de dinheiro que
    //     sobrou de pe, e enquanto ela estiver la este caso tem alvo.
    const proibido = checkProductionDeploy(
      productionEnvironment({
        IMPERSONATION_ENABLED: 'true',
        TERMINAL_PAYMENTS: 'true',
      }),
      'api',
    );

    expect(proibido.ok).toBe(false);
    expect(proibido.issues).toEqual(
      expect.arrayContaining([
        { code: 'SUP_01_NOT_CERTIFIED', name: 'IMPERSONATION_ENABLED' },
        { code: 'BLK_TEF_001_NOT_CERTIFIED', name: 'TERMINAL_PAYMENTS' },
      ]),
    );
    for (const issue of proibido.issues) {
      expect(Object.keys(issue).sort()).toEqual(['code', 'name']);
      expect(issue.code).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(issue.name).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
    // Um relatorio de preflight viaja em log de deploy: nenhum VALOR recebido
    // pode aparecer nele.
    const serializado = JSON.stringify(proibido);
    for (const valor of Object.values(SECRET_VALUES)) {
      expect(serializado).not.toContain(valor);
    }
  });

  it('CONTRACT: producao sem identidade de release declarada e recusada antes do boot', () => {
    const semSha = productionEnvironment();
    delete semSha.APP_GIT_SHA;

    const resultado = checkProductionDeploy(semSha, 'api');

    expect(resultado.ok).toBe(false);
    expect(resultado.issues.map((issue) => issue.name)).toContain(
      'APP_GIT_SHA',
    );
  });

  it('FAKE_ADAPTER: build-info.json do artefato fecha commit e builtAt sem nenhuma variavel de runtime', () => {
    const path = join(workspace, 'build-info.json');
    writeFileSync(
      path,
      JSON.stringify({
        commit: RELEASE_SHA,
        builtAt: BUILT_AT,
        migrationHead: MIGRATION_HEAD,
        schemaFingerprint: SCHEMA_FINGERPRINT,
      }),
      'utf8',
    );

    expect(resolveBuildIdentity({}, path)).toEqual({
      commit: RELEASE_SHA,
      commitSource: 'build-info.json',
      builtAt: BUILT_AT,
      migrationHead: MIGRATION_HEAD,
      schemaFingerprint: SCHEMA_FINGERPRINT,
    });
    // Variavel explicita continua vencendo o arquivo: quem constroi fora da
    // plataforma precisa conseguir declarar o commit.
    expect(
      resolveBuildIdentity({ APP_GIT_SHA: PLATFORM_SHA }, path).commit,
    ).toBe(PLATFORM_SHA);
  });

  it('FAKE_ADAPTER: o ConfigService duble registra as leituras — /health/version le a allowlist e nenhum segredo', () => {
    const { controller, reads } = healthController(releaseEnvironment());

    controller.version(`Bearer ${OBSERVABILITY_TOKEN}`);

    for (const key of CONFIG_FINGERPRINT_KEYS) {
      expect(reads).toContain(key);
    }
    for (const segredo of [
      'DATABASE_URL',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'MFA_ENCRYPTION_KEY',
      'SECRETS_MASTER_KEY',
    ]) {
      expect(reads).not.toContain(segredo);
    }
    // A rota so le identidade, allowlist e o token que a fecha.
    const forasteiros = reads.filter(
      (key) =>
        !CONFIG_FINGERPRINT_KEYS.includes(key) &&
        ![
          'APP_GIT_SHA',
          'RAILWAY_GIT_COMMIT_SHA',
          'APP_BUILD_AT',
          'APP_SCHEMA_MIGRATION_HEAD',
          'APP_SCHEMA_FINGERPRINT',
          'METRICS_TOKEN',
        ].includes(key),
    );
    expect(forasteiros).toEqual([]);
  });

  it('FAULT_INJECTION: build-info.json corrompido, vazio ou com tipo errado devolve null — nunca um SHA inventado', () => {
    const path = join(workspace, 'corrompido.json');
    const corrupcoes = [
      '',
      'nao e json',
      '[]',
      'null',
      JSON.stringify({ commit: 12345 }),
      JSON.stringify({ commit: `${RELEASE_SHA}extra` }),
      JSON.stringify({ commit: RELEASE_SHA.slice(0, 39) }),
    ];

    for (const conteudo of corrupcoes) {
      writeFileSync(path, conteudo, 'utf8');
      const identidade = resolveBuildIdentity({}, path);
      expect(identidade.commit).toBeNull();
      expect(identidade.commitSource).toBeNull();
    }

    // Um builtAt que nao parseia como data e lixo, nao evidencia de build.
    writeFileSync(
      path,
      JSON.stringify({ commit: RELEASE_SHA, builtAt: 'ontem a noite' }),
      'utf8',
    );
    const comDataInvalida = resolveBuildIdentity({}, path);
    expect(comDataInvalida.commit).toBe(RELEASE_SHA);
    expect(comDataInvalida.builtAt).toBeNull();
  });

  it('FAULT_INJECTION: SHA fora do formato no ambiente nao vira identidade de release', () => {
    const ausente = join(workspace, 'ausente.json');
    for (const invalido of [
      RELEASE_SHA.slice(0, 39),
      `${RELEASE_SHA}0`,
      'unknown',
      'HEAD',
      '',
      undefined,
      null,
      42,
      { commit: RELEASE_SHA },
    ]) {
      const identidade = resolveBuildIdentity(
        { APP_GIT_SHA: invalido },
        ausente,
      );
      expect(identidade.commit).toBeNull();
      expect(identidade.commitSource).toBeNull();
    }

    // Ruido de copiar e colar e normalizado, nao rejeitado: o SHA continua
    // sendo o mesmo fato.
    expect(
      resolveBuildIdentity(
        { APP_GIT_SHA: `  ${RELEASE_SHA.toUpperCase()}  ` },
        ausente,
      ).commit,
    ).toBe(RELEASE_SHA);

    // Migration head e fingerprint tem formato proprio e nao aceitam qualquer
    // string: uma sonda que compara schema precisa comparar carimbo valido.
    const comLixo = resolveBuildIdentity(
      {
        APP_GIT_SHA: RELEASE_SHA,
        APP_SCHEMA_MIGRATION_HEAD: 'ultima',
        APP_SCHEMA_FINGERPRINT: 'sha256:naoehex',
      },
      ausente,
    );
    expect(comLixo.migrationHead).toBeNull();
    expect(comLixo.schemaFingerprint).toBeNull();
  });

  it('NEGATIVE_AUTH: sem o token /health/version SOME (404) e nao revela commit nem configuracao', () => {
    const { controller } = healthController(releaseEnvironment());

    for (const authorization of [
      undefined,
      '',
      'Bearer ',
      'Bearer TOKEN_ERRADO_PLACEHOLDER',
      OBSERVABILITY_TOKEN,
    ]) {
      expect(() => controller.version(authorization)).toThrow(
        NotFoundException,
      );
    }
    expect(() =>
      controller.version(`Bearer ${OBSERVABILITY_TOKEN}`),
    ).not.toThrow();

    // A politica e compartilhada com o health server dos workers: fora de
    // producao sem token a rota fica aberta, em producao sem token ela some.
    expect(
      observabilityAccessGranted({
        authorization: undefined,
        configuredToken: '',
        nodeEnv: 'production',
      }),
    ).toBe(false);
    expect(
      observabilityAccessGranted({
        authorization: undefined,
        configuredToken: '',
        nodeEnv: 'development',
      }),
    ).toBe(true);
  });

  it('REPLAY_IDEMPOTENCY: resolver a identidade N vezes devolve o mesmo valor e nao toca o artefato', () => {
    const path = join(workspace, 'replay.json');
    writeFileSync(
      path,
      JSON.stringify({ commit: RELEASE_SHA, builtAt: BUILT_AT }),
      'utf8',
    );
    const antes = {
      conteudo: readFileSync(path, 'utf8'),
      tamanho: statSync(path).size,
      mtime: statSync(path).mtimeMs,
    };

    const leituras = [1, 2, 3].map(() => resolveBuildIdentity({}, path));

    expect(leituras[1]).toEqual(leituras[0]);
    expect(leituras[2]).toEqual(leituras[0]);
    expect({
      conteudo: readFileSync(path, 'utf8'),
      tamanho: statSync(path).size,
      mtime: statSync(path).mtimeMs,
    }).toEqual(antes);
  });

  it('REPLAY_IDEMPOTENCY: o preflight julga duas vezes o mesmo ambiente com o mesmo veredito e sem mutar a entrada', () => {
    const environment = productionEnvironment({
      IMPERSONATION_ENABLED: 'true',
    });
    const copia = structuredClone(environment);

    const primeira = checkProductionDeploy(environment, 'api');
    const segunda = checkProductionDeploy(environment, 'api');

    expect(segunda).toEqual(primeira);
    expect(environment).toEqual(copia);
    expect(primeira.ok).toBe(false);
  });
});

/** Ambiente de um processo carimbado, como a Railway o entrega. */
function releaseEnvironment(): Record<string, unknown> {
  return {
    APP_GIT_SHA: RELEASE_SHA,
    APP_BUILD_AT: BUILT_AT,
    APP_SCHEMA_MIGRATION_HEAD: MIGRATION_HEAD,
    APP_SCHEMA_FINGERPRINT: SCHEMA_FINGERPRINT,
    NODE_ENV: 'production',
    AI_MODE: 'off',
    METRICS_ENABLED: 'true',
    ...SECRET_VALUES,
  };
}

/**
 * HealthController com um `ConfigService` duble que REGISTRA cada chave lida.
 * As demais dependencias nao participam da rota de versao.
 */
function healthController(values: Record<string, unknown>) {
  const reads: string[] = [];
  const config = {
    get: (key: string, fallback?: unknown) => {
      reads.push(key);
      const value = values[key];
      return value === undefined ? fallback : value;
    },
  } as unknown as ConfigService;

  const controller = new HealthController(
    {} as unknown as PrismaService,
    {} as unknown as MetricsService,
    config,
    {} as unknown as OutboxObservabilityService,
    {} as unknown as FleetRegistryService,
    {} as unknown as BackgroundJobsService,
    {} as unknown as WebPushTransport,
  );
  return { controller, reads, config };
}

/**
 * Contrato de producao completo. Copiado do fixture do preflight para que este
 * arquivo julgue a variavel PROIBIDA e nada mais.
 */
function productionEnvironment(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    NODE_ENV: 'production',
    APP_GIT_SHA: RELEASE_SHA,
    DATABASE_URL: SECRET_VALUES.DATABASE_URL,
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    MFA_ENCRYPTION_KEY_VERSION: '1',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
    FLEET_PROCESS_ROLE: 'api',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REDIS_URL: 'rediss://user:REDIS_PASSWORD_PLACEHOLDER@redis.internal:6379',
    KAFKA_ENABLED: 'false',
    OUTBOX_RELAY_ENABLED: 'false',
    TRUST_PROXY: '10.0.0.0/8',
    CORS_ORIGIN: 'https://admin.restaurant.example',
    TENANT_GUARD_MODE: 'enforce',
    METRICS_TOKEN: 'm'.repeat(32),
    METRICS_ENABLED: 'true',
    ALERTS_ENGINE_ENABLED: 'true',
    VAPID_PUBLIC_KEY: 'v'.repeat(87),
    VAPID_PRIVATE_KEY: 'p'.repeat(43),
    VAPID_SUBJECT: 'mailto:ops@restaurant.example',
    DATABASE_STORAGE_LIMIT_BYTES: 10_737_418_240,
    LOG_PSEUDONYM_KEY: 'l'.repeat(32),
    PUBLIC_STOREFRONT: 'false',
    PUBLIC_PICKUP: 'false',
    PUBLIC_DELIVERY: 'false',
    PUBLIC_PIX_ONLINE: 'false',
    PUBLIC_CARD_ONLINE: 'false',
    TERMINAL_PAYMENTS: 'false',
    TERMINAL_ORDERS: 'false',
    PUBLIC_VOUCHER_ON_DELIVERY: 'false',
    AI_MODE: 'off',
    IFOOD_ENABLED: 'false',
    IFOOD_ORDERS_ENABLED: 'false',
    INTEGRATION_WRITES_ENABLED: 'false',
    IMPERSONATION_ENABLED: 'false',
    SELF_SERVICE_ONBOARDING: 'false',
    DELIVERY_ENABLED: 'false',
    PUBLIC_COUPON: 'false',
    PUBLIC_ADDRESS_MAP: 'false',
    COURIER_LINK: 'false',
    PUBLIC_CUSTOMER_LOGIN: 'false',
    PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'false',
    PUBLIC_TABLE: 'false',
    // 29/08/2026 — o preflight passou a exigir DECISAO escrita sobre o prazo de
    // guarda (`checkRetentionDecision`). `'false'` e uma decisao completa; a
    // omissao e o que reprova, porque foi assim que o motor de retencao passou
    // dois meses parado em producao sem nada ficar vermelho.
    RETENTION_SWEEP_ENABLED: 'false',
    RETENTION_PURGE_ENABLED: 'false',
    ...overrides,
  };
}
