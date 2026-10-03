import { STOREFRONT_ORIGIN } from "../../../lib/storefront-origin";

export { STOREFRONT_ORIGIN };

/**
 * A origem publica da loja. Em desenvolvimento o app do cardapio roda numa
 * porta propria; em producao vem da variavel de build, porque o link e de
 * outro dominio — o admin e a loja publica NAO compartilham origem de
 * proposito. (Movido de `StorefrontPanel.tsx` sem mudar a regra.)
 */
export function storefrontLink(slug: string): string {
  return `${STOREFRONT_ORIGIN}/pedir/${slug}`;
}

/** A mesma forma canonica que o backend aceita. Validar aqui evita ida a rede. */
export const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

export function normalizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .normalize("NFD")
      // Marcas combinantes (U+0300-U+036F) escritas por codigo e nao pelo
      // caractere invisivel: o literal sobrevive mal a copia e a formatador.
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
  );
}
