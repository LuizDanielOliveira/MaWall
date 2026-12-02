import type { ReactNode } from "react";
import "./pecas.css";

/*
 * A LINHA DE CRIACAO (conceito 4.0 e 4.2): a moldura tracejada de 1,5 e 72 de
 * altura que diz "falta, ponha aqui" (a casa de foto tracejada, o nome, o
 * preco, "em [categoria]", "Criar" e "Fechar" chegam por dentro). Aberta, ela
 * continua aberta para o proximo e fica na superficie; o produto novo pousa
 * logo embaixo com o veredito. `rodape` e a linha de 13,5 de baixo ("Nasce na
 * Dom Vitorio.", "Criou Batata Rustica. Escreva o proximo ou feche."), viva
 * para o leitor de tela.
 * Comentario sem acento (catraca de i18n).
 */

export type LinhaDeCriacaoProps = {
  children: ReactNode;
  aberta: boolean;
  rodape?: ReactNode;
};

export function LinhaDeCriacao({ children, aberta, rodape }: LinhaDeCriacaoProps) {
  return (
    <div className={aberta ? "cdk-new is-open" : "cdk-new"}>
      <div className="cdk-new__linha">{children}</div>
      {aberta ? (
        <p className="cdk-new__rodape" aria-live="polite">
          {rodape}
        </p>
      ) : null}
    </div>
  );
}
