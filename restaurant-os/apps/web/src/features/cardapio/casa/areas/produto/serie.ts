import type { Product } from "../../../../../lib/api";
import { compareShowcase } from "../../../../../components/menu/menu.showcase";
import type { CasaChegada, CasaTexto } from "../../casa-contexto";

/*
 * A SERIE DO "PROXIMO" (conceito 4.3 e 5.1; o C2 da tela de antes). O
 * "Proximo" e o "Anterior" seguem a lista de onde a pessoa veio (filtro,
 * busca e ordem): quem abriu o produto diz a serie (`chegada.serie`). Sem
 * ela (o endereco, o celular, a copia que acabou de nascer), a serie e a
 * categoria do produto na ordem da loja (`compareShowcase`), entre os que
 * estao no mesmo lado do cardapio (no cardapio, ou fora dele).
 * O rotulo diz a serie quando ela nao e a categoria ("Proximo sem foto (2 de
 * 4): Calzone"); sem caber, o curto ("Proximo (4 de 12)"), com o nome no
 * rotulo acessivel.
 * Comentario sem acento (catraca de i18n).
 */

export type SerieDoProduto = NonNullable<CasaChegada["serie"]>;

/** A serie padrao: a categoria do produto, na ordem que o cliente ve. */
export function serieDaCategoria(produto: Pick<Product, "id" | "categoryId" | "isActive">, produtos: readonly Product[]): SerieDoProduto {
  const irmaos = produtos
    .filter((item) => (item.categoryId ?? null) === (produto.categoryId ?? null) && item.isActive === produto.isActive)
    .sort(compareShowcase)
    .map((item) => item.id);
  return { ids: irmaos.includes(produto.id) ? irmaos : [produto.id, ...irmaos], tipo: "categoria" };
}

/** A serie que vale: a da chegada quando o produto esta nela; senao a da categoria. */
export function serieDoProduto(
  produto: Pick<Product, "id" | "categoryId" | "isActive">,
  daChegada: CasaChegada["serie"],
  produtos: readonly Product[],
): SerieDoProduto {
  if (daChegada && daChegada.ids.includes(produto.id)) return daChegada;
  return serieDaCategoria(produto, produtos);
}

export type PassoNaSerie = { posicao: number; total: number; anterior: string | null; proximo: string | null };

/** Onde o produto esta na serie (so os ids que ainda existem contam). */
export function passoNaSerie(serie: SerieDoProduto, produtoId: string, existe: (id: string) => boolean): PassoNaSerie | null {
  const ids = serie.ids.filter((id) => id === produtoId || existe(id));
  const indice = ids.indexOf(produtoId);
  if (indice < 0) return null;
  return {
    posicao: indice + 1,
    total: ids.length,
    anterior: indice > 0 ? ids[indice - 1] : null,
    proximo: indice < ids.length - 1 ? ids[indice + 1] : null,
  };
}

/** O rotulo do "Proximo": com o nome do seguinte, ou curto (o nome vai so para o leitor de tela). */
export function rotuloDoProximo(serie: SerieDoProduto, passo: PassoNaSerie, nome: string, curto: boolean): CasaTexto {
  const contagem = { posicao: passo.posicao + 1, total: passo.total };
  const nomeDaSerie = serie.tipo !== "categoria" && serie.nome ? serie.nome : null;
  if (nomeDaSerie) {
    return curto
      ? { key: "cardapio.casa.produto.rodape.proximoDaCurto", params: { ...contagem, serie: nomeDaSerie } }
      : { key: "cardapio.casa.produto.rodape.proximoDa", params: { ...contagem, serie: nomeDaSerie, nome } };
  }
  return curto
    ? { key: "cardapio.casa.produto.rodape.proximoCurto", params: contagem }
    : { key: "cardapio.casa.produto.rodape.proximo", params: { ...contagem, nome } };
}
