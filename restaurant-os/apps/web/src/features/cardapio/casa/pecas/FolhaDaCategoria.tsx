import { useEffect, useRef, type ReactNode } from "react";
import "./pecas.css";

/*
 * A FOLHA DA CATEGORIA (conceito 4.2, a lista em folha com fio que o dono
 * pediu em 19/11): uma folha por categoria, na superficie, raio 16, borda de 1
 * e vao de 16 entre folhas; dentro, as linhas nao tem caixa, um fio de 1 px
 * separa uma da outra. A cabeca tem 52 (72 com o texto da categoria para o
 * cliente) e gruda no topo da lista: a posicao na loja em mono 12 apagado
 * ("01", o que o cliente ve), o nome em Space Grotesk 17/600, a contagem em
 * mono 12, as pilulas e as acoes a direita.
 *
 * Quando a cabeca gruda, a folha avisa (`aoGrudar`) para o celular seguir a
 * categoria. A conta e de um `IntersectionObserver` na propria folha, medida
 * no rolador da lista (o primeiro ancestral que rola): a folha que cruza a
 * linha de cima do rolador e a que tem a cabeca grudada. Nunca a cada quadro.
 * Comentario sem acento (catraca de i18n).
 */

export type FolhaDaCategoriaProps = {
  /** O id do nome (a folha e nomeada por ele). */
  id: string;
  /** "01" (a posicao que o cliente ve). */
  posicao: string;
  nome: ReactNode;
  /** "12 produtos" (ja traduzido). */
  contagem: string;
  pilulas?: ReactNode;
  acoes?: ReactNode;
  /** O texto da categoria para o cliente, quando ha. */
  texto?: string | null;
  aoGrudar?: (grudou: boolean) => void;
  /** O id da categoria (`data-categoria`). */
  categoria?: string;
  children: ReactNode;
};

/** O primeiro ancestral que rola na vertical (o rolador da lista); sem ele, a janela. */
function roladorDe(elemento: HTMLElement): HTMLElement | null {
  const janela = elemento.ownerDocument.defaultView;
  for (let pai = elemento.parentElement; pai; pai = pai.parentElement) {
    const rola = janela?.getComputedStyle(pai).overflowY ?? "";
    if (rola === "auto" || rola === "scroll") return pai;
  }
  return null;
}

export function FolhaDaCategoria({ id, posicao, nome, contagem, pilulas, acoes, texto, aoGrudar, categoria, children }: FolhaDaCategoriaProps) {
  const folha = useRef<HTMLElement | null>(null);
  const grudar = useRef(aoGrudar);
  grudar.current = aoGrudar;
  const avisa = Boolean(aoGrudar);
  useEffect(() => {
    const alvo = folha.current;
    if (!alvo || !avisa || typeof IntersectionObserver === "undefined") return;
    let grudada: boolean | null = null;
    const observador = new IntersectionObserver(
      ([entrada]) => {
        if (!entrada) return;
        const agora = entrada.isIntersecting;
        if (agora === grudada) return;
        grudada = agora;
        grudar.current?.(agora);
      },
      { root: roladorDe(alvo), rootMargin: "0px 0px -100% 0px", threshold: 0 },
    );
    observador.observe(alvo);
    return () => observador.disconnect();
  }, [avisa]);
  return (
    <section ref={folha} className={texto ? "cdk-folha cdk-folha--texto" : "cdk-folha"} aria-labelledby={id} data-categoria={categoria}>
      <header className="cdk-folha__head">
        <div className="cdk-folha__linha">
          <span className="cdk-folha__pos">{posicao}</span>
          <h3 id={id} className="cdk-folha__nome">
            {nome}
          </h3>
          <span className="cdk-folha__conta">{contagem}</span>
          {pilulas ? <span className="cdk-folha__pilulas">{pilulas}</span> : null}
          {acoes ? <span className="cdk-folha__acoes">{acoes}</span> : null}
        </div>
        {texto ? <p className="cdk-folha__texto">{texto}</p> : null}
      </header>
      <div className="cdk-folha__corpo">{children}</div>
    </section>
  );
}
