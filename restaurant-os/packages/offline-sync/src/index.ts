/**
 * @restaurant-os/offline-sync — kernel compartilhado de fila offline.
 *
 * Extraido da fila do waiter (apps/web/src/waiter/offline-queue.ts) com
 * schema, escopo e allowlist PARAMETRIZAVEIS por app. Cada app declara:
 *
 * - a allowlist de operacoes reconciliaveis (path ancorado + corpo validado
 *   por operacao) — dinheiro/fiscal ficam fora por construcao: o que nao
 *   esta na allowlist nunca entra na fila;
 * - o transporte (replay idempotente + classificacao de erro);
 * - as chaves de storage, escopadas por tenant/filial/usuario.
 *
 * Politica de retry do flush:
 * - erro de REDE (sem resposta) para a passada e aguarda reconexao;
 * - 401/403 (sessao expirada/CSRF) NAO sao recusa do pedido: o item fica na
 *   fila, a passada para e o replay retoma no proximo login da MESMA
 *   identidade. Trata-los como 4xx permanente drenava a fila inteira numa
 *   passada e transformava pedido do cliente em dead-letter irrecuperavel;
 * - 4xx PERMANENTE vira dead-letter com status preservado (409/412 continuam
 *   contabilizados como conflito para reconciliacao humana);
 * - 408/425/429 sao TRANSITORIOS: o item permanece na fila e um retry com
 *   backoff exponencial (ou Retry-After, quando o transporte souber ler) e
 *   agendado — nunca viram dead-letter; o retry so dispara enquanto a MESMA
 *   identidade seguir registrada via registerFlushContext (logout ou troca
 *   de usuario o neutraliza, e o item aguarda o proximo login do dono);
 * - 5xx mantem a fila e aguarda a proxima janela, como rede.
 *
 * Prazo de validade: intencao com mais de `maxAgeMs` (ou com `createdAt` no
 * futuro/ilegivel — fail-closed) nunca e reenviada como se fosse de agora.
 * Ela sai de `pending` para o balde de revisao humana com motivo "stale", em
 * vez de virar cabeca eterna bloqueando as acoes novas atras dela.
 *
 * ORDEM (02/09/2026): `execute()` NUNCA fura a fila. Ate entao ele tentava a
 * rede primeiro e so enfileirava sem resposta; com item pendente e rede de
 * volta, uma acao NOVA chegava ao servidor ANTES das antigas — o `send` da
 * comanda passava na frente do `add-item` que ainda esperava replay. Agora,
 * havendo pendencia no escopo, a acao nova entra ATRAS e a fila e drenada em
 * ordem logo em seguida (`queued: true`; o resultado chega pelo snapshot).
 *
 * TRAVA ENTRE ABAS (02/09/2026): `enqueue`, `dropHead` e a passada de `flush`
 * rodam sob `navigator.locks` por escopo, o mesmo recurso que a loja usa em
 * `withOrderSubmissionLock`. Sem isto duas abas do mesmo garcom faziam
 * read-modify-write sobre a mesma chave de localStorage (lost update) e
 * replayavam a mesma cabeca em paralelo. Sem Web Locks (Node dos testes), a
 * serializacao e em processo — suficiente para uma aba, e e o que os testes
 * exercitam.
 *
 * RESUMO DO ITEM (02/09/2026): quem enfileira pode anexar um `summary` curto
 * (produto x quantidade, mesa) — sem corpo, sem IDs, sem dado de cliente. Ele
 * viaja com a intencao e sobrevive no dead-letter, para que "1 acao nao foi
 * aplicada" vire "2x Picanha — Mesa 12 recusada": e a diferenca entre o
 * garcom saber o que dizer ao cliente e descobrir na cozinha.
 */

// ---------------------------------------------------------------------------
// Tipos base

export type OfflineMutationSpec = {
  path: string;
  method: "POST" | "PATCH";
  body?: unknown;
};

export type OfflineSyncScope = {
  tenantId: string;
  branchId: string | null;
  userId: string;
};

export type SafeOperationContext<
  TOperation extends string = string,
  TResource extends string = string,
> = {
  operation: TOperation;
  resource: TResource;
};

export type PersistedQueuedMutation = {
  id: string;
  createdAt: string;
  labelKey: string;
  spec: OfflineMutationSpec;
  idempotencyKey: string;
  scope: OfflineSyncScope;
  /** Resumo curto e legivel da intencao (ver `isSafeSummary`). Opcional. */
  summary?: string;
};

export type InvalidPersistedMutationCode =
  | "invalid_json"
  | "invalid_container"
  | "invalid_entry"
  | "duplicate_entry"
  | "queue_overflow"
  | "payload_too_large";

export type InvalidPersistedMutation<
  TOperation extends string = string,
  TResource extends string = string,
> = {
  code: InvalidPersistedMutationCode;
  context: SafeOperationContext<TOperation, TResource> | null;
};

export type ParsedPersistedQueue<
  TOperation extends string = string,
  TResource extends string = string,
> = {
  queue: PersistedQueuedMutation[];
  invalid: InvalidPersistedMutation<TOperation, TResource>[];
};

// ---------------------------------------------------------------------------
// Validacao defensiva compartilhada (usada pelas allowlists dos apps)

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const MAX_TEXT_LENGTH = 500;
/**
 * Teto do resumo legivel: uma linha de aviso na tela do garcom. Curto de
 * proposito — e rotulo, nao corpo; corpo e ID continuam fora do dead-letter.
 */
export const MAX_SUMMARY_LENGTH = 120;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const DEFAULT_MAX_QUEUE_ITEMS = 60;
const DEFAULT_MAX_DEAD_LETTERS = 60;
const DEFAULT_MAX_PERSISTED_BYTES = 512_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

export function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

export function isSafeId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID.test(value);
}

export function isSafeText(
  value: unknown,
  options: { nullable?: boolean; optional?: boolean } = {},
): boolean {
  if (value === undefined) return options.optional === true;
  if (value === null) return options.nullable === true;
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_TEXT_LENGTH
  );
}

export function isPositiveQuantity(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

/**
 * Resumo aceitavel: texto de uma linha, ja aparado, sem caractere de controle
 * e dentro do teto. Fail-closed como todo o resto do storage: um resumo
 * adulterado nao invalida a intencao — ele simplesmente nao e exibido.
 */
export function isSafeSummary(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= MAX_SUMMARY_LENGTH &&
    !CONTROL_CHARACTERS.test(value)
  );
}

/** Normaliza o resumo dado pelo app; descarta (undefined) o que nao serve. */
function normalizeSummary(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SUMMARY_LENGTH);
  return isSafeSummary(trimmed) ? trimmed : undefined;
}

