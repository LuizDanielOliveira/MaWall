/*
 * AS REGRAS DO NOVO PEDIDO: o que falta, o rotulo do botao, os totais.
 *
 * Porta pura de `missing()`, `primaryLabel()`, `clientDone()` e `step1Done()`
 * do prototipo aprovado (`design6/src/5-state.js`). A tela traduz o codigo
 * (`novoPedido.missing.<code>`); aqui so a decisao, para o teste ler.
 *
 * O "Falta" diz UMA coisa por vez, na ordem em que o operador resolve com o
 * cliente na frente: terminar a montagem aberta, resolver linha recusada,
 * cliente, itens, marca, pagamento. O botao nunca fica mudo: ou ele envia,
 * ou o "Falta" diz o que impede (N12: "Falta: nome do cliente", nunca
 * "telefone e nome").
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Channel, Draft, Line } from "./draft";

export type MissingCode =
  | "finishBuild"
  | "resolveLines"
  | "customerName"
  | "customerName2"
  | "nameOrPhone"
  | "table"
  | "product"
  | "otherBrand"
  | "payHow"
  | "receiveHow"
  | "cashReceived"
  | "cashShort"
  | "cardKind"
  | "walletReason";

export type Missing = {
  code: MissingCode;
  /** Valor para o texto (nome do produto aberto, quantidade de linhas). */
  name?: string;
  count?: number;
  /** Onde o foco vai quando o operador toca o botao com algo faltando. */
  focus: "build" | "lines" | "who" | "search" | "brand" | "pay" | "cash" | "wallet";
};

export type RuleContext = {
  /** Produto em montagem agora (nome), se houver. */
  building?: string | null;
  /** `bill.payment.register` (o "Cobrar agora" so existe com ela). */
  canReceive: boolean;
  /** Linhas que nao sao da marca do pedido (contadas fora, pela lente). */
  otherBrandLines?: number;
  /** Sem caixa aberto, receber agora pede o motivo da carteira. */
  walletNeeded?: boolean;
  walletReason?: string;
};

export const onlyDigits = (value: string) => String(value || "").replace(/\D/g, "");

export function itemsTotal(lines: readonly Line[]) {
  return lines.reduce((sum, line) => sum + line.unitCents * line.qty, 0);
}

export function itemCount(lines: readonly Line[]) {
  return lines.reduce((sum, line) => sum + line.qty, 0);
}

/** Total do pedido. No balcao e na retirada nao ha taxa. */
export function totalOf(draft: Pick<Draft, "lines" | "created">) {
  return draft.created ? draft.created.totalCents : itemsTotal(draft.lines);
}

/** Algo digitado conta: Esc com so o nome guarda o rascunho. */
export function hasContent(draft: Draft | null | undefined) {
  if (!draft) return false;
  return Boolean(
    draft.lines.length ||
      draft.customer.name.trim() ||
      onlyDigits(draft.customer.phone).length > 2 ||
      draft.note.trim() ||
      draft.address ||
      draft.table ||
      draft.created,
  );
}

/** Balcao com "Cobrar agora" (o caixa recebe logo depois de criar). */
export function chargesNow(draft: Draft, canReceive: boolean) {
  return draft.channel === "balcao" && draft.payment.mode === "agora" && canReceive;
}

/** Retirada: um dos dois basta (nome com 2 letras ou telefone com DDD). */
export function pickupWhoDone(draft: Draft) {
  return (
    draft.customer.name.trim().length >= 2 ||
    onlyDigits(draft.customer.phone).length >= 10
  );
}

function cashMissing(draft: Draft, total: number, word: "payHow" | "receiveHow"): Missing | null {
  const pay = draft.payment;
  if (!pay.method) return { code: word, focus: "pay" };
  if (pay.method === "cartao" && !pay.cardKind) return { code: "cardKind", focus: "pay" };
  if (pay.method === "dinheiro" && pay.cashCents == null) {
    return { code: "cashReceived", focus: "cash" };
  }
  if (pay.method === "dinheiro" && pay.cashCents && pay.cashCents > 0 && pay.cashCents < total) {
    return { code: "cashShort", focus: "cash" };
  }
  return null;
}

