import type { AuthUser } from "./api";

/** Synchronous client barrier before replacing HttpOnly cookies; not server scope binding. */
export const AUTHENTICATION_TRANSITION_EVENT = "ros:auth-context";
let transitionGeneration = 0;
// 1: cookie-changing HTTP pending; 2: uncertain, only a fresh /me may settle it.
let transitionPhase = 0;
let confirmedTransitionFingerprint: string | null | undefined;
/** No identity starts cookie replacement; its generation then admits only a fresh /me. */
export function advanceAuthenticationTransition(
  user?: AuthUser | null,
  expectedGeneration?: number,
) {
  if (user === undefined) {
    if (expectedGeneration !== undefined) {
      if (expectedGeneration === transitionGeneration) transitionPhase = 2;
      return transitionGeneration;
    }
    transitionGeneration += 1;
    transitionPhase = 1;
  } else {
    if (
      expectedGeneration === undefined
        ? transitionPhase === 1
        : expectedGeneration !== transitionGeneration
    )
      return transitionGeneration;
    confirmedTransitionFingerprint = user && authorizationFingerprint(user);
    transitionPhase = 0;
  }
  emitWindowEvent(AUTHENTICATION_TRANSITION_EVENT);
  return transitionGeneration;
}
export function readAuthenticationTransition() {
  return [
    transitionPhase,
    confirmedTransitionFingerprint,
    transitionGeneration,
  ] as const;
}
export function authenticationTransitionPending() {
  return transitionPhase !== 0;
}
export function onAuthenticationTransition(listener: () => void) {
  return onWindowEvent(AUTHENTICATION_TRANSITION_EVENT, listener);
}

/**
 * A IMPRESSAO DIGITAL DA AUTORIZACAO — quem voce e e o que voce pode.
 *
 * Ela existe para responder UMA pergunta: entre dois `/me`, a autorizacao
 * mudou? Nome, foto e qualquer outro campo do usuario ficam de fora de
 * proposito: trocar a foto de perfil nao pode custar a limpeza do cache nem a
 * remontagem de uma tela.
 */
export function authorizationFingerprint(user: AuthUser) {
  return JSON.stringify([
    user.id,
    user.tenantId,
    user.branchId,
    user.status ?? null,
    user.operationalView ?? null,
    user.isSuperAdmin === true,
    user.supportSession?.id ?? null,
    user.supportSession?.actorUserId ?? null,
    user.supportSession?.subjectUserId ?? null,
    [...user.roles].sort(),
    [...user.permissions].sort(),
  ]);
}

export type AuthorizationAdvance = {
  /** A impressao digital nova, para guardar. */
  fingerprint: string;
  /** A autorizacao mudou: limpar cache de sessao e remontar quem depende dela. */
  changed: boolean;
  /**
   * O `/me` confirmou a autorizacao agora. Vale MESMO quando nada mudou — e o
   * pulso que o realtime espera para liberar um socket em verificacao.
   */
  verified: boolean;
};

/**
 * DUAS PERGUNTAS DIFERENTES, E FOI CONFUNDI-LAS QUE CUSTOU CARO.
 *
 * `verified` responde "acabamos de confirmar?" e e verdadeiro a cada `/me` bem
 * sucedido. `changed` responde "mudou?" e quase sempre e falso.
 *
 * Ate 09/09/2026 o contexto de autenticacao avancava UM SO numero para os dois
 * casos, e o salao 3D usava esse numero como chave de montagem. Como o `/me`
 * roda de 30 em 30 segundos, a cada 30 segundos a ponte do salao desmontava: a
 * consulta perdia o dado, o painel "Carregando dados" voltava, o `<canvas>`
 * morria e um contexto WebGL novo nascia. Passado o limite de contextos do
 * navegador, o Chromium comecava a derrubar os antigos — e o console enchia de
 * `THREE.WebGLRenderer: Context Lost.` enquanto a cena era reconstruida do
 * zero, geometria, texturas e ambiente de reflexo inclusive.
 *
 * Sessao de suporte nao confirma nada: ela e um estado que o proprio contexto
 * trata a parte, e um `verified` ali diria que a autorizacao do operador foi
 * checada quando o que foi checado foi a do suporte.
 */
export function decideAuthorizationAdvance(
  previousFingerprint: string | null,
  nextUser: AuthUser,
): AuthorizationAdvance {
  const fingerprint = authorizationFingerprint(nextUser);
  return {
    fingerprint,
    changed: previousFingerprint !== fingerprint,
    verified: !nextUser.supportSession,
  };
}

const AUTHORIZATION_INVALIDATED_EVENT =
  "restaurant-os:authorization-invalidated";

function emitWindowEvent(name: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new window.CustomEvent(name));
}
function onWindowEvent(name: string, listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}
export function emitAuthorizationInvalidated() {
  emitWindowEvent(AUTHORIZATION_INVALIDATED_EVENT);
}
export function onAuthorizationInvalidated(listener: () => void) {
  return onWindowEvent(AUTHORIZATION_INVALIDATED_EVENT, listener);
}
