import { selfStepUpLive } from "./self-step-up";
import { discountNeedsApproval as sharedNeedsApproval, overBranchLimit, type DiscountPolicy } from "../../../components/manager-approval/discount-rule";
/*
 * OS AJUSTES DO PEDIDO (desconto, taxa de entrega, servico da mesa,
 * acrescimo), aprovados pelo dono em 10/11/2026.
 *
 * Dinheiro sempre em centavos inteiros.
 * - Desconto: so sobre os itens, nunca sobre a taxa. O percentual arredonda ao
 *   centavo mais proximo, meio centavo sobe. O caixa da ate R$ 49,99; a partir
 *   de R$ 50 o gerente confirma no aparelho do caixa. Motivo obrigatorio.
 * - Tirar item depois de um desconto em R$ que passa a ser maior que os itens
 *   TRAVA o envio ("Falta: ajustar o desconto"); nada e cortado sozinho.
 * - Taxa de entrega: so o gerente muda, com motivo.
 * - Servico da mesa: o caixa tira os 10% sozinho, com motivo; outro % e do
 *   gerente.
 * - Acrescimo: ate R$ 50, um por pedido.
 *
 * Tudo aqui e puro: a tela so desenha. Comentario sem acento (catraca de i18n).
 */

/** A partir daqui o desconto e do gerente (`FINANCIAL_STEP_UP_DISCOUNT_CENTS`). */
export const DISCOUNT_APPROVAL_CENTS = 5000;
/** Teto do acrescimo (um por pedido). */
export const SURCHARGE_MAX_CENTS = 5000;
/** O servico "outro %" vai de 1 a 20, inteiro. */
export const SERVICE_MAX_PCT = 20;
/** Motivo "Outro": de 3 a 60 letras. */
export const REASON_MIN = 3;
export const REASON_MAX = 60;
export const SURCHARGE_LABEL_MIN = 1;
export const SURCHARGE_LABEL_MAX = 24;
/** Teto da taxa de entrega trocada (contrato 2). */
export const FEE_MAX_CENTS = 50000;

export const REASON_CODES = ["courtesy", "houseError", "frequent", "other"] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export type Reason = { code: ReasonCode | null; other: string };

/**
 * Quem confirmou (o gerente, no aparelho do caixa), e ate quanto. Vale 300 s
 * e UMA vez (contrato 1): `expiresAt` e o fim (ms), quando o servidor diz.
 */
export type Approval = { token: string; byId: string; byName: string; upToCents: number; at: number; expiresAt?: number };

/** A validade do comprovante do gerente (contrato 1). */
export const APPROVAL_TTL_MS = 300_000;

/** O comprovante ainda vale agora? (margem de 10 s para a viagem do envio) */
export function approvalLive(approval: Approval | null | undefined, now: number): boolean {
  if (!approval) return false;
  // O proprio logado (token vazio) vale enquanto o step-up dele vale: um codigo
  // novo renova TODOS os ajustes que ele confirmou (o servidor confere o step-up).
  if (approval.token === "" && selfStepUpLive(approval.byId, now)) return true;
  const end = typeof approval.expiresAt === "number" && Number.isFinite(approval.expiresAt) ? approval.expiresAt : approval.at + APPROVAL_TTL_MS;
  return now < end - 10_000;
}

export type DiscountAdj = {
  mode: "brl" | "pct";
  /** Centavos (brl) ou decimos de % (pct: 12,5% = 125). */
  value: number;
  reason: Reason;
  approval: Approval | null;
  /** O servidor recusou por falta do gerente (`APPROVAL_REQUIRED`): so com o comprovante. */
  force?: boolean;
};
/** `quotedCents`: a cotacao sobre a qual o gerente trocou (mudou o endereco, a troca sai). */
export type FeeAdj = { feeCents: number; reason: Reason; approval: Approval | null; force?: boolean; quotedCents?: number };
/**
 * O servico desta conta: "none" (tirar), "custom" (outro %) ou "house"
 * (voltar ao da casa uma conta que JA tem servico ajustado: `servicePercent:
 * null`, sem motivo nem gerente).
 */
export type ServiceAdj = { mode: "none" | "custom" | "house"; pct: number; reason: Reason; approval: Approval | null };
/**
 * O acrescimo: `label` e o nome que VAI para o servidor e para a comanda;
 * `pick` diz qual opcao (as fixas viajam sempre em pt-BR: "Embalagem", "Taxa
 * extra"; a tela mostra a traducao).
 */
export type SurchargePick = "pack" | "extra" | "other";
export type SurchargeAdj = { label: string; cents: number; pick?: SurchargePick };

