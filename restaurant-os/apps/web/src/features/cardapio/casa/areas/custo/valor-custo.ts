import type { Product } from "../../../../../lib/api";
import { formatMoney } from "../../../model/dinheiro";
import type { CasaContexto, CasaTexto } from "../../casa-contexto";

/*
 * O CUSTO DO PRODUTO COMO A CASA O LE (conceito 5.2, "Custo"; INVENTARIO F3):
 * a ficha tecnica vence o custo digitado (a autoridade unica do servidor,
 * `costing/cogs.ts`: receita > custo manual > sem custo). Com a ficha, o
 * custo e o que o servidor calculou (`effectiveCostCents`); sem ela, o
 * digitado vale na hora em que grava (o cache muda o `costCents` antes de a
 * lista voltar com o custo novo). Zero e "sem custo", como na regra de venda
 * de `menu-product-state.js`.
 * A margem e sobre o preco de venda, a leitura que o dono usa; a pizza cobrada
 * pelo sabor (preco 0) nao tem uma margem so, entao nao tem margem aqui.
 * Puro e pequeno: o valor da parte "Custo e nota fiscal" na lista "Partes
 * deste produto" mora no pedaco principal.
 * Comentario sem acento (catraca de i18n).
 */

export type CustoDoProduto = { centavos: number; daFicha: boolean } | null;

export function custoDoProduto(produto: Product): CustoDoProduto {
  if (produto.costSource === "RECIPE" && typeof produto.effectiveCostCents === "number" && produto.effectiveCostCents > 0) {
    return { centavos: produto.effectiveCostCents, daFicha: true };
  }
  return produto.costCents > 0 ? { centavos: produto.costCents, daFicha: false } : null;
}

export type MargemDoProduto = { centavos: number; porcento: number };

/** A margem por venda (preco menos custo) e o porcento sobre o preco, arredondado. */
export function margemDoProduto(produto: Product): MargemDoProduto | null {
  const custo = custoDoProduto(produto);
  if (!custo || produto.priceCents <= 0) return null;
  const centavos = produto.priceCents - custo.centavos;
  return { centavos, porcento: Math.round((centavos / produto.priceCents) * 100) };
}

/** "margem 68%" com custo e preco; "custo R$ 11,28" na pizza cobrada pelo sabor; "sem custo". */
export function valorCusto(produto: Product, _ctx: CasaContexto): CasaTexto | null {
  const margem = margemDoProduto(produto);
  if (margem) return { key: "cardapio.casa.custo.valor.margem", params: { porcento: margem.porcento } };
  const custo = custoDoProduto(produto);
  if (custo) return { key: "cardapio.casa.custo.valor.custo", params: { valor: formatMoney(custo.centavos) } };
  return { key: "cardapio.casa.custo.valor.semCusto" };
}
