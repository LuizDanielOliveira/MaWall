import type {
  CommercialSubscription,
  CommercialSubscriptionAccessState,
  CommercialSubscriptionLine,
} from "./api";

/**
 * LEITURA DO PORTAO DE ASSINATURA NO CLIENTE.
 *
 * O resumo comercial tem DUAS assinaturas e elas nao sao a mesma coisa:
 *
 *  - `subscription` e a EFETIVA. E null sempre que o portao esta fechado
 *    (suspensa, cancelada, periodo vencido, carencia vencida). E a unica
 *    leitura de autoridade: "tem acesso agora" e exatamente `!== null`.
 *  - `current` e a linha que EXISTE no banco e que a administracao toca,
 *    inclusive suspensa e cancelada.
 *
 * Ler so a efetiva foi o defeito: com o portao fechado a conta sumia da tela
 * junto com o botao de agir sobre ela, no unico estado em que o operador
 * precisa dela. Ler so a corrente seria o defeito inverso e pior — conta
 * suspensa desenhada como saudavel.
 *
 * Este modulo separa os dois sem misturar autoridade com exibicao: `open` sai
 * da efetiva; `line`, `state` e `blockedAt` sao texto.
 *
 * NENHUM campo daqui pode gatear capability. Quem decide o que o tenant pode
 * fazer e o servidor; aqui so se decide o que a tela DIZ.
 */

export type SubscriptionGate = {
  /** Ha acesso neste instante. Deriva da assinatura EFETIVA, so dela. */
  open: boolean;
  /** A assinatura que existe (efetiva ou nao). null = a conta nunca teve uma. */
  line: CommercialSubscriptionLine | null;
  /**
   * Motivo do estado, quando o servidor informa. `null` = esta versao da API
   * nao devolveu diagnostico — a tela deve dizer isso, nunca inventar causa.
   */
  state: CommercialSubscriptionAccessState | null;
  /** Data-limite do campo que fechou o portao, quando existe. */
  blockedAt: string | null;
  /** false = terminal (CANCELLED): reabrir cria assinatura nova. */
  repairable: boolean;
  /** Existe linha para administrar (mesmo suspensa/cancelada). */
  hasSubscription: boolean;
  /**
   * A reativacao tem alvo. Vale tambem para CANCELLED: o servidor reabre
   * criando assinatura nova a partir do mesmo plano. Sem linha nenhuma a rota
   * responde 400 — oferecer o botao ali seria trocar um beco por outro.
   */
  canReactivate: boolean;
};

export function readSubscriptionGate(
  summary: CommercialSubscription | null | undefined,
): SubscriptionGate {
  const effective = summary?.subscription ?? null;
  const current = summary?.current ?? null;
  const line = current ?? effective;
  const access = current?.access ?? summary?.access ?? null;
  const open = effective !== null;
  const repairable =
    access?.repairable ?? (line ? line.status !== "CANCELLED" : false);
  return {
    open,
    line,
    state: access?.state ?? null,
    blockedAt: access?.blockedAt ?? null,
    repairable,
    hasSubscription: line !== null,
    canReactivate: line !== null && !open,
  };
}

/** Estados cujo texto so faz sentido com a data-limite junto. */
const DATED_STATES: Record<string, string> = {
  PERIOD_EXPIRED: "periodExpired",
  TRIAL_EXPIRED: "trialExpired",
  GRACE_EXPIRED: "graceExpired",
  NOT_STARTED: "notStarted",
};

const UNDATED_STATES: Record<string, string> = {
  SUSPENDED: "suspended",
  CANCELLED: "cancelled",
  NONE: "none",
};

/**
 * Chave de texto do motivo, para o portao FECHADO.
 *
 * Sem estado conhecido a resposta e "nao informado": dizer "suspensa" por
 * eliminacao seria inventar a causa, que e o defeito que este modulo existe
 * para nao repetir. E `blockedAt` pode vir nulo mesmo num estado datado
 * (trial sem `trialEndsAt`, carencia sem `graceEndsAt`) — por isso a variante
 * sem data existe, em vez de imprimir "vencido em ." na cara do operador.
 */
export function gateBlockedReasonKey(
  state: CommercialSubscriptionAccessState | null,
  blockedAt: string | null = null,
): string {
  const undated = state ? UNDATED_STATES[state] : undefined;
  if (undated) return `commercial.gate.blocked.${undated}`;
  const dated = state ? DATED_STATES[state] : undefined;
  if (!dated) return "commercial.gate.blocked.unknown";
  return blockedAt
    ? `commercial.gate.blocked.${dated}At`
    : `commercial.gate.blocked.${dated}`;
}

export type SubscriptionDeadline = {
  /** Qual prazo importa AGORA para quem paga a conta. */
  kind: "trial" | "grace" | "cancelAtPeriodEnd";
  at: string;
};

/**
 * Prazo que DESLIGA a conta, quando existe. Nao e a data de fim de periodo de
 * uma assinatura saudavel — essa a tela ja imprime, e transformar toda conta
 * ativa numa contagem regressiva seria alarme sem fato.
 *
 * Sao tres relogios e a tela nao mostrava nenhum: o trial vence, a carencia
 * vence, e o periodo com desligamento agendado termina em cancelamento.
 * Descobrir qualquer um deles quando uma acao falha no meio do turno e o
 * defeito; a data e o aviso.
 */
export function subscriptionDeadline(
  gate: SubscriptionGate,
): SubscriptionDeadline | null {
  const line = gate.line;
  if (!line || !gate.open) return null;
  // Sem diagnostico do servidor (API antiga) o status ainda distingue os dois
  // primeiros relogios — o aviso nao pode depender do campo novo.
  const trial = gate.state === "TRIAL" || (!gate.state && line.status === "TRIAL");
  if (trial && line.trialEndsAt) return { kind: "trial", at: line.trialEndsAt };
  const grace =
    gate.state === "GRACE" || (!gate.state && line.status === "PAST_DUE");
  if (grace && line.graceEndsAt) return { kind: "grace", at: line.graceEndsAt };
  if (line.cancelAtPeriodEnd) {
    return { kind: "cancelAtPeriodEnd", at: line.periodEnd };
  }
  return null;
}

/** Quantos dias faltam para `at`, arredondando para cima. Negativo = venceu. */
export function daysUntil(at: string, now: number = Date.now()): number {
  const target = Date.parse(at);
  if (!Number.isFinite(target)) return Number.NaN;
  return Math.ceil((target - now) / 86_400_000);
}
