import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSectionPortalTarget } from "../../../lib/section-portals";
import { popBox, popPlacement } from "../model/pop-place";

/*
 * MENU FLUTUANTE preso a um gatilho: abre embaixo dele (sem lugar, em cima),
 * fecha no Esc, no clique fora e quando um item e escolhido; setas andam
 * entre os itens; o foco vai para o item marcado (ou o primeiro).
 * O portal leva `data-ui-version="2"`: os tokens --ros-* moram nesse escopo
 * (fora dele o menu saia transparente).
 * Comentario sem acento (catraca de i18n).
 */
export function Popover({
  anchor,
  title,
  onClose,
  children,
}: {
  anchor: HTMLElement | null;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const portal = useSectionPortalTarget();
  const latest = useRef(onClose);
  latest.current = onClose;

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    setPlace(
      popPlacement(
        { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
        { width: menu.offsetWidth, height: menu.offsetHeight },
        popBox({ width: window.innerWidth, height: window.innerHeight }),
      ),
    );
    const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
  }, [anchor]);

  useEffect(() => {
    const close = (focusAnchor: boolean) => {
      latest.current();
      if (focusAnchor) anchor?.focus();
    };
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || anchor?.contains(target)) return;
      close(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
      if (!items.length) return;
      event.preventDefault();
      const index = items.indexOf(document.activeElement as HTMLElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor]);

  return createPortal(
    <div
      ref={ref}
      className={`cdp-pop${place ? " is-in" : ""}`}
      data-ui-version="2"
      data-ui-scope="portal"
      role="menu"
      aria-label={title}
      style={place ? { left: place.left, top: place.top } : { visibility: "hidden" }}
    >
      <h6 aria-hidden="true">{title}</h6>
      {children}
    </div>,
    portal ?? document.body,
  );
}