function isValidScope(value: unknown): value is OfflineSyncScope {
  if (!isRecord(value)) return false;
  if (!hasOnlyKeys(value, ["tenantId", "branchId", "userId"])) return false;
  return (
    isSafeText(value.tenantId) &&
    (value.branchId === null || isSafeText(value.branchId)) &&
    isSafeText(value.userId)
  );
}

// ---------------------------------------------------------------------------
// Allowlist parametrizavel

export type OfflineOperationDefinition<
  TOperation extends string,
  TResource extends string,
> = {
  operation: TOperation;
  /** Chave i18n curta usada para listar a acao pendente na UI do app. */
  labelKey: string;
  resource: TResource;
  method: "POST" | "PATCH";
  /** Path ANCORADO (^...$): item adulterado nunca vira fetch arbitrario. */
  path: RegExp;
  isValidBody: (body: unknown) => boolean;
};

export type OfflineAllowlist<
  TOperation extends string = string,
  TResource extends string = string,
> = {
  classify(value: unknown): {
    operation: TOperation;
    context: SafeOperationContext<TOperation, TResource>;
  } | null;
  safeContext(
    value: unknown,
  ): SafeOperationContext<TOperation, TResource> | null;
  isSafeContext(
    value: unknown,
  ): value is SafeOperationContext<TOperation, TResource>;
  validateInput(
    labelKey: string,
    spec: OfflineMutationSpec,
  ): SafeOperationContext<TOperation, TResource>;
  validatePersisted(value: unknown): value is PersistedQueuedMutation;
  parsePersistedQueue(raw: string): ParsedPersistedQueue<TOperation, TResource>;
  labelKeyFor(operation: TOperation): string;
};

export type OfflineAllowlistOptions = {
  maxQueueItems?: number;
  maxPersistedBytes?: number;
};

export function createOfflineAllowlist<
  TOperation extends string,
  TResource extends string,
>(
  definitions: readonly OfflineOperationDefinition<TOperation, TResource>[],
  options: OfflineAllowlistOptions = {},
): OfflineAllowlist<TOperation, TResource> {
  const maxQueueItems = options.maxQueueItems ?? DEFAULT_MAX_QUEUE_ITEMS;
  const maxPersistedBytes =
    options.maxPersistedBytes ?? DEFAULT_MAX_PERSISTED_BYTES;

  const labelByOperation = new Map<TOperation, string>();
  const resourceByOperation = new Map<TOperation, TResource>();
  for (const definition of definitions) {
    labelByOperation.set(definition.operation, definition.labelKey);
    resourceByOperation.set(definition.operation, definition.resource);
  }

  function classify(value: unknown): {
    operation: TOperation;
    context: SafeOperationContext<TOperation, TResource>;
  } | null {
    if (
      !isRecord(value) ||
      !hasOnlyKeys(value, ["path", "method", "body"]) ||
      typeof value.path !== "string" ||
      (value.method !== "POST" && value.method !== "PATCH")
    ) {
      return null;
    }
    for (const definition of definitions) {
      if (definition.method !== value.method) continue;
      if (!definition.path.test(value.path)) continue;
      if (!definition.isValidBody(value.body)) continue;
      return {
        operation: definition.operation,
        context: {
          operation: definition.operation,
          resource: definition.resource,
        },
      };
    }
    return null;
  }

  function safeContext(
    value: unknown,
  ): SafeOperationContext<TOperation, TResource> | null {
    return classify(value)?.context ?? null;
  }

  function isSafeContext(
    value: unknown,
  ): value is SafeOperationContext<TOperation, TResource> {
    if (!isRecord(value) || !hasOnlyKeys(value, ["operation", "resource"])) {
      return false;
    }
    if (typeof value.operation !== "string") return false;
    const resource = resourceByOperation.get(value.operation as TOperation);
    return resource !== undefined && resource === value.resource;
  }

  function validateInput(
    labelKey: string,
    spec: OfflineMutationSpec,
  ): SafeOperationContext<TOperation, TResource> {
    const classification = classify(spec);
    if (
      !classification ||
      labelByOperation.get(classification.operation) !== labelKey
    ) {
      throw new Error("offline_queue_operation_not_allowed");
    }
    return classification.context;
  }

  function validatePersisted(value: unknown): value is PersistedQueuedMutation {
    if (!isRecord(value)) return false;
    if (
      !hasOnlyKeys(value, [
        "id",
        "createdAt",
        "labelKey",
        "spec",
        "idempotencyKey",
        "scope",
        "summary",
      ]) ||
      !isSafeId(value.id) ||
      !isSafeId(value.idempotencyKey) ||
      !isValidScope(value.scope) ||
      typeof value.labelKey !== "string" ||
      (value.summary !== undefined && !isSafeSummary(value.summary))
    ) {
      return false;
    }

    const createdAt =
      typeof value.createdAt === "string" ? Date.parse(value.createdAt) : NaN;
    if (
      typeof value.createdAt !== "string" ||
      value.createdAt.length > 100 ||
      !Number.isFinite(createdAt)
    ) {
      return false;
    }

    const classification = classify(value.spec);
    return Boolean(
      classification &&
      labelByOperation.get(classification.operation) === value.labelKey,
    );
  }

  function parsePersistedQueue(
    raw: string,
  ): ParsedPersistedQueue<TOperation, TResource> {
    if (raw.length > maxPersistedBytes) {
      return {
        queue: [],
        invalid: [{ code: "payload_too_large", context: null }],
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        queue: [],
        invalid: [{ code: "invalid_json", context: null }],
      };
    }

    if (!Array.isArray(parsed)) {
      return {
        queue: [],
        invalid: [{ code: "invalid_container", context: null }],
      };
    }

    const queue: PersistedQueuedMutation[] = [];
    const invalid: InvalidPersistedMutation<TOperation, TResource>[] = [];
    const seenIds = new Set<string>();
    const seenIdempotencyKeys = new Set<string>();

    parsed.forEach((entry, index) => {
      if (index >= maxQueueItems) {
        invalid.push({
          code: "queue_overflow",
          context: isRecord(entry) ? safeContext(entry.spec) : null,
        });
        return;
      }
      if (validatePersisted(entry)) {
        if (
          seenIds.has(entry.id) ||
          seenIdempotencyKeys.has(entry.idempotencyKey)
        ) {
          invalid.push({
            code: "duplicate_entry",
            context: safeContext(entry.spec),
          });
          return;
        }
        seenIds.add(entry.id);
        seenIdempotencyKeys.add(entry.idempotencyKey);
        queue.push(entry);
        return;
      }
      invalid.push({
        code: "invalid_entry",
        context: isRecord(entry) ? safeContext(entry.spec) : null,
      });
    });

    return { queue, invalid };
  }

  function labelKeyFor(operation: TOperation): string {
    const label = labelByOperation.get(operation);
    if (label === undefined) {
      throw new Error("offline_queue_operation_not_allowed");
    }
    return label;
  }

  return {
    classify,
    safeContext,
    isSafeContext,
    validateInput,
    validatePersisted,
    parsePersistedQueue,
    labelKeyFor,
  };
}

