import type { PermissionDef } from "../../lib/api";

export const moduleLabels: Record<string, string> = {
  system: "Sistema",
  dashboard: "Painel",
  table: "Salão e mesas",
  floor_map: "Mapa do salão",
  table_session: "Sessões de mesa",
  order: "Pedidos",
  kitchen: "Cozinha",
  bar: "Bar",
  bill: "Conta",
  cash_register: "Caixa",
  shift: "Turnos",
  category: "Cardápio",
  product: "Cardápio",
  modifier: "Cardápio",
  inventory: "Estoque",
  ingredient: "Estoque",
  stock: "Estoque",
  stock_movement: "Estoque",
  recipe: "Fichas técnicas",
  supplier: "Fornecedores",
  purchase_order: "Compras",
  customer: "Clientes",
  reservation: "Reservas",
  waitlist: "Fila de espera",
  report: "Relatórios",
  settings: "Configurações",
  branch: "Filial",
  tenant: "Empresa",
  user: "Usuários",
  role: "Cargos",
  permission: "Permissões",
  ai: "Inteligência",
  audit: "Auditoria",
};

/** Permissões que executam ações financeiras ou administrativas sensíveis. */
export const sensitivePermissions = new Set<string>([
  "cash_register.close",
  "cash_register.close_with_difference",
  "cash_register.adjust",
  "cash_register.withdraw",
  "stock.adjust",
  "stock.loss.register",
  "bill.courtesy",
  "bill.discount",
  "bill.discount.apply",
  "order.cancel",
  "order.item.cancel",
  "role.manage",
  "permission.manage",
  "user.manage",
  "user.deactivate",
  "product.price.update",
  "tenant.manage",
]);

export function moduleLabel(module: string): string {
  return moduleLabels[module] ?? titleCase(module);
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
  permissions: PermissionDef[],
): PermissionGroup[] {
  const byLabel = new Map<string, PermissionDef[]>();
  for (const permission of permissions) {
    const label = moduleLabel(permission.module);
    byLabel.set(label, [...(byLabel.get(label) ?? []), permission]);
  }

  const orderIndex = (label: string) => {
    const idx = MODULE_ORDER.findIndex((m) => moduleLabel(m) === label);
    return idx === -1 ? 999 : idx;
  };

  return [...byLabel.entries()]
    .map(([label, perms]) => ({
      module: label,
      label,
      permissions: perms.sort((a, b) => a.key.localeCompare(b.key)),
    }))
    .sort((a, b) => orderIndex(a.label) - orderIndex(b.label) || a.label.localeCompare(b.label));
}
