import { dashboardSectionPath } from "./dashboard-route";

/*
 * AS ENTRADAS DE FORA DO CARDAPIO (conceito 3.1 e 6.5; plano P9b). Outras
 * telas do painel levam a pessoa a um lugar da casa "Prato" pelo endereco
 * (`?area=...`, lido por `features/cardapio/casa/casa-rota.ts` ao montar):
 *   Loja publica > Meio a meio ............ Sabores
 *   Divulgacao > "Conferir e ativar" ....... Produtos, fora do cardapio, novos primeiro
 *   Publicacao no iFood > preco de canal ... a conexao, em Canais
 *   Importacao do iFood > "Abrir o cardapio"  Produtos
 *   Importacao do iFood > sem praca ........ Producao
 *   Loja publica > Marcas .................. Categorias
 *   Implantacao > Catalogo ................. Inicio
 * Mora aqui, fora da pasta do Cardapio, porque so a entrada, a porta e a
 * preferencia da tela podem ser importadas de fora dela
 * (cardapio-locale.contract.test.mjs). O painel (OperationalDashboard) e a
 * Implantacao (onboarding-navigation.ts), que o painel importa de forma
 * estatica, escrevem a busca por extenso: importar este modulo la poria mais
 * um pedaco no fecho de toda rota. Cada entrada tem teste de rota
 * (cardapio-entradas.test.mjs). Com o Cardapio de antes na tela, o endereco
 * so abre o Cardapio, como antes; a Producao leva tambem a entrada de antes
 * (`tab=production`, que o Cardapio de antes le e a casa apaga ao reescrever
 * o endereco).
 * Comentario sem acento (catraca de i18n).
 */

const BUSCAS = {
  sabores: "?area=sabores",
  importados: "?area=produtos&filtro=fora&ordem=novos",
  produtos: "?area=produtos",
  producao: "?area=producao&tab=production",
  categorias: "?area=categorias",
  inicio: "?area=inicio",
} as const;

export type EntradaDoCardapio = keyof typeof BUSCAS;

/** A busca do endereco (com o "?") que abre o lugar da casa. */
export function buscaDoCardapio(entrada: EntradaDoCardapio): string {
  return BUSCAS[entrada];
}

/** O endereco inteiro do Cardapio no lugar pedido. */
export function enderecoDoCardapio(entrada: EntradaDoCardapio): string {
  return `${dashboardSectionPath("menu")}${buscaDoCardapio(entrada)}`;
}

/** A busca que abre a pagina da conexao (o canal) em Canais. */
export function buscaDaConexaoNoCardapio(publicId: string): string {
  return `?area=canais&conexao=${encodeURIComponent(publicId)}`;
}

/** O endereco inteiro do Cardapio na pagina da conexao. */
export function enderecoDaConexaoNoCardapio(publicId: string): string {
  return `${dashboardSectionPath("menu")}${buscaDaConexaoNoCardapio(publicId)}`;
}
