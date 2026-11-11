import { apiFetch, type Order } from "../../../lib/api";
import {
  clearCommandIdempotencyKey,
  clearPaymentIntentIdempotencyKey,
  commandIdempotencyKey,
  paymentIntentIdempotencyKey,
} from "../../../lib/payment-intent-idempotency.js";
import type { DeliveryBody, DirectBody } from "../model/payload";
import type { SessionBill, TableItemBody } from "../model/mesa";
import { NP_KEY_PREFIX } from "../model/payload";

/*
 * AS CHAMADAS DO NOVO PEDIDO, com a chave de idempotencia vinda de fora.
 *
 * Fora de `api.ts` de proposito: `api.ts` viaja no fecho de ENTRADA do painel,
 * no teto de bytes, e estas chamadas so existem no modal (chunk sob demanda).
 * O contrato que cruza cliente e servidor (`api-routes-exist-contract`) le
 * este arquivo tambem: todo caminho aqui e escrito com crase.
 *
 * A CHAVE E DO RASCUNHO, NAO DA TENTATIVA. `apiFetch` sorteia uma chave nova a
 * cada chamada insegura sem chave; aqui ela nasce da identidade do envio
 * (`directIdentity`) pela mesma maquina do Vender (`commandIdempotencyKey`:
 * guardada no aparelho, eleita entre abas, liberada so no sucesso). Resposta
 * perdida + "Tentar de novo" = mesma chave = o servidor devolve o recibo do
 * primeiro envio. Sem armazenamento (aba privada) a chave fica na memoria da
 * aba: a retentativa da mesma sessao continua protegida.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

const memoryKeys = new Map<string, string>();
const memoryStorage = {
  getItem: (key: string) => memoryKeys.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memoryKeys.set(key, value);
  },
  removeItem: (key: string) => {
    memoryKeys.delete(key);
  },
  key: (index: number) => [...memoryKeys.keys()][index] ?? null,
  get length() {
    return memoryKeys.size;
  },
};

function storageBlocked(error: unknown) {
  return error instanceof Error && error.message === "PAYMENT_INTENT_STORAGE_UNAVAILABLE";
}

/** A chave fixa deste envio (a mesma enquanto o corpo for o mesmo). */
export async function fixedKey(identity: string): Promise<string> {
  try {
    return await commandIdempotencyKey(NP_KEY_PREFIX, identity);
  } catch (error) {
    if (!storageBlocked(error)) throw error;
    return commandIdempotencyKey(NP_KEY_PREFIX, identity, {
      storage: memoryStorage,
      locks: null,
    });
  }
}

/** So depois da resposta confirmada: antes dela, a chave e a protecao. */
export async function releaseKey(identity: string, key: string) {
  await clearCommandIdempotencyKey(NP_KEY_PREFIX, identity, key);
  await clearCommandIdempotencyKey(NP_KEY_PREFIX, identity, key, {
    storage: memoryStorage,
  });
}

/** `POST /orders/direct` (balcao e retirada): nasce enviado para a cozinha. */
export function createDirect(token: string, body: DirectBody, idempotencyKey: string) {
  return apiFetch<{ order: Order }>(`/orders/direct`, {
    method: "POST",
    token,
    body,
    idempotencyKey,
  });
}

/**
 * `POST /delivery`: a entrega nasce PENDING com o pedido ja enviado. A rota tem
 * idempotencia pela classe (`delivery.create`, recibo de 24 h): a mesma chave
 * devolve a mesma entrega.
 */
export function createDelivery(token: string, body: DeliveryBody, idempotencyKey: string) {
  return apiFetch<{
    id: string;
    orderId: string;
    code: string;
    totalCents: number;
    deliveryFeeCents: number | null;
    addressLine: string;
  }>(`/delivery`, {
    method: "POST",
    token,
    body,
    idempotencyKey,
  });
}

/*
 * MESA (W4): as rotas de verdade do salao, uma chave fixa por passo. Todas
 * tem recibo por chave no servidor (abrir a sessao e reabrir a conta tambem:
 * `@RequireTransactionalMutations` da classe), e todas EXIGEM a chave. A chave
 * de cada passo vai para o progresso do rascunho antes do passo sair e so e
 * liberada quando o rascunho acaba (lancado ou descartado): qualquer copia do
 * rascunho que repetir um passo repete a chave, e o servidor devolve o recibo.
 * O 409 de "mesa ja aberta" e lido como a sessao que ja existe.
 */

