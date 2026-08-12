/** Must run before AppModule reads ConfigModule.forRoot(). */
export function configureWorkerEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
) {
  environment.BACKGROUND_JOBS_ROLE = 'worker';
  if (
    !environment.BACKGROUND_JOBS_MODE ||
    environment.BACKGROUND_JOBS_MODE === 'auto'
  ) {
    environment.BACKGROUND_JOBS_MODE = 'queue';
  }
  environment.OTEL_SERVICE_NAME ||= 'restaurant-os-worker';
}

export type WorkerProfile =
  'critical' | 'outbound' | 'analytics' | 'kafka-consumer';

/** Aplica o profile antes de AppModule/ConfigModule serem importados. */
export function configureWorkerProfileFromArguments(
  argv: readonly string[] = process.argv.slice(2),
  environment: NodeJS.ProcessEnv = process.env,
): WorkerProfile | null {
  const raw = argv.find((argument) => argument.startsWith('--profile='));
  const profile = raw?.slice('--profile='.length) as WorkerProfile | undefined;
  if (
    profile !== 'critical' &&
    profile !== 'outbound' &&
    profile !== 'analytics' &&
    profile !== 'kafka-consumer'
  ) {
    return null;
  }

  environment.BACKGROUND_JOBS_ROLE = 'worker';
  environment.WORKER_HEALTH_ENABLED ||= 'true';
  environment.OTEL_SERVICE_NAME ||= `restaurant-os-${profile}`;
  if (profile === 'kafka-consumer') {
    environment.FLEET_PROCESS_ROLE = 'kafka';
    environment.BACKGROUND_JOBS_MODE = 'off';
    environment.KAFKA_CONSUMER_ENABLED = 'true';
    environment.REALTIME_REDIS_EMITTER_ENABLED ||= 'true';
    return profile;
  }

  environment.FLEET_PROCESS_ROLE = profile;
  environment.BACKGROUND_JOBS_MODE = 'queue';
  environment.BACKGROUND_JOBS_TOPOLOGY = 'lanes';
  environment.BACKGROUND_JOBS_WORKER_LANES = profile;
  environment.BACKGROUND_JOBS_CONCURRENCY ||=
    profile === 'critical' ? '4' : profile === 'outbound' ? '2' : '1';
  if (profile === 'critical') {
    environment.BACKGROUND_JOBS_DRAIN_LEGACY ||= 'true';
    environment.REALTIME_REDIS_EMITTER_ENABLED ||= 'true';
  } else {
    environment.REALTIME_REDIS_EMITTER_ENABLED ||= 'false';
  }
  return profile;
}
