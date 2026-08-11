/** Numero pronto para `wa.me` (digitos + DDI), ou `null` se for insuficiente. */
export function normalizeWhatsAppPhone(
  raw: string | null | undefined,
): string | null;

/** `/pedir/<slug>/p/<token>` (ou `/pedir/<slug>` sem token; `null` sem slug). */
export function storefrontTrackingUrl(input: {
  origin: string | null | undefined;
  slug: string | null | undefined;
  token?: string | null;
}): string | null;

/** Junta as partes da mensagem descartando vazias, com linha em branco entre elas. */
export function joinNoticeLines(
  lines: Array<string | null | undefined>,
): string;

/** `href` do `wa.me` com o texto pronto, ou `null` quando o telefone nao serve. */
export function whatsAppNoticeHref(input: {
  phone: string | null | undefined;
  message: string;
}): string | null;
