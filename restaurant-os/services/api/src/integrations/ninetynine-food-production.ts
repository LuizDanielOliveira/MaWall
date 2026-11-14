import { NINETYNINE_FOOD_PROVIDER } from './adapters/ninetynine-food.protocol';

/**
 * A 99FOOD EM PRODUCAO, NUMA CHAVE SO.
 *
 * O nucleo de integracao foi escrito com a producao FECHADA para todo
 * provedor que nao seja o iFood (webhook, recibo, drain de comandos,
 * autorizacao por pedido, escopo de gestao, venda). Cada um desses pontos
 * abre para a 99Food, e so para ela, quando esta funcao diz sim: producao
 * E `NINETYNINE_FOOD_PRODUCTION_ENABLED=true`.
 *
 * Desligada (padrao), a producao fica exatamente como era. O iFood nunca
 * passa por aqui: todo chamador testa o provedor antes.
 */
export function ninetyNineFoodProductionOpen(
  get: (key: string) => string | undefined,
): boolean {
  return (
    get('NODE_ENV') === 'production' &&
    get('NINETYNINE_FOOD_PRODUCTION_ENABLED') === 'true'
  );
}

/** Esta conexao e da 99Food E a producao esta aberta para ela? */
export function ninetyNineFoodProductionOpenFor(
  provider: string | null | undefined,
  get: (key: string) => string | undefined,
): boolean {
  return (
    provider === NINETYNINE_FOOD_PROVIDER && ninetyNineFoodProductionOpen(get)
  );
}

/** Leitor padrao: `process.env`. */
export const envReader = (key: string): string | undefined => process.env[key];
