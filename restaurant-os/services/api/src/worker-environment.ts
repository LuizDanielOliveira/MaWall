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
