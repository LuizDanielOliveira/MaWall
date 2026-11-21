/**
 * "AVISAR NO CELULAR" do app do dono, em contas puras: a maquina de estados da
 * chave e o texto de cada estado.
 *
 * O encanamento (permissao, service worker, inscricao, servidor) mora em
 * `owner/sheets/alerts/use-alert-push.ts` e so CONTA o que aconteceu; quem
 * decide o estado e o que a tela diz e este arquivo. Mesmo espirito de
 * `lib/alert-push.ts` (o do painel): toda falha chega a tela com o motivo, e a
 * tela nunca diz "ligado" sem o servidor ter o aparelho registrado.
 *
 * Estados:
 *   checking      conferindo (altura fixa, sem chave)
 *   ios-install   iPhone/iPad fora do app instalado: o iOS so entrega push a app
 *                 na tela inicial
 *   unsupported   o navegador nao tem Notification + PushManager + service worker
 *   check-failed  o servidor nao respondeu a conferencia (tentar de novo)
 *   unconfigured  a conta nao tem o envio configurado (`configured: false`)
 *   no-role       este acesso nao recebe (o servidor so entrega a quem tem
 *                 `alert.manage`)
 *   denied        permissao negada nas configuracoes do navegador
 *   off | on      desligado / ligado neste aparelho
 *   asking        o navegador esta perguntando (responda ao pedido)
 *   busy          ligando (a chave ja anda para ligada e pulsa)
 *   disabling     desligando
 *   dismissed     a pessoa fechou o pedido do navegador sem responder
 *   error         nao deu para ligar (tentar de novo pela chave)
 *   off-error     nao deu para desligar (continua ligado; tentar de novo)
 */

/** iPhone, iPad e o iPad que se diz Mac (Safari de mesa com tela de toque). */
export function isAppleMobile({ userAgent = "", maxTouchPoints = 0 } = {}) {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

/**
 * O iOS so entrega push a app INSTALADO (aberto pela tela inicial). No Safari
 * comum o `PushManager` nem existe: sem esta checagem a tela diria "este
 * navegador nao recebe", que e mentira, e a pessoa nao saberia o que fazer.
 */
export function needsIosInstall({ userAgent = "", maxTouchPoints = 0, standalone = false } = {}) {
  return isAppleMobile({ userAgent, maxTouchPoints }) && !standalone;
}

/**
 * O estado depois de CONFERIR (abrir a folha, voltar para o app).
 *
 * @param {{
 *   iosNeedsInstall: boolean, supported: boolean, keyFailed?: boolean,
 *   configured?: boolean, canReceive: boolean,
 *   permission?: "default" | "granted" | "denied",
 *   subscribed?: boolean, registered?: boolean,
 * }} check
 */
export function pushStateFromCheck(check) {
  if (check.iosNeedsInstall) return "ios-install";
  if (!check.supported) return "unsupported";
  if (check.keyFailed) return "check-failed";
  if (!check.configured) return "unconfigured";
  if (!check.canReceive) return "no-role";
  if (check.permission === "denied") return "denied";
  // LIGADO so com as duas pontas: a inscricao no navegador E o aparelho na
  // lista do servidor. So a do navegador e uma inscricao que ninguem consulta.
  return check.subscribed && check.registered ? "on" : "off";
}

/**
 * O estado depois de tentar LIGAR.
 *
 * @param {{ permission?: "default" | "granted" | "denied", failed?: boolean,
 *           configured?: boolean }} result
 */
export function pushStateAfterEnable(result) {
  if (result.configured === false) return "unconfigured";
  if (result.permission === "denied") return "denied";
  if (result.permission === "default") return "dismissed";
  return result.failed ? "error" : "on";
}

/** O estado depois de tentar DESLIGAR: falhou, continua ligado (o servidor ainda manda). */
export function pushStateAfterDisable(result) {
  return result.failed ? "off-error" : "off";
}

/**
 * O que a tela desenha em cada estado.
 *  - `toggle`: a chave aparece? (`checked` = o lado dela)
 *  - `messageKey`: a frase do estado (sufixo de `owner.alerts.push.state.*`)
 *  - `howKey`: a linha de "como resolver", quando ha
 *  - `retry`: botao "Tentar de novo" no lugar da chave
 *  - `critical`: a linha "so aviso critico" vale (a chave existe ou existira)
 */
export function pushView(state) {
  switch (state) {
    case "checking":
      return { toggle: false, checked: false, busy: false, messageKey: "checking", howKey: null, retry: false, critical: false };
    case "ios-install":
      return { toggle: false, checked: false, busy: false, messageKey: "iosInstall", howKey: "iosHow", retry: false, critical: false };
    case "unsupported":
      return { toggle: false, checked: false, busy: false, messageKey: "unsupported", howKey: null, retry: false, critical: false };
    case "check-failed":
      return { toggle: false, checked: false, busy: false, messageKey: "checkFailed", howKey: null, retry: true, critical: false };
    case "unconfigured":
      return { toggle: false, checked: false, busy: false, messageKey: "unconfigured", howKey: null, retry: false, critical: false };
    case "no-role":
      return { toggle: false, checked: false, busy: false, messageKey: "noRole", howKey: null, retry: false, critical: false };
    case "denied":
      return { toggle: false, checked: false, busy: false, messageKey: "denied", howKey: "deniedHow", retry: false, critical: false };
    case "on":
      return { toggle: true, checked: true, busy: false, messageKey: "on", howKey: null, retry: false, critical: true };
    case "off-error":
      return { toggle: true, checked: true, busy: false, messageKey: "offError", howKey: null, retry: false, critical: true };
    case "asking":
      return { toggle: true, checked: true, busy: true, messageKey: "asking", howKey: null, retry: false, critical: true };
    case "busy":
      return { toggle: true, checked: true, busy: true, messageKey: "busy", howKey: null, retry: false, critical: true };
    case "disabling":
      return { toggle: true, checked: false, busy: true, messageKey: "disabling", howKey: null, retry: false, critical: true };
    case "dismissed":
      return { toggle: true, checked: false, busy: false, messageKey: "dismissed", howKey: null, retry: false, critical: true };
    case "error":
      return { toggle: true, checked: false, busy: false, messageKey: "error", howKey: null, retry: false, critical: true };
    default:
      return { toggle: true, checked: false, busy: false, messageKey: "off", howKey: null, retry: false, critical: true };
  }
}

/**
 * A chave de idempotencia da inscricao: UMA por intencao, repetida na nova
 * tentativa da mesma intencao (o mesmo aparelho, o mesmo endpoint). Endpoint
 * novo = corpo novo = intencao nova: repetir a chave com outro corpo faria o
 * servidor recusar por conflito.
 *
 * @param {{ endpoint: string, key: string } | null} memo  a ultima intencao
 * @param {string} endpoint
 * @param {() => string} makeKey
 */
export function pushIntent(memo, endpoint, makeKey) {
  if (memo && memo.endpoint === endpoint) return memo;
  return { endpoint, key: makeKey() };
}
