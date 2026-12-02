import { ChevronRight } from "lucide-react";
import { formatMoney } from "../../model/dinheiro";
import "./pecas.css";

/*
 * O PRECO DE UM PRODUTO MONTADO (conceito 4.2 e 6.3): a pizza cobrada pelo
 * sabor nao tem campo de preco na linha e nunca diz "R$ 0,00". Mostra o
 * "a partir de" da loja (12/600 apagado) em cima do valor em leitura (Space
 * Grotesk 18/700, tabular) com a seta, e abre Sabores na lista dela. Ocupa o
 * lugar do preco na linha (148) e tem 44 de alvo.
 * Comentario sem acento (catraca de i18n).
 */

export type PrecoMontadoProps = {
  centavos: number;
  aoAbrir: () => void;
  /** "a partir de" (ja traduzido). */
  aPartirDe: string;
  /** O nome acessivel quando o texto a vista nao diz para onde vai ("Mudar nos sabores de Pizza Grande"). */
  rotulo?: string;
};

export function PrecoMontado({ centavos, aoAbrir, aPartirDe, rotulo }: PrecoMontadoProps) {
  return (
    <button type="button" className="cdk-from" onClick={aoAbrir} aria-label={rotulo}>
      <span className="cdk-from__de">{aPartirDe}</span>
      <span className="cdk-from__linha">
        <span className="cdk-from__valor">{formatMoney(centavos)}</span>
        <ChevronRight className="cdk-from__seta" size={16} aria-hidden="true" />
      </span>
    </button>
  );
}
