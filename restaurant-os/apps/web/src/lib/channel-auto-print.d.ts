import type { Order } from "./api";

export const AUTO_PRINT_ENABLED_KEY: string;
export const AUTO_PRINT_DONE_KEY: string;
export const AUTO_PRINT_CLAIM_KEY: string;
export const AUTO_PRINT_SINCE_KEY: string;
export const AUTO_PRINT_DONE_LIMIT: number;
export const AUTO_PRINT_MAX_AGE_MS: number;
export const AUTO_PRINT_CLAIM_TTL_MS: number;

/** Uma comanda a imprimir: e a fila que garante UMA previa por vez. */
export type ChannelAutoPrintJob = {
  orderId: string;
  ticketId: string;
  isBar: boolean;
};

/**
 * Instante em que a comanda deste pedido passou a existir (o maior entre o
 * aceite e a abertura das comandas). `null` = este pedido nao imprime.
 */
export function channelPrintMoment(order: Order): number | null;

/** Reservas ainda validas (as vencidas somem). */
export function pruneAutoPrintClaims(
  claims: ReadonlyMap<string, number>,
  now: number,
): Map<string, number>;

export function planChannelAutoPrint(input: {
  orders: readonly Order[] | undefined;
  now: number;
  /** Desde quando ESTE aparelho imprime; comanda anterior a isso nao sai. */
  watchingSince: number;
  done: ReadonlySet<string>;
  claims: ReadonlyMap<string, number>;
  canPrintKitchen: boolean;
  canPrintBar: boolean;
}): ChannelAutoPrintJob[];

export function podeCarimbarImpressao(input: {
  /** A impressao chegou a acontecer? Falso em Esc/X/clique no fundo. */
  impresso: boolean;
  /** O MESMO pedido ainda tem outra comanda na fila (cozinha + bar)? */
  aindaNaFila: boolean;
}): boolean;
