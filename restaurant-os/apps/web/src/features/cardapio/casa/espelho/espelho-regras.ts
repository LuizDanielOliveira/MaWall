/*
 * AS REGRAS DA LOJA, COPIADAS (nao importadas): o painel nao importa codigo
 * de apps/menu (decisao registrada nos dois apps). Cada funcao abaixo repete
 * a da loja com o mesmo nome e a mesma saida; a origem esta ao lado. O
 * espelho do celular tem de mostrar o que o cliente le, nao o que o dono
 * digitou: nome partido em principal e detalhe, preco "a partir de", preco de
 * antes riscado com "Economize", descricao sem a frase do preco.
 * Comentario sem acento (catraca de i18n); acentos nas expressoes vao como
 * escape unicode pelo mesmo motivo.
 */

const NBSP = "\u00a0";
const SHORT_GROUP = 12;

export type NomePartes = { principal: string; detalhe: string | null };

/** apps/menu/src/state/product-name.ts `bindName`. */
export function prenderNome(texto: string): string {
  return texto
    .replace(/\(([^()]*)\)/g, (grupo, dentro: string) => (dentro.length <= SHORT_GROUP ? grupo.replace(/ /g, NBSP) : grupo))
    .replace(/(\d) (?=\S)/g, `$1${NBSP}`);
}

/** apps/menu/src/state/product-name.ts `productNameParts`. */
export function partesDoNome(nome: string): NomePartes {
  const [principal, ...resto] = nome
    .replace(/\s+/g, " ")
    .trim()
    .replace(/ -$/, "")
    .replace(/\s+(?:por|a)\s+(?:apenas\s+|s[o\u00f3]\s+)?(?:R\$\s?)?\d[\d.]*(?:,\d{2})?\s*$/i, "")
    .replace(/(\d)(?=[A-Z\u00c0-\u00da][a-z\u00e0-\u00fa])/g, "$1 ")
    .split(" - ");
  const detalhe = resto.join(" - ");
  return { principal: prenderNome(principal ?? ""), detalhe: detalhe ? prenderNome(detalhe) : null };
}

/** apps/menu/src/state/menu-view.ts `initialsOf`. */
export function iniciais(nome: string): string {
  const palavras = nome.trim().split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return "?";
  if (palavras.length === 1) return palavras[0].slice(0, 2).toUpperCase();
  return `${palavras[0][0]}${palavras[1][0]}`.toUpperCase();
}

/** apps/menu/src/state/menu-view.ts `hueOf`: um tom estavel por nome. */
export function matiz(nome: string): number {
  let hash = 0;
  for (let i = 0; i < nome.length; i += 1) hash = (hash * 31 + nome.charCodeAt(i)) % 360;
  return hash;
}

const ANTES_NO_TEXTO = /\bDe\s+R\$\s?(\d[\d.]*(?:,\d{1,2})?)/i;

/** apps/menu/src/state/menu-view.ts `wasCentsInText`. */
export function antesNoTexto(texto: string | null | undefined): number | null {
  const achou = ANTES_NO_TEXTO.exec(texto ?? "");
  if (!achou) return null;
  const cru = achou[1].replace(/\.+$/, "");
  let normal: string;
  if (cru.includes(",")) normal = cru.replace(/\./g, "").replace(",", ".");
  else {
    const decimal = /\.(\d{1,2})$/.exec(cru);
    normal = decimal ? `${cru.slice(0, decimal.index).replace(/\./g, "")}.${decimal[1]}` : cru.replace(/\./g, "");
  }
  const centavos = Math.round(Number(normal) * 100);
  return Number.isSafeInteger(centavos) && centavos > 0 ? centavos : null;
}

const FRASE_DO_ANTES = /\s*\bDe\s+R\$\s?[\d.,]*\d(?:\s+(?:por|para)\s+(?:apenas\s+|s\u00f3\s+)?R\$\s?[\d.,]*\d)?\s*[!.,;:]?/gi;

export type Oferta = { antesCents: number; economiaCents: number; porcento: number };

/** apps/menu/src/state/menu-view.ts `offerOf`. */
export function ofertaDe(antesCadastrado: number | null | undefined, descricao: string | null | undefined, precoCents: number): Oferta | null {
  let antes = typeof antesCadastrado === "number" ? antesCadastrado : null;
  if (antes === null) antes = antesNoTexto(descricao);
  if (antes === null || !Number.isFinite(antes) || antes <= precoCents) return null;
  return { antesCents: antes, economiaCents: antes - precoCents, porcento: Math.round((1 - precoCents / antes) * 100) };
}

/** apps/menu/src/state/menu-view.ts `shownDescription`. */
export function descricaoMostrada(descricao: string | null | undefined): string | null {
  if (!descricao) return null;
  const texto = descricao
    .replace(FRASE_DO_ANTES, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s!.,;:\u2013-]+/, "")
    .trim();
  return texto || null;
}

/** apps/menu/src/state/menu-view.ts `shortCategoryName`. */
export function nomeCurtoDaCategoria(nome: string): string {
  const curto = nome.replace(/\s*\b(?:de\s+)?pizzas?\b\s*/gi, " ").replace(/\s+/g, " ").trim();
  return curto ? curto.charAt(0).toUpperCase() + curto.slice(1) : nome;
}

/** apps/menu/src/state/menu-view.ts `priceFloorOf`: so diz "a partir de" quando sobe de verdade. */
export function pisoDoPreco(precoCents: number, aPartirDeCents: number | null | undefined): { centavos: number; aproximado: boolean } {
  if (typeof aPartirDeCents !== "number" || aPartirDeCents <= precoCents) return { centavos: precoCents, aproximado: false };
  return { centavos: aPartirDeCents, aproximado: true };
}
