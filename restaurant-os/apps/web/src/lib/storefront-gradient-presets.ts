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
