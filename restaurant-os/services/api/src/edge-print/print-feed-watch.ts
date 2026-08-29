/**
 * Sinal de VIGIA do feed de impressao automatica.
 *
 * A decisao de imprimir pelo navegador (spool no aparelho ligado na impressora)
 * esta registrada e e do dono — este modulo NAO a discute. O buraco que ele
 * fecha e outro: quando a aba que consome o feed cai, ninguem descobre. O
 * pedido chega, a comanda nao sai, e a cozinha so percebe pelo cliente
 * reclamando.
 *
 * O sinal e um BATIMENTO: enquanto um navegador esta com a impressao
 * automatica ligada, ele bate. A ausencia de batimento e a unica prova
 * disponivel de que ninguem esta consumindo o feed — o navegador que caiu nao
 * consegue avisar que caiu.
 *
 * Logica PURA de proposito: as decisoes (o que e batimento vivo, a partir de
 * quando o feed esta desassistido, qual a janela de chegada que importa) sao
 * exercitaveis sem Redis, sem Nest e sem relogio real.
 */

/** Prefixo unico das chaves do vigia no keyspace compartilhado com o BullMQ. */
export const PRINT_FEED_WATCH_KEY_PREFIX = 'restaurant-os:print-feed-watch:';

/**
 * Um batimento vale por 3 minutos. O cliente bate a cada 45 s: tres batidas
 * perdidas derrubam o vigia. A validade e conferida na LEITURA e o campo morto
 * e podado na proxima escrita — nao ha "logout" a esperar, porque o navegador
 * que caiu nao consegue avisar que caiu.
 */
export const PRINT_FEED_WATCH_TTL_MS = 3 * 60_000;

/** Intervalo publicado ao cliente; um terco do TTL. */
export const PRINT_FEED_HEARTBEAT_INTERVAL_MS = 45_000;

/**
 * Rastro do ULTIMO batimento da filial, com validade longa. Ele responde
 * "desde quando ninguem imprime" depois que os batimentos vivos ja expiraram —
 * sem isso, um feed abandonado ontem e um feed abandonado agora sao
 * indistinguiveis.
 */
export const PRINT_FEED_LAST_BEAT_TTL_MS = 24 * 60 * 60_000;

/**
 * Janela de chegada que caracteriza "pedido chegando AGORA". Igual ao
 * horizonte que o proprio spool do navegador usa para nao cuspir o backlog do
 * turno: comanda mais velha que isso nao sairia de qualquer forma, e alertar
 * sobre ela seria alarme sem acao.
 */
export const PRINT_FEED_ARRIVAL_WINDOW_MS = 15 * 60_000;

/** Acima disso o alerta sobe de nivel: nao e uma comanda perdida, e o turno. */
export const PRINT_FEED_CRITICAL_PENDING = 3;

export interface PrintFeedWatcherBeat {
  /** Identidade do APARELHO (nao do usuario): quem esta ligado na impressora. */
  deviceId: string;
  atMs: number;
  /** Desde quando este aparelho assumiu a impressora, se ele souber dizer. */
  watchingSinceMs: number | null;
}

export interface PrintFeedWatchSnapshot {
  /** Batimentos ainda dentro do TTL, do mais recente para o mais antigo. */
  watchers: PrintFeedWatcherBeat[];
  /** Ultimo batimento conhecido da filial, vivo ou nao. */
  lastBeatAtMs: number | null;
}

export interface PrintFeedWatchStatus extends PrintFeedWatchSnapshot {
  /** `false` = ambiente sem espelho (dev, teste): o retrato e so deste processo. */
  configured: boolean;
  /** Codigo sanitizado quando a leitura degradou; "sem vigia" e "nao consegui
   * ler" sao diagnosticos opostos e a tela precisa dos dois separados. */
  error: string | null;
  /** Ha alguem consumindo o feed agora. */
  attended: boolean;
  /** Instante desde o qual ninguem consome o feed (null quando ha vigia). */
  unattendedSinceMs: number | null;
  heartbeatIntervalMs: number;
}

