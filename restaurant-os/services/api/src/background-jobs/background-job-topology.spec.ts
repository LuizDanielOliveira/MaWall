import {
  queueNameForDefinition,
  resolveBackgroundJobsTopology,
  resolveOwnedBackgroundJobLanes,
} from './background-job-topology';
import {
  BACKGROUND_JOB_DEFINITIONS,
  BACKGROUND_LANE_QUEUE_NAMES,
  BACKGROUND_QUEUE_NAME,
  BackgroundJobLane,
  BackgroundJobName,
} from './background-jobs.types';

function config(values: Record<string, string | undefined>) {
  return {
    get: <T>(key: string) => values[key] as T | undefined,
  };
}

describe('background job topology', () => {
  it('mantem o topology legado por padrao e para valor desconhecido', () => {
    expect(resolveBackgroundJobsTopology(config({}))).toBe('legacy');
    expect(
      resolveBackgroundJobsTopology(
        config({ BACKGROUND_JOBS_TOPOLOGY: 'unexpected' }),
      ),
    ).toBe('legacy');
  });

  it('faz ownership de worker fail-closed em lanes', () => {
    expect(
      resolveOwnedBackgroundJobLanes(
        config({ BACKGROUND_JOBS_TOPOLOGY: 'lanes' }),
      ),
    ).toEqual([]);
    expect(
      resolveOwnedBackgroundJobLanes(
        config({
          BACKGROUND_JOBS_TOPOLOGY: 'lanes',
          BACKGROUND_JOBS_WORKER_LANES: 'critical,invalid',
        }),
      ),
    ).toEqual([]);
  });

  it('roteia cada scheduler para sua lane isolada', () => {
    const byName = new Map(
      BACKGROUND_JOB_DEFINITIONS.map((definition) => [
        definition.name,
        queueNameForDefinition(definition, 'lanes'),
      ]),
    );

    expect(byName.get(BackgroundJobName.ProjectionCatchUp)).toBe(
      BACKGROUND_LANE_QUEUE_NAMES.critical,
    );
    expect(byName.get(BackgroundJobName.OutboxRelay)).toBe(
      BACKGROUND_LANE_QUEUE_NAMES.outbound,
    );
    expect(byName.get(BackgroundJobName.IntegrationSync)).toBe(
      BACKGROUND_LANE_QUEUE_NAMES.outbound,
    );
    expect(byName.get(BackgroundJobName.SinapsePatternRefresh)).toBe(
      BACKGROUND_LANE_QUEUE_NAMES.analytics,
    );
    // O vigia do pronto vencido mora na lane critica: e a unica que todo
    // ambiente com fila tem, e um `auto` numa lane opcional a tornaria
    // obrigatoria por acidente.
    expect(byName.get(BackgroundJobName.ReadyOverdueScan)).toBe(
      BACKGROUND_LANE_QUEUE_NAMES.critical,
    );
    expect(
      queueNameForDefinition(BACKGROUND_JOB_DEFINITIONS[0], 'legacy'),
    ).toBe(BACKGROUND_QUEUE_NAME);
  });

  it('aceita all somente quando explicitamente configurado', () => {
    expect(
      resolveOwnedBackgroundJobLanes(
        config({
          BACKGROUND_JOBS_TOPOLOGY: 'lanes',
          BACKGROUND_JOBS_WORKER_LANES: 'all',
        }),
      ),
    ).toEqual([
      BackgroundJobLane.Critical,
      BackgroundJobLane.Outbound,
      BackgroundJobLane.Analytics,
    ]);
  });
});
