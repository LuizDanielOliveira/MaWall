import { useId, useLayoutEffect, useRef } from "react";
import { Button } from "../../../../ui/components/Button";
import "./pecas.css";

/*
 * A PERGUNTA NO LUGAR (conceito 4.0 e 4.3): a confirmacao mora onde a acao
 * foi pedida (o rodape do produto, a foto, o selo do resumo), nunca numa
 * janela. Caixa com borda de 1 px forte, a pergunta, a consequencia quando ha,
 * e as duas escolhas: o foco nasce em "Manter" (a escolha que nao estraga
 * nada) e o Esc mantem. Generaliza a confirmacao em linha dos campos de antes
 * (`.cdf-confirm-inline`, que nao tinha borda nem foco em Manter).
 *
 * UM DOURADO POR VISTA (conceito 4.0, Cor): o fundo dourado e so do botao
 * lider da vista, e so muda de dono para uma tarefa local (a busca com texto,
 * a regua do lote). A pergunta nao e uma delas: o confirmar sem perigo e
 * tonal ("Sim, mudar", "Nos 3") e o lider continua o unico dourado, sem
 * recuar; com perigo, e o botao de perigo do sistema.
 *
 * O FOCO VOLTA quando a pergunta some (Manter, Esc ou Confirmar), nunca cai
 * no <body>: para `devolverA()` (o gatilho que nasce de novo no lugar dela,
 * como o "Remover" da foto ou o "Tirar do cardapio" do rodape) ou, sem ele,
 * para quem tinha o foco antes de ela abrir, se ainda estiver na tela. So
 * devolve se o foco estava nela: quem ja levou o foco para outro lugar fica.
 * Comentario sem acento (catraca de i18n).
 */

export type PerguntaNoLugarProps = {
  pergunta: string;
  consequencia?: string;
  manter: string;
  confirmar: string;
  /** A acao apaga ou tira do ar: o botao de confirmar e o de perigo. Sem isto, tonal (nunca o dourado). */
  perigo?: boolean;
  aoManter: () => void;
  aoConfirmar: () => void;
  /** O Esc (padrao: o mesmo que "Manter"). A pergunta de saida usa para ficar sem tentar de novo. */
  aoDesistir?: () => void;
  /** Confirmar em andamento: o botao fica ocupado (`aria-busy`), nunca desligado. */
  confirmando?: boolean;
  /**
   * Para onde o foco volta quando a pergunta some, lido depois que a tela ja
   * trocou (o gatilho que nasce de novo no lugar dela). Sem isto: quem tinha
   * o foco antes de ela abrir.
   */
  devolverA?: () => HTMLElement | null;
};

/** O foco esta na caixa que vai sumir, ou ja caiu no <body>. */
function focoNaCaixa(caixa: HTMLElement | null, documento: Document): boolean {
  const foco = documento.activeElement;
  return !foco || foco === documento.body || Boolean(caixa?.contains(foco));
}

export function PerguntaNoLugar({
  pergunta,
  consequencia,
  manter,
  confirmar,
  perigo = false,
  aoManter,
  aoConfirmar,
  aoDesistir,
  confirmando = false,
  devolverA,
}: PerguntaNoLugarProps) {
  const id = useId();
  const caixa = useRef<HTMLDivElement | null>(null);
  const devolver = useRef(devolverA);
  devolver.current = devolverA;
  /* Quem tinha o foco quando a pergunta abriu (guardado uma vez: a montagem
     dupla do modo estrito ja acha o foco em "Manter"). */
  const quemTinha = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const elemento = caixa.current;
    if (!elemento) return;
    const documento = elemento.ownerDocument;
    const anterior = documento.activeElement;
    if (!quemTinha.current && anterior instanceof HTMLElement && anterior !== documento.body && !elemento.contains(anterior)) quemTinha.current = anterior;
    elemento.querySelector<HTMLButtonElement>("[data-manter]")?.focus();
    return () => {
      /* Ainda na tela (a limpeza roda antes de a caixa sair): o foco estava nela? */
      if (!focoNaCaixa(elemento, documento)) return;
      /* Depois que a tela troca (o gatilho novo ja montou), o foco volta. A
         caixa que continua na tela (a montagem dupla do modo estrito) nao
         devolve nada. */
      queueMicrotask(() => {
        if (elemento.isConnected || !focoNaCaixa(elemento, documento)) return;
        const antes = quemTinha.current;
        const alvo = devolver.current?.() ?? (antes && antes.isConnected ? antes : null);
        if (alvo && alvo.isConnected) alvo.focus();
      });
    };
  }, []);
  return (
    <div
      ref={caixa}
      className={perigo ? "cdk-ask cdk-ask--perigo" : "cdk-ask"}
      role="group"
      aria-labelledby={`${id}-pergunta`}
      aria-describedby={consequencia ? `${id}-consequencia` : undefined}
      onKeyDown={(evento) => {
        if (evento.key !== "Escape") return;
        evento.preventDefault();
        evento.stopPropagation();
        (aoDesistir ?? aoManter)();
      }}
    >
      <p className="cdk-ask__pergunta" id={`${id}-pergunta`}>
        {pergunta}
      </p>
      {consequencia ? (
        <p className="cdk-ask__consequencia" id={`${id}-consequencia`}>
          {consequencia}
        </p>
      ) : null}
      <div className="cdk-ask__acoes">
        <Button variant="secondary" data-manter="" onClick={aoManter}>
          {manter}
        </Button>
        <Button variant={perigo ? "danger" : "secondary"} state={confirmando ? "loading" : "idle"} onClick={aoConfirmar}>
          {confirmar}
        </Button>
      </div>
    </div>
  );
}
