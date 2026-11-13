/*
 * ONDE O "NOVO PEDIDO" PODE ROLAR (Comanda viva, decisao 1 do dono, 13/11/2026).
 *
 * Antes: nada rolava por dentro do modal (tudo paginava). O prototipo
 * aprovado da Comanda viva rola SO em quatro regioes, e so na vertical:
 * - `.npc-work`: o cardapio (PgUp/PgDn rolam a regiao);
 * - `.npc-rail`: o trilho de categorias;
 * - `.npm-flav`: a lista de sabores da montagem;
 * - `.np-lines`: as linhas da comanda quando nao couberem.
 * Todo o resto continua sem rolar. A lista e FIXA: uma regiao nova que role
 * entra aqui, com o motivo, no mesmo PR em que nasce.
 *
 * Comentario sem acento (catraca de i18n).
 */
export const ROLAGEM_LIVRE = Object.freeze([".npc-work", ".npc-rail", ".npm-flav", ".np-lines"]);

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
