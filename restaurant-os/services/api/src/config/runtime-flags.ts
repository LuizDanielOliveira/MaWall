import type { ConfigService } from '@nestjs/config';

export type FeatureMode = 'auto' | 'true' | 'false';

export function featureMode(
  configService: ConfigService,
  key: string,
  defaultValue: FeatureMode = 'auto',
): FeatureMode {
  const value = config(configService, key, defaultValue);
  return value === 'true' || value === 'false' || value === 'auto'
    ? value
    : defaultValue;
}

export function kafkaBrokers(configService: ConfigService) {
  return config(configService, 'KAFKA_BROKERS', '')
    .split(',')
    .map((broker) => broker.trim())
    .filter(Boolean);
}

export function shouldUseKafka(configService: ConfigService) {
  const mode = featureMode(configService, 'KAFKA_ENABLED', 'auto');

  if (mode === 'false') {
    return false;
  }

  if (mode === 'true') {
    return true;
  }

  return kafkaBrokers(configService).length > 0;
}

export function shouldRunOutboxRelay(configService: ConfigService) {
  const mode = featureMode(configService, 'OUTBOX_RELAY_ENABLED', 'auto');

  if (mode === 'false') {
    return false;
  }

  if (mode === 'true') {
    return shouldUseKafka(configService);
  }

  return shouldUseKafka(configService);
}

export function shouldRunProjectionScheduler(configService: ConfigService) {
  // Read models do spine ficam vivos por padrão; só desliga explicitamente
  // (ex.: instância web-only que não deve rodar o worker de projeções).
  const mode = featureMode(
    configService,
    'PROJECTIONS_SCHEDULER_ENABLED',
    'auto',
  );

  return mode !== 'false';
}

export function shouldRunDeadlineMonitor(configService: ConfigService) {
  const mode = featureMode(configService, 'DEADLINE_MONITOR_ENABLED', 'auto');
  return mode !== 'false';
}

export function shouldRunLoadMonitor(configService: ConfigService) {
  const mode = featureMode(configService, 'LOAD_MONITOR_ENABLED', 'auto');
  return mode !== 'false';
}

export function shouldUseRealtimeRedis(configService: ConfigService) {
  const mode = featureMode(
    configService,
    'REALTIME_REDIS_ADAPTER_ENABLED',
    'auto',
  );

  if (mode === 'false') {
    return false;
  }

  if (mode === 'true') {
    return true;
  }

  return Boolean(config(configService, 'REDIS_URL', ''));
}

function config(
  configService: ConfigService,
  key: string,
  defaultValue: string,
) {
  const service = configService as unknown as {
    get?: (key: string, defaultValue?: string) => string | undefined;
  };

  return service.get?.(key, defaultValue) ?? defaultValue;
}
