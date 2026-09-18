/** As duas acoes do link do entregador que escrevem no servidor. */
export type CourierLinkAction = "issue" | "revoke";

export type CourierLinkAttempts = {
  /** A chave da tentativa ABERTA daquela acao, criando-a se nao houver. */
  key(action: CourierLinkAction, courierId: string): string;
  /** A tentativa fechou BEM: o proximo toque e outra intencao. */
  settle(action: CourierLinkAction, courierId: string): void;
  /** Quantas tentativas estao abertas — so o teste precisa disso. */
  readonly openCount: number;
};

/**
 * Um registro de tentativas abertas do link do entregador.
 *
 * A chave e determinada pela TENTATIVA, nao pela chamada: sobrevive a toda
 * retentativa daquele toque e so e trocada quando a tentativa fecha bem.
 */
export function createCourierLinkAttempts(
  mint?: () => string,
): CourierLinkAttempts;
