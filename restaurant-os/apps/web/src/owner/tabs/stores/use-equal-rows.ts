/**
 * CABECA E CANAIS IGUAIS ENTRE OS CARTOES, sem esticar cartao nenhum.
 *
 * Os cartoes nao sao mais "irmaos iguais" inteiros: o motivo da pausa e
 * conteudo a mais e so aumenta o cartao que o tem. O que precisa ser igual em
 * todos e a cabeca (logo, nome, linha, botao) e os blocos de canal. Como cada
 * cartao e uma grade propria, o CSS sozinho nao alinha linhas entre cartoes:
 * aqui se mede a altura natural de cada cabeca e de cada canal (com o piso
 * zerado) e o maior vira o piso de todos (`--ow-st-head-h`, `--ow-st-ch-h`).
 *
 * Remede quando a lista muda de tamanho (largura nova, texto que chegou,
 * fonte que carregou). Medir e repor o piso no mesmo quadro nao muda o
 * tamanho final, entao o observador nao entra em laco.
 */
import { useLayoutEffect, type RefObject } from "react";

const HEAD = "--ow-st-head-h";
const CHANNEL = "--ow-st-ch-h";

export function useEqualRows(list: RefObject<HTMLElement | null>, version: unknown) {
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      element.style.setProperty(HEAD, "0px");
      element.style.setProperty(CHANNEL, "0px");
      const tallest = (selector: string) =>
        [...element.querySelectorAll<HTMLElement>(selector)].reduce(
          // `offsetHeight` ignora o `transform` da entrada e do toque.
          (max, item) => Math.max(max, item.offsetHeight),
          0,
        );
      const head = tallest(".ow-st-head");
      const channel = tallest(".ow-st-ch");
      element.style.setProperty(HEAD, `${head}px`);
      element.style.setProperty(CHANNEL, `${channel}px`);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, version]);
}
