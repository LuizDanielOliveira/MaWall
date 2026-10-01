import type { StorefrontSectionId } from "./storefront-v5-state";

export type StorefrontTaskId =
  StorefrontSectionId | "banners" | "stories" | "clube-banner";
export const STOREFRONT_SETUP_STEPS = [
  { id: "store", tasks: ["aparencia", "visao"] },
  { id: "display", tasks: ["vitrine", "banners", "stories"] },
  {
    id: "service",
    tasks: ["atendimento", "pagamento", "mesas", "acompanhamento"],
  },
  {
    id: "customers",
    tasks: ["cupons", "avaliacoes", "clube", "clube-banner", "contas"],
  },
  { id: "share", tasks: ["publicacao", "capacidade"] },
] as const;

export function storefrontSetupStep(task: StorefrontTaskId) {
  return STOREFRONT_SETUP_STEPS.findIndex((step) =>
    (step.tasks as readonly StorefrontTaskId[]).includes(task),
  );
}

export function storefrontTaskSection(
  task: StorefrontTaskId,
): StorefrontSectionId {
  return task === "banners" || task === "stories"
    ? "vitrine"
    : task === "clube-banner"
      ? "clube"
      : task;
}
