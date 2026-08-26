import { SubscriptionStatus } from '@prisma/client';
import { BILLING_CYCLE_DAYS } from './commercial.types';

/**
 * PORTAO DE ACESSO — fonte unica de "esta assinatura concede acesso AGORA",
 * mais o MOTIVO quando nao concede.
 *
 * Regra de produto ditada pelo dono: suspensao, expiracao e cancelamento NUNCA
 * destroem dado nem apagam a conta; sao um PORTAO que fecha e reabre. Os tres
 * caminhos que dependem dessa decisao leem daqui, e por isso nao podem
 * divergir: a resolucao de capability (EntitlementsService), a liquidacao de
 * pagamento (subscription-settlement) e a reativacao do super-admin
 * (CommercialAdminService).
 *
 * O diagnostico (`state`, `blockedBy`, `blockedAt`) e o que faltava para o
 * portao ser OPERAVEL. Sem ele o painel da plataforma so conseguia perguntar
 * "tem acesso?" e recebia `null` para SUSPENDED, CANCELLED e periodo vencido:
 * a conta sumia da tela junto com o botao de reativar, exatamente no unico
 * estado em que o super-admin precisa dela.
 *
 * AUTORIDADE: quem resolve capability le apenas o booleano. O estado
 * descritivo e para EXIBIR e ADMINISTRAR; se ele virar fonte de permissao,
 * tenant suspenso recupera acesso — regressao de autoridade.
 */

/** Janela padrao concedida por uma reativacao sem periodo explicito. */
export const DEFAULT_REACTIVATION_DAYS = BILLING_CYCLE_DAYS;

export type SubscriptionAccessState =
  /** Concede acesso: assinatura paga e dentro do periodo. */
  | 'ACTIVE'
  /** Concede acesso: trial vigente. */
  | 'TRIAL'
  /** Concede acesso: inadimplente dentro da carencia. */
  | 'GRACE'
  /**
   * Concede acesso: inadimplente ha 15 dias ou mais. A operacao continua
   * INTEGRAL; o que fecha e a expansao administrativa (nova filial, novo
   * usuario, nova integracao, upgrade).
   *
   * Existe como estado PROPRIO, e nao como `GRACE`, porque o rotulo e a unica
   * coisa que o dono do restaurante ve. Deixar `LIMITED` cair no catch-all de
   * `ACTIVE` — que e o que acontecia antes desta linha — faria o painel exibir
   * uma conta saudavel a quinze dias do corte.
   */
  | 'LIMITED'
  /**
   * Concede acesso: a suspensao tem data e hora marcadas, e o restaurante foi
   * avisado. Ainda e estado de AVISO, nao de corte — por isso concede.
   */
  | 'SUSPENSION_SCHEDULED'
  /** Bloqueia: assinatura futura (ainda nao comecou). */
  | 'NOT_STARTED'
  /** Bloqueia: o periodo contratado terminou. */
  | 'PERIOD_EXPIRED'
  /** Bloqueia: o trial terminou e nada renovou. */
  | 'TRIAL_EXPIRED'
  /** Bloqueia: a carencia da inadimplencia terminou. */
  | 'GRACE_EXPIRED'
  /** Bloqueia: suspensa pelo lifecycle ou pelo super-admin. */
  | 'SUSPENDED'
  /** Bloqueia e e terminal: reabrir exige assinatura nova. */
  | 'CANCELLED'
  /**
   * A conta nao tem assinatura alguma. Nunca sai de `subscriptionAccess` (que
   * descreve UMA linha); so o resumo da conta produz este estado.
   */
  | 'NONE';

/**
 * Estados em que o portao esta ABERTO.
 *
 * `LIMITED` e `SUSPENSION_SCHEDULED` concedem de propósito: a politica de
 * 25/08/2026 manda que a operacao continue integral nos dois. Quem consulta
 * "posso operar?" recebe sim; quem consulta "posso EXPANDIR?" usa
 * `EXPANSION_BLOCKED_STATUSES`, que e outra pergunta e outra lista.
 */
const GRANTING_STATES: readonly SubscriptionAccessState[] = [
  'ACTIVE',
  'TRIAL',
  'GRACE',
  'LIMITED',
  'SUSPENSION_SCHEDULED',
];

export type SubscriptionAccessBlocker =
  | 'status'
  | 'startsAt'
  | 'currentPeriodStart'
  | 'currentPeriodEnd'
  | 'trialEndsAt'
  | 'graceEndsAt';

/** Campos minimos de TenantSubscription que decidem o portao. */
export interface SubscriptionAccessInput {
  status: SubscriptionStatus;
  startsAt: Date;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  trialEndsAt: Date | null;
  graceEndsAt: Date | null;
}

export interface SubscriptionAccess {
  /** true = a assinatura concede acesso neste instante. */
  effective: boolean;
  state: SubscriptionAccessState;
  /** Campo que reprovou (null quando ha acesso). */
  blockedBy: SubscriptionAccessBlocker | null;
  /** Data-limite do campo que reprovou, quando existe. */
  blockedAt: Date | null;
  /**
   * true = da para devolver acesso consertando ESTA assinatura (reativacao
   * in loco). false = terminal (CANCELLED): reabrir cria assinatura nova,
   * preservando a antiga como historico.
   */
  repairable: boolean;
}

export function isGrantingState(state: SubscriptionAccessState): boolean {
  return GRANTING_STATES.includes(state);
}

