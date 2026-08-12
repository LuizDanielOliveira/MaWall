import { isIP } from 'node:net';

import { envSchema, type Env } from './env.schema';
import {
  RedisConfigurationError,
  resolveRedisConnection,
} from './redis-connection';
import { releaseCapabilityIssues } from './release-capabilities';

export type ProductionDeployProfile = 'api' | 'worker' | 'consumer';

export interface ProductionDeployIssue {
  code: string;
  name: string;
}

export interface ProductionDeployPreflightResult {
  ok: boolean;
  issues: ProductionDeployIssue[];
}

const LOCAL_HOSTNAMES = new Set([
  'localhost',
  '0.0.0.0',
  '::',
  '::1',
  'host.docker.internal',
]);

const AI_SCHEMA_ISSUE_CODES: Readonly<Record<string, string>> = {
  OPENAI_API_KEY: 'AI_OPENAI_API_KEY_REQUIRED',
  AI_SAFETY_IDENTIFIER_SECRET: 'AI_SAFETY_IDENTIFIER_SECRET_REQUIRED',
  AI_DAILY_COST_CAP_CENTS: 'AI_DAILY_COST_CAP_REQUIRED',
  AI_ANTHROPIC_ROLLBACK_ENABLED: 'AI_ANTHROPIC_ROLLBACK_ACK_REQUIRED',
  ANTHROPIC_API_KEY: 'AI_ANTHROPIC_API_KEY_REQUIRED',
  OPENAI_STORE_RESPONSES: 'AI_RESPONSE_STORAGE_FORBIDDEN',
};

/**
 * Valida o contrato efetivo do deploy sem serializar nenhum valor recebido.
 * O schema sempre roda como producao; NODE_ENV e validado separadamente para
 * impedir que seu default de desenvolvimento esconda uma configuracao ausente.
 */
