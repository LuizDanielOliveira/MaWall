import { isIP } from 'node:net';

import { envSchema, type Env } from './env.schema';

export type ProductionDeployProfile = 'api' | 'worker';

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
        name === 'OUTBOX_RELAY_ENABLED' &&
        environment.OUTBOX_RELAY_ENABLED === 'true'
      ) {
        addIssue(issues, 'OUTBOX_KAFKA_REQUIRED', 'KAFKA_ENABLED');
        continue;
      }
      addIssue(issues, 'ENV_SCHEMA_INVALID', name);
    }

    return result(issues);
  }

  checkProfile(parsed.data, profile, issues);
  checkRedis(parsed.data, issues);
  checkKafkaAndOutbox(parsed.data, issues);
  checkPausedAutonomy(parsed.data, issues);
  checkSinapseQueueCapacity(parsed.data, issues);

  return result(issues);
}

function checkPausedAutonomy(env: Env, issues: ProductionDeployIssue[]) {
  if (env.AUTOPILOT_ENABLED === 'true') {
    addIssue(issues, 'AUTOPILOT_ROLLOUT_PAUSED', 'AUTOPILOT_ENABLED');
  }
  if (env.INITIATIVE_ROLLOUT_ENABLED === 'true') {
    addIssue(issues, 'INITIATIVE_ROLLOUT_PAUSED', 'INITIATIVE_ROLLOUT_ENABLED');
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
  if (profile !== 'api' && profile !== 'worker') {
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

function checkProfile(
  env: Env,
  profile: ProductionDeployProfile,
  issues: ProductionDeployIssue[],
) {
  if (profile === 'api') {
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
  if (env.BACKGROUND_JOBS_MODE !== 'queue') {
    addIssue(issues, 'DEPLOY_PROFILE_MODE_INVALID', 'BACKGROUND_JOBS_MODE');
  }
}

function checkRedis(env: Env, issues: ProductionDeployIssue[]) {
  const redisUrl = env.REDIS_URL?.trim() ?? '';
  if (!redisUrl) {
    addIssue(issues, 'REDIS_URL_REQUIRED', 'REDIS_URL');
    return;
  }
  if (!isRemoteRedisUrl(redisUrl)) {
    addIssue(issues, 'REDIS_URL_NOT_REMOTE', 'REDIS_URL');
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

function isRemoteRedisUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if ((url.protocol !== 'redis:' && url.protocol !== 'rediss:') || !url.host) {
    return false;
  }

  const hostname = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')) {
    return false;
  }

  if (isIP(hostname) === 4) {
    return hostname.split('.')[0] !== '127';
  }

  return true;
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
