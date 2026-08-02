import type { TFunction } from "i18next";
import type { AppSection } from "../components/layout/AppShell";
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
 * Permissao minima de cada secao da visao de rua.
 *
 * Existe para a INTERSECAO: a visao recorta a navegacao, mas quem decide o que
 * a pessoa pode ver continua sendo o RBAC. Sem este filtro, ligar a visao num
 * usuario sem `cash_register.view` faria aparecer um Caixa que a API recusa —
 * uma porta pintada na parede. Espelha `sectionPermissions` do
 * OperationalDashboard de proposito: se as duas divergirem, o menu passa a
 * mentir, e o teste de contrato do perfil reprova.
 */
const STREET_SECTION_PERMISSIONS: Record<string, string[]> = {
  sell: ["order.create"],
  orders: ["order.view"],
  menu: ["product.view", "category.view"],
  inventory: ["inventory.view", "ingredient.view"],
  customers: ["customer.view"],
  billing: ["bill.view"],
  cash: ["cash_register.view"],
  reports: ["report.view"],
  settings: ["settings.view", "user.view", "role.view"],
};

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
    const sections = STREET_SECTIONS.filter((section) => {
      const required = STREET_SECTION_PERMISSIONS[section];
      if (!required || required.length === 0) return true;
      return required.some((permission) => permissions.includes(permission));
    });
    return {
      label: t("overview.profile.street"),
      // Cair direto em "vender" e o ponto da visao: quem esta na rua abre o
      // celular para cobrar, nao para navegar. Se a pessoa nao pode criar
      // pedido, a primeira secao que ela realmente tem vira a inicial.
      defaultSection: sections[0] ?? "settings",
      sections,
      focused: true,
    };
  }

  if (roles.includes("owner") || roles.includes("manager")) {
    return {
      label: t("overview.profile.management"),
      defaultSection: "floor",
      sections: [
        "overview",
        "floor",
        "tables",
        "kitchen",
        "bar",
        "orders",
        "billing",
        "cash",
        "menu",
        "inventory",
        "customers",
        "reservations",
        "alerts",
        "reports",
        "integrations",
        "onboarding",
        "delivery",
        "ai",
        "settings",
      ],
      focused: false,
    };
  }

  if (roles.includes("kitchen")) {
    return {
      label: t("overview.profile.kitchen"),
      defaultSection: "kitchen",
      sections: ["kitchen"],
      focused: true,
    };
  }

  if (roles.includes("bar")) {
    return {
      label: t("overview.profile.bar"),
      defaultSection: "bar",
      sections: ["bar"],
      focused: true,
    };
  }

  if (roles.includes("cashier")) {
    return {
      label: t("overview.profile.cashier"),
      defaultSection: "billing",
      sections: ["billing", "cash"],
      focused: true,
    };
  }

  if (roles.includes("waiter")) {
    return {
      label: t("overview.profile.waiter"),
      defaultSection: "tables",
      sections: ["tables", "floor", "orders"],
      focused: true,
    };
  }

  if (roles.includes("stock")) {
    return {
      label: t("overview.profile.stock"),
      defaultSection: "inventory",
      sections: ["inventory", "menu"],
      focused: true,
    };
  }

  // Perfis customizados nao podem depender do nome do cargo. Derivamos toda a
  // navegacao das mesmas permissoes cobradas pelas APIs para que um perfil
  // legitimo nao perca telas (e uma permissao generica nao abra outra area).
  const rules: Array<[AppSection, string[]]> = [
    ["floor", ["floor_map.view"]],
    ["tables", ["table.view"]],
    ["kitchen", ["kitchen.queue.view"]],
    ["bar", ["bar.queue.view"]],
    ["orders", ["order.view"]],
    ["billing", ["bill.view"]],
    ["cash", ["cash_register.view"]],
    ["menu", ["product.view", "category.view"]],
    ["inventory", ["inventory.view", "ingredient.view"]],
    ["customers", ["customer.view"]],
    ["reservations", ["reservation.manage", "waitlist.manage"]],
    ["alerts", ["alert.view"]],
    ["reports", ["report.view"]],
    ["integrations", ["settings.manage"]],
    ["onboarding", ["settings.manage"]],
    ["delivery", ["delivery.view"]],
    ["ai", ["report.view"]],
    [
      "settings",
      ["settings.view", "user.view", "role.view", "delivery.config.manage"],
    ],
  ];
  const sections: AppSection[] = rules
    .filter(([, required]) =>
      required.some((permission) => permissions.includes(permission)),
    )
    .map(([section]) => section);

  return {
    label: t("overview.profile.operation"),
    defaultSection: sections[0] ?? "overview",
    sections: sections.length > 0 ? sections : ["overview"],
    focused: true,
  };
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
