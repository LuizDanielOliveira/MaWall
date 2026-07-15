import type { ConfigService } from '@nestjs/config';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobLane,
  type BackgroundJobDefinition,
  type BackgroundJobName,
  type BackgroundSourceQueueName,
} from './background-jobs.types';

export type BackgroundJobsTopology = 'legacy' | 'lanes';

const LANES = Object.values(BackgroundJobLane);

/**
 * O modo novo e opt-in. Um valor desconhecido nunca muda ownership em
 * producao: ele volta ao topology legado e evita dois schedulers donos do
 * mesmo job durante rollout/rollback.
 */
export function resolveBackgroundJobsTopology(
  config: Pick<ConfigService, 'get'>,
): BackgroundJobsTopology {
  return rawConfig(config, 'BACKGROUND_JOBS_TOPOLOGY') === 'lanes'
    ? 'lanes'
    : 'legacy';
}

/**
 * Em topology=lanes, cada processo deve declarar a(s) lane(s) que possui.
 * Ausencia e valor invalido sao fail-closed: nenhum consumer e iniciado.
 * `all` existe apenas para desenvolvimento e migracao controlada.
 */
export function resolveOwnedBackgroundJobLanes(
  config: Pick<ConfigService, 'get'>,
): readonly BackgroundJobLane[] {
  if (resolveBackgroundJobsTopology(config) === 'legacy') return [];
  const value = rawConfig(config, 'BACKGROUND_JOBS_WORKER_LANES');
  if (!value) return [];
  if (value === 'all') return LANES;

  const requested = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (
    requested.length === 0 ||
    requested.some((item) => !LANES.includes(item as BackgroundJobLane))
  ) {
    return [];
  }
  return [...new Set(requested)] as BackgroundJobLane[];
}

export function queueNameForLane(
  lane: BackgroundJobLane,
): BackgroundSourceQueueName {
  return BACKGROUND_LANE_QUEUE_NAMES[lane];
}

export function queueNameForDefinition(
  definition: BackgroundJobDefinition,
  topology: BackgroundJobsTopology,
): BackgroundSourceQueueName {
  return topology === 'lanes'
    ? queueNameForLane(definition.lane)
    : BACKGROUND_QUEUE_NAME;
}

export function queueNameForJob(
  name: BackgroundJobName,
  topology: BackgroundJobsTopology,
): BackgroundSourceQueueName {
  const definition = BACKGROUND_JOB_DEFINITIONS.find(
    (candidate) => candidate.name === name,
  );
  return definition
    ? queueNameForDefinition(definition, topology)
    : BACKGROUND_QUEUE_NAME;
}

export function isBackgroundSourceQueueName(
  value: unknown,
): value is BackgroundSourceQueueName {
  return (
    value === BACKGROUND_QUEUE_NAME ||
    Object.values(BACKGROUND_LANE_QUEUE_NAMES).includes(
      value as (typeof BACKGROUND_LANE_QUEUE_NAMES)[BackgroundJobLane],
    )
  );
}

export function allBackgroundSourceQueueNames(): readonly BackgroundSourceQueueName[] {
  return [BACKGROUND_QUEUE_NAME, ...Object.values(BACKGROUND_LANE_QUEUE_NAMES)];
}

function rawConfig(config: Pick<ConfigService, 'get'>, key: string): string {
  const configured = config.get<string>(key);
  const raw = configured ?? process.env[key] ?? '';
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}
