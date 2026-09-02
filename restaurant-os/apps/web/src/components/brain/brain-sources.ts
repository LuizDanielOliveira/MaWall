import { useMemo } from "react";

/*
 * FONTES COM ESTADO — o envelope `{ state, data }` que a tela da Sinapse recebe
 * no lugar de `query.data ?? []`.
 *
 * Ate 02/09/2026 o conteiner (`BrainCenter`) passava `query.data ?? null` para
 * 22 consultas e descartava `isLoading`, `isError`, `isPaused` de 20 delas. A
 * tela nao tinha como distinguir "carregando", "sem dado", "403" e "API caida"
 * — e por isso escolhia mostrar zero, e chamar o zero de "sob controle".
 *
 * O envelope carrega o estado junto com o dado. Quem renderiza continua
 * podendo desembrulhar a lista; quem JULGA (o estado do turno, a faixa AO VIVO)
 * le o estado antes do dado. A regra dura e uma so: um vazio nunca e medicao
 * enquanto a fonte nao disser `ready` ou `stale`.
 */

export type SourceState =
  /** Primeira leitura em curso, sem valor em cache. */
  | "loading"
  /** Dado fresco confirmado. Lista vazia aqui E medicao: zero de verdade. */
  | "ready"
  /** Ha valor em cache; a reconfirmacao esta falhando e sendo tentada. */
  | "stale"
  /** Navegador sem rede: a consulta esta pausada ate a conexao voltar. */
  | "paused"
  /** 401/403, ou consulta desligada porque falta a permissao. */
  | "forbidden"
  /** 404/501: o servico respondeu que nao tem este dado. */
  | "unavailable"
  /** 5xx, rede, timeout. */
  | "error"
  /** Consulta desligada (sem sessao ou fora de contexto): nao foi lida. */
  | "off";

export type Source<T> = {
  state: SourceState;
  /** O ultimo valor conhecido, inclusive quando `state` nao e `ready`. */
  data: T | null;
};

/** O recorte de `UseQueryResult` que o envelope precisa — tipado assim para
 *  o modulo continuar puro e testavel em Node sem React Query. */
export type QueryLike<T> = {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  isPaused: boolean;
  isSuccess: boolean;
  error: unknown;
  failureCount: number;
};

export type SourceOptions = {
  /** `enabled` da consulta: falso = nao foi lida (sem sessao, gaveta fechada). */
  enabled: boolean;
  /** Falso quando a consulta esta desligada POR PERMISSAO — vira `forbidden`,
   *  nao `off`: "voce nao ve" e "ainda nao li" sao respostas diferentes. */
  permitted?: boolean;
};

function httpStatusOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

export function sourceState(
  query: Pick<
    QueryLike<unknown>,
    "isPending" | "isError" | "isPaused" | "isSuccess" | "error" | "failureCount"
  >,
  options: SourceOptions,
): SourceState {
  if (options.permitted === false) return "forbidden";
  if (!options.enabled) return "off";
  if (query.isPaused) return "paused";
  if (query.isError) {
    const status = httpStatusOf(query.error);
    if (status === 401 || status === 403) return "forbidden";
    if (status === 404 || status === 501) return "unavailable";
    return "error";
  }
  if (query.isPending) return "loading";
  // Sucesso com `failureCount > 0` e uma reconfirmacao falhando em retry:
  // o valor antigo continua valendo, mas nao e fresco.
  if (query.isSuccess && query.failureCount > 0) return "stale";
  return "ready";
}

export function sourceFromQuery<T>(
  query: QueryLike<T>,
  options: SourceOptions,
): Source<T> {
  return { state: sourceState(query, options), data: query.data ?? null };
}

/** Versao com identidade estavel para dependencias de `useMemo`/`useEffect`. */
export function useSource<T>(
  query: QueryLike<T>,
  options: SourceOptions,
): Source<T> {
  const state = sourceState(query, options);
  const data = query.data ?? null;
  return useMemo(() => ({ state, data }), [state, data]);
}

/** `ready` ou `stale`: ha um valor que pode ser mostrado como medicao. */
export function readable(source: Pick<Source<unknown>, "state">): boolean {
  return source.state === "ready" || source.state === "stale";
}

const EMPTY: readonly never[] = Object.freeze([]);

/** Lista para renderizar. Identidade estavel quando vazia, para nao
 *  invalidar memos a cada render. Quem chama JA consultou o estado. */
export function listOf<T>(source: Source<readonly T[] | T[]>): readonly T[] {
  return source.data ?? EMPTY;
}

/* ------------------------------ o veredito ------------------------------ */

/**
 * O que a tela pode afirmar sobre o turno, derivado SO do estado das
 * consultas — nunca do conteudo de uma resposta, nunca de regex sobre texto.
 *
 * - `required`: sem elas nao ha leitura do restaurante (salao, cozinha, estado
 *   neural). Qualquer uma fora do ar = a tela nao sabe.
 * - `contextual`: completam a leitura (bar, caixa). Sem permissao ou sem o
 *   servico, a leitura segue parcial e honesta; em ERRO, a leitura e
 *   indisponivel — "0 no bar" com o bar caido seria zero inventado.
 * - `intelligence`: briefing, recomendacoes, agentes, previsao. Fora do ar,
 *   o monitoramento basico continua e a Sinapse esta em modo limitado.
 */
export type ShiftReadability = {
  verdict:
    | "ready"
    | "loading"
    | "unreachable"
    | "offline"
    | "forbidden"
    | "limited";
};

type SourceLike = Pick<Source<unknown>, "state">;

function firstOf(
  sources: readonly SourceLike[],
  states: readonly SourceState[],
): boolean {
  return sources.some((source) => states.includes(source.state));
}

export function shiftReadability(input: {
  required: readonly SourceLike[];
  contextual: readonly SourceLike[];
  intelligence: readonly SourceLike[];
}): ShiftReadability {
  const { required, contextual, intelligence } = input;

  if (firstOf(required, ["forbidden"])) return { verdict: "forbidden" };
  if (
    firstOf(required, ["error", "unavailable"]) ||
    firstOf(contextual, ["error"])
  ) {
    return { verdict: "unreachable" };
  }
  if (firstOf([...required, ...contextual], ["paused"])) {
    return { verdict: "offline" };
  }
  // `off` numa fonte obrigatoria so acontece sem sessao: ainda nao lemos.
  if (
    firstOf(required, ["loading", "off"]) ||
    firstOf(contextual, ["loading"])
  ) {
    return { verdict: "loading" };
  }
  if (firstOf(intelligence, ["loading", "off"])) return { verdict: "loading" };
  if (
    firstOf(intelligence, ["error", "unavailable", "forbidden", "paused"])
  ) {
    return { verdict: "limited" };
  }
  return { verdict: "ready" };
}
