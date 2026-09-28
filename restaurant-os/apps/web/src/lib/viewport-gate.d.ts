import type { DashboardSection } from "./dashboard-route";

/** Largura mínima em px para o shell administrativo operacional abrir. */
export const ADMIN_MIN_WIDTH: 768;

/** Media query canônica do limiar — compartilhada com o CSS. */
export const ADMIN_MIN_WIDTH_QUERY: string;

/** O piso da Central de Entregas com zoom do navegador (V3-UX10). */
export const ZOOMED_MIN_WIDTH: 600;

/** Media query do piso da Central com zoom. */
export const ZOOMED_MIN_WIDTH_QUERY: string;

/** O evento que o painel dispara ao trocar de seção por `pushState`. */
export const DASHBOARD_NAVIGATION_EVENT: string;

/** Seções de consulta que continuam abrindo abaixo do limiar. */
export const SMALL_SCREEN_SECTIONS: readonly DashboardSection[];

export type SmallScreenSection = DashboardSection;

export function isSmallScreenSection(
  section: string,
): section is SmallScreenSection;

export type ViewportAccess = {
  allowed: boolean;
  scope: "waiter" | "consultation" | "full";
  reason: null | "operational-section" | "large-screen-surface";
  section: DashboardSection | string | null;
  allowedSections: readonly SmallScreenSection[];
  offerWaiter: boolean;
};

export function resolveViewportAccess(input: {
  width: number;
  pathname: string;
  hasWaiterAccess?: boolean;
  allowedSections?: readonly DashboardSection[];
}): ViewportAccess;