/** Os nomes fixos do acrescimo, como o papel imprime (pt-BR em qualquer idioma da tela). */
export const SURCHARGE_NAMES = Object.freeze({ pack: "Embalagem", extra: "Taxa extra" });

/** Nomes que ja sao de outra linha da conta (o servidor recusa: SURCHARGE_NAME_RESERVED). */
const RESERVED_SURCHARGE = ["taxa de entrega", "outros valores do canal"];

export function reservedSurcharge(label: string): boolean {
  const folded = label.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return RESERVED_SURCHARGE.includes(folded);
}

export type Adjustments = {
  discount: DiscountAdj | null;
  fee: FeeAdj | null;
  service: ServiceAdj | null;
  surcharge: SurchargeAdj | null;
};

export const NO_ADJUSTMENTS: Adjustments = Object.freeze({
  discount: null,
  fee: null,
  service: null,
  surcharge: null,
}) as Adjustments;

/** O que a pessoa pode fazer sozinha (permissoes do JWT). */
export type AdjustPerms = {
  /** `bill.discount.apply`: desconto ate R$ 49,99 e tirar o servico. */
  discount: boolean;
  /** `bill.discount.high`: desconto de R$ 50 ou mais sem pedir a outro. */
  discountHigh: boolean;
  /** `delivery.fee.override`: mudar a taxa de entrega. */
  fee: boolean;
  /** `bill.service.adjust`: servico com outro %. */
  service: boolean;
};

/* ------------------------------ numeros ------------------------------- */

/**
 * O % digitado em decimos ("12,5" = 125, "10" = 100). Mais de uma casa
 * arredonda a decimos; vazio ou invalido = 0.
 */
export function parsePct(raw: string): number {
  const text = String(raw ?? "").replace(/[^\d,.]/g, "").replace(",", ".");
  if (!text) return 0;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value * 10) : 0;
}

/** "12,5%", "10%". */
export function pctLabel(tenths: number): string {
  const whole = tenths % 10 === 0;
  return `${whole ? String(tenths / 10) : (tenths / 10).toFixed(1).replace(".", ",")}%`;
}

/** O % de uma base, ao centavo mais proximo, meio centavo para cima. */
export function pctOf(baseCents: number, tenths: number): number {
  return Math.floor((baseCents * tenths + 500) / 1000);
}

/* ------------------------------ desconto ------------------------------ */

export function discountCentsOf(adj: Pick<DiscountAdj, "mode" | "value">, baseCents: number): number {
  return adj.mode === "pct" ? pctOf(baseCents, adj.value) : adj.value;
}

/**
 * O QUE O CAIXA DA SOZINHO (decisao do dono, 11/11/2026: "Gerente pode
 * passar"). `approvalCents` e o teto em R$ do servidor (anunciado no
 * `intake-context`; sem anuncio, R$ 50); `limitPct` e o
 * `defaultDiscountLimitPercent` da filial (% dos ITENS; `null` = nao se sabe).
 */
export type { DiscountPolicy };
export const DEFAULT_DISCOUNT_POLICY: DiscountPolicy = Object.freeze({ approvalCents: DISCOUNT_APPROVAL_CENTS, limitPct: null });

/**
 * A REGRA UNICA do desconto: pede o comprovante do gerente? Sim quando quem
 * esta no teclado nao tem `bill.discount.apply`, quando chega ao teto em R$
 * (o gerente no teclado tambem confirma com o proprio codigo: sem comprovante
 * o servidor pediria o step-up dele) ou quando passa do limite % da filial.
 * Com o comprovante (teto >= desconto), vale ate 100% dos itens.
 */
export function discountNeedsApproval(cents: number, baseCents: number, perms: AdjustPerms, policy: DiscountPolicy = DEFAULT_DISCOUNT_POLICY): boolean {
  return sharedNeedsApproval(cents, baseCents, perms, policy);
}

/** O teto do caixa sozinho em centavos (o menor entre o limite % e o teto em R$ menos 1 centavo). */
export function aloneMaxCents(baseCents: number, policy: DiscountPolicy): number {
  const byMoney = policy.approvalCents - 1;
  return policy.limitPct === null ? byMoney : Math.min(byMoney, limitCents(baseCents, policy.limitPct));
}

/**
 * Comanda vazia (base zero): o % passa do limite da filial? Sem base nao da
 * para pedir o gerente agora (o comprovante seria de R$ 0,00 e venceria no
 * primeiro item); o editor so avisa, e o "Falta" trava o envio depois.
 * `tenths` em decimos de %; o limite com ate 2 casas, comparado em centesimos.
 */
