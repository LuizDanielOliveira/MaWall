import {
  api,
  type KitchenDepartureHintsDto,
  type KitchenTicket,
  type ProductionTicketQuery,
  type ReadyClock,
} from "../lib/api";
// O `apiFetch` vem pelo NAMESPACE, e nao por import nomeado, pelo mesmo teste
// runtime da fila offline descrito abaixo: o duble de `../lib/api`
// (`lib/testing/offline-api-stub.mjs`) nao exporta `apiFetch`, e um import
// nomeado ausente quebra na LIGACAO do modulo, antes de qualquer teste rodar.
// O namespace so e lido quando a tela pede a hora do servidor
// (`kdsReadyClock`), o que a fila offline nunca faz.
import * as apiClient from "../lib/api";
// Extensao EXPLICITA, ao contrario dos outros consumidores do manifesto: os
// testes runtime da fila offline carregam este arquivo em Node puro, e o hook
// de resolucao (`lib/testing/offline-loader-hooks.mjs`) so re-tenta especifier
// sem extensao como `.ts`. Sem o `.js` aqui, `node --test` procura um
// `section-access.ts` que nunca existiu e o teste morre no import.
import {
  productionQueueAuthority,
  type ProductionQueueAuthority,
} from "../lib/section-access.js";
import type { KdsKind } from "./kds-model";

/**
 * Adaptador de fila do KDS. Cozinha e Bar têm endpoints espelhados
 * (/kitchen/tickets e /bar/tickets, mesmas transições start/ready/deliver e
 * bump por item); este mapa é o ÚNICO lugar que conhece essa diferença.
 */
export type KdsQueueApi = {
  tickets: (token: string, query?: ProductionTicketQuery) => Promise<KitchenTicket[]>;
  start: (token: string, ticketId: string) => Promise<KitchenTicket>;
  ready: (token: string, ticketId: string) => Promise<KitchenTicket>;
  deliver: (token: string, ticketId: string) => Promise<KitchenTicket>;
  itemReady: (
    token: string,
    ticketId: string,
    orderItemId: string,
  ) => Promise<KitchenTicket>;
};

const KITCHEN_QUEUE: KdsQueueApi = {
  tickets: (token, query) => api.kitchenTickets(token, query),
  start: (token, ticketId) => api.startKitchenTicket(token, ticketId),
  ready: (token, ticketId) => api.markKitchenTicketReady(token, ticketId),
  deliver: (token, ticketId) => api.deliverKitchenTicket(token, ticketId),
  itemReady: (token, ticketId, orderItemId) =>
    api.markKitchenItemReady(token, ticketId, orderItemId),
};

const BAR_QUEUE: KdsQueueApi = {
  tickets: (token, query) => api.barTickets(token, query),
  start: (token, ticketId) => api.startBarTicket(token, ticketId),
  ready: (token, ticketId) => api.markBarTicketReady(token, ticketId),
  deliver: (token, ticketId) => api.deliverBarTicket(token, ticketId),
  itemReady: (token, ticketId, orderItemId) =>
    api.markBarItemReady(token, ticketId, orderItemId),
};

export function kdsQueueApi(kind: KdsKind): KdsQueueApi {
  return kind === "bar" ? BAR_QUEUE : KITCHEN_QUEUE;
}

/** Transicoes do passe que a fila offline sabe reenviar. */
export type KdsPassAction = "start" | "ready" | "deliver" | "itemReady";

const PASS_LABEL_KEYS: Record<KdsPassAction, string> = {
  start: "kds.offline.ticketStart",
  ready: "kds.offline.ticketReady",
  deliver: "kds.offline.ticketDeliver",
  itemReady: "kds.offline.itemReady",
};

/**
 * Mesma transicao, escrita como REQUISICAO em vez de chamada de metodo — e o
 * formato que a fila offline guarda no localStorage e reenvia depois.
 *
 * Mora aqui, e nao no board, porque este arquivo ja e o unico lugar do KDS que
 * conhece a diferenca entre `/kitchen` e `/bar`. Uma segunda copia do caminho
 * dentro do componente seria a forma mais provavel de a fila e a chamada direta
 * divergirem — e o item guardado bateria numa rota que a allowlist recusa so
 * depois, quando a rede voltasse.
 */
