/**
 * Gate de alvo para a drenagem da DLQ (mesmo padrao do reset-target-gate).
 *
 * A ferramenta de campanha NUNCA opera contra a DLQ de producao por engano:
 * qualquer host que nao seja local exige o token explicito no ambiente, e o
 * modo executavel exige ainda que o operador CONFIRME o host efetivo por
 * argumento. A licao do reset (`?host=` do pg-connection-string vencia o
 * hostname da URL) vale aqui tambem: ioredis aplica query params da URL como
 * opcoes, entao o julgamento considera o hostname E o override de query.
 *
 * O gate cobre DOIS alvos, nao um: alem do Redis (a DLQ em si), o modo
 * executavel grava o journal duravel de resolucao
 * (`BackgroundDeadLetterResolution`) e a auditoria no Postgres do
 * `DATABASE_URL` — e e esse journal que sustenta o `ALREADY_RESOLVED` e a
 * idempotencia entre atores. Drenar a DLQ de producao com o journal caindo
 * num banco local anula esse cinto: producao perde o registro de quem
 * descartou o que, e uma resolucao concorrente via admin-API nao enxerga os
 * grupos ja resolvidos. Por isso o modo executavel julga o Postgres com o
 * MESMO rigor (token proprio + confirmacao do host efetivo) e recusa alvo
 * assimetrico (Redis remoto com Postgres local ou vice-versa) sem um token
 * explicito de intencao.
 */

export const LOCAL_DLQ_DRAIN_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'redis',
]);

export const ALLOW_REMOTE_DLQ_DRAIN_TOKEN = 'DLQ_DRAIN_REMOTE_REDIS';

export interface DlqDrainTarget {
  /** Host que a conexao BullMQ vai usar (hostname da URL ou REDIS_HOST). */
  host: string;
  port: number;
  /**
   * Todos os hosts que podem acabar efetivos: hostname da URL, override
   * `?host=` de query (ioredis trata query params como opcoes) e o fallback
   * REDIS_HOST. O gate julga TODOS — basta um remoto para exigir o token.
   */
  candidates: readonly string[];
}

export function resolveDlqDrainTarget(
  env: NodeJS.ProcessEnv = process.env,
): DlqDrainTarget {
  const redisUrl = (env.REDIS_URL ?? '').trim();
  if (!redisUrl) {
    const host = (env.REDIS_HOST ?? 'localhost').trim().toLowerCase();
    const port = Number(env.REDIS_PORT ?? 6379);
    return {
      host,
      port: Number.isSafeInteger(port) ? port : 6379,
      candidates: [host],
    };
  }
  const parsed = new URL(redisUrl);
  const host = parsed.hostname.toLowerCase();
  const queryHost = parsed.searchParams.get('host')?.toLowerCase() ?? null;
  const port = parsed.port ? Number(parsed.port) : 6379;
  return {
    host,
    port,
    candidates: queryHost && queryHost !== host ? [host, queryHost] : [host],
  };
}

export function assertSafeDlqDrainTarget(
  target: DlqDrainTarget,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const allowRemote =
    env.ALLOW_REMOTE_DLQ_DRAIN === ALLOW_REMOTE_DLQ_DRAIN_TOKEN;
  const remote = target.candidates.filter(
    (candidate) => !LOCAL_DLQ_DRAIN_HOSTS.has(candidate),
  );
  if (remote.length > 0 && !allowRemote) {
    throw new Error(
      `Drenagem de DLQ bloqueada para Redis remoto (${remote.join(', ')}). ` +
        `Defina ALLOW_REMOTE_DLQ_DRAIN=${ALLOW_REMOTE_DLQ_DRAIN_TOKEN} somente ` +
        'dentro de uma janela aprovada pelo dono.',
    );
  }
}

/**
 * Confirmacao do host EFETIVO para o modo executavel: o operador precisa
 * digitar exatamente o host que a conexao vai usar. Erro de mensagem inclui o
 * host esperado de proposito — o objetivo e conferencia consciente, nao
 * adivinhacao.
 */
export function assertConfirmedDlqDrainHost(
  target: DlqDrainTarget,
  confirmedHost: string | null,
): void {
  const expected = target.host;
  if (!confirmedHost || confirmedHost.trim().toLowerCase() !== expected) {
    throw new Error(
      `Modo --execute exige --confirm-host=${expected} (host efetivo da conexao Redis).`,
    );
  }
}

export const LOCAL_DLQ_DRAIN_DB_HOSTS: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
]);

export const ALLOW_REMOTE_DLQ_DRAIN_DB_TOKEN = 'DLQ_DRAIN_REMOTE_POSTGRES';

export const ALLOW_SPLIT_DLQ_DRAIN_TARGETS_TOKEN = 'DLQ_DRAIN_SPLIT_TARGETS';

