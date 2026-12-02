import type { Product } from "../../../../../lib/api";
import { precoNaLoja } from "../../../model/a-partir-de";
import { formatMoney } from "../../../model/dinheiro";
import type { CasaContexto, CasaTexto } from "../../casa-contexto";

/*
 * O valor da parte "Nome e preco" na lista "Partes deste produto" (conceito
 * 4.3): "R$ 60,90 - Pizzas Tradicionais". O preco e o que a loja mostra (a
 * regra unica do "a partir de", `precoNaLoja`): a pizza cobrada pelo sabor diz
 * "a partir de R$ 60,90" e nunca "R$ 0,00". O que falta vence o valor: sem
 * preco, "sem preco"; sem descricao, "falta descricao" (a parte que falta
 * completar diz o que falta). Puro e pequeno: mora no pedaco principal, para
 * a lista aparecer antes de o bloco baixar; so importa o que ele ja tem.
 * Comentario sem acento (catraca de i18n).
 */
export function valorNome(produto: Product, ctx: CasaContexto): CasaTexto | null {
  const preco = precoNaLoja(produto, ctx.data.groupsById);
  if (!(produto.priceCents > 0) && !preco.vemDasEscolhas) return { key: "cardapio.casa.produto.valor.semPreco" };
  if (!produto.description?.trim()) return { key: "cardapio.casa.produto.valor.faltaDescricao" };
  const categoria = (produto.categoryId ? ctx.data.allCategories.find((item) => item.id === produto.categoryId)?.name : null) ?? produto.category?.name ?? null;
  const valor = formatMoney(preco.vemDasEscolhas ? preco.centavos : produto.priceCents);
  if (preco.vemDasEscolhas) {
    return categoria
      ? { key: "cardapio.casa.produto.valor.aPartirDe", params: { preco: valor, categoria } }
      : { key: "cardapio.casa.produto.valor.aPartirDeSemCategoria", params: { preco: valor } };
  }
  return categoria
    ? { key: "cardapio.casa.produto.valor.nome", params: { preco: valor, categoria } }
    : { key: "cardapio.casa.produto.valor.nomeSemCategoria", params: { preco: valor } };
}
