/*
 * Part "sell" of the en-US catalog: the quick-sale screen and its
 * completion. Same keys as `pt-BR.sell.ts`, out of the core for the same
 * reason; `components/sell/sell-locale.ts` registers both languages inside
 * the section chunk.
 */
import type { SellResource } from "./pt-BR.sell";

const enUSSell: SellResource = {
  sell: {
    searchPlaceholder: "Search product",
    loading: "Loading products…",
    noProducts: "No available product in the menu.",
    cartAria: "Sale items",
    customerOptional: "Customer (optional)",
    customerPlaceholder: "Who is buying",
    itemCount_one: "{{count}} item",
    itemCount_other: "{{count}} items",
    register: "Register sale",
    registering: "Registering…",
    registered: "Sale {{code}} registered",
    failed: "Could not register the sale.",
    increase: "Add one more {{name}}",
    decrease: "Remove one {{name}}",
    remove: "Remove {{name}}",
    unavailableCart:
      "{{name}} is unavailable. Remove it or choose another product.",
    needsChoice: "Choose",
    cart: "Bag",
    cartEmpty: "Tap a product to start the sale.",
    allCategories: "All",
    uncategorized: "No category",
    categoriesAria: "Categories",
    clearCart: "Clear bag",
    noProductsInCategory: "No product in this category.",
    total: "Total",
    each: "{{price}} each",
    finish: {
      loadingFiscal: "Preparing sale documents…",
      closedHint:
        "Bill closed. Give the customer their receipts before the next sale.",
      beforeNextSale:
        "Finish the previous sale above before registering this new cart.",
    },
    receive: {
      aria: "Take payment for this sale",
      title: "Sale {{code}}",
      remaining: "{{amount}} still owed",
      settled: "Paid",
      doneHint: "Payment recorded. Check the invoice tax ID and finish the sale below.",
      noPermission:
        "The sale is registered and the bill is open. Taking payment needs the register-payment permission — the money can be taken in Bills or in Cash.",
      owedChip: "Sale {{code}} · {{amount}} owed",
      noBill:
        "This sale did not return its bill; take payment in Bills or in Cash.",
      failed: "The payment could not be registered.",
      wallet: {
        title: "No cash register is open",
        body: "Say why you are taking it anyway: the amount is held in the branch wallet until management reconciles it.",
        reasonLabel: "Reason",
        reasonPlaceholder: "e.g. register not opened for this shift yet",
        cancel: "Cancel",
        confirm: "Hold in wallet",
      },
    },
  },
};

export default enUSSell;