export function checkProductionDeploy(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
): ProductionDeployPreflightResult {
  const issues: ProductionDeployIssue[] = [];

  if (environment.NODE_ENV !== 'production') {
    addIssue(issues, 'NODE_ENV_NOT_PRODUCTION', 'NODE_ENV');
  }
  if (
    environment.MFA_ENCRYPTION_KEY_VERSION === undefined ||
    environment.MFA_ENCRYPTION_KEY_VERSION === ''
  ) {
    addIssue(
      issues,
      'MFA_ENCRYPTION_KEY_VERSION_REQUIRED',
      'MFA_ENCRYPTION_KEY_VERSION',
    );
  }

  const parsed = envSchema.safeParse({
    ...environment,
    NODE_ENV: 'production',
  });

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name =
        typeof issue.path[0] === 'string' ? issue.path[0] : 'ENVIRONMENT';
      if (
        name === 'KAFKA_BROKERS' &&
        environment.KAFKA_ENABLED === 'true' &&
        !hasConfiguredKafkaBroker(environment.KAFKA_BROKERS)
      ) {
        addIssue(issues, 'KAFKA_BROKERS_REQUIRED', 'KAFKA_BROKERS');
        continue;
      }
      if (
        name === 'SECRETS_MASTER_KEY' &&
        (environment.NUVEM_FISCAL_ENABLED === 'true' ||
          environment.WEBHOOKS_ENABLED === 'true')
      ) {
        addIssue(issues, 'SECRETS_MASTER_KEY_REQUIRED', 'SECRETS_MASTER_KEY');
        continue;
      }
      if (
        name === 'OUTBOX_RELAY_ENABLED' &&
        environment.OUTBOX_RELAY_ENABLED === 'true'
      ) {
        addIssue(issues, 'OUTBOX_KAFKA_REQUIRED', 'KAFKA_ENABLED');
        continue;
      }
      if (name === 'KAFKA_CONSUMER_TOPICS') {
        addIssue(
          issues,
          'KAFKA_CONSUMER_TOPICS_INVALID',
          'KAFKA_CONSUMER_TOPICS',
        );
        continue;
      }
      if (name === 'KAFKA_CONSUMER_DLQ_TOPIC') {
        addIssue(
          issues,
          'KAFKA_CONSUMER_DLQ_TOPIC_INVALID',
          'KAFKA_CONSUMER_DLQ_TOPIC',
        );
        continue;
      }
      if (name === 'REALTIME_REDIS_EMITTER_ENABLED') {
        addIssue(
          issues,
          'REALTIME_REDIS_EMITTER_REQUIRED',
          'REALTIME_REDIS_EMITTER_ENABLED',
        );
        continue;
      }
      if (
        name === 'REDIS_URL' ||
        name === 'REDIS_HOST' ||
        name === 'REDIS_PORT'
      ) {
        addIssue(issues, 'REDIS_ENDPOINT_INVALID', name);
        continue;
      }
      if (name === 'FLEET_PROCESS_ROLE') {
        addIssue(issues, 'FLEET_PROCESS_ROLE_INVALID', 'FLEET_PROCESS_ROLE');
        continue;
      }
      const aiIssueCode = AI_SCHEMA_ISSUE_CODES[name];
      if (aiIssueCode) {
        addIssue(issues, aiIssueCode, name);
        continue;
      }
      // O schema so sabe dizer "muito curto" (1..31 caracteres), e um token
      // curto nem chega a dar erro de autenticacao: derruba a validacao do env
      // no boot do processo. Ausente e curto tem a MESMA correcao — gerar um
      // segredo de 32+ caracteres —, entao o operador recebe um unico codigo.
      if (name === 'METRICS_TOKEN') {
        addIssue(issues, 'METRICS_TOKEN_REQUIRED', 'METRICS_TOKEN');
        continue;
      }
      addIssue(issues, 'ENV_SCHEMA_INVALID', name);
    }

    return result(issues);
  }

  checkProfile(parsed.data, profile, issues);
  // Recebe o environment CRU: precisamos distinguir "ausente" de "default do
  // schema". `TRUST_PROXY` e `TENANT_GUARD_MODE` sao ambos `.optional()`, entao
  // `parsed.data` nao consegue provar que o operador os declarou.
  checkProxyAndIsolation(environment, profile, issues);
  checkRedis(parsed.data, issues);
  checkObservability(parsed.data, profile, issues);
  checkKafkaAndOutbox(parsed.data, issues);
  checkKafkaConsumer(environment, profile, issues);
  checkPagSeguroIdempotency(environment, issues);
  checkProviderIdempotency(environment, issues);
  checkPausedAutonomy(parsed.data, issues);
  checkSinapseQueueCapacity(parsed.data, issues);
  checkReleaseIdentity(environment, issues);
  for (const issue of releaseCapabilityIssues(environment)) {
    addIssue(issues, issue.code, issue.name);
  }

  return result(issues);
}

function checkReleaseIdentity(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  const explicit = text(environment.APP_GIT_SHA);
  const platform = text(environment.RAILWAY_GIT_COMMIT_SHA);
  if (!explicit && !platform) {
    addIssue(issues, 'RELEASE_SHA_REQUIRED', 'APP_GIT_SHA');
  }
  if (explicit && platform && explicit !== platform) {
    addIssue(issues, 'RELEASE_SHA_CONFLICT', 'APP_GIT_SHA');
  }
}

function checkPausedAutonomy(env: Env, issues: ProductionDeployIssue[]) {
  if (env.AUTOPILOT_ENABLED === 'true') {
    addIssue(issues, 'AUTOPILOT_ROLLOUT_PAUSED', 'AUTOPILOT_ENABLED');
  }
  if (env.INITIATIVE_ROLLOUT_ENABLED === 'true') {
    addIssue(issues, 'INITIATIVE_ROLLOUT_PAUSED', 'INITIATIVE_ROLLOUT_ENABLED');
  }
}

