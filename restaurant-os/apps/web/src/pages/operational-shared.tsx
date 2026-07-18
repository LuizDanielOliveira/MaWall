import type { TFunction } from "i18next";
import { RefreshCcw } from "lucide-react";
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

export function LoadingPanel({ label }: { label: string }) {
  return (
    <section className="panel loading-panel">
      <RefreshCcw size={22} />
      <strong>{label}</strong>
    </section>
  );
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

  const sections: AppSection[] = [];
  if (permissions.includes("floor_map.view")) sections.push("floor");
  if (permissions.includes("table.view")) sections.push("tables");
  if (permissions.includes("order.view")) sections.push("orders");
  if (permissions.includes("bill.view")) sections.push("billing");
  if (permissions.includes("cash_register.view")) sections.push("cash");
  if (permissions.includes("inventory.view")) sections.push("inventory");
  if (permissions.includes("settings.manage")) {
    sections.push("integrations", "onboarding", "settings");
  }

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
