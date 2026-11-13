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
import { isFrozen, sentKeys, type Channel, type Draft, type Line } from "./draft";
import { addressOf, clientMissing, deliveryFee, deliveryNoteRoom, noteSize } from "./entrega";
import type { TableView } from "./mesa";
import { adjustedTotal, adjustMissing, DEFAULT_DISCOUNT_POLICY, discountState, feeState, serviceState, type AdjustPerms, type DiscountPolicy, canRequestApproval } from "./adjust";

export type MissingCode =
  | "finishBuild"
  | "finishHeld"
  | "resolveLines"
  | "customerName"
  | "customerName2"
  | "nameOrPhone"
  | "table"
  | "tableGone"
  | "tableTurned"
  | "tableMoved"
  | "chargeLive"
  | "channelOff"
  | "reopenBill"
  | "reopenBillAsk"
  | "foreignDraft"
  | "product"
  | "otherBrand"
  | "payHow"
  | "receiveHow"
  | "cashReceived"
  | "cashShort"
  | "cardKind"
  | "walletReason"
  | "address"
  | "houseNumber"
  | "approx"
  | "confirmAddress"
  | "quoting"
  | "quoteFailed"
  | "outDecide"
  | "outReason"
  | "changeFor"
  | "changeShort"
  | "changeMax"
  | "intakeLoading"
  | "intakeFailed"
  | "pickBrand"
  | "noteLong"
  | "phoneShort"
  | "adjustDiscount"
  | "approveDiscount"
  | "adjustOff"
  | "approveFee"
  | "approveService";

export type Missing = {
  code: MissingCode;
  /** Valor para o texto (nome do produto aberto, quantidade de linhas). */
  name?: string;
  count?: number;
  /** Teto de troco (entrega). */
  max?: number;
  /** Total (entrega: "troco para R$ X ou mais"). */
  total?: number;
  /** Onde o foco vai quando o operador toca o botao com algo faltando. */
  focus:
    | "build"
    | "lines"
    | "who"
    | "search"
    | "brand"
    | "pay"
    | "cash"
    | "wallet"
    | "phone"
    | "name"
    | "addr"
    | "num"
    | "approx"
    | "confirm"
    | "quote"
    | "out"
    | "reason"
    | "table"
    | "reopen"
    | "foreign"
    | "turn"
    | "channel"
    | "intake"
    | "pickBrand"
    | "note"
    | "adjust";
  /** E coisa do passo 1 (cliente e endereco). */
  client?: boolean;
};

export type RuleContext = {
  /** Produto em montagem agora (nome), se houver. */
  building?: string | null;
  /** `bill.payment.register` (o "Cobrar agora" so existe com ela). */
  canReceive: boolean;
  /** Linhas que nao sao da marca do pedido (contadas fora, pela lente). */
  otherBrandLines?: number;
  /**
   * Sem marca escolhida: linhas que a loja principal nao vende e que sao de
   * duas ou mais marcas (o pedido nao pode sair sem `brandId`).
   */
  mainExcludedLines?: number;
  /** Sem caixa aberto, receber agora pede o motivo da carteira. */
  walletNeeded?: boolean;
  walletReason?: string;
  /** Teto de troco da entrega (`panelChangeLimit(settings, "delivery")`). */
  changeLimit?: number;
  /** Teto do "troco para" no balcao e na retirada (0 = a loja nao registra troco). */
  counterChangeLimit?: number;
  /** A mesa escolhida como o salao a ve agora (W4). */
  mesa?: {
    view: TableView | null;
    /** Conta pedida e a filial nao deixa lancar depois dela. */
    locked: boolean;
    /** `bill.request_payment` e a conta visivel: pode reabrir. */
    canReopen: boolean;
    /** Itens alheios no rascunho da sessao, ainda sem "Enviar junto". */
    foreign: number;
    /**
     * A mesa mudou de atendimento desde a escolha ("turned": outro cliente ou
     * fechada) ou a conta foi para outra mesa ("moved", `turnTo` = a mesa).
     */
    turn?: "turned" | "moved" | null;
    turnTo?: string;
    /** Cobranca viva na conta (maquininha, Pix): nada pode mudar o total. */
    charge?: boolean;
  };
  /**
   * O canal do rascunho nao existe mais para esta pessoa e o rascunho nao pode
   * virar outro (mesa com passo no servidor, ou envio no meio).
   */
  channelOff?: boolean;
  /**
   * O que o servidor anunciou (`intake-context`). Fora de "known", o corpo
   * largaria a observacao do item e a da entrega: o envio espera.
   */
  intake?: "known" | "loading" | "error";
  /**
   * Os ajustes (desconto): o que esta pessoa pode sozinha e se o servidor
   * anunciou o desconto (`order-discount`). Sem o anuncio, o desconto que ja
   * estava no rascunho nunca sai calado: o envio espera tirar.
   */
  adjust?: { perms: AdjustPerms; discount: boolean; fee?: boolean; surcharge?: boolean; service?: boolean; limitPct?: number | null; approvalCents?: number; mesaBase?: number | null };
};

