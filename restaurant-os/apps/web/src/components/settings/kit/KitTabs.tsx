import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

/*
 * AS ABAS DA GAVETA, COM A PELE DO DESIGN SYSTEM (`ds-tabs`/`ds-tab`).
 *
 * Sairam de `storefront/PanelTabs.tsx` (que agora so repassa esta) sem mudar
 * o desenho: `className` e a pele de quem usa (`sfx-tabs` na Loja publica,
 * `skit-tabs` no kit). Por que nao o `Tabs` de `ui/components`: quando um
 * segundo chunk preguicoso importa aquele modulo, o Rolldown o leva para o
 * corpo compartilhado que toda rota baixa — e a rota de Entregas mora no
 * teto de 400 KiB. Contrato de teclado do `Tabs` (indice movel, setas,
 * Home/End), mais as setas verticais (no celular a faixa empilha) e um nome
 * para o grupo, que o leitor de tela anuncia ao entrar.
 */
export type KitTabItem = {
  id: string;
  tabId: string;
  controls: string;
  label: ReactNode;
};

const NEXT = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS = new Set(["ArrowLeft", "ArrowUp"]);

export function KitTabs({
  tabs,
  active,
  label,
  onChange,
  className = "skit-tabs",
}: {
  tabs: KitTabItem[];
  active: string;
  /** Nome do grupo de abas ("Partes de Marca e capa"). */
  label: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastActive = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const prev = lastActive.current;
    const next = refs.current[tabs.findIndex(t => t.id === active)] ?? null;
    lastActive.current = next;
    if (!prev?.isConnected || !next || prev === next || document.hidden ||
        document.documentElement.dataset.rosPower === "lite" ||
        !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ||
        typeof KeyframeEffect === "undefined" || !("pseudoElement" in KeyframeEffect.prototype)) return;

    const a = prev.getBoundingClientRect();
    const b = next.getBoundingClientRect();
    const line = getComputedStyle(next, "::after");
    const inset = parseFloat(line.left) + parseFloat(line.right);
    if (!(Math.min(a.width, b.width) > inset) || Math.abs(a.top - b.top) > 3) return;
    const dx = a.left - b.left + (a.width - b.width) / 2;
    const scale = (a.width - inset) / (b.width - inset);
    const slide = next.animate([
      { transform: "translateX(" + dx + "px) scaleX(" + scale + ")" },
      { transform: "none" },
    ], { pseudoElement: "::after", duration: 220, easing: "cubic-bezier(.2,0,0,1)" });
    return () => slide.cancel();
  }, [active]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : NEXT.has(event.key)
            ? (index + 1) % tabs.length
            : PREVIOUS.has(event.key)
              ? (index - 1 + tabs.length) % tabs.length
              : null;
    if (next === null) return;
    event.preventDefault();
    const tab = tabs[next];
    if (!tab) return;
    onChange(tab.id);
    refs.current[next]?.focus();
  }
  return (
    <div className={`ds-tabs ${className}`} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          ref={(element) => {
            refs.current[index] = element;
          }}
          type="button"
          role="tab"
          id={tab.tabId}
          aria-controls={tab.controls}
          aria-selected={tab.id === active}
          tabIndex={tab.id === active ? 0 : -1}
          className={tab.id === active ? "ds-tab is-active" : "ds-tab"}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          <span>{tab.label}</span>
        </button>
      ))}
    </div>
  );
}
