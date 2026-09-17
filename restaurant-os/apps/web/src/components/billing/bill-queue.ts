/*
 * A CONTA E UMA FILA DE DINHEIRO QUE AINDA NAO ENTROU.
 *
 * Ate 17/09/2026 a tela era uma lista do PERIODO com seis contadores em cima.
 * O defeito que essa forma escondia foi medido na filial do dono: o cartao
 * "Em aberto" mostrava saldo devido e a lista abaixo dele vinha VAZIA. Nao era
 * contradicao — era a janela: a lista filtra `createdAt >= hoje`, e o dinheiro
 * estava em contas abertas ha 62 dias. A tela dizia "ha dinheiro a receber" e
 * nao mostrava de quem.
 *
 * Aqui mora a regra que ordena a fila, FORA do React: dada uma conta e o
 * relogio, qual e o motivo dela ainda estar viva, em que faixa ela cai e ha
 * quanto tempo espera. Sem JSX, sem i18n, sem `Date.now()` implicito — o
 * relogio entra por parametro, entao o teste descreve o tempo em vez de
 * esperar por ele.
 *
 * O QUE ESTE MODULO NAO FAZ, DE PROPOSITO: somar dinheiro. A soma do que se
 * deve vem inteira do servidor (`GET /bills/outstanding`), sem recorte e sem
 * pagina. Derivar o saldo da lista foi exatamente o defeito corrigido em
 * 03/09/2026 (`billing-outstanding-contract.test.mjs`), e uma funcao util aqui
 * seria o convite para reintroduzi-lo.
 */
import type { Bill } from "../../lib/api";

/** Faixas da fila, na ordem em que aparecem na tela. */
export const BILL_BANDS = ["now", "closing", "open", "done"] as const;
export type BillBand = (typeof BILL_BANDS)[number];

/**
 * Motivo pelo qual a conta ainda esta viva. A ordem desta lista E a
 * prioridade: dinheiro a devolver vence cliente esperando a maquininha, que
 * vence conta pela metade, que vence a conta que ninguem fechou.
 */
export const BILL_REASONS = [
  "overpaid",
  "requested",
  "partial",
  "forgotten",
  "closing",
  "open",
  "settled",
] as const;
export type BillReason = (typeof BILL_REASONS)[number];

const REASON_RANK = new Map<BillReason, number>(
  BILL_REASONS.map((reason, index) => [reason, index]),
);

const REASON_BAND: Record<BillReason, BillBand> = {
  overpaid: "now",
  requested: "now",
  partial: "now",
  forgotten: "now",
  closing: "closing",
  open: "open",
  settled: "done",
};

/**
 * ESPERA QUE JA E ATRASO: 25 MINUTOS.
 *
 * O numero nao e novo — `BillCard` ja pintava de vermelho a conta pedida ha 25
 * minutos ou mais, e essa regra vivia solta dentro do componente. Aqui ela fica
 * nomeada, e a fila inteira passa a usar a mesma.
 */
export const LATE_WAIT_MINUTES = 25;

/**
 * CONTA ESQUECIDA: DOZE HORAS.
 *
 * O mesmo corte da sessao esquecida em `table-urgency.ts`, e pela mesma razao:
 * doze horas nao existe em restaurante nenhum. Duas horas acusaria um jantar
 * longo; doze horas so acontece quando ninguem fechou. O caso real: contas
 * vivas ha 62 dias, invisiveis na tela e responsaveis por um saldo "Em aberto"
 * sem nenhuma conta na lista.
 */
export const FORGOTTEN_BILL_MINUTES = 12 * 60;

export type BillQueueEntry = {
  readonly bill: Bill;
  readonly band: BillBand;
  readonly reason: BillReason;
  /** Minutos desde o marco que importa para ESTE motivo (ver `waitedSince`). */
  readonly waitedMinutes: number;
  readonly late: boolean;
  /** Quanto falta entrar. Nunca negativo — o excesso vive em `overpaidCents`. */
  readonly remainingCents: number;
  /** Quanto entrou a mais do que se devia, e portanto tem de voltar. */
  readonly overpaidCents: number;
};

function minutesSince(iso: string | null | undefined, nowMs: number) {
  if (!iso) return 0;
  const startedAt = Date.parse(iso);
  if (!Number.isFinite(startedAt)) return 0;
  return Math.max(0, Math.floor((nowMs - startedAt) / 60_000));
}

/**
 * O pedido de conta MAIS RECENTE, nao o primeiro.
 *
 * Uma conta pode ser pedida, retomada (`bills/:id/resume`) e pedida de novo. O
 * que interessa para a espera e o ultimo pedido; ler o primeiro faria a tela
 * dizer que o cliente espera ha tres horas quando ele pediu ha dois minutos.
 */
export function paymentRequestedAt(bill: Bill): string | null {
  const events = bill.session?.events ?? [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === "bill.payment_requested") {
      return events[index]?.createdAt ?? null;
    }
  }
  return null;
}

/** O pagamento mais recente desta conta, se houver. */
export function lastPaymentAt(bill: Bill): string | null {
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const payment of bill.payments ?? []) {
    const at = Date.parse(payment.createdAt);
    if (Number.isFinite(at) && at > latestMs) {
      latestMs = at;
      latest = payment.createdAt;
    }
  }
  return latest;
}

/**
 * O MARCO DE CADA MOTIVO.
 *
 * "Ha quanto tempo espera" nao e uma pergunta so. O cliente que pediu a conta
 * espera desde o PEDIDO; a conta pela metade espera desde o ULTIMO pagamento
 * (o resto ficou pendente ali); a conta aberta e a paga-sem-fechar contam desde
 * a abertura. Usar `createdAt` para todas — como a tela fazia — dizia "espera
 * ha 3h" para quem tinha acabado de pedir a maquininha.
 */
