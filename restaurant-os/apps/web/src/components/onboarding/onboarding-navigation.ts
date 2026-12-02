import type { OnboardingRun } from "../../lib/api";
import { sectionAccessDecision, sectionAllowsAction, type SectionAccessContext } from "../../lib/section-access";
import type { DashboardSection } from "../../lib/dashboard-route";

// `search`: a busca do endereco que a tela de destino le ao montar. O Cardapio abre no Inicio: a mesma
// busca de `buscaDoCardapio("inicio")` (lib/cardapio-entradas.ts), escrita aqui para o painel, que importa
// este arquivo de forma estatica, nao levar mais um pedaco a toda rota (cardapio-entradas.test.mjs confere).
export type OnboardingDestination = { section: DashboardSection; panel?: "users" | "financial"; action: string; readPermission?: string; search?: string };
const destinations: Record<string, OnboardingDestination> = {
  branch_operations: { section: "floor", action: "floor-map-edit" },
  catalog: { section: "menu", action: "product-manage", search: "?area=inicio" },
  team_access: { section: "settings", panel: "users", action: "users-manage", readPermission: "user.view" },
  payments_setup: { section: "settings", panel: "financial", action: "settings-manage", readPermission: "settings.view" },
  pos_integration: { section: "integrations", action: "integration-configure" },
};
export function onboardingDestination(key: string, access: SectionAccessContext, visible: readonly string[]) {
  const target = Object.hasOwn(destinations, key) ? destinations[key] : undefined;
  if (!target) return { target: null, reason: key === "fiscal_setup" || key === "business_profile" ? "external" as const : "verify" as const };
  const allowed = visible.includes(target.section) && sectionAccessDecision(target.section, access).allowed &&
    sectionAllowsAction(target.section, target.action, access) && (!target.readPermission || access.permissions?.includes(target.readPermission));
  return { target: allowed ? target : null, reason: allowed ? null : "permission" as const };
}

export type OnboardingReturnContext = { scope: string; runId: string; stepKey: string; createdAt: number };
export const ONBOARDING_RETURN_KEY = "ros-onboarding-return-v1";
export function readOnboardingReturn(raw: string | null, scope: string, now = Date.now()): OnboardingReturnContext | null {
  if (!raw || !scope) return null;
  try {
    const value = JSON.parse(raw);
    if (value.scope !== scope || typeof value.runId !== "string" || value.runId.length > 120 || !value.runId ||
      typeof value.stepKey !== "string" || !Object.hasOwn(destinations, value.stepKey) ||
      !Number.isFinite(value.createdAt) || value.createdAt > now || now - value.createdAt > 2 * 60 * 60_000) return null;
    return { scope, runId: value.runId, stepKey: value.stepKey, createdAt: value.createdAt };
  } catch { return null; }
}
export function returnMatchesRun(context: OnboardingReturnContext | null | undefined, scope: string, run: OnboardingRun) {
  return Boolean(context && context.scope === scope && context.runId === run.id && run.steps.some(step => step.key === context.stepKey));
}