export function emptyPctOverLimit(tenths: number, policy: DiscountPolicy): boolean {
  return policy.limitPct !== null && tenths * 10 > Math.round(policy.limitPct * 100);
}

export { overBranchLimit };

export type DiscountState = {
  cents: number;
  baseCents: number;
  /** Maior que os itens de agora: trava o envio, nunca corta. */
  over: boolean;
  /** Passa do limite da filial (`defaultDiscountLimitPercent`): so com o gerente. */
  overLimit: boolean;
  /** Passou do que o gerente aprovou (ou nunca teve aprovacao): confirmar de novo. */
  reauth: boolean;
  ok: boolean;
};

/**
 * O desconto aplicado, conferido contra os itens de AGORA e contra a validade
 * do comprovante (`now`): o "Falta" pede o gerente antes do envio. `force` =
 * o servidor disse que falta o gerente (`APPROVAL_REQUIRED`).
 */
export function discountState(
  adj: DiscountAdj | null | undefined,
  baseCents: number,
  perms: AdjustPerms,
  policy: DiscountPolicy = DEFAULT_DISCOUNT_POLICY,
  now: number = Date.now(),
): DiscountState | null {
  if (!adj) return null;
  const cents = discountCentsOf(adj, baseCents);
  const over = cents > baseCents;
  const overLimit = !over && policy.limitPct !== null && overBranchLimit(cents, baseCents, policy.limitPct);
  const approved = adj.approval !== null && adj.approval.upToCents >= cents && approvalLive(adj.approval, now);
  const reauth = (Boolean(adj.force) || discountNeedsApproval(cents, baseCents, perms, policy)) && !approved;
  return { cents, baseCents, over, overLimit, reauth, ok: !over && !reauth };
}

/** O teto da filial em centavos (20% de R$ 63,90 = R$ 12,78): o maior que o servidor aceita. */
export function limitCents(baseCents: number, limitPct: number): number {
  let cents = Math.floor((baseCents * limitPct) / 100);
  while (cents > 0 && overBranchLimit(cents, baseCents, limitPct)) cents -= 1;
  return cents;
}

/** O que entra no total: o desconto valido (maior que os itens = 0 no total, e trava). */
export function discountInTotal(state: DiscountState | null): number {
  return state && !state.over ? state.cents : 0;
}

/** O motivo esta completo (o "Outro" pede 3 letras ou mais). */
export function reasonOk(reason: Reason): boolean {
  if (!reason.code) return false;
  if (reason.code !== "other") return true;
  const length = reason.other.trim().length;
  return length >= REASON_MIN && length <= REASON_MAX;
}

export type EditProblem = {
  key:
    | "sayValue"
    | "sayPct"
    | "pctMax"
    | "positive"
    | "emptyCart"
    | "emptyMesa"
    | "overItems"
    | "overLimit"
    | "pickReason"
    | "writeReason"
    | "sameFee"
    | "sayFee"
    | "feeMax"
    | "servicePct"
    | "sameService"
    | "nameSurcharge"
    | "reservedSurcharge"
    | "surchargeMax";
  /** Valor para o texto (a base dos itens, o teto). */
  cents?: number;
  /** O % do limite da filial. */
  pct?: number;
  /** Aviso brando: so aparece depois de tentar aplicar. */
  soft?: boolean;
};

/** O que impede aplicar o desconto que esta no editor (cada aviso em ate 2 linhas). */
export function discountProblem(input: {
  mode: "brl" | "pct";
  cents: number;
  raw: string;
  baseCents: number;
  reason: Reason;
  /** Na Mesa o desconto vale sobre a conta, que so entra na base com item na comanda. */
  mesa?: boolean;
}): EditProblem | null {
  if (!String(input.raw ?? "").trim()) return { key: input.mode === "pct" ? "sayPct" : "sayValue", soft: true };
  if (input.mode === "pct" && parsePct(input.raw) > 1000) return { key: "pctMax" };
  // Comanda vazia: no Balcao, na Retirada e na Entrega o desconto em % ja pode
  // ser posto (ele acompanha os itens que entrarem); o em R$ precisa de item.
  // Na Mesa, sem item a conta nao entra na base (daria 0 e passaria sem o
  // gerente mesmo com a conta cheia): pede um item antes, em R$ ou em %.
  const empty = input.baseCents <= 0;
  if (input.mode === "pct" ? parsePct(input.raw) <= 0 : input.cents <= 0) return { key: "positive" };
  if (empty && input.mesa) return { key: "emptyMesa" };
  if (empty) return input.mode === "pct" ? reasonProblem(input.reason) : { key: "emptyCart" };
  if (input.cents <= 0) return { key: "positive" };
  if (input.cents > input.baseCents) return { key: "overItems", cents: input.baseCents };
  return reasonProblem(input.reason);
}

