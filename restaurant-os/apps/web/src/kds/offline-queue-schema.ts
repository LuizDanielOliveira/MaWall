import {
  createOfflineAllowlist,
  hasOnlyKeys,
  isRecord,
  isSafeText,
  type InvalidPersistedMutation as SharedInvalidPersistedMutation,
  type OfflineSyncScope,
  type ParsedPersistedQueue as SharedParsedPersistedQueue,
  type PersistedQueuedMutation as SharedPersistedQueuedMutation,
  type SafeOperationContext,
} from "@restaurant-os/offline-sync";

/**
 * Allowlist offline do KDS (cozinha e bar) sobre o kernel compartilhado.
 *
 * POR QUE ELA EXISTE. Ate 09/08/2026 cada toque do passe — iniciar, pronto,
 * pronto por item, entregar — era um `fetch` direto que, sem rede, morria num
 * toast. O cozinheiro batia no cartao, via o aviso sumir e seguia; o trabalho
 * nao chegava. Pior: a tela dizia "fila preservada", promessa de uma fila que
 * nao existia (corrigido em 353eef4, que passou a dizer a verdade enquanto esta
 * fila nao chegava).
 *
 * O QUE PODE ENTRAR AQUI, e a regra e estreita de proposito: SO transicao de
 * estado de um ticket que JA EXISTE no servidor. Nada que crie recurso (exigiria
 * id do cliente), nada de dinheiro, nada de fiscal. As quatro operacoes abaixo
 * sao as mesmas nos dois postos, e por isso cada caminho aceita `kitchen` OU
 * `bar` — o backend separa por estacao, nao por rota.
 *
 * POR QUE E SEGURO REPETIR ESTAS QUATRO. Fila offline significa REPLAY, e replay
 * so e aceitavel sobre operacao idempotente. Foi por isso que o backend veio
 * antes (commit 63a5835b):
 *  - `startTicket`, `readyTicket` e `readyItem` passaram a TRAVAR a linha do
 *    ticket (`FOR UPDATE`) e a julgar a guarda de estado DENTRO da transacao —
 *    antes liam fora, sem trava, e a guarda nao garantia nada;
 *  - `readyItem` ganhou a guarda que faltava: item ja pronto nao reemite
 *    `order.item.ready`. Sem ela, cada replay virava um EventStoreEntry e um
 *    OutboxEvent que PUBLICA para fora;
 *  - as quatro rotas continuam sob o kernel HTTP de idempotencia (herdado do
 *    `@RequireTransactionalMutations` dos controllers de cozinha e bar): o
 *    replay com a MESMA chave recebe o recibo da primeira resposta. Uma versao
 *    anterior deste texto afirmava que elas tinham `@SkipHttpIdempotency`; nao
 *    tinham (medido em 02/09/2026, contrato em
 *    `services/api/src/kitchen/kds-pass-replay-policy.spec.ts`).
 *
 * Ou seja: a ordem foi tornar o servidor capaz de aguentar repeticao, e SO
 * ENTAO mandar repeticao nele.
 */

const TICKET = String.raw`[A-Za-z0-9][A-Za-z0-9_-]{0,127}`;
const POSTO = "(?:kitchen|bar)";

export type KdsOfflineOperation =
  | "ticket_start"
  | "ticket_ready"
  | "ticket_item_ready"
  | "ticket_deliver";

type KdsOfflineResource = "kitchen_ticket" | "kitchen_ticket_item";

export type SafeKdsMutationContext = SafeOperationContext<
  KdsOfflineOperation,
  KdsOfflineResource
>;

export type PersistedKdsQueuedMutation = SharedPersistedQueuedMutation;

export type InvalidPersistedKdsMutation = SharedInvalidPersistedMutation<
  KdsOfflineOperation,
  KdsOfflineResource
>;

export type ParsedPersistedKdsQueue = SharedParsedPersistedQueue<
  KdsOfflineOperation,
  KdsOfflineResource
>;

export type PersistedKdsQueueScope = OfflineSyncScope;

/**
 * O corpo do passe e `{ note?: string }` e mais nada. `hasOnlyKeys` fecha a
 * porta para um item adulterado no localStorage virar um PATCH com campos que
 * o dominio nao espera — a fila guarda a intencao, nao um envelope livre.
 */
function isCorpoDoPasse(value: unknown): boolean {
  if (value === undefined) return true;
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ["note"]) &&
    isSafeText(value.note, { optional: true })
  );
}

export const kdsOfflineAllowlist = createOfflineAllowlist<
  KdsOfflineOperation,
  KdsOfflineResource
>([
  {
    operation: "ticket_start",
    labelKey: "kds.offline.ticketStart",
    resource: "kitchen_ticket",
    method: "PATCH",
    path: new RegExp(`^/${POSTO}/tickets/${TICKET}/start$`),
    isValidBody: isCorpoDoPasse,
  },
  {
    operation: "ticket_ready",
    labelKey: "kds.offline.ticketReady",
    resource: "kitchen_ticket",
    method: "PATCH",
    path: new RegExp(`^/${POSTO}/tickets/${TICKET}/ready$`),
    isValidBody: isCorpoDoPasse,
  },
  {
    // O gesto MAIS frequente do passe, e o que mais se perde sem rede: o
    // cozinheiro vai marcando item a item enquanto monta o prato.
    operation: "ticket_item_ready",
    labelKey: "kds.offline.itemReady",
    resource: "kitchen_ticket_item",
    method: "PATCH",
    path: new RegExp(`^/${POSTO}/tickets/${TICKET}/items/${TICKET}/ready$`),
    isValidBody: isCorpoDoPasse,
  },
  {
    operation: "ticket_deliver",
    labelKey: "kds.offline.ticketDeliver",
    resource: "kitchen_ticket",
    method: "PATCH",
    path: new RegExp(`^/${POSTO}/tickets/${TICKET}/deliver$`),
    isValidBody: isCorpoDoPasse,
  },
]);
