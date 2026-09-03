import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';

/**
 * Transacao recuperavel do pedido publico.
 *
 * O valor persistido e o comando CONGELADO, nao uma referencia ao carrinho.
 * Depois que o primeiro byte pode ter chegado ao servidor, editar o carrinho e
 * montar outro corpo com a mesma chave seria uma violacao de idempotencia.
 */

export type TransactionResult = {
  trackingToken: string;
  status: string;
  totalCents: number;
  /**
   * PARA QUANDO, quando o pedido foi agendado (ISO com fuso, como o servidor o
   * devolveu).
   *
   * Ele entra na allowlist do tombstone porque a FAIXA DE PEDIDO ATIVO precisa
   * dele: o acompanhamento publico nao devolve `scheduledFor`, entao sem
   * guarda-lo aqui a faixa de um pedido para amanha diria so "Pedido em
   * andamento" — e a pessoa ficaria esperando comida hoje.
   *
   * Nao e dado sensivel e nao e dinheiro: e a hora que a propria pessoa
   * escolheu, ja publica no link de acompanhamento que ela guardou.
   */
  scheduledFor?: string;
};

export type ReplayOrderTransaction = {
  version: 2;
  id: string;
  key: string;
  payloadHash: string;
  /** JSON canonico. Esta string e enviada sem ser serializada de novo. */
  snapshot: string;
  createdAt: number;
  expiresAt: number;
  outcome:
    | { state: 'prepared'; attempts: number }
    | { state: 'unknown'; attempts: number; at: number };
};

export type ConfirmedOrderTransaction = {
  version: 2;
  id: string;
  createdAt: number;
  expiresAt: number;
  outcome: { state: 'confirmed'; at: number; result: TransactionResult };
};

export type RejectedOrderTransaction = {
  version: 2;
  id: string;
  createdAt: number;
  outcome: { state: 'rejected'; at: number; status: number; code: string };
};

export type PublicOrderTransaction =
  | ReplayOrderTransaction
  | ConfirmedOrderTransaction
  | RejectedOrderTransaction;

export function isReplayOrderTransaction(
  transaction: PublicOrderTransaction,
): transaction is ReplayOrderTransaction {
  return (
    'snapshot' in transaction &&
    (transaction.outcome.state === 'prepared' ||
      transaction.outcome.state === 'unknown')
  );
}

function isConfirmedOrderTransaction(
  transaction: PublicOrderTransaction,
): transaction is ConfirmedOrderTransaction {
  return (
    'expiresAt' in transaction && transaction.outcome.state === 'confirmed'
  );
}

export type TransactionStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;

/** Rascunho que nunca cruzou a rede: pode expirar e ser descartado. */
export const ORDER_PREPARED_TTL_MS = 30 * 60_000;
/** Janela operacional publicada no envelope; tentativa/unknown nao auto-apaga. */
export const ORDER_RECOVERY_TTL_MS = 7 * 24 * 60 * 60_000;
/**
 * O TETO DE PII DO SNAPSHOT (LGPD-06/PUB-05, 02/09/2026).
 *
 * `snapshot` e o corpo canonico do pedido: nome, telefone, endereco, itens e
 * observacao, em JSON claro no `localStorage`. Ate esta data ele podia ficar
 * ali PARA SEMPRE, e o codigo dizia isso por extenso: so um rascunho
 * `prepared` com `attempts === 0` expirava; desde a primeira tentativa o
 * envelope ficava de pe "ate uma resposta autoritativa", e `unknown` e
 * exatamente o estado em que essa resposta nunca chegou. Um pedido que caiu
 * numa rede ruim deixava o endereco da pessoa no aparelho indefinidamente.
 *
 * TRINTA DIAS CONTADOS DE `createdAt`, e nao do `expiresAt` renovavel: o que
 * vence aqui e a IDADE do dado pessoal, e um envelope que se renova sozinho a
 * cada leitura nunca venceria.
 *
 * POR QUE ISTO NAO ARRISCA DINHEIRO. O envelope existe para impedir um segundo
 * POST do mesmo comando enquanto a primeira resposta e desconhecida. Essa
 * janela e de minutos: o ticket publico do outro lado expira em horas
 * (`PublicOrderTicket.expiresAt`) e a tela de acompanhamento resolve o estado
 * na primeira reabertura. Aos trinta dias nao ha POST em voo para proteger —
 * ha so o nome e o endereco de alguem. E o descarte nao "libera" um reenvio:
 * sem snapshot nao existe corpo para reenviar, e a pessoa recomeca do
 * cardapio, com `clientRequestId` novo.
 *
 * O TOMBSTONE CONFIRMADO NAO E TOCADO por este teto: ele nao tem PII (so
 * token, status e total) e e o que sustenta a faixa de acompanhamento.
 */
