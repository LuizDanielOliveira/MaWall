import type { CasaChegada } from "../../casa-contexto";

/*
 * A CHEGADA NUMA OPCAO: o foco "complementos.opcao:ID" e o nome da linha da
 * opcao (`LinhaDaOpcao`, `data-campo`). Quem pede: o toque no celular da
 * coluna (o bloco Complementos do produto aberto), a busca do cardapio e o
 * Inicio (o detalhe do grupo, na area Complementos). Quem chega abre a linha
 * da opcao no lugar; a casa foca o nome.
 * Comentario sem acento (catraca de i18n).
 */

export const PREFIXO_DA_OPCAO = "complementos.opcao:";

/*
 * As chegadas ja atendidas pelo detalhe do grupo, no modulo (o padrao do
 * CHEGADAS_LIDAS de inicio/use-acabou.ts). O grupo nao entra na base do
 * lugar e `ir({ grupo })` nao manda chegada: a mesma chegada vale a visita
 * inteira, e o detalhe remonta a cada grupo (key=grupo.id). Sem isto, voltar
 * ao grupo reviveria a chegada velha e reabriria a linha.
 */
export const OPCOES_ATENDIDAS = new WeakSet<CasaChegada>();

/** A opcao que o foco da chegada pede ("complementos.opcao:ID"), ou null. */
export function opcaoDoFoco(foco: string | null): string | null {
  if (!foco?.startsWith(PREFIXO_DA_OPCAO)) return null;
  const id = foco.slice(PREFIXO_DA_OPCAO.length);
  return id || null;
}