/** Solta as chaves de todos os passos de um rascunho de mesa (ele acabou). */
export async function releaseTableKeys(keys: Record<string, string> | null | undefined) {
  for (const [identity, key] of Object.entries(keys ?? {})) {
    await releaseKey(identity, key).catch(() => undefined);
  }
}

/** `POST /table-sessions/open`: so para a mesa livre. */
export function openTable(token: string, body: { tableId: string; partySize: number }, idempotencyKey: string) {
  return apiFetch<{ id: string }>(`/table-sessions/open`, { method: "POST", token, body, idempotencyKey });
}

/** `POST /orders`: devolve o RASCUNHO que a sessao ja tem, se houver. */
export function createTableOrder(token: string, tableSessionId: string, idempotencyKey: string) {
  return apiFetch<Order>(`/orders`, { method: "POST", token, body: { tableSessionId }, idempotencyKey });
}

/** `POST /orders/:id/items`: uma linha por chamada, com a nota do item. */
export function addTableItem(token: string, orderId: string, body: TableItemBody, idempotencyKey: string) {
  return apiFetch<Order>(`/orders/${orderId}/items`, { method: "POST", token, body, idempotencyKey });
}

/**
 * `PATCH /orders/:id/send` com a nota REAL do pedido, ou sem nota. Nunca o
 * `api.sendOrder`: ele poe "Pedido enviado pelo dashboard web" na comanda.
 */
export function sendTableOrder(token: string, orderId: string, body: { note?: string }, idempotencyKey: string) {
  return apiFetch<Order>(`/orders/${orderId}/send`, { method: "PATCH", token, body, idempotencyKey });
}

/** `PATCH /bills/:id/resume` (`bill.request_payment`): a conta pedida volta a aceitar itens. */
export function resumeTableBill(token: string, billId: string, idempotencyKey: string) {
  return apiFetch<{ id: string; status: string }>(`/bills/${billId}/resume`, { method: "PATCH", token, idempotencyKey });
}

/** `GET /orders/session/:id`: os pedidos da mesa (inclusive o rascunho). So sessao aberta. */
export function sessionOrders(token: string, tableSessionId: string) {
  return apiFetch<Order[]>(`/orders/session/${tableSessionId}`, { token });
}

/**
 * `GET /orders/:id`: um pedido, em qualquer estado da sessao. O rascunho deste
 * modal numa sessao que fechou ou foi cancelada (a leitura da sessao recusa):
 * cancelado com ela, ou enviado por alguem antes.
 */
export function tableOrder(token: string, orderId: string) {
  return apiFetch<Order>(`/orders/${orderId}`, { token });
}

/**
 * `GET /bills/session/:id` (`bill.view`): a conta como o servidor a soma
 * (itens, servico, desconto e total), o que ela ja recebeu e as cobrancas do
 * provedor (maquininha, Pix). E dela que sai o "Na conta", a projecao "Conta
 * da mesa fica" e a trava da cobranca viva.
 */
export function sessionBill(token: string, tableSessionId: string) {
  return apiFetch<SessionBill>(`/bills/session/${tableSessionId}`, { token });
}

/**
 * `PATCH /bills/:id/discount` (contrato 4): o desconto DESTA conta, com o
 * motivo e o comprovante do gerente (R$ 50 ou mais). Valor absoluto.
 */
export function adjustBillDiscount(
  token: string,
  billId: string,
  body: { discountCents: number; reason?: string; note?: string; approvalToken?: string },
  idempotencyKey: string,
) {
  // A chave do passo (gravada no progresso da mesa): "Tentar de novo" repete a
  // MESMA, e o servidor devolve o recibo sem gastar o comprovante de novo.
  return apiFetch<SessionBill>(`/bills/${billId}/discount`, { method: "PATCH", token, body, idempotencyKey });
}

/**
 * `PATCH /bills/:id/service` (contrato 3): o servico DESTA conta. Valor
 * absoluto (repetir grava o mesmo); `null` volta ao da casa.
 */
export function adjustBillService(
  token: string,
  billId: string,
  body: { servicePercent: number | null; reason?: string; note?: string; approvalToken?: string },
  idempotencyKey: string,
) {
  return apiFetch<SessionBill>(`/bills/${billId}/service`, { method: "PATCH", token, body, idempotencyKey });
}

/**
 * O que o servidor sabe do pedido manual (S1): recursos ligados, loja online
 * pausada ou fechada, preparo e marcas, para quem so tem `order.create`.
 * 404 (servidor anterior a S1) = nenhum recurso: a tela fica como hoje.
 */
