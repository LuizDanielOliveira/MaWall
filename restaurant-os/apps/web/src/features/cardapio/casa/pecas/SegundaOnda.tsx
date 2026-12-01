import { Clock } from "lucide-react";
import { useSegundaOnda } from "../casa-contexto";
import "./pecas.css";

/*
 * O LUGAR DA 2a ONDA (conceito 4.0, gramatica de borda): onde a coisa que
 * depende de servidor novo vai morar ("Pausar so no iFood", "Excluir de
 * vez"). A peca a 55% de opacidade, sem cursor de mao e `aria-disabled`. So
 * aparece na bancada e no prototipo: no ar (`segundaOnda` falso), nada. A
 * peca le a casa para ninguem esquecer a guarda.
 * Duas formas (regua unica 4.7, E8):
 *   "bloco" (a de sempre): a caixa de 44 com borda cheia `--ros-border`, raio
 *   12, o selo de 24 (relogio de 16 e "2a onda") e o rotulo N 14/700, com a
 *   frase M 12/600 embaixo;
 *   "selo": so 24 de altura, para a linha de baixo da cabeca de pagina: o selo
 *   e o rotulo R 12/700 lado a lado, sem caixa nem frase. Varios selos vao
 *   numa fileira so (`cdk-wave2-fileira`), que so quebra quando nao cabe (a
 *   360).
 * Comentario sem acento (catraca de i18n).
 */

export type SegundaOndaProps = {
  rotulo: string;
  frase?: string;
  /** O selo ("2a onda", ja traduzido). */
  selo: string;
  /** "bloco" (padrao) ou "selo" (a fileira de 24 da cabeca). */
  forma?: "bloco" | "selo";
};

export function SegundaOnda({ rotulo, frase, selo, forma = "bloco" }: SegundaOndaProps) {
  const ligada = useSegundaOnda();
  if (!ligada) return null;
  if (forma === "selo") {
    return (
      <span className="cdk-wave2 cdk-wave2--selo" aria-disabled="true">
        <span className="cdk-pill cdk-wave2__selo">
          <Clock size={16} aria-hidden="true" />
          {selo}
        </span>
        <strong className="cdk-wave2__rotulo">{rotulo}</strong>
      </span>
    );
  }
  return (
    <div className="cdk-wave2" aria-disabled="true">
      <span className="cdk-pill cdk-wave2__selo">
        <Clock size={16} aria-hidden="true" />
        {selo}
      </span>
      <span className="cdk-wave2__texto">
        <strong className="cdk-wave2__rotulo">{rotulo}</strong>
        {frase ? <span className="cdk-wave2__frase">{frase}</span> : null}
      </span>
    </div>
  );
}
