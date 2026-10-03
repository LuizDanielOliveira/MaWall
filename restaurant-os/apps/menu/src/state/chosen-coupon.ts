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

/*
 * O CUPOM QUE SAIU POR PRAZO (onda R3, UX m10). Depois de 6 h a escolha deixa
 * de voltar, e ate a R3 isso acontecia calado: a pessoa abria a sacola e o
 * desconto simplesmente nao estava la. A R0 recusou avisar ao abrir a pagina
 * (ruido); o lugar certo e o espaco do cupom na sacola. Por isso a escolha
 * vencida nao e apagada: muda de chave e fica ate 24 h depois do vencimento,
 * para a sacola dizer UMA vez "saiu da sacola depois de 6 h · Aplicar de novo".
 * So o codigo e o instante — o mesmo metadado publico da escolha.
 */
const expiredKey = (slug: string) => `shop:coupon-expired:v1:${encodeURIComponent(slug)}`;
/** Por quanto tempo depois de vencer a escolha ainda vale o aviso. */
export const EXPIRED_COUPON_NOTICE_MS = 24 * 60 * 60 * 1000;

/** `{ code, at }` de um registro valido, ou `null` (forma estranha nao vira frase). */
function parseChoice(raw: string | null, now: number): { code: string; at: number } | null {
  if (!raw || raw.length > 256) return null;
  const saved: unknown = JSON.parse(raw);
  if (!saved || typeof saved !== "object") return null;
  const row = saved as Record<string, unknown>;
  const code = typeof row.code === "string" ? row.code : "";
  if (
    row.v !== 1 ||
    !code ||
    normalizeCouponCode(code) !== code ||
    typeof row.at !== "number" ||
    !Number.isFinite(row.at) ||
    row.at > now + CLOCK_SKEW_MS
  ) {
    return null;
  }
  return { code, at: row.at };
}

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
    const choice = parseChoice(storage.getItem(key(slug)), now);
    if (!choice || now - choice.at >= CHOSEN_COUPON_TTL_MS) return "";
    return choice.code;
  } catch {
    return "";
  }
}

/**
 * O codigo que saiu da sacola POR PRAZO ha menos de 24 h, ou `""`. So le:
 * quem mostra o aviso apaga o registro com `forgetExpiredChosenCoupon`.
 */
export function readExpiredChosenCoupon(
  slug: string | null,
  storage: ChoiceStorage | null = tabStorage(),
  now = Date.now(),
): string {
  if (!slug || !storage || !Number.isFinite(now)) return "";
  try {
    const choice = parseChoice(storage.getItem(expiredKey(slug)), now);
    if (!choice) return "";
    const expiredFor = now - (choice.at + CHOSEN_COUPON_TTL_MS);
    return expiredFor >= 0 && expiredFor < EXPIRED_COUPON_NOTICE_MS ? choice.code : "";
  } catch {
    return "";
  }
}

/** O aviso ja foi dado (ou a pessoa reaplicou/dispensou): sai o registro. */
export function forgetExpiredChosenCoupon(
  slug: string | null,
  storage: ChoiceStorage | null = tabStorage(),
): void {
  if (!slug || !storage) return;
  try {
    storage.removeItem(expiredKey(slug));
  } catch {
    /* Armazenamento negado: nao havia aviso a guardar. */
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
    if (!normalized) {
      /*
       * Apagar a escolha VENCIDA guarda o aviso (m10): e o App que apaga, com
       * `""`, logo que a aba volta e a leitura nao devolve nada. Escolha ainda
       * valida que sai ("Remover", pedido feito, mesa) nao vira aviso nenhum.
       */
      let previous: { code: string; at: number } | null = null;
      try {
        previous = parseChoice(storage.getItem(key(slug)), now);
      } catch {
        previous = null;
      }
      if (previous && now - previous.at >= CHOSEN_COUPON_TTL_MS &&
        now - (previous.at + CHOSEN_COUPON_TTL_MS) < EXPIRED_COUPON_NOTICE_MS) {
        storage.setItem(expiredKey(slug), JSON.stringify({ v: 1, code: previous.code, at: previous.at }));
      }
      storage.removeItem(key(slug));
    } else {
      storage.setItem(key(slug), JSON.stringify({ v: 1, code: normalized, at: now }));
      // Uma escolha nova encerra a conversa sobre a antiga.
      storage.removeItem(expiredKey(slug));
    }
  } catch {
    /* Armazenamento negado: o cupom vive so na memoria, como antes. */
  }
}