export function reasonProblem(reason: Reason): EditProblem | null {
  if (reasonOk(reason)) return null;
  return reason.code === "other" ? { key: "writeReason" } : { key: "pickReason", soft: !reason.code };
}

/* --------------------------- taxa de entrega -------------------------- */

export function feeProblem(input: { raw: string; feeCents: number | null; quotedCents: number | null; reason: Reason }): EditProblem | null {
  if (!String(input.raw ?? "").trim() || input.feeCents === null) return { key: "sayFee", soft: true };
  if (input.feeCents === input.quotedCents) return { key: "sameFee" };
  if (input.feeCents > FEE_MAX_CENTS) return { key: "feeMax", cents: FEE_MAX_CENTS };
  return reasonProblem(input.reason);
}

/** A taxa que vale: a do gerente, ou a cotada. */
export function effectiveFee(adj: FeeAdj | null | undefined, quotedCents: number | null): number | null {
  if (quotedCents === null) return null;
  return adj ? adj.feeCents : quotedCents;
}

export type FeeState = {
  cents: number;
  quotedCents: number;
  /** Sem a permissao e sem a aprovacao da taxa EXATA: o gerente confirma de novo. */
  reauth: boolean;
  ok: boolean;
};

/**
 * QUEM PEDE E QUEM PRECISA DO CODIGO (um lugar so; decisoes do dono, 11/11):
 * - so quem tem `bill.discount.apply` pede o codigo (desconto, taxa e servico
 *   nao sao oferecidos sem ela);
 * - taxa trocada e servico com outro % SEMPRE pedem o codigo, de um gerente ou
 *   do proprio logado: a permissao nao dispensa (na conta de um login so, o
 *   codigo e a unica prova de que e o dono em pessoa).
 */
export function canRequestApproval(perms: Pick<AdjustPerms, "discount">): boolean {
  return perms.discount;
}
export const CODE_ALWAYS = Object.freeze({ fee: true, service: true });
export function feeNeedsApproval(perms: AdjustPerms): boolean {
  return CODE_ALWAYS.fee || !perms.fee;
}

/** A taxa trocada, conferida contra quem esta no teclado (nula sem cotacao). */
export function feeState(adj: FeeAdj | null | undefined, quotedCents: number | null, perms: AdjustPerms, now: number = Date.now()): FeeState | null {
  if (!adj || quotedCents === null) return null;
  const approved = adj.approval !== null && adj.approval.upToCents === adj.feeCents && approvalLive(adj.approval, now);
  const reauth = (feeNeedsApproval(perms) || Boolean(adj.force)) && !approved;
  return { cents: adj.feeCents, quotedCents, reauth, ok: !reauth };
}

/** "Metade" da taxa cotada, ao centavo de cima (R$ 7,25 -> R$ 3,63). */
export function halfFee(quotedCents: number): number {
  return Math.ceil(quotedCents / 2);
}

/* ------------------------------ servico ------------------------------- */

/** O % de servico que vale: o do ajuste, ou o da casa. */
export function servicePct(adj: ServiceAdj | null | undefined, housePct: number | null): number | null {
  if (!adj || adj.mode === "house") return housePct;
  return adj.mode === "none" ? 0 : adj.pct;
}

/**
 * Tirar o servico e do caixa (com motivo, `bill.discount.apply`); outro % e
 * do gerente (`bill.service.adjust` ou o comprovante dele, com o % EXATO).
 */
export function serviceNeedsApproval(mode: ServiceAdj["mode"] | "house", perms: AdjustPerms): boolean {
  if (mode !== "custom") return false;
  return CODE_ALWAYS.service || !perms.service;
}

export type ServiceState = {
  pct: number;
  /** Outro % sem a permissao e sem a aprovacao do % exato: o gerente confirma de novo. */
  reauth: boolean;
  ok: boolean;
};

/** O servico ajustado, conferido contra quem esta no teclado. */
export function serviceState(adj: ServiceAdj | null | undefined, perms: AdjustPerms, now: number = Date.now()): ServiceState | null {
  if (!adj) return null;
  const pct = adj.mode === "none" ? 0 : adj.pct;
  if (adj.mode === "house") return { pct, reauth: false, ok: true };
  const approved = adj.approval !== null && adj.approval.upToCents === pct && approvalLive(adj.approval, now);
  const reauth = serviceNeedsApproval(adj.mode, perms) && !approved;
  return { pct, reauth, ok: !reauth };
}

