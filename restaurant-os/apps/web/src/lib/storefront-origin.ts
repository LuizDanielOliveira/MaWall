/** VITE_STOREFRONT_ORIGIN e somente endereco publico, sem credenciais. */
export const STOREFRONT_ORIGIN =
  (import.meta.env.VITE_STOREFRONT_ORIGIN as string | undefined) ??
  (import.meta.env.DEV ? "http://localhost:5176" : window.location.origin);
