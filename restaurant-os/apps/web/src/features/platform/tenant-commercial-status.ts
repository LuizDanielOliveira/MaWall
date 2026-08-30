/**
 * A ESCADA COMERCIAL, LIDA DA LISTA — nao so de dentro da gaveta.
 *
 * O console mostrava a carteira de clientes por ATIVIDADE (requisicoes por
 * segundo) e mais nada. Quem esta em teste, quem esta atrasado e quem esta a
 * dias de ser cortado so aparecia depois de abrir a gaveta e escolher a aba
 * Plano — um cliente de cada vez. Para o dono da plataforma essa e exatamente a
 * pergunta que a lista deveria responder de relance: quem paga, quem travou,
 * quem esta prestes a sair.
 *
 * Este modulo e a traducao do enum do servidor para tres coisas que a tela
 * precisa: a CHAVE do rotulo (i18n), o TOM (cor do selo, sempre acompanhado de
 * palavra) e a URGENCIA (ordem de quem chama a atencao primeiro). Ele nao le
 * rede e nao decide permissao — so vocabulario.
 *
 * `SUBSCRIPTION_STATUS_URGENCY` e o que permite ordenar sem espalhar `if`s pela
 * pagina: numero maior = mais perto de perder o cliente.
 */
import type {
  CommercialSubscriptionStatus,
  CommercialSubscription,
} from "../../lib/api";
import type { Tone } from "../../ui/status";

/** Tudo que a tela precisa saber sobre a situacao comercial de uma conta. */
export type TenantCommercialSummary = {
  status: CommercialSubscriptionStatus | null;
  labelKey: string;
  tone: Tone;
  urgency: number;
  /**
   * Dias ate o proximo corte, quando existe uma data de corte declarada.
   * `null` = nao ha corte agendado OU nao ha data legivel — os dois casos
   * exigem silencio, nunca um numero inventado.
   */
  daysToCut: number | null;
  /** Qual data produziu `daysToCut` — o rotulo muda com ela. */
  cutKind: "trial" | "grace" | "period" | null;
};

const STATUS_LABEL_KEYS: Record<CommercialSubscriptionStatus, string> = {
  TRIAL: "platformPage.tenant.subscriptionStatus.trial",
  ACTIVE: "platformPage.tenant.subscriptionStatus.active",
  PAST_DUE: "platformPage.tenant.subscriptionStatus.pastDue",
  LIMITED: "platformPage.tenant.subscriptionStatus.limited",
  SUSPENSION_SCHEDULED:
    "platformPage.tenant.subscriptionStatus.suspensionScheduled",
  SUSPENDED: "platformPage.tenant.subscriptionStatus.suspended",
  CANCELLED: "platformPage.tenant.subscriptionStatus.cancelled",
};

/**
 * TRIAL e `info` e nao `warning`: um cliente em teste nao e um problema, e uma
 * aposta em curso. Transformar teste em alarme treina o operador a ignorar a
 * cor — e ai o alarme de verdade tambem passa despercebido.
 */
const STATUS_TONES: Record<CommercialSubscriptionStatus, Tone> = {
  TRIAL: "info",
  ACTIVE: "success",
  PAST_DUE: "warning",
  LIMITED: "warning",
  SUSPENSION_SCHEDULED: "danger",
  SUSPENDED: "danger",
  CANCELLED: "neutral",
};

/**
 * Ordem de quem grita mais alto. CANCELLED fica ABAIXO de SUSPENDED de
 * proposito: cancelado ja acabou, nao ha o que salvar hoje; suspenso e
 * agendado ainda tem volta e e la que a acao do dono muda o desfecho.
 */
const STATUS_URGENCY: Record<CommercialSubscriptionStatus, number> = {
  SUSPENSION_SCHEDULED: 5,
  SUSPENDED: 4,
  LIMITED: 3,
  PAST_DUE: 2,
  TRIAL: 1,
  CANCELLED: 1,
  ACTIVE: 0,
};

/** Estados em que o dono da plataforma precisa fazer alguma coisa. */
export function demandsAttention(
  status: CommercialSubscriptionStatus | null,
): boolean {
  if (!status) return false;
  return STATUS_URGENCY[status] >= 2;
}

/**
 * Dias inteiros entre agora e a data. Negativo quando a data ja passou — e o
 * negativo IMPORTA: "vence em 3 dias" e "venceu ha 3 dias" sao situacoes
 * diferentes e a tela precisa poder dizer as duas.
 *
 * Retorna `null` para data ausente ou ilegivel: um `NaN` viajando ate o rotulo
 * viraria "NaN dias", que e pior do que nao dizer nada.
 */
export function daysUntil(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  return Math.ceil((at - now) / 86_400_000);
}

/**
 * Le a resposta de `/platform/tenants/:id/commercial/subscription` e produz o
 * resumo da lista.
 *
 * `current` antes de `subscription` NAO e detalhe: `subscription` e a assinatura
 * EFETIVA e vem `null` justamente quando o portao esta fechado — ou seja, nos
 * casos que mais interessam a esta lista (suspenso, vencido, cancelado). Ler so
 * ela faria a carteira mostrar "sem plano" exatamente para os clientes em
 * apuros. `current` e a linha que EXISTE no banco, inclusive fechada.
 */
export function summarizeTenantCommercial(
  data: CommercialSubscription | undefined,
  now: number,
): TenantCommercialSummary {
  const line = data?.current ?? data?.subscription ?? null;
  const status = line?.status ?? null;

  if (!status) {
    return {
      status: null,
      labelKey: "platformPage.accounts.clients.noPlan",
      tone: "neutral",
      urgency: 0,
      daysToCut: null,
      cutKind: null,
    };
  }

  /*
   * Qual data e o "corte" depende do estado, e a ordem aqui e a ordem em que o
   * relogio realmente corre: em teste o corte e o fim do teste; em atraso e o
   * fim da carencia; no resto e o fim do periodo pago. Escolher sempre
   * `periodEnd` faria a conta em teste anunciar uma data que nao a ameaca.
   */
  let daysToCut: number | null = null;
  let cutKind: TenantCommercialSummary["cutKind"] = null;

  if (status === "TRIAL") {
    daysToCut = daysUntil(line?.trialEndsAt, now);
    cutKind = daysToCut === null ? null : "trial";
  } else if (
    status === "PAST_DUE" ||
    status === "LIMITED" ||
    status === "SUSPENSION_SCHEDULED"
  ) {
    daysToCut = daysUntil(line?.graceEndsAt, now);
    cutKind = daysToCut === null ? null : "grace";
    if (daysToCut === null) {
      daysToCut = daysUntil(line?.periodEnd, now);
      cutKind = daysToCut === null ? null : "period";
    }
  } else if (status === "ACTIVE") {
    daysToCut = daysUntil(line?.periodEnd, now);
    cutKind = daysToCut === null ? null : "period";
  }

  return {
    status,
    labelKey: STATUS_LABEL_KEYS[status],
    tone: STATUS_TONES[status],
    urgency: STATUS_URGENCY[status],
    daysToCut,
    cutKind,
  };
}
