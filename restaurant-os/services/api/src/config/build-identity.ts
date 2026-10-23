import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Identidade de release de UM processo: commit, instante do build e uma
 * impressao digital da configuracao NAO-secreta.
 *
 * Este arquivo e o unico dono das tres perguntas que a sonda de deploy faz a
 * qualquer processo ("qual commit?", "construido quando?", "com qual
 * configuracao?") justamente para que API e workers nunca respondam por
 * caminhos diferentes. A rota HTTP muda por processo (Nest na API, http puro em
 * worker-health.ts); a resolucao da resposta nao pode mudar junto.
 */

export type BuildIdentitySource =
  'APP_GIT_SHA' | 'RAILWAY_GIT_COMMIT_SHA' | 'build-info.json';

export type BuildIdentity = {
  /** Commit COMPLETO como declarado e publicado pelas sondas. */
  commit: string | null;
  commitSource: BuildIdentitySource | null;
  /** Instante do BUILD em ISO-8601 — nunca derivado do start do processo. */
  builtAt: string | null;
  migrationHead: string | null;
  schemaFingerprint: string | null;
};

export type BuildIdentityEnvironment = {
  APP_GIT_SHA?: unknown;
  RAILWAY_GIT_COMMIT_SHA?: unknown;
  APP_BUILD_AT?: unknown;
  APP_SCHEMA_MIGRATION_HEAD?: unknown;
  APP_SCHEMA_FINGERPRINT?: unknown;
};

/**
 * `buildCommand` dos railway.json grava este arquivo APOS `pnpm --filter api
 * build`, entao em producao ele mora ao lado do codigo compilado
 * (`dist/build-info.json`; este modulo compila para `dist/config/`). E o
 * fallback que fecha o `builtAt=null` medido em producao: nenhuma variavel de
 * runtime precisa ser configurada a mao para o build ter procedencia.
 */
const DEFAULT_BUILD_INFO_PATH = join(__dirname, '..', 'build-info.json');

/** SHA completo. Prefixo e util para tela, nao para identidade de release. */
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const MIGRATION_HEAD_PATTERN = /^\d{14}_[a-z0-9_]+$/;
const SCHEMA_FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{16}$/;

export function resolveBuildIdentity(
  environment: BuildIdentityEnvironment,
  buildInfoPath: string = DEFAULT_BUILD_INFO_PATH,
): BuildIdentity {
  // `APP_GIT_SHA` vence porque e explicito: quem constroi fora da Railway
  // (Docker, CI proprio) precisa conseguir declarar o commit, e a variavel da
  // plataforma pode sobreviver a um ambiente reaproveitado.
  const explicit = validCommit(environment.APP_GIT_SHA);
  const platform = validCommit(environment.RAILWAY_GIT_COMMIT_SHA);
  const declaredBuiltAt = trimmedString(environment.APP_BUILD_AT);
  const declaredMigrationHead = validMigrationHead(
    environment.APP_SCHEMA_MIGRATION_HEAD,
  );
  const declaredSchemaFingerprint = validSchemaFingerprint(
    environment.APP_SCHEMA_FINGERPRINT,
  );
  const fromFile = readBuildInfoFile(buildInfoPath);

  const commit = explicit || platform || fromFile.commit;
  return {
    // `null`, e nao `'unknown'`: a sonda precisa distinguir "build sem
    // procedencia" de um commit chamado unknown, e string vazia some no JSON.
    commit: commit || null,
    commitSource: explicit
      ? 'APP_GIT_SHA'
      : platform
        ? 'RAILWAY_GIT_COMMIT_SHA'
        : fromFile.commit
          ? 'build-info.json'
          : null,
    builtAt: declaredBuiltAt || fromFile.builtAt || null,
    migrationHead: declaredMigrationHead || fromFile.migrationHead || null,
    schemaFingerprint:
      declaredSchemaFingerprint || fromFile.schemaFingerprint || null,
  };
}

function readBuildInfoFile(path: string): {
  commit: string | null;
  builtAt: string | null;
  migrationHead: string | null;
  schemaFingerprint: string | null;
} {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!parsed || typeof parsed !== 'object') {
      return emptyBuildInfo();
    }
    const record = parsed as Record<string, unknown>;
    const commit = trimmedString(record.commit);
    const builtAt = trimmedString(record.builtAt);
    const migrationHead = validMigrationHead(record.migrationHead);
    const schemaFingerprint = validSchemaFingerprint(record.schemaFingerprint);
    return {
      commit: commit && COMMIT_PATTERN.test(commit) ? commit : null,
      // Um builtAt que nao parseia como data e lixo, nao evidencia.
      builtAt: builtAt && Number.isFinite(Date.parse(builtAt)) ? builtAt : null,
      migrationHead,
      schemaFingerprint,
    };
  } catch {
    // Arquivo ausente (build local, testes) ou corrompido: admitir nao saber.
    return emptyBuildInfo();
  }
}