// ---------------------------------------------------------------------------
// Escopo tenant/filial/usuario

export function normalizeOfflineScope(scope: unknown): OfflineSyncScope | null {
  if (typeof scope !== "object" || scope === null) return null;
  const candidate = scope as Partial<OfflineSyncScope>;
  if (
    typeof candidate.tenantId !== "string" ||
    typeof candidate.userId !== "string" ||
    (candidate.branchId !== null && typeof candidate.branchId !== "string")
  ) {
    return null;
  }
  const tenantId = candidate.tenantId.trim();
  const userId = candidate.userId.trim();
  const branchId = candidate.branchId?.trim() || null;
  if (!tenantId || !userId) return null;
  return { tenantId, branchId, userId };
}

function requireScope(scope: OfflineSyncScope): OfflineSyncScope {
  const normalized = normalizeOfflineScope(scope);
  if (!normalized) throw new Error("offline_queue_scope_required");
  return normalized;
}

function scopeId(scope: OfflineSyncScope): string {
  const normalized = requireScope(scope);
  return [
    "v1",
    `tenant=${encodeURIComponent(normalized.tenantId)}`,
    normalized.branchId === null
      ? "branch-null"
      : `branch=${encodeURIComponent(normalized.branchId)}`,
    `user=${encodeURIComponent(normalized.userId)}`,
  ].join(":");
}

function sameScope(a: OfflineSyncScope, b: OfflineSyncScope): boolean {
  return (
    a.tenantId === b.tenantId &&
    a.branchId === b.branchId &&
    a.userId === b.userId
  );
}

// ---------------------------------------------------------------------------
// Trava entre abas
//
// Web Locks (`navigator.locks`) serializa abas do MESMO navegador pelo nome da
// trava — e a garantia que o read-modify-write do localStorage precisa e que o
// listener `storage` nunca deu. Sem a API, cai numa cadeia de promessas em
// processo: correta para uma aba, honesta sobre o que nao cobre. E o mesmo
// desenho de `withOrderSubmissionLock` na loja, sem o lease de localStorage: a
// espera com timer daquele lease nao convive com os relogios simulados dos
// testes de retry desta fila.
//
// QUANDO O FALLBACK E O QUE RODA DE VERDADE. Nao e so "Node dos testes" nem
// "navegador antigo": `navigator.locks` mora atras de CONTEXTO SEGURO. O
// painel servido em HTTP puro num tablet da rede local da casa — o jeito mais
// comum de um restaurante subir isto sem certificado — nao tem `navigator.locks`
// nenhum, mesmo em Chrome atual. Ali o fallback em processo e o unico que
// existe, e ele NAO serializa entre abas: duas abas do mesmo garcom no mesmo
// tablet voltam a competir pelo read-modify-write do localStorage. Servir o
// painel por HTTPS (ou por `localhost`) e o que devolve a trava de verdade.

type LockRequester = <T>(
  name: string,
  callback: () => Promise<T>,
) => Promise<T>;

function browserLockRequester(): LockRequester | null {
  if (typeof navigator === "undefined") return null;
  const locks = (
    navigator as Navigator & {
      locks?: {
        request<R>(name: string, callback: () => Promise<R>): Promise<R>;
      };
    }
  ).locks;
  if (!locks || typeof locks.request !== "function") return null;
  return <T>(name: string, callback: () => Promise<T>): Promise<T> =>
    locks.request<T>(name, callback);
}

const inProcessLocks = new Map<string, Promise<void>>();

async function withInProcessLock<T>(
  name: string,
  callback: () => Promise<T>,
): Promise<T> {
  const previous = inProcessLocks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  inProcessLocks.set(name, queued);
  await previous;
  try {
    return await callback();
  } finally {
    release();
    if (inProcessLocks.get(name) === queued) inProcessLocks.delete(name);
  }
}

export async function withOfflineScopeLock<T>(
  name: string,
  callback: () => Promise<T>,
): Promise<T> {
  const browser = browserLockRequester();
  if (browser) return browser(name, callback);
  return withInProcessLock(name, callback);
}

// ---------------------------------------------------------------------------
// Fila offline

export interface QueuedMutation {
  id: string;
  createdAt: string;
  /** Chave i18n curta para listar a acao pendente na UI. */
  labelKey: string;
  spec: OfflineMutationSpec;
  idempotencyKey: string;
  /** Identidade que criou a operacao. Nunca e inferida do login seguinte. */
  scope: OfflineSyncScope;
  /** Resumo legivel dado pelo app no enfileiramento (sem corpo nem IDs). */
  summary?: string;
}

export type DroppedMutationReason =
  | "server_rejected"
  | "queue_full"
  | "storage_unavailable"
  | "identity_mismatch"
  | "invalid_payload"
  /** Intencao antiga demais para ser reenviada como se fosse de agora. */
  | "stale";

export type DroppedMutation = {
  id: string;
  createdAt: string;
  labelKey: string;
  idempotencyKey?: string;
  /** Escopo declarado no item; null denuncia payload legado/adulterado. */
  scope: OfflineSyncScope | null;
  droppedAt: string;
  reason: DroppedMutationReason;
  status?: number;
  /** Contexto deliberadamente sem corpo, IDs ou dados do cliente. */
  context?: SafeOperationContext;
  invalidCode?: InvalidPersistedMutationCode;
  /**
   * O que o operador reconhece: "2x Picanha — Mesa 12". Copiado da intencao
   * no momento do descarte; e o unico texto livre que o dead-letter carrega e
   * ele ja nasceu sem dado de cliente (ver `isSafeSummary`).
   */
  summary?: string;
};

