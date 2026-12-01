import { useId, type ReactNode } from "react";
import { Button } from "../../../../ui/components/Button";
import "./pecas.css";

/*
 * A BARRA DO LOTE (conceito 4.2, "Selecionar"): quantos estao marcados, as
 * acoes, "Limpar selecao" e, embaixo, a linha de impacto em 13,5 apagado que
 * muda com a selecao ("8 produtos, Cozinha e Bar, 1 continua sem vender").
 * Borda forte e superficie elevada, sem dourado no fundo (o dourado e do
 * botao que aplica, quando ha). A linha de impacto e viva (`aria-live`).
 * Comentario sem acento (catraca de i18n).
 */

export type BarraDoLoteProps = {
  /** "3 selecionados" (ja traduzido). */
  quantos: string;
  acoes: ReactNode;
  /** A linha do que vai acontecer ("3 precos vao mudar..."). */
  impacto?: ReactNode;
  aoLimpar: () => void;
  /** O rotulo do limpar (ja traduzido). */
  limpar: string;
};

export function BarraDoLote({ quantos, acoes, impacto, aoLimpar, limpar }: BarraDoLoteProps) {
  const id = useId();
  return (
    <div className="cdk-lote" role="region" aria-labelledby={`${id}-quantos`}>
      <div className="cdk-lote__linha">
        <strong className="cdk-lote__quantos" id={`${id}-quantos`}>
          {quantos}
        </strong>
        <div className="cdk-lote__acoes">{acoes}</div>
        <Button variant="ghost" className="cdk-lote__limpar" onClick={aoLimpar}>
          {limpar}
        </Button>
      </div>
      <p className="cdk-lote__impacto" aria-live="polite">
        {impacto}
      </p>
    </div>
  );
}