/**
 * ALLOWLIST do fingerprint de configuracao. So entram interruptores e modos que
 * definem COMPORTAMENTO do processo e que ja sao publicos no repositorio
 * (.env.example, railway.json). Nunca inclua URL, host, credencial ou qualquer
 * valor derivado de segredo: o hash viaja em resposta HTTP e em log de boot, e
 * um hash sobre valor de baixa entropia e reversivel por forca bruta.
 *
 * `computeConfigFingerprint` le SOMENTE estas chaves do que receber — passar
 * `process.env` inteiro e seguro por construcao, e o spec prova que trocar
 * DATABASE_URL/METRICS_TOKEN/JWT nao altera o hash.
 */
export const CONFIG_FINGERPRINT_KEYS: readonly string[] = [
  'AI_DAILY_COST_CAP_CENTS',
  'AI_PRODUCTION_APPROVED_PROVIDER',
  'AI_PROVIDER',
  'AI_WEB_SEARCH',
  'AI_WEB_SEARCH_MAX_SEARCHES',
  'AI_CHAT_STREAMING',
  'AI_CHAT_HISTORY_TOKENS',
  'AI_CHAT_SUMMARY_MODEL',
  'AI_CHAT_DEEP_DEADLINE_MS',
  'AI_CHAT_MEMORY',
  'AI_CHAT_ATTACHMENTS',
  'AI_CHAT_ATTACHMENTS_DAILY_LIMIT',
  'AI_WEB_FETCH',
  'AI_WEB_FETCH_MAX_FETCHES',
  'ALERTS_ENGINE_ENABLED',
  'ANTHROPIC_COMPLEX_MODEL',
  'ANTHROPIC_DEFAULT_EFFORT',
  'ANTHROPIC_DEFAULT_MODEL',
  'ANTHROPIC_FAST_MODEL',
  'ANTHROPIC_MAX_RETRIES',
  'ANTHROPIC_REFUSAL_FALLBACK',
  'ANTHROPIC_TIMEOUT_MS',
  'AUTOPILOT_ENABLED',
  'BACKGROUND_JOBS_DISCARD_ENABLED',
  'BACKGROUND_JOB_SCHEDULERS_ENABLED',
  'BACKGROUND_JOBS_CONCURRENCY',
  'BACKGROUND_JOBS_DRAIN_LEGACY',
  'BACKGROUND_JOBS_MODE',
  'BACKGROUND_JOBS_REDRIVE_ENABLED',
  'BACKGROUND_JOBS_ROLE',
  'BACKGROUND_JOBS_TOPOLOGY',
  'BACKGROUND_JOBS_WORKER_LANES',
  'CONSOLIDATION_MONITOR_ENABLED',
  'COURIER_LINK',
  'DATABASE_STORAGE_LIMIT_BYTES',
  'DEAD_LETTER_SWEEP_ENABLED',
  'DELIVERY_ENABLED',
  'DEADLINE_MONITOR_ENABLED',
  'EVENT_COGNITION_ENABLED',
  'EVIDENCE_CACHE_TTL_MS',
  'IFOOD_WEBHOOK_ENABLED',
  'IFOOD_ENABLED',
  'IFOOD_ORDERS_ENABLED',
  'IFOOD_MANAGEMENT_ENABLED',
  'IMPERSONATION_ENABLED',
  'INITIATIVE_MONITOR_ENABLED',
  'INITIATIVE_ROLLOUT_ENABLED',
  'INTEGRATION_SYNC_ENABLED',
  'INTEGRATION_WRITES_ENABLED',
  'KAFKA_CONSUMER_ENABLED',
  'KAFKA_ENABLED',
  'LOAD_MONITOR_ENABLED',
  'MAIL_ENABLED',
  'MAIL_PROVIDER',
  'METRICS_ENABLED',
  'NFCE_CERTIFICATION_STATE',
  'NFCE_ISSUANCE_ENABLED',
  'NFCE_ISSUANCE_ENV',
  'NODE_ENV',
  'NUVEM_FISCAL_ENABLED',
  'OPENAI_COMPLEX_MODEL',
  'OPENAI_DEFAULT_MODEL',
  'OPENAI_DEFAULT_REASONING_EFFORT',
  'OPENAI_FAST_MODEL',
  'OPENAI_MAX_RETRIES',
  'OPENAI_STORE_RESPONSES',
  'OPENAI_TIMEOUT_MS',
  'OUTBOX_RELAY_ENABLED',
  'OUTBOX_REDRIVE_ENABLED',
  'OUTCOME_MONITOR_ENABLED',
  'PAGSEGURO_ENV',
  'PARTNER_API_ENABLED',
  'PATTERN_MONITOR_ENABLED',
  'PAYMENT_RECONCILE_ENABLED',
  'PROJECTIONS_SCHEDULER_ENABLED',
  'PUBLIC_ORDER_EXPIRY_ENABLED',
  'PUBLIC_ADDRESS_MAP',
  // Loja App v5 (29/09/2026): as duas capacidades novas e os tres modos nao
  // secretos do login do cliente. A referencia do cofre e o sal NAO entram.
  'PUBLIC_CUSTOMER_LOGIN',
  'PUBLIC_CUSTOMER_PASSWORD_LOGIN',
  'CUSTOMER_ACCOUNT_PUBLIC_ORIGIN',
  'CUSTOMER_SAVED_CARDS_ENABLED',
  'PUBLIC_TABLE',
  'CUSTOMER_OTP_CHANNEL',
  'CUSTOMER_OTP_SMS_PROVIDER',
  'CUSTOMER_OTP_TRIAL_MODE',
  'CUSTOMER_OTP_DAILY_BUDGET',
  'CUSTOMER_SESSION_DAYS',
  'PUBLIC_CARD_ONLINE',
  'TERMINAL_PAYMENTS',
  'TERMINAL_ORDERS',
  'TERMINAL_ORDERS_CERTIFICATION_STATE',
  'PUBLIC_COUPON',
  'PUBLIC_DELIVERY',
  'PUBLIC_PICKUP',
  'PUBLIC_PIX_ONLINE',
  'PUBLIC_VOUCHER_ON_DELIVERY',
  'PUBLIC_STOREFRONT',
  'PUBLIC_STORE_ENABLED',
  // Identificadores de versao, nunca as chaves HMAC correspondentes.
  'PUBLIC_STORE_HMAC_PREVIOUS_VERSION',
  'PUBLIC_STORE_HMAC_VERSION',
  'REALTIME_REDIS_ADAPTER_ENABLED',
  'REALTIME_REDIS_EMITTER_ENABLED',
  'TEF_CERTIFICATION_STATE',
  'TEF_ENABLED',
  'TEF_ENV',
  'TEF_PROVIDER',
  'TENANT_GUARD_MODE',
  // O JSON contem IDs e nunca entra em fingerprint/log; somente a policy
  // canônica expõe `scopeHash` no registro de frota.
  'SELF_SERVICE_ONBOARDING',
  'SELF_SIGNUP_ENABLED',
  'BILLING_CHARGE_PROVIDER',
  'BILLING_LIFECYCLE_ENABLED',
  'HTTP_ACCESS_LOG_ENABLED',
  'AI_MODE',
  'PIX_CHARGE_RECONCILER_ENABLED',
  'WEBHOOKS_ENABLED',
  'WORKER_HEALTH_ENABLED',
];

