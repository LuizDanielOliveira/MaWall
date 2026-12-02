import "./pecas.css";

/*
 * O "IR" DENTRO DO CARDAPIO (conceito 4.0): "Abrir", "Ver os 3", "Mudar
 * Bordas", "Escrever" a partir de cartao, nota, linha de alcance ou frase.
 * 13/750 na cor forte da marca (o "ir" e um dos seis usos do dourado), com a
 * seta no texto e 44 de alvo. Acao de linha e de cabeca nao e "ir": e o botao
 * fantasma da casa.
 * Comentario sem acento (catraca de i18n).
 */

export type IrParaProps = {
  /** O texto, ja traduzido e com a seta. */
  rotulo: string;
  aoIr: () => void;
  /** O nome acessivel quando o texto a vista e curto demais ("Ver os 3" diz o que?). */
  descricao?: string;
};

export function IrPara({ rotulo, aoIr, descricao }: IrParaProps) {
  return (
    <button type="button" className="cdk-go" onClick={aoIr} aria-label={descricao}>
      {rotulo}
    </button>
  );
}
