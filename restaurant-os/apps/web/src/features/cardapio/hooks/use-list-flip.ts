import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { readDurationToken, readEasingToken, type FlipTiming } from "../../../ui/flip";
import { useFlip } from "../../../ui/use-flip";

/*
 * FLIP DAS LISTAS do Cardapio novo, pelo utilitario da casa (`ui/use-flip`):
 * cada item leva `data-flip-id`; quando a assinatura da lista (`eventKey`:
 * ids na ordem, filtros) muda, quem ficou desliza do lugar antigo para o
 * novo em 520 ms (--ros-duration-fly; conceito 11, "Linha que muda de lugar:
 * FLIP de 520", e 4.7) na curva da mola da casa. `layoutKey` (modo de ver)
 * mede de novo sem animar.
 * Movimento reduzido ou aba escondida: nada anima (regra do utilitario).
 * MODO LEVE (`html[data-ros-power="lite"]`, o Mac Intel do dono): troca seca,
 * como no reduzido (conceito 11, coluna "Reduzido e modo leve"). O evento
 * entra no `layoutKey` e o `eventKey` repete o `layoutKey`, entao toda troca
 * so mede de novo: o utilitario nunca anima troca de layout. O atributo e
 * ouvido com a tela aberta (MutationObserver, como trilho/tons.ts): ligar o
 * leve corta o voo que estiver no ar, e desligar volta a animar ja na troca
 * seguinte.
 * Comentario sem acento (catraca de i18n).
 */

export const FLIP_ATTRIBUTE = "data-flip-id";

const POWER_ATTRIBUTE = "data-ros-power";
const FLY_FALLBACK_MS = 520;
const SPRING_FALLBACK_EASING = "cubic-bezier(0.34, 1.3, 0.64, 1)";
const STANDARD_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/** O modo leve esta ligado agora (o atributo na raiz do documento). */
function lerModoLeve(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute(POWER_ATTRIBUTE) === "lite";
}

/** Avisa quando o modo leve liga ou desliga com a tela aberta. */
function ouvirModoLeve(aoMudar: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver !== "function") return () => undefined;
  const observador = new MutationObserver(aoMudar);
  observador.observe(document.documentElement, { attributes: true, attributeFilter: [POWER_ATTRIBUTE] });
  return () => observador.disconnect();
}

/** Fora do navegador nao ha modo leve. */
function semModoLeve(): boolean {
  return false;
}

export function useListFlip(rootRef: RefObject<HTMLElement | null>, eventKey: string, layoutKey = "") {
  const leve = useSyncExternalStore(ouvirModoLeve, lerModoLeve, semModoLeve);
  const timing = useRef<FlipTiming>({
    duration: FLY_FALLBACK_MS,
    easing: SPRING_FALLBACK_EASING,
    fallbackEasing: STANDARD_EASING,
  });
  const tokensRoot = useRef<HTMLElement | null>(null);
  // Le os tokens uma vez por raiz, antes do FLIP deste mesmo commit.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || tokensRoot.current === root) return;
    tokensRoot.current = root;
    timing.current.duration = readDurationToken(root, "--ros-duration-fly", FLY_FALLBACK_MS);
    timing.current.easing = readEasingToken(root, "--ros-ease-spring", SPRING_FALLBACK_EASING);
  });
  // No leve as duas chaves sao a mesma: muda o layout, nunca so o evento.
  const seco = `${layoutKey}|${eventKey}`;
  useFlip(rootRef, {
    attribute: FLIP_ATTRIBUTE,
    eventKey: leve ? seco : eventKey,
    layoutKey: leve ? seco : layoutKey,
    timing: timing.current,
  });
}
