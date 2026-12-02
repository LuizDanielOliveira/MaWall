import type { Category, KitchenStation, ModifierGroup, Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import {
  isUntouchedSection,
  moveInList,
  orderChanged,
  showcaseVisibility,
  sortShowcase,
  type ShowcaseVisibility,
} from "../../../../../components/menu/menu.showcase";
import { orderPatches, orderedCategories, type OrderPatch } from "../../../model/categorias";
import type { BulkAction, CatalogItem, HistoryEntry } from "../../../model/historico";
import { storesOfCategory } from "../../../model/lojas";
import { montarVitrine, SEM_CATEGORIA } from "../../espelho/espelho-vitrine";

/*
 * AS CONTAS DE CATEGORIAS (conceito 4.6 e 8.1 secao 7), puras: o que a tela
 * desenha sai daqui e os testes conferem aqui, sem DOM.
 *   - A ordem das categorias e a da vitrine (sortOrder e nome em ordem de
 *     byte, `orderedCategories`). Subir e descer usam `orderPatches` (a conta
 *     sobre a lista crua de todas as lojas); "Por no topo" e a mesma conta
 *     repetida ate o topo da lista a vista, juntando o antes de cada uma e o
 *     depois final (o mesmo conjunto de numeros, so quem muda vai).
 *   - A posicao "01" e a que o cliente ve: a da vitrine montada com as regras
 *     do servidor da loja (`montarVitrine`: so as ligadas da loja com produto,
 *     destaque primeiro). Categoria fora da loja nao tem posicao.
 *   - "Sem marca" e "Copia da Caserita" (o G1 de antes) e as lojas de cada
 *     categoria, pela regra de `storesOfCategory`.
 *   - A pagina "Ordem dos produtos": a secao inteira (inativos inclusive, o
 *     contrato do PUT /products/reorder), a posicao real so para quem aparece
 *     (`showcaseVisibility`), o motivo de quem nao aparece e o rascunho.
 * Comentario sem acento (catraca de i18n).
 */

export type LojaDaConta = { id: string; name: string; ownMenuAt?: string | null };

/** As categorias na ordem da loja (a mesma de Produtos e do link de pedidos). */
export function categoriasEmOrdem<T extends Pick<Category, "id" | "name" | "sortOrder">>(categorias: readonly T[]): T[] {
  return orderedCategories(categorias);
}

/** Subir ou descer uma casa entre as que a lente mostra (`orderPatches`). */
export function passoDaOrdem(todas: readonly Category[], visiveis: readonly Category[], indice: number, passo: -1 | 1): OrderPatch[] {
  return orderPatches(todas, visiveis, indice, passo);
}

/**
 * "Por no topo": a mesma conta de `orderPatches` repetida ate a categoria
 * ficar em primeiro entre as que a lente mostra. Cada id fica com o `before`
 * da primeira troca e o `sortOrder` da ultima; quem volta ao numero de antes
 * sai da lista.
 */
export function patchesDoTopo(todas: readonly Category[], visiveis: readonly Category[], indice: number): OrderPatch[] {
  if (indice <= 0) return [];
  let todasAgora: Category[] = todas.map((categoria) => ({ ...categoria }));
  let visiveisAgora: Category[] = visiveis.map((categoria) => ({ ...categoria }));
  const juntos = new Map<string, OrderPatch>();
  let posicao = indice;
  while (posicao > 0) {
    const passo = orderPatches(todasAgora, visiveisAgora, posicao, -1);
    if (!passo.length) break;
    const novo = new Map(passo.map((patch) => [patch.id, patch.sortOrder]));
    for (const patch of passo) {
      const antes = juntos.get(patch.id);
      juntos.set(patch.id, { id: patch.id, before: antes ? antes.before : patch.before, sortOrder: patch.sortOrder });
    }
    const aplicar = (lista: Category[]) => lista.map((categoria) => (novo.has(categoria.id) ? { ...categoria, sortOrder: novo.get(categoria.id) as number } : categoria));
    todasAgora = aplicar(todasAgora);
    visiveisAgora = aplicar(visiveisAgora);
    posicao -= 1;
  }
  return [...juntos.values()].filter((patch) => patch.before !== patch.sortOrder);
}

/** Os itens do lote de catalogo de uma troca de ordem (`catalog.patchMany`, com o Desfazer da casa). */
export function itensDaOrdem(patches: readonly OrderPatch[], categorias: readonly Pick<Category, "id" | "name">[]): CatalogItem[] {
  const nomes = new Map(categorias.map((categoria) => [categoria.id, categoria.name]));
  return patches.map((patch) => ({
    entity: "category",
    id: patch.id,
    name: nomes.get(patch.id) ?? "",
    before: { sortOrder: patch.before },
    after: { sortOrder: patch.sortOrder },
  }));
}

/** As lojas que a posicao olha: a da lente, ou (em "Todas as marcas") a principal e cada marca. */
export function lojasDaPosicao(lente: string | null, lojas: readonly LojaDaConta[]): (string | null)[] {
  if (lente && lente !== MAIN_STORE_ID) return [lente];
  if (lente === MAIN_STORE_ID) return [null];
  return [null, ...lojas.filter((loja) => loja.id !== MAIN_STORE_ID).map((loja) => loja.id)];
}

/**
 * A posicao de cada categoria na loja ("01"), a da vitrine que o cliente
 * recebe; a categoria fica com a posicao da primeira loja em que aparece.
 * "Sem categoria" (a secao "Outros" da principal) leva a chave da vitrine.
 */
export function posicoesDasCategorias(entrada: {
  produtos: readonly Product[];
  categorias: readonly Category[];
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  pracas: readonly KitchenStation[];
  lojas: readonly (string | null)[];
}): Map<string, number> {
  const saida = new Map<string, number>();
  for (const marca of entrada.lojas) {
    const vitrine = montarVitrine({
      produtos: entrada.produtos,
      categorias: entrada.categorias,
      gruposPorId: entrada.gruposPorId,
      pracas: entrada.pracas,
      marca,
      nomes: { outros: "", unica: "" },
      agora: 0,
    });
    vitrine.categorias.forEach((categoria, indice) => {
      if (!saida.has(categoria.id)) saida.set(categoria.id, indice + 1);
    });
  }
  return saida;
}

export const SECAO_SEM_CATEGORIA = SEM_CATEGORIA;

/** "01", "02"... (a posicao em dois digitos, a numeracao editorial da casa). */
export function posicaoEscrita(posicao: number): string {
  return String(posicao).padStart(2, "0");
}

/** "Sem marca": com marcas na conta, a categoria que nao esta em nenhuma (so vende na loja principal). */
export function ehSemMarca(categoria: Pick<Category, "brands">, temMarcas: boolean): boolean {
  return temMarcas && !(categoria.brands ?? []).length;
}

/**
 * "Copia da Caserita" (o G1 de antes): a categoria tirada da loja principal
 * e ligada a uma marca com cardapio proprio e a copia dessa marca. Devolve o
 * nome da marca, ou null.
 */
export function lojaDonaDaCopia(categoria: Pick<Category, "mainStoreHidden" | "brands">, lojas: readonly LojaDaConta[]): string | null {
  if (!categoria.mainStoreHidden) return null;
  const dona = lojas.find((loja) => loja.ownMenuAt && (categoria.brands ?? []).some((ligacao) => ligacao.brandId === loja.id));
  return dona?.name ?? null;
}

/** Os nomes das lojas onde a categoria aparece, na ordem da lente (a principal primeiro). */
export function lojasDaCategoria(categoria: Pick<Category, "brands" | "mainStoreHidden">, lojas: readonly LojaDaConta[]): string[] {
  const ids = new Set(storesOfCategory(categoria, lojas));
  return lojas.filter((loja) => ids.has(loja.id)).map((loja) => loja.name);
}

/** Quantos produtos da categoria vendem agora (no cardapio e disponiveis): a conta da pergunta de desligar. */
export function vendendoNaCategoria(produtos: readonly Pick<Product, "categoryId" | "isActive" | "isAvailable">[], categoriaId: string): number {
  return produtos.filter((produto) => produto.categoryId === categoriaId && produto.isActive && produto.isAvailable).length;
}

/** Os produtos no cardapio de uma categoria (todas as lojas): o que "Pausar os 6" e "Voltar os 6" pegam. */
export function produtosDaCategoria<T extends Pick<Product, "categoryId" | "isActive">>(produtos: readonly T[], categoriaId: string): T[] {
  return produtos.filter((produto) => produto.categoryId === categoriaId && produto.isActive);
}

/** Onde a categoria nova nasce (a frase embaixo da linha de criacao). */
export type OndeNasce =
  | { tipo: "soNa"; loja: string }
  | { tipo: "todas"; quantas: number }
  | { tipo: "semFilial"; loja: string }
  | null;

/**
 * A mesma regra de `addCategory` (`newCategoryStores`, so com a lente ligada
 * e com quem gerencia a filial): dentro de uma marca, so nela; na principal,
 * so nela; em "Todas as marcas", em todas as lojas. Sem `branch.manage` nada
 * vai sobre lojas e a categoria nasce na principal. Sem marcas na conta, nada
 * a dizer.
 */
export function ondeNasce(lente: { enabled: boolean; activeBrandId: string | null; brands: readonly LojaDaConta[] }, podeMarcas: boolean): OndeNasce {
  if (!lente.enabled) return null;
  const principal = lente.brands.find((loja) => loja.id === MAIN_STORE_ID)?.name ?? lente.brands[0]?.name ?? "";
  if (!podeMarcas) return { tipo: "semFilial", loja: principal };
  if (!lente.activeBrandId) return { tipo: "todas", quantas: lente.brands.length };
  const loja = lente.brands.find((item) => item.id === lente.activeBrandId);
  return { tipo: "soNa", loja: loja?.name ?? principal };
}

/* ---------- a pagina "Ordem dos produtos" ---------- */

/** A secao inteira da categoria na ordem da vitrine (inativos inclusive: o PUT pede a secao completa). */
export function secaoDaCategoria(produtos: readonly Product[], categoriaId: string | null): Product[] {
  return sortShowcase(produtos.filter((produto) => (produto.categoryId ?? null) === categoriaId));
}

export type ItemDaVitrine = {
  produto: Product;
  visibilidade: ShowcaseVisibility;
  /** A posicao que o cliente ve (1, 2...), so para quem aparece; null para quem nao aparece. */
  posicao: number | null;
};

/**
 * A posicao real de cada item: conta so quem aparece no link (vendendo ou
 * esgotado). Um item escondido no meio nao empurra o numero do seguinte.
 */
export function posicoesDaSecao(itens: readonly Product[], categoriaAtiva: boolean): ItemDaVitrine[] {
  let posicao = 0;
  return itens.map((produto) => {
    const visibilidade = showcaseVisibility(produto, categoriaAtiva);
    const aparece = visibilidade === "VISIBLE" || visibilidade === "SOLD_OUT";
    if (aparece) posicao += 1;
    return { produto, visibilidade, posicao: aparece ? posicao : null };
  });
}

/**
 * Os itens na ordem do rascunho. Se o rascunho deixou de descrever a secao
 * (produto criado ou tirado noutra tela), vale a ordem do servidor: uma ordem
 * sobre itens que sumiram nao descreve nada.
 */
export function itensDoRascunho(base: readonly Product[], rascunho: readonly string[] | null): Product[] {
  if (!rascunho) return [...base];
  const porId = new Map(base.map((produto) => [produto.id, produto]));
  const resolvidos = rascunho.map((id) => porId.get(id)).filter((produto): produto is Product => Boolean(produto));
  return resolvidos.length === base.length && rascunho.length === base.length ? resolvidos : [...base];
}

/** Move um item de lugar (setas, "Por no topo" e o arrasto). */
export function moverItem(ids: readonly string[], de: number, para: number): string[] {
  return moveInList([...ids], de, para);
}

/** O rascunho mudou a ordem de verdade (comparacao posicional). */
export function ordemMudou(original: readonly string[], proxima: readonly string[]): boolean {
  return orderChanged([...original], [...proxima]);
}

/** A secao nunca foi organizada (todos no mesmo numero): o desempate do banco decide. */
export function secaoSemOrdem(itens: readonly Product[]): boolean {
  return isUntouchedSection([...itens]);
}

/* ---------- a entrada do historico de um pedido (o Desfazer no lugar) ---------- */

/*
 * O historico vem do mais novo para o mais velho. A entrada de um pedido e a
 * MAIS ANTIGA depois de `desde` que casa com ele (procurada de tras para
 * frente): o mesmo item E um dos campos que o pedido gravou, ou, no lote, a
 * mesma acao e algum dos produtos. A gravacao seguinte da mesma categoria
 * (a ordem depois do desligar, o texto depois do nome) ou o lote seguinte dos
 * mesmos produtos e outro pedido: nunca toma o lugar do Desfazer deste.
 */

/** A entrada de catalogo deste pedido: depois de `desde`, em `id`, com um dos `campos` gravados. */
export function entradaDepoisDe(entradas: readonly HistoryEntry[], desde: number, id: string, campos: readonly string[]): HistoryEntry | null {
  for (let indice = entradas.length - 1; indice >= 0; indice -= 1) {
    const entrada = entradas[indice];
    if (entrada.id <= desde) continue;
    if ((entrada.catalog?.items ?? []).some((item) => item.id === id && campos.some((campo) => campo in item.after))) return entrada;
  }
  return null;
}

/** A entrada de lote deste pedido: depois de `desde`, com a mesma acao, em algum destes produtos. */
export function loteDepoisDe(entradas: readonly HistoryEntry[], desde: number, produtos: readonly string[], acao: BulkAction): HistoryEntry | null {
  const ids = new Set(produtos);
  for (let indice = entradas.length - 1; indice >= 0; indice -= 1) {
    const entrada = entradas[indice];
    const lote = entrada.bulk;
    if (entrada.id <= desde || !lote || lote.action !== acao) continue;
    if (lote.items.some((item) => ids.has(item.productId))) return entrada;
  }
  return null;
}
