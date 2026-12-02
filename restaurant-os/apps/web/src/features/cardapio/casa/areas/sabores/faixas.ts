import type { ModifierGroup } from "../../../../../lib/api";
import { faixasDosSabores, type FaixaDoSabor } from "../../coluna/alcance";

/*
 * AS FAIXAS DA LOJA, DITAS NO PAINEL (conceito 6.4): a loja agrupa os sabores
 * de uma pizza no trilho em tres faixas pelo preco: "Classica" (ate o mais
 * barato + R$ 3), "Da casa" (ate + R$ 13) e "Especial" (o resto); a faixa de
 * um sabor so se junta a vizinha. A conta e a da loja, ja copiada uma vez para
 * o painel (`faixasDosSabores`, a mesma que a linha de alcance usa para dizer
 * "Agora e 'Especial' na loja."): aqui so se aplica a uma lista, com o preco
 * que esta sendo digitado por cima (a grade acompanha ao vivo).
 * Sabor pausado nao entra no trilho da loja: nao tem faixa.
 * Comentario sem acento (catraca de i18n).
 */

export type { FaixaDoSabor };

/** As chaves do selo de cada faixa (mapa de literais: o contrato confere cada uma). */
export const ROTULO_DA_FAIXA: Readonly<Record<FaixaDoSabor, string>> = {
  classica: "cardapio.casa.sabores.faixa.classica",
  daCasa: "cardapio.casa.sabores.faixa.daCasa",
  especial: "cardapio.casa.sabores.faixa.especial",
};

/** A faixa de cada opcao a venda da lista, com o preco digitado (ainda nao salvo) por cima. */
export function faixasDaLista(
  grupo: Pick<ModifierGroup, "modifiers">,
  digitado?: { opcao: string; centavos: number } | null,
): Map<string, FaixaDoSabor> {
  const precos = grupo.modifiers
    .filter((opcao) => opcao.isActive)
    .map((opcao) => ({ id: opcao.id, centavos: digitado && digitado.opcao === opcao.id ? digitado.centavos : opcao.priceCents }))
    .filter((item) => item.centavos > 0);
  return faixasDosSabores(precos);
}
