import { createElement } from "react";
import { useTranslation } from "react-i18next";
import { useCasa } from "../../casa-contexto";
import { irAoResultado } from "../../casa-rota";
import { IrPara } from "../../pecas/IrPara";

/*
 * O QUE CANAIS EMPRESTA AS OUTRAS AREAS E A COLUNA (plano 2.1, regra 4): o
 * "Ver se chegou" da linha de alcance da coluna e do resultado do lote de
 * Produtos. Ele abre a pagina da conexao no resultado da ultima publicacao
 * desta visita quando ela levou a mudanca (saiu depois dela); senao, em "Sem
 * confirmacao" (o que foi enviado e ficou sem resposta). Nenhuma leitura do
 * iFood: o resultado e o guardado.
 *   - `VerSeChegou`: o "ir" da casa (`IrPara`) com o rotulo do ramo de Canais.
 *     Fica no Cardapio, por isso a seta reta, nunca a diagonal de outra tela.
 *     Sem conexao, nada aparece.
 *   - `irAoResultado(ir, publicId)`: o mesmo pedido, para quem desenha o
 *     proprio botao.
 *   - `focoDoResultado(publicId)`: o foco que a pagina le na chegada.
 *   - `focoDaConexao(pedido, publicId)`: o foco de qualquer parte da pagina
 *     da conexao ("canais.trazer:ID", "canais.publicar:ID"...), o mesmo que
 *     a pagina le (`lerChegada`). Quem leva a pessoa a uma parte (o Inicio
 *     com "Trazer do iFood") escreve o foco por ele, nunca o literal.
 * Os dois primeiros moram em casa-rota.ts (a coluna, na abertura da casa,
 * tambem pede e nao pode importar uma area) e saem daqui reexportados. O
 * `focoDaConexao` mora nas contas de Canais (conexoes.ts, sem React; o que
 * ele importa a casa ja carrega: a ficha, a regua, a lente). O pedido fecha o
 * produto aberto (`produto: null`): sem isso, o endereco normalizado volta ao
 * produto e a pagina da conexao nunca abre (a coluna aparece tambem com o
 * produto aberto). O resto do lugar fica (filtro, lista, grupo): o voltar da
 * pagina ("Produtos", "Complementos", que a casa tira do lugar de agora)
 * devolve a pessoa a mesma tela de onde ela saiu.
 * O formato de `focoDoResultado` e o de `focoDaConexao("resultado", ...)` (o
 * teste prende os dois). Sem JSX: o nome do arquivo e o do contrato
 * (publico.ts). Entre areas, so por este arquivo.
 * Comentario sem acento (catraca de i18n).
 */

export { focoDoResultado, irAoResultado } from "../../casa-rota";
export { focoDaConexao } from "./conexoes";

export type VerSeChegouProps = {
  /** O publicId da conexao para onde a mudanca foi; sem ela, nada aparece. */
  conexao: string | null;
};

/** "Ver se chegou", no fim da frase de alcance ou do resultado do lote. */
export function VerSeChegou({ conexao }: VerSeChegouProps) {
  const { t } = useTranslation();
  const { ir } = useCasa();
  if (!conexao) return null;
  return createElement(IrPara, { rotulo: t("cardapio.casa.canais.verSeChegou"), aoIr: () => irAoResultado(ir, conexao) });
}
