import type { QueryClient } from "@tanstack/react-query";

const tableKeys = [
  "tables",
  "table-sessions",
  "table-session-detail",
  "floor-map",
];

const orderKeys = ["orders", "kitchen", "bar", "bills"];

const billKeys = [
  "bills",
  "cash-register-current",
  "cash-registers",
  "cash-register-summary",
  "cash-register-unlinked-payments",
  "shift-current",
  "shifts",
  "report",
];

const inventoryKeys = [
  "ingredients",
  "ingredient-detail",
  "stock-movements",
  "suppliers",
  "purchase-orders",
  "product-recipe",
  "products",
  "report",
];

const menuKeys = [
  "products",
  "categories",
  "kitchen-stations",
  "modifier-groups",
  "product-modifier-groups",
  "product-detail",
  "product-recipe",
];

export function invalidateOperationalQueries(
  events: string | readonly string[],
  queryClient: QueryClient,
) {
  const eventNames = typeof events === "string" ? [events] : events;
  const keys = new Set<string>();

  for (const event of eventNames) {
    const tableEvent =
      event.startsWith("table.") ||
      event.startsWith("table_session.") ||
      event.startsWith("session.") ||
      event.startsWith("floor_map.");
    const orderEvent = event.startsWith("order.");
    const productionEvent =
      event.startsWith("kitchen.") || event.startsWith("bar.");
    const billEvent =
      event.startsWith("bill.") || event.startsWith("payment.");
    const cashEvent =
      event.startsWith("cash.") ||
      event.startsWith("cash_register.") ||
      event.startsWith("shift.");
    const inventoryEvent =
      event.startsWith("ingredient.") ||
      event.startsWith("stock.") ||
      event.startsWith("waste.") ||
      event.startsWith("supplier.") ||
      event.startsWith("purchase.") ||
      event.startsWith("purchase_order.") ||
      event.startsWith("recipe.");
    const menuEvent =
      event.startsWith("product.") ||
      event.startsWith("category.") ||
      event.startsWith("modifier.") ||
      event.startsWith("modifier_group.") ||
      event === "menu.updated";
    const reservationEvent =
      event.startsWith("reservation.") ||
      event.startsWith("waitlist.") ||
      event.startsWith("table_session.opened_from_");
    const alertEvent =
      event.startsWith("alert.") ||
      event.startsWith("operational_alert.") ||
      event.startsWith("notification.") ||
      event.startsWith("ai.");
    const customerEvent = event.startsWith("customer.");
    const settingsEvent = event.startsWith("settings.");
    const accessEvent =
      event.startsWith("user.") ||
      event.startsWith("role.") ||
      event.startsWith("permissions.");

    if (tableEvent || orderEvent || productionEvent || billEvent) {
      tableKeys.forEach((key) => keys.add(key));
      // Cerebro Operacional: o estado neural deriva desses mesmos eventos.
      keys.add("brain");
      // Passo 1 (cognicao por evento): o briefing da Sinapse deixa de ser um
      // metronomo de 20s e passa a re-raciocinar QUANDO a operacao muda de fato.
      keys.add("assistant");
    }

    if (orderEvent || productionEvent) {
      orderKeys.forEach((key) => keys.add(key));
    }

    if (billEvent || cashEvent) {
      billKeys.forEach((key) => keys.add(key));
    }

    if (inventoryEvent) {
      inventoryKeys.forEach((key) => keys.add(key));
    }

    if (menuEvent || inventoryEvent) {
      menuKeys.forEach((key) => keys.add(key));
    }

    if (reservationEvent) {
      ["reservations", "waitlist", "tables", "table-sessions"].forEach(
        (key) => keys.add(key),
      );
    }

    if (alertEvent) {
      [
        "operational-alerts",
        "operational-alerts-summary",
        "ai-learning",
        // nudges da iniciativa + recomendacoes chegam por alerta/evento de IA
        "assistant",
      ].forEach((key) => keys.add(key));
    }

    if (customerEvent) {
      ["customers", "customer-detail", "customer-history"].forEach((key) =>
        keys.add(key),
      );
    }

    if (settingsEvent) {
      ["branch-settings", "settings"].forEach((key) => keys.add(key));
    }

    if (accessEvent) {
      [
        "admin-users",
        "admin-user",
        "admin-roles",
        "admin-role",
        "admin-permissions",
      ].forEach((key) => keys.add(key));
    }
  }

  for (const key of keys) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}
