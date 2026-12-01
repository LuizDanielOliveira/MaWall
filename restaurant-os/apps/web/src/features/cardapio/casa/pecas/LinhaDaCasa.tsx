import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import "./pecas.css";

/*
 * A LINHA DA CASA (conceito 4.2): 72 de altura = 8 + a foto de 56 + 8. Na
 * lista de 940, da esquerda para a direita: foto 56 (que e o botao de trocar
 * a foto: no computador nao ha "Trocar foto" escrito, decisao 2 do dono), vao
 * 12, nome e 2a linha (o que sobra), vao 12, preco 148, vao 12, venda 136,
 * vao 8, "Editar" 92. O nome quebra e nunca corta; a 2a linha e suave, e a
 * linha cresce quando precisa.
 *
 * DOIS ANDARES por consulta de conteiner da propria linha: abaixo de 860 de
 * largura (a 1366 com o celular a vista) a linha passa para dois andares; em
 * cima a foto, o nome com a 2a linha e "Editar"; embaixo, comecando sob a
 * foto, o preco e a venda (148 + 8 + 136). A 942 (coluna recolhida) cabe num
 * andar so. `acaoDaFoto` e so do celular: o que desce primeiro no 2o andar
 * (a LinhaDoProduto passa nele a chave de venda).
 *
 * Os estados nao dependem de cor: pausado risca o nome (2 px) e poe a foto a
 * 55%; nao vende ganha a faixa esquerda de 3 px no aviso (a borda esquerda e
 * do estado); atual ganha o anel neutro de 1 px. Leva `data-produto` (o
 * celular, os colchetes, o rolar ate) e `data-flip-id` (a lista que reordena
 * desliza, `useListFlip`).
 *
 * O RISCO SE DESENHA (conceito 11, cena 2) da esquerda para a direita no nome
 * de uma linha; o nome de duas linhas ou mais so ganha o risco de cada linha.
 * A linha mede quantas linhas o nome tem enquanto esta pausada (antes de
 * pintar, e de novo quando a largura muda) e marca `data-linhas` no nome. Em
 * lote, `trocaSeca` tira o movimento (as linhas trocam secas; o teto da casa
 * e de 3 elementos se movendo).
 * Comentario sem acento (catraca de i18n).
 */

/** Marca no nome se ele passa de uma linha (`data-linhas` "1" ou "2"), so enquanto `medir`. */
function useLinhasDoNome(nome: RefObject<HTMLElement | null>, medir: boolean) {
  useLayoutEffect(() => {
    const elemento = nome.current;
    if (!elemento || !medir) return;
    const janela = elemento.ownerDocument.defaultView;
    const contar = () => {
      const entrelinha = Number.parseFloat(janela?.getComputedStyle(elemento).lineHeight ?? "");
      const altura = elemento.getBoundingClientRect().height;
      const linhas = Number.isFinite(entrelinha) && entrelinha > 0 && altura > entrelinha * 1.5 ? "2" : "1";
      if (elemento.dataset.linhas !== linhas) elemento.dataset.linhas = linhas;
    };
    contar();
    if (typeof ResizeObserver !== "function") return;
    const observador = new ResizeObserver(contar);
    observador.observe(elemento);
    return () => observador.disconnect();
  }, [nome, medir]);
}

export type EstadoDaLinha = "normal" | "pausado" | "naoVende" | "atual";

export type LinhaDaCasaProps = {
  foto: ReactNode;
  nome: ReactNode;
  segunda?: ReactNode;
  preco?: ReactNode;
  venda?: ReactNode;
  /** So no celular: o que desce para baixo da foto no 2o andar, antes do preco e da venda (a chave de venda do produto). */
  acaoDaFoto?: ReactNode;
  /** As acoes do fim da linha ("Editar"). */
  acoes?: ReactNode;
  estado: EstadoDaLinha;
  /** A linha tambem e a atual (a ultima tocada), alem do estado de venda. */
  atual?: boolean;
  /** A caixa de marcar do lote. */
  marcar?: ReactNode;
  /** O id do produto da linha. */
  produto?: string;
  /** Classes a mais na linha (o veredito da casa, `useVeredito().classe`). */
  classe?: string;
  /** A troca de estado veio de um lote: sem movimento (o risco e a foto trocam secos). */
  trocaSeca?: boolean;
};

export function LinhaDaCasa({ foto, nome, segunda, preco, venda, acaoDaFoto, acoes, estado, atual = false, marcar, produto, classe, trocaSeca = false }: LinhaDaCasaProps) {
  const nomeDaLinha = useRef<HTMLSpanElement | null>(null);
  useLinhasDoNome(nomeDaLinha, estado === "pausado");
  const classes = [
    "cdk-prow",
    `cdk-prow--${estado}`,
    atual && estado !== "atual" ? "cdk-prow--atual" : "",
    trocaSeca ? "cdk-prow--seco" : "",
    classe ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes} data-produto={produto} data-flip-id={produto}>
      <div className="cdk-prow__grade">
        {marcar ? <span className="cdk-prow__marcar">{marcar}</span> : null}
        <span className="cdk-prow__foto">{foto}</span>
        <span className="cdk-prow__texto">
          <span ref={nomeDaLinha} className="cdk-prow__nome">
            {nome}
          </span>
          {segunda ? <span className="cdk-prow__segunda">{segunda}</span> : null}
        </span>
        {preco ? <span className="cdk-prow__preco">{preco}</span> : null}
        {venda ? <span className="cdk-prow__venda">{venda}</span> : null}
        {acaoDaFoto ? <span className="cdk-prow__acaofoto">{acaoDaFoto}</span> : null}
        {acoes ? <span className="cdk-prow__acoes">{acoes}</span> : null}
      </div>
    </div>
  );
}
