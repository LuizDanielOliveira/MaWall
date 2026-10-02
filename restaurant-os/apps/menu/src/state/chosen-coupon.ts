/**
 * O CUPOM ESCOLHIDO ATRAVESSA O RECARREGAR DA ABA (02/10/2026).
 *
 * O dono, depois da correcao do cadastro: "o problema do cupom estava em
 * aparelhos que nao tinham conta ... que nao tinham feito ainda seu primeiro
 * pedido! isso precisa ser mt bem feito". O cupom escolhido morava SO na
 * memoria da tela. A sacola ja sobrevivia ao recarregar (localStorage), o
 * cupom nao: um puxar-para-atualizar, a aba que o iPhone descarta enquanto a
 * pessoa vai buscar a senha, o recarregar depois de um deploy — e o
 * boas-vindas sumia calado, com a sacola cheia pelo preco inteiro. E o pop-up
 * que o ofereceu nao volta por 30 dias (`welcome-visit.ts`): o cliente novo,
 * exatamente quem o cupom existe para atrair, ficava sem ele e sem saber.
 *
 * O QUE FICA GUARDADO: so o CODIGO, ja normalizado, e quando foi escolhido.
 * E metadado publico de campanha — nada de pessoa, sessao, pedido ou
 * pagamento —, em `sessionStorage`: morre com a aba (a escolha e da visita, nao
 * do aparelho) e nunca viaja para outra loja (a chave leva o slug).
 *
 * O QUE NAO MUDA: guardar nao aplica nada. Restaurado, o cupom volta como
 * "conferindo" e a cotacao decide de novo (aplicado, recusado com o motivo,
 * ou sem efeito) — o desconto continua saindo so do token assinado. Sai pelos
 * mesmos caminhos de sempre: "Remover", pedido concluido, parede da mesa,
 * "esquecer este aparelho".
 *
 * Storage bloqueado (modo privado, cota) nunca derruba a loja: ler devolve
 * vazio e gravar nao faz nada — o comportamento de antes.
 */
import { normalizeCouponCode } from "./coupon.ts";

type ChoiceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Uma visita, nao uma semana: escolha velha numa aba esquecida nao volta. */
export const CHOSEN_COUPON_TTL_MS = 6 * 60 * 60 * 1000;
/** O relogio do aparelho pode voltar uns minutos (NTP): isso nao apaga a escolha. */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

const key = (slug: string) => `shop:coupon-choice:v1:${encodeURIComponent(slug)}`;

function tabStorage(): ChoiceStorage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** O codigo escolhido nesta aba para esta loja, ou `""`. */
export function readChosenCoupon(
  slug: string | null,
  storage: ChoiceStorage | null = tabStorage(),
  now = Date.now(),
): string {
  if (!slug || !storage || !Number.isFinite(now)) return "";
  try {
    const raw = storage.getItem(key(slug));
    if (!raw || raw.length > 256) return "";
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return "";
    const row = saved as Record<string, unknown>;
    const code = typeof row.code === "string" ? row.code : "";
    if (
      row.v !== 1 ||
      !code ||
      normalizeCouponCode(code) !== code ||
      typeof row.at !== "number" ||
      !Number.isFinite(row.at) ||
      row.at > now + CLOCK_SKEW_MS ||
      now - row.at >= CHOSEN_COUPON_TTL_MS
    ) {
      return "";
    }
    return code;
  } catch {
    return "";
  }
}

/** Grava a escolha (ou a apaga, com `""`). Nunca lanca. */
export function writeChosenCoupon(
  slug: string | null,
  code: string,
  storage: ChoiceStorage | null = tabStorage(),
  now = Date.now(),
): void {
  if (!slug || !storage) return;
  const normalized = normalizeCouponCode(code);
  try {
    if (!normalized) storage.removeItem(key(slug));
    else storage.setItem(key(slug), JSON.stringify({ v: 1, code: normalized, at: now }));
  } catch {
    /* Armazenamento negado: o cupom vive so na memoria, como antes. */
  }
}
