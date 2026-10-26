import { marketingImportCopy as copy } from "../i18n/marketing-import-copy.js";
import { apiFetch, type Product, type Category } from "./api";
import type { ImportPayload } from "./marketing-import.js";

export async function loadImportCatalog(
  token: string | null,
  signal: AbortSignal,
) {
  // No isActive filter: disabled products must also prevent duplicate imports.
  const [products, categories, context] = await Promise.all([
    apiFetch<Product[]>("/products", { token, signal, cache: "no-store" }),
    apiFetch<Category[]>("/categories", { token, signal, cache: "no-store" }),
    apiFetch<{ store: { currency: string } }>("/marketing/context", {
      token,
      signal,
      cache: "no-store",
    }),
  ]);
  if (
    typeof context?.store?.currency !== "string" ||
    !Array.isArray(products) ||
    !Array.isArray(categories) ||
    products.length > 20000 ||
    categories.length > 2000 ||
    products.some(
      (product) =>
        !product ||
        typeof product.id !== "string" ||
        typeof product.name !== "string",
    ) ||
    categories.some(
      (category) =>
        !category ||
        typeof category.id !== "string" ||
        typeof category.name !== "string",
    )
  )
    throw new Error(copy("text51"));
  return { products, categories, currency: context.store.currency };
}

export async function createImportedProduct(
  token: string | null,
  body: ImportPayload,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  const product = await apiFetch<Product>("/products", {
    token,
    method: "POST",
    body,
    idempotencyKey,
    signal,
  });
  if (!product || typeof product.id !== "string" || !product.id)
    throw new Error(copy("text12"));
  return product;
}
