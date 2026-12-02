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
 *   subscribed?: boolean, registered?: boolean | null,
 * }} check
 *
 * `registered: null` = a lista de aparelhos do servidor NAO respondeu. Com o
 * navegador inscrito, isso e "nao deu para conferir" (`check-failed`, com
 * "Tentar de novo"), nunca "ligado" (o dono acharia que vai ser avisado sem o
 * servidor ter o aparelho) nem "desligado" (a inscricao pode estar valendo).
 */
export function pushStateFromCheck(check) {
  if (check.iosNeedsInstall) return "ios-install";
  if (!check.supported) return "unsupported";
  if (check.keyFailed) return "check-failed";
  if (!check.configured) return "unconfigured";
  if (!check.canReceive) return "no-role";
  if (check.permission === "denied") return "denied";
  if (check.subscribed && check.registered === null) return "check-failed";
  // LIGADO so com as duas pontas: a inscricao no navegador E o aparelho na
  // lista do servidor. So a do navegador e uma inscricao que ninguem consulta.
  return check.subscribed && check.registered === true ? "on" : "off";
}

/**
 * Uma conferencia (async) so pode gravar o estado se nenhuma acao (ligar,
 * desligar) comecou depois dela nem esta em andamento. Sem isto, a conferencia
 * que leu "sem inscricao" antes de ligar terminava DEPOIS e gravava "off" por
 * cima do "on" recem-ligado.
 *
 * @param {{ startedAt: number, actions: number, busy: boolean }} input
 *   `startedAt` = o contador de acoes quando a conferencia comecou;
 *   `actions` = o contador agora.
 */
export function pushCheckStillValid({ startedAt, actions, busy }) {
  return !busy && startedAt === actions;
}

/**
 * Este aparelho, conferido como ligado, deve deixar o destino do toque
 * gravado para o app do dono? So no "on" (inscricao no navegador e aparelho no
 * servidor). Cobre a inscricao feita pelo PAINEL: sem isto o `push-sw.js`
 * abriria o painel ao tocar na notificacao.
 */
export function pushNeedsOwnerDestination(state) {
  return state === "on";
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

/*
 * O AJUSTE DO PUSH DA FILIAL (servidor S4): `alertDeliveryMinSeverity` e o par
 * `alertQuietHoursStart/End` em `GET/PATCH /settings/branch`. Vale para a FILIAL
 * inteira (todos que recebem push), nao para o aparelho. Quem decide a entrega
 * e `services/api/src/operational-alerts/alert-delivery.policy.ts`
 * (`decidirEntrega`), e as regras daqui seguem a dele:
 *  - gravidade abaixo da minima nao toca;
 *  - o silencio segura ATENCAO e INFORMACAO, NUNCA o critico (de proposito no
 *    servidor: "silencio noturno nao engole CRITICAL"). Com "So o critico" o
 *    silencio nao muda nada, e a tela diz isso;
 *  - silencio so com os dois numeros e diferentes; inicio maior que o fim
 *    atravessa a meia-noite (23:00 as 08:00).
 */

/** Da mais grave para a menos grave: a ordem da tela. */
export const PUSH_SEVERITIES = Object.freeze(["CRITICAL", "WARNING", "INFO"]);

/** O silencio que a chave propoe ao ligar quando a filial nao tem nenhum. */
export const DEFAULT_QUIET = Object.freeze({ start: 23 * 60, end: 8 * 60 });

const LAST_MINUTE = 1439;

const minuteOrNull = (value) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= LAST_MINUTE ? value : null;

/**
 * O ajuste lido do servidor. `available: false` = o servidor nem conhece o
 * campo (a tela fica so leitura, dizendo que ainda nao esta disponivel).
 * Silencio meio nulo ou com inicio igual ao fim e "sem silencio", como o envio
 * entende (`estaNoSilencio`).
 *
 * @param {Record<string, unknown> | null | undefined} raw  `GET /settings/branch`
 * @returns {{ available: boolean, minSeverity: "CRITICAL" | "WARNING" | "INFO",
 *             quietStart: number | null, quietEnd: number | null }}
 */
export function pushPolicyFrom(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const available = Object.prototype.hasOwnProperty.call(source, "alertDeliveryMinSeverity");
  const minSeverity = PUSH_SEVERITIES.includes(source.alertDeliveryMinSeverity)
    ? source.alertDeliveryMinSeverity
    : "CRITICAL";
  const start = minuteOrNull(source.alertQuietHoursStart);
  const end = minuteOrNull(source.alertQuietHoursEnd);
  const on = start !== null && end !== null && start !== end;
  return { available, minSeverity, quietStart: on ? start : null, quietEnd: on ? end : null };
}

/** 0..1439 -> "HH:MM" (o valor do `<input type="time">`); fora disso, "". */
export function minutesToClock(minutes) {
  const value = minuteOrNull(minutes);
  if (value === null) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(Math.floor(value / 60))}:${pad(value % 60)}`;
}

/** "HH:MM" (ou "HH:MM:SS", que alguns navegadores mandam) -> minutos do dia; ilegivel, `null`. */
export function clockToMinutes(text) {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(text ?? "").trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * O silencio que a pessoa montou, pronto para o servidor, ou o motivo de nao
 * estar. Desligado = os dois `null` (e o que o servidor aceita para limpar).
 *
 * @param {{ on: boolean, start: string, end: string }} draft  horas "HH:MM"
 * @returns {{ ok: true, body: { alertQuietHoursStart: number | null, alertQuietHoursEnd: number | null } }
 *         | { ok: false, error: "incomplete" | "same" }}
 */
export function quietDraftCheck(draft) {
  if (!draft?.on) return { ok: true, body: { alertQuietHoursStart: null, alertQuietHoursEnd: null } };
  const start = clockToMinutes(draft.start);
  const end = clockToMinutes(draft.end);
  if (start === null || end === null) return { ok: false, error: "incomplete" };
  if (start === end) return { ok: false, error: "same" };
  return { ok: true, body: { alertQuietHoursStart: start, alertQuietHoursEnd: end } };
}

/** A janela passa da meia-noite (23:00 as 08:00)? */
export function quietCrossesMidnight(start, end) {
  const a = minuteOrNull(start);
  const b = minuteOrNull(end);
  return a !== null && b !== null && a > b;
}

/**
 * O silencio segura alguma coisa com esta gravidade minima? So o critico toca
 * com "CRITICAL", e o critico atravessa o silencio: nao segura nada.
 */
export function quietHoldsSomething(minSeverity) {
  return minSeverity === "WARNING" || minSeverity === "INFO";
}

/**
 * A falha da gravacao do ajuste, pelo status. 0 = rede. 400 = o servidor
 * antigo, que recusa campo que nao conhece (`forbidNonWhitelisted`): a tela
 * diz "ainda nao disponivel" (o corpo e conferido aqui antes de sair, entao o
 * 400 nao e erro de quem preencheu).
 */
export function pushSettingsFailure(status) {
  if (status === 0) return "network";
  if (status === 403) return "forbidden";
  if (status === 400) return "unavailable";
  if (status === 409) return "conflict";
  return "generic";
}

/**
 * UMA chave por intencao de gravacao: o mesmo corpo de novo (tentar depois de
 * cair a rede) repete a chave; corpo diferente e intencao nova.
 *
 * @param {{ body: string, key: string } | null} memo
 * @param {Record<string, unknown>} body
 * @param {() => string} makeKey
 */
export function settingsIntent(memo, body, makeKey) {
  const text = JSON.stringify(body);
  if (memo && memo.body === text) return memo;
  return { body: text, key: makeKey() };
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
