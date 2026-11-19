/*
 * "cardapio" part of the en-US catalog: the new Menu (11/19/2026). Outside
 * the core and outside `LOCALE_PARTS`, like the New Order: the text arrives
 * with the screen chunk (`features/cardapio/cardapio-locale.ts`).
 */
const enUSCardapio = {
  cardapio: {
    title: "Menu",
    navLabel: "Menu sections",
    backToOld: "Back to the previous Menu",
    sum: {
      selling_one: "{{count}} selling now",
      selling_other: "{{count}} selling now",
      off_one: "{{count}} not selling",
      off_other: "{{count}} not selling",
    },
    store: {
      label: "Store",
      all: "All stores",
      main: "Main store",
    },
    place: {
      hoje: "Today",
      produtos: "Products",
      categorias: "Categories",
      complementos: "Add-ons",
      pizza: "Half-and-half pizza",
      producao: "Production",
    },
    soon: {
      hoje_one: "{{count}} product needs attention now: not selling or missing price, description or photo.",
      hoje_other: "{{count}} products need attention now: not selling or missing price, description or photo.",
      categorias_one: "{{count}} category in this store.",
      categorias_other: "{{count}} categories in this store.",
      complementos_one: "{{count}} add-on group in this store.",
      complementos_other: "{{count}} add-on groups in this store.",
      pizza_one: "{{count}} flavor sets the pizza price in this store.",
      pizza_other: "{{count}} flavors set the pizza price in this store.",
      producao_one: "{{count}} prep station in this branch.",
      producao_other: "{{count}} prep stations in this branch.",
      body: "This place arrives in a later step of the new Menu. Meanwhile, do it in the previous Menu.",
      useOld: "Open the previous Menu",
    },
    produtos: {
      title: "Products",
      lead: "Every product, by category, in the order customers see.",
      searchPlaceholder: "Search products by name",
      searchLabel: "Search products",
      empty: "No products here.",
      showAll: "Show all",
      noCategory: "No category",
      categoryOff: "Category turned off",
      count_one: "{{count}} product",
      count_other: "{{count}} products",
    },
    row: {
      noPhoto: "No photo",
      flavors_one: "{{count}} flavor",
      flavors_other: "{{count}} flavors",
      halves: "half and half",
      stationDefault: "{{name}} (default)",
      noStation: "No station",
      missing: "Missing {{list}}",
      from: "from",
      noPrice: "No price",
    },
    missing: {
      price: "price",
      description: "description",
      photo: "photo",
    },
    state: {
      selling: "Selling",
      paused: "Paused",
      offMenu: "Off the menu",
      backWhenOn: "Back when you turn it on",
    },
    reason: {
      categoryOff: "Not selling: category {{name}} is off",
      stationOff: "Not selling: station {{name}} is off",
      noStation: "Not selling: the branch has no station on",
      groupEmpty: "Not selling: {{name}} has no option on",
    },
  },
} as const;

export default enUSCardapio;
