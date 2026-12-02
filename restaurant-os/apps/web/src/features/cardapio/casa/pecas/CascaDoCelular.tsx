import type { ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { Button } from "../../../../ui/components/Button";
import type { CasaTom } from "../casa-pecas";
import "./pecas.css";

/*
 * A CASCA DO CELULAR (conceito 9, janela ate 767): as tres camadas do kit.
 *   Camada 1, o Cardapio: o topo (`cdk-mtop`: a loja, o selo e "Cardapio de
 *   antes"), o que vem antes dos destinos (o heroi compacto e "O que
 *   acabou?") e os 7 destinos como LINHAS de 68 (icone de 16 no tom, titulo
 *   K 16/700, valor M 12/600): 7 ladrilhos em 2 colunas deixariam 1 sozinho.
 *   Camadas 2 e 3, o destino e o produto: a cabeca com o voltar ("Cardapio"),
 *   o nome T (xl/700), a pergunta C 14 e as acoes ("Ver como o cliente
 *   ve"); o conteudo; o pe fixo de 68 (o lote, "Anterior" e "Proximo").
 * A pagina rola; controle de 44; botao nunca espremido (quebra inteiro).
 * Comentario sem acento (catraca de i18n).
 */

export type DestinoDoCelular = {
  id: string;
  icone: LucideIcon;
  tom: CasaTom;
  titulo: string;
  /** "61 produtos - 3 pausados" (ja traduzido), quando ha. */
  valor?: string;
  /** O contador do destino (o mesmo do trilho), quando ha. */
  estado?: ReactNode;
  aoAbrir: () => void;
};

export type CascaDoCelularProps =
  | {
      camada: 1;
      topo?: ReactNode;
      /** O que vem antes dos destinos (o heroi compacto e "O que acabou?"). */
      children?: ReactNode;
      destinos: readonly DestinoDoCelular[];
      /** O nome da lista de destinos para o leitor de tela. */
      rotulo: string;
    }
  | {
      camada: 2 | 3;
      /** O id do titulo da camada. */
      id: string;
      voltar: { rotulo: string; aoVoltar: () => void };
      titulo: string;
      pergunta?: string;
      acoes?: ReactNode;
      children: ReactNode;
      pe?: ReactNode;
    };

export function CascaDoCelular(props: CascaDoCelularProps) {
  if (props.camada === 1) {
    return (
      <div className="cdk-mhome">
        {props.topo}
        {props.children}
        <nav className="cdk-mnav" aria-label={props.rotulo}>
          <ul className="cdk-mlist">
            {props.destinos.map((destino) => {
              const Icone = destino.icone;
              return (
                <li key={destino.id} className="cdk-mlist__item">
                  <button type="button" className={`cdk-mcard cdk-tone--${destino.tom}`} onClick={destino.aoAbrir}>
                    <span className="cdk-mcard__ic" aria-hidden="true">
                      <Icone size={16} />
                    </span>
                    <span className="cdk-mcard__t">
                      <b className="cdk-mcard__titulo">{destino.titulo}</b>
                      {destino.valor ? <small className="cdk-mcard__valor">{destino.valor}</small> : null}
                    </span>
                    {destino.estado ? <span className="cdk-mcard__estado">{destino.estado}</span> : null}
                    <ChevronRight className="cdk-mcard__seta" size={16} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    );
  }
  return (
    <section className="cdk-marea" aria-labelledby={props.id} data-camada={props.camada}>
      <header className="cdk-mahead">
        <Button variant="ghost" className="cdk-mahead__voltar" onClick={props.voltar.aoVoltar}>
          {props.voltar.rotulo}
        </Button>
        <div className="cdk-mahead__t">
          <h2 className="cdk-mahead__titulo" id={props.id}>
            {props.titulo}
          </h2>
          {props.pergunta ? <p className="cdk-mahead__pergunta">{props.pergunta}</p> : null}
        </div>
      </header>
      {props.acoes ? <div className="cdk-mahead__acoes">{props.acoes}</div> : null}
      <div className="cdk-marea__corpo">{props.children}</div>
      {props.pe ? <div className="cdk-mfoot">{props.pe}</div> : null}
    </section>
  );
}
