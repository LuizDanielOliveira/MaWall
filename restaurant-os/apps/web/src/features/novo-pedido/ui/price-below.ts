/*
 * NOME LONGO NA LINHA DA SACOLA (A4, prototipo aprovado): o nome que passaria
 * de 2 linhas com o valor ao lado ganha a largura toda; o valor vai para a
 * linha dos complementos (quando ha) ou desce para baixo do nome, a direita.
 *
 * Mede na forma normal (o nome em linha, com o valor flutuando ao lado) e
 * guarda a decisao por linha, nome e largura: na mesma largura a linha nunca
 * e medida de novo (marcada, o nome vira um bloco so e a medida mentiria), e
 * a marcacao nao oscila. Quem pagina chama isto antes de somar as alturas.
 *
 * Arquivo sem componente; comentario sem acento (catraca de i18n).
 */

export type PriceBelowCache = Map<string, boolean>;

/** Acima disto a lembranca recomeca (larguras antigas nao voltam a servir). */
const MAX_ENTRIES = 400;

export function markPriceBelow(lines: Iterable<HTMLElement>, cache: PriceBelowCache, frame: string) {
  if (cache.size > MAX_ENTRIES) cache.clear();
  for (const line of lines) {
    const name = line.querySelector<HTMLElement>(".np-nm");
    if (!name) continue;
    const id = `${line.getAttribute("data-k") ?? ""}|${name.textContent ?? ""}|${frame}`;
    let below = cache.get(id);
    if (below === undefined) {
      line.removeAttribute("data-pb");
      below = name.getClientRects().length > 2;
      cache.set(id, below);
    }
    if (below) line.setAttribute("data-pb", "");
    else line.removeAttribute("data-pb");
  }
}
