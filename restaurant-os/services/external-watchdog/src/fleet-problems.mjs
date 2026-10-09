// QUAL PECA CAIU — POR UMA PENEIRA, NUNCA POR UM CANO.
//
// A API ja diz, em `/health/fleet`, qual processo reprovou e de que jeito:
// cada item de `problems` traz `component` (o processo) e `kind` (o modo de
// falha), montados por `fleetVerdict` em
// `services/api/src/observability/fleet-registry.ts`. Ate a tarefa 138 o vigia
// jogava os dois fora e o dono lia "uma peca interna esta com defeito" sem
// saber se era o worker que acerta o Pix ou o que calcula indicador.
//
// So atravessa o que esta nas listas fechadas abaixo. Nome ou modo fora delas
// vira `unknown` — nunca o texto que veio da rede. Um vigia que repassa texto
// remoto para o canal do dono e um vigia que vaza, e a lista fechada e o que
// impede uma API comprometida (ou so mal configurada) de escrever no Discord
// atraves dele. E a mesma regra de `FLEET_JOBS_CAUSES` em `probes.mjs`.
//
// O texto em portugues de cada token mora em `message.mjs`, o unico lugar com
// texto para o dono; aqui ficam so os tokens.

/**
 * O ELENCO DA API (`FLEET_ROSTER`), mais o `component` que a propria rota usa
 * para o problema da fila (`background-jobs`, em `health.controller.ts`).
 * Um componente novo na API precisa entrar aqui E ganhar rotulo em
 * `message.mjs`; ate la ele chega ao dono como "uma peca nao identificada",
 * que e verdade.
 */
const REMOTE_COMPONENTS = new Set([
  "api",
  "worker-critical",
  "worker-outbound",
  "worker-analytics",
  "kafka-consumer",
  "background-jobs",
]);

/** Os onze `kind` de `FleetProblem` em `fleet-registry.ts`. */
const REMOTE_KINDS = new Set([
  "missing",
  "stale",
  "role-mismatch",
  "jobs-unready",
  "no-commit",
  "no-schema",
  "commit-drift",
  "schema-drift",
  "config-drift",
  // 09/10/2026: a API passou a comparar as capacidades de release PEDIDAS
  // pelos cinco processos (`fleetCapabilityDrift`). Sem esta linha o token
  // viraria `unknown` e o dono leria "problema que o vigia nao reconhece".
  "capability-drift",
  "unexpected",
]);

/**
 * Tokens de componente que podem existir num alerta. Os tres ultimos sao
 * do vigia, nunca copiados da rede: `fleet` e o `*` com que a API marca um
 * problema da frota inteira (deriva de commit/schema), `registry` e o
 * registro que a propria resposta declara desligado ou ilegivel, e `unknown`
 * e qualquer nome que nao esta na lista.
 */
export const FLEET_COMPONENTS = Object.freeze([
  "api",
  "worker-critical",
  "worker-outbound",
  "worker-analytics",
  "kafka-consumer",
  "background-jobs",
  "fleet",
  "registry",
  "unknown",
]);

/**
 * Processos de verdade — os que o dono reconhece como "uma peca". So estes
 * entram no titulo do alerta.
 */
export const FLEET_MACHINES = Object.freeze([
  "api",
  "worker-critical",
  "worker-outbound",
  "worker-analytics",
  "kafka-consumer",
]);

/**
 * Estados, na ORDEM EM QUE O DONO PRECISA LER: o registro ilegivel primeiro
 * (ele explica o resto), depois processo que sumiu, carimbo de versao por
 * ultimo e o desconhecido no fim. A lista e cortada no alerta, entao a ordem
 * decide o que aparece.
 */
export const FLEET_PROBLEM_STATES = Object.freeze([
  "registry-error",
  "registry-off",
  "missing",
  "stale",
  "role-mismatch",
  "jobs-unready",
  "unexpected",
  "no-commit",
  "no-schema",
  "commit-drift",
  "schema-drift",
  "config-drift",
  "capability-drift",
  "unknown",
]);