export type OfflineQueueSnapshot = {
  pending: QueuedMutation[];
  flushing: boolean;
  /** Total cumulativo nesta sessao de replays confirmados e removidos da fila. */
  appliedCount: number;
  /** Itens nao aplicados, persistidos ate confirmacao humana. */
  droppedCount: number;
  /** Conflitos de concorrencia (409/412) que exigem reconciliacao humana. */
  conflictCount: number;
  /** Demais recusas 4xx do servidor, separadas dos conflitos. */
  rejectedCount: number;
  /** Itens retirados por idade: nunca chegaram ao servidor, e a UI deve dizer
   *  que a intencao e ANTIGA, nao que o servidor recusou. */
  staleCount: number;
  /**
   * O aparelho recusa gravar (quota estourada, navegacao privada). A fila em
   * disco parou de refletir a verdade: o que foi aplicado no servidor ja saiu
   * de `pending` em memoria, mas continua no localStorage. Estado proprio
   * porque "aguardando confirmacao" seria mentira e "nao aplicada" seria pior.
   */
  storageBlocked: boolean;
  /**
   * Os descartes em si, para a tela LISTAR o que nao foi aplicado em vez de
   * so contar. Cada entrada carrega rotulo, motivo, status e o `summary` dado
   * no enfileiramento — nunca corpo, ID ou dado de cliente.
   */
  dropped: DroppedMutation[];
};

export type OfflineEnqueueOptions = {
  /** Resumo legivel da intencao (produto x quantidade, mesa). */
  summary?: string;
};

export type OfflineMutationResult<T> =
  { queued: false; value: T } | { queued: true; value: null };

export type OfflineTransport = {
  /**
   * Reenvia a mutacao com a MESMA chave de idempotencia da tentativa
   * original — o servidor garante exactly-once mesmo se o replay repetir.
   */
  replay: (
    token: string,
    spec: OfflineMutationSpec,
    idempotencyKey: string,
  ) => Promise<unknown>;
  /** Erro de REDE (fetch rejeitado/offline) — HTTP com resposta nao conta. */
  isNetworkError: (error: unknown) => boolean;
  /** Status HTTP do erro, ou null quando nao houve resposta do servidor. */
  errorStatus: (error: unknown) => number | null;
  /** Hint Retry-After em ms, quando o transporte souber extrai-lo. */
  retryAfterMs?: (error: unknown) => number | null;
};

export type OfflineRetryPolicy = {
  /** Status 4xx que NUNCA viram dead-letter: re-tentam com backoff. */
  transientStatuses?: readonly number[];
  /**
   * Status de AUTENTICACAO. Sessao expirada nao e recusa do pedido: o item
   * fica na fila, a passada para e retoma no proximo login da mesma
   * identidade. Nunca vira dead-letter nem agenda retry cego.
   */
  authStatuses?: readonly number[];
  baseDelayMs?: number;
  maxDelayMs?: number;
};

export const DEFAULT_TRANSIENT_STATUSES: readonly number[] = [408, 425, 429];
export const DEFAULT_AUTH_STATUSES: readonly number[] = [401, 403];
const DEFAULT_BASE_DELAY_MS = 2_000;
const DEFAULT_MAX_DELAY_MS = 60_000;
/** 12 h: cobre uma virada de turno sem cobrir uma virada de dia. */
const DEFAULT_MAX_AGE_MS = 12 * 60 * 60 * 1_000;

export type OfflineQueueConfig<
  TOperation extends string = string,
  TResource extends string = string,
> = {
  queueStorageKey: string;
  deadLetterStorageKey: string;
  maxQueue?: number;
  maxDeadLetters?: number;
  /** Chave i18n usada nos dead-letters de payload persistido invalido. */
  invalidPayloadLabelKey: string;
  /**
   * Janela util da intencao, por app: a de uma acao de cozinha e MUITO menor
   * que a de uma acao de salao. Passou disso, a acao vai para revisao humana
   * em vez de ser replayada como se tivesse acabado de acontecer.
   */
  maxAgeMs?: number;
  newId: () => string;
  allowlist: OfflineAllowlist<TOperation, TResource>;
  transport: OfflineTransport;
  retry?: OfflineRetryPolicy;
};

export type OfflineQueue = {
  /**
   * Assincrono desde 02/09/2026: o read-modify-write do storage roda sob a
   * trava de aba do escopo (Web Locks), e trava e assincrona por natureza.
   */
  enqueue(
    scope: OfflineSyncScope,
    labelKey: string,
    spec: OfflineMutationSpec,
    idempotencyKey?: string,
    options?: OfflineEnqueueOptions,
  ): Promise<QueuedMutation>;
  execute<T>(
    token: string,
    scope: OfflineSyncScope | null,
    labelKey: string,
    spec: OfflineMutationSpec,
    options?: OfflineEnqueueOptions,
  ): Promise<OfflineMutationResult<T>>;
  flush(token: string, scope: OfflineSyncScope): Promise<void>;
  clearDropped(scope: OfflineSyncScope): void;
  /**
   * O shell registra token + identidade para o auto-flush do evento `online`
   * E para os retries transitorios agendados: um timer pendente so dispara
   * enquanto a MESMA identidade continuar registrada, sempre com o token
   * registrado no momento do disparo. Registrar null/null (logout) ou outra
   * identidade neutraliza os timers do usuario anterior.
   */
  registerFlushContext(
    token: string | null,
    scope: OfflineSyncScope | null,
  ): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(scope: OfflineSyncScope | null): OfflineQueueSnapshot;
};

const VALID_DROP_REASONS: readonly DroppedMutationReason[] = [
  "server_rejected",
  "queue_full",
  "storage_unavailable",
  "identity_mismatch",
  "invalid_payload",
  "stale",
];

const VALID_INVALID_CODES: readonly InvalidPersistedMutationCode[] = [
  "invalid_json",
  "invalid_container",
  "invalid_entry",
  "duplicate_entry",
  "queue_overflow",
  "payload_too_large",
];

function fingerprintRaw(raw: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return `${raw.length}:${hash >>> 0}`;
}

export function createOfflineQueue<
  TOperation extends string,
  TResource extends string,
