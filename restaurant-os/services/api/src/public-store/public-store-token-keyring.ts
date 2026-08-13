import type { ConfigService } from '@nestjs/config';

export type PublicStoreTokenKeyring = {
  /** Unica chave usada para emitir token novo. */
  current: string;
  /** Current primeiro; previous existe somente durante a janela de rotacao. */
  verification: readonly string[];
};

/**
 * Keyring comum a tracking, quote e cart session.
 *
 * Rotacao segura e expand/contract:
 * 1. publique NEW em `PUBLIC_STORE_TOKEN_SECRET` e OLD em
 *    `PUBLIC_STORE_TOKEN_SECRET_PREVIOUS`;
 * 2. todas as emissoes passam a usar NEW, enquanto verificacao/replay aceita
 *    NEW+OLD;
 * 3. depois do maior TTL vivo (tracking inclusive), remova PREVIOUS.
 *
 * Producao nunca recebe fallback. O fallback local e deliberadamente limitado
 * a ambientes nao produtivos e continua incompativel com qualquer deploy real.
 */
export function publicStoreTokenKeyring(
  config: Pick<ConfigService, 'get'>,
): PublicStoreTokenKeyring {
  const current = config.get<string>('PUBLIC_STORE_TOKEN_SECRET')?.trim();
  const previous = config
    .get<string>('PUBLIC_STORE_TOKEN_SECRET_PREVIOUS')
    ?.trim();
  const production =
    (config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) === 'production';

  if (!current) {
    if (production) throw new Error('PUBLIC_STORE_TOKEN_SECRET_REQUIRED');
    return { current: 'dev-only', verification: ['dev-only'] };
  }

  return {
    current,
    verification:
      previous && previous !== current ? [current, previous] : [current],
  };
}