const COMPONENT_ORDER = new Map(
  FLEET_COMPONENTS.map((component, index) => [component, index]),
);
const STATE_ORDER = new Map(
  FLEET_PROBLEM_STATES.map((state, index) => [state, index]),
);
// 9 componentes x 13 estados: nenhuma lista legitima passa disso depois de
// deduplicada, entao o teto nunca corta informacao verdadeira.
const MAX_TOKENS = FLEET_COMPONENTS.length * FLEET_PROBLEM_STATES.length;

/**
 * Le a lista de problemas de um corpo de frota (`/health/fleet`, ou o
 * `checks.fleet` que a readiness antiga publicava) e devolve tokens
 * `componente:estado`, deduplicados e na ordem de leitura do dono.
 *
 * `undefined` quando o corpo nao diz nada reconhecivel — e ai o alerta diz
 * que nao sabe qual peca, em vez de adivinhar. Um item de `problems` que nem
 * objeto e continua contando: vira `unknown:unknown`, porque a API AFIRMOU
 * que algo esta errado e esconder isso seria pior que nao saber o que e.
 */
export function fleetProblemsFrom(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return undefined;
  }
  const tokens = new Set();
  // O registro e a fonte da lista inteira. So a PRESENCA do erro viaja; o
  // texto dele (`registryError`) e remoto e fica na rede.
  const registryOff = body.registryConfigured === false;
  const registryError =
    body.registryError !== undefined && body.registryError !== null;
  if (registryOff) tokens.add("registry:registry-off");
  if (registryError) tokens.add("registry:registry-error");
  if (Array.isArray(body.problems)) {
    for (const problem of body.problems) {
      const state = stateOf(problem);
      // REGISTRO ILEGIVEL NAO E PROVA DE PECA PARADA. Sem registro, a API le
      // zero membros e `fleetVerdict` acusa os cinco processos de `missing`
      // (`readFleet` devolve `members: []` no erro) — inclusive a propria API
      // que acabou de responder. Repassar isso diria ao dono que tudo caiu
      // quando o que caiu foi a lista; o token do registro ja conta a verdade.
      if (state === "missing" && (registryOff || registryError)) continue;
      tokens.add(`${componentOf(problem)}:${state}`);
    }
  }
  return tokens.size === 0 ? undefined : sortTokens([...tokens]);
}

/**
 * A MESMA PENEIRA EM CADA SALTO. O valor passa por erro de sonda, observacao
 * e envelope de alerta; cada um revalida em vez de confiar no anterior, pelo
 * mesmo motivo que `diagnostic` e revalidado em `alerts.mjs`. Token fora das
 * listas e descartado aqui — ele nao veio da rede (a rede ja virou `unknown`
 * em `fleetProblemsFrom`), veio de um defeito nosso.
 */
export function safeFleetProblems(value) {
  if (!Array.isArray(value)) return null;
  const tokens = new Set();
  for (const token of value.slice(0, MAX_TOKENS)) {
    if (isFleetProblemToken(token)) tokens.add(token);
  }
  return tokens.size === 0 ? null : Object.freeze(sortTokens([...tokens]));
}

export function isFleetProblemToken(token) {
  if (typeof token !== "string" || token.length > 64) return false;
  const [component, state, ...rest] = token.split(":");
  return (
    rest.length === 0 &&
    COMPONENT_ORDER.has(component) &&
    STATE_ORDER.has(state)
  );
}

function componentOf(problem) {
  const component = problem?.component;
  if (typeof component !== "string") return "unknown";
  if (component === "*") return "fleet";
  return REMOTE_COMPONENTS.has(component) ? component : "unknown";
}

function stateOf(problem) {
  const kind = problem?.kind;
  return typeof kind === "string" && REMOTE_KINDS.has(kind) ? kind : "unknown";
}

function sortTokens(tokens) {
  return tokens.sort((left, right) => {
    const [leftComponent, leftState] = left.split(":");
    const [rightComponent, rightState] = right.split(":");
    return (
      STATE_ORDER.get(leftState) - STATE_ORDER.get(rightState) ||
      COMPONENT_ORDER.get(leftComponent) - COMPONENT_ORDER.get(rightComponent)
    );
  });
}
