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
  PUBLIC_CARD_ONLINE: { kind: 'boolean', scope: 'global', safeDefault: false },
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
  PUBLIC_CARD_ONLINE: boolean;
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

/**
 * Pacotes condicionais que NAO pertencem ao primeiro beta.
 *
 * Esta lista e uma trava de compilacao deliberada, nao mais uma env capaz de
 * ser ligada por engano. Enquanto o pacote indicado nao for certificado, um
 * processo de producao resolve a capacidade como desligada mesmo que alguem
 * tenha configurado `true`; o preflight tambem nomeia a contradicao e recusa o
 * boot. Remover uma entrada exige, portanto, uma mudanca de codigo revisavel.
 *
 * HISTORICO DAS SAIDAS — as duas formas de sair daqui NAO sao a mesma coisa:
 *
 *  1. POR CERTIFICACAO, com documento que mapeia aceite -> teste:
 *     DELIVERY_ENABLED (14/08/2026, docs/releases/dl01-certification-2026-08-14.md)
 *     e o teto de AI_MODE em `read-only`
 *     (14/08/2026, docs/releases/ai01-readonly-certification-2026-08-14.md).
 *
 *  2. POR DECISAO DO DONO, SEM CERTIFICACAO: IFOOD_ENABLED e
 *     INTEGRATION_WRITES_ENABLED sairam em 16/08/2026 porque o dono, avisado
 *     por escrito do risco (comando de producao para loja nao homologada pode
 *     queimar o cadastro no iFood; tentativa de homologacao Order 1 a cada 4h;
 *     reprovar Logistics custa 15 dias), escolheu textualmente "destravar
 *     tudo, inclusive escrever no iFood". INT-01 **NAO foi certificado** —
 *     nao existe, e nao deve ser inventado, um documento de aceite item a item
 *     para elas. O que existe e o registro da decisao e a lista do que segue
 *     sem prova, em docs/releases/int01-owner-release-2026-08-16.md.
 *
 * A trava que restou e a REAL: sem credencial do parceiro (clientId,
 * clientSecret, merchantId) nenhuma chamada sai, e a resolucao continua
 * falhando fechada quando a env esta ausente, invalida ou sem a dependencia
 * `INTEGRATION_SYNC_ENABLED`.
 */
export const BETA_BLOCKED_CONDITIONAL_CAPABILITIES = {
  // PUBLIC_DELIVERY (delivery no LINK PUBLICO) segue bloqueado: os aceites de
  // DL-01 especificos do storefront (422 na cotacao publica sem origem/zona,
  // paymentMethods por modalidade, piloto dedicado de delivery e geocoding)
  // continuam abertos. DELIVERY_ENABLED (modulo ADMIN de entregas) foi
  // certificado e removido desta parede em 14/08/2026 — evidencia item a item
  // em docs/releases/dl01-certification-2026-08-14.md.
  PUBLIC_DELIVERY: 'DL_01_NOT_CERTIFIED',
  // PUBLIC_PIX_ONLINE saiu desta parede em 18/08/2026 por DECISAO DO DONO, com o
  // risco nomeado por escrito em docs/releases/px-online-decisao-do-dono-2026-08-18.md.
  //
  // NAO foi certificacao: dos quatro aceites de BLK-PIX-001, tres estao provados
  // (cobranca limitada, callback perdido, estorno). O quarto — conciliacao D+1
  // contra o extrato — nao e teste faltando e nunca vai fechar por trabalho
  // nosso: o provedor nao expoe endpoint de extrato, entao o outro lado da conta
  // nao existe. Manter a parede esperando por ele seria esperar para sempre.
  //
  // O caminho e o mesmo do INT-01 (iFood, 16/08): decisao operacional com risco
  // aceito, e nao homologacao concluida. O risco aceito, nomeado: o cliente paga
  // no link e recebe a comida, e nao ha como provar contra o extrato do gateway
  // quanto entrou nem quando. O faturamento continua correto; o fechamento do
  // mes fica sem o outro lado ate o provedor publicar extrato.
  //
  // O que NAO mudou: `PIX_ONLINE` segue fora de `reconciliationMethods`, entao o
  // operador nunca confere na gaveta dinheiro que esta no gateway.
  // NAO e falta de certificacao — e falta de CONTRATO. BLK-CARD-001
  // (docs/program/blockers.md) e `BLOCKED_EXTERNAL_CONTRACT` com dono
  // Owner/Payments/Legal: aprovar provider e modelo, KYC, 3DS, antifraude e
  // escopo PCI e decisao humana que ainda nao foi tomada. Nenhum teste, nenhum
  // documento de aceite e nenhuma prova tecnica escrita aqui dentro consegue
  // fechar esse bloqueio — por isso o codigo dele nomeia o bloqueio, e nao uma
  // homologacao pendente.
  //
  // Enquanto isto estiver aqui, `PUBLIC_CARD_ONLINE=true` em producao resolve
  // `false` E o preflight recusa o boot nomeando a contradicao. O trabalho que
  // o proprio registro do bloqueio autoriza — adapter token-only e fake — cabe
  // inteiro atras desta parede.
  PUBLIC_CARD_ONLINE: 'BLK_CARD_001_NOT_APPROVED',
  IMPERSONATION_ENABLED: 'SUP_01_NOT_CERTIFIED',
  SELF_SERVICE_ONBOARDING: 'SELF_SERVICE_ONBOARDING_NOT_CERTIFIED',
} as const satisfies Partial<Record<ReleaseCapabilityKey, string>>;

