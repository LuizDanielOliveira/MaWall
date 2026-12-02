import { forwardRef, useEffect, useRef, type ReactNode } from "react";
import "./pecas.css";

/*
 * O EDITOR DA CASA (conceito 4.3): a pagina longa que cobre o palco inteiro
 * (o produto aberto, a ordem dos produtos, a conexao), sem veu nem gaveta.
 *   A cabeca de pagina (a `CabecaDaCasa`, a `.cdk-ahead` do kit) fica FORA do
 *   cartao, na 1a fileira da section, como a cabeca de um destino: o h2 da
 *   pagina fica no mesmo x e y do h2 do destino (regua unica 4.7).
 *   Embaixo, o cartao (`cdk-editor__cartao`, raio 16): a lateral de 392
 *   (respiro 12 em cima e embaixo, 16 dos lados: a foto e as partes) e os
 *   blocos (respiro 16; campos em 1 ou 2 colunas, vao 16), uma rolagem so; o
 *   rodape de 68.
 *   Com o editor abaixo de 1000 (a 1366): uma coluna so, a lateral vira a
 *   faixa que sobe com a rolagem, em cima dos blocos.
 * Cada bloco (`BlocoDaCasa`) tem a cabeca de 52 que gruda (o olho R 12/700 em
 * caixa alta e a pergunta K, Space Grotesk 16/700) e avisa quando fica a
 * vista (a parte a vista em "Partes deste produto" e o objeto da coluna).
 * O editor recebe o `ref` da pagina: e ela que vira (`usePaginaQueVira`). A
 * section continua a mesma (o `ref`, o container `cdk-editor` e o que os
 * testes observam); so o cartao passou para o filho.
 * Comentario sem acento (catraca de i18n).
 */

export type EditorDaCasaProps = {
  /** O id do titulo da cabeca (o editor e nomeado por ele). */
  id: string;
  /** A cabeca de pagina (a `CabecaDaCasa`): vai antes do cartao, fora dele. */
  cabeca: ReactNode;
  lateral?: ReactNode;
  blocos: ReactNode;
  rodape?: ReactNode;
  /** O produto da pagina (`data-produto`, para os colchetes e a bancada). */
  produto?: string;
  /** O destino da pagina (`data-casa-area`). */
  area?: string;
};

export const EditorDaCasa = forwardRef<HTMLElement, EditorDaCasaProps>(function EditorDaCasa({ id, cabeca, lateral, blocos, rodape, produto, area }, ref) {
  return (
    <section ref={ref} className="cdk-editor" aria-labelledby={id} data-produto={produto} data-casa-area={area}>
      {cabeca}
      <div className="cdk-editor__cartao">
        <div className={lateral ? "cdk-editor__miolo" : "cdk-editor__miolo cdk-editor__miolo--so-blocos"}>
          {lateral ? <div className="cdk-editor__lateral">{lateral}</div> : null}
          <div className="cdk-editor__blocos">{blocos}</div>
        </div>
        {rodape}
      </div>
    </section>
  );
});

export type BlocoDaCasaProps = {
  /** O id da pergunta (o bloco e nomeado por ela) e a ancora de "Partes deste produto". */
  id: string;
  /** "NOME E PRECO" (ja traduzido). */
  olho: string;
  /** "O que o cliente le e paga?" (ja traduzido). */
  pergunta: string;
  /** O bloco cruzou a linha de cima da rolagem (ficou a vista). */
  aoFicarAVista?: () => void;
  /** O id do bloco (`data-bloco`: nome, complementos, preparo, canais, custo). */
  bloco?: string;
  children: ReactNode;
};

/** O primeiro ancestral que rola na vertical (a coluna dos blocos). */
function roladorDe(elemento: HTMLElement): HTMLElement | null {
  const janela = elemento.ownerDocument.defaultView;
  for (let pai = elemento.parentElement; pai; pai = pai.parentElement) {
    const rola = janela?.getComputedStyle(pai).overflowY ?? "";
    if (rola === "auto" || rola === "scroll") return pai;
  }
  return null;
}

export function BlocoDaCasa({ id, olho, pergunta, aoFicarAVista, bloco, children }: BlocoDaCasaProps) {
  const secao = useRef<HTMLElement | null>(null);
  const avisar = useRef(aoFicarAVista);
  avisar.current = aoFicarAVista;
  const avisa = Boolean(aoFicarAVista);
  useEffect(() => {
    const alvo = secao.current;
    if (!alvo || !avisa || typeof IntersectionObserver === "undefined") return;
    /* A linha fica a um terco da rolagem: o bloco que a cruza e o que a pessoa le. */
    const observador = new IntersectionObserver(
      ([entrada]) => {
        if (entrada?.isIntersecting) avisar.current?.();
      },
      { root: roladorDe(alvo), rootMargin: "-30% 0px -70% 0px", threshold: 0 },
    );
    observador.observe(alvo);
    return () => observador.disconnect();
  }, [avisa]);
  return (
    /* Bloco e formulario: cada um tem a altura do que pergunta. A regua de
       simetria nao compara um bloco com outro; o que esta dentro continua conferido. */
    <section ref={secao} className="cdk-bloco" aria-labelledby={id} data-bloco={bloco} data-simetria="propria">
      <header className="cdk-bloco__cabeca">
        <span className="cdk-bloco__olho">{olho}</span>
        <h3 className="cdk-bloco__pergunta" id={id}>
          {pergunta}
        </h3>
      </header>
      <div className="cdk-bloco__corpo">{children}</div>
    </section>
  );
}
