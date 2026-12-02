/*
 * A CARGA DA TELA NOVA DO CARDAPIO, NUM PEDACO PROPRIO (01/12/2026).
 *
 * O build escreve, no pedaco de quem faz o `import()`, a lista de tudo o que
 * a tela traz junto (a pre-carga: ~50 pedacos da casa "Prato"). Quando o
 * `import("./CardapioScreen")` morava em `cardapio-entry.ts`, que o painel
 * importa de forma estatica, essa lista ia no pedaco do painel que TODA rota
 * baixa, e Configuracoes e Entregas passaram do teto de 400 KiB do portao de
 * bytes. Aqui ela fica num pedaco pequeno que so chega quando o Cardapio novo
 * abre (`cardapio-entry.ts` importa este arquivo por `import()`). O preco e
 * uma resposta pequena a mais, so na abertura do Cardapio novo.
 * Comentario sem acento (catraca de i18n).
 */
export function carregarTelaDoCardapio() {
  return import("./CardapioScreen");
}
