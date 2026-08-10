/*
 * Personalização da cor do sistema.
 *
 * O accent (coral) é ancorado por design-100.css, que re-pina --ros-brand*
 * SEM @layer (vence qualquer @layer) e é o ÚLTIMO import de CSS. Para trocar a
 * cor em runtime injetamos um <style> no FIM de <head> (também unlayered), com
 * a mesma especificidade dos pins (light 0,1,0 / dark 0,2,0) — empata e vence
 * por ordem de fonte. Deriva uma paleta coerente (claro E escuro) da cor base,
 * incluindo o contraste do texto sobre o accent (--ros-on-brand).
 *
 * accentColor null/inválido = remove o override e volta ao coral padrão.
 */

const STYLE_ID = "ros-accent-runtime";

type Rgb = { r: number; g: number; b: number };

function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const int = parseInt(match[1], 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

function toHex({ r, g, b }: Rgb): string {
  const h = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** Luminância relativa (WCAG) para decidir o contraste do texto sobre o accent. */
function luminance({ r, g, b }: Rgb): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Sobe a cor até uma luminância mínima para legibilidade no charcoal do dark. */
function raiseForDark(base: Rgb): Rgb {
  let color = base;
  let guard = 0;
  while (luminance(color) < 0.34 && guard < 12) {
    color = mix(color, WHITE, 0.14);
    guard += 1;
  }
  return color;
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${alpha})`;
}

function onBrand(color: Rgb): string {
  // Ink escuro sobre accents claros, branco sobre accents escuros (contraste AA).
  return luminance(color) > 0.4 ? "#1c0d07" : "#ffffff";
}

function accentBlock(base: Rgb): string {
  const strong = mix(base, BLACK, 0.16);
  const soft = mix(base, WHITE, 0.86);
  return [
    `--ros-brand: ${toHex(base)}`,
    `--ros-brand-action: ${toHex(base)}`,
    `--ros-brand-strong: ${toHex(strong)}`,
    `--ros-brand-soft: ${toHex(soft)}`,
    `--ros-on-brand: ${onBrand(base)}`,
    `--ros-focus-color: ${toHex(base)}`,
    `--ros-highlight: ${rgba(base, 0.14)}`,
    `--ros-shadow-brand: ${rgba(base, 0.3)}`,
    // Ramp/aliases legados que derivam do coral.
    `--ros-color-forest-600: ${toHex(base)}`,
    `--ros-color-forest-700: ${toHex(strong)}`,
    `--ros-color-forest-800: ${toHex(mix(base, BLACK, 0.3))}`,
    `--ros-color-green-500: ${toHex(base)}`,
    `--ros-color-green-400: ${toHex(mix(base, WHITE, 0.18))}`,
    `--ros-color-green-200: ${toHex(mix(base, WHITE, 0.7))}`,
    `--ros-color-green-100: ${toHex(soft)}`,
    `--accent: ${toHex(base)}`,
    `--accent-strong: ${toHex(strong)}`,
    `--accent-soft: ${toHex(soft)}`,
    `--on-accent: ${onBrand(base)}`,
    `--accent-contrast: ${onBrand(base)}`,
    `--warm: ${toHex(base)}`,
    `--warm-soft: ${toHex(soft)}`,
  ].join("; ");
}

function accentBlockDark(base: Rgb): string {
  const dark = raiseForDark(base);
  const strong = mix(dark, WHITE, 0.22);
  return [
    `--ros-brand: ${toHex(dark)}`,
    `--ros-brand-action: ${toHex(dark)}`,
    `--ros-brand-strong: ${toHex(strong)}`,
    `--ros-brand-soft: ${rgba(dark, 0.14)}`,
    `--ros-on-brand: ${onBrand(dark)}`,
    `--ros-focus-color: ${toHex(dark)}`,
    `--ros-highlight: ${rgba(dark, 0.16)}`,
    `--ros-shadow-brand: ${rgba(dark, 0.22)}`,
    `--ros-color-forest-600: ${toHex(dark)}`,
    `--ros-color-forest-700: ${toHex(strong)}`,
    `--ros-color-forest-800: ${toHex(mix(dark, WHITE, 0.34))}`,
    `--ros-color-green-500: ${toHex(dark)}`,
    `--ros-color-green-400: ${toHex(strong)}`,
    `--ros-color-green-200: ${rgba(dark, 0.24)}`,
    `--ros-color-green-100: ${rgba(dark, 0.14)}`,
    `--accent: ${toHex(dark)}`,
    `--accent-strong: ${toHex(strong)}`,
    `--accent-soft: ${rgba(dark, 0.14)}`,
    `--on-accent: ${onBrand(dark)}`,
    `--accent-contrast: ${onBrand(dark)}`,
    `--warm: ${toHex(dark)}`,
    `--warm-soft: ${rgba(dark, 0.14)}`,
  ].join("; ");
}

function ensureStyleEl(): HTMLStyleElement {
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    // Fim do <head>: depois de design-100.css (unlayered) para vencer os pins.
    document.head.appendChild(el);
  } else if (el.parentElement !== document.head || document.head.lastChild !== el) {
    document.head.appendChild(el);
  }
  return el;
}

/** Cor padrão (coral) quando não há personalização. */
export const DEFAULT_ACCENT = "#c63817";

/** Presets sugeridos na tela de personalização. */
export const ACCENT_PRESETS: Array<{ id: string; hex: string }> = [
  { id: "coral", hex: DEFAULT_ACCENT },
  { id: "tangerine", hex: "#e0662f" },
  { id: "amber", hex: "#c68410" },
  { id: "emerald", hex: "#1f7a55" },
  { id: "teal", hex: "#0f766e" },
  { id: "ocean", hex: "#2563a8" },
  { id: "indigo", hex: "#4f52b8" },
  { id: "violet", hex: "#7c4bc0" },
  { id: "magenta", hex: "#b83280" },
  { id: "slate", hex: "#4a5568" },
];

/**
 * Aplica (ou remove) a cor do sistema. Idempotente — pode ser chamado a cada
 * render/save. hex null/vazio/inválido → volta ao coral padrão.
 */
export function applyAccentColor(hex: string | null | undefined): void {
  if (typeof document === "undefined") return;
  const base = hex ? parseHex(hex) : null;
  if (!base) {
    document.getElementById(STYLE_ID)?.remove();
    return;
  }
  const light = `[data-ui-version="2"] { ${accentBlock(base)}; }`;
  // O bloco escuro vive dentro de `@media screen` pelo mesmo motivo dos outros
  // dois lugares que declaram o tema escuro (tokens.css e design-100.css): no
  // papel a folha e branca, e a variante escura do accent e CLAREADA de
  // proposito por `raiseForDark` para legibilidade no charcoal. Deixa-la valer
  // na impressao colocaria a cor mais clara justamente sobre o fundo mais
  // claro. Como esta regra e injetada por ultimo no <head>, ela venceria as
  // outras duas guardas — escopar as outras e esquecer esta nao corrigiria
  // nada. O contrato `print-theme-contract.test.mjs` cobra os tres.
  const dark = `@media screen { [data-theme="dark"] [data-ui-version="2"], [data-theme="dark"][data-ui-version="2"] { ${accentBlockDark(base)}; } }`;
  ensureStyleEl().textContent = `${light}\n${dark}`;
}

/** Prévia da cor derivada (para o seletor mostrar como ficará no accent). */
export function derivePreview(hex: string): {
  brand: string;
  strong: string;
  soft: string;
  onBrand: string;
  brandDark: string;
} | null {
  const base = parseHex(hex);
  if (!base) return null;
  const dark = raiseForDark(base);
  return {
    brand: toHex(base),
    strong: toHex(mix(base, BLACK, 0.16)),
    soft: toHex(mix(base, WHITE, 0.86)),
    onBrand: onBrand(base),
    brandDark: toHex(dark),
  };
}
