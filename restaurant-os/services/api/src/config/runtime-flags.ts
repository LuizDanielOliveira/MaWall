import type { ConfigService } from '@nestjs/config';
import { RedisConfigurationError, redisConfigured } from './redis-connection';
import { resolveReleaseCapabilitiesFrom } from './release-capabilities';

export type FeatureMode = 'auto' | 'true' | 'false';

export type BackgroundJobsMode = 'queue' | 'inline' | 'off';
export type BackgroundJobsRole = 'api' | 'worker' | 'all';

export interface BackgroundJobsRuntime {
  mode: BackgroundJobsMode;
  role: BackgroundJobsRole;
  producer: boolean;
  consumer: boolean;
  legacyTimers: boolean;
  reason:
    | 'disabled'
    | 'queue-configured'
    | 'development-fallback'
    | 'production-missing-redis'
    | 'production-inline-blocked';
}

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

  return (
    mode !== 'false' &&
    shouldUseKafka(configService) &&
    resolveBackgroundJobsRuntime(configService).legacyTimers
  );
}

export function shouldScheduleOutboxRelay(configService: ConfigService) {
  const mode = featureMode(configService, 'OUTBOX_RELAY_ENABLED', 'auto');

  return (
    mode !== 'false' &&
    shouldUseKafka(configService) &&
    resolveBackgroundJobsRuntime(configService).mode === 'queue'
  );
}

export function shouldConnectOutboxPublisher(configService: ConfigService) {
  const runtime = resolveBackgroundJobsRuntime(configService);
  return (
    shouldRunOutboxRelay(configService) ||
    (runtime.consumer && shouldScheduleOutboxRelay(configService))
  );
}

export function shouldRunProjectionScheduler(configService: ConfigService) {
  // Read models do spine ficam vivos por padrão; só desliga explicitamente
  // (ex.: instância web-only que não deve rodar o worker de projeções).
  const mode = featureMode(
    configService,
    'PROJECTIONS_SCHEDULER_ENABLED',
    'auto',
  );

  return (
    mode !== 'false' && resolveBackgroundJobsRuntime(configService).legacyTimers
  );
}

export function shouldRunDeadlineMonitor(configService: ConfigService) {
  const mode = featureMode(configService, 'DEADLINE_MONITOR_ENABLED', 'auto');
  return (
    mode !== 'false' && resolveBackgroundJobsRuntime(configService).legacyTimers
  );
}

/**
 * O vigia do pronto vencido (pronto pelo tempo, 15/11/2026) no TIMER INLINE de
 * desenvolvimento. Em producao quem roda e o job de fila
 * `kitchen.ready-overdue.scan` (lane critica, `READY_OVERDUE_SCAN_ENABLED`):
 * por passar por `legacyTimers`, este timer NUNCA roda em producao nem num
 * processo de papel `worker`. `auto` liga, como os vizinhos criticos: o vigia
 * so avisa, e um pedido parado sem aviso e pior que uma varredura a toa.
 */
export function shouldRunReadyOverdueMonitor(configService: ConfigService) {
  const mode = featureMode(configService, 'READY_OVERDUE_SCAN_ENABLED', 'auto');
  return (
    mode !== 'false' && resolveBackgroundJobsRuntime(configService).legacyTimers
  );
}

/**
 * Decide onde os jobs agendados rodam sem depender de Redis durante o boot.
 * Em producao nunca existe fallback para setInterval dentro da API: Redis
 * ausente deixa os jobs explicitamente desabilitados, sem duplicar trabalho.
 */
