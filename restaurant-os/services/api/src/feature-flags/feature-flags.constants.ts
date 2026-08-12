export const TENANT_FEATURE_FLAG_KEYS = [
  'AI_OPENAI_ENABLED',
  'AI_CONVERSATIONS_V2_ENABLED',
  'AI_CONTEXTUAL_DRAWER_ENABLED',
  'INTEGRATION_HUB_V2_ENABLED',
  'HELP_CENTER_ENABLED',
] as const;

export type TenantFeatureFlagKey = (typeof TENANT_FEATURE_FLAG_KEYS)[number];

export type EffectiveFeatureFlags = Record<TenantFeatureFlagKey, boolean>;

export function disabledFeatureFlags(): EffectiveFeatureFlags {
  return {
    AI_OPENAI_ENABLED: false,
    AI_CONVERSATIONS_V2_ENABLED: false,
    AI_CONTEXTUAL_DRAWER_ENABLED: false,
    INTEGRATION_HUB_V2_ENABLED: false,
    HELP_CENTER_ENABLED: false,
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
    // Ajuda e leitura: nao gasta dinheiro, nao muda dado e nao expoe superficie
    // nova. Manter fechada so escondia a documentacao de quem precisava dela.
    HELP_CENTER_ENABLED: true,
  };
}

export function isTenantFeatureFlagKey(
  value: string,
): value is TenantFeatureFlagKey {
  return (TENANT_FEATURE_FLAG_KEYS as readonly string[]).includes(value);
}