export function missing(draft: Draft | null, ctx: RuleContext): Missing | null {
  if (!draft) return null;
  if (ctx.building) return { code: "finishBuild", name: ctx.building, focus: "build" };
  const total = totalOf(draft);
  if (draft.created) {
    const pay = cashMissing(draft, total, "receiveHow");
    if (pay) return pay;
    if (ctx.walletNeeded && (ctx.walletReason ?? "").trim().length < 3) {
      return { code: "walletReason", focus: "wallet" };
    }
    return null;
  }
  const bad = draft.lines.filter((line) => line.bad).length;
  if (bad) return { code: "resolveLines", count: bad, focus: "lines" };
  const channel = draft.channel;
  if (channel === "mesa" && !draft.table) return { code: "table", focus: "who" };
  if (!draft.lines.length) return { code: "product", focus: "search" };
  if (ctx.otherBrandLines) {
    return { code: "otherBrand", count: ctx.otherBrandLines, focus: "brand" };
  }
  const name = draft.customer.name.trim();
  if ((channel === "retirada" || channel === "balcao") && name.length === 1) {
    return { code: "customerName2", focus: "who" };
  }
  if (channel === "retirada" && !pickupWhoDone(draft)) {
    return { code: "nameOrPhone", focus: "who" };
  }
  if (channel === "entrega" && name.length < 2) {
    return { code: name ? "customerName2" : "customerName", focus: "who" };
  }
  if (chargesNow(draft, ctx.canReceive)) {
    const pay = cashMissing(draft, total, "payHow");
    if (pay) return pay;
    if (ctx.walletNeeded && (ctx.walletReason ?? "").trim().length < 3) {
      return { code: "walletReason", focus: "wallet" };
    }
  }
  return null;
}

export type PrimaryCode =
  | "receive"
  | "chargeAndProduce"
  | "createAndProduce"
  | "createPickup"
  | "createDelivery"
  | "launchTable";

export function primaryLabel(draft: Draft, canReceive: boolean): PrimaryCode {
  if (draft.created) return "receive";
  if (draft.channel === "mesa") return "launchTable";
  if (draft.channel === "balcao") {
    return chargesNow(draft, canReceive) ? "chargeAndProduce" : "createAndProduce";
  }
  if (draft.channel === "retirada") return "createPickup";
  return "createDelivery";
}

/**
 * Troco: o valor que o caixa devolve (o maior numero da sacola, M4). So existe
 * com dinheiro e valor recebido acima do total.
 */
export function changeDue(draft: Draft, canReceive: boolean): number {
  const pay = draft.payment;
  if (pay.method !== "dinheiro" || !pay.cashCents) return 0;
  const charging = draft.created !== null || chargesNow(draft, canReceive);
  if (!charging) return 0;
  const total = totalOf(draft);
  return pay.cashCents > total ? pay.cashCents - total : 0;
}

/**
 * Notas sugeridas para o valor recebido no balcao: a proxima de 10, 50, 100 e
 * 200 acima do total, ate tres (R$ 44,90 vira 50, 100 e 200; B3).
 */
export function receivedChips(totalCents: number): number[] {
  if (!(totalCents > 0)) return [];
  const found: number[] = [];
  for (const step of [1_000, 5_000, 10_000, 20_000]) {
    const note = Math.ceil((totalCents + 1) / step) * step;
    if (note > totalCents && !found.includes(note)) found.push(note);
  }
  return found.sort((a, b) => a - b).slice(0, 3);
}

/** O valor que vai para `registerBillPayment` (Q1 das decisoes). */
export function cashAmountToRegister(
  totalCents: number,
  cashCents: number | null,
  allowOverpayment: boolean,
): number {
  if (!cashCents || cashCents <= totalCents) return totalCents;
  return allowOverpayment ? cashCents : totalCents;
}

export const CHANNEL_HAS_STEP1: Record<Channel, boolean> = {
  balcao: false,
  retirada: false,
  entrega: true,
  mesa: true,
};
