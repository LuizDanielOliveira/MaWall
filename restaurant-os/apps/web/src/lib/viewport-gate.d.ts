import type { DashboardSection } from "./dashboard-route";

/** Largura mínima em px para o shell administrativo operacional abrir. */
export const ADMIN_MIN_WIDTH: 768;

/** Media query canônica do limiar — compartilhada com o CSS. */
export const ADMIN_MIN_WIDTH_QUERY: string;

/** Seções de consulta que continuam abrindo abaixo do limiar. */
export const SMALL_SCREEN_SECTIONS: readonly [
  "reports",
  "customers",
  "settings",
];

export type SmallScreenSection = (typeof SMALL_SCREEN_SECTIONS)[number];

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
}): ViewportAccess;
