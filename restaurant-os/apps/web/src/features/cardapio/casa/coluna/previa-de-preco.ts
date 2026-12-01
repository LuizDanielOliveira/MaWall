import type { ModifierGroup, Product } from "../../../../lib/api";
import type { CasaPreviaDePreco } from "../casa-contexto";
import { porOrdemENome } from "../espelho/espelho-vitrine";

/*
 * A PREVIA NO CELULAR (plano 1.5 e 2.5; conceito 4.9, o selo "Previa, ainda
 * nao salvo"). Quem abre a regua do lote (Produtos) ou o reajuste (Sabores)
 * chama `ctx.coluna.setPrevia` com os precos que ainda nao foram gravados; a
 * pagina Ordem (somado na revisao D, conceito 4.6: "o celular acompanha cada
 * troca"), com a ordem do rascunho da secao. A coluna troca isso no DADO que
 * monta a vitrine e monta a vitrine de novo pelas regras do servidor
 * (`montarVitrine`): o "a partir de", o trilho de sabores, o riscado e a
 * ordem da secao saem certos, sem uma conta nova. Na ordem, cada produto da
 * secao ganha o numero da casa dele no rascunho (o que o rascunho nao nomeia
 * vai depois, na ordem de hoje); as outras secoes ficam como estao.
 * Funcao pura: nada vai ao servidor e o cache da tela fica intocado.
 * Comentario sem acento (catraca de i18n).
 */

/** Um preco de previa vale se for centavo inteiro e nao negativo. */
function valido(centavos: number): boolean {
  return Number.isSafeInteger(centavos) && centavos >= 0;
}

export type DadoComPrevia<P, G> = {
  produtos: readonly P[];
  gruposPorId: ReadonlyMap<string, G>;
  /** Algum preco (ou a ordem da secao) mudou de verdade (senao a vitrine de sempre serve). */
  mudou: boolean;
  /** Os ids (produto ou opcao) que mudaram de preco; na ordem, os produtos que mudaram de casa na secao. */
  alterados: ReadonlySet<string>;
};

/** Os produtos com a ordem do rascunho na secao dele (a previa da pagina Ordem). */
function comAOrdem<P extends Pick<Product, "id" | "categoryId" | "sortOrder" | "name">>(
  produtos: readonly P[],
  previa: { categoria: string | null; ids: readonly string[] },
  alterados: Set<string>,
): readonly P[] {
  const casaNoRascunho = new Map(previa.ids.map((id, indice) => [id, indice]));
  const hoje = produtos.filter((produto) => (produto.categoryId ?? null) === previa.categoria).sort(porOrdemENome);
  /* A ordenacao e estavel: quem o rascunho nao nomeia fica no fim, na ordem de hoje. */
  const fim = previa.ids.length;
  const depois = hoje.slice().sort((a, b) => (casaNoRascunho.get(a.id) ?? fim) - (casaNoRascunho.get(b.id) ?? fim));
  depois.forEach((produto, indice) => {
    if (hoje[indice] !== produto) alterados.add(produto.id);
  });
  if (!alterados.size) return produtos;
  const numero = new Map(depois.map((produto, indice) => [produto.id, indice]));
  return produtos.map((produto) => {
    const sortOrder = numero.get(produto.id);
    return sortOrder === undefined || sortOrder === produto.sortOrder ? produto : { ...produto, sortOrder };
  });
}

/**
 * O dado da tela com a previa: no lote, o preco base de cada produto marcado;
 * no reajuste, o preco de cada opcao (sabor) da lista; na ordem, o numero de
 * cada produto da secao. O que nao muda sai o mesmo objeto (a vitrine
 * reaproveita a memoria).
 */
export function dadoComPrevia<
  P extends Pick<Product, "id" | "priceCents" | "categoryId" | "sortOrder" | "name">,
  G extends Pick<ModifierGroup, "id" | "modifiers">,
>(produtos: readonly P[], gruposPorId: ReadonlyMap<string, G>, previa: CasaPreviaDePreco): DadoComPrevia<P, G> {
  const alterados = new Set<string>();
  if (!previa) return { produtos, gruposPorId, mudou: false, alterados };
  if (previa.origem === "ordem") {
    const novos = comAOrdem(produtos, previa, alterados);
    return { produtos: novos, gruposPorId, mudou: alterados.size > 0, alterados };
  }
  if (previa.origem === "lote") {
    const novos = produtos.map((produto) => {
      const preco = previa.precos.get(produto.id);
      if (preco === undefined || !valido(preco) || preco === produto.priceCents) return produto;
      alterados.add(produto.id);
      return { ...produto, priceCents: preco };
    });
    return alterados.size ? { produtos: novos, gruposPorId, mudou: true, alterados } : { produtos, gruposPorId, mudou: false, alterados };
  }
  const grupos = new Map<string, G>();
  for (const [id, grupo] of gruposPorId) {
    let tocou = false;
    const opcoes = (grupo.modifiers ?? []).map((opcao) => {
      const preco = previa.opcoes.get(opcao.id);
      if (preco === undefined || !valido(preco) || preco === opcao.priceCents) return opcao;
      tocou = true;
      alterados.add(opcao.id);
      return { ...opcao, priceCents: preco };
    });
    grupos.set(id, tocou ? { ...grupo, modifiers: opcoes } : grupo);
  }
  return alterados.size ? { produtos, gruposPorId: grupos, mudou: true, alterados } : { produtos, gruposPorId, mudou: false, alterados };
}
