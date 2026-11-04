/**
 * A ORDEM QUE O CLIENTE VE — calculada aqui, e nao adivinhada pela tela.
 *
 * Modulo em JS puro com `.d.ts` ao lado (o mesmo par de `menu-product-state`)
 * porque a suite do web roda em `node --test` sobre `.mjs`: logica que decide o
 * que o dono acredita estar publicando precisa ser executavel por um teste, e
 * nao apenas lida.
 *
 * A REGRA CENTRAL, E O MOTIVO DE ELA NAO SER OBVIA:
 *
 * O servidor ordena a vitrine com `ORDER BY sortOrder ASC, name ASC`. O que
 * "ASC por nome" significa depende do COLLATION do banco, e no cluster do
 * sistema a comparacao e por BYTES UTF-8 — nao e ordem alfabetica humana. Na
 * pratica: `Agua com gas` (com acento no A) sai DEPOIS de `Zuppa`, porque o
 * primeiro byte do "A" acentuado (0xC3) e maior que o de qualquer letra ASCII.
 *
 * Por isso esta tela NAO usa `localeCompare`. `localeCompare` mostraria a ordem
 * que o dono imagina; o objetivo aqui e mostrar a ordem que o cliente recebe. A
 * comparacao `<`/`>` de JavaScript percorre code units UTF-16, que para todo
 * nome de produto real coincide com a ordem de code points — a mesma que o
 * UTF-8 preserva. Trocar isto por `localeCompare` faria a tela mentir
 * exatamente na situacao em que ela e mais necessaria: a loja que ainda nao
 * organizou nada.
 */

import { stationBlocksSale } from "../../lib/product-station-sale.js";

/** Ordem da vitrine: curadoria primeiro, nome como desempate em ordem de byte. */
export function compareShowcase(left, right) {
  if (left.sortOrder !== right.sortOrder) {
    return left.sortOrder - right.sortOrder;
  }
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}

export function sortShowcase(products) {
  return [...products].sort(compareShowcase);
}

/**
 * A secao nunca foi organizada?
 *
 * Verdadeiro quando todos empatam no mesmo `sortOrder` — o estado em que a
 * coluna nasce. Nao e o mesmo que "esta em ordem alfabetica por escolha": e a
 * ausencia de escolha, e e quando a tela precisa avisar que quem esta decidindo
 * a vitrine e o desempate do banco.
 */
export function isUntouchedSection(products) {
  if (products.length < 2) return true;
  const first = products[0].sortOrder;
  return products.every((product) => product.sortOrder === first);
}

/**
 * O que ESTE produto faz no link publico.
 *
 * Espelha `public-menu.service.ts` campo a campo, e nao o estado de venda geral
 * do catalogo:
 *
 * - a consulta filtra `isActive: true`, entao produto inativo simplesmente NAO
 *   existe no cardapio publico;
 * - a secao so e montada para categoria ATIVA, e produto de categoria desligada
 *   nao cai na secao "sem categoria" — ele some do link inteiro. Este e o caso
 *   que nenhuma outra tela conta;
 * - `isAvailable: false` aparece riscado, nao some ("um item que desaparece
 *   parece erro do site");
 * - praca inativa, ou filial sem nenhuma praca ativa, tambem sai esgotado: e a
 *   recusa do aceite, e a aba Catalogo marca o mesmo produto como bloqueado.
 *
 * NAO cobre um caso: produto cujo grupo obrigatorio ficou sem opcao disponivel
 * tambem sai desabilitado no link. Isso depende das opcoes dos grupos, que a
 * lista de produtos nao carrega — a aba Catalogo ja marca esse produto como
 * bloqueado, e inventar o veredito aqui com dado que nao temos seria pior que
 * a lacuna.
 */
export function showcaseVisibility(product, categoryActive) {
  if (!categoryActive) return "SECTION_OFF";
  if (!product.isActive) return "HIDDEN";
  if (!product.isAvailable || stationBlocksSale(product)) return "SOLD_OUT";
  return "VISIBLE";
}

/** Move um item de posicao, devolvendo uma lista nova. */
export function moveInList(ids, from, to) {
  if (from === to) return ids;
  if (from < 0 || from >= ids.length) return ids;
  const target = Math.min(Math.max(to, 0), ids.length - 1);
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}

/**
 * As secoes na ordem em que o cliente as encontra.
 *
 * Categorias primeiro, por (sortOrder, nome) — a mesma chave do servidor — e a
 * secao sem categoria por ULTIMO, porque e onde o cardapio publico a coloca.
 * Categoria inativa continua na lista de proposito: some do link, e o dono
 * precisa poder abrir a secao para descobrir que ela sumiu.
 */
export function showcaseSections(categories, products) {
  const sections = [...categories]
    .sort((left, right) => {
      if (left.sortOrder !== right.sortOrder) {
        return left.sortOrder - right.sortOrder;
      }
      if (left.name === right.name) return 0;
      return left.name < right.name ? -1 : 1;
    })
    .map((category) => ({
      id: category.id,
      name: category.name,
      active: category.isActive,
      items: sortShowcase(
        products.filter((product) => product.categoryId === category.id),
      ),
    }));

  const loose = products.filter((product) => !product.categoryId);
  if (loose.length > 0) {
    sections.push({
      id: null,
      name: null,
      active: true,
      items: sortShowcase(loose),
    });
  }

  return sections;
}

/**
 * A lista mudou de verdade?
 *
 * Comparacao posicional, e nao de conjunto: reordenar e exatamente mudar
 * posicao sem mudar conjunto. Sem isto, o botao de salvar ficaria acionavel
 * depois de arrastar um item e devolve-lo ao lugar.
 */
export function orderChanged(original, next) {
  if (original.length !== next.length) return true;
  return original.some((id, index) => id !== next[index]);
}
