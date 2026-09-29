export const TENANT_FEATURE_FLAG_KEYS = [
  'AI_OPENAI_ENABLED',
  'AI_CONVERSATIONS_V2_ENABLED',
  'AI_CONTEXTUAL_DRAWER_ENABLED',
  'INTEGRATION_HUB_V2_ENABLED',
  'HELP_CENTER_ENABLED',
  // Entregas V3 8.3: o tenant libera o ASSIST da Sinapse Chegada. So pode ser
  // ligada com o teto do ambiente (`SINAPSE_ARRIVAL_MODE`) em ASSIST.
  'SINAPSE_ARRIVAL_ASSIST_ENABLED',
] as const;

export type TenantFeatureFlagKey = (typeof TENANT_FEATURE_FLAG_KEYS)[number];

export type EffectiveFeatureFlags = Record<TenantFeatureFlagKey, boolean>;

/**
 * Flags de tenant que nao pertencem ao primeiro beta em producao.
 *
 * Esta e uma trava de compilacao deliberada, nao uma env ou capacidade de
 * manifest que possa ser ligada por engano. Remover uma entrada exige uma
 * mudanca de codigo revisavel junto da evidencia que libera o recurso.
 */
export const BETA_BLOCKED_TENANT_FEATURE_FLAGS = {
  HELP_CENTER_ENABLED: 'HELP_CONTENT_OWNER_AND_REVIEW_REQUIRED',
} as const satisfies Partial<Record<TenantFeatureFlagKey, string>>;

export function disabledFeatureFlags(): EffectiveFeatureFlags {
  return {
    AI_OPENAI_ENABLED: false,
    AI_CONVERSATIONS_V2_ENABLED: false,
    AI_CONTEXTUAL_DRAWER_ENABLED: false,
    INTEGRATION_HUB_V2_ENABLED: false,
    HELP_CENTER_ENABLED: false,
    SINAPSE_ARRIVAL_ASSIST_ENABLED: false,
  };
}

/**
 * O padrao de cada recurso QUANDO O TENANT NUNCA DECIDIU.
 *
 * Provider configurado e disponibilidade tecnica, nao autorizacao de rollout.
 * Em especial, uma chave paga presente no ambiente nunca liga IA por efeito
 * colateral. O kill switch global `AI_MODE` e a decisao explicita do tenant sao
 * gates adicionais; esta camada nasce fechada.
 */
export function defaultFeatureFlags(ambiente: {
  aiProvider?: string | null;
}): EffectiveFeatureFlags {
  void ambiente;

  return {
    AI_OPENAI_ENABLED: false,
    AI_CONVERSATIONS_V2_ENABLED: false,
    AI_CONTEXTUAL_DRAWER_ENABLED: false,
    INTEGRATION_HUB_V2_ENABLED: false,
    // Conteudo estrutural nao equivale a conteudo operacional revisado.
    HELP_CENTER_ENABLED: false,
    // A sugestao da Sinapse na doca nasce desligada: o tenant decide.
    SINAPSE_ARRIVAL_ASSIST_ENABLED: false,
  };
}

export function isTenantFeatureFlagKey(
  value: string,
): value is TenantFeatureFlagKey {
  return (TENANT_FEATURE_FLAG_KEYS as readonly string[]).includes(value);
}