export const ORDER_SNAPSHOT_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const MAX_SNAPSHOT_BYTES = 64 * 1024;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const ORDER_STATUSES = new Set([
  'PENDING_REVIEW',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED_BY_CUSTOMER',
]);

/**
 * v3 (Onda 5 — multi-pedido): o VALOR guardado deixou de ser uma transacao e
 * virou um CONTEINER versionado — o comando ativo (no maximo UM; e ele que a
 * maquina de dinheiro protege) e a lista de tombstones confirmados ainda em
 * andamento. Cada item dentro do conteiner continua sendo o envelope
 * `version: 2` de sempre: validacao, allowlist e regra de PII por item NAO
 * mudaram — mudou so quem os agrupa.
 */
export function orderTransactionStorageKey(slug: string): string {
  return `shop:public-order:v3:${slug}`;
}

/** A chave do formato antigo (uma transacao so). Lida para MIGRAR, uma vez. */
export function legacyOrderTransactionStorageKey(slug: string): string {
  return `shop:public-order:v2:${slug}`;
}

/**
 * O estado inteiro que a loja guarda por slug.
 *
 * `active` e o comando NAO-resolvido (prepared/unknown): continua sendo unico,
 * porque ele bloqueia novo envio ate uma resposta autoritativa. `confirmed` sao
 * os tombstones de pedidos que o servidor JA confirmou e que este aparelho
 * ainda acompanha — do mais antigo para o mais novo, ate o teto.
 */
export type StoredOrderState = {
  active: ReplayOrderTransaction | null;
  confirmed: ConfirmedOrderTransaction[];
};

/**
 * Quantos pedidos confirmados ficam em acompanhamento ao mesmo tempo. Tres:
 * mais que isso e a mesa inteira pedindo pelo mesmo celular, e o mais antigo —
 * o mais provavel de ja ter terminado — cede a vaga quando o quarto chega.
 * Terminar de verdade (ENTREGUE/RETIRADO/CANCELADO, descoberto via tracking)
 * remove pelo caminho normal: `settleConfirmedOrder`.
 */
export const MAX_ACTIVE_CONFIRMED_ORDERS = 3;

