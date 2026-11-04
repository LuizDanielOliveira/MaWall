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
 *
 * AS PRIMITIVAS DE COR SAO EXPORTADAS de proposito. O storefront publico
 * (`apps/menu`) pinta o accent da filial na paleta dele e precisa exatamente
 * desta matematica: luminancia WCAG e as derivacoes de strong/soft/on-brand.
 * Copia-la para la criaria duas verdades sobre "qual texto e legivel sobre
 * esta cor", e a que estivesse errada so apareceria no aparelho de um cliente
 * que nunca reclama: ele fecha a aba. So as funcoes PURAS atravessam; o
 * `applyAccentColor` (que escreve no `<head>` do admin) continua exclusivo
 * daqui.
 *
 * Comentario sem acento a partir daqui de proposito: a catraca de i18n
 * (`scripts/check-i18n-adoption.mjs`) conta caractere acentuado por arquivo em
 * apps/web INCLUSIVE dentro de comentario, e o numero nunca pode subir.
 */

const STYLE_ID = "ros-accent-runtime";

export type Rgb = { r: number; g: number; b: number };

export function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const int = parseInt(match[1], 16);
  return { r: (int >> 16) & 255, g: (int >> 8) & 255, b: int & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  const h = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

export const WHITE: Rgb = { r: 255, g: 255, b: 255 };
export const BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** Luminância relativa (WCAG) para decidir o contraste do texto sobre o accent. */
export function luminance({ r, g, b }: Rgb): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Sobe a cor até uma luminância mínima para legibilidade no charcoal do dark. */
export function raiseForDark(base: Rgb): Rgb {
  let color = base;
  let guard = 0;
  while (luminance(color) < 0.34 && guard < 12) {
    color = mix(color, WHITE, 0.14);
    guard += 1;
  }
  return color;
}

export function rgba(color: Rgb, alpha: number): string {
  return `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${alpha})`;
}

/*
 * `onBrand` — o limiar de luminancia 0,4 — foi REMOVIDO em 16/08/2026. Ele
 * decidia a tinta por um palpite em vez de medir, e reprovava toda uma faixa de
 * accent (ver `onBrandAccessible` logo abaixo). Nao ficou uma versao "legada"
 * por perto: funcao errada que continua ao alcance da mao volta a ser chamada.
 */

/** Razao de contraste WCAG 2.x entre duas cores opacas. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = luminance(a);
  const second = luminance(b);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Candidatos de texto sobre o accent, na ordem em que a marca prefere.
 *
 * A tinta quente vem primeiro porque a familia mais comum de accent de
 * restaurante e laranja/vermelho, e preto puro sobre ela fica duro. O preto e o
 * ultimo recurso, e existe porque sem ele HA uma faixa de accent onde nenhuma
 * das duas primeiras chega a 4,5:1 (a tinta ainda e clara demais e o branco ja
 * e escuro demais). Nao e hipotese: cinza #797979 cai exatamente ali.
 */
const ON_BRAND_CANDIDATES = ["#1c0d07", "#ffffff", "#000000"] as const;

/**
 * Texto legivel sobre o accent: o primeiro candidato que MEDE 4,5:1 ou mais.
 *
 * PASSOU A SER O UNICO CAMINHO em 16/08/2026. Ela ja existia, medida e testada,
 * ao lado de `onBrand` — o limiar de luminancia 0,4 — e nao era usada, porque
 * trocar o limiar repinta o texto de todo accent medio ja configurado e aquilo
 * "nao era daquela frente". Passou a ser: o redesenho do Comando do turno
 * comecou por uma medicao de 2,44:1 no proprio botao principal da tela.
 *
 * O limiar simples ERRA por construcao. Um accent tangerina (`#e0662f`,
 * luminancia 0,26) fica abaixo de 0,4, recebe texto BRANCO, mede 3,44:1 e
 * reprova; o coral do modo escuro (`#ff6b4a`, luminancia 0,32) cai no mesmo
 * buraco e mede 2,8:1. Quem escolhe amarelo recebe pior ainda. A cor de fundo
 * escolhida pela filial continua exatamente a mesma — o que muda e a tinta por
 * cima dela, e so onde ela estava ilegivel.
 */
export function onBrandAccessible(color: Rgb, alsoOn: Rgb = color): string {
  // `alsoOn`: o mesmo texto fica sobre o tom forte (hover), e ambar passa na base
  // e reprova nele se a tinta for medida so numa das duas.
  for (const candidate of ON_BRAND_CANDIDATES) {
    const parsed = parseHex(candidate);
    if (
      parsed &&
      contrastRatio(parsed, color) >= 4.5 &&
      contrastRatio(parsed, alsoOn) >= 4.5
    ) {
      return candidate;
    }
  }
  // Inalcancavel: preto contra qualquer cor passa dos 4,5:1 sempre que o branco
  // nao passa. O `return` existe para o tipo, nao para o caso.
  return ON_BRAND_CANDIDATES[ON_BRAND_CANDIDATES.length - 1];
}

function accentBlock(base: Rgb): string {
  const strong = mix(base, BLACK, 0.16);
  const soft = mix(base, WHITE, 0.86);
  return [
    `--ros-brand: ${toHex(base)}`,
    `--ros-brand-action: ${toHex(base)}`,
    `--ros-brand-strong: ${toHex(strong)}`,
    `--ros-brand-soft: ${toHex(soft)}`,
    `--ros-on-brand: ${onBrandAccessible(base, strong)}`,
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
    `--on-accent: ${onBrandAccessible(base, strong)}`,
    `--accent-contrast: ${onBrandAccessible(base, strong)}`,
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
    `--ros-on-brand: ${onBrandAccessible(dark)}`,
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
    `--on-accent: ${onBrandAccessible(dark)}`,
    `--accent-contrast: ${onBrandAccessible(dark)}`,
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
let branchAccent: string | null = null;
let brandAccent: string | null = null;

/** A cor da filial. Com marca ativa, a da marca continua pintada por cima. */
export function applyAccentColor(hex: string | null | undefined): void {
  branchAccent = hex ?? null;
  previewAccentColor(brandAccent ?? branchAccent);
}

/** A cor da marca ativa no painel; `null` volta para a cor da filial. */
export function applyBrandAccent(hex: string | null | undefined): void {
  brandAccent = hex ?? null;
  previewAccentColor(brandAccent ?? branchAccent);
}

/** Previa do painel de cor: mostra a escolha mesmo com marca ativa. */
export function previewAccentColor(hex: string | null | undefined): void {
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
    onBrand: onBrandAccessible(base),
    brandDark: toHex(dark),
  };
}
