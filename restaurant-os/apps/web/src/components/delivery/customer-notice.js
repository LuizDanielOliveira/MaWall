/**
 * "Avisar cliente" (B4 camada 1) — as DECISOES, sem React e sem rede.
 *
 * O sistema NAO envia nada. Ele monta um `wa.me` e o operador aperta enviar no
 * WhatsApp dele. Isso e de proposito: nao ha credencial de mensageria neste
 * produto, e um botao que finge enviar seria pior que a ausencia do botao.
 *
 * Cada regra abaixo existe porque a alternativa manda mensagem para o numero
 * errado — e mensagem enviada nao volta:
 *
 *  1. Telefone so vira link quando da para saber QUAL e o numero inteiro.
 *     8 ou 9 digitos sem DDD nao viram link: adivinhar o DDD da filial mandaria
 *     o aviso do pedido de um cliente para um estranho em outra cidade.
 *  2. DDI 55 entra quando falta (10/11 digitos = DDD + numero), e NUNCA por
 *     cima de um numero que ja tem DDI — "5511..." com 55 na frente vira um
 *     numero que nao existe e o operador so descobre depois de enviar.
 *  3. O link de acompanhamento e OPCIONAL na mensagem. Enquanto o token nao
 *     estiver disponivel para o operador (ver `storefrontTrackingUrl`), a
 *     mensagem sai sem link em vez de sair com um link quebrado.
 */

/** Digitos e mais nada: mascara, espaco, parentese e "+" saem fora. */
function onlyDigits(raw) {
  return typeof raw === "string" ? raw.replace(/\D+/g, "") : "";
}

/**
 * Numero pronto para `wa.me` (so digitos, com DDI), ou `null` quando nao da
 * para ter certeza de qual e o numero.
 *
 * - 10 ou 11 digitos: DDD + numero brasileiro -> prefixa 55.
 * - 12 a 15 digitos: ja tem DDI (E.164 aceita ate 15) -> passa direto.
 * - qualquer outro tamanho: `null`. Quem chama NAO oferece o botao.
 */
export function normalizeWhatsAppPhone(raw) {
  const digits = onlyDigits(raw);
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  if (digits.length >= 12 && digits.length <= 15) return digits;
  return null;
}

/**
 * URL de acompanhamento do pedido no app da loja.
 *
 * Formato acordado com a frente B1: `/pedir/<slug>/p/<token>`. Sem `slug` nao
 * existe loja publica e a funcao devolve `null`; sem `token` devolve a loja
 * (util, honesto e nao quebra), porque um `/p/undefined` na mao do cliente e
 * uma pagina de erro assinada pelo restaurante.
 */
export function storefrontTrackingUrl({ origin, slug, token }) {
  if (typeof origin !== "string" || origin.trim().length === 0) return null;
  if (typeof slug !== "string" || slug.trim().length === 0) return null;
  const base = `${origin.trim().replace(/\/+$/, "")}/pedir/${slug.trim()}`;
  if (typeof token !== "string" || token.trim().length === 0) return base;
  return `${base}/p/${token.trim()}`;
}

/**
 * Junta as partes da mensagem descartando as vazias.
 *
 * Existe para que a linha do link possa ser passada como `null` sem deixar
 * duas quebras de linha orfas no meio do texto que o cliente le.
 */
export function joinNoticeLines(lines) {
  return (Array.isArray(lines) ? lines : [])
    .filter((line) => typeof line === "string" && line.trim().length > 0)
    .map((line) => line.trim())
    .join("\n\n");
}

/**
 * `href` do botao "avisar cliente", ou `null` quando o telefone nao permite.
 *
 * `wa.me` abre a conversa NO APARELHO DO OPERADOR com o texto preenchido; o
 * envio depende do gesto dele. Nenhuma mensagem sai daqui.
 */
export function whatsAppNoticeHref({ phone, message }) {
  const target = normalizeWhatsAppPhone(phone);
  if (!target) return null;
  const text = typeof message === "string" ? message.trim() : "";
  if (text.length === 0) return `https://wa.me/${target}`;
  return `https://wa.me/${target}?text=${encodeURIComponent(text)}`;
}