/** Permissoes que nao mexem no total (o total nao depende de quem aprova). */
const TOTAL_PERMS: AdjustPerms = { discount: true, discountHigh: true, fee: true, service: true };

/** A politica do desconto que a filial e o servidor anunciaram (a regra unica: `discountNeedsApproval`). */
function policyOf(ctx: RuleContext): DiscountPolicy {
  return { approvalCents: ctx.adjust?.approvalCents ?? DEFAULT_DISCOUNT_POLICY.approvalCents, limitPct: ctx.adjust?.limitPct ?? null };
}

export const onlyDigits = (value: string) => String(value || "").replace(/\D/g, "");

/**
 * Teto da observacao do pedido: os outros canais guardam 300; a entrega, o
 * que sobra na nota da comanda depois do endereco e do motivo do fora do raio
 * (nunca mais que 200, `deliveryNoteRoom`, A3). Trocar de canal nunca corta o
 * texto: acima do teto, o envio espera o operador encurtar (15/17).
 */
export const noteLimit = (draft: Pick<Draft, "channel" | "address">) =>
  draft.channel === "entrega" ? deliveryNoteRoom(draft) : 300;

/** O servidor guarda o telefone a partir de 8 digitos (com ou sem DDD). */
export const PHONE_MIN_SEND = 8;

export function itemsTotal(lines: readonly Line[]) {
  return lines.reduce((sum, line) => sum + line.unitCents * line.qty, 0);
}

export function itemCount(lines: readonly Line[]) {
  return lines.reduce((sum, line) => sum + line.qty, 0);
}

/** Total do pedido. So a entrega tem taxa (quando a cotacao esta pronta). */
export function totalOf(draft: Pick<Draft, "lines" | "created"> & Partial<Pick<Draft, "channel" | "address" | "adjust">>) {
  if (draft.created) return draft.created.totalCents;
  const fee = draft.channel === "entrega" ? deliveryFee({ channel: "entrega", address: draft.address ?? null }) : null;
  const items = itemsTotal(draft.lines);
  // A mesa fecha a conta na mesa: o desconto e o servico sao da conta.
  if (!draft.adjust || !draft.channel || draft.channel === "mesa") return items + (fee ?? 0);
  return adjustedTotal({
    itemsCents: items,
    quotedFeeCents: fee,
    adjust: draft.adjust,
    perms: TOTAL_PERMS,
    channel: draft.channel,
  }).totalCents;
}

/** Endereco com algo digitado ou escolhido (Esc com so "rua das" guarda). */
function addressTyped(draft: Draft) {
  if (!draft.address) return false;
  const address = addressOf(draft);
  return Boolean(
    address.query.trim() || address.place || address.complement.trim() || address.reference.trim(),
  );
}

