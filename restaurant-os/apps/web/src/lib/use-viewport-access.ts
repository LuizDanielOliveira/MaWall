import { useEffect, useState } from "react";
import type { AuthUser } from "./api";
import type { DashboardSection } from "./dashboard-route";
import {
  ADMIN_MIN_WIDTH_QUERY,
  resolveViewportAccess,
  type ViewportAccess,
} from "./viewport-gate";

/**
 * Permissao minima para o modo garcom ser util. Sem ela, oferecer /waiter na
 * tela de contencao seria mandar o operador para uma tela vazia.
 */
const WAITER_BASE_PERMISSION = "table.view";

export function hasWaiterAccess(user: AuthUser | null): boolean {
  return Boolean(user?.permissions?.includes(WAITER_BASE_PERMISSION));
}

/**
 * Observa a largura da janela pela MEDIA QUERY canonica — nao por `innerWidth`
 * em render. Duas razoes: `matchMedia` nao forca layout a cada frame de resize,
 * e o limiar fica declarado num lugar so (viewport-gate), compartilhado com o CSS.
 *
 * A largura numerica e lida apenas quando o estado muda, para o diagnostico da
 * tela de contencao — nunca no caminho de render.
 */
export function useViewportAccess(input: {
  pathname: string;
  user: AuthUser | null;
  allowedSections: readonly DashboardSection[];
}): { access: ViewportAccess; width: number } {
  const [viewport, setViewport] = useState(() => readViewport());

  useEffect(() => {
    const query = window.matchMedia(ADMIN_MIN_WIDTH_QUERY);
    const sync = () => setViewport(readViewport());
    sync();
    query.addEventListener("change", sync);
    // Um tablet girando muda a orientacao sem necessariamente cruzar o limiar;
    // ainda assim a largura de diagnostico precisa acompanhar.
    window.addEventListener("orientationchange", sync);
    return () => {
      query.removeEventListener("change", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);

  return {
    access: resolveViewportAccess({
      width: viewport.width,
      pathname: input.pathname,
      hasWaiterAccess: hasWaiterAccess(input.user),
      allowedSections: input.allowedSections,
    }),
    width: viewport.width,
  };
}

function readViewport() {
  if (typeof window === "undefined") return { width: Number.NaN };
  return { width: window.innerWidth };
}