/**
 * Os quatro comandos PagSeguro continuam CANONICAL_DEFAULT_OFF: o receipt HTTP
 * generico nao pode envolver chamada externa e compensacao. Enquanto nao
 * existir intent/receipt especializado, fornecer a credencial seria ativar uma
 * capacidade que o contrato de idempotencia deliberadamente recusa.
 */
function checkPagSeguroIdempotency(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  if (text(environment.PAGSEGURO_TOKEN)) {
    addIssue(issues, 'PAGSEGURO_IDEMPOTENCY_REQUIRED', 'PAGSEGURO_TOKEN');
  }
}

/** Escritas diretas em providers tambem aguardam journal/receipt duravel. */
function checkProviderIdempotency(
  environment: Record<string, unknown>,
  issues: ProductionDeployIssue[],
) {
  if (environment.INTEGRATION_WRITES_ENABLED === 'true') {
    addIssue(
      issues,
      'PROVIDER_IDEMPOTENCY_REQUIRED',
      'INTEGRATION_WRITES_ENABLED',
    );
  }
}

function checkSinapseQueueCapacity(env: Env, issues: ProductionDeployIssue[]) {
  const enabledCycles = [
    env.PATTERN_MONITOR_ENABLED,
    env.OUTCOME_MONITOR_ENABLED,
    env.CONSOLIDATION_MONITOR_ENABLED,
  ].filter((value) => value === 'true').length;
  const analyticCapacity = Math.max(0, env.BACKGROUND_JOBS_CONCURRENCY - 1);
  if (enabledCycles > analyticCapacity) {
    addIssue(
      issues,
      'SINAPSE_QUEUE_CAPACITY_EXCEEDED',
      'BACKGROUND_JOBS_CONCURRENCY',
    );
  }
}

export function productionDeployPreflightCli(
  argv: readonly string[] = process.argv.slice(2),
  environment: Record<string, unknown> = process.env,
  write: (line: string) => void = (line) => console.log(line),
): 0 | 1 {
  const profile = argv[0];
  if (profile !== 'api' && profile !== 'worker' && profile !== 'consumer') {
    write(
      JSON.stringify({
        code: 'DEPLOY_PROFILE_INVALID',
        name: 'DEPLOY_PROFILE',
      }),
    );
    return 1;
  }

  try {
    const preflight = checkProductionDeploy(environment, profile);
    if (preflight.ok) {
      write(
        JSON.stringify({
          code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
          name: profile,
        }),
      );
      return 0;
    }

    for (const issue of preflight.issues) {
      write(JSON.stringify(issue));
    }
    return 1;
  } catch {
    write(
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_INTERNAL_ERROR',
        name: 'PREFLIGHT',
      }),
    );
    return 1;
  }
}

/**
 * Dois controles que o preflight nao cobria e cujo defeito e SILENCIOSO: nada
 * quebra visivelmente quando estao errados, e por isso um ambiente novo sobe
 * comprometido sem aviso.
 *
 * TRUST_PROXY — atras de um reverse proxy (a Railway e um), sem `trust proxy`
 * o Express reporta o IP DO PROXY em `req.ip` para 100% das requisicoes. Isso
 * colapsa o tracker do rate limit (redis-throttler.storage.ts usa `req.ip`) num
 * unico bucket global: o teto de 5/min do /auth/login passa a valer para a
 * plataforma inteira, e a auditoria grava o balanceador no lugar do cliente.
 * Todas as defesas por IP (lockout, throttle, enumeracao) ficam sobre chao falso.
 *
 * TENANT_GUARD_MODE — produção aceita somente `enforce`. `log` entrega a
 * resposta após observar a violação e `off` remove o guard; ambos são estados
 * incompatíveis com um candidato público.
 */