/**
 * Hash truncado (16 hex = 64 bits) da configuracao nao-secreta.
 *
 * O proposito e detectar DERIVA no MESMO servico entre duas observacoes — "o
 * container que respondeu ontem tinha outra configuracao?" — nao comparar
 * servicos entre si: a API le a visao validada pelo zod (com defaults) e os
 * workers leem `process.env` cru, entao os dois hashes so sao comparaveis
 * consigo mesmos. `String(value)` alinha `3` (coagido) com `'3'` (cru) para a
 * mesma chave; chave ausente e chave `undefined` produzem o mesmo hash.
 */
export function computeConfigFingerprint(
  values: Record<string, unknown>,
): string {
  const lines: string[] = [];
  // A allowlist ja e mantida ordenada, mas ordenar aqui torna o hash imune a
  // uma reordenacao acidental da lista em revisao futura.
  for (const key of [...CONFIG_FINGERPRINT_KEYS].sort()) {
    const value = values[key];
    // Configuracao e escalar por definicao (flag, modo, numero): objeto aqui
    // seria engano do chamador e viraria "[object Object]" no hash.
    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    ) {
      continue;
    }
    lines.push(`${key}=${String(value)}`);
  }
  return createHash('sha256')
    .update(lines.join('\n'))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Politica compartilhada de acesso a observabilidade (mesma do
 * `MetricsController` e do `HealthController`): em producao sem `METRICS_TOKEN`
 * a rota SOME (o chamador deve responder 404, nao 401 — para um terceiro o alvo
 * fica indistinguivel de rota inexistente); fora de producao sem token ela fica
 * aberta para nao atrapalhar o desenvolvimento local; com token configurado, a
 * comparacao e em tempo constante sobre digests de tamanho fixo, porque
 * comparar as strings cruas vazaria comprimento e prefixo do segredo.
 *
 * Extraida para ca porque o servidor de health dos workers nao vive dentro do
 * Nest e nao pode herdar o guard: sem esta funcao, a rota de versao do worker
 * nasceria com uma REIMPLEMENTACAO da politica — e reimplementacao de politica
 * de acesso e onde os furos nascem.
 */
export function observabilityAccessGranted(input: {
  authorization: string | undefined;
  configuredToken: string | undefined;
  nodeEnv: string | undefined;
}): boolean {
  const configured = (input.configuredToken ?? '').trim();
  if (!configured) {
    return (input.nodeEnv ?? 'development') !== 'production';
  }
  const provided = input.authorization?.match(/^Bearer (.+)$/i)?.[1] ?? '';
  return timingSafeEqual(digest(provided), digest(configured));
}

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function validCommit(value: unknown): string {
  const candidate = trimmedString(value).toLowerCase();
  return COMMIT_PATTERN.test(candidate) ? candidate : '';
}

function validMigrationHead(value: unknown): string | null {
  const candidate = trimmedString(value);
  return MIGRATION_HEAD_PATTERN.test(candidate) ? candidate : null;
}

function validSchemaFingerprint(value: unknown): string | null {
  const candidate = trimmedString(value);
  return SCHEMA_FINGERPRINT_PATTERN.test(candidate) ? candidate : null;
}

function emptyBuildInfo() {
  return {
    commit: null,
    builtAt: null,
    migrationHead: null,
    schemaFingerprint: null,
  };
}
