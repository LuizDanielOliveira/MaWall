import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";
import { SECTION_ACCESS } from "./section-access.js";

/**
 * Trava de viewport do shell administrativo.
 *
 * Regra de produto: o celular é território do modo garçom. O shell operacional
 * (rail + conteúdo + drawer) exige largura de tablet para cima; abaixo do
 * limiar apenas /waiter e as seções de CONSULTA abrem.
 *
 * Política pura e sem DOM de propósito: o contrato é testável sem navegador e a
 * decisão vive num lugar só. Quem observa a largura é o componente.
 */

/**
 * Limiar em px. Deriva do tablet em retrato (768) — a menor largura em que o
 * usuário decidiu permitir a operação completa. Abaixo disso o shell não abre.
 *
 * ATENÇÃO: mudar este número muda o contrato de responsividade. A faixa
 * 768–1280 precisa estar coberta pelo gate de browser
 * (scripts/check-web-browser-quality.mjs) para a promessa continuar provada.
 */
export const ADMIN_MIN_WIDTH = 768;

/**
 * Seções que NÃO comandam a operação e por isso continuam disponíveis em tela
 * pequena. Consulta e configuração: ler, buscar, ajustar — nunca despachar.
 */
export const SMALL_SCREEN_SECTIONS = Object.freeze(
  DASHBOARD_SECTION_IDS.filter(
    (section) => SECTION_ACCESS[section].mobile === "allow",
  ),
);

/**
 * Prefixos de rota que o shell administrativo não possui. `/waiter` é a
 * experiência móvel e passa sempre; os demais são superfícies de tela grande.
 */
const WAITER_PREFIX = "/waiter";
const LARGE_SCREEN_PREFIXES = Object.freeze(["/kds", "/platform"]);

export function isSmallScreenSection(section) {
  return SMALL_SCREEN_SECTIONS.includes(section);
}

function firstSegment(pathname) {
  const segments = String(pathname ?? "")
    .split("/")
    .filter(Boolean);
  return segments;
}

/**
 * Decide se a rota atual pode ser renderizada na largura atual.
 *
 * @param {{ width: number, pathname: string, hasWaiterAccess?: boolean, allowedSections?: readonly string[] }} input
 * @returns {{
 *   allowed: boolean,
 *   scope: "waiter" | "consultation" | "full",
 *   reason: null | "operational-section" | "large-screen-surface",
 *   section: string | null,
 *   allowedSections: readonly string[],
 *   offerWaiter: boolean,
 * }}
 */
export function resolveViewportAccess(input) {
  const width = Number(input?.width);
  const pathname = String(input?.pathname ?? "/");
  const hasWaiterAccess = Boolean(input?.hasWaiterAccess);
  const allowedSections = Array.isArray(input?.allowedSections)
    ? input.allowedSections.filter((section) =>
        SMALL_SCREEN_SECTIONS.includes(section),
      )
    : SMALL_SCREEN_SECTIONS;
  const segments = firstSegment(pathname);

  // O modo garçom é a experiência móvel: nunca é bloqueado por largura.
  if (pathname === WAITER_PREFIX || pathname.startsWith(`${WAITER_PREFIX}/`)) {
    return decision(true, "waiter", null, null, false, allowedSections);
  }

  // Largura desconhecida (SSR, primeiro frame) nunca bloqueia: falha aberta
  // para não esconder a operação de quem tem tela grande.
  const isSmallScreen =
    Number.isFinite(width) && width > 0 && width < ADMIN_MIN_WIDTH;
  if (!isSmallScreen) {
    return decision(
      true,
      "full",
      null,
      sectionOf(segments),
      false,
      allowedSections,
    );
  }

  if (LARGE_SCREEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return decision(
      false,
      "consultation",
      "large-screen-surface",
      null,
      hasWaiterAccess,
      allowedSections,
    );
  }

  const section = sectionOf(segments);

  // Raiz em tela pequena: nada de shell operacional. Manda para consulta.
  if (section === null) {
    return decision(
      false,
      "consultation",
      "operational-section",
      null,
      hasWaiterAccess,
      allowedSections,
    );
  }

  if (isSmallScreenSection(section) && allowedSections.includes(section)) {
    return decision(
      true,
      "consultation",
      null,
      section,
      false,
      allowedSections,
    );
  }

  return decision(
    false,
    "consultation",
    "operational-section",
    section,
    hasWaiterAccess,
    allowedSections,
  );
}

function sectionOf(segments) {
  if (segments[0] !== "app") return null;
  return segments[1] ?? null;
}

function decision(
  allowed,
  scope,
  reason,
  section,
  offerWaiter,
  allowedSections,
) {
  return {
    allowed,
    scope,
    reason,
    section,
    allowedSections,
    offerWaiter,
  };
}

/**
 * Media query canônica da trava. Usada pelo componente e pelo CSS para que os
 * dois nunca discordem sobre onde está o limiar.
 */
export const ADMIN_MIN_WIDTH_QUERY = `(min-width: ${ADMIN_MIN_WIDTH}px)`;