export function kdsPassMutation(
  kind: KdsKind,
  action: KdsPassAction,
  ticketId: string,
  orderItemId?: string,
): { labelKey: string; spec: { path: string; method: "PATCH"; body: object } } {
  const posto = kind === "bar" ? "bar" : "kitchen";
  const base = `/${posto}/tickets/${ticketId}`;
  const path =
    action === "itemReady"
      ? `${base}/items/${orderItemId as string}/ready`
      : `${base}/${action}`;
  return { labelKey: PASS_LABEL_KEYS[action], spec: { path, method: "PATCH", body: {} } };
}

/** Prefixo do React Query — invalidação realtime cobre ["kitchen"]/["bar"]. */
export function kdsQueueKey(kind: KdsKind): "kitchen" | "bar" {
  return kind === "bar" ? "bar" : "kitchen";
}

/**
 * A DICA DE SAIDA DA SINAPSE (26/09/2026), buscada no MESMO ciclo dos tickets:
 * a chave fica sob o prefixo da fila, entao o refresh e a invalidacao realtime
 * que refazem os tickets refazem a dica junto. So a cozinha tem rota
 * (`/kitchen/departure-hints`); o bar nao prepara prato de entrega e recebe
 * `null` sem chamar rede nenhuma.
 */
export const KDS_DEPARTURE_HINTS_KEY = "departure-hints";

export function kdsDepartureHints(
  kind: KdsKind,
  token: string,
  options: { signal?: AbortSignal } = {},
): Promise<KitchenDepartureHintsDto | null> {
  if (kind === "bar") return Promise.resolve(null);
  return api.kitchenDepartureHints(token, options);
}

/**
 * A HORA DO SERVIDOR E O MODO DO PRONTO DA FILIAL (pronto pelo tempo,
 * 15/11/2026): `GET /kitchen/ready-clock`, com piso `order.view` (Cozinha e
 * Bar tem). A mesma rota serve a Cozinha e o Bar, porque o modo e da filial.
 * A tela so le o `authority` (ver `kds-ready-clock-context.ts`); o prazo de
 * cada comanda ja vem gravado nela. O caminho e escrito com crase porque o
 * contrato que cruza cliente e servidor (`api-routes-exist-contract.test.mjs`)
 * le este arquivo tambem.
 */
export function kdsReadyClock(
  token: string,
  options: { signal?: AbortSignal } = {},
): Promise<ReadyClock> {
  return apiClient.apiFetch<ReadyClock>(`/kitchen/ready-clock`, {
    token,
    signal: options.signal,
  });
}

/**
 * Autoridade da fila, DERIVADA do manifesto canonico de acesso.
 *
 * Antes as permissoes eram espelhadas aqui a mao
 * (`granted.includes("kitchen.item.start")`, e o mesmo com prefixo `bar.`).
 * O problema nao era a lista estar errada — ela estava certa. O problema e que
 * ela era uma SEGUNDA lista: `section-access.js` ja declarava, para as secoes
 * `kitchen` e `bar`, exatamente as mesmas permissoes de montar a fila, dar o
 * start, dar o ready e avisar o canal. Duas copias da mesma autoridade so tem
 * um futuro possivel — divergir. E a divergencia aqui seria invisivel: o modo
 * quiosque (`/kds`, o monitor pendurado na cozinha) continuaria mostrando o
 * botao que a aba do dashboard ja tivesse escondido, ate alguem apertar e
 * tomar 403.
 *
 * `order.notify_ready` continua sem prefixo de fila, porque avisar o canal que
 * o pedido esta pronto e a MESMA acao vindo da cozinha ou do bar — no
 * manifesto isso aparece como `kitchen-notify` e `bar-notify` exigindo a mesma
 * permissao.
 */
export function kdsQueuePermissions(
  kind: KdsKind,
  granted: string[],
): ProductionQueueAuthority {
  return productionQueueAuthority(kind, { permissions: granted });
}
