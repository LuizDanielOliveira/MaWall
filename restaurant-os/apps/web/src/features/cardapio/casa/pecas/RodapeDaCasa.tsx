import type { ReactNode } from "react";
import "./pecas.css";

/*
 * O RODAPE DA CASA (conceito 4.3): a barra de 66 do produto aberto e das
 * paginas longas. A esquerda o que tira ou copia ("Tirar do cardapio", "Fazer
 * uma copia"), longe da direita, onde ficam "Anterior" e "Proximo (4 de 12):
 * Pizza Tradicional Pequena". Quando a pergunta no lugar abre (tirar do
 * cardapio), ela ocupa o rodape inteiro (`pergunta`), com o foco em Manter.
 * Os botoes quebram para a linha de baixo, inteiros, nunca espremidos.
 * Comentario sem acento (catraca de i18n).
 */

export type RodapeDaCasaProps = {
  esquerda?: ReactNode;
  direita?: ReactNode;
  /** A pergunta no lugar que toma o rodape (`PerguntaNoLugar`). */
  pergunta?: ReactNode;
};

export function RodapeDaCasa({ esquerda, direita, pergunta }: RodapeDaCasaProps) {
  if (pergunta) {
    return <footer className="cdk-foot cdk-foot--pergunta">{pergunta}</footer>;
  }
  return (
    <footer className="cdk-foot">
      <div className="cdk-foot__esquerda">{esquerda}</div>
      <div className="cdk-foot__direita">{direita}</div>
    </footer>
  );
}
