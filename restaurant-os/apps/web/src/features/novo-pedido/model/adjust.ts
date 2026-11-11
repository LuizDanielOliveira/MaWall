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
export const SURCHARGE_LABEL_MIN = 3;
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
  const end = typeof approval.expiresAt === "number" && Number.isFinite(approval.expiresAt) ? approval.expiresAt : approval.at + APPROVAL_TTL_MS;
  return now < end - 10_000;
}

export type DiscountAdj = {
  mode: "brl" | "pct";
  /** Centavos (brl) ou decimos de % (pct: 12,5% = 125). */
  value: number;
  reason: Reason;
  approval: Approval | null;
};
export type FeeAdj = { feeCents: number; reason: Reason; approval: Approval | null };
export type ServiceAdj = { mode: "none" | "custom"; pct: number; reason: Reason; approval: Approval | null };
export type SurchargeAdj = { label: string; cents: number };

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
 * O desconto pede o comprovante do gerente para quem esta no teclado? De
 * R$ 50 em diante, SEMPRE (o gerente no teclado confirma com o proprio codigo:
 * sem o comprovante o servidor pediria o step-up dele, contrato 2); abaixo,
 * so quem nao tem `bill.discount.apply`.
 */
export function discountNeedsApproval(cents: number, perms: AdjustPerms): boolean {
  if (cents >= DISCOUNT_APPROVAL_CENTS) return true;
  return !perms.discount;
}

export type DiscountState = {
  cents: number;
  baseCents: number;
  /** Maior que os itens de agora: trava o envio, nunca corta. */
  over: boolean;
  /** Passa do limite da filial (`defaultDiscountLimitPercent`): o servidor recusaria. */
  overLimit: boolean;
  /** Passou do que o gerente aprovou (ou nunca teve aprovacao): confirmar de novo. */
  reauth: boolean;
  ok: boolean;
};

/** O desconto aplicado, conferido contra os itens de AGORA. */
export function discountState(
  adj: DiscountAdj | null | undefined,
  baseCents: number,
  perms: AdjustPerms,
  limitPct: number | null = null,
): DiscountState | null {
  if (!adj) return null;
  const cents = discountCentsOf(adj, baseCents);
  const over = cents > baseCents;
  const overLimit = !over && limitPct !== null && cents > limitCents(baseCents, limitPct);
  const approved = adj.approval !== null && adj.approval.upToCents >= cents;
  const reauth = discountNeedsApproval(cents, perms) && !approved;
  return { cents, baseCents, over, overLimit, reauth, ok: !over && !overLimit && !reauth };
}

/** O teto da filial em centavos (20% de R$ 63,90 = R$ 12,78), para baixo. */
export function limitCents(baseCents: number, limitPct: number): number {
  return Math.floor((baseCents * limitPct) / 100);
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
  /** O limite da filial em % (`defaultDiscountLimitPercent`), quando se sabe. */
  limitPct?: number | null;
}): EditProblem | null {
  if (!String(input.raw ?? "").trim()) return { key: input.mode === "pct" ? "sayPct" : "sayValue", soft: true };
  if (input.mode === "pct" && parsePct(input.raw) > 1000) return { key: "pctMax" };
  if (input.cents <= 0) return { key: "positive" };
  if (input.cents > input.baseCents) return { key: "overItems", cents: input.baseCents };
  if (input.limitPct != null && input.cents > limitCents(input.baseCents, input.limitPct)) {
    return { key: "overLimit", cents: limitCents(input.baseCents, input.limitPct), pct: input.limitPct };
  }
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

/** A taxa trocada, conferida contra quem esta no teclado (nula sem cotacao). */
export function feeState(adj: FeeAdj | null | undefined, quotedCents: number | null, perms: AdjustPerms): FeeState | null {
  if (!adj || quotedCents === null) return null;
  const approved = adj.approval !== null && adj.approval.upToCents === adj.feeCents;
  const reauth = !perms.fee && !approved;
  return { cents: adj.feeCents, quotedCents, reauth, ok: !reauth };
}

/** "Metade" da taxa cotada, ao centavo de cima (R$ 7,25 -> R$ 3,63). */
export function halfFee(quotedCents: number): number {
  return Math.ceil(quotedCents / 2);
}

/* ------------------------------ servico ------------------------------- */

/** O % de servico que vale: o do ajuste, ou o da casa. */
export function servicePct(adj: ServiceAdj | null | undefined, housePct: number | null): number | null {
  if (!adj) return housePct;
  return adj.mode === "none" ? 0 : adj.pct;
}

/**
 * Tirar o servico e do caixa (com motivo, `bill.discount.apply`); outro % e
 * do gerente (`bill.service.adjust` ou o comprovante dele, com o % EXATO).
 */
export function serviceNeedsApproval(mode: ServiceAdj["mode"] | "house", perms: AdjustPerms): boolean {
  if (mode !== "custom") return false;
  return !perms.service;
}

export type ServiceState = {
  pct: number;
  /** Outro % sem a permissao e sem a aprovacao do % exato: o gerente confirma de novo. */
  reauth: boolean;
  ok: boolean;
};

/** O servico ajustado, conferido contra quem esta no teclado. */
export function serviceState(adj: ServiceAdj | null | undefined, perms: AdjustPerms): ServiceState | null {
  if (!adj) return null;
  const pct = adj.mode === "none" ? 0 : adj.pct;
  const approved = adj.approval !== null && adj.approval.upToCents === pct;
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
  if (state.over || state.overLimit) return "adjustDiscount";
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
