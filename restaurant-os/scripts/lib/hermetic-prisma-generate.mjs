/**
 * Prisma 7 carrega `prisma.config.ts` antes de gerar o client e, por isso,
 * exige uma DATABASE_URL sintaticamente valida mesmo sem abrir conexao.
 * `.invalid` e reservado para exemplos e nunca designa um banco real; a URL
 * tambem nao carrega usuario, senha ou outro segredo.
 */
export const HERMETIC_PRISMA_GENERATE_DATABASE_URL =
  "postgresql://prisma-generate.invalid/mawall_release_verify?schema=public";

/**
 * Cria o ambiente exclusivo da geracao. A atribuicao vem depois da copia para
 * que nenhuma DATABASE_URL herdada — inclusive de producao — possa vencer o
 * placeholder. O objeto recebido nao e alterado e as demais fases continuam
 * usando o ambiente original do processo.
 */
export function createHermeticPrismaGenerateEnvironment(inheritedEnvironment) {
  return {
    ...inheritedEnvironment,
    DATABASE_URL: HERMETIC_PRISMA_GENERATE_DATABASE_URL,
  };
}