export function serviceProblem(input: { mode: ServiceAdj["mode"] | "house"; raw: string; reason: Reason; housePct?: number | null }): EditProblem | null {
  if (input.mode === "house") return null;
  if (input.mode === "custom") {
    const text = String(input.raw ?? "").trim();
    const pct = Number(text);
    if (!text || !/^\d+$/.test(text) || pct < 1 || pct > SERVICE_MAX_PCT) {
      return { key: "servicePct", soft: !text };
    }
    if (input.housePct != null && pct === input.housePct) return { key: "sameService", pct };
  }
  return reasonProblem(input.reason);
}

/* ------------------------------ acrescimo ----------------------------- */

export function surchargeProblem(input: { label: string; raw: string; cents: number | null }): EditProblem | null {
  const label = input.label.trim();
  if (label.length < SURCHARGE_LABEL_MIN || label.length > SURCHARGE_LABEL_MAX) return { key: "nameSurcharge", soft: !label };
  if (reservedSurcharge(label)) return { key: "reservedSurcharge" };
  if (!String(input.raw ?? "").trim() || input.cents === null) return { key: "sayValue", soft: true };
  if (input.cents <= 0) return { key: "positive" };
  if (input.cents > SURCHARGE_MAX_CENTS) return { key: "surchargeMax", cents: SURCHARGE_MAX_CENTS };
  return null;
}

/* ------------------------------- somas -------------------------------- */

export type AdjustTotals = {
  itemsCents: number;
  discountCents: number;
  /** A taxa que vale (nula fora da entrega ou sem cotacao). */
  feeCents: number | null;
  surchargeCents: number;
  totalCents: number;
  discount: DiscountState | null;
};

/** O total do balcao, da retirada e da entrega com os ajustes. */
export function adjustedTotal(input: {
  itemsCents: number;
  quotedFeeCents: number | null;
  adjust: Adjustments | null | undefined;
  perms: AdjustPerms;
  channel: "balcao" | "retirada" | "entrega" | "mesa";
}): AdjustTotals {
  const adjust = input.adjust ?? NO_ADJUSTMENTS;
  const discount = discountState(adjust.discount, input.itemsCents, input.perms);
  const discountCents = discountInTotal(discount);
  const feeCents = input.channel === "entrega" ? effectiveFee(adjust.fee, input.quotedFeeCents) : null;
  const surchargeCents = input.channel !== "mesa" && adjust.surcharge ? adjust.surcharge.cents : 0;
  return {
    itemsCents: input.itemsCents,
    discountCents,
    feeCents,
    surchargeCents,
    totalCents: Math.max(0, input.itemsCents - discountCents + (feeCents ?? 0) + surchargeCents),
    discount,
  };
}

/** O Falta dos ajustes: desconto maior que os itens, ou o gerente que falta. */
export function adjustMissing(state: DiscountState | null): "adjustDiscount" | "approveDiscount" | null {
  if (!state) return null;
  if (state.over) return "adjustDiscount";
  if (state.reauth) return "approveDiscount";
  return null;
}

/** Quantos ajustes estao valendo neste canal (o "Ajustes · 2" da sacola). */
export function adjustCount(adjust: Adjustments | null | undefined, channel: "balcao" | "retirada" | "entrega" | "mesa"): number {
  const a = adjust ?? NO_ADJUSTMENTS;
  return (
    (a.discount ? 1 : 0) +
    (a.fee && channel === "entrega" ? 1 : 0) +
    (a.service && channel === "mesa" ? 1 : 0) +
    (a.surcharge && channel !== "mesa" ? 1 : 0)
  );
}

/* ------------------------------ comanda ------------------------------- */

/**
 * Os rotulos do papel (comanda, via do caixa), como o servidor imprime
 * (contrato 6): ASCII maiusculo, em portugues em qualquer idioma da tela.
 */
export const PAPER = Object.freeze({
  items: "ITENS",
  discount: "DESCONTO",
  fee: "TAXA DE ENTREGA",
  service: "SERVICO",
  noService: "SEM SERVICO",
  tableBill: "CONTA DA MESA",
  total: "TOTAL",
  approved: "APROVADO",
});

/** O motivo no papel: o nome do motivo do servidor, ou o texto do "Outro". */
export function paperReason(reason: Reason): string {
  switch (reason.code) {
    case "courtesy":
      return "CORTESIA";
    case "houseError":
      return "ERRO DA CASA";
    case "frequent":
      return "CLIENTE FREQUENTE";
    default:
      return asciiUpper(reason.other.trim() || "OUTRO");
  }
}

/** A linha da comanda em ASCII maiusculo, como a termica imprime. */
export function asciiUpper(text: string): string {
  return String(text).normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase();
}
