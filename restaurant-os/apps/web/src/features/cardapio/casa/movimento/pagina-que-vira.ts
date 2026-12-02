import { useEffect, useRef, type RefObject } from "react";
import { rosMotion } from "../../../../design-system/v2/motion-config";
import { readDurationToken, readEasingToken } from "../../../../ui/flip";
import { replayPageIcon } from "../../../shell/page-icon-replay";
import { semMovimento, voar } from "./voo";

/*
 * A PAGINA QUE VIRA (conceito 11, cena 1, a assinatura do modulo): o gesto do
 * icone do Cardapio (o livro que dobra a pagina) vira o gesto da tela.
 *   Entrar: o palco do produto vem de `scaleX(.94) rotate(-1.5deg)` e
 *     opacidade .82, com o pivo na borda esquerda (a lombada, junto ao
 *     trilho), ate `none`, em 360 ms na curva de entrar; a placa do titulo
 *     toca a dobra junto (`replayPageIcon`) e a miniatura voa ate a foto.
 *   "Proximo" e "Anterior": o que sai faz `scaleX(.97)` com opacidade, em
 *     140; o que entra, a dobra.
 *   Sair: a dobra ao contrario, em 140.
 * Toca so quando a chave muda (abrir, "Proximo"): nada anima ao montar. No
 * modo leve e no reduzido, so um esmaecer de 140, sem dobra, sem voo e com o
 * icone parado. O teto da cena: tres elementos com transform (a dobra, o voo
 * e o icone).
 * Duracoes e curvas pelos tokens (--ros-duration-context, -fast;
 * --ros-ease-enter, -exit), com o espelho JS como reserva.
 * Comentario sem acento (catraca de i18n).
 */

const ENTRAR_RESERVA = `cubic-bezier(${rosMotion.ease.enter.join(", ")})`;
const SAIR_RESERVA = `cubic-bezier(${rosMotion.ease.exit.join(", ")})`;
const PIVO = "left center";

type Quadros = Keyframe[];

/** Anima com a curva do token; se o motor recusar a curva, com a reserva do espelho JS. */
function animar(elemento: HTMLElement, quadros: Quadros, duracao: number, curva: string, reserva: string): Animation | null {
  if (typeof elemento.animate !== "function") return null;
  for (const easing of curva === reserva ? [curva] : [curva, reserva]) {
    try {
      return elemento.animate(quadros, { duration: duracao, easing });
    } catch {
      /* Curva recusada (um linear() num motor antigo): tenta a reserva. */
    }
  }
  return null;
}

function duracaoDe(elemento: HTMLElement, token: string, reserva: number): number {
  return readDurationToken(elemento, token, Math.round(reserva * 1000));
}

/** A dobra de entrada (ou o esmaecer, sem movimento). */
export function virarParaEntrar(pagina: HTMLElement, miniatura: HTMLElement | null = null, destinoDoVoo: HTMLElement | null = null): void {
  if (semMovimento()) {
    animar(pagina, [{ opacity: 0.82 }, { opacity: 1 }], duracaoDe(pagina, "--ros-duration-fast", rosMotion.duration.fast), SAIR_RESERVA, SAIR_RESERVA);
    return;
  }
  animar(
    pagina,
    [
      { transform: "scaleX(0.94) rotate(-1.5deg)", opacity: 0.82, transformOrigin: PIVO },
      { transform: "none", opacity: 1, transformOrigin: PIVO },
    ],
    duracaoDe(pagina, "--ros-duration-context", rosMotion.duration.context),
    readEasingToken(pagina, "--ros-ease-enter", ENTRAR_RESERVA),
    ENTRAR_RESERVA,
  );
  if (miniatura && destinoDoVoo) voar(miniatura, destinoDoVoo);
  replayPageIcon();
}

/**
 * A saida: "proximo" (a pagina que sai encolhe um pouco e esmaece) ou
 * "fechar" (a dobra ao contrario). Resolve quando acaba, para quem navega
 * depois; sem movimento resolve na hora.
 */
export function virarParaSair(pagina: HTMLElement | null, jeito: "proximo" | "fechar"): Promise<void> {
  if (!pagina || semMovimento()) return Promise.resolve();
  const quadros: Quadros =
    jeito === "proximo"
      ? [
          { transform: "none", opacity: 1, transformOrigin: PIVO },
          { transform: "scaleX(0.97)", opacity: 0.6, transformOrigin: PIVO },
        ]
      : [
          { transform: "none", opacity: 1, transformOrigin: PIVO },
          { transform: "scaleX(0.94) rotate(-1.5deg)", opacity: 0.82, transformOrigin: PIVO },
        ];
  const animacao = animar(
    pagina,
    quadros,
    duracaoDe(pagina, "--ros-duration-fast", rosMotion.duration.fast),
    readEasingToken(pagina, "--ros-ease-exit", SAIR_RESERVA),
    SAIR_RESERVA,
  );
  if (!animacao) return Promise.resolve();
  return animacao.finished.then(
    () => undefined,
    () => undefined,
  );
}

export type OpcoesDaPaginaQueVira = {
  /**
   * Vira tambem na primeira montagem. A pagina do produto monta quando abre:
   * quem abriu por um gesto (a chegada tem `veioDe`) vira; quem chegou pelo
   * endereco (recarregar, voltar do navegador) nao anima.
   */
  aoMontar?: boolean;
  /** A foto da linha de onde a pagina abriu (`chegada.miniatura`) e a foto grande que a recebe: a miniatura voa. */
  voo?: { miniatura: HTMLElement | null; destino: () => HTMLElement | null };
};

/**
 * A pagina vira quando a chave muda (o produto aberto, o "Proximo"). Sem
 * `aoMontar`, a primeira montagem nao anima (silencio da conceito 11).
 */
export function usePaginaQueVira(ref: RefObject<HTMLElement | null>, chave: string | null, opcoes: OpcoesDaPaginaQueVira = {}): void {
  const anterior = useRef<string | null | undefined>(opcoes.aoMontar ? undefined : chave);
  const opcoesAgora = useRef(opcoes);
  opcoesAgora.current = opcoes;
  useEffect(() => {
    if (anterior.current === chave) return;
    anterior.current = chave;
    const pagina = ref.current;
    if (!chave || !pagina) return;
    const voo = opcoesAgora.current.voo;
    virarParaEntrar(pagina, voo?.miniatura ?? null, voo ? voo.destino() : null);
  }, [ref, chave]);
}
