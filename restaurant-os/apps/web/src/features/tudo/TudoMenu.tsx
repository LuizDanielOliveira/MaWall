import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSectionPortalTarget } from "../../lib/section-portals";

/*
 * MENU ANCORADO (o "..." de cada pedido do motoboy e o menu da loja online).
 *
 * Fixo na janela, medido a partir do botao: o painel lateral nao rola e
 * cortaria um menu absoluto. Abre para baixo e vira para cima quando falta
 * espaco. Teclado: setas andam, Home/End vao aos extremos, Esc fecha e devolve
 * o foco ao botao, Tab fecha. Clique fora fecha.
 */

export type TudoMenuItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  tone?: "danger";
  disabled?: boolean;
  onSelect: () => void;
};

export function TudoMenu({
  anchor,
  label,
  hint,
  items,
  align = "end",
  onClose,
}: {
  anchor: HTMLElement;
  label: string;
  hint?: string;
  items: readonly TudoMenuItem[];
  align?: "start" | "end";
  onClose: () => void;
}) {
  const portal = useSectionPortalTarget();
  const ref = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const rect = anchor.getBoundingClientRect();
    const height = menu.offsetHeight;
    const width = menu.offsetWidth;
    const below = rect.bottom + 6;
    const top =
      below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
    const rawLeft = align === "end" ? rect.right - width : rect.left;
    const left = Math.min(Math.max(8, rawLeft), window.innerWidth - width - 8);
    setPlace({ top, left });
    const first = menu.querySelector<HTMLButtonElement>("button:not([disabled])");
    first?.focus({ preventScroll: true });
  }, [align, anchor]);

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (ref.current?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    const onScroll = () => onClose();
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [anchor, onClose]);

  const close = (restore: boolean) => {
    onClose();
    if (restore) anchor.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      ref.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [],
    );
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      close(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      buttons[(index + 1) % buttons.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      buttons[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };

  return createPortal(
    <div
      ref={ref}
      className="tudo-menu"
      role="menu"
      aria-label={label}
      data-ui-version="2"
      data-ui-scope="portal"
      data-placed={place ? "" : undefined}
      style={place ? { top: place.top, left: place.left } : { top: -9999, left: -9999 }}
      onKeyDown={onKeyDown}
    >
      {hint ? <p className="tudo-menu-hint">{hint}</p> : null}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className="tudo-menu-item"
          data-tone={item.tone}
          disabled={item.disabled}
          onClick={() => {
            // O foco volta ao botao que abriu o menu ANTES da acao: a folha
            // que ela abre guarda esse botao para devolver o foco ao fechar.
            close(true);
            item.onSelect();
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>,
    portal ?? document.body,
  );
}
