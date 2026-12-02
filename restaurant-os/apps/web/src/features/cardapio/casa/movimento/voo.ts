import { flyTo } from "../../../../ui/fly-to";
import "./movimento.css";

/*
 * O VOO (conceito 11, cenas 1 e 3): a miniatura que voa ate a foto do produto
 * e a foto que voa ate o cartao do celular. E o `flyTo` da casa (ui/fly-to.ts,
 * 520 ms pelo espelho de --ros-duration-fly, a curva pelo token) com a classe
 * propria `cdk-fly`: o prefixo do dono (o conceito chamou de cdm-fly).
 *
 * O ponto nasce no <body>, fora da casca, onde os tokens da casa nao valem: o
 * voo marca o ponto como portal (`data-ui-version="2"` liga os tokens e o
 * escuro; `data-ui-scope="portal"` impede a regra das raizes de pintar). Sem
 * isso o ponto voaria sem cor nenhuma.
 *
 * Nao voa com movimento reduzido nem no modo leve (o Mac Intel do dono).
 * Comentario sem acento (catraca de i18n).
 */

export const CLASSE_DO_VOO = "cdk-fly";

/** Sem movimento: o modo leve (Mac Intel do dono) ou o pedido de menos movimento. */
export function semMovimento(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return true;
  if (document.documentElement.getAttribute("data-ros-power") === "lite") return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** O ponto que o `flyTo` acabou de por no <body> vira portal (tokens e tema). */
function marcarComoPortal(documento: Document): void {
  const ponto = documento.body.lastElementChild;
  if (!(ponto instanceof HTMLElement) || !ponto.classList.contains(CLASSE_DO_VOO)) return;
  if (ponto.hasAttribute("data-ui-version")) return;
  ponto.setAttribute("data-ui-version", "2");
  ponto.setAttribute("data-ui-scope", "portal");
}

/** Voa de um elemento ate o outro; sem movimento ou sem um dos dois, nada acontece. */
export function voar(de: HTMLElement | null, para: HTMLElement | null): void {
  if (semMovimento() || !de || !para) return;
  flyTo(de, para, { className: CLASSE_DO_VOO });
  marcarComoPortal(de.ownerDocument);
}
