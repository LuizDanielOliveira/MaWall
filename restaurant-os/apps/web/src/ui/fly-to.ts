/*
 * VOO DO ITEM (Movimento Brasa). Um ponto na cor da marca sai do centro de
 * `from`, sobe num arco e pousa no centro de `to` — e o que liga o toque no
 * produto ao total que vai rolar em seguida. WAAPI, finito (520 ms), sem estado
 * React; o no e criado no <body> e removido no fim.
 *
 * Nao voa quando a pessoa pediu menos movimento, quando a aba esta oculta ou
 * quando um dos dois retangulos nao esta na tela: o total continua rolando, e
 * so o percurso que some.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

const FLY_MS = 520;

function center(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

export function flyTo(from: HTMLElement | null, to: HTMLElement | null) {
  if (!from || !to) return;
  const doc = from.ownerDocument;
  const view = doc.defaultView;
  if (!view || doc.hidden) return;
  if (view.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (a.width === 0 || a.height === 0 || b.width === 0 || b.height === 0) return;
  const start = center(a);
  const end = center(b);
  const dot = doc.createElement("span");
  dot.className = "ros-fly";
  dot.setAttribute("aria-hidden", "true");
  dot.style.left = `${start.x}px`;
  dot.style.top = `${start.y}px`;
  doc.body.appendChild(dot);
  if (typeof dot.animate !== "function") {
    dot.remove();
    return;
  }
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lift = Math.min(48, Math.abs(dy) * 0.35 + 16);
  const animation = dot.animate(
    [
      { transform: "translate(-50%, -50%) scale(1)", opacity: 1 },
      {
        transform: `translate(calc(-50% + ${dx * 0.5}px), calc(-50% + ${dy * 0.5 - lift}px)) scale(1.15)`,
        opacity: 1,
        offset: 0.5,
      },
      {
        transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.35)`,
        opacity: 0.15,
      },
    ],
    { duration: FLY_MS, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "forwards" },
  );
  const done = () => dot.remove();
  animation.onfinish = done;
  animation.oncancel = done;
}
