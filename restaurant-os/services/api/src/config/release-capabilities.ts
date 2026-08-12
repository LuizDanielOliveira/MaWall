/**
 * Capacidades publicaveis do perfil de release.
 *
 * Este catalogo e deliberadamente menor que o conjunto inteiro de variaveis
 * da aplicacao: ele responde somente quais superficies de alto risco podem
 * existir num candidato. Disponibilidade de provider, permissao RBAC e
 * configuracao de filial continuam sendo dependencias adicionais; nunca
 * substituem este kill switch global.
 */
export const RELEASE_CAPABILITY_DEFINITIONS = {
  PUBLIC_STOREFRONT: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_PICKUP: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_DELIVERY: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_PIX_ONLINE: { kind: 'boolean', scope: 'global', safeDefault: false },
  AI_MODE: { kind: 'ai-mode', scope: 'global', safeDefault: 'off' },
  IFOOD_ENABLED: { kind: 'boolean', scope: 'global', safeDefault: false },
  INTEGRATION_WRITES_ENABLED: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  IMPERSONATION_ENABLED: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  SELF_SERVICE_ONBOARDING: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
  DELIVERY_ENABLED: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_COUPON: { kind: 'boolean', scope: 'global', safeDefault: false },
  PUBLIC_ADDRESS_MAP: {
    kind: 'boolean',
    scope: 'global',
    safeDefault: false,
  },
} as const;

export const RELEASE_CAPABILITY_KEYS = Object.freeze(
  Object.keys(RELEASE_CAPABILITY_DEFINITIONS) as ReleaseCapabilityKey[],
);

export type ReleaseCapabilityKey = keyof typeof RELEASE_CAPABILITY_DEFINITIONS;
export type AiMode = 'off' | 'shadow' | 'read-only' | 'autonomous';

export type ReleaseCapabilities = {
  PUBLIC_STOREFRONT: boolean;
  PUBLIC_PICKUP: boolean;
  PUBLIC_DELIVERY: boolean;
  PUBLIC_PIX_ONLINE: boolean;
  AI_MODE: AiMode;
  IFOOD_ENABLED: boolean;
  INTEGRATION_WRITES_ENABLED: boolean;
  IMPERSONATION_ENABLED: boolean;
  SELF_SERVICE_ONBOARDING: boolean;
  DELIVERY_ENABLED: boolean;
  PUBLIC_COUPON: boolean;
  PUBLIC_ADDRESS_MAP: boolean;
};

export type ReleaseCapabilityIssue = {
  code: string;
  name: ReleaseCapabilityKey;
};

const AI_MODES = new Set<AiMode>(['off', 'shadow', 'read-only', 'autonomous']);

/**
 * Resolve a configuracao efetiva sem nunca habilitar uma capacidade arriscada
 * por ausencia ou valor desconhecido.
 *
 * `PUBLIC_STORE_ENABLED` e mantido como fallback TEMPORARIO para N-1: o
 * ambiente publicado antes de REL-00 ainda usa esse nome. O preflight de um
 * novo candidato exige todas as chaves canonicas explicitamente, portanto o
 * fallback preserva rollback sem permitir uma promocao ambigua.
 */
