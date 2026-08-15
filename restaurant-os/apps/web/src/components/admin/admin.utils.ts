import type { PermissionDef } from "../../lib/api";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

const moduleLabelKeys: Record<string, string> = {
  system: "admin.modules.system",
  dashboard: "admin.modules.dashboard",
  table: "admin.modules.table",
  floor_map: "admin.modules.floorMap",
  table_session: "admin.modules.tableSession",
  order: "admin.modules.order",
  kitchen: "admin.modules.kitchen",
  bar: "admin.modules.bar",
  bill: "admin.modules.bill",
  cash_register: "admin.modules.cashRegister",
  shift: "admin.modules.shift",
  category: "admin.modules.category",
  product: "admin.modules.product",
  modifier: "admin.modules.modifier",
  inventory: "admin.modules.inventory",
  ingredient: "admin.modules.ingredient",
  stock: "admin.modules.stock",
  stock_movement: "admin.modules.stockMovement",
  recipe: "admin.modules.recipe",
  supplier: "admin.modules.supplier",
  purchase_order: "admin.modules.purchaseOrder",
  customer: "admin.modules.customer",
  reservation: "admin.modules.reservation",
  waitlist: "admin.modules.waitlist",
  report: "admin.modules.report",
  settings: "admin.modules.settings",
  branch: "admin.modules.branch",
  tenant: "admin.modules.tenant",
  user: "admin.modules.user",
  role: "admin.modules.role",
  permission: "admin.modules.permission",
  ai: "admin.modules.ai",
  audit: "admin.modules.audit",
};

/** Permissoes que executam acoes financeiras ou administrativas sensiveis. */
export const sensitivePermissions = new Set<string>([
  "cash_register.close",
  "cash_register.close_with_difference",
  "cash_register.adjust",
  "cash_register.withdraw",
  "stock.adjust",
  "stock.loss.register",
  // "bill.courtesy" era uma chave FANTASMA: alguem projetou esta autoridade e
  // ela nunca existiu no catalogo do backend, entao esta linha nunca marcou
  // nada. A chave real e `bill.courtesy.apply` — perdao de ate 100% da conta,
  // que ate agora viajava dentro de `bill.payment.register`.
  "bill.courtesy.apply",
  "bill.discount",
  "bill.discount.apply",
  "bill.payment.reverse",
  "order.cancel",
  "order.item.cancel",
  "role.manage",
  "permission.manage",
  "user.manage",
  "user.deactivate",
  "product.price.update",
  "tenant.manage",
]);

export function moduleLabel(t: Translator, module: string): string {
  const key = moduleLabelKeys[module];
  return key ? t(key) : titleCase(module);
}

function titleCase(value: string): string {
  return value
    .replace(/[_.]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export type PermissionGroup = {
  module: string;
  label: string;
  permissions: PermissionDef[];
};

const MODULE_ORDER = [
  "system",
  "dashboard",
  "table",
  "floor_map",
  "table_session",
  "order",
  "kitchen",
  "bar",
  "bill",
  "cash_register",
  "shift",
  "category",
  "product",
  "modifier",
  "inventory",
  "ingredient",
  "stock",
  "stock_movement",
  "recipe",
  "supplier",
  "purchase_order",
  "customer",
  "reservation",
  "waitlist",
  "report",
  "settings",
  "branch",
  "tenant",
  "user",
  "role",
  "permission",
  "ai",
  "audit",
];

export function groupPermissionsByModule(
  t: Translator,
  permissions: PermissionDef[],
): PermissionGroup[] {
  const byLabel = new Map<string, PermissionDef[]>();
  for (const permission of permissions) {
    const label = moduleLabel(t, permission.module);
    byLabel.set(label, [...(byLabel.get(label) ?? []), permission]);
  }

  const orderIndex = (label: string) => {
    const idx = MODULE_ORDER.findIndex((m) => moduleLabel(t, m) === label);
    return idx === -1 ? 999 : idx;
  };

  return [...byLabel.entries()]
    .map(([label, perms]) => ({
      module: label,
      label,
      permissions: perms.sort((a, b) => a.key.localeCompare(b.key)),
    }))
    .sort(
      (a, b) =>
        orderIndex(a.label) - orderIndex(b.label) ||
        a.label.localeCompare(b.label),
    );
}
