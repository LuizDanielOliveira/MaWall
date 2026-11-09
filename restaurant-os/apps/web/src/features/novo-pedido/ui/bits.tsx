import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useNp } from "../np-context";
import { useBox } from "../hooks/use-box";
import { streetCandidates } from "../model/entrega";

/*
 * Pecas pequenas do modal. Comentario sem acento (catraca de i18n).
 */

/**
 * Dinheiro que muda sem mentir no meio (B8): cada digito que muda troca com
 * um fade (a chave do digito e o proprio caractere); nunca passa por valores
 * intermediarios como um contador que rola. O texto inteiro fica para o
 * leitor de tela; as colunas sao decoracao.
 */
export function Money({ text, className }: { text: string; className?: string }) {
  const chars = [...text];
  const size = chars.length;
  return (
    <span className={className ? `np-money ${className}` : "np-money"}>
      <span className="np-sr">{text}</span>
      {chars.map((ch, index) =>
        /\d/.test(ch) ? (
          <span key={`d${size - index}`} className="np-dg" aria-hidden="true">
            <span key={ch} className="np-dg-x">
              {ch}
            </span>
          </span>
        ) : (
          <span key={`c${size - index}${ch}`} aria-hidden="true">
            {ch}
          </span>
        ),
      )}
    </span>
  );
}

export function Pager({
  page,
  pages,
  label,
  prevLabel,
  nextLabel,
  onPage,
  dots = true,
  extra,
}: {
  page: number;
  pages: number;
  label: string;
  prevLabel: string;
  nextLabel: string;
  onPage: (page: number) => void;
  dots?: boolean;
  extra?: string;
}) {
  if (pages <= 1) return <div className="np-pager" aria-hidden="true" />;
  return (
    <div className="np-pager">
      <button
        type="button"
        className="np-icon-btn"
        aria-label={prevLabel}
        aria-disabled={page <= 0 ? "true" : undefined}
        onClick={() => page > 0 && onPage(page - 1)}
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <span className="np-pager-lbl" aria-live="polite">
        {label}
      </span>
      <button
        type="button"
        className="np-icon-btn"
        aria-label={nextLabel}
        aria-disabled={page >= pages - 1 ? "true" : undefined}
        onClick={() => page < pages - 1 && onPage(page + 1)}
      >
        <ChevronRight size={20} aria-hidden="true" />
      </button>
      {dots && pages <= 8 ? (
        <span className="np-dots" aria-hidden="true">
          {Array.from({ length: pages }, (_, index) => (
            <i key={index} data-on={index === page ? "" : undefined} />
          ))}
        </span>
      ) : null}
      {extra ? (
        <span className="np-kbd" aria-hidden="true">
          {extra}
        </span>
      ) : null}
    </div>
  );
}

/** Camada flutuante ancorada no gatilho; o foco entra e o Esc devolve. */
export function PopFrame({ label, children, focusKey, className }: { label: string; children: ReactNode; focusKey: string; className?: string }) {
  const np = useNp();
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const anchor = np.ui.popAnchor;
    if (!element) return;
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      let left = r.right - width;
      if (left < 8) left = Math.min(r.left, window.innerWidth - width - 8);
      let top = r.bottom + 6;
      if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
      element.style.left = `${Math.max(8, left)}px`;
      element.style.top = `${top}px`;
    }
  });
  useLayoutEffect(() => {
    const target = ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("button");
    target?.focus({ preventScroll: true });
  }, [focusKey]);
  useLayoutEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (ref.current?.contains(target) || np.ui.popAnchor?.contains(target)) return;
      np.setUi({ pop: null, popAnchor: null });
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [np]);
  return (
    <div className={`np-pop${className ? ` ${className}` : ""}`} role="menu" aria-label={label} ref={ref}>
      {children}
    </div>
  );
}

/**
 * A rua que cabe numa linha sem cortar palavra (R5): a forma inteira, depois
 * o tipo abreviado (R., Av., Estr.), depois sem palavras do meio. O numero
 * (`tail`) nunca sai. O nome inteiro fica no `title`.
 */
export function FitStreet({ street, tail }: { street: string; tail: string }) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const streetRef = useRef<HTMLSpanElement | null>(null);
  const box = useBox(hostRef);
  const [pick, setPick] = useState(street);
  const [wrap, setWrap] = useState(false);
  useLayoutEffect(() => {
    const host = hostRef.current;
    const element = streetRef.current;
    if (!host || !element || !box.w) return;
    const options = streetCandidates(street);
    host.removeAttribute("data-wrap");
    let chosen: string | null = null;
    for (const option of options) {
      element.textContent = option;
      if (host.scrollWidth <= host.clientWidth + 0.5) {
        chosen = option;
        break;
      }
    }
    // Nem a forma mais curta cabe numa linha: a rua quebra em 2 linhas (por
    // palavras), na forma mais longa que ainda cabe nas duas com o numero.
    const nextWrap = chosen === null;
    if (nextWrap) {
      host.setAttribute("data-wrap", "");
      for (const option of options) {
        element.textContent = option;
        if (host.scrollHeight <= host.clientHeight + 0.5) {
          chosen = option;
          break;
        }
      }
      host.removeAttribute("data-wrap");
    }
    const nextPick = chosen ?? options[options.length - 1];
    element.textContent = pick;
    if (wrap) host.setAttribute("data-wrap", "");
    if (nextPick !== pick) setPick(nextPick);
    if (nextWrap !== wrap) setWrap(nextWrap);
  }, [street, tail, box.w, pick, wrap]);
  return (
    <span
      className="np-fit"
      ref={hostRef}
      data-wrap={wrap ? "" : undefined}
      title={pick !== street ? `${street}${tail}` : undefined}
    >
      <span ref={streetRef}>{pick}</span>
      {tail}
    </span>
  );
}