/**
 * UMA chave por filial, com um campo por aparelho (hash), e nao uma chave por
 * aparelho. A diferenca nao e estetica: o keyspace e compartilhado com o
 * BullMQ, e ler "quem esta vigiando" por `SCAN MATCH` percorreria o keyspace
 * INTEIRO a cada filial, a cada varredura de alertas — um custo que cresce com
 * a fila de jobs, nao com o numero de impressoras. Com o hash, a leitura e um
 * `HGETALL` de uma chave conhecida.
 */
export function printFeedWatchBeatsKey(
  tenantId: string,
  branchId: string,
): string {
  return `${PRINT_FEED_WATCH_KEY_PREFIX}${tenantId}:${branchId}:beats`;
}

export function printFeedLastBeatKey(
  tenantId: string,
  branchId: string,
): string {
  return `${PRINT_FEED_WATCH_KEY_PREFIX}${tenantId}:${branchId}:last`;
}

/**
 * Identidade do aparelho aceita no batimento. Ela e OPACA de proposito: quem
 * bate escolhe um identificador estavel do aparelho, e o servidor so garante
 * que ele nao carrega dado de gente nem quebra a chave do Redis.
 */
export function isValidPrintFeedDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

export function parseWatcherBeat(
  deviceId: string,
  raw: string | null,
): PrintFeedWatcherBeat | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as Record<string, unknown>;
    const atMs = record.atMs;
    if (typeof atMs !== 'number' || !Number.isFinite(atMs)) return null;
    const since = record.watchingSinceMs;
    return {
      deviceId,
      atMs,
      watchingSinceMs:
        typeof since === 'number' && Number.isFinite(since) ? since : null,
    };
  } catch {
    return null;
  }
}

export function serializeWatcherBeat(beat: PrintFeedWatcherBeat): string {
  return JSON.stringify({
    atMs: beat.atMs,
    watchingSinceMs: beat.watchingSinceMs,
  });
}

/**
 * O retrato que a tela e o motor de alertas leem. Batimento fora do TTL nao
 * conta como vigia mesmo que a chave ainda exista (relogios divergem; o TTL do
 * Redis e a garantia grossa, a janela aqui e a fina).
 */
export function summarizePrintFeedWatch(
  snapshot: PrintFeedWatchSnapshot,
  nowMs: number,
  options: { configured: boolean; error?: string | null } = {
    configured: true,
  },
): PrintFeedWatchStatus {
  const floor = nowMs - PRINT_FEED_WATCH_TTL_MS;
  const watchers = snapshot.watchers
    .filter((watcher) => watcher.atMs >= floor)
    .sort((left, right) => right.atMs - left.atMs);
  const lastBeatAtMs = [
    snapshot.lastBeatAtMs,
    ...watchers.map((watcher) => watcher.atMs),
  ].reduce<number | null>(
    (worst, value) =>
      typeof value === 'number' && (worst === null || value > worst)
        ? value
        : worst,
    null,
  );
  return {
    watchers,
    lastBeatAtMs,
    configured: options.configured,
    error: options.error ?? null,
    attended: watchers.length > 0,
    unattendedSinceMs: watchers.length > 0 ? null : lastBeatAtMs,
    heartbeatIntervalMs: PRINT_FEED_HEARTBEAT_INTERVAL_MS,
  };
}

/**
 * Desde quando contar as chegadas que ninguem imprimiu. A janela nunca abre
 * mais que `PRINT_FEED_ARRIVAL_WINDOW_MS`: o alerta fala de pedido chegando
 * AGORA, e nao de acervo — e a consulta que o motor faz fica limitada.
 */
export function printFeedArrivalFloor(
  status: PrintFeedWatchStatus,
  nowMs: number,
): number {
  const windowFloor = nowMs - PRINT_FEED_ARRIVAL_WINDOW_MS;
  const since = status.unattendedSinceMs;
  return since === null ? windowFloor : Math.max(since, windowFloor);
}