export function resolveBackgroundJobsRuntime(
  configService: ConfigService,
): BackgroundJobsRuntime {
  const nodeEnv = config(configService, 'NODE_ENV', 'development');
  const requestedMode = config(configService, 'BACKGROUND_JOBS_MODE', 'auto');
  const requestedRole = config(configService, 'BACKGROUND_JOBS_ROLE', 'auto');
  const production = nodeEnv === 'production';
  const hasRedis = redisConfigured(configService);

  let mode: BackgroundJobsMode;
  let reason: BackgroundJobsRuntime['reason'];

  if (requestedMode === 'off') {
    mode = 'off';
    reason = 'disabled';
  } else if (requestedMode === 'queue') {
    if (production && !hasRedis) {
      mode = 'off';
      reason = 'production-missing-redis';
    } else {
      mode = 'queue';
      reason = 'queue-configured';
    }
  } else if (requestedMode === 'inline') {
    if (production) {
      mode = 'off';
      reason = 'production-inline-blocked';
    } else {
      mode = 'inline';
      reason = 'development-fallback';
    }
  } else if (hasRedis) {
    mode = 'queue';
    reason = 'queue-configured';
  } else if (production) {
    mode = 'off';
    reason = 'production-missing-redis';
  } else {
    mode = 'inline';
    reason = 'development-fallback';
  }

  const role: BackgroundJobsRole =
    requestedRole === 'api' ||
    requestedRole === 'worker' ||
    requestedRole === 'all'
      ? requestedRole
      : production
        ? 'api'
        : 'all';
  const producer = mode === 'queue' && (role === 'api' || role === 'all');
  const consumer = mode === 'queue' && (role === 'worker' || role === 'all');
  const legacyTimers =
    mode === 'inline' && role !== 'worker' && nodeEnv !== 'production';

  return { mode, role, producer, consumer, legacyTimers, reason };
}

export function shouldRunLoadMonitor(configService: ConfigService) {
  const mode = featureMode(configService, 'LOAD_MONITOR_ENABLED', 'auto');
  return (
    mode !== 'false' && resolveBackgroundJobsRuntime(configService).legacyTimers
  );
}

export function shouldScheduleLoadMonitor(configService: ConfigService) {
  const mode = featureMode(configService, 'LOAD_MONITOR_ENABLED', 'auto');
  return (
    mode !== 'false' &&
    resolveBackgroundJobsRuntime(configService).mode === 'queue'
  );
}

export function shouldRunAlertsEngine(configService: ConfigService) {
  const mode = featureMode(configService, 'ALERTS_ENGINE_ENABLED', 'auto');
  return (
    mode !== 'false' && resolveBackgroundJobsRuntime(configService).legacyTimers
  );
}

export function shouldScheduleAlertsEngine(configService: ConfigService) {
  const mode = featureMode(configService, 'ALERTS_ENGINE_ENABLED', 'auto');
  return (
    mode !== 'false' &&
    resolveBackgroundJobsRuntime(configService).mode === 'queue'
  );
}

export function shouldRunPatternMonitor(configService: ConfigService) {
  return (
    aiModeAllowsBackgroundWork(configService) &&
    shouldRunConfiguredTimer(configService, 'PATTERN_MONITOR_ENABLED')
  );
}

export function shouldSchedulePatternMonitor(configService: ConfigService) {
  return (
    aiModeAllowsBackgroundWork(configService) &&
    shouldScheduleConfiguredTimer(
      configService,
      'PATTERN_MONITOR_ENABLED',
      true,
    )
  );
}

export function shouldRunOutcomeMonitor(configService: ConfigService) {
  return (
    aiModeAllowsBackgroundWork(configService) &&
    shouldRunConfiguredTimer(configService, 'OUTCOME_MONITOR_ENABLED')
  );
}

export function shouldScheduleOutcomeMonitor(configService: ConfigService) {
  return (
    aiModeAllowsBackgroundWork(configService) &&
    shouldScheduleConfiguredTimer(
      configService,
      'OUTCOME_MONITOR_ENABLED',
      true,
    )
  );
}

export function shouldRunConsolidationMonitor(configService: ConfigService) {
  return (
    aiModeAllowsBackgroundWork(configService) &&
    shouldRunConfiguredTimer(configService, 'CONSOLIDATION_MONITOR_ENABLED')
  );
}

export function shouldScheduleConsolidationMonitor(
  configService: ConfigService,
) {
  return (
    aiModeAllowsBackgroundWork(configService) &&
    shouldScheduleConfiguredTimer(
      configService,
      'CONSOLIDATION_MONITOR_ENABLED',
      true,
    )
  );
}