/**
 * Teto de AI_MODE no beta de producao.
 *
 * `read-only` foi certificado em 14/08/2026 SOMENTE sobre o adapter
 * deterministico (sem provider de rede) — evidencia item a item em
 * docs/releases/ai01-readonly-certification-2026-08-14.md. `shadow` e
 * `autonomous` continuam bloqueados ate AI-01 completo com provider real e
 * AI-02; a parede do preflight que recusa credencial externa
 * (AI_EXTERNAL_PROVIDER_*_NOT_CERTIFIED) tambem continua de pe.
 */
export const BETA_BLOCKED_AI_MODES: ReadonlySet<AiMode> = new Set<AiMode>([
  'shadow',
  'autonomous',
]);
export const BETA_BLOCKED_AI_MODE_CODE = 'AI_01_AI_02_NOT_CERTIFIED';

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
  const legacyStorefront = configuredBoolean(
    values.PUBLIC_STORE_ENABLED,
    false,
  );
  const storefrontRequested = configuredBoolean(
    values.PUBLIC_STOREFRONT,
    legacyStorefront,
  );
  // O preflight nomeia contradicoes para o operador, mas o estado efetivo
  // tambem falha fechado se um consumidor for iniciado fora daquele caminho.
  const storefront = storefrontRequested && legacyStorefront;
  const deliveryEnabled = configuredBoolean(values.DELIVERY_ENABLED, false);
  const publicDelivery =
    configuredBoolean(values.PUBLIC_DELIVERY, false) &&
    storefront &&
    deliveryEnabled;
  const integrationWrites =
    configuredBoolean(values.INTEGRATION_WRITES_ENABLED, false) &&
    values.INTEGRATION_SYNC_ENABLED === 'true';
  const requestedAiMode = aiMode(values.AI_MODE);
  // AI_PROVIDER ausente/vazio equivale ao default do schema: 'deterministic'.
  const externalAiProvider =
    typeof values.AI_PROVIDER === 'string' &&
    values.AI_PROVIDER !== '' &&
    values.AI_PROVIDER !== 'deterministic';
  // 'read-only' e servido pelo adapter deterministico e nao exige provider de
  // rede; 'shadow' e 'autonomous' so existem com um provider real configurado.
  const effectiveAiMode =
    requestedAiMode === 'off' || requestedAiMode === 'read-only'
      ? requestedAiMode
      : externalAiProvider
        ? requestedAiMode
        : 'off';

  const resolved: ReleaseCapabilities = {
    PUBLIC_STOREFRONT: storefront,
    PUBLIC_PICKUP:
      configuredBoolean(values.PUBLIC_PICKUP, legacyStorefront) && storefront,
    PUBLIC_DELIVERY: publicDelivery,
    PUBLIC_PIX_ONLINE:
      configuredBoolean(values.PUBLIC_PIX_ONLINE, false) && storefront,
    PUBLIC_CARD_ONLINE:
      configuredBoolean(values.PUBLIC_CARD_ONLINE, false) && storefront,
    AI_MODE: effectiveAiMode,
    IFOOD_ENABLED:
      configuredBoolean(values.IFOOD_ENABLED, false) && integrationWrites,
    INTEGRATION_WRITES_ENABLED: integrationWrites,
    IMPERSONATION_ENABLED: configuredBoolean(
      values.IMPERSONATION_ENABLED,
      false,
    ),
    SELF_SERVICE_ONBOARDING:
      configuredBoolean(values.SELF_SERVICE_ONBOARDING, false) &&
      values.SELF_SIGNUP_ENABLED === 'true',
    DELIVERY_ENABLED: deliveryEnabled,
    PUBLIC_COUPON: configuredBoolean(values.PUBLIC_COUPON, false) && storefront,
    PUBLIC_ADDRESS_MAP:
      configuredBoolean(values.PUBLIC_ADDRESS_MAP, false) && publicDelivery,
  };

  // REL-00 e o primeiro beta. Em producao, os pacotes da secao 28 nao podem
  // ser ativados por uma env isolada; homologacao futura remove a entrada do
  // catalogo no mesmo change que entrega a prova do pacote.
  if (values.NODE_ENV === 'production') {
    for (const capability of Object.keys(
      BETA_BLOCKED_CONDITIONAL_CAPABILITIES,
    ) as Array<keyof typeof BETA_BLOCKED_CONDITIONAL_CAPABILITIES>) {
      resolved[capability] = false;
    }
    // Teto de IA do beta: 'read-only' certificado SOMENTE sobre o adapter
    // deterministico. Modo acima do teto OU provider de rede resolve 'off'
    // mesmo fora do preflight — que, por sua vez, ja recusa a credencial.
    if (
      BETA_BLOCKED_AI_MODES.has(resolved.AI_MODE) ||
      (resolved.AI_MODE !== 'off' && externalAiProvider)
    ) {
      resolved.AI_MODE = 'off';
    }
  }

  // Recalcule dependencias DEPOIS da parede beta. Antes desta etapa,
  // `PUBLIC_ADDRESS_MAP=true` sobrevivia ao hard-off de PUBLIC_DELIVERY e o
  // resolver devolvia um contrato impossivel para consumidores que nao passam
  // pelo preflight de boot.
  resolved.PUBLIC_PICKUP = resolved.PUBLIC_PICKUP && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_DELIVERY =
    resolved.PUBLIC_DELIVERY &&
    resolved.PUBLIC_STOREFRONT &&
    resolved.DELIVERY_ENABLED;
  resolved.PUBLIC_PIX_ONLINE =
    resolved.PUBLIC_PIX_ONLINE && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_CARD_ONLINE =
    resolved.PUBLIC_CARD_ONLINE && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_COUPON = resolved.PUBLIC_COUPON && resolved.PUBLIC_STOREFRONT;
  resolved.PUBLIC_ADDRESS_MAP =
    resolved.PUBLIC_ADDRESS_MAP && resolved.PUBLIC_DELIVERY;

  return resolved;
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
    'NODE_ENV',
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
    } else if (
      (key === 'AI_MODE' && !AI_MODES.has(value as AiMode)) ||
      (key !== 'AI_MODE' && strictBoolean(value) === null)
    ) {
      addIssue(issues, 'RELEASE_CAPABILITY_INVALID', key);
    }
  }

  const flags = requestedReleaseCapabilities(values);

  if (values.NODE_ENV === 'production') {
    for (const [name, code] of Object.entries(
      BETA_BLOCKED_CONDITIONAL_CAPABILITIES,
    ) as Array<[keyof typeof BETA_BLOCKED_CONDITIONAL_CAPABILITIES, string]>) {
      if (flags[name]) addIssue(issues, code, name);
    }
    // 'read-only' e permitido em producao; provider de rede junto dele e
    // recusado pelo preflight (AI_EXTERNAL_PROVIDER_*_NOT_CERTIFIED), que
    // nomeia a credencial — a contradicao real — e nao o modo.
    if (BETA_BLOCKED_AI_MODES.has(flags.AI_MODE)) {
      addIssue(issues, BETA_BLOCKED_AI_MODE_CODE, 'AI_MODE');
    }
  }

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
  if (flags.PUBLIC_CARD_ONLINE && !flags.PUBLIC_STOREFRONT) {
    addIssue(issues, 'PUBLIC_STOREFRONT_REQUIRED', 'PUBLIC_CARD_ONLINE');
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
  // 'read-only' roda sobre o adapter deterministico (default do schema), sem
  // exigir provider. 'shadow'/'autonomous' continuam exigindo provider real.
  if (
    (flags.AI_MODE === 'shadow' || flags.AI_MODE === 'autonomous') &&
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
  const legacyStorefront = configuredBoolean(
    values.PUBLIC_STORE_ENABLED,
    false,
  );
  return {
    PUBLIC_STOREFRONT: configuredBoolean(
      values.PUBLIC_STOREFRONT,
      legacyStorefront,
    ),
    PUBLIC_PICKUP: configuredBoolean(values.PUBLIC_PICKUP, legacyStorefront),
    PUBLIC_DELIVERY: configuredBoolean(values.PUBLIC_DELIVERY, false),
    PUBLIC_PIX_ONLINE: configuredBoolean(values.PUBLIC_PIX_ONLINE, false),
    PUBLIC_CARD_ONLINE: configuredBoolean(values.PUBLIC_CARD_ONLINE, false),
    AI_MODE: aiMode(values.AI_MODE),
    IFOOD_ENABLED: configuredBoolean(values.IFOOD_ENABLED, false),
    INTEGRATION_WRITES_ENABLED: configuredBoolean(
      values.INTEGRATION_WRITES_ENABLED,
      false,
    ),
    IMPERSONATION_ENABLED: configuredBoolean(
      values.IMPERSONATION_ENABLED,
      false,
    ),
    SELF_SERVICE_ONBOARDING: configuredBoolean(
      values.SELF_SERVICE_ONBOARDING,
      false,
    ),
    DELIVERY_ENABLED: configuredBoolean(values.DELIVERY_ENABLED, false),
    PUBLIC_COUPON: configuredBoolean(values.PUBLIC_COUPON, false),
    PUBLIC_ADDRESS_MAP: configuredBoolean(values.PUBLIC_ADDRESS_MAP, false),
  };
}

/**
 * Ausencia pode usar um fallback de compatibilidade. Presenca invalida nunca:
 * `INVALID`, string vazia e null sao configuracoes explicitas e falham off.
 */
function configuredBoolean(value: unknown, absentFallback: boolean): boolean {
  if (value === undefined) return absentFallback;
  return strictBoolean(value) ?? false;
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
