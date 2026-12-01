import type { LucideIcon } from "lucide-react";
import "./pecas.css";

/*
 * O CARTAO DE ESCOLHA (conceito 4.5, "Novo grupo"): a caixa de icone de 32
 * (icone de 16), o titulo K (Space Grotesk 16/700) e a frase do que acontece
 * (C 14/400 suave); seis
 * numa grade de 3 e 3 (`cdk-choices`). Escolher marca o cartao
 * (`aria-pressed`) com o anel neutro de 1 px, nunca dourado: escolhido e
 * estado, e estado nao e dourado.
 * Comentario sem acento (catraca de i18n).
 */

export type CartaoDeEscolhaProps = {
  titulo: string;
  frase: string;
  icone: LucideIcon;
  aoEscolher: () => void;
  escolhido?: boolean;
};

export function CartaoDeEscolha({ titulo, frase, icone: Icone, aoEscolher, escolhido = false }: CartaoDeEscolhaProps) {
  return (
    <button type="button" className={escolhido ? "cdk-choice is-on" : "cdk-choice"} aria-pressed={escolhido} onClick={aoEscolher}>
      <span className="cdk-choice__ic" aria-hidden="true">
        <Icone size={16} />
      </span>
      <strong className="cdk-choice__titulo">{titulo}</strong>
      <span className="cdk-choice__frase">{frase}</span>
    </button>
  );
}
