import type { ApiError } from "./api-error.ts";
import type { SubscriptionGate } from "./subscription-gate.ts";

/**
 * AS TRES ACOES DA PROPRIA ASSINATURA, DO LADO DE QUEM OLHA A TELA.
 *
 * O servidor ganhou hoje `POST /commercial/subscription/cancellation`,
 * `.../cancellation/revoke` e `.../plan-change`
 * (`services/api/src/commercial/subscription-self-service.controller.ts`).
 * As tres estao provadas, com lock por tenant, auditoria e idempotencia — e
 * nenhuma tinha botao. Este modulo e a decisao que a tela precisa tomar antes
 * de desenhar qualquer um deles, isolada do JSX para poder ser exercitada em
 * `node --test` sem navegador.
 *
 * DUAS REGRAS, E AS DUAS SAO DO SERVIDOR — aqui elas so viram desenho:
 *
 *  1. AUTORIDADE. As tres rotas exigem `tenant.manage`, e essa e a unica
 *     permissao do catalogo que o template `manager` explicitamente NAO recebe
 *     (`rbac-catalog.ts`): "quem age na assinatura e o dono", escrito em RBAC.
 *     O painel inteiro, porem, abre com `settings.manage`, que o gerente TEM.
 *     Sem esta separacao o gerente veria tres botoes que respondem 403 — pior
 *     que nao ver botao nenhum, porque ensina que o sistema esta quebrado.
 *     Por isso `visible` (o painel) e `allowed` (os botoes) sao decisoes
 *     diferentes, e a ausencia vem com MOTIVO escrito, nao com silencio.
 *
 *  2. ESTADO. Cancelar e revogar sao opostos e nunca coexistem: com
 *     `cancelAtPeriodEnd` ligado o unico movimento possivel e desistir do
 *     cancelamento. E nenhuma das tres faz sentido sem linha de assinatura —
 *     o servico responde 400 "Assinatura atual nao encontrada", e oferecer o
 *     botao ali seria trocar um beco por outro.
 *
 * O QUE ESTE MODULO NAO FAZ: gatear capability. Quem decide o que o tenant
 * pode e o servidor. Aqui se decide apenas o que a tela DESENHA — a mesma lei
 * escrita no topo de `subscription-gate.ts`.
 */

export type SubscriptionSelfServiceActions = {
  /** Ha o que administrar: existe linha de assinatura. */
  hasSubscription: boolean;
  /**
   * Quem esta olhando pode agir. `false` com `hasSubscription` verdadeiro e o
   * caso do GERENTE: ele ve a assinatura (settings.manage) e nao age nela.
   */
  allowed: boolean;
  /** Pedir o cancelamento para o fim do ciclo. */
  canCancel: boolean;
  /** Desistir de um cancelamento ja agendado. */
  canRevoke: boolean;
  /** Trocar de plano com pro-rata. */
  canChangePlan: boolean;
  /**
   * Por que nao ha botao, quando nao ha. `null` = ha botao. A tela imprime
   * este motivo; um painel que simplesmente omite as acoes deixa o gerente
   * procurando um botao que nunca vai aparecer.
   */
  blockedReasonKey: string | null;
};

export function subscriptionSelfServiceActions(input: {
  gate: SubscriptionGate;
  canManageTenant: boolean;
}): SubscriptionSelfServiceActions {
  const { gate, canManageTenant } = input;
  const line = gate.line;
  const hasSubscription = line !== null;
  const scheduled = line?.cancelAtPeriodEnd === true;

  if (!hasSubscription) {
    return {
      hasSubscription,
      allowed: canManageTenant,
      canCancel: false,
      canRevoke: false,
      canChangePlan: false,
      blockedReasonKey: canManageTenant
        ? "commercial.selfService.blocked.noSubscription"
        : "commercial.selfService.blocked.notOwner",
    };
  }

  if (!canManageTenant) {
    return {
      hasSubscription,
      allowed: false,
      canCancel: false,
      canRevoke: false,
      canChangePlan: false,
      blockedReasonKey: "commercial.selfService.blocked.notOwner",
    };
  }

  return {
    hasSubscription,
    allowed: true,
    // Opostos: um cancelamento agendado troca "cancelar" por "voltar atras".
    canCancel: !scheduled,
    canRevoke: scheduled,
    /*
     * A troca continua OFERECIDA com cancelamento agendado, e de proposito: o
     * servico responde 409 "Cancelamento pendente: revogue-o antes de trocar
     * de plano" — uma saida escrita, com o proximo passo dentro dela. Esconder
     * o botao transformaria essa frase em ausencia muda.
     */
    canChangePlan: true,
    blockedReasonKey: null,
  };
}