function checkProxyAndIsolation(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  // Só a API termina requisição HTTP; worker e consumer não têm `req.ip`.
  if (profile === 'api') {
    const trustProxy =
      typeof environment.TRUST_PROXY === 'string'
        ? environment.TRUST_PROXY.trim()
        : '';
    // `api.bootstrap.ts` so aplica `app.set('trust proxy', ...)` quando a
    // variavel tem conteudo; 'false' e string vazia deixam o Express no default
    // (desligado), que e exatamente o estado silenciosamente quebrado.
    if (!trustProxy || trustProxy.toLowerCase() === 'false') {
      addIssue(issues, 'TRUST_PROXY_REQUIRED', 'TRUST_PROXY');
    }
  }

  const guardMode =
    typeof environment.TENANT_GUARD_MODE === 'string'
      ? environment.TENANT_GUARD_MODE.trim()
      : '';
  if (guardMode !== 'enforce') {
    addIssue(issues, 'TENANT_GUARD_MODE_ENFORCE_REQUIRED', 'TENANT_GUARD_MODE');
  }
}

function checkProfile(
  env: Env,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile === 'api') {
    checkFleetProcessRole(env, 'api', issues);
    if (env.BACKGROUND_JOBS_ROLE !== 'api') {
      addIssue(issues, 'DEPLOY_PROFILE_ROLE_INVALID', 'BACKGROUND_JOBS_ROLE');
    }
    if (env.BACKGROUND_JOBS_MODE !== 'queue') {
      addIssue(issues, 'DEPLOY_PROFILE_MODE_INVALID', 'BACKGROUND_JOBS_MODE');
    }
    return;
  }

  if (env.BACKGROUND_JOBS_ROLE !== 'worker') {
    addIssue(issues, 'DEPLOY_PROFILE_ROLE_INVALID', 'BACKGROUND_JOBS_ROLE');
  }
  const expectedMode = profile === 'consumer' ? 'off' : 'queue';
  if (env.BACKGROUND_JOBS_MODE !== expectedMode) {
    addIssue(issues, 'DEPLOY_PROFILE_MODE_INVALID', 'BACKGROUND_JOBS_MODE');
  }
  if (env.WORKER_HEALTH_ENABLED !== 'true') {
    addIssue(issues, 'WORKER_HEALTH_REQUIRED', 'WORKER_HEALTH_ENABLED');
  }
  if (profile === 'consumer') {
    checkFleetProcessRole(env, 'kafka', issues);
  }
  if (profile === 'worker') {
    if (env.BACKGROUND_JOBS_TOPOLOGY !== 'lanes') {
      addIssue(
        issues,
        'BACKGROUND_JOBS_TOPOLOGY_INVALID',
        'BACKGROUND_JOBS_TOPOLOGY',
      );
    }
    const lanes = env.BACKGROUND_JOBS_WORKER_LANES.split(',')
      .map((lane) => lane.trim())
      .filter(Boolean);
    if (
      lanes.length === 1 &&
      ['critical', 'outbound', 'analytics'].includes(lanes[0] ?? '')
    ) {
      checkFleetProcessRole(
        env,
        lanes[0] as 'critical' | 'outbound' | 'analytics',
        issues,
      );
    }
    if (
      lanes.length !== 1 ||
      !['critical', 'outbound', 'analytics'].includes(lanes[0] ?? '')
    ) {
      addIssue(
        issues,
        'BACKGROUND_JOBS_WORKER_LANE_INVALID',
        'BACKGROUND_JOBS_WORKER_LANES',
      );
    }
  }
}

function checkFleetProcessRole(
  env: Env,
  expected: NonNullable<Env['FLEET_PROCESS_ROLE']>,
  issues: ProductionDeployIssue[],
) {
  if (env.FLEET_PROCESS_ROLE !== expected) {
    addIssue(issues, 'FLEET_PROCESS_ROLE_INVALID', 'FLEET_PROCESS_ROLE');
  }
}

