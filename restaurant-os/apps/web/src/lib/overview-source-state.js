/**
 * O estado de UMA fonte da Visao geral, derivado do observer da consulta.
 *
 * A Visao geral usa um vocabulario proprio de quatro estados desde que
 * nasceu; a varredura de 03/09/2026 achou que ele nao tinha "forbidden":
 * um 403 chegado com a tela aberta virava "a fonte nao respondeu" com um
 * botao de repetir que jamais teria sucesso — exatamente o laco que o kernel
 * `remote-data-state.ts` proibe. O quinto estado entra aqui, e a traducao
 * para o kernel (`toRemoteDataSource`) e o que deixa a Visao geral reportar
 * o sinal "Dados" da barra superior como as outras secoes fazem.
 */
/**
 * `forbidden` vem de `isRemoteForbiddenError(query.error)` no chamador: este
 * modulo e JS puro para o `node --test` importar sem transpilar, e o kernel
 * e TypeScript.
 * @param {{
 *   allowed: boolean,
 *   hold?: boolean,
 *   isLoading?: boolean,
 *   isError?: boolean,
 *   forbidden?: boolean,
 * }} input
 * @returns {"unavailable" | "loading" | "forbidden" | "error" | "ready"}
 */
export function overviewSourceState({ allowed, hold, isLoading, isError, forbidden }) {
  if (!allowed) return "unavailable";
  if (hold || isLoading) return "loading";
  if (isError) return forbidden ? "forbidden" : "error";
  return "ready";
}

/**
 * O pior estado entre varias fontes. Ate 03/09/2026 a primeira linha era
 * "se alguma esta pronta, pronto" — uma fonte saudavel apagava a falha da
 * outra, e o cartao de decisoes dizia "0 · nenhuma intervencao" com cara de
 * dado confirmado enquanto o salao estava fora do ar.
 * @param {...("unavailable" | "loading" | "forbidden" | "error" | "ready")} states
 */
export function worstOverviewState(...states) {
  if (states.some((state) => state === "error")) return "error";
  if (states.some((state) => state === "forbidden")) return "forbidden";
  if (states.some((state) => state === "loading")) return "loading";
  if (states.some((state) => state === "ready")) return "ready";
  return "unavailable";
}

const TO_REMOTE = Object.freeze({
  loading: "initial-loading",
  error: "failed",
  forbidden: "forbidden",
  unavailable: "unavailable",
  ready: "ready",
});

/**
 * A fonte no vocabulario do kernel, para `aggregateRemoteDataSources`.
 * "unavailable" e o perfil sem acesso — decisao estatica, nao falha —, entao
 * a fonte entra desligada e nao rebaixa o sinal das outras.
 * @param {"unavailable" | "loading" | "forbidden" | "error" | "ready"} state
 * @param {number | undefined} updatedAt
 */
export function toRemoteDataSource(state, updatedAt) {
  return {
    state: TO_REMOTE[state],
    updatedAt,
    enabled: state !== "unavailable",
  };
}