export function resolveReleaseCapabilities(
  values: Record<string, unknown>,
): ReleaseCapabilities {
  const legacyStorefront = strictBoolean(values.PUBLIC_STORE_ENABLED) ?? false;
  const storefrontRequested =
    strictBoolean(values.PUBLIC_STOREFRONT) ?? legacyStorefront;
  // O preflight nomeia contradicoes para o operador, mas o estado efetivo
  // tambem falha fechado se um consumidor for iniciado fora daquele caminho.
  const storefront = storefrontRequested && legacyStorefront;
  const deliveryEnabled = strictBoolean(values.DELIVERY_ENABLED) ?? false;
  const publicDelivery =
    (strictBoolean(values.PUBLIC_DELIVERY) ?? false) &&
    storefront &&
    deliveryEnabled;
  const integrationWrites =
    (strictBoolean(values.INTEGRATION_WRITES_ENABLED) ?? false) &&
    values.INTEGRATION_SYNC_ENABLED === 'true';
  const requestedAiMode = aiMode(values.AI_MODE);
  const effectiveAiMode =
    requestedAiMode !== 'off' &&
    typeof values.AI_PROVIDER === 'string' &&
    values.AI_PROVIDER !== '' &&
    values.AI_PROVIDER !== 'deterministic'
      ? requestedAiMode
      : 'off';

  return {
    PUBLIC_STOREFRONT: storefront,
    PUBLIC_PICKUP:
      (strictBoolean(values.PUBLIC_PICKUP) ?? legacyStorefront) && storefront,
    PUBLIC_DELIVERY: publicDelivery,
    PUBLIC_PIX_ONLINE:
      (strictBoolean(values.PUBLIC_PIX_ONLINE) ?? false) && storefront,
    AI_MODE: effectiveAiMode,
    IFOOD_ENABLED:
      (strictBoolean(values.IFOOD_ENABLED) ?? false) && integrationWrites,
    INTEGRATION_WRITES_ENABLED: integrationWrites,
    IMPERSONATION_ENABLED: strictBoolean(values.IMPERSONATION_ENABLED) ?? false,
    SELF_SERVICE_ONBOARDING:
      (strictBoolean(values.SELF_SERVICE_ONBOARDING) ?? false) &&
      values.SELF_SIGNUP_ENABLED === 'true',
    DELIVERY_ENABLED: deliveryEnabled,
    PUBLIC_COUPON: (strictBoolean(values.PUBLIC_COUPON) ?? false) && storefront,
    PUBLIC_ADDRESS_MAP:
      (strictBoolean(values.PUBLIC_ADDRESS_MAP) ?? false) && publicDelivery,
  };
}

/**
 * Adaptador pequeno para consumidores Nest. Mantem a regra de resolucao neste
 * modulo sem acoplar o catalogo ao ConfigService nem copiar listas de chaves
 * por guards e workers.
 */
export function resolveReleaseCapabilitiesFrom(
  getValue: (key: string) => unknown,
): ReleaseCapabilities {
  const values: Record<string, unknown> = {};
  for (const key of RELEASE_CAPABILITY_KEYS) values[key] = getValue(key);
  for (const dependency of [
    'PUBLIC_STORE_ENABLED',
    'SELF_SIGNUP_ENABLED',
    'INTEGRATION_SYNC_ENABLED',
    'AI_PROVIDER',
  ]) {
    values[dependency] = getValue(dependency);
  }
  return resolveReleaseCapabilities(values);
}

/**
 * Contrato adicional do candidato. O schema valida formato; esta funcao valida
 * intencao explicita e dependencias entre capacidades.
 */
