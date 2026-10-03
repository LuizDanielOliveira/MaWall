import type { TFunction } from "i18next";
import { getActiveFormatting } from "../../../ui/formatters";

/*
 * Os formatadores da filial, reexportados AQUI para as pastas mais fundas
 * (welcome/, cards/, preview/). Nos testes de comportamento o painel inteiro e
 * montado com `ui/formatters` dublado pelo especificador exato que os
 * arquivos desta pasta usam; um import direto de `../../../../ui/formatters`
 * escaparia do duble e arrastaria o i18n de verdade para dentro do teste.
 */
export {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
} from "../../../ui/formatters";

/*
 * Formatos curtos da area Clientes e promocoes. O valor do cupom mora num
 * bloco estreito ("30%", "R$ 15"): os centavos so aparecem quando existem.
 * A moeda e a regiao sao as da filial (`getActiveFormatting`), nunca as do
 * navegador de quem abre o painel.
 */
export function shortMoney(cents: number): string {
  const { locale, currency } = getActiveFormatting();
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

/** Iniciais para o avatar de uma conta ("Marina S." -> "MS"). */
export function accountInitials(name: string | null, fallback: string): string {
  const source = (name ?? "").trim();
  if (!source) return fallback;
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toLocaleUpperCase() ?? "")
    .join("");
}

/**
 * Razao de contraste WCAG 2.x entre duas cores "#RRGGBB" (1 a 21). A mesma
 * conta de `storefrontReadableInk` (lib/storefront-gradient-presets) e da loja:
 * o editor do banner do Clube mostra o numero, e nao so "legivel".
 */
export function contrastRatio(first: string, second: string): number {
  const luminance = (hex: string) => {
    const [red, green, blue] = [1, 3, 5]
      .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((value) =>
        value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
      );
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  if (!/^#[0-9a-f]{6}$/i.test(first) || !/^#[0-9a-f]{6}$/i.test(second))
    return 1;
  const [light, dark] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  );
  return (light + 0.05) / (dark + 0.05);
}

/** So os digitos de um telefone digitado ("(15) 98877-1020" -> "15988771020"). */
export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** "31/10": dia e mes no relogio e na ordem da filial (o ano fica de fora). */
export function formatDayMonth(value: string | null | undefined): string {
  if (!value) return "";
  const { locale, timeZone } = getActiveFormatting();
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      timeZone,
    }).format(new Date(value));
  } catch {
    return "";
  }
}

/**
 * O rotulo de uma etiqueta de avaliacao ("SABOR" -> "Sabor"). Etiqueta que o
 * catalogo nao conhece (dado antigo, ou uma nova no servidor antes do painel)
 * sai legivel a partir do proprio codigo ("FALTOU_ITEM" -> "Faltou item"),
 * nunca como a chave crua — que estourava o chip e o cartao do quadro.
 */
export function reviewTagLabel(t: TFunction, tag: string): string {
  const plain = tag.toLocaleLowerCase().replace(/_/g, " ");
  return t(`storefrontV5.admin.reviewTag${tag}`, {
    defaultValue: plain.charAt(0).toLocaleUpperCase() + plain.slice(1),
  });
}
