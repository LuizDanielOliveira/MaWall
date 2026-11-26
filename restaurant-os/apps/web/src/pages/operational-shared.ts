import type { TFunction } from "i18next";
import type { AppSection } from "../components/layout/AppShell";
import { DASHBOARD_SECTION_IDS } from "../lib/dashboard-route";
import { isSectionPermissionAllowed } from "../lib/section-access";
import { formatCurrency } from "../ui/formatters";

export const tableStatusKey: Record<string, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

export function tableStatusLabel(t: TFunction, status: string) {
  const key = tableStatusKey[status];
  return key ? t(`overview.status.${key}`) : status;
}

export function tableStatusDescription(t: TFunction, status: string) {
  const key = tableStatusKey[status];
  return key ? t(`overview.statusDescription.${key}`) : status;
}

/**
 * A visao STREET, em ordem de uso de quem vende na rua.
 *
 * Nao e "o produto menos o salao": e a lista fechada que o dono definiu —
 * vender, pedidos, cardapio, estoque, clientes, contas, caixa, relatorios e
 * configuracoes. Sem salao, sem mesa, sem cozinha, sem entregas.
 */
const STREET_SECTIONS: AppSection[] = [
  "sell",
  "orders",
  "menu",
  "inventory",
  "customers",
  "billing",
  "cash",
  "reports",
  "settings",
];

/**
 * O recorte STREET consulta o mesmo SECTION_ACCESS das rotas.
 *
 * Existe para a INTERSECAO: a visao recorta a navegacao, mas quem decide o que
 * a pessoa pode ver continua sendo o RBAC. Sem este filtro, ligar a visao num
 * usuario sem `cash_register.view` faria aparecer um Caixa que a API recusa —
 * uma porta pintada na parede. Nao ha uma segunda matriz local para divergir.
 */
export function getOperationalProfile(
  roles: string[],
  permissions: string[],
  t: TFunction,
  operationalView?: string,
): {
  label: string;
  defaultSection: AppSection;
  sections: AppSection[];
  focused: boolean;
} {
  // Cargo escolhe apenas apresentacao e destino preferido. A lista navegavel
  // vem sempre do manifesto; nomes de cargo nunca concedem nem restringem uma
  // secao que as permissoes efetivas autorizam.
  const permissionSections = DASHBOARD_SECTION_IDS.filter((section) =>
    isSectionPermissionAllowed(section, permissions),
  );
  const profile = (
    label: string,
    preferredSection: AppSection,
    focused: boolean,
    sections: AppSection[] = permissionSections,
  ) => ({
    label,
    defaultSection: sections.includes(preferredSection)
      ? preferredSection
      : (sections[0] ?? "overview"),
    sections,
    focused,
  });

  // ANTES de qualquer ramo por cargo, de proposito.
  //
  // A visao e um eixo proprio: o dono liga ou desliga em usuario JA ATIVO sem
  // trocar o cargo dele. Se este teste viesse depois, um `owner` com a visao
  // ligada continuaria recebendo o produto inteiro — e o recorte so valeria
  // para quem tem cargo pequeno, que e o oposto do pedido.
  //
  // O que sai daqui e SEMPRE um subconjunto do que as permissoes ja permitiam:
  // a visao nunca concede.
  if (operationalView === "STREET") {
    const sections = STREET_SECTIONS.filter((section) =>
      permissionSections.includes(section),
    );
    // Cair direto em "vender" e o ponto da visao: quem esta na rua abre o
    // celular para cobrar, nao para navegar. Se a pessoa nao pode criar
    // pedido, a primeira secao que ela realmente tem vira a inicial.
    return profile(t("overview.profile.street"), "sell", true, sections);
  }

  // A Tela de Tudo e a tela principal (pedido do dono, 17/11/2026): quem
  // gerencia abre nela, e nao no Mapa do salao. Sem `order.view` ela nao
  // existe para a pessoa; ai vale o Mapa do salao, a inicial de antes, e nao
  // a Visao geral que o dono quis trocar.
  if (roles.includes("owner") || roles.includes("manager")) {
    const preferred: AppSection = permissionSections.includes("tudo")
      ? "tudo"
      : "floor";
    return profile(t("overview.profile.management"), preferred, false);
  }

  if (roles.includes("kitchen")) {
    return profile(t("overview.profile.kitchen"), "kitchen", true);
  }

  if (roles.includes("bar")) {
    return profile(t("overview.profile.bar"), "bar", true);
  }

  if (roles.includes("cashier")) {
    return profile(t("overview.profile.cashier"), "billing", true);
  }

  if (roles.includes("waiter")) {
    return profile(t("overview.profile.waiter"), "tables", true);
  }

  if (roles.includes("stock")) {
    return profile(t("overview.profile.stock"), "inventory", true);
  }

  // Perfis customizados seguem exatamente o mesmo caminho dos cargos nativos,
  // e tambem abrem na Tela de Tudo, e nao na Visao geral.
  return profile(t("overview.profile.operation"), "tudo", true);
}

export function formatMoney(value: number) {
  return formatCurrency(value);
}

export function formatSignedMoney(value: number) {
  const formatted = formatMoney(Math.abs(value));
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `-${formatted}`;
  return formatted;
}
