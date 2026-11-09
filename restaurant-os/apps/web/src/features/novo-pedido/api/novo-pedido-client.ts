import { apiFetch, type Order } from "../../../lib/api";
import {
  clearCommandIdempotencyKey,
  commandIdempotencyKey,
} from "../../../lib/payment-intent-idempotency.js";
import type { DeliveryBody, DirectBody } from "../model/payload";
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
});

export async function intakeContext(token: string): Promise<IntakeContext> {
  try {
    const value = await apiFetch<Partial<IntakeContext>>(`/orders/intake-context`, { token });
    return {
      features: Array.isArray(value?.features) ? value.features.filter((f) => typeof f === "string") : [],
      store: value?.store && typeof value.store === "object" ? value.store : null,
      prepMinutes: value?.prepMinutes ?? null,
      brands: Array.isArray(value?.brands) ? value.brands : [],
    };
  } catch (error) {
    const status = (error as { status?: unknown })?.status;
    if (status === 404 || status === 405 || status === 403) return NO_INTAKE_CONTEXT;
    throw error;
  }
}
