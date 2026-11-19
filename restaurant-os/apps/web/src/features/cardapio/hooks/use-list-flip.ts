import { useLayoutEffect, useRef, type RefObject } from "react";
import { readDurationToken, readEasingToken, type FlipTiming } from "../../../ui/flip";
import { useFlip } from "../../../ui/use-flip";

/*
 * FLIP DAS LISTAS do Cardapio novo, pelo utilitario da casa (`ui/use-flip`):
 * cada item leva `data-flip-id`; quando a assinatura da lista (`eventKey`:
 * ids na ordem, filtros) muda, quem ficou desliza do lugar antigo para o
 * novo com a mola da casa. `layoutKey` (modo de ver) mede de novo sem animar.
 * Movimento reduzido ou aba escondida: nada anima (regra do utilitario).
 * Comentario sem acento (catraca de i18n).
 */

export const FLIP_ATTRIBUTE = "data-flip-id";

const SPRING_FALLBACK_MS = 480;
const SPRING_FALLBACK_EASING = "cubic-bezier(0.34, 1.3, 0.64, 1)";
const STANDARD_EASING = "cubic-bezier(0.2, 0, 0, 1)";

export function useListFlip(rootRef: RefObject<HTMLElement | null>, eventKey: string, layoutKey = "") {
  const timing = useRef<FlipTiming>({
    duration: SPRING_FALLBACK_MS,
    easing: SPRING_FALLBACK_EASING,
    fallbackEasing: STANDARD_EASING,
  });
  const tokensRoot = useRef<HTMLElement | null>(null);
  // Le os tokens uma vez por raiz, antes do FLIP deste mesmo commit.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || tokensRoot.current === root) return;
    tokensRoot.current = root;
    timing.current.duration = readDurationToken(root, "--ros-duration-spring", SPRING_FALLBACK_MS);
    timing.current.easing = readEasingToken(root, "--ros-ease-spring", SPRING_FALLBACK_EASING);
  });
  useFlip(rootRef, { attribute: FLIP_ATTRIBUTE, eventKey, layoutKey, timing: timing.current });
}