export interface DlqDrainDatabaseTarget {
  /**
   * Host EFETIVO do Postgres: `?host=` vence o hostname da URL (licao do
   * reset-target-gate com pg-connection-string). E este host que o operador
   * confirma no modo executavel.
   */
  host: string;
  /**
   * Hostname da URL E override `?host=` de query. Diferente do reset (que
   * julga so o efetivo), aqui o julgamento e fail-closed sobre TODOS os
   * candidatos: drivers divergem sobre quem vence (`pg-connection-string`
   * honra `?host=`, o parser proprio do Prisma tem semantica propria) —
   * basta um remoto para exigir o token, como no lado Redis deste gate.
   */
  candidates: readonly string[];
}

export function resolveDlqDrainDatabaseTarget(
  env: NodeJS.ProcessEnv = process.env,
): DlqDrainDatabaseTarget {
  const databaseUrl = (env.DATABASE_URL ?? '').trim();
  if (!databaseUrl) {
    throw new Error(
      'Modo --execute exige DATABASE_URL no ambiente: o journal duravel de ' +
        'resolucao e a auditoria da campanha sao gravados nesse Postgres.',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error(
      'DATABASE_URL invalido: o gate de alvo nao consegue julgar o host do Postgres.',
    );
  }
  const urlHost = parsed.hostname.toLowerCase();
  const queryHost =
    parsed.searchParams.get('host')?.trim().toLowerCase() || null;
  const candidates = [
    ...new Set(
      [urlHost, queryHost].filter((value): value is string => Boolean(value)),
    ),
  ];
  if (candidates.length === 0) {
    throw new Error(
      'DATABASE_URL sem host julgavel: o gate de alvo nao consegue classificar o Postgres.',
    );
  }
  return { host: queryHost ?? urlHost, candidates };
}

export function assertSafeDlqDrainDatabaseTarget(
  target: DlqDrainDatabaseTarget,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const allowRemote =
    env.ALLOW_REMOTE_DLQ_DRAIN_DB === ALLOW_REMOTE_DLQ_DRAIN_DB_TOKEN;
  const remote = target.candidates.filter(
    (candidate) => !LOCAL_DLQ_DRAIN_DB_HOSTS.has(candidate),
  );
  if (remote.length > 0 && !allowRemote) {
    throw new Error(
      `Drenagem de DLQ bloqueada para Postgres remoto (${remote.join(', ')}). ` +
        `Defina ALLOW_REMOTE_DLQ_DRAIN_DB=${ALLOW_REMOTE_DLQ_DRAIN_DB_TOKEN} ` +
        'somente dentro de uma janela aprovada pelo dono.',
    );
  }
}

/**
 * Recusa alvo assimetrico no modo executavel: DLQ (Redis) e journal
 * (Postgres) precisam morar no MESMO ambiente — os dois locais ou os dois
 * remotos. O cenario que este assert fecha: operador aponta REDIS_URL para o
 * proxy de producao mas o .env local mantem DATABASE_URL de dev; o descarte
 * destrutivo acontece na DLQ de producao enquanto o journal de resolucao e a
 * auditoria caem no banco local. Assimetria intencional (rarissima) exige o
 * token proprio, distinto dos tokens de host remoto.
 */
export function assertAlignedDlqDrainTargets(
  redisTarget: DlqDrainTarget,
  databaseTarget: DlqDrainDatabaseTarget,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const redisRemote = redisTarget.candidates.some(
    (candidate) => !LOCAL_DLQ_DRAIN_HOSTS.has(candidate),
  );
  const databaseRemote = databaseTarget.candidates.some(
    (candidate) => !LOCAL_DLQ_DRAIN_DB_HOSTS.has(candidate),
  );
  if (redisRemote === databaseRemote) return;
  if (
    env.ALLOW_SPLIT_DLQ_DRAIN_TARGETS === ALLOW_SPLIT_DLQ_DRAIN_TARGETS_TOKEN
  ) {
    return;
  }
  const shape = redisRemote
    ? `Redis remoto (${redisTarget.host}) com Postgres local (${databaseTarget.host})`
    : `Redis local (${redisTarget.host}) com Postgres remoto (${databaseTarget.host})`;
  throw new Error(
    `Drenagem de DLQ bloqueada por alvo assimetrico: ${shape}. ` +
      'O journal de resolucao e a auditoria precisam morar no mesmo ambiente ' +
      'da DLQ — e o journal que garante ALREADY_RESOLVED e a idempotencia ' +
      'entre atores. Se a assimetria for intencional, defina ' +
      `ALLOW_SPLIT_DLQ_DRAIN_TARGETS=${ALLOW_SPLIT_DLQ_DRAIN_TARGETS_TOKEN}.`,
  );
}

/**
 * Confirmacao do host EFETIVO do Postgres no modo executavel, no mesmo
 * espirito do `--confirm-host` do Redis: o operador digita exatamente o host
 * que vai receber o journal de resolucao e a auditoria.
 */
export function assertConfirmedDlqDrainDatabaseHost(
  target: DlqDrainDatabaseTarget,
  confirmedHost: string | null,
): void {
  const expected = target.host;
  if (!confirmedHost || confirmedHost.trim().toLowerCase() !== expected) {
    throw new Error(
      `Modo --execute exige --confirm-db-host=${expected} (host efetivo do ` +
        'DATABASE_URL, onde o journal de resolucao e a auditoria sao gravados).',
    );
  }
}