/**
 * Estado do portao para UMA assinatura.
 *
 * `effective` e derivado do MESMO ramo que produz o diagnostico: um estado que
 * concede acesso implica acesso, e vice-versa. Nao existe caminho em que o
 * rotulo diga uma coisa e a autoridade diga outra.
 */
export function subscriptionAccess(
  subscription: SubscriptionAccessInput,
  now: Date,
): SubscriptionAccess {
  const explained = explain(subscription, now);
  return { ...explained, effective: isGrantingState(explained.state) };
}

/** Atalho booleano: a unica coisa que a resolucao de capability pode ler. */
export function isSubscriptionEffective(
  subscription: SubscriptionAccessInput,
  now: Date,
): boolean {
  return isGrantingState(explain(subscription, now).state);
}

/**
 * Fim de periodo que uma reativacao deve gravar.
 *
 * NUNCA ENCURTA: se a assinatura ja tinha um fim de periodo mais distante que
 * o pedido (ou que a janela padrao), o valor antigo prevalece. Reativar e
 * abrir o portao, jamais cortar tempo que o cliente ja tinha.
 */
export function reactivationPeriodEnd(input: {
  now: Date;
  currentPeriodEnd: Date;
  requestedPeriodEnd?: Date | null;
  windowDays?: number;
}): Date {
  const days = input.windowDays ?? DEFAULT_REACTIVATION_DAYS;
  const derived = new Date(input.now.getTime() + days * 24 * 60 * 60_000);
  const target = input.requestedPeriodEnd ?? derived;
  return target > input.currentPeriodEnd ? target : input.currentPeriodEnd;
}

/**
 * Diagnostico do portao. A ordem dos testes acompanha a da autoridade: status
 * terminal, janela de vigencia e, so entao, a regra especifica do status.
 */
function explain(
  subscription: SubscriptionAccessInput,
  now: Date,
): Omit<SubscriptionAccess, 'effective'> {
  if (subscription.status === SubscriptionStatus.CANCELLED) {
    return blocked('CANCELLED', 'status', null, false);
  }
  if (subscription.status === SubscriptionStatus.SUSPENDED) {
    return blocked('SUSPENDED', 'status', null, true);
  }
  if (subscription.startsAt > now) {
    return blocked('NOT_STARTED', 'startsAt', subscription.startsAt, true);
  }
  if (subscription.currentPeriodStart > now) {
    return blocked(
      'NOT_STARTED',
      'currentPeriodStart',
      subscription.currentPeriodStart,
      true,
    );
  }
  if (subscription.status === SubscriptionStatus.TRIAL) {
    if (!subscription.trialEndsAt || subscription.trialEndsAt <= now) {
      return blocked(
        'TRIAL_EXPIRED',
        'trialEndsAt',
        subscription.trialEndsAt,
        true,
      );
    }
    if (subscription.currentPeriodEnd <= now) {
      return blocked(
        'PERIOD_EXPIRED',
        'currentPeriodEnd',
        subscription.currentPeriodEnd,
        true,
      );
    }
    return granted('TRIAL');
  }
  if (subscription.status === SubscriptionStatus.PAST_DUE) {
    // Durante a carencia o acesso segue de pe (degradado por capability em
    // EntitlementsService). O periodo pode ja ter vencido: e justamente o
    // motivo de existir carencia.
    if (!subscription.graceEndsAt || subscription.graceEndsAt <= now) {
      return blocked(
        'GRACE_EXPIRED',
        'graceEndsAt',
        subscription.graceEndsAt,
        true,
      );
    }
    return granted('GRACE');
  }
  /*
   * OS DOIS DEGRAUS NOVOS CONCEDEM, E TEM RAMO PROPRIO POR DUAS RAZOES.
   *
   * A primeira e o ROTULO: sem estas linhas eles cairiam no catch-all
   * `granted('ACTIVE')` la embaixo, e o painel do dono exibiria uma conta
   * saudavel a quinze dias — ou a cinco — do corte.
   *
   * A segunda e mais grave e menos obvia: o catch-all passa antes pelo teste de
   * `currentPeriodEnd` logo abaixo. O ramo de `PAST_DUE` evita esse teste DE
   * PROPOSITO ("o periodo pode ja ter vencido: e justamente o motivo de existir
   * carencia"). Ao promover D+1 -> D+15, a conta perderia essa protecao e o
   * portao fecharia por periodo vencido — cortando a operacao exatamente onde a
   * politica manda que ela continue, e por um caminho que ninguem relacionaria
   * com a promocao.
   */
  if (subscription.status === SubscriptionStatus.LIMITED) {
    return granted('LIMITED');
  }
  if (subscription.status === SubscriptionStatus.SUSPENSION_SCHEDULED) {
    return granted('SUSPENSION_SCHEDULED');
  }
  if (subscription.currentPeriodEnd <= now) {
    return blocked(
      'PERIOD_EXPIRED',
      'currentPeriodEnd',
      subscription.currentPeriodEnd,
      true,
    );
  }
  return granted('ACTIVE');
}

function granted(
  state: SubscriptionAccessState,
): Omit<SubscriptionAccess, 'effective'> {
  return { state, blockedBy: null, blockedAt: null, repairable: true };
}

function blocked(
  state: SubscriptionAccessState,
  blockedBy: SubscriptionAccessBlocker,
  blockedAt: Date | null,
  repairable: boolean,
): Omit<SubscriptionAccess, 'effective'> {
  return { state, blockedBy, blockedAt, repairable };
}
