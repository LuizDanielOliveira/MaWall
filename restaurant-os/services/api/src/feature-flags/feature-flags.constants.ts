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
 * O padrao de cada recurso QUANDO O TENANT NUNCA DECIDIU — derivado da
 * configuracao do servidor, e nao cravado em `false`.
 *
 * POR QUE ISTO MUDOU (10/08/2026). Todos nasciam desligados, como canario de
 * rollout. Na pratica isso criou uma armadilha silenciosa: a chave paga da
 * OpenAI estava configurada no servidor, o dono acreditava que a IA estava
 * ligada, e a tela dizia "IA textual indisponivel (sem chave de LLM)" — texto
 * que aponta para o lugar errado, porque a chave existia. O recurso ficou morto
 * por meses esperando um clique que ninguem sabia que precisava dar.
 *
 * A REGRA AGORA: se o servidor tem o que o recurso precisa, o recurso vale.
 * Configurar o provedor E a declaracao de intencao — ninguem coloca uma chave
 * paga em producao para deixa-la desligada.
 *
 * O QUE NAO MUDOU, e e o que mantem isto seguro: um evento explicito do tenant
 * continua vencendo nos DOIS sentidos. Desligar pelo painel desliga de verdade,
 * inclusive com o provedor configurado — o padrao so responde por quem nunca
 * opinou.
 *
 * OS TRES QUE SEGUEM FECHADOS sao rollout de verdade: mudam a interface por
 * baixo do usuario, e o dono decide quando. `AI_CONVERSATIONS_V2_ENABLED`
 * tambem depende do primeiro estar ligado, entao abrir sozinho nao faria nada.
 */
export function defaultFeatureFlags(ambiente: {
  aiProvider?: string | null;
}): EffectiveFeatureFlags {
  const provedorDeIaConfigurado =
    typeof ambiente.aiProvider === 'string' &&
    ambiente.aiProvider !== '' &&
    ambiente.aiProvider !== 'deterministic';

  return {
    AI_OPENAI_ENABLED: provedorDeIaConfigurado,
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
