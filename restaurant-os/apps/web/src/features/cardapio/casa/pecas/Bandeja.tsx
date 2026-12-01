import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { CasaTom } from "../casa-pecas";
import "./pecas.css";

/*
 * A BANDEJA (conceito 4.1 e 4.7): "O que acabou?", "O que falta" no Inicio e
 * cada praca em Producao. Raio 16 (superficie que divide a tela), borda de
 * 1, respiro de 16. A cabeca tem 44: a caixa de icone de 32 (icone de 16) no
 * tom do destino, o titulo K (Space Grotesk 16/700) e a contagem
 * (`cdk-count`) ou o que vier a direita. So o corpo rola; o pe fica.
 * Comentario sem acento (catraca de i18n).
 */

export type BandejaProps = {
  /** O id do titulo (a bandeja e nomeada por ele). */
  id: string;
  icone: LucideIcon;
  tom: CasaTom;
  titulo: string;
  contagem?: ReactNode;
  /** O que fica a direita da cabeca, depois da contagem (a chave da praca, "Pausar os 12"). */
  acoes?: ReactNode;
  pe?: ReactNode;
  children: ReactNode;
};

export function Bandeja({ id, icone: Icone, tom, titulo, contagem, acoes, pe, children }: BandejaProps) {
  return (
    <section className={`cdk-tray cdk-tone--${tom}`} aria-labelledby={id}>
      <header className="cdk-tray__head">
        <span className="cdk-tray__ic" aria-hidden="true">
          <Icone size={16} />
        </span>
        <h3 id={id} className="cdk-tray__title">
          {titulo}
        </h3>
        {contagem}
        {acoes ? <span className="cdk-tray__acoes">{acoes}</span> : null}
      </header>
      <div className="cdk-tray__body">{children}</div>
      {pe ? <footer className="cdk-tray__pe">{pe}</footer> : null}
    </section>
  );
}
