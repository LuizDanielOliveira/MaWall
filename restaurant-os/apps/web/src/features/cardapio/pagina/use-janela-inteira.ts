import { useLayoutEffect, type RefObject } from "react";
import { publishGutterCompensation } from "../../../lib/scrollbar-gutter";

/*
 * A TELA OCUPA A JANELA: quem rola e a propria tela, entao a calha que a casca
 * reserva no `html` para a barra de rolagem da pagina vira uma faixa vazia na
 * direita. Enquanto a tela esta montada dentro do painel:
 *   - a calha do `html` sai (atributo `data-cpg-page`, regra em
 *     `cardapio-pagina.css`), e a barra de rolagem da tela fica na beira;
 *   - a largura dela e medida antes e publicada (`--ros-gutter-comp`), e os
 *     botoes da barra de cima nao pulam;
 *   - a largura da barra de rolagem da tela vai para `--cpg-sb`, e a borda
 *     direita do conteudo bate com a dos botoes da barra de cima;
 *   - a altura da faixa de busca vai para `--cpg-top-h`: e nela que o titulo
 *     da categoria para ao rolar.
 * Mesmo caminho de Entregas (`RoutesDeliveries`). Fora do painel nada muda,
 * e abaixo de 768 px tambem nao: ali o painel deixa a pagina rolar por fora e
 * a calha continua sendo dela.
 * Comentario sem acento (catraca de i18n).
 */
const OWN_SCROLL = "(min-width: 768px)";

export function useJanelaInteira(rootRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el?.closest(".app-content") || typeof window.matchMedia !== "function") return;
    const html = document.documentElement;
    const media = window.matchMedia(OWN_SCROLL);
    let release: (() => void) | null = null;

    const hold = () => {
      const restore = publishGutterCompensation(html);
      html.dataset.cpgPage = "";
      const top = el.querySelector<HTMLElement>(".cpg-top");
      const sync = () => {
        el.style.setProperty("--cpg-sb", `${el.offsetWidth - el.clientWidth}px`);
        if (top) el.style.setProperty("--cpg-top-h", `${Math.round(top.getBoundingClientRect().height)}px`);
      };
      sync();
      const observer = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
      observer?.observe(el);
      if (top) observer?.observe(top);
      return () => {
        observer?.disconnect();
        el.style.removeProperty("--cpg-sb");
        el.style.removeProperty("--cpg-top-h");
        delete html.dataset.cpgPage;
        restore();
      };
    };
    const apply = () => {
      release?.();
      release = media.matches ? hold() : null;
    };
    apply();
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
      release?.();
    };
  }, [rootRef]);
}