export function waitedSince(bill: Bill, reason: BillReason): string | null {
  if (reason === "requested") return paymentRequestedAt(bill) ?? bill.createdAt;
  if (reason === "partial" || reason === "closing") {
    return lastPaymentAt(bill) ?? bill.createdAt;
  }
  return bill.createdAt;
}

/**
 * O motivo e a faixa de uma conta. `nowMs` entra por parametro de proposito: a
 * tela passa o relogio vivo e o teste passa um instante fixo.
 */
export function classifyBill(bill: Bill, nowMs: number): BillQueueEntry {
  const difference = bill.totalCents - bill.paidCents;
  const remainingCents = Math.max(0, difference);
  const overpaidCents = Math.max(0, -difference);
  const reason = pickReason(bill, overpaidCents, nowMs);
  const band = REASON_BAND[reason];
  const waitedMinutes = minutesSince(waitedSince(bill, reason), nowMs);

  return {
    bill,
    band,
    reason,
    waitedMinutes,
    /*
     * "Atrasada" mede a espera DO MOTIVO, nunca a idade da conta: uma mesa
     * aberta ha tres horas que ainda nem pediu a conta nao esta atrasada, e
     * quem pediu ha 26 minutos esta.
     */
    late: band === "now" && waitedMinutes >= LATE_WAIT_MINUTES,
    remainingCents,
    overpaidCents,
  };
}

/*
 * A ORDEM DESTES TESTES E A REGRA. O primeiro que casar decide. Trocar a ordem
 * aqui muda a tela inteira — por isso o contrato a trava.
 *
 * ESQUECIDA VENCE PEDIDA, QUANDO A ESPERA DO PROPRIO MOTIVO PASSA DE DOZE
 * HORAS (17/09/2026). Ate aqui `PAYMENT_REQUESTED` decidia antes do corte de
 * esquecimento, e a captura do dono mostrou o resultado: trinta contas de
 * balcao "Conta pedida · 4 dias" na faixa quente, roxas, como se o cliente
 * estivesse na maquininha ha quatro dias. Uma conta pedida ha doze horas e a
 * coisa MAIS esquecida da tela, nao a mais urgente. O corte e medido no marco
 * do motivo (`waitedSince`: o ultimo pedido de conta, o ultimo pagamento), e
 * nao na abertura — assim a conta aberta ontem cujo pagamento foi pedido ha
 * dois minutos continua "pedida". Pago a mais continua vencendo tudo.
 */
function pickReason(
  bill: Bill,
  overpaidCents: number,
  nowMs: number,
): BillReason {
  if (bill.status === "CLOSED" || bill.status === "CANCELLED") return "settled";
  /*
   * Pago a mais vence tudo, inclusive conta ja quitada esperando fechamento: e
   * dinheiro do cliente parado no caixa da loja, e quem nao souber disso hoje
   * devolve com um mes de atraso — ou nunca.
   */
  if (overpaidCents > 0) return "overpaid";
  if (bill.status === "PAYMENT_REQUESTED") {
    return forgottenSince(bill, "requested", nowMs) ? "forgotten" : "requested";
  }
  if (bill.status === "PARTIALLY_PAID") {
    return forgottenSince(bill, "partial", nowMs) ? "forgotten" : "partial";
  }
  if (bill.status === "PAID") return "closing";
  if (forgottenSince(bill, "open", nowMs)) return "forgotten";
  return "open";
}

/** A espera do motivo ja passou do corte de esquecimento? */
function forgottenSince(bill: Bill, reason: BillReason, nowMs: number) {
  return (
    minutesSince(waitedSince(bill, reason), nowMs) >= FORGOTTEN_BILL_MINUTES
  );
}

/**
 * Ordena DENTRO de uma faixa: primeiro o motivo mais grave, depois quem espera
 * ha mais tempo, e o identificador como desempate estavel (sem ele, duas contas
 * iguais trocariam de lugar a cada tique do relogio — e a linha sob o dedo do
 * operador mudaria sozinha).
 */
export function compareQueueEntries(a: BillQueueEntry, b: BillQueueEntry) {
  const byReason =
    (REASON_RANK.get(a.reason) ?? 0) - (REASON_RANK.get(b.reason) ?? 0);
  if (byReason !== 0) return byReason;
  if (a.waitedMinutes !== b.waitedMinutes) {
    return b.waitedMinutes - a.waitedMinutes;
  }
  return a.bill.id.localeCompare(b.bill.id);
}

/**
 * A fila, por faixa.
 *
 * LIMITE DECLARADO: isto agrupa a PAGINA que o servidor mandou, nao o conjunto
 * inteiro. O numero honesto do topo vem de `/bills/outstanding`, que nao tem
 * pagina nem janela; o cabecalho da lista continua dizendo o total do servidor.
 * Agrupar e ordenar aqui melhora a leitura da pagina — nunca substitui a
 * contagem do servidor, e por isso nenhuma faixa exibe total proprio.
 */
export function buildBillQueue(
  bills: readonly Bill[],
  nowMs: number,
): Record<BillBand, BillQueueEntry[]> {
  const queue: Record<BillBand, BillQueueEntry[]> = {
    now: [],
    closing: [],
    open: [],
    done: [],
  };
  for (const bill of bills) {
    const entry = classifyBill(bill, nowMs);
    queue[entry.band].push(entry);
  }
  for (const band of BILL_BANDS) queue[band].sort(compareQueueEntries);
  return queue;
}