function checkKafkaConsumer(
  environment: Record<string, unknown>,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile !== 'consumer') return;
  if (environment.KAFKA_CONSUMER_ENABLED !== 'true') {
    addIssue(issues, 'KAFKA_CONSUMER_NOT_ENABLED', 'KAFKA_CONSUMER_ENABLED');
  }
  if (!hasConfiguredKafkaBroker(environment.KAFKA_BROKERS)) {
    addIssue(issues, 'KAFKA_BROKERS_REQUIRED', 'KAFKA_BROKERS');
  }
  const topics =
    typeof environment.KAFKA_CONSUMER_TOPICS === 'string'
      ? environment.KAFKA_CONSUMER_TOPICS.split(',')
          .map((topic) => topic.trim())
          .filter(Boolean)
      : [];
  if (
    topics.length === 0 ||
    topics.some((topic) => !/^[A-Za-z0-9._-]{1,249}$/.test(topic))
  ) {
    addIssue(issues, 'KAFKA_CONSUMER_TOPICS_INVALID', 'KAFKA_CONSUMER_TOPICS');
  }
  const dlqTopic =
    typeof environment.KAFKA_CONSUMER_DLQ_TOPIC === 'string'
      ? environment.KAFKA_CONSUMER_DLQ_TOPIC.trim()
      : '';
  if (!/^[A-Za-z0-9._-]{1,249}$/.test(dlqTopic) || topics.includes(dlqTopic)) {
    addIssue(
      issues,
      'KAFKA_CONSUMER_DLQ_TOPIC_INVALID',
      'KAFKA_CONSUMER_DLQ_TOPIC',
    );
  }
  for (const [name, pattern] of [
    ['KAFKA_CONSUMER_CLIENT_ID', /^[a-zA-Z0-9._-]{1,64}$/],
    ['KAFKA_CONSUMER_GROUP_ID', /^[a-z][a-z0-9._-]{2,127}$/],
  ] as const) {
    const value = environment[name];
    if (typeof value !== 'string' || !pattern.test(value.trim())) {
      addIssue(issues, `${name}_INVALID`, name);
    }
  }
  if (
    environment.KAFKA_CONSUMER_FROM_BEGINNING !== 'false' &&
    environment.KAFKA_CONSUMER_FROM_BEGINNING !== 'true'
  ) {
    addIssue(
      issues,
      'KAFKA_CONSUMER_FROM_BEGINNING_INVALID',
      'KAFKA_CONSUMER_FROM_BEGINNING',
    );
  }
  if (environment.REALTIME_REDIS_ADAPTER_ENABLED !== 'true') {
    addIssue(
      issues,
      'REALTIME_REDIS_ADAPTER_REQUIRED',
      'REALTIME_REDIS_ADAPTER_ENABLED',
    );
  }
  if (environment.REALTIME_REDIS_EMITTER_ENABLED !== 'true') {
    addIssue(
      issues,
      'REALTIME_REDIS_EMITTER_REQUIRED',
      'REALTIME_REDIS_EMITTER_ENABLED',
    );
  }
}

function checkRedis(env: Env, issues: ProductionDeployIssue[]) {
  let endpoint: ReturnType<typeof resolveRedisConnection>;
  try {
    endpoint = resolveRedisConnection({
      get: <T = unknown>(key: string) => env[key as keyof Env] as T | undefined,
    });
  } catch (error) {
    const name =
      error instanceof RedisConfigurationError
        ? redisIssueName(error.code)
        : 'REDIS_URL';
    addIssue(issues, 'REDIS_ENDPOINT_INVALID', name);
    return;
  }
  if (!endpoint) {
    addIssue(issues, 'REDIS_ENDPOINT_REQUIRED', 'REDIS_URL');
    return;
  }
  if (!isRemoteRedisHost(endpoint.host)) {
    addIssue(
      issues,
      'REDIS_ENDPOINT_NOT_REMOTE',
      endpoint.source === 'url' ? 'REDIS_URL' : 'REDIS_HOST',
    );
  }
}

