/*
 * VOO DO ITEM (Movimento Brasa). Um ponto na cor da marca sai do centro de
 * `from`, sobe num arco e pousa no centro de `to` — e o que liga o toque no
 * produto ao total que vai rolar em seguida. WAAPI, finito, sem estado React;
 * o no e criado no <body> e removido no fim.
 *
 * Brasa v2 (TRANSITO, docs/movimento-brasa.md): o mesmo voo leva o dinheiro
 * pelo caminho real, e o sentido diz quem manda (conta -> maquininha quando o
 * MaWall envia; aparelho -> conta quando o dinheiro entra). Por isso o voo
 * aceita a classe de quem voa (`maq-fly` pinta o ponto no tom do cartao) e
 * nao carrega numero proprio: a duracao e o espelho de --ros-duration-fly
 * (`rosMotion.duration.fly`) e a curva e o token --ros-ease-standard lido no
 * ponto de partida, com o espelho em JS como fallback. Quem chama sem opcoes
 * (o Vender) voa exatamente como antes: `ros-fly`, 520 ms, a mesma curva.
 *
 * Nao voa quando a pessoa pediu menos movimento, quando a aba esta oculta ou
 * quando um dos dois retangulos nao esta na tela: o total continua rolando, e
 * so o percurso que some.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { rosMotion } from "../design-system/v2/motion-config";
import { readEasingToken } from "./flip";

export interface FlyToOptions {
  /** Classe do ponto que voa; o padrao e `ros-fly` (sell.css). */
  className?: string;
  /** Duracao em ms; o padrao e --ros-duration-fly. */
  durationMs?: number;
}

const FLY_CLASS = "ros-fly";
const FLY_EASE_TOKEN = "--ros-ease-standard";
const FLY_MS = Math.round(rosMotion.duration.fly * 1000);
const FLY_EASE_FALLBACK = `cubic-bezier(${rosMotion.ease.standard.join(", ")})`;

function center(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** Duracao pedida so vale quando e um tempo de verdade; senao, o token. */
function flyDuration(durationMs: number | undefined) {
  const valid = typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0;
  return valid ? durationMs : FLY_MS;
}

export function flyTo(
  from: HTMLElement | null,
  to: HTMLElement | null,
  options: FlyToOptions = {},
) {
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
  dot.className = options.className || FLY_CLASS;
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
  const frames: Keyframe[] = [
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
  ];
  const duration = flyDuration(options.durationMs);
  // Como o FLIP (ui/flip.ts): a curva do token primeiro; se o motor a recusa
  // (um linear() num Safari antigo), o voo sai com a curva do espelho JS.
  const token = readEasingToken(from, FLY_EASE_TOKEN, FLY_EASE_FALLBACK);
  const easings = token === FLY_EASE_FALLBACK ? [token] : [token, FLY_EASE_FALLBACK];
  let animation: Animation | null = null;
  for (const easing of easings) {
    try {
      animation = dot.animate(frames, { duration, easing, fill: "forwards" });
      break;
    } catch {
      // Curva recusada: tenta a proxima.
    }
  }
  if (!animation) {
    // Nenhuma curva serviu: o ponto nunca fica preso na tela.
    dot.remove();
    return;
  }
  const done = () => dot.remove();
  animation.onfinish = done;
  animation.oncancel = done;
}
