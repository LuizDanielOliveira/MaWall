/*
 * ONDE O "NOVO PEDIDO" PODE ROLAR (Comanda viva, decisao 1 do dono, 13/11/2026).
 *
 * Antes: nada rolava por dentro do modal (tudo paginava). O prototipo
 * aprovado da Comanda viva rola SO nestas regioes, e so na vertical:
 * - `.npc-work`: o cardapio (PgUp/PgDn rolam a regiao);
 * - `.npc-rail`: o trilho de categorias;
 * - `.npm-flav`: a lista de sabores da montagem;
 * - `.npm-xtra`: os grupos menores da montagem, so quando passam de 60% da
 *   coluna (3 ou mais abertos a 1280 x 720 cortavam as opcoes de baixo);
 * - `.npk-lines`: as linhas da Comanda viva quando nao couberem (a classe
 *   so dela; a Sacola abaixo de 1280 px tambem e `.np-lines` e nao rola);
 * - `.npk-pay`: o pagamento da comanda, so no ultimo caso (o complemento
 *   aberto nao cabe nem com a doca compacta e as duas linhas inteiras); o
 *   total e o botao final ficam fora dele, sempre a vista (bancada 13/11).
 * Todo o resto continua sem rolar. A lista e FIXA: uma regiao nova que role
 * entra aqui, com o motivo, no mesmo PR em que nasce.
 *
 * Comentario sem acento (catraca de i18n).
 */
export const ROLAGEM_LIVRE = Object.freeze([".npc-work", ".npc-rail", ".npm-flav", ".npm-xtra", ".npk-lines", ".npk-pay"]);

/** O ultimo pedaco composto do seletor (".a .b > .c:hover" -> ".c:hover"). */
const lastCompound = (selector) => selector.trim().split(/\s*[>+~]\s*|\s+/).pop() ?? "";

const hasClass = (compound, className) =>
  new RegExp(`${className.replace(".", "\\.")}(?![\\w-])`).test(compound);

/**
 * As declaracoes de rolagem fora da lista: `overflow`, `overflow-x` ou
 * `overflow-y` com `auto`/`scroll`. So `overflow-y: auto` passa, e so quando
 * TODO seletor da regra termina numa regiao da lista.
 */
export function rolagensProibidas(sheet) {
  const text = sheet.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const found = [];
  for (const [, head, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [declaration, property, value] of body.matchAll(/(overflow(?:-[xy])?)\s*:\s*(auto|scroll)\b/g)) {
      const selectors = head.split(",").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
      const allowed =
        property === "overflow-y" &&
        value === "auto" &&
        selectors.length > 0 &&
        selectors.every((selector) => ROLAGEM_LIVRE.some((className) => hasClass(lastCompound(selector), className)));
      if (!allowed) found.push(`${selectors.join(", ")} { ${declaration} }`);
    }
  }
  return found;
}