function deviceStorage(): TransactionStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** JSON estavel: objetos ordenados; arrays preservam a ordem escolhida. */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>();
  const visit = (current: unknown): string => {
    if (current === null) return 'null';
    if (typeof current === 'string' || typeof current === 'boolean') {
      return JSON.stringify(current);
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('non-finite number');
      return JSON.stringify(current);
    }
    if (typeof current !== 'object') throw new TypeError('unsupported value');
    if (seen.has(current)) throw new TypeError('cyclic value');
    seen.add(current);
    try {
      if (Array.isArray(current)) {
        return `[${current.map((entry) => visit(entry)).join(',')}]`;
      }
      const record = current as Record<string, unknown>;
      const body = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${visit(record[key])}`)
        .join(',');
      return `{${body}}`;
    } finally {
      seen.delete(current);
    }
  };
  return visit(value);
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function createOrderTransaction(
  buildPayload: (id: string) => Record<string, unknown>,
  options: { id: string; now?: number },
): Promise<ReplayOrderTransaction> {
  if (!UUID.test(options.id)) throw new TypeError('transaction id must be UUID');
  const payload = buildPayload(options.id);
  if (payload.clientRequestId !== options.id) {
    throw new TypeError('clientRequestId must equal transaction id');
  }
  const snapshot = canonicalJson(payload);
  if (new TextEncoder().encode(snapshot).byteLength > MAX_SNAPSHOT_BYTES) {
    throw new TypeError('transaction snapshot is too large');
  }
  const createdAt = options.now ?? Date.now();
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new TypeError('invalid transaction timestamp');
  }
  return {
    version: 2,
    id: options.id,
    key: options.id,
    payloadHash: await sha256Hex(snapshot),
    snapshot,
    createdAt,
    expiresAt: createdAt + ORDER_PREPARED_TTL_MS,
    outcome: { state: 'prepared', attempts: 0 },
  };
}

/**
 * O agendamento guardado: ausente, ou um instante legivel.
 *
 * Teto de tamanho pelo mesmo motivo do snapshot: o que volta do storage e
 * texto de origem desconhecida, e `Date.parse` aceita coisas longas demais
 * para caber numa data.
 */
function validScheduledFor(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' &&
      value.length <= 40 &&
      Number.isFinite(Date.parse(value)))
  );
}

function validResult(value: unknown): value is TransactionResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  const keys = Object.keys(result).sort().join(',');
  return (
    // A allowlist tem DOIS formatos porque o agendamento e opcional: o
    // tombstone gravado antes desta frente (e todo pedido para agora) continua
    // com as tres chaves de sempre, e exigir a quarta apagaria a faixa de todo
    // pedido em andamento no aparelho de quem atualizou a loja.
    (keys === 'status,totalCents,trackingToken' ||
      keys === 'scheduledFor,status,totalCents,trackingToken') &&
    validScheduledFor(result.scheduledFor) &&
    typeof result.trackingToken === 'string' &&
    result.trackingToken.length >= 20 &&
    result.trackingToken.length <= 512 &&
    typeof result.status === 'string' &&
    ORDER_STATUSES.has(result.status) &&
    Number.isSafeInteger(result.totalCents) &&
    Number(result.totalCents) > 0 &&
    Number(result.totalCents) <= MAX_PUBLIC_ORDER_CENTS
  );
}

function validReplayOutcome(
  value: unknown,
): value is ReplayOrderTransaction['outcome'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  if (outcome.state === 'prepared') {
    return (
      Object.keys(outcome).sort().join(',') === 'attempts,state' &&
      Number.isSafeInteger(outcome.attempts) &&
      Number(outcome.attempts) >= 0
    );
  }
  if (outcome.state === 'unknown') {
    return (
      Object.keys(outcome).sort().join(',') === 'at,attempts,state' &&
      Number.isSafeInteger(outcome.attempts) &&
      Number(outcome.attempts) >= 1 &&
      Number.isSafeInteger(outcome.at) &&
      Number(outcome.at) >= 0
    );
  }
  return false;
}

function validConfirmedOutcome(
  value: unknown,
): value is ConfirmedOrderTransaction['outcome'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  return (
    Object.keys(outcome).sort().join(',') === 'at,result,state' &&
    outcome.state === 'confirmed' &&
    Number.isSafeInteger(outcome.at) &&
    Number(outcome.at) >= 0 &&
    validResult(outcome.result)
  );
}

/**
 * Valida UM envelope guardado — exatamente as regras de sempre, agora puras.
 *
 * Devolve `null` para tudo que nao for um envelope integro: a REMOCAO do que
 * foi recusado e responsabilidade de quem le o conteiner, que sabe se o item
 * era o ativo, um tombstone da lista ou o valor legado inteiro.
 */
function validateStoredTransaction(
  value: unknown,
  now: number,
): PublicOrderTransaction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const commonValid =
    record.version === 2 &&
    typeof record.id === 'string' &&
    UUID.test(record.id) &&
    Number.isSafeInteger(record.createdAt) &&
    Number(record.createdAt) >= 0 &&
    Number.isSafeInteger(record.expiresAt) &&
    Number(record.expiresAt) > Number(record.createdAt);
  if (!commonValid) return null;

  if (validConfirmedOutcome(record.outcome)) {
    const keys = Object.keys(record).sort().join(',');
    if (keys !== 'createdAt,expiresAt,id,outcome,version') return null;
    // Confirmado e um tombstone sem PII. Quem o remove e o tracking dizendo
    // que o pedido TERMINOU (`settleConfirmedOrder`) ou o teto da lista;
    // relogio civil nunca o apaga.
    return value as ConfirmedOrderTransaction;
  }

  const replayValid =
    Object.keys(record).sort().join(',') ===
      'createdAt,expiresAt,id,key,outcome,payloadHash,snapshot,version' &&
    record.key === record.id &&
    typeof record.payloadHash === 'string' &&
    SHA256.test(record.payloadHash) &&
    typeof record.snapshot === 'string' &&
    new TextEncoder().encode(record.snapshot).byteLength <= MAX_SNAPSHOT_BYTES &&
    validReplayOutcome(record.outcome);
  if (!replayValid) return null;
  const replay = value as ReplayOrderTransaction;
  // Somente um rascunho NUNCA enviado pode expirar automaticamente. Desde a
  // primeira tentativa, o mesmo UUID/snapshot continua bloqueando novo envio
  // ate uma resposta autoritativa, mesmo se o relogio do aparelho mudar.
  if (
    replay.outcome.state === 'prepared' &&
    replay.outcome.attempts === 0 &&
    replay.expiresAt <= now
  ) {
    return null;
  }
  // O TETO DE PII vale para TODO replay, inclusive o que ja tentou e nunca
  // soube o desfecho — ver `ORDER_SNAPSHOT_MAX_AGE_MS`. Este e o unico corte
  // que alcanca `unknown`, e por isso ele vem depois do corte de rascunho e
  // nao no lugar dele: os dois prazos medem coisas diferentes (a janela
  // operacional e a idade do dado pessoal).
  if (replay.createdAt + ORDER_SNAPSHOT_MAX_AGE_MS <= now) {
    return null;
  }
  return replay;
}

/**
 * Persiste o conteiner v3. Tombstones passam SEMPRE pela copia de allowlist —
 * a mesma regra do formato antigo: propriedade extra que chegue por tipagem
 * estrutural (payment/chargeId/qrCodeText) nunca alcanca o localStorage.
 * Estado vazio REMOVE a chave: ausencia e o zero deste modulo.
 */
function persistOrderState(
  slug: string,
  state: StoredOrderState,
  storage: TransactionStorage,
): boolean {
  try {
    const key = orderTransactionStorageKey(slug);
    const confirmed = state.confirmed
      .slice(-MAX_ACTIVE_CONFIRMED_ORDERS)
      .map((entry) => ({
        version: 2 as const,
        id: entry.id,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
        outcome: {
          state: 'confirmed' as const,
          at: entry.outcome.at,
          result: {
            trackingToken: entry.outcome.result.trackingToken,
            status: entry.outcome.result.status,
            totalCents: entry.outcome.result.totalCents,
            // Espalhado condicionalmente: o pedido para agora continua
            // gravando as MESMAS tres chaves de sempre, e nao um `undefined`
            // que o `JSON.stringify` some mas a comparacao de chaves nao.
            ...(entry.outcome.result.scheduledFor
              ? { scheduledFor: entry.outcome.result.scheduledFor }
              : {}),
          },
        },
      }));
    if (!state.active && confirmed.length === 0) {
      storage.removeItem(key);
      return true;
    }
    storage.setItem(
      key,
      JSON.stringify(
        state.active
          ? { version: 3, active: state.active, confirmed }
          : { version: 3, confirmed },
      ),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Le o estado inteiro — e MIGRA o formato antigo na primeira leitura.
 *
 * A migracao e single -> lista de 1: um replay legado vira o `active`; um
 * tombstone confirmado legado vira `confirmed: [ele]`. A copia nova precisa
 * estar duravel ANTES de a antiga sumir — um crash entre as duas escritas nao
 * pode custar o comando de dinheiro.
 *
 * Item invalido dentro do conteiner e PODADO (e a poda reescrita), em vez de
 * derrubar o estado inteiro: um tombstone corrompido nao pode apagar o comando
 * ativo que protege um POST em voo. Conteiner ilegivel continua falhando
 * fechado como o formato antigo: remove e devolve vazio.
 */
export function readOrderState(
  slug: string,
  storage: TransactionStorage | null = deviceStorage(),
  now = Date.now(),
): StoredOrderState {
  const empty: StoredOrderState = { active: null, confirmed: [] };
  if (!storage) return empty;
  const key = orderTransactionStorageKey(slug);
  try {
    const raw = storage.getItem(key);
    if (raw) {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        storage.removeItem(key);
        return empty;
      }
      const container = value as Record<string, unknown>;
      const containerKeys = Object.keys(container).sort().join(',');
      if (
        container.version !== 3 ||
        (containerKeys !== 'active,confirmed,version' &&
          containerKeys !== 'confirmed,version')
      ) {
        storage.removeItem(key);
        return empty;
      }
      const activeCandidate =
        'active' in container
          ? validateStoredTransaction(container.active, now)
          : null;
      const active =
        activeCandidate && isReplayOrderTransaction(activeCandidate)
          ? activeCandidate
          : null;
      const listed = Array.isArray(container.confirmed)
        ? container.confirmed
        : [];
      const confirmed = listed
        .map((entry) => validateStoredTransaction(entry, now))
        .filter(
          (entry): entry is ConfirmedOrderTransaction =>
            entry !== null && entry.outcome.state === 'confirmed',
        )
        .slice(-MAX_ACTIVE_CONFIRMED_ORDERS);
      const state: StoredOrderState = { active, confirmed };
      const pruned =
        ('active' in container && active === null) ||
        confirmed.length !== listed.length;
      if (pruned) persistOrderState(slug, state, storage);
      return state;
    }

    const legacyKey = legacyOrderTransactionStorageKey(slug);
    const legacyRaw = storage.getItem(legacyKey);
    if (!legacyRaw) return empty;
    let legacy: PublicOrderTransaction | null = null;
    try {
      legacy = validateStoredTransaction(JSON.parse(legacyRaw), now);
    } catch {
      legacy = null;
    }
    const migrated: StoredOrderState = !legacy
      ? empty
      : isReplayOrderTransaction(legacy)
        ? { active: legacy, confirmed: [] }
        : legacy.outcome.state === 'confirmed'
          ? { active: null, confirmed: [legacy as ConfirmedOrderTransaction] }
          : empty;
    if (migrated.active || migrated.confirmed.length > 0) {
      if (persistOrderState(slug, migrated, storage)) {
        storage.removeItem(legacyKey);
      }
    } else {
      storage.removeItem(legacyKey);
    }
    return migrated;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // Storage bloqueado: a transacao ainda pode viver em memoria.
    }
    return empty;
  }
}

/**
 * O comando NAO-resolvido — e somente ele.
 *
 * Antes esta funcao devolvia qualquer envelope, inclusive o confirmado; desde
 * a Onda 5 tombstone confirmado nao e mais "a transacao da loja", e sim um
 * item da lista de acompanhamento (`readConfirmedOrders`). Quem chama isto e a
 * maquina de recuperacao de dinheiro, e ela so tem interesse no que ainda pode
 * precisar de replay.
 */
export function readOrderTransaction(
  slug: string,
  storage: TransactionStorage | null = deviceStorage(),
  now = Date.now(),
): ReplayOrderTransaction | null {
  return readOrderState(slug, storage, now).active;
}

/** Os tombstones confirmados em acompanhamento, do mais antigo ao mais novo. */
export function readConfirmedOrders(
  slug: string,
  storage: TransactionStorage | null = deviceStorage(),
  now = Date.now(),
): ConfirmedOrderTransaction[] {
  return readOrderState(slug, storage, now).confirmed;
}

export async function verifyOrderTransaction(
  transaction: PublicOrderTransaction,
): Promise<boolean> {
  if (isConfirmedOrderTransaction(transaction)) {
    return validResult(transaction.outcome.result);
  }
  if (!isReplayOrderTransaction(transaction)) return false;
  if ((await sha256Hex(transaction.snapshot)) !== transaction.payloadHash) {
    return false;
  }
  try {
    const payload = JSON.parse(transaction.snapshot) as Record<string, unknown>;
    return payload.clientRequestId === transaction.id;
  } catch {
    return false;
  }
}

/**
 * Grava UMA transicao da maquina de dinheiro sobre o conteiner v3.
 *
 * A assinatura e o fail-closed sao os DE SEMPRE — `sendFrozen` continua
 * chamando exatamente isto antes de qualquer byte de rede. O que mudou e o
 * destino de cada desfecho:
 *
 *   replay (prepared/unknown)  vira/atualiza o `active`;
 *   confirmado                 SAI do `active` e ENTRA na lista de tombstones
 *                              (deduplicado por id/token; teto de 3, o mais
 *                              antigo cede a vaga);
 *   rejeitado                  apaga so o `active` — os tombstones de pedidos
 *                              JA confirmados nao morrem por causa de um
 *                              comando novo que o servidor recusou.
 */
export function writeOrderTransaction(
  slug: string,
  transaction: PublicOrderTransaction,
  storage: TransactionStorage | null = deviceStorage(),
): boolean {
  if (!storage) return false;
  try {
    const state = readOrderState(slug, storage);
    if (!('expiresAt' in transaction)) {
      return persistOrderState(
        slug,
        { active: null, confirmed: state.confirmed },
        storage,
      );
    }
    if (isConfirmedOrderTransaction(transaction)) {
      const confirmed = [
        ...state.confirmed.filter(
          (entry) =>
            entry.id !== transaction.id &&
            entry.outcome.result.trackingToken !==
              transaction.outcome.result.trackingToken,
        ),
        transaction,
      ].slice(-MAX_ACTIVE_CONFIRMED_ORDERS);
      const active =
        state.active?.id === transaction.id ? null : state.active;
      return persistOrderState(slug, { active, confirmed }, storage);
    }
    return persistOrderState(
      slug,
      { active: transaction, confirmed: state.confirmed },
      storage,
    );
  } catch {
    return false;
  }
}

/**
 * Esquece o comando ATIVO — e somente ele. Os tombstones confirmados sao
 * acompanhamento de pedidos que ja existem no servidor; quem os remove e o
 * tracking dizendo que terminaram (`settleConfirmedOrder`).
 */
export function forgetOrderTransaction(
  slug: string,
  storage: TransactionStorage | null = deviceStorage(),
): void {
  if (!storage) return;
  try {
    const state = readOrderState(slug, storage);
    persistOrderState(slug, { active: null, confirmed: state.confirmed }, storage);
    storage.removeItem(legacyOrderTransactionStorageKey(slug));
  } catch {
    // O estado em memoria continua sendo a fonte desta aba.
  }
}

/**
 * Da baixa num tombstone confirmado: o tracking disse que o pedido TERMINOU
 * (entregue, retirado ou cancelado) — ou que o token nao existe mais. A faixa
 * do cardapio e a tela done chamam isto; nada aqui toca o comando ativo.
 */
export function settleConfirmedOrder(
  slug: string,
  trackingToken: string,
  storage: TransactionStorage | null = deviceStorage(),
): void {
  if (!storage) return;
  try {
    const state = readOrderState(slug, storage);
    const confirmed = state.confirmed.filter(
      (entry) => entry.outcome.result.trackingToken !== trackingToken,
    );
    if (confirmed.length === state.confirmed.length) return;
    persistOrderState(slug, { active: state.active, confirmed }, storage);
  } catch {
    // A proxima leitura poda de novo; nada de dinheiro depende desta baixa.
  }
}

export function markAttempt(
  transaction: ReplayOrderTransaction,
  now = Date.now(),
): ReplayOrderTransaction {
  const attempts =
    transaction.outcome.state === 'prepared' ||
    transaction.outcome.state === 'unknown'
      ? transaction.outcome.attempts + 1
      : 1;
  return {
    ...transaction,
    expiresAt: Math.max(transaction.expiresAt, now + ORDER_RECOVERY_TTL_MS),
    outcome: { state: 'prepared', attempts },
  };
}

export function markUnknown(
  transaction: ReplayOrderTransaction,
  now = Date.now(),
): ReplayOrderTransaction {
  const attempts =
    transaction.outcome.state === 'prepared' ||
    transaction.outcome.state === 'unknown'
      ? Math.max(1, transaction.outcome.attempts)
      : 1;
  return {
    ...transaction,
    expiresAt: Math.max(transaction.expiresAt, now + ORDER_RECOVERY_TTL_MS),
    outcome: { state: 'unknown', attempts, at: now },
  };
}

export function markConfirmed(
  transaction: ReplayOrderTransaction,
  result: TransactionResult,
  now = Date.now(),
): ConfirmedOrderTransaction {
  return {
    version: 2,
    id: transaction.id,
    createdAt: transaction.createdAt,
    expiresAt: now + ORDER_RECOVERY_TTL_MS,
    // O tombstone precisa do token para reencontrar o ticket, nao do QR Pix.
    // Copiar explicitamente a allowlist impede que propriedades extras do POST
    // (payment/chargeId/qrCodeText) acabem no localStorage por tipagem estrutural.
    outcome: {
      state: 'confirmed',
      at: now,
      result: {
        trackingToken: result.trackingToken,
        status: result.status,
        totalCents: result.totalCents,
        // O agendamento entra na allowlist (e so ele): e o unico campo da
        // resposta que a faixa do cardapio nao tem como reencontrar depois —
        // o acompanhamento publico nao o devolve.
        ...(result.scheduledFor ? { scheduledFor: result.scheduledFor } : {}),
      },
    },
  };
}

export function markRejected(
  transaction: ReplayOrderTransaction,
  status: number,
  code: string,
  now = Date.now(),
): RejectedOrderTransaction {
  return {
    version: 2,
    id: transaction.id,
    createdAt: transaction.createdAt,
    outcome: { state: 'rejected', at: now, status, code },
  };
}

type OrderLockLease = { owner: string; expiresAt: number };

const LOCK_LEASE_MS = 60_000;
const LOCK_HEARTBEAT_MS = 15_000;
const LOCK_SETTLE_MS = 25;
const LOCK_WAIT_MS = 90_000;

function parseLockLease(raw: string | null): OrderLockLease | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const lease = value as Record<string, unknown>;
    return typeof lease.owner === 'string' &&
      lease.owner.length >= 16 &&
      Number.isSafeInteger(lease.expiresAt) &&
      Number(lease.expiresAt) >= 0
      ? { owner: lease.owner, expiresAt: Number(lease.expiresAt) }
      : null;
  } catch {
    return null;
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}

/**
 * Lease de localStorage para browsers sem Web Locks.
 *
 * A espera curta depois da escrita resolve a corrida "duas abas leram vazio":
 * a ultima escrita vence, e somente o owner ainda visivel cruza a rede. Depois
 * disso concorrentes respeitam o lease renovado; crash da aba libera pelo TTL.
 */
async function acquireStorageLease(
  slug: string,
): Promise<(() => void) | null> {
  const storage = deviceStorage();
  const uuid = globalThis.crypto?.randomUUID;
  if (!storage || typeof uuid !== 'function') return null;
  const owner = uuid.call(globalThis.crypto);
  const key = `shop:public-order-lock:v1:${slug}`;
  const waitUntil = Date.now() + LOCK_WAIT_MS;

  while (Date.now() < waitUntil) {
    try {
      const now = Date.now();
      const active = parseLockLease(storage.getItem(key));
      if (!active || active.expiresAt <= now) {
        const candidate = JSON.stringify({
          owner,
          expiresAt: now + LOCK_LEASE_MS,
        });
        storage.setItem(key, candidate);
        await delay(LOCK_SETTLE_MS);
        const acquired = parseLockLease(storage.getItem(key));
        if (acquired?.owner === owner) {
          const heartbeat = globalThis.setInterval(() => {
            try {
              const current = parseLockLease(storage.getItem(key));
              if (current?.owner !== owner) return;
              storage.setItem(
                key,
                JSON.stringify({ owner, expiresAt: Date.now() + LOCK_LEASE_MS }),
              );
            } catch {
              // O comando ja esta sob o lease adquirido. A chave idempotente
              // ainda protege o servidor se o storage falhar durante a rede.
            }
          }, LOCK_HEARTBEAT_MS);
          return () => {
            globalThis.clearInterval(heartbeat);
            try {
              if (parseLockLease(storage.getItem(key))?.owner === owner) {
                storage.removeItem(key);
              }
            } catch {
              // O TTL libera o lease se a remocao ficar indisponivel.
            }
          };
        }
      }
    } catch {
      return null;
    }
    await delay(LOCK_SETTLE_MS * 2);
  }
  throw new Error('order submission lock timeout');
}

/** Web Locks serializa abas; lease persistente cobre browsers sem a API. */
const localLocks = new Map<string, Promise<void>>();

export async function withOrderSubmissionLock<T>(
  slug: string,
  action: () => Promise<T>,
): Promise<T> {
  const browserLocks =
    typeof globalThis.navigator === 'undefined'
      ? undefined
      : (
          globalThis.navigator as Navigator & {
            locks?: {
              request<R>(name: string, callback: () => Promise<R>): Promise<R>;
            };
          }
        ).locks;
  const name = `shop:public-order:${slug}`;
  if (browserLocks) return browserLocks.request(name, action);

  const previous = localLocks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  localLocks.set(name, queued);
  await previous;
  let releaseStorageLease: (() => void) | null = null;
  try {
    releaseStorageLease = await acquireStorageLease(slug);
    return await action();
  } finally {
    releaseStorageLease?.();
    release();
    if (localLocks.get(name) === queued) localLocks.delete(name);
  }
}