>(config: OfflineQueueConfig<TOperation, TResource>): OfflineQueue {
  const {
    queueStorageKey,
    deadLetterStorageKey,
    invalidPayloadLabelKey,
    newId,
    allowlist,
    transport,
  } = config;
  const maxQueue = config.maxQueue ?? DEFAULT_MAX_QUEUE_ITEMS;
  const maxDeadLetters = config.maxDeadLetters ?? DEFAULT_MAX_DEAD_LETTERS;
  const maxAgeMs = config.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const transientStatuses = new Set(
    config.retry?.transientStatuses ?? DEFAULT_TRANSIENT_STATUSES,
  );
  const authStatuses = new Set(
    config.retry?.authStatuses ?? DEFAULT_AUTH_STATUSES,
  );
  const baseDelayMs = config.retry?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = config.retry?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;

  const flushingScopes = new Set<string>();
  const volatileAppliedCounts = new Map<string, number>();
  const volatileDroppedCounts = new Map<string, number>();
  const cachedSnapshots = new Map<string, OfflineQueueSnapshot>();
  const invalidQueueFingerprints = new Map<string, string>();
  const listeners = new Set<() => void>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const retryAttempts = new Map<string, number>();
  /**
   * Ids que ja sairam do mundo (aplicados no servidor ou dead-letterados) mas
   * que o storage se recusou a remover. Sem isto, um aparelho que nao grava
   * reenvia os MESMOS itens em toda passada e a tela promete "aguardam
   * confirmacao" para sempre — foi assim que 5 lancamentos ja aplicados
   * viraram 5 relancamentos manuais e o cliente recebeu tudo em dobro.
   */
  const unpersistedRemovals = new Map<string, Set<string>>();
  const storageBlockedScopes = new Set<string>();

  let onlineFlushContext: {
    token: string;
    scope: OfflineSyncScope;
  } | null = null;

  function storageKey(base: string, scope: OfflineSyncScope): string {
    return `${base}:${scopeId(scope)}`;
  }

  function notify(): void {
    cachedSnapshots.clear();
    for (const listener of listeners) listener();
  }

  function readQueue(scope: OfflineSyncScope): QueuedMutation[] {
    if (typeof localStorage === "undefined") return [];
    const normalizedScope = requireScope(scope);
    const id = scopeId(normalizedScope);
    const key = storageKey(queueStorageKey, normalizedScope);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) {
        invalidQueueFingerprints.delete(id);
        return [];
      }

      const parsed = allowlist.parsePersistedQueue(raw);
      if (parsed.invalid.length === 0) {
        invalidQueueFingerprints.delete(id);
        return parsed.queue;
      }

      // A quarentena que importa e a EM MEMORIA: somente `parsed.queue` volta
      // daqui, entao o item reprovado ja nunca vira fetch. Aqui MORAVA uma
      // escrita que substituia a chave pela parte aprovada. Na primeira
      // pintura depois de um deploy que muda o payload, ela apagava do disco
      // — irreversivelmente e sem uma palavra na tela — os pedidos do cliente
      // gravados pela versao anterior. Nao acrescentava seguranca nenhuma; so
      // destruia.
      //
      // Em vez de apagar, PRESERVA: o raw reprovado vai para um slot de
      // quarentena por escopo (limitado por bytes), material de recuperacao e
      // suporte. Ele NUNCA e realimentado no replay automatico — o unico
      // caminho de fetch continua sendo o item aprovado pela allowlist.
      const fingerprint = fingerprintRaw(raw);
      const firstObservation = invalidQueueFingerprints.get(id) !== fingerprint;
      invalidQueueFingerprints.set(id, fingerprint);
      if (firstObservation) {
        quarantineRaw(normalizedScope, raw);
        recordInvalidPersistedMutations(
          normalizedScope,
          parsed.invalid.slice(0, maxDeadLetters),
        );
      }
      return parsed.queue;
    } catch {
      return [];
    }
  }

  /**
   * Fila pendente REAL: o disco menos as remocoes que o storage recusou a
   * gravar. Sem este filtro, um aparelho que nao grava replayaria para sempre
   * o que o servidor ja aplicou.
   */
  function readPendingQueue(scope: OfflineSyncScope): QueuedMutation[] {
    const queue = readQueue(scope);
    const removed = unpersistedRemovals.get(scopeId(requireScope(scope)));
    if (!removed || removed.size === 0) return queue;
    return queue.filter((entry) => !removed.has(entry.id));
  }

  function quarantineRaw(scope: OfflineSyncScope, raw: string): void {
    if (typeof localStorage === "undefined") return;
    // Teto de bytes: `payload_too_large`/`invalid_json` nao podem virar vetor
    // de estouro de quota. Um slot por escopo — o mais antigo cede lugar.
    if (raw.length > DEFAULT_MAX_PERSISTED_BYTES) return;
    try {
      localStorage.setItem(
        `${queueStorageKey}:quarantine:${scopeId(scope)}`,
        raw,
      );
    } catch {
      // Sem espaco para a copia: a quarentena em memoria ja impede o replay.
    }
  }

  function writeQueue(
    scope: OfflineSyncScope,
    queue: QueuedMutation[],
  ): boolean {
    if (typeof localStorage === "undefined") return false;
    const id = scopeId(requireScope(scope));
    try {
      localStorage.setItem(
        storageKey(queueStorageKey, scope),
        JSON.stringify(queue),
      );
    } catch {
      storageBlockedScopes.add(id);
      notify();
      return false;
    }
    // A escrita passou: tudo o que estava so em memoria acabou de virar disco.
    unpersistedRemovals.delete(id);
    storageBlockedScopes.delete(id);
    notify();
    return true;
  }

  /**
   * Remove a CABECA relendo o storage, nunca a partir da copia em memoria.
   *
   * O `flush` faz `await` no meio do laco. Uma mutacao enfileirada nesse
   * intervalo (o garcom toca em mais um produto enquanto o replay esta em voo)
   * entra no localStorage; gravar de volta o `rest` calculado ANTES do await
   * apagava esse item sem dead-letter, sem contador e sem alerta — comida
   * pedida pelo cliente sumindo em silencio.
   *
   * Quando o storage recusa a escrita, o item removido e marcado em memoria em
   * vez de re-tentado: ele ja saiu do mundo (foi aplicado no servidor ou foi
   * dead-letterado) e repeti-lo seria duplicar.
   */
  function dropHead(
    scope: OfflineSyncScope,
    head: QueuedMutation,
  ): Promise<QueuedMutation[]> {
    const id = scopeId(requireScope(scope));
    return withOfflineScopeLock(storageLockName(scope), async () => {
      const remaining = readPendingQueue(scope).filter(
        (entry) => entry.id !== head.id,
      );
      if (!writeQueue(scope, remaining)) {
        const removed = unpersistedRemovals.get(id) ?? new Set<string>();
        removed.add(head.id);
        unpersistedRemovals.set(id, removed);
        notify();
      }
      return remaining;
    });
  }

  /** Trava curta do read-modify-write da chave de fila do escopo. */
  function storageLockName(scope: OfflineSyncScope): string {
    return `${queueStorageKey}:lock:${scopeId(scope)}`;
  }

  /** Trava da PASSADA de replay: uma aba drena por vez, nunca duas. */
  function flushLockName(scope: OfflineSyncScope): string {
    return `${queueStorageKey}:flush:${scopeId(scope)}`;
  }

  function isDroppedMutation(value: unknown): value is DroppedMutation {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const candidate = value as Partial<DroppedMutation>;
    return (
      typeof candidate.id === "string" &&
      candidate.id.length > 0 &&
      candidate.id.length <= 500 &&
      typeof candidate.createdAt === "string" &&
      candidate.createdAt.length <= 100 &&
      Number.isFinite(Date.parse(candidate.createdAt)) &&
      typeof candidate.labelKey === "string" &&
      candidate.labelKey.length > 0 &&
      candidate.labelKey.length <= 500 &&
      (candidate.idempotencyKey === undefined ||
        (typeof candidate.idempotencyKey === "string" &&
          candidate.idempotencyKey.length > 0 &&
          candidate.idempotencyKey.length <= 500)) &&
      (candidate.scope === null ||
        normalizeOfflineScope(candidate.scope) !== null) &&
      typeof candidate.droppedAt === "string" &&
      candidate.droppedAt.length <= 100 &&
      Number.isFinite(Date.parse(candidate.droppedAt)) &&
      typeof candidate.reason === "string" &&
      VALID_DROP_REASONS.includes(candidate.reason) &&
      (candidate.status === undefined ||
        (Number.isInteger(candidate.status) &&
          candidate.status >= 100 &&
          candidate.status <= 599)) &&
      (candidate.context === undefined ||
        allowlist.isSafeContext(candidate.context)) &&
      (candidate.invalidCode === undefined ||
        VALID_INVALID_CODES.includes(candidate.invalidCode)) &&
      (candidate.summary === undefined || isSafeSummary(candidate.summary))
    );
  }

  function readDeadLetters(scope: OfflineSyncScope): DroppedMutation[] {
    if (typeof localStorage === "undefined") return [];
    try {
      const key = storageKey(deadLetterStorageKey, scope);
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const valid = parsed.filter(isDroppedMutation).slice(-maxDeadLetters);
      if (valid.length !== parsed.length) {
        try {
          localStorage.setItem(key, JSON.stringify(valid));
        } catch {
          // O snapshot usa apenas registros validados mesmo sem sanea-los.
        }
      }
      return valid;
    } catch {
      return [];
    }
  }

  function appendDeadLetters(
    storageScope: OfflineSyncScope,
    droppedEntries: DroppedMutation[],
  ): void {
    if (droppedEntries.length === 0) return;
    const normalizedStorageScope = requireScope(storageScope);

    if (typeof localStorage !== "undefined") {
      try {
        const incomingIds = new Set(droppedEntries.map((entry) => entry.id));
        const deadLetters = [
          ...readDeadLetters(normalizedStorageScope).filter(
            (candidate) => !incomingIds.has(candidate.id),
          ),
          ...droppedEntries,
        ].slice(-maxDeadLetters);
        localStorage.setItem(
          storageKey(deadLetterStorageKey, normalizedStorageScope),
          JSON.stringify(deadLetters),
        );
        notify();
        return;
      } catch {
        // Se o storage inteiro estiver indisponivel, ao menos sinaliza na
        // sessao.
      }
    }

    const id = scopeId(normalizedStorageScope);
    volatileDroppedCounts.set(
      id,
      (volatileDroppedCounts.get(id) ?? 0) + droppedEntries.length,
    );
    notify();
  }

  function recordInvalidPersistedMutations(
    storageScope: OfflineSyncScope,
    invalidEntries: InvalidPersistedMutation<TOperation, TResource>[],
  ): void {
    const now = new Date().toISOString();
    appendDeadLetters(
      storageScope,
      invalidEntries.map((invalid) => ({
        id: newId(),
        createdAt: now,
        labelKey: invalidPayloadLabelKey,
        scope: storageScope,
        droppedAt: now,
        reason: "invalid_payload" as const,
        context: invalid.context ?? undefined,
        invalidCode: invalid.code,
      })),
    );
  }

  function recordDroppedMutation(
    storageScope: OfflineSyncScope,
    entry: QueuedMutation,
    reason: DroppedMutationReason,
    status?: number,
  ): void {
    const normalizedStorageScope = requireScope(storageScope);
    const dropped: DroppedMutation = {
      id: entry.id,
      createdAt: entry.createdAt,
      labelKey: entry.labelKey,
      idempotencyKey: entry.idempotencyKey,
      scope: entry.scope ? normalizeOfflineScope(entry.scope) : null,
      droppedAt: new Date().toISOString(),
      reason,
      status,
      context: allowlist.safeContext(entry.spec) ?? undefined,
      summary: isSafeSummary(entry.summary) ? entry.summary : undefined,
    };
    appendDeadLetters(normalizedStorageScope, [dropped]);
  }

  function recordAppliedMutation(scope: OfflineSyncScope): void {
    const id = scopeId(scope);
    volatileAppliedCounts.set(id, (volatileAppliedCounts.get(id) ?? 0) + 1);
    notify();
  }

  function clearRetryTimer(id: string): void {
    const timer = retryTimers.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      retryTimers.delete(id);
    }
  }

  /**
   * Transitorio (408/425/429): o item FICA na fila e um retry e agendado com
   * backoff exponencial. Retry-After do servidor, quando o transporte souber
   * ler, tem prioridade sobre o backoff calculado (limitado ao teto).
   *
   * O timer NAO captura credencial nem identidade de execucao: no disparo ele
   * so prossegue se o contexto REGISTRADO (registerFlushContext) ainda for a
   * MESMA identidade dona da fila agendada, e usa o token registrado naquele
   * momento. Logout ou troca de usuario neutraliza o disparo — a autenticacao
   * real e por cookie, entao replay sob a sessao seguinte executaria a fila
   * do usuario antigo com a identidade nova. O item permanece na fila e e
   * retomado no proximo login da mesma identidade (semantica igual a de
   * queda de rede).
   */
  function scheduleTransientRetry(
    scope: OfflineSyncScope,
    error: unknown,
  ): void {
    const id = scopeId(scope);
    if (retryTimers.has(id)) return;
    const attempt = (retryAttempts.get(id) ?? 0) + 1;
    retryAttempts.set(id, attempt);
    const backoff = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
    const hinted = transport.retryAfterMs?.(error) ?? null;
    const delay =
      hinted !== null ? Math.min(maxDelayMs, Math.max(hinted, 0)) : backoff;
    const timer = setTimeout(() => {
      retryTimers.delete(id);
      const context = onlineFlushContext;
      if (!context || !sameScope(context.scope, scope)) return;
      flushInBackground(context.token, context.scope);
    }, delay);
    retryTimers.set(id, timer);
  }

  function buildEntry(
    normalizedScope: OfflineSyncScope,
    labelKey: string,
    spec: OfflineMutationSpec,
    idempotencyKey: string,
    options: OfflineEnqueueOptions,
  ): QueuedMutation {
    const summary = normalizeSummary(options.summary);
    return {
      id: newId(),
      createdAt: new Date().toISOString(),
      labelKey,
      spec,
      idempotencyKey,
      scope: normalizedScope,
      ...(summary === undefined ? {} : { summary }),
    };
  }

  /**
   * O ler-e-gravar propriamente dito. PRESSUPOE a trava de storage do escopo
   * ja tomada pelo chamador — e o `readPendingQueue` daqui que decide o teto
   * da fila e a ordem final.
   */
  function appendUnderLock(
    normalizedScope: OfflineSyncScope,
    entry: QueuedMutation,
  ): QueuedMutation {
    const queue = readPendingQueue(normalizedScope);
    if (queue.length >= maxQueue) {
      recordDroppedMutation(normalizedScope, entry, "queue_full");
      throw new Error("offline_queue_full");
    }

    if (!writeQueue(normalizedScope, [...queue, entry])) {
      recordDroppedMutation(normalizedScope, entry, "storage_unavailable");
      throw new Error("offline_queue_unavailable");
    }
    return entry;
  }

  function enqueue(
    scope: OfflineSyncScope,
    labelKey: string,
    spec: OfflineMutationSpec,
    idempotencyKey = newId(),
    options: OfflineEnqueueOptions = {},
  ): Promise<QueuedMutation> {
    const normalizedScope = requireScope(scope);
    allowlist.validateInput(labelKey, spec);
    const entry = buildEntry(
      normalizedScope,
      labelKey,
      spec,
      idempotencyKey,
      options,
    );
    // Ler-e-gravar sob a trava do escopo: outra aba que enfileira no mesmo
    // instante nao apaga esta intencao nem tem a sua apagada por esta.
    return withOfflineScopeLock(storageLockName(normalizedScope), async () =>
      appendUnderLock(normalizedScope, entry),
    );
  }

  /**
   * Uma passada disparada em SEGUNDO PLANO (ninguem aguarda o resultado).
   *
   * Ate 03/09/2026 estes disparos eram `void flush(...)` sem `.catch`: uma
   * rejeicao — `errorStatus`/`retryAfterMs` do transporte lancando, storage
   * caindo no meio — virava `unhandledrejection` no navegador, que sobe para
   * o relatorio de erro do painel como se fosse defeito de tela, em vez de
   * ficar no estado da fila. A fila NAO some por causa disto: os itens
   * continuam no storage e o proximo `online`/enqueue tenta de novo. O que
   * este `catch` garante e que o snapshot seja repintado e a rejeicao morra
   * aqui, onde ha contexto para ela.
   */
  function flushInBackground(token: string, scope: OfflineSyncScope): void {
    void flush(token, scope).catch(() => {
      notify();
    });
  }

  /**
   * Executa a primeira tentativa e o replay com a MESMA chave. Assim, se o
   * servidor tiver concluido a operacao mas a resposta cair, a reconexao
   * recebe o resultado idempotente em vez de repetir o efeito.
   *
   * FIFO: com item pendente no escopo, a acao nova NAO vai direto — entra
   * atras e a fila e drenada em ordem. Era o unico jeito de o `send` da
   * comanda nunca chegar ao servidor antes do `add-item` que o precede; a
   * garantia morava num `disabled` de uma tela e as outras telas nao a tinham.
   */
  async function execute<T>(
    token: string,
    scope: OfflineSyncScope | null,
    labelKey: string,
    spec: OfflineMutationSpec,
    options: OfflineEnqueueOptions = {},
  ): Promise<OfflineMutationResult<T>> {
    const normalizedScope = scope ? requireScope(scope) : null;
    if (!normalizedScope) throw new Error("offline_queue_scope_required");
    allowlist.validateInput(labelKey, spec);
    const idempotencyKey = newId();
    // A DECISAO DO FIFO E O ENFILEIRAMENTO SOB A MESMA TRAVA. Ate 03/09/2026
    // o `readPendingQueue` da decisao ficava FORA da trava de storage: entre
    // ler "fila vazia" e sair para o servidor cabia um enqueue de outra aba, e
    // esta acao passava na frente de um item que ja existia — exatamente o
    // furo de FIFO que a trava existe para fechar.
    const enfileirado = await withOfflineScopeLock(
      storageLockName(normalizedScope),
      async () =>
        readPendingQueue(normalizedScope).length > 0
          ? appendUnderLock(
              normalizedScope,
              buildEntry(
                normalizedScope,
                labelKey,
                spec,
                idempotencyKey,
                options,
              ),
            )
          : null,
    );
    if (enfileirado) {
      // Drena em ordem agora mesmo: a rede pode estar de volta e, se nao
      // estiver, a passada para na cabeca como sempre parou.
      flushInBackground(token, normalizedScope);
      return { queued: true, value: null };
    }
    try {
      return {
        queued: false,
        value: (await transport.replay(token, spec, idempotencyKey)) as T,
      };
    } catch (error) {
      if (!transport.isNetworkError(error)) throw error;
      await enqueue(normalizedScope, labelKey, spec, idempotencyKey, options);
      return { queued: true, value: null };
    }
  }

  /**
   * Reenvia em ordem. Para no primeiro erro de rede/5xx; 4xx PERMANENTE
   * descarta o item (dead-letter); 4xx TRANSITORIO (408/425/429) mantem o
   * item e agenda retry com backoff.
   */
  async function flush(token: string, scope: OfflineSyncScope): Promise<void> {
    const normalizedScope = requireScope(scope);
    const id = scopeId(normalizedScope);
    if (flushingScopes.has(id)) return;
    // Uma passada explicita substitui qualquer retry agendado para o escopo.
    clearRetryTimer(id);
    flushingScopes.add(id);
    notify();
    try {
      // A passada INTEIRA fica sob a trava de flush do escopo: outra aba que
      // tambem acordou no `online` espera esta terminar e, ao entrar, ja
      // encontra a fila sem as cabecas aplicadas — em vez de replaya-las em
      // paralelo com a mesma chave.
      await withOfflineScopeLock(flushLockName(normalizedScope), () =>
        drainInOrder(token, normalizedScope, id),
      );
    } finally {
      flushingScopes.delete(id);
      notify();
    }
  }

  async function drainInOrder(
    token: string,
    normalizedScope: OfflineSyncScope,
    id: string,
  ): Promise<void> {
    let queue = await withOfflineScopeLock(
      storageLockName(normalizedScope),
      async () => {
        const pending = readPendingQueue(normalizedScope);
        if (unpersistedRemovals.has(id)) {
          // O aparelho pode ter voltado a aceitar escrita. Reconcilia o disco
          // com o que ja saiu do mundo ANTES de replayar qualquer coisa: sem
          // isto, a remocao viveria so nesta aba e um reload ressuscitaria
          // itens que o servidor ja aplicou.
          writeQueue(normalizedScope, pending);
        }
        return pending;
      },
    );
    while (queue.length > 0) {
      const [head] = queue;
      const entryScope = head.scope ? normalizeOfflineScope(head.scope) : null;
      if (!entryScope || !sameScope(entryScope, normalizedScope)) {
        // Defesa contra dados legados/adulterados: nunca executa uma
        // operacao sob o cookie de uma identidade diferente da que a criou.
        recordDroppedMutation(normalizedScope, head, "identity_mismatch");
        queue = await dropHead(normalizedScope, head);
        continue;
      }
      // Prazo de validade, fail-closed: `createdAt` e escrito pelo proprio
      // aparelho e mora num storage que este pacote ja trata como
      // adulteravel, entao idade ilegivel ou NEGATIVA (relogio no futuro)
      // conta como velha. Sai da fila para revisao humana com motivo
      // proprio — segurar como cabeca eterna travaria as acoes novas atras.
      const age = Date.now() - Date.parse(head.createdAt);
      if (!Number.isFinite(age) || age < 0 || age > maxAgeMs) {
        recordDroppedMutation(normalizedScope, head, "stale");
        queue = await dropHead(normalizedScope, head);
        continue;
      }
      try {
        await transport.replay(token, head.spec, head.idempotencyKey);
        retryAttempts.delete(id);
        // A aplicacao aconteceu no SERVIDOR. Contar so quando o disco local
        // aceita gravar era a inversao que produzia a mentira "nada foi
        // enviado" sobre itens que o servidor ja tinha.
        recordAppliedMutation(normalizedScope);
        queue = await dropHead(normalizedScope, head);
      } catch (error) {
        const status = transport.errorStatus(error);
        if (status !== null && authStatuses.has(status)) {
          // Sessao expirada nao e recusa do pedido: o item FICA e a passada
          // para. Descartar aqui drenava a fila inteira num 401 e o pedido
          // do cliente virava dead-letter sem corpo, irrecuperavel.
          break;
        }
        const isPermanentRejection =
          status !== null &&
          status >= 400 &&
          status < 500 &&
          !transientStatuses.has(status);
        if (isPermanentRejection) {
          // O servidor respondeu e recusou: o mundo mudou. O item vai para o
          // dead-letter COM o resumo que o app deu (para o garcom ver o que
          // caiu) e a fila SEGUE: a comanda continua com os itens aceitos —
          // segurar o resto atras de um item recusado deixaria o cliente
          // sem o que a cozinha ja podia fazer.
          recordDroppedMutation(
            normalizedScope,
            head,
            "server_rejected",
            status,
          );
          queue = await dropHead(normalizedScope, head);
          continue;
        }
        if (status !== null && transientStatuses.has(status)) {
          // Transitorio: o item permanece na fila; re-tenta com backoff.
          scheduleTransientRetry(normalizedScope, error);
        }
        // Sem rede (ou 5xx): mantem a fila e tenta de novo depois.
        break;
      }
    }
    if (queue.length === 0) {
      retryAttempts.delete(id);
    }
  }

  function clearDropped(scope: OfflineSyncScope): void {
    const normalizedScope = requireScope(scope);
    volatileDroppedCounts.delete(scopeId(normalizedScope));
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.removeItem(
          storageKey(deadLetterStorageKey, normalizedScope),
        );
      } catch {
        // O proximo snapshot continuara honesto se o storage nao aceitar
        // escrita.
      }
    }
    notify();
  }

  function handleStorage(event: StorageEvent): void {
    if (
      event.key?.startsWith(`${queueStorageKey}:`) ||
      event.key?.startsWith(`${deadLetterStorageKey}:`)
    ) {
      notify();
    }
  }

  function handleOnline(): void {
    if (onlineFlushContext) {
      flushInBackground(onlineFlushContext.token, onlineFlushContext.scope);
    }
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (listeners.size === 1 && typeof window !== "undefined") {
      window.addEventListener("online", handleOnline);
      window.addEventListener("storage", handleStorage);
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.removeEventListener("online", handleOnline);
        window.removeEventListener("storage", handleStorage);
      }
    };
  }

  function registerFlushContext(
    token: string | null,
    scope: OfflineSyncScope | null,
  ): void {
    const normalizedScope = scope ? normalizeOfflineScope(scope) : null;
    onlineFlushContext =
      token && normalizedScope ? { token, scope: normalizedScope } : null;
  }

  const EMPTY_SNAPSHOT: OfflineQueueSnapshot = {
    pending: [],
    flushing: false,
    appliedCount: 0,
    droppedCount: 0,
    conflictCount: 0,
    rejectedCount: 0,
    staleCount: 0,
    storageBlocked: false,
    dropped: [],
  };

  function getSnapshot(scope: OfflineSyncScope | null): OfflineQueueSnapshot {
    if (!scope) return EMPTY_SNAPSHOT;
    const normalizedScope = normalizeOfflineScope(scope);
    if (!normalizedScope) return EMPTY_SNAPSHOT;
    const id = scopeId(normalizedScope);
    let snapshot = cachedSnapshots.get(id);
    if (!snapshot) {
      // A FILA E LIDA PRIMEIRO, de proposito: ler a fila e o que descobre
      // payload invalido e registra os dead-letters correspondentes. Lendo os
      // descartes antes, o snapshot cacheado nascia com droppedCount ZERO e a
      // faixa "N acoes nao foram aplicadas" nao aparecia nessa pintura — era
      // isso que tornava a perda por deploy invisivel para o garcom.
      const pending = readPendingQueue(normalizedScope);
      const deadLetters = readDeadLetters(normalizedScope);
      const isConflict = (entry: DroppedMutation) =>
        entry.reason === "server_rejected" &&
        (entry.status === 409 || entry.status === 412);
      snapshot = {
        pending,
        flushing: flushingScopes.has(id),
        appliedCount: volatileAppliedCounts.get(id) ?? 0,
        droppedCount: deadLetters.length + (volatileDroppedCounts.get(id) ?? 0),
        conflictCount: deadLetters.filter(isConflict).length,
        rejectedCount: deadLetters.filter(
          (entry) => entry.reason === "server_rejected" && !isConflict(entry),
        ).length,
        staleCount: deadLetters.filter((entry) => entry.reason === "stale")
          .length,
        storageBlocked: storageBlockedScopes.has(id),
        dropped: deadLetters,
      };
      cachedSnapshots.set(id, snapshot);
    }
    return snapshot;
  }

  return {
    enqueue,
    execute,
    flush,
    clearDropped,
    registerFlushContext,
    subscribe,
    getSnapshot,
  };
}
