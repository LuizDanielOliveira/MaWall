import {
  apiFetch,
  type Bill,
  type CardMachineCandidate,
  type CardMachineInbox,
  type CardMachineInboxDismissReason,
  type CardMachineInboxItemOutcome,
} from "./api";
import {
  clearPaymentIntentIdempotencyKey,
  paymentIntentIdempotencyKey,
} from "./payment-intent-idempotency.js";

/*
 * AS CHAMADAS DA MAQUININHA NAO INTEGRADA (Point Mini NFC 2) fora do objeto
 * `api` de `lib/api.ts`, pelo mesmo motivo de `fiscal-api.ts`: aquele modulo
 * viaja no fecho estatico de toda rota do painel, e a entrada e Entregas
 * encostam no teto de script. Estas chegam so com a tela de pagamento da mesa.
 */
export const cardMachineApi = {
  /*
   * O CARTAO DA POINT MINI NFC 2 (15/10/2026) — maquininha NAO integrada.
   *
   * Nenhum sistema manda o valor para a Mini: o caixa cobra nela pelo app do
   * Mercado Pago, e o MaWall procura o pagamento na conta da filial para
   * vincular o comprovante ao registro. As duas leituras abaixo nao cobram
   * ninguem; o POST registra o cartao com o comprovante numa transacao so.
   */
  cardMachineAvailability(token: string) {
    return apiFetch<{ available: boolean }>(
      `/payments/card-machine/availability`,
      { token },
    );
  },

  cardMachineCandidates(token: string, billId: string, amountCents: number) {
    return apiFetch<{ candidates: CardMachineCandidate[] }>(
      `/payments/bills/${billId}/card-machine-candidates?amountCents=${encodeURIComponent(String(amountCents))}`,
      { token },
    );
  },

  async registerCardMachinePayment(
    token: string,
    billId: string,
    input: {
      providerPaymentId: string;
      amountCents: number;
      billSplitId?: string;
      walletReason?: string;
    },
  ) {
    /*
     * O id do pagamento do provedor entra no METODO da identidade: dois
     * cartoes de mesmo valor na mesma conta sao dois comandos, e o mesmo
     * cartao tocado duas vezes (ou um F5 no meio) e um comando so.
     */
    const intent = {
      billId,
      method: `MP_MACHINE:${input.providerPaymentId}`,
      amountCents: input.amountCents,
      billSplitId: input.billSplitId,
      walletReason: input.walletReason,
    };
    const idempotencyKey = await paymentIntentIdempotencyKey(intent);
    const bill = await apiFetch<Bill>(
      `/payments/bills/${billId}/card-machine-payments`,
      {
        method: "POST",
        token,
        body: {
          providerPaymentId: input.providerPaymentId,
          amountCents: input.amountCents,
          billSplitId: input.billSplitId,
          walletReason: input.walletReason,
        },
        idempotencyKey,
      },
    );
    await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
    return bill;
  },

  /*
   * A CAIXA DE ENTRADA DA POINT MINI (PK-30). O GET so le: a passada no
   * Mercado Pago o servidor poe na fila sozinho, e a tela rele pelo evento
   * `payment.card_machine.inbox_updated` (uma dica: a tela rele pelo nome do
   * evento e nao depende do corpo, que vem da API com `{ count, revision }`
   * e do worker como invalidacao sanitizada). Vincular uma linha e o MESMO
   * `registerCardMachinePayment` acima (ele baixa o item na mesma
   * transacao); anexar o comprovante a um registro manual que ja existe e o
   * `attachCardMachineReceipt`, com a chave derivada do item e do registro
   * (o F5 no meio repete o MESMO comando).
   */
  cardMachineInbox(token: string, signal?: AbortSignal) {
    return apiFetch<CardMachineInbox>(`/payments/card-machine/inbox`, {
      token,
      signal,
    });
  },

  async attachCardMachineReceipt(
    token: string,
    itemId: string,
    input: { billId: string; paymentId: string; amountCents: number },
  ) {
    const intent = {
      billId: input.billId,
      method: `MP_ATTACH:${itemId}:${input.paymentId}`,
      amountCents: input.amountCents,
    };
    const idempotencyKey = await paymentIntentIdempotencyKey(intent);
    const result = await apiFetch<{
      itemId: string;
      status: "LINKED";
      billId: string;
      paymentId: string;
      receiptId: string;
    }>(`/payments/card-machine/inbox/${itemId}/attach`, {
      method: "POST",
      token,
      body: { billId: input.billId, paymentId: input.paymentId },
      idempotencyKey,
    });
    await clearPaymentIntentIdempotencyKey(intent, idempotencyKey);
    return result;
  },

  dismissCardMachineInboxItem(
    token: string,
    itemId: string,
    input: { reason: CardMachineInboxDismissReason; note?: string },
  ) {
    return apiFetch<CardMachineInboxItemOutcome>(
      `/payments/card-machine/inbox/${itemId}/dismiss`,
      { method: "POST", token, body: input },
    );
  },

  restoreCardMachineInboxItem(token: string, itemId: string) {
    return apiFetch<CardMachineInboxItemOutcome>(
      `/payments/card-machine/inbox/${itemId}/restore`,
      { method: "POST", token },
    );
  },

  stopCardMachineAutoLink(token: string, itemId: string) {
    return apiFetch<CardMachineInboxItemOutcome>(
      `/payments/card-machine/inbox/${itemId}/stop-auto`,
      { method: "POST", token },
    );
  },
};
