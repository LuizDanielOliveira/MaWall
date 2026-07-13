const DISABLED_API_TIMERS = [
  'LOAD_MONITOR_ENABLED',
  'PATTERN_MONITOR_ENABLED',
  'OUTCOME_MONITOR_ENABLED',
  'CONSOLIDATION_MONITOR_ENABLED',
  'INITIATIVE_MONITOR_ENABLED',
  'ALERTS_ENGINE_ENABLED',
] as const;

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

  for (const variable of DISABLED_API_TIMERS) {
    environment[variable] = 'false';
  }
}
