import type { StorefrontGradientKey } from "./api";

/** Os nove presets do G de Loja App.dc.html; arte de campanha, fora da paleta do painel. */
export const STOREFRONT_GRADIENTS: Readonly<
  Record<StorefrontGradientKey, string>
> = {
  fry: "radial-gradient(120% 120% at 25% 20%, #ffd98f, #e8963f 55%, #a8511b)",
  ember: "radial-gradient(130% 130% at 75% 15%, #ff9d6b, #a83c14 48%, #3a140a)",
  shrimp:
    "radial-gradient(120% 120% at 30% 25%, #ffc9a3, #ef7f47 55%, #b4431d)",
  beer: "radial-gradient(120% 130% at 30% 15%, #ffe08a, #e79f2d 55%, #8e5410)",
  soda: "radial-gradient(120% 130% at 30% 15%, #8a6a55, #4a2c1e 55%, #241209)",
  broth: "radial-gradient(120% 120% at 30% 20%, #ffcf8f, #d0691f 58%, #7c3410)",
  flan: "radial-gradient(120% 120% at 30% 20%, #ffe3a9, #d99a3a 55%, #8a5314)",
  mand: "radial-gradient(120% 120% at 30% 20%, #ffe9ad, #edb84f 55%, #a8741f)",
  sea: "radial-gradient(120% 120% at 30% 20%, #c4e4e0, #5f9aa3 55%, #2c5660)",
};

/**
 * AS CORES PADRAO DO BANNER DO CLUBE — arte da loja publica, nao do painel.
 *
 * Espelho de `DEFAULT_LOYALTY_TEASER` em
 * services/api/src/public-store/storefront-loyalty-teaser.ts e em
 * apps/menu/src/loyalty-teaser.ts. "Usar visual padrao" no editor precisa
 * devolver exatamente o banner que a loja mostra para quem nunca personalizou;
 * se uma das tres copias mudar sozinha, o botao passa a restaurar um visual
 * que o cliente nunca viu. Moram aqui, e nao no componente, pelo mesmo motivo
 * dos gradientes acima: hex de campanha fica fora da catraca de tokens do
 * painel (scripts/check-token-adoption.mjs, `HEX_LITERAL_EXCLUDE`).
 */
export const STOREFRONT_CLUB_TEASER_COLORS = {
  backgroundFrom: "#173F36",
  backgroundTo: "#0C2B25",
  textColor: "#FFFFFF",
  accentColor: "#F8CD81",
} as const;

/**
 * Tinta legivel sobre a cor do botao do banner: preto ou branco, o que tiver
 * mais contraste (WCAG 2.x). A MESMA regra de `readableAccentText` da loja
 * (apps/menu/src/loyalty-teaser.ts) — a previa do painel nao pode escolher uma
 * tinta diferente da que o cliente ve.
 */
export function storefrontReadableInk(hex: string): "#000000" | "#FFFFFF" {
  const [red, green, blue] = [1, 3, 5]
    .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    );
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05)
    ? "#000000"
    : "#FFFFFF";
}

/** Paleta do mockup isolada da UI administrativa, inclusive no simulador escuro. */
export const STOREFRONT_PREVIEW_COLORS = {
  light: {
    paper: "#f7f3ed",
    ink: "#1c1917",
    muted: "#706457",
    surface: "#ffffff",
    border: "#e7ded1",
  },
  dark: {
    paper: "#191511",
    ink: "#f7f3ed",
    muted: "#c6b9a9",
    surface: "#29211b",
    border: "#594c40",
  },
};
