/**
 * TELA DE ABA, sempre montada.
 *
 *   <Screen active={aba === "agora"} label={t("agora")}><Agora /></Screen>
 *   <Screen active={aba === "cardapio"} label={t("cardapio")}><Cardapio /></Screen>
 *
 * - Inativa: `hidden` + `inert` (fora da tela, do foco e do leitor de tela),
 *   mas a arvore continua montada: voltar a aba nao refaz nada.
 * - Cada tela tem o PROPRIO rolador (`.dn-scroll`) e a rolagem volta onde
 *   estava (guardada enquanto rola; o `display: none` do iOS zera a dele).
 * - Movimento: so a PRIMEIRA ativacao de uma tela que nasceu inativa tem um
 *   esmaecer de 120 ms; as seguintes nao animam nada.
 */
import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { cx } from "./layers";
import { EASE_OUT, play } from "./motion";

export type ScreenProps = {
  active: boolean;
  children: ReactNode;
  /** Nome da regiao para o leitor de tela. */
  label?: string;
  id?: string;
  className?: string;
  /** O rolador da tela (para quem precisa rolar ao topo, por exemplo). */
  scrollerRef?: Ref<HTMLDivElement>;
};

export function Screen({ active, children, label, id, className, scrollerRef }: ScreenProps) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const memory = useRef({ top: 0, seen: active, wasActive: active });

  // A rolagem e guardada ENQUANTO rola: quando a tela some, o navegador ja
  // pode ter zerado a dela.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const save = () => {
      if (memory.current.wasActive) memory.current.top = element.scrollTop;
    };
    element.addEventListener("scroll", save, { passive: true });
    return () => element.removeEventListener("scroll", save);
  }, []);

  useLayoutEffect(() => {
    const state = memory.current;
    const element = scroller.current;
    if (active === state.wasActive) return;
    state.wasActive = active;
    if (!active || !element) return;
    if (element.scrollTop !== state.top) element.scrollTop = state.top;
    if (!state.seen) {
      state.seen = true;
      play(element, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: EASE_OUT }, "opacity");
    }
  }, [active]);

  const setScroller = (element: HTMLDivElement | null) => {
    scroller.current = element;
    if (typeof scrollerRef === "function") scrollerRef(element);
    else if (scrollerRef) (scrollerRef as { current: HTMLDivElement | null }).current = element;
  };

  return (
    <section
      id={id}
      className={cx("dn-screen", className)}
      aria-label={label}
      hidden={!active}
      inert={!active}
      data-active={active ? "" : undefined}
    >
      <div ref={setScroller} className="dn-scroll dn-screen__scroll">
        {children}
      </div>
    </section>
  );
}