export type IntakeContext = {
  features: string[];
  store: { paused: boolean; pausedUntil: string | null; openNow: boolean } | null;
  prepMinutes: { min: number | null; max: number | null } | null;
  brands: Array<{ id: string; name: string }>;
  /**
   * As regras do desconto que o servidor aplica (pedido do painel, 11/11): o
   * teto em R$ do caixa sozinho (`FINANCIAL_STEP_UP_DISCOUNT_CENTS`), o limite
   * % da filial e se a filial da desconto. Ausentes = a tela usa as flags
   * operacionais e R$ 50.
   */
  discountApprovalCents?: number;
  defaultDiscountLimitPercent?: number;
  allowDiscounts?: boolean;
};

export const NO_INTAKE_CONTEXT: IntakeContext = Object.freeze({
  features: [],
  store: null,
  prepMinutes: null,
  brands: [],
}) as IntakeContext;

/** Recursos que a tela liga quando o servidor anuncia. */
export const INTAKE_FEATURE = Object.freeze({
  /** `notes` por item em `POST /orders/direct` e `POST /delivery`. */
  itemNotes: "item-notes",
  /** `note` livre em `POST /delivery` (sai na comanda depois do endereco). */
  deliveryNote: "delivery-note",
  /**
   * S3: liberar a entrega fora do raio exige `delivery.out_of_range` (sem a
   * chave, `POST /delivery` recusa com 403 DELIVERY_OUT_OF_RANGE_FORBIDDEN).
   */
  outOfRangePermission: "out-of-range-permission",
});

export async function intakeContext(token: string): Promise<IntakeContext> {
  try {
    const value = await apiFetch<Partial<IntakeContext>>(`/orders/intake-context`, { token });
    return {
      features: Array.isArray(value?.features) ? value.features.filter((f) => typeof f === "string") : [],
      store: value?.store && typeof value.store === "object" ? value.store : null,
      prepMinutes: value?.prepMinutes ?? null,
      brands: Array.isArray(value?.brands) ? value.brands : [],
      ...(typeof value?.discountApprovalCents === "number" && value.discountApprovalCents > 0 ? { discountApprovalCents: value.discountApprovalCents } : {}),
      ...(typeof value?.defaultDiscountLimitPercent === "number" ? { defaultDiscountLimitPercent: value.defaultDiscountLimitPercent } : {}),
      ...(typeof value?.allowDiscounts === "boolean" ? { allowDiscounts: value.allowDiscounts } : {}),
    };
  } catch (error) {
    const status = (error as { status?: unknown })?.status;
    if (status === 404 || status === 405 || status === 403) return NO_INTAKE_CONTEXT;
    throw error;
  }
}

/**
 * Recebimento sem resposta que a conta relida provou (A2): a chave dele sai
 * do aparelho, como `confirmBillPaymentIntent` faz no sucesso. A chave nasce
 * da mesma intencao de `api.registerBillPayment` (conta + corpo).
 */
export async function releasePaymentKey(
  billId: string,
  body: { method: string; amountCents: number; walletReason?: string },
) {
  const intent = { billId, ...body };
  const key = await paymentIntentIdempotencyKey(intent);
  await clearPaymentIntentIdempotencyKey(intent, key);
}

/* ------------------------- aprovacao do gerente ------------------------- */

/** Quem pode aprovar a acao nesta filial (contrato dos Ajustes, 7.2). */
export type Approver = { id: string; name: string; role: string | null };

export async function approversFor(token: string, action: string): Promise<Approver[]> {
  const value = await apiFetch<unknown>(`/auth/step-up/approvers?action=${encodeURIComponent(action)}`, { token });
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is { id: string; name: string; role?: unknown } =>
      Boolean(item) && typeof (item as { id?: unknown }).id === "string" && typeof (item as { name?: unknown }).name === "string",
    )
    .map((item) => ({ id: item.id, name: item.name, role: typeof item.role === "string" ? item.role : null }));
}

export type ApprovalReply = {
  approvalToken: string;
  action: string;
  maxAmountCents: number;
  expiresAt: string;
  approver: { id: string; name: string };
};

/**
 * O gerente confirma no aparelho do caixa com o codigo de 6 numeros do app
 * dele (contrato 1). Vale 300 s, uma vez, so para esta sessao.
 */
export function approveOnThisDevice(
  token: string,
  body: { approverUserId: string; code: string; action: string; amountCents: number },
): Promise<ApprovalReply> {
  return apiFetch<ApprovalReply>(`/auth/step-up/approve`, { method: "POST", token, body });
}