/**
 * Sem `METRICS_TOKEN` em producao, TRES rotas somem de uma vez — `/api/metrics`,
 * `/api/health/version` e `/api/health/operations/outbox` — porque as duas
 * guardas (`metrics.controller.ts` e `health.controller.ts`) falham fechado
 * quando o segredo esta ausente. E falham com 404, nao com 401: para quem
 * coleta, o alvo fica indistinguivel de "rota nao implementada", e o deploy
 * sobe com observabilidade zerada sem nenhum sinal de que a causa e credencial.
 * O preflight passava feliz nesse estado — e por isso o token nunca foi criado.
 *
 * O comprimento e medido DEPOIS do trim porque e assim que as duas guardas leem
 * o valor: um segredo de 32 caracteres com espaco na ponta vale 31 na
 * comparacao real, e uma quebra de linha colada na variavel da plataforma vira
 * um 404 silencioso em vez de erro de configuracao.
 *
 * So a API exige o token. Worker e consumer tambem expoem `/health/version`
 * (`worker-health.ts`), mas com a mesma politica fail-closed de
 * `observabilityAccessGranted`: sem o segredo a rota responde 404 e nada vaza —
 * o processo sobe integro, apenas sem sonda de versao. Ja na API o 404
 * silencioso zera a coleta de metricas inteira, que e o estado que este check
 * existe para impedir. Quem quiser sondar a versao dos workers configura
 * METRICS_TOKEN neles tambem; o preflight nao transforma isso em obrigacao.
 */
function checkObservability(
  env: Env,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile !== 'api') return;
  if ((env.METRICS_TOKEN?.trim() ?? '').length < 32) {
    addIssue(issues, 'METRICS_TOKEN_REQUIRED', 'METRICS_TOKEN');
  }
}

function checkKafkaAndOutbox(env: Env, issues: ProductionDeployIssue[]) {
  const hasBrokers = hasConfiguredKafkaBroker(env.KAFKA_BROKERS);
  const kafkaEnabled =
    env.KAFKA_ENABLED === 'true' ||
    (env.KAFKA_ENABLED === 'auto' && hasBrokers);

  if (env.KAFKA_ENABLED === 'true' && !hasBrokers) {
    addIssue(issues, 'KAFKA_BROKERS_REQUIRED', 'KAFKA_BROKERS');
  }
  if (env.OUTBOX_RELAY_ENABLED === 'true' && !kafkaEnabled) {
    addIssue(issues, 'OUTBOX_KAFKA_REQUIRED', 'KAFKA_ENABLED');
  }
}

function hasConfiguredKafkaBroker(value: unknown) {
  return Boolean(
    typeof value === 'string' &&
    value.split(',').some((broker) => broker.trim().length > 0),
  );
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isRemoteRedisHost(hostname: string) {
  if (LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')) {
    return false;
  }

  if (isIP(hostname) === 4) {
    return hostname.split('.')[0] !== '127';
  }

  return true;
}

function redisIssueName(code: RedisConfigurationError['code']) {
  switch (code) {
    case 'REDIS_URL_INVALID':
      return 'REDIS_URL';
    case 'REDIS_PORT_INVALID':
      return 'REDIS_PORT';
    default:
      return 'REDIS_HOST';
  }
}

function addIssue(issues: ProductionDeployIssue[], code: string, name: string) {
  if (!issues.some((issue) => issue.code === code && issue.name === name)) {
    issues.push({ code, name });
  }
}

function result(
  issues: ProductionDeployIssue[],
): ProductionDeployPreflightResult {
  issues.sort((left, right) =>
    `${left.code}:${left.name}`.localeCompare(`${right.code}:${right.name}`),
  );
  return { ok: issues.length === 0, issues };
}

if (require.main === module) {
  process.exitCode = productionDeployPreflightCli();
}
