import { useEffect, useState } from "react";
import type { AuthUser } from "./api";
import type { DashboardSection } from "./dashboard-route";
import {
  ADMIN_MIN_WIDTH_QUERY,
  DASHBOARD_NAVIGATION_EVENT,
  ZOOMED_MIN_WIDTH_QUERY,
  resolveViewportAccess,
  type ViewportAccess,
} from "./viewport-gate";
import { canOperateFloorApp } from "./waiter-app-access";

/**
 * Oferecer /waiter na tela de contencao so faz sentido para quem o app de
 * salao vai realmente deixar entrar. A decisao e a MESMA de `WaiterApp`, e por
 * isso vem do mesmo modulo: se esta oferta e a montagem do app discordassem, o
 * operador cairia num laco (botao -> tela de negacao -> Voltar -> botao).
 */
export function hasWaiterAccess(user: AuthUser | null): boolean {
  return canOperateFloorApp(user);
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
  const [, setRouteChanges] = useState(0);

  useEffect(() => {
    const query = window.matchMedia(ADMIN_MIN_WIDTH_QUERY);
    // O piso da Central com zoom (V3-UX10) tambem decide: cruzar 600 px com o
    // zoom do navegador abre ou fecha a Central sem recarregar.
    const zoomed = window.matchMedia(ZOOMED_MIN_WIDTH_QUERY);
    const sync = () => setViewport(readViewport());
    // A ROTA TAMBEM DECIDE abaixo do limiar (V3-UX10): a Central abre a 720 px,
    // Pedidos nao. A troca de secao de dentro do painel (DASHBOARD_NAVIGATION_EVENT)
    // e o voltar do navegador (`popstate`) re-renderizam quem chama o hook,
    // que le a rota de novo. De 768 para cima a rota nao muda a decisao, e
    // nada re-renderiza.
    const route = () => {
      if (!query.matches) setRouteChanges((count) => count + 1);
    };
    sync();
    query.addEventListener("change", sync);
    zoomed.addEventListener("change", sync);
    window.addEventListener(DASHBOARD_NAVIGATION_EVENT, route);
    window.addEventListener("popstate", route);
    // Um tablet girando muda a orientacao sem necessariamente cruzar o limiar;
    // ainda assim a largura de diagnostico precisa acompanhar.
    window.addEventListener("orientationchange", sync);
    return () => {
      query.removeEventListener("change", sync);
      zoomed.removeEventListener("change", sync);
      window.removeEventListener(DASHBOARD_NAVIGATION_EVENT, route);
      window.removeEventListener("popstate", route);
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
