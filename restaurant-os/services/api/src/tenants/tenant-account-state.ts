import { SubscriptionStatus, TenantLifecycleStatus } from '@prisma/client';
import type { SubscriptionAccessState } from '../commercial/subscription-access';

/**
 * A RESPOSTA UNICA A "ESTE CLIENTE ESTA ATIVO?".
 *
 * ================================================================
 * POR QUE EXISTEM DOIS EIXOS, E POR QUE ISSO NAO PODE VIRAR DUAS VERDADES
 * ================================================================
 *
 * A conta passou a ter dois estados, e eles nao sao redundantes:
 *
 *   `SubscriptionStatus`      responde "esta pagando?".  Autor: o relogio da
 *                             inadimplencia e o webhook do provedor.
 *   `TenantLifecycleStatus`   responde "a plataforma quer este cliente
 *                             operando?". Autor: uma pessoa, com step-up e
 *                             motivo escrito.
 *
 * Juntar os dois num campo so foi considerado e RECUSADO por um motivo
 * MEDIDO, nao estetico — e a medicao esta aqui para ser reconferida:
 * `subscription-settlement.ts:177-183` chama
 * `assertSubscriptionTransition(statusBefore, ACTIVE)` e grava
 * `status: SubscriptionStatus.ACTIVE` quando uma fatura e liquidada, e
 * `SUSPENDED -> ACTIVE` E permitido pela tabela de `commercial.types.ts`.
 *
 * Ou seja: se "cortei este cliente por fraude" morasse em
 * `SubscriptionStatus.SUSPENDED`, um boleto atrasado que compensou RELIGARIA a
 * conta que o dono cortou a mao, em silencio e sem ninguem no comando. Um eixo
 * escrito por maquina nao pode carregar uma decisao humana.
 *
 * O degrau 2 grava `CANCELLED` pela outra ponta da mesma tabela: `CANCELLED: []`
 * e terminal, entao nenhum pagamento ressuscita uma conta ja encerrada.
 *
 * O segundo motivo e que o eixo comercial nao TRANCA nada: nao ha guard
 * comercial global, o login nao consulta assinatura, e o `PosCoreGate` so
 * barra abrir pedido e abrir caixa (e falha ABERTO para conta sem assinatura).
 * Uma conta `SubscriptionStatus.SUSPENDED` entra no sistema normalmente.
 *
 * ================================================================
 * ENTAO A REGRA E PRECEDENCIA, DECLARADA AQUI E EM LUGAR NENHUM MAIS
 * ================================================================
 *
 * O degrau administrativo VENCE. Sempre, e sem excecao. A conta suspensa,
 * inativada ou anonimizada nao opera, qualquer que seja o estado da fatura —
 * e nenhum job consegue desfazer isso, porque nenhum job escreve
 * `lifecycleStatus`.
 *
 * Enquanto o degrau administrativo esta em `ACTIVE`, quem decide e o comercial,
 * exatamente como antes. Nada mudou para as contas que operam.
 *
 * TODA TELA E TODO RELATORIO LEEM DAQUI. Uma tela que leia os dois campos e
 * combine sozinha vai combinar diferente da tela ao lado — e as duas estarao
 * "certas", que e a pior forma de estar errado.
 */

export const TENANT_ACCOUNT_STATES = [
  /** Opera. O degrau administrativo esta ACTIVE e a assinatura concede acesso. */
  'OPERATING',
  /** Cortada pela plataforma. Reversivel com um clique. */
  'SUSPENDED',
  /** Contrato encerrado pela plataforma. Reversivel, com assinatura nova. */
  'INACTIVE',
  /** Dado pessoal eliminado. Terminal. */
  'ANONYMIZED',
  /** Conta viva, assinatura bloqueada (suspensa, cancelada, periodo vencido). */
  'BILLING_BLOCKED',
  /** Conta viva e SEM assinatura nenhuma. Nao e um sim. */
  'NO_SUBSCRIPTION',
] as const;

export type TenantAccountState = (typeof TENANT_ACCOUNT_STATES)[number];

/** Qual dos dois eixos produziu a resposta. A tela mostra isto ao operador. */
export type TenantAccountDecider = 'PLATFORM' | 'SUBSCRIPTION';

export type TenantAccountSubscriptionInput = {
  status: SubscriptionStatus;
  effective: boolean;
  state: SubscriptionAccessState;
};

export type TenantAccountStateInput = {
  lifecycleStatus: TenantLifecycleStatus;
  subscription: TenantAccountSubscriptionInput | null;
};

export type TenantAccountSummary = {
  state: TenantAccountState;
  /** Unica leitura que autoriza qualquer coisa. */
  canOperate: boolean;
  decidedBy: TenantAccountDecider;
  /** true = nao existe caminho de volta. So `ANONYMIZED`. */
  terminal: boolean;
  lifecycleStatus: TenantLifecycleStatus;
  /** Diagnostico comercial, para EXIBIR. Nunca autoriza sozinho. */
  subscriptionState: SubscriptionAccessState | null;
};

/**
 * Estados administrativos que fecham a conta, e o rotulo de cada um.
 *
 * Escrito como mapa, e nao como cadeia de `if`, para que acrescentar um degrau
 * ao enum sem decidir o que ele faz aqui quebre a exaustividade no compilador
 * em vez de cair num catch-all silencioso.
 */
const PLATFORM_BLOCKING: Partial<
  Record<TenantLifecycleStatus, TenantAccountState>
> = {
  [TenantLifecycleStatus.SUSPENDED]: 'SUSPENDED',
  [TenantLifecycleStatus.INACTIVE]: 'INACTIVE',
  [TenantLifecycleStatus.ANONYMIZED]: 'ANONYMIZED',
};

export function tenantAccountState(
  input: TenantAccountStateInput,
): TenantAccountSummary {
  const platform = PLATFORM_BLOCKING[input.lifecycleStatus];
  if (platform) {
    return {
      state: platform,
      canOperate: false,
      decidedBy: 'PLATFORM',
      terminal: input.lifecycleStatus === TenantLifecycleStatus.ANONYMIZED,
      lifecycleStatus: input.lifecycleStatus,
      subscriptionState: input.subscription?.state ?? null,
    };
  }

  if (!input.subscription) {
    return {
      state: 'NO_SUBSCRIPTION',
      canOperate: false,
      decidedBy: 'SUBSCRIPTION',
      terminal: false,
      lifecycleStatus: input.lifecycleStatus,
      subscriptionState: null,
    };
  }

  return {
    state: input.subscription.effective ? 'OPERATING' : 'BILLING_BLOCKED',
    canOperate: input.subscription.effective,
    decidedBy: 'SUBSCRIPTION',
    terminal: false,
    lifecycleStatus: input.lifecycleStatus,
    subscriptionState: input.subscription.state,
  };
}
