import type { CardapioData } from "../../../hooks/use-cardapio-data";
import { contasDaFilial } from "./perguntas";

/*
 * O QUE PRODUCAO EMPRESTA AS OUTRAS AREAS (plano 2.1, regra 4): a pergunta de
 * desligar uma praca, pela regra do servidor (`stationOffEffect`), para a
 * chave "Ligada" de Produtos agrupado por praca dizer o mesmo que a cabeca da
 * praca na Producao (a ultima ligada esgota a loja; a padrao passa o papel e
 * os sem praca propria vao para a nova; a comum so trava os dela), com as
 * MESMAS contas: `contasDaPraca` le a conta unica da filial (`contasDaFilial`,
 * perguntas.ts), a mesma de `useBandejas().filial`. Puro, sem React. Entre
 * areas, so por este arquivo.
 * Comentario sem acento (catraca de i18n).
 */

export { consequenciaDeDesligar, type FraseDaPergunta } from "./perguntas";

/** O que a pergunta de desligar uma praca conta. */
export type ContasDaPraca = {
  /** Quantos produtos da praca vendem agora, em todas as lojas da filial. */
  vendendo: number;
  /** Quantos produtos estao sem praca propria em todas as lojas (vao para a padrao). */
  soltos: number;
  /** A lente esta numa loja: a tela mostra so ela, e a pergunta diz "em todas as lojas". */
  todasAsLojas: boolean;
};

/**
 * As contas da pergunta de desligar a praca, as mesmas da cabeca da praca na
 * Producao: a praca e uma so para todas as lojas, entao conta a FILIAL, pela
 * conta unica (`contasDaFilial`). Nunca o recorte da lista (a pilula, a
 * busca, o painel de filtros): desligar a praca trava todos os produtos dela,
 * nao so os que a lista mostra.
 */
export function contasDaPraca(
  dados: Pick<CardapioData, "products" | "allProducts" | "stations" | "views" | "groupsById" | "lens">,
  pracaId: string,
): ContasDaPraca {
  const filial = contasDaFilial(dados);
  return {
    vendendo: filial.vendendo.get(pracaId) ?? 0,
    soltos: filial.soltos,
    todasAsLojas: filial.recortada,
  };
}