export function releaseCapabilityIssues(
  values: Record<string, unknown>,
): ReleaseCapabilityIssue[] {
  const issues: ReleaseCapabilityIssue[] = [];
  for (const key of RELEASE_CAPABILITY_KEYS) {
    const value = values[key];
    if (typeof value !== 'string' || value.trim() === '') {
      addIssue(issues, 'RELEASE_CAPABILITY_REQUIRED', key);
    }
  }

  const flags = requestedReleaseCapabilities(values);
  if (flags.PUBLIC_STOREFRONT && values.PUBLIC_STORE_ENABLED !== 'true') {
    addIssue(
      issues,
      'PUBLIC_STOREFRONT_LEGACY_GATE_REQUIRED',
      'PUBLIC_STOREFRONT',
    );
  }
  if (flags.PUBLIC_PICKUP && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_PICKUP');
  }
  if (
    flags.PUBLIC_DELIVERY &&
    (!flags.PUBLIC_STOREFRONT || !flags.DELIVERY_ENABLED)
  ) {
    addIssue(issues, 'PUBLIC_DELIVERY_DEPENDENCY_REQUIRED', 'PUBLIC_DELIVERY');
  }
  if (flags.PUBLIC_PIX_ONLINE && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_PIX_ONLINE');
  }
  if (flags.PUBLIC_COUPON && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_COUPON');
  }
  if (flags.PUBLIC_ADDRESS_MAP && !flags.PUBLIC_DELIVERY) {
    addIssue(issues, 'PUBLIC_DELIVERY_REQUIRED', 'PUBLIC_ADDRESS_MAP');
  }
  if (flags.IFOOD_ENABLED && !flags.INTEGRATION_WRITES_ENABLED) {
    addIssue(issues, 'INTEGRATION_WRITES_REQUIRED', 'IFOOD_ENABLED');
  }
  if (flags.SELF_SERVICE_ONBOARDING && values.SELF_SIGNUP_ENABLED !== 'true') {
    addIssue(
      issues,
      'SELF_SIGNUP_LEGACY_GATE_REQUIRED',
      'SELF_SERVICE_ONBOARDING',
    );
  }
  if (
    flags.INTEGRATION_WRITES_ENABLED &&
    values.INTEGRATION_SYNC_ENABLED !== 'true'
  ) {
    addIssue(
      issues,
      'INTEGRATION_SYNC_GATE_REQUIRED',
      'INTEGRATION_WRITES_ENABLED',
    );
  }
  if (
    flags.AI_MODE !== 'off' &&
    (typeof values.AI_PROVIDER !== 'string' ||
      values.AI_PROVIDER === '' ||
      values.AI_PROVIDER === 'deterministic')
  ) {
    addIssue(issues, 'AI_PROVIDER_REQUIRED', 'AI_MODE');
  }

  return issues.sort((left, right) =>
    `${left.code}:${left.name}`.localeCompare(`${right.code}:${right.name}`),
  );
}

function requestedReleaseCapabilities(
  values: Record<string, unknown>,
): ReleaseCapabilities {
  const legacyStorefront = strictBoolean(values.PUBLIC_STORE_ENABLED) ?? false;
  return {
    PUBLIC_STOREFRONT:
      strictBoolean(values.PUBLIC_STOREFRONT) ?? legacyStorefront,
    PUBLIC_PICKUP: strictBoolean(values.PUBLIC_PICKUP) ?? legacyStorefront,
    PUBLIC_DELIVERY: strictBoolean(values.PUBLIC_DELIVERY) ?? false,
    PUBLIC_PIX_ONLINE: strictBoolean(values.PUBLIC_PIX_ONLINE) ?? false,
    AI_MODE: aiMode(values.AI_MODE),
    IFOOD_ENABLED: strictBoolean(values.IFOOD_ENABLED) ?? false,
    INTEGRATION_WRITES_ENABLED:
      strictBoolean(values.INTEGRATION_WRITES_ENABLED) ?? false,
    IMPERSONATION_ENABLED: strictBoolean(values.IMPERSONATION_ENABLED) ?? false,
    SELF_SERVICE_ONBOARDING:
      strictBoolean(values.SELF_SERVICE_ONBOARDING) ?? false,
    DELIVERY_ENABLED: strictBoolean(values.DELIVERY_ENABLED) ?? false,
    PUBLIC_COUPON: strictBoolean(values.PUBLIC_COUPON) ?? false,
    PUBLIC_ADDRESS_MAP: strictBoolean(values.PUBLIC_ADDRESS_MAP) ?? false,
  };
}

function strictBoolean(value: unknown): boolean | null {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return null;
}

function aiMode(value: unknown): AiMode {
  return typeof value === 'string' && AI_MODES.has(value as AiMode)
    ? (value as AiMode)
    : 'off';
}

function addIssue(
  issues: ReleaseCapabilityIssue[],
  code: string,
  name: ReleaseCapabilityKey,
) {
  if (!issues.some((issue) => issue.code === code && issue.name === name)) {
    issues.push({ code, name });
  }
}
