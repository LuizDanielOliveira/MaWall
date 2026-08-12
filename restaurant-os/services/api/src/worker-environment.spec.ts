import {
  configureWorkerEnvironment,
  configureWorkerProfileFromArguments,
} from './worker-environment';

describe('worker environment profiles', () => {
  it.each(['critical', 'outbound', 'analytics'] as const)(
    'configura a lane %s antes do Nest',
    (profile) => {
      const environment: NodeJS.ProcessEnv = {};

      expect(
        configureWorkerProfileFromArguments(
          [`--profile=${profile}`],
          environment,
        ),
      ).toBe(profile);
      configureWorkerEnvironment(environment);

      expect(environment).toMatchObject({
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: profile,
        FLEET_PROCESS_ROLE: profile,
      });
      expect(environment.BACKGROUND_JOBS_CONCURRENCY).toBe(
        profile === 'critical' ? '4' : profile === 'outbound' ? '2' : '1',
      );
      expect(environment.REALTIME_REDIS_EMITTER_ENABLED).toBe(
        profile === 'critical' ? 'true' : 'false',
      );
    },
  );

  it('isola o consumer Kafka sem iniciar BullMQ', () => {
    const environment: NodeJS.ProcessEnv = {};
    configureWorkerProfileFromArguments(
      ['--profile=kafka-consumer'],
      environment,
    );
    configureWorkerEnvironment(environment);

    expect(environment).toMatchObject({
      BACKGROUND_JOBS_ROLE: 'worker',
      BACKGROUND_JOBS_MODE: 'off',
      KAFKA_CONSUMER_ENABLED: 'true',
      REALTIME_REDIS_EMITTER_ENABLED: 'true',
      FLEET_PROCESS_ROLE: 'kafka',
    });
  });

  it('ignora profiles desconhecidos sem ampliar autorizacao', () => {
    const environment: NodeJS.ProcessEnv = {};
    expect(
      configureWorkerProfileFromArguments(['--profile=unknown'], environment),
    ).toBeNull();
    expect(environment).toEqual({});
  });
});