/**
 * O ERRO DO SERVIDOR EM PORTUGUES DE DONO DE RESTAURANTE.
 *
 * Cada codigo daqui e uma parede REAL medida hoje, e nenhuma delas e culpa de
 * quem clicou:
 *
 *  - `BILLING_PRICE_CATALOG_EMPTY` (503) e o bloqueio comercial BLK-PRICING-001:
 *    nenhum plano vigente foi publicado, entao nao existe para onde trocar. A
 *    mensagem crua do servidor cita o codigo do bloqueio — util para quem
 *    mantem o sistema, ruido para quem so queria mudar de plano.
 *  - `MFA_ENROLLMENT_REQUIRED` e o segundo fator exigido por `StepUpGuard` de
 *    quem nunca cadastrou MFA. E um beco COM saida: a tela precisa dizer onde
 *    fica a saida, e nao repetir o nome do guard.
 *  - 409 e o cancelamento pendente barrando a troca de plano.
 *  - 403 sem codigo e falta de `tenant.manage` — a tela nao deveria ter
 *    chegado ate aqui, mas se chegou (permissao revogada com a aba aberta) a
 *    frase honesta e "quem age na assinatura e o dono".
 *
 * `null` = nao ha traducao especifica; quem chama usa a mensagem do servidor,
 * que ja vem em portugues. Inventar texto generico aqui apagaria o motivo real.
 */
export function subscriptionActionErrorKey(error: unknown): string | null {
  const failure = error as Partial<ApiError> | null | undefined;
  const status = typeof failure?.status === "number" ? failure.status : null;
  const payload = failure?.payload;
  const code =
    payload !== null && typeof payload === "object" && "code" in payload
      ? String((payload as { code: unknown }).code)
      : null;

  if (code === "BILLING_PRICE_CATALOG_EMPTY") {
    return "commercial.selfService.errors.catalogEmpty";
  }
  if (code === "MFA_ENROLLMENT_REQUIRED") {
    return "commercial.selfService.errors.mfaEnrollment";
  }
  if (code === "MFA_STEP_UP_CANCELLED") {
    return "commercial.selfService.errors.stepUpCancelled";
  }
  if (status === 409) return "commercial.selfService.errors.cancelPending";
  if (status === 403) return "commercial.selfService.errors.forbidden";
  /*
   * O OUTRO 503, o que NAO tem codigo — e que hoje e o mais provavel de todos.
   *
   * `changePlan` chama `assertLifecycleEnabled()` ANTES de qualquer coisa, e
   * com o kill switch de cobranca desligado (BLK-BILLING-001, em aberto) a
   * resposta e um `ServiceUnavailableException` de mensagem crua: "Lifecycle
   * de cobranca desabilitado (BILLING_LIFECYCLE_ENABLED / BLK-BILLING-001):
   * nenhuma operacao monetaria automatica disponivel". Sem esta linha o
   * fallback de quem chama repetiria essa frase — nome de variavel de ambiente
   * e codigo de bloqueio — para um dono de restaurante.
   *
   * A traducao e por STATUS, e nao por trecho da mensagem: casar texto de erro
   * quebra na primeira vez que alguem reescreve a frase, e quebra em silencio.
   * O que 503 significa aqui e sempre o mesmo para quem paga a conta — "o
   * sistema nao pode fazer isso agora, e nao foi voce" —, e o caso especifico
   * que merece frase propria (catalogo vazio) ja saiu acima, pelo codigo.
   *
   * Cancelar e revogar NAO passam por este caminho de proposito: o servico nao
   * chama `assertLifecycleEnabled` neles, para que a unica saida do cliente
   * nunca dependa de a cobranca estar ligada.
   */
  if (status === 503) return "commercial.selfService.errors.billingOff";
  return null;
}

/**
 * O QUE ACONTECE SE ELE CONFIRMAR — a lista que o dono confere antes de
 * decidir, e nao um "tem certeza?".
 *
 * As tres linhas sao FATOS do servico, nao promessas de marketing:
 * `requestCancellation` liga `cancelAtPeriodEnd` e nao corta nada agora; o
 * relogio executa a transicao quando o periodo pago acaba; e `revokeCancellation`
 * desfaz enquanto o ciclo nao virar. A quarta linha — o que ele perde — depende
 * da data e por isso e interpolada por quem chama.
 */
export const CANCELLATION_CONSEQUENCE_KEYS = Object.freeze([
  "commercial.selfService.cancel.consequenceKeepsAccess",
  "commercial.selfService.cancel.consequenceNoNewCharge",
  "commercial.selfService.cancel.consequenceReversible",
] as const);
