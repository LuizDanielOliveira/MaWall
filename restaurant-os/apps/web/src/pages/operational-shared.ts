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

export function getOperationalProfile(
  roles: string[],
  permissions: string[],
  t: TFunction,
): {
  label: string;
  defaultSection: AppSection;
  sections: AppSection[];
  focused: boolean;
} {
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