/** Algo digitado conta: Esc com so o nome guarda o rascunho. */
export function hasContent(draft: Draft | null | undefined) {
  if (!draft) return false;
  return Boolean(
    draft.lines.length ||
      draft.customer.name.trim() ||
      onlyDigits(draft.customer.phone).length > 2 ||
      draft.note.trim() ||
      addressTyped(draft) ||
      draft.table ||
      draft.held?.length ||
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

/** Entrega: a forma e obrigatoria; dinheiro pede "troco para quanto". */
function deliveryPayMissing(draft: Draft, total: number, max: number | undefined): Missing | null {
  const pay = draft.payment;
  if (!pay.method) return { code: "payHow", focus: "pay" };
  if (pay.method !== "dinheiro") return null;
  if (pay.cashCents == null) return { code: "changeFor", focus: "cash" };
  if (pay.cashCents > 0 && pay.cashCents < total) return { code: "changeShort", total, focus: "cash" };
  if (pay.cashCents > 0 && max != null && pay.cashCents - total > max) {
    return { code: "changeMax", max, focus: "cash" };
  }
  return null;
}

const CLIENT_MISSING: Record<NonNullable<ReturnType<typeof clientMissing>>, Pick<Missing, "code" | "focus">> = {
  phoneOrName: { code: "customerName", focus: "phone" },
  name2: { code: "customerName2", focus: "name" },
  address: { code: "address", focus: "addr" },
  houseNumber: { code: "houseNumber", focus: "num" },
  approx: { code: "approx", focus: "approx" },
  confirmAddress: { code: "confirmAddress", focus: "confirm" },
  quoting: { code: "quoting", focus: "quote" },
  quoteFailed: { code: "quoteFailed", focus: "quote" },
  outDecide: { code: "outDecide", focus: "out" },
  outReason: { code: "outReason", focus: "reason" },
};

/** O que falta no passo 1 da entrega, ja no formato do "Falta". */
export function deliveryClientMissing(draft: Draft): Missing | null {
  const lack = clientMissing(draft);
  if (!lack) return null;
  const entry = CLIENT_MISSING[lack];
  const name = draft.customer.name.trim();
  const code = lack === "name2" && !name ? "customerName" : entry.code;
  return { code, focus: entry.focus, client: true };
}

export function missing(draft: Draft | null, ctx: RuleContext): Missing | null {
  if (!draft) return null;
  if (ctx.building) return { code: "finishBuild", name: ctx.building, focus: "build" };
  // Montagem guardada (Quadro): o pedido nao sai com pizza pela metade.
  if (draft.held?.length && !draft.created) return { code: "finishHeld", count: draft.held.length, focus: "lines" };
  const total = totalOf(draft);
  if (draft.created) {
    const pay = cashMissing(draft, total, "receiveHow");
    if (pay) return pay;
    if (ctx.walletNeeded && (ctx.walletReason ?? "").trim().length < 3) {
      return { code: "walletReason", focus: "wallet" };
    }
    return null;
  }
  // O canal sumiu para esta pessoa e o rascunho nao pode virar outro (mesa com
  // passo no servidor): nada sai daqui (nem consertar linha adianta); o Salao
  // ou o Caixa concluem.
  if (ctx.channelOff) return { code: "channelOff", focus: "channel" };
  // Linha que ja esta no servidor nunca pede conserto (o reducer nem a marca).
  const onServer = sentKeys(draft);
  const bad = draft.lines.filter((line) => line.bad && !onServer.has(line.key)).length;
  if (bad) return { code: "resolveLines", count: bad, focus: "lines" };
  const channel = draft.channel;
  // Telefone comecado e incompleto (1 a 7 digitos): nunca some em silencio.
  const phoneDigits = onlyDigits(draft.customer.phone).length;
  if (channel !== "mesa" && phoneDigits > 0 && phoneDigits < PHONE_MIN_SEND) {
    return { code: "phoneShort", focus: channel === "entrega" ? "phone" : "who", client: channel === "entrega" };
  }
  if (channel === "entrega") {
    const client = deliveryClientMissing(draft);
    if (client) return client;
  }
  if (channel === "mesa") {
    const mesa = draft.table;
    if (!mesa) return { code: "table", focus: "table", client: true };
    const m = ctx.mesa;
    const view = m?.view ?? null;
    const started = Boolean(
      mesa.progress.opened || mesa.progress.resumed || mesa.progress.orderId || mesa.progress.sent.length || mesa.progress.launched?.length,
    );
    // A mesa saiu do alcance (bloqueada, paga, sumiu) antes de qualquer passo.
    if (!started && m && (!view || !view.selectable)) {
      return { code: "tableGone", name: mesa.code, focus: "table", client: true };
    }
    // Os bloqueios da mesa vem ANTES de "um produto" (M3): com a conta travada
    // a sacola vazia nao pede item que nunca vai poder entrar, e o botao leva
    // a saida (reabrir, trocar de mesa), nunca ao cardapio.
    if (m?.turn === "moved") return { code: "tableMoved", name: m.turnTo ?? "", focus: "turn", client: true };
    if (m?.turn === "turned") return { code: "tableTurned", name: mesa.code, focus: "turn", client: true };
    if (m?.charge) return { code: "chargeLive", focus: "table", client: true };
    if (m?.locked && !mesa.reopen && !mesa.progress.resumed) {
      return m.canReopen
        ? { code: "reopenBill", name: mesa.code, focus: "reopen", client: true }
        : { code: "reopenBillAsk", name: mesa.code, focus: "table", client: true };
    }
  }
  if (!draft.lines.length) return { code: "product", focus: "search" };
  // O rascunho alheio nao trava "Ir para os itens" (Q4): vem depois do produto.
  if (channel === "mesa" && draft.table && ctx.mesa?.foreign) {
    return { code: "foreignDraft", count: ctx.mesa.foreign, focus: "foreign", client: true };
  }
  // Observacao que o corpo largaria (o servidor ainda nao disse se a guarda):
  // espera o intake. Congelado reenvia o corpo gravado; a mesa manda sempre.
  if (ctx.intake && ctx.intake !== "known" && channel !== "mesa" && !isFrozen(draft)) {
    const notes = draft.lines.some((line) => line.note.trim()) || (channel === "entrega" && draft.note.trim());
    if (notes) return { code: ctx.intake === "error" ? "intakeFailed" : "intakeLoading", focus: "intake" };
  }
  if (ctx.otherBrandLines) {
    return { code: "otherBrand", count: ctx.otherBrandLines, focus: "brand" };
  }
  if (ctx.mainExcludedLines) {
    return { code: "pickBrand", count: ctx.mainExcludedLines, focus: "pickBrand" };
  }
  const note = noteSize(draft.note);
  const room = noteLimit(draft);
  if (note > room) return { code: "noteLong", count: note - room, focus: "note" };
  // O desconto: maior que os itens de agora trava (nunca corta); passou do que
  // o gerente aprovou pede o gerente de novo (Ajustes, decisao do dono).
  if (channel !== "mesa" && draft.adjust?.discount && !isFrozen(draft)) {
    // Sem `bill.discount.apply` ninguem pede o gerente (contrato 1): o guardado sai.
    if (ctx.adjust && (!ctx.adjust.discount || !canRequestApproval(ctx.adjust.perms))) return { code: "adjustOff", focus: "adjust" };
    const state = discountState(draft.adjust.discount, itemsTotal(draft.lines), ctx.adjust?.perms ?? TOTAL_PERMS, policyOf(ctx));
    const code = adjustMissing(state);
    if (code) return { code, count: state?.cents, focus: "adjust" };
  }
  // A taxa do gerente e o acrescimo: sem o anuncio, nunca saem calados; a
  // taxa sem a aprovacao exata (venceu, ou e de outro valor) pede o gerente.
  if (channel === "entrega" && draft.adjust?.fee && !isFrozen(draft)) {
    if (ctx.adjust && (ctx.adjust.fee === false || !canRequestApproval(ctx.adjust.perms))) return { code: "adjustOff", focus: "adjust" };
    const quoted = deliveryFee({ channel: "entrega", address: draft.address ?? null });
    const fee = feeState(draft.adjust.fee, quoted, ctx.adjust?.perms ?? TOTAL_PERMS);
    if (fee?.reauth) return { code: "approveFee", count: fee.cents, focus: "adjust" };
  }
  if (channel !== "mesa" && draft.adjust?.surcharge && !isFrozen(draft) && ctx.adjust && ctx.adjust.surcharge === false) {
    return { code: "adjustOff", focus: "adjust" };
  }
  // O servico da mesa: sem o anuncio (ou sem `bill.discount.apply`, que a
  // rota pede), nunca sai calado; outro % sem a aprovacao exata pede o gerente.
  if (channel === "mesa" && draft.adjust?.service && !isFrozen(draft)) {
    if (ctx.adjust && (ctx.adjust.service === false || !canRequestApproval(ctx.adjust.perms))) return { code: "adjustOff", focus: "adjust" };
    const service = serviceState(draft.adjust.service, ctx.adjust?.perms ?? TOTAL_PERMS);
    if (service?.reauth) return { code: "approveService", count: service.pct, focus: "adjust" };
  }
  // O desconto da conta da mesa: sobre a conta depois de lancar (a base vem
  // da projecao); sem a base (sem `bill.view`), quem confere e o servidor.
  if (channel === "mesa" && draft.adjust?.discount && !isFrozen(draft)) {
    if (ctx.adjust && (!ctx.adjust.discount || !canRequestApproval(ctx.adjust.perms))) return { code: "adjustOff", focus: "adjust" };
    const base = ctx.adjust?.mesaBase;
    if (typeof base === "number") {
      const state = discountState(draft.adjust.discount, base, ctx.adjust?.perms ?? TOTAL_PERMS, policyOf(ctx));
      const code = adjustMissing(state);
      if (code) return { code, count: state?.cents, focus: "adjust" };
    }
  }
  const name = draft.customer.name.trim();
  if ((channel === "retirada" || channel === "balcao") && name.length === 1) {
    return { code: "customerName2", focus: "who" };
  }
  if (channel === "retirada" && !pickupWhoDone(draft)) {
    return { code: "nameOrPhone", focus: "who" };
  }
  if (channel === "entrega") return deliveryPayMissing(draft, total, ctx.changeLimit);
  if (chargesNow(draft, ctx.canReceive)) {
    const pay = cashMissing(draft, total, "payHow");
    if (pay) return pay;
    if (ctx.walletNeeded && (ctx.walletReason ?? "").trim().length < 3) {
      return { code: "walletReason", focus: "wallet" };
    }
  }
  // A nota que vai na comanda (balcao e retirada): nunca abaixo do total nem
  // com troco acima do teto da loja (#79, #33). O servidor recusaria, ou a
  // comanda diria "valor exato" calada.
  const cap = ctx.counterChangeLimit ?? 0;
  const cash = draft.payment.method === "dinheiro" ? draft.payment.cashCents : null;
  if ((channel === "balcao" || channel === "retirada") && cash) {
    if (cash < total) return { code: "changeShort", total, focus: "cash" };
    if (cap > 0 && cash - total > cap) return { code: "changeMax", max: cap, focus: "cash" };
  }
  return null;
}

export type PrimaryCode =
  | "receive"
  | "chargeAndProduce"
  | "createAndProduce"
  | "createPickup"
  | "createDelivery"
  | "launchTable"
  | "reopenAndLaunch";

export function primaryLabel(draft: Draft, canReceive: boolean, reopening = false): PrimaryCode {
  if (draft.created) return "receive";
  if (draft.channel === "mesa") return reopening ? "reopenAndLaunch" : "launchTable";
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
  // Entrega: o troco que o entregador leva (so com a taxa conhecida).
  const charging =
    draft.created !== null ||
    chargesNow(draft, canReceive) ||
    (draft.channel === "entrega" && deliveryFee(draft) != null);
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