/**
 * Proatividade interrompe o operador. Diferente dos ciclos analiticos, ela
 * exige opt-in textual explicito mesmo no fallback local e nunca nasce de
 * `auto` por acidente.
 */
export function shouldRunInitiativeMonitor(configService: ConfigService) {
  if (!aiModeAllowsAutonomy(configService)) return false;
  if (
    featureMode(configService, 'INITIATIVE_ROLLOUT_ENABLED', 'false') !== 'true'
  ) {
    return false;
  }
  return shouldRunConfiguredTimer(
    configService,
    'INITIATIVE_MONITOR_ENABLED',
    true,
  );
}

export function shouldScheduleInitiativeMonitor(configService: ConfigService) {
  if (!aiModeAllowsAutonomy(configService)) return false;
  if (
    featureMode(configService, 'INITIATIVE_ROLLOUT_ENABLED', 'false') !== 'true'
  ) {
    return false;
  }
  return shouldScheduleConfiguredTimer(
    configService,
    'INITIATIVE_MONITOR_ENABLED',
    true,
  );
}

/**
 * Cognicao dirigida por evento (A1): o hook de outbox publicado antecipa os
 * ticks de outcome/initiative. `auto` liga somente onde o monitor alvo ja
 * roda neste processo — nunca cria um papel novo por acidente.
 */
export function shouldRunEventCognition(configService: ConfigService) {
  const mode = featureMode(configService, 'EVENT_COGNITION_ENABLED', 'auto');
  if (mode === 'true') return aiModeAllowsBackgroundWork(configService);
  if (mode === 'false') return false;
  return (
    shouldRunOutcomeMonitor(configService) ||
    shouldRunInitiativeMonitor(configService)
  );
}

/**
 * Reconciliador de cobrancas presas (stuck-paid) — o TIMER INLINE de
 * desenvolvimento. Mexe em dinheiro, entao exige opt-in textual explicito —
 * nunca nasce de `auto` — e, por passar por `legacyTimers`, NUNCA roda em
 * producao (modo real = queue). O consumidor de producao e o job de fila
 * `payment.reconcile` (ligado por padrao via PAYMENT_RECONCILE_ENABLED=auto).
 * O alcance por trilho e decidido em `reconcileStuckCharges`, por caminho
 * autoritativo vivo — nao por uma credencial global especifica.
 */
export function shouldRunPixChargeReconciler(configService: ConfigService) {
  return shouldRunConfiguredTimer(
    configService,
    'PIX_CHARGE_RECONCILER_ENABLED',
    true,
  );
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

  const hasRedis = redisConfigured(configService);
  if (mode === 'true' && !hasRedis) {
    throw new RedisConfigurationError(
      'REDIS_NOT_CONFIGURED',
      'Redis nao configurado: REALTIME_REDIS_ADAPTER_ENABLED=true exige REDIS_URL ou REDIS_HOST e REDIS_PORT.',
    );
  }
  return hasRedis;
}

function shouldRunConfiguredTimer(
  configService: ConfigService,
  key: string,
  explicitOptIn = false,
) {
  const mode = featureMode(configService, key, 'auto');
  const enabled = explicitOptIn ? mode === 'true' : mode !== 'false';
  return enabled && resolveBackgroundJobsRuntime(configService).legacyTimers;
}

function aiModeAllowsBackgroundWork(configService: ConfigService) {
  return (
    resolveReleaseCapabilitiesFrom((key) => configService.get(key)).AI_MODE !==
    'off'
  );
}

function aiModeAllowsAutonomy(configService: ConfigService) {
  return (
    resolveReleaseCapabilitiesFrom((key) => configService.get(key)).AI_MODE ===
    'autonomous'
  );
}

function shouldScheduleConfiguredTimer(
  configService: ConfigService,
  key: string,
  explicitOptIn = false,
) {
  const mode = featureMode(configService, key, 'auto');
  const enabled = explicitOptIn ? mode === 'true' : mode !== 'false';
  return (
    enabled && resolveBackgroundJobsRuntime(configService).mode === 'queue'
  );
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
