import type { ModifierGroup, Product } from "../../../lib/api";
import { pisoDoPreco } from "../casa/espelho/espelho-regras";
import { aPartirDeCents, gruposNaLoja } from "../casa/espelho/espelho-vitrine";

/*
 * O "A PARTIR DE" DO PAINEL E O DA LOJA (conceito 6.3: uma conta so). O
 * espelho ja repete o servidor da loja (`priceFromCentsOf`, com o montador do
 * meio a meio e o multiplicador do tamanho) e o cartao (`priceFloorOf`, que
 * so diz "a partir de" quando o preco sobe de verdade). Aqui so se compoe as
 * tres pecas, na mesma ordem da vitrine (`montarVitrine`):
 *   1. os grupos como a loja os entrega (`gruposNaLoja`);
 *   2. o piso com as escolhas obrigatorias (`aPartirDeCents`); `NaN` quando o
 *      montador e invalido ou nao ha combinacao a venda, e ai a loja mostra o
 *      preco base e o produto sai esgotado;
 *   3. o "a partir de" so quando sobe (`pisoDoPreco`).
 * Nenhuma regra nova: a linha de Produtos, o produto aberto e o cartao "A
 * PIZZA DO CLIENTE" leem o mesmo numero que o cliente le, e nunca "R$ 0,00"
 * num produto montado.
 * Comentario sem acento (catraca de i18n).
 */

export type PrecoNaLoja = {
  /** O numero do cartao da loja. */
  centavos: number;
  /** A loja escreve "a partir de" antes do numero. */
  aPartir: boolean;
  /** A loja consegue montar o produto (montador valido e alguma combinacao a venda). */
  monta: boolean;
  /** Produto montado: o preco base e zero e o numero vem das escolhas (a linha mostra "a partir de" e abre Sabores). */
  vemDasEscolhas: boolean;
};

type ProdutoDoPreco = Pick<Product, "priceCents" | "modifierGroups" | "builderKind">;

export function precoNaLoja(produto: ProdutoDoPreco, gruposPorId: ReadonlyMap<string, ModifierGroup>): PrecoNaLoja {
  const piso = aPartirDeCents(produto.priceCents, gruposNaLoja(produto, gruposPorId), produto.builderKind);
  const monta = Number.isFinite(piso);
  const cartao = pisoDoPreco(produto.priceCents, monta ? piso : produto.priceCents);
  return {
    centavos: cartao.centavos,
    aPartir: cartao.aproximado,
    monta,
    vemDasEscolhas: !(produto.priceCents > 0) && cartao.aproximado,
  };
}

/** O "a partir de" do painel, em centavos; `null` quando a loja mostra o preco cheio. */
export function aPartirDoPainel(produto: ProdutoDoPreco, gruposPorId: ReadonlyMap<string, ModifierGroup>): number | null {
  const preco = precoNaLoja(produto, gruposPorId);
  return preco.aPartir ? preco.centavos : null;
}
