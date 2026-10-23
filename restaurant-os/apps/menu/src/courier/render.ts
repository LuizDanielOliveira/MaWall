/**
 * A TELA COMO TEXTO — `renderApp(state) -> HTML`.
 *
 * Funcoes puras que devolvem strings: sem framework, sem DOM, sem estado
 * escondido. `app.ts` monta o fragmento gerado aqui quando ele muda, e os
 * testes leem o HTML como texto — a mesma estrategia dos testes de comportamento
 * da loja (`renderToStaticMarkup`), so que sem React, porque este bundle nao
 * pode pagar por ele.
 *
 * TUDO O QUE VEM DO SERVIDOR PASSA POR `esc()`. Nome de cliente, endereco e
 * item sao texto digitado por gente; a pagina carrega uma credencial no
 * caminho, e um `<script>` que escapasse daqui teria o token na mao.
 *
 * O DESENHO E O PORTAL v2 (Claude Design, 30/09/2026): a aba Agora mostra a
 * saida como uma ROTA — a parada atual aberta com as acoes, as outras
 * compactas —, um toque abre o detalhe da entrega, e a porta vira um passo a
 * passo (codigo, pagamento, entrega). O botao fixo embaixo sempre diz o
 * proximo passo. Por baixo, os contratos de sempre: nenhum estado otimista,
 * comando incerto conferido com o mesmo envelope, codigo que nunca aparece em
 * texto, dado do cliente que some depois da baixa da loja.
 */

import type {
  CourierIncident,
  CourierReceipt,
  CourierRunView,
  CourierStop,
} from "./api.ts";
import type { CommandKind } from "./api.ts";
import {
  declarationPlan,
  doorDue,
  formatKm,
  formatMoney,
  formatTenderedInput,
  formatTime,
  historyDayLabel,
  historyFor,
  isReported,
  lateMinutes,
  payBlock,
  PAY_REASONS,
  periodRangeLabel,
  returnLegend,
  payChoice,
  parseTendered,
  secondsSince,
  serverNowMs,
  stopStates,
  telHref,
  timeZoneFor,
  toldText,
  totalsFor,
  type FormatOptions,
  type PayChoice,
  type Period,
  type StopState,
} from "./model.ts";
import {
  activeStop,
  agoraPhase,
  carryFor,
  dayTitle,
  dispatchedByStore,
  doorStep,
  doorSteps,
  dueOf,
  firstName,
  initials,
  itemsCount,
  itemsText,
  payKind,
  payView,
  splitAddress,
  type AgoraPhase,
  type DoorStep,
  type PayKind,
} from "./portal-model.ts";
import type { AppState, Tab } from "./state.ts";
import {
  canStart,
  CODE_DIGITS,
  CODE_FIELD_MAXLENGTH,
  commandFor,
  commandTarget,
  failureMessage,
  normalizarCodigoDigitado,
} from "./state.ts";
import { ct } from "./strings.ts";
import {
  NAVIGATION_APPS,
  navigationLinks,
  type NavigationApp,
  type NavigationPlace,
} from "./navigation.ts";
import { renderJourney } from "./journey-view.ts";
import { esc } from "./html.ts";

export type RenderEnv = Readonly<{
  /** `performance.now()` de agora — para "Passou N min" e "ha N s". */
  nowPerf: number;
  /**
   * O fuso do APARELHO, quando quem monta a pagina quer fixa-lo (os testes e o
   * portao). Ele e o plano B: se a view declarar o fuso da filial, e o da
   * filial que escreve as horas e fecha o dia (`timeZoneFor`).
   */
  timeZone?: string;
  mapToken?: string | null;
  dark?: boolean;
}>;

// O escape mora em `html.ts` (um so para a tela e a viagem); daqui ele
// segue exportado para quem ja o importava.
export { esc };

/* ── O "ocupado" de cada botao, derivado dos comandos em voo (Entregas V3) ── */

/** `sending`: o proprio botao tocado esta viajando. */
function sending(app: AppState, kind: CommandKind, id: string | null): boolean {
  return commandFor(app, kind, id)?.phase === "sending";
}

/** `blocked`: o toque nao pode comecar agora (outro comando em voo no alvo). */
function blocked(app: AppState, kind: CommandKind, id: string): boolean {
  return !canStart(app, kind, commandTarget(app.view, kind, id));
}

/**
 * O COMANDO SEM DESFECHO de um alvo (Entregas V3 3.3): incerto ou sendo
 * conferido. `null` = o "Voltei", que e do cartao da volta.
 */
function unsettled(app: AppState, deliveryId: string | null) {
  return (
    app.commands.find(
      (command) =>
        (command.phase === "uncertain" || command.phase === "reconciling") &&
        (deliveryId === null
          ? command.envelope.kind === "return"
          : command.envelope.kind !== "return" &&
            command.envelope.target.deliveryId === deliveryId),
    ) ?? null
  );
}

/**
 * O QUE O CORPO DO COMANDO SEM DESFECHO LEVOU — para o campo mostrar o que foi
 * ENVIADO, e nao o rascunho, enquanto o desfecho nao chega.
 */
function sentBody(app: AppState, kind: CommandKind, deliveryId: string) {
  const command = unsettled(app, deliveryId);
  return command?.envelope.kind === kind
    ? ((command.envelope.body ?? {}) as Readonly<{
        code?: string;
        paymentMethod?: string;
        tenderedCents?: number;
        kind?: string;
        reasonCode?: string;
        note?: string;
      }>)
    : null;
}

/**
 * "SEM CONFIRMACAO DO ENVIO" — dentro do contexto do alvo, perto do botao
 * que foi tocado. Diz o que se sabe (nada, ainda) e oferece "Conferir envio",
 * que manda o MESMO envelope. Sem `role`: quem anuncia e o anunciador.
 */
function renderUnsettled(app: AppState, deliveryId: string | null): string {
  const command = unsettled(app, deliveryId);
  if (!command) return "";
  const checking = command.phase === "reconciling";
  return (
    `<div class="crun-unsettled" data-phase="${command.phase}">` +
    `<p><i class="crun-unsettled__dot" aria-hidden="true"></i><span>${checking ? ct.command.reconciling : ct.command.uncertain}</span></p>` +
    `<button type="button" class="crun-btn crun-btn--quiet" data-action="reconcile" data-id="${esc(command.envelope.intentId)}"` +
    `${checking ? ' disabled aria-busy="true"' : ""}>${checking ? `${spinner()}<span>${ct.command.reconcile}</span>` : ct.command.reconcile}</button>` +
    `</div>`
  );
}

/**
 * O ERRO DO TOQUE, NO CONTEXTO QUE O RECEBEU (`state.cardError`): logo abaixo
 * do que falhou, onde o polegar e o olho estao. Sem `role`: o anunciador fala.
 */
function cardError(
  state: AppState,
  kind: "return" | null,
  stopId: string | null,
): string {
  const error = state.cardError;
  return error &&
    (kind === "return"
      ? error.kind === "return"
      : error.kind !== "return" && error.stopId === stopId)
    ? `<p class="crun-stop__err">${esc(error.text)}</p>`
    : "";
}

/* ── Pecas pequenas do desenho ───────────────────────────────────────────── */

/** O giro do "Enviando…": anel com um quarto aberto, na cor do texto. */
function spinner(): string {
  return `<i class="crun-spin" aria-hidden="true"></i>`;
}

/** A etiqueta de estado ("A caminho", "Nova saída"): cor por `data-tone`. */
function tag(tone: string, text: string): string {
  return `<span class="crun-tag" data-tone="${tone}">${esc(text)}</span>`;
}

/** O rotulo de secao em versalete ("CONFIRA OS PEDIDOS ANTES DE SAIR"). */
function eyebrow(text: string, extra = ""): string {
  return `<h3 class="crun-eyebrow"${extra}>${esc(text)}</h3>`;
}

/**
 * "LIGAR PARA <LOJA>" — o telefone da FILIAL (da view, ou do cache da tela
 * "Vencido"), ou nada quando nao ha numero: a tela nunca manda ligar para um
 * telefone que ela nao tem. O codigo travado e "Tive um problema" o usam.
 */
function callStore(state: AppState, tone = "", base = "crun-btn"): string {
  const branch = state.view?.branch ?? state.goneBranch;
  const tel = branch ? telHref(branch.phone) : null;
  return branch && tel
    ? `<a class="${base}${tone}" href="${esc(tel)}">${esc(ct.gone.call(branch.name))}</a>`
    : "";
}

/**
 * AS FICHAS DE ESCOLHA (`aria-pressed`) da porta e de "Tive um problema": o
 * campo e o valor viajam no proprio botao (`data-method="campo:valor"`), e
 * `app.ts` so aceita os campos de cada painel.
 */
function chips(
  action: string,
  id: string,
  field: string,
  values: readonly string[],
  label: (value: string) => string,
  held: unknown,
  off: boolean,
  wide = false,
): string {
  return (
    `<div class="crun-chips${wide ? " crun-chips--wide" : ""}" role="group">` +
    values
      .map(
        (value) =>
          `<button type="button" class="crun-chip" data-action="${action}" data-id="${esc(id)}" data-method="${field}:${value}" ` +
          `aria-pressed="${held === value}"${off ? " disabled" : ""}>${esc(label(value))}</button>`,
      )
      .join("") +
    `</div>`
  );
}

/* ── Cabecalhos, abas e o botao do proximo passo ─────────────────────────── */

type Pill = Readonly<{
  tone: "ok" | "accent" | "warn" | "neutral";
  text: string;
}>;

function pillFor(view: CourierRunView, phase: AgoraPhase): Pill {
  switch (phase) {
    case "waiting":
      return { tone: "ok", text: ct.pill.waiting };
    case "return":
      return view.run.returnLate
        ? { tone: "warn", text: ct.pill.late }
        : { tone: "warn", text: ct.pill.returning };
    case "route":
      return { tone: "accent", text: ct.pill.route };
    case "dispatch":
      return { tone: "accent", text: ct.pill.ready };
    default:
      return view.courier.status === "OFFLINE"
        ? { tone: "neutral", text: ct.pill.offline }
        : { tone: "ok", text: ct.pill.idle };
  }
}

/**
 * A CONEXAO COLADA NO NOME (Entregas V3 3.6, desenho v2): regiao propria
 * (`data-key="conn"`), sempre presente, que so fala quando o canal muda —
 * "atualizado há N min" andaria a cada redesenho e narraria o relogio.
 */
function connShort(state: AppState, nowPerf: number): string {
  const { connection, revision, lastSyncedAt } = state.sync;
  if (connection === "live") return revision === null ? "" : ct.connShort.live;
  if (connection === "reconnecting") return ct.connShort.reconnecting;
  if (connection === "offline") return ct.connShort.offline;
  return connection === "polling" && lastSyncedAt !== null
    ? ct.connShort.updated(Math.floor((nowPerf - lastSyncedAt) / 60_000))
    : "";
}

function renderHomeHeader(
  state: AppState,
  view: CourierRunView,
  phase: AgoraPhase,
  env: RenderEnv,
): string {
  const pill = pillFor(view, phase);
  const label = connShort(state, env.nowPerf);
  const conn = state.sync.connection;
  return (
    `<header class="crun-hd" data-key="hd">` +
    `<span class="crun-hd__mark" aria-hidden="true">${esc(initials(view.branch.name))}</span>` +
    `<div class="crun-hd__id"><h1 class="crun-hd__store">${esc(view.branch.name)}</h1>` +
    `<p class="crun-hd__sub"><span class="crun-hd__name">${esc(view.courier.name)}</span>` +
    `<span class="crun-hd__conn" data-key="conn" data-state="${conn}" aria-live="${conn === "polling" ? "off" : "polite"}">${label ? ` · ${esc(label)}` : ""}</span></p></div>` +
    `<p class="crun-pill" data-tone="${pill.tone}"><i aria-hidden="true"></i>${esc(pill.text)}</p>` +
    `</header>`
  );
}

/** O cabecalho das telas empurradas: "‹ Rota" e o titulo no centro. */
function renderPushHeader(
  action: string,
  backLabel: string,
  title: string,
  aria: string,
): string {
  return (
    `<header class="crun-push" data-key="push:${esc(title)}">` +
    `<button type="button" class="crun-back" data-action="${action}" aria-label="${esc(aria)}"><span aria-hidden="true">‹</span>${esc(backLabel)}</button>` +
    `<h1 class="crun-push__title">${esc(title)}</h1><span aria-hidden="true"></span>` +
    `</header>`
  );
}

function renderTabs(tab: Tab): string {
  const item = (id: Tab, href: string, label: string) =>
    `<a href="#${href}" data-tab="${id}"${tab === id ? ' aria-current="page"' : ""}><i aria-hidden="true"></i><span>${label}</span></a>`;
  return (
    `<nav class="crun-tabs" aria-label="${ct.nav.label}" data-key="tabs:${tab}">` +
    item("agora", "agora", ct.nav.now) +
    item("hoje", "corridas", ct.nav.today) +
    item("posicao", "ajustes", ct.nav.position) +
    `</nav>`
  );
}

type Cta = Readonly<{
  action: string;
  id?: string;
  method?: string;
  label: string;
  tone: "accent" | "ok" | "warn" | "off";
  hint?: string | null;
  busy?: boolean;
  disabled?: boolean;
  busyLabel?: string;
  aria?: string;
}>;

/**
 * O BOTAO DO PROXIMO PASSO, preso embaixo (desenho v2). Cinza quando ainda
 * falta algo: ele continua tocavel (`aria-disabled`) e o toque diz o que
 * falta, em vez de um botao morto que nao responde. `disabled` de verdade so
 * enquanto outro comando esta em voo.
 */
function renderCta(cta: Cta | null): string {
  if (!cta) return "";
  const off = cta.tone === "off";
  return (
    `<div class="crun-dock" data-key="dock">` +
    (cta.hint ? `<p class="crun-dock__hint">${esc(cta.hint)}</p>` : "") +
    `<button type="button" class="crun-cta" data-tone="${cta.tone}" data-action="${cta.action}"` +
    (cta.id !== undefined ? ` data-id="${esc(cta.id)}"` : "") +
    (cta.method ? ` data-method="${esc(cta.method)}"` : "") +
    (off ? ` aria-disabled="true" data-hint="${esc(cta.hint ?? "")}"` : "") +
    (cta.disabled ? " disabled" : "") +
    (cta.busy ? ' aria-busy="true"' : "") +
    (cta.aria ? ` aria-label="${esc(cta.aria)}"` : "") +
    `>` +
    (cta.busy
      ? `${spinner()}<span>${esc(cta.busyLabel ?? ct.status.sending)}</span>`
      : `<span>${esc(cta.label)}</span>`) +
    `</button></div>`
  );
}

/* ── Avisos: o anunciador, a faixa de erro, o aviso que desce e a festa ──── */

/**
 * O ANUNCIADOR: uma regiao `role="status"` que existe SEMPRE, escondida da
 * vista, com o desfecho do ultimo comando (`state.announce`). A rota nova
 * (5.7) e dita enquanto o aparelho nao a carimbou como recebida.
 */
function renderAnnouncer(state: AppState): string {
  return `<p class="crun-sr" role="status" data-key="announce">${esc(state.announce || (state.view?.planUpdate?.receivedAt === null ? ct.plan.announce : ""))}</p>`;
}

/**
 * A FAIXA DA PAGINA — so o que precisa ficar: a falha de leitura, o aviso que
 * pede acao. O desfecho de um toque aceito ja desce no aviso de cima e e dito
 * pelo anunciador; a faixa nao o repete (V3-UX07).
 */
function renderBanner(state: AppState): string {
  const notice = state.notice;
  if (!notice || notice.tone !== "error") return "";
  const role = notice.text === state.announce ? "" : ' role="alert"';
  return (
    `<div class="crun-banner" data-tone="error"${role} data-key="notice">` +
    `<i class="crun-banner__dot" aria-hidden="true"></i><p>${esc(notice.text)}</p>` +
    `<button type="button" class="crun-banner__ok" data-action="dismiss" aria-label="${ct.status.dismiss}">Ok</button>` +
    `</div>`
  );
}

/**
 * O AVISO QUE DESCE DO TOPO (desenho v2): um so por vez, troca o anterior e
 * some sozinho (a barra embaixo conta o tempo). A regiao e permanente para o
 * leitor de tela ouvir a troca; o desfecho de comando — ja dito pelo
 * anunciador — fica escondido dele.
 */
function renderToast(state: AppState): string {
  const toast = state.toast;
  return (
    // O que o leitor de tela ouve mora numa regiao propria, sempre presente;
    // o cartao que desce e so para os olhos (o desfecho de comando ja e dito
    // pelo anunciador, uma vez so — V3-UX07).
    `<p class="crun-sr" role="status" data-key="toast-sr">${toast?.speak ? esc([toast.title, toast.sub].filter(Boolean).join(". ")) : ""}</p>` +
    `<div class="crun-toasts" aria-hidden="true" data-key="toasts:${toast?.id ?? 0}">` +
    (toast
      ? `<div class="crun-toast" data-kind="${toast.kind}">` +
        `<div class="crun-toast__row"><i class="crun-toast__ic" aria-hidden="true"></i>` +
        `<p class="crun-toast__txt"><b>${esc(toast.title)}</b>${toast.sub ? `<span>${esc(toast.sub)}</span>` : ""}</p></div>` +
        `<i class="crun-toast__bar" aria-hidden="true"></i></div>`
      : "") +
    `</div>`
  );
}

/** A tela verde do "Entreguei" aceito: anel, selo e o ✓ desenhado. */
function renderCelebrate(state: AppState): string {
  const party = state.celebrate;
  return party
    ? `<div class="crun-celebrate" data-key="celebrate" aria-hidden="true">` +
        `<div class="crun-celebrate__seal"><i class="crun-celebrate__ring"></i><span class="crun-celebrate__disc">` +
        `<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>` +
        `</span></div>` +
        `<p class="crun-celebrate__title">${esc(party.title)}</p>` +
        `<p class="crun-celebrate__sub">${esc(party.sub)}</p>` +
        `</div>`
    : "";
}

/* ── Navegar, ligar, copiar ──────────────────────────────────────────────── */

const EXTERNAL =
  'target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"';

/**
 * "NAVEGAR": com o app escolhido, um link direto para ele; sem escolha, a
 * folha "Abrir rota no…". Destino publico do Google ou do Waze, nunca com a
 * credencial ou o referer do portal.
 */
function navControl(
  place: NavigationPlace,
  id: string,
  app: AppState,
  className: string,
  inner: string,
): string {
  const links = navigationLinks(place);
  if (!links) return "";
  const preferred = app.navigationApp;
  const destination = place.address
    ? ` até ${place.address}`
    : " até o ponto no mapa";
  if (preferred && links[preferred])
    return `<a class="${className}" href="${esc(links[preferred]!)}" data-action="navigate" data-provider="${preferred}" data-id="${esc(id)}" aria-label="${esc(`Navegar com ${NAVIGATION_APPS[preferred]}${destination}`)}" ${EXTERNAL}>${inner}</a>`;
  return `<button type="button" class="${className}" data-action="nav-sheet" data-id="${esc(id)}" aria-haspopup="dialog" aria-label="${esc(`Navegar${destination}`)}">${inner}</button>`;
}

const PIN = `<i class="crun-glyph crun-glyph--pin" aria-hidden="true"></i>`;
const RING = `<i class="crun-glyph crun-glyph--ring" aria-hidden="true"></i>`;
const SHEET = `<i class="crun-glyph crun-glyph--sheet" aria-hidden="true"></i>`;

function stopPlace(stop: CourierStop): NavigationPlace {
  return {
    lat: stop.lat ?? null,
    lng: stop.lng ?? null,
    address: stop.address,
  };
}

/** Navegar · Ligar · Copiar — a fileira de tres do cartao aberto. */
function renderStopActions(stop: CourierStop, app: AppState): string {
  const tel = telHref(stop.phone);
  const nav = navControl(
    stopPlace(stop),
    stop.deliveryId,
    app,
    "crun-act",
    `${PIN}<span>${ct.route.navigate}</span>`,
  );
  const call = tel
    ? `<a class="crun-act" href="${esc(tel)}" data-action="call" data-id="${esc(stop.deliveryId)}" aria-label="${esc(ct.stop.callTo(stop.customerName))}">${RING}<span>${ct.route.call}</span></a>`
    : "";
  const copy = `<button type="button" class="crun-act" data-action="copy-address" data-id="${esc(stop.deliveryId)}" aria-label="Copiar endereço">${SHEET}<span>${ct.route.copy}</span></button>`;
  const count = [nav, call, copy].filter(Boolean).length;
  return `<div class="crun-acts" data-count="${count}">${nav}${call}${copy}</div>`;
}

/* ── Ocorrencias (4.7): o acompanhamento e a folha ───────────────────────── */

/**
 * O ACOMPANHAMENTO DA OCORRENCIA (Entregas V3 4.7) — dentro do contexto, com
 * identidade propria (`i:<ocorrencia>`), e nao um aviso que some: fica ate o
 * servidor dizer outra coisa. A instrucao da loja vem com "Entendi", que
 * nunca e condicao para agir.
 */
function renderIncidents(
  app: AppState,
  list: readonly CourierIncident[] | undefined,
  options: FormatOptions,
): string {
  return (list ?? [])
    .map((entry) => {
      const said = entry.instruction;
      const id = esc(entry.id);
      const stage =
        (entry.resolution && ct.inc.done[entry.resolution]) ??
        ct.inc.stage[entry.stage] ??
        entry.stage;
      return (
        `<div class="crun-inc" data-key="i:${id}" data-resolved="${entry.resolution ? "true" : "false"}">` +
        `<i class="crun-inc__dot" aria-hidden="true"></i><div class="crun-inc__body">` +
        `<p><b>${esc(ct.inc.kinds[entry.kind] ?? entry.kind)}</b> · ${esc(stage)}</p>` +
        (said
          ? `<p class="crun-inc__say">${esc(ct.inc.store(said.text))}</p>` +
            (said.acked
              ? `<p class="crun-fine">${esc(ct.inc.acked(formatTime(said.ackedAt, options)))}</p>`
              : `<button type="button" class="crun-btn crun-btn--quiet" data-action="ack" data-id="${id}"${blocked(app, "ack", entry.id) ? " disabled" : ""}${sending(app, "ack", entry.id) ? ' aria-busy="true"' : ""}>${ct.plan.ack}</button>`)
          : "") +
        renderUnsettled(app, entry.id) +
        `</div></div>`
      );
    })
    .join("");
}

const STOP_KINDS = Object.keys(ct.inc.kinds).slice(0, 5);

/**
 * "TIVE UM PROBLEMA" (4.7) na folha de baixo do desenho v2: o tipo em alvos
 * grandes, o sub-motivo quando o tipo tem, a observacao opcional e "Avisar a
 * loja". Sem envio sem tipo. Com o relato sem desfecho, a folha mostra o que
 * FOI enviado e nao aceita dedo: outra escolha seria outra intencao.
 */
function renderIncidentSheet(app: AppState, id: string): string {
  const run = id === "run";
  const kinds = run ? ["COURIER_UNABLE"] : STOP_KINDS;
  const sent = sentBody(app, "incident", id);
  const draft = sent
    ? { kind: sent.kind, reason: sent.reasonCode, note: sent.note }
    : app.incident?.stopId === id
      ? app.incident
      : null;
  // O tipo marcado e o do rascunho, e so ele: a folha da corrida ja abre com
  // COURIER_UNABLE no rascunho (app.ts); desmarcado, o envio fica cinza.
  const held = draft?.kind ?? null;
  const off = !!sent || blocked(app, "incident", id);
  const busy = sending(app, "incident", id);
  const reasons =
    held === "ORDER_PROBLEM"
      ? ["ITEM_MISSING", "WRONG_ITEM", "DAMAGED", "CUSTOMER_REFUSED"]
      : held === "PAYMENT_PROBLEM"
        ? PAY_REASONS
        : [];
  const label = (value: string) =>
    ct.inc.kinds[value] ?? ct.pay.reasons[value] ?? value;
  const ready = Boolean(held) && !off;
  return (
    `<h2 class="crun-sheet__title" id="crun-sheet-title">${run ? ct.sheet.runTitle : ct.sheet.incTitle}</h2>` +
    `<p class="crun-sheet__sub">${run ? ct.sheet.runSub : ct.sheet.incSub}</p>` +
    `<div class="crun-reasons" role="group">` +
    kinds
      .map(
        (value) =>
          `<button type="button" class="crun-reason" data-action="inc" data-id="${esc(id)}" data-method="kind:${value}" aria-pressed="${held === value}"${off ? " disabled" : ""}>${esc(label(value))}</button>`,
      )
      .join("") +
    `</div>` +
    (reasons.length
      ? `<p class="crun-sheet__label">${ct.sheet.reason}</p>` +
        chips("inc", id, "reason", reasons, label, draft?.reason, off)
      : "") +
    `<details class="crun-fold" data-detail="inc-note:${esc(id)}"${draft?.note ? " open" : ""}><summary>${ct.sheet.noteOpen}</summary>` +
    `<label class="crun-field"><span>${ct.sheet.note}</span><input class="crun-field__input" type="text" maxlength="140" autocomplete="off" ` +
    `data-action="inc-note" data-id="${esc(id)}" value="${esc(draft?.note ?? "")}"${sent ? " disabled" : ""}/></label></details>` +
    renderUnsettled(app, id) +
    cardError(app, null, id) +
    `<button type="button" class="crun-sheet__send" data-action="report" data-id="${esc(id)}" data-ready="${ready}"` +
    `${off || !held ? " disabled" : ""}${busy ? ' aria-busy="true"' : ""}>${busy ? `${spinner()}<span>${ct.sheet.sending}</span>` : ct.sheet.send}</button>` +
    callStore(app, " crun-link--center", "crun-link")
  );
}

function renderNavSheet(app: AppState, id: string): string {
  const view = app.view;
  const stop = view?.run.stops.find((entry) => entry.deliveryId === id);
  const place: NavigationPlace | null =
    id === "branch" && view
      ? {
          lat: view.branch.lat ?? null,
          lng: view.branch.lng ?? null,
          address: view.branch.address,
        }
      : stop
        ? stopPlace(stop)
        : null;
  const links = place ? navigationLinks(place) : null;
  const option = (provider: NavigationApp) =>
    links?.[provider]
      ? `<a class="crun-sheet__opt" href="${esc(links[provider]!)}" data-action="navigate" data-provider="${provider}" data-id="${esc(id)}" ${EXTERNAL}>${NAVIGATION_APPS[provider]}</a>`
      : "";
  return (
    `<h2 class="crun-sheet__title" id="crun-sheet-title">${ct.sheet.navTitle}</h2>` +
    option("google") +
    option("waze") +
    `<button type="button" class="crun-check" role="checkbox" aria-checked="${app.navRemember}" data-action="nav-remember">` +
    `<i aria-hidden="true">${app.navRemember ? "✓" : ""}</i>${ct.sheet.remember}</button>`
  );
}

function renderSheet(app: AppState): string {
  const sheet = app.sheet;
  if (!sheet) return "";
  const body =
    sheet.type === "nav"
      ? renderNavSheet(app, sheet.id)
      : renderIncidentSheet(app, sheet.id);
  return (
    `<div class="crun-sheet" data-key="sheet:${sheet.type}:${esc(sheet.id)}" data-sheet="${sheet.type}">` +
    `<button type="button" class="crun-sheet__scrim" data-action="sheet-close" tabindex="-1" aria-label="${ct.sheet.close}"></button>` +
    `<section class="crun-sheet__panel" role="dialog" aria-modal="true" aria-labelledby="crun-sheet-title">` +
    `<i class="crun-sheet__grip" aria-hidden="true"></i>${body}</section></div>`
  );
}

/* ── Agora · sem entregas ────────────────────────────────────────────────── */

function renderToday(view: CourierRunView): string {
  const totals = view.today;
  const block = payBlock(totals.pay);
  const pending = totals.pay.pendentes;
  return (
    `<a class="crun-today" href="#corridas" data-tab="hoje" data-key="today">` +
    `<span class="crun-today__head"><span class="crun-eyebrow">${ct.idle.today}</span><span class="crun-today__link">${ct.idle.seeRuns} <span aria-hidden="true">→</span></span></span>` +
    `<span class="crun-today__value" data-pay="${block.kind}">${esc(block.hero)}</span>` +
    `<span class="crun-today__grid">` +
    `<span><b>${totals.delivered}</b><small>${ct.idle.delivered}</small></span>` +
    `<span><b>${esc(formatKm(totals.km))}</b><small>${ct.idle.km}</small></span>` +
    `<span><b${pending > 0 ? ' data-tone="warn"' : ""}>${pending}</b><small>${ct.idle.pending}</small></span>` +
    `</span></a>`
  );
}

/**
 * A POSICAO NUM TOQUE (desenho v2): o ponto verde quando ela sai, o motivo
 * quando o aparelho nao deixa. Leva para Ajustes, onde fica o interruptor.
 */
function renderShareRow(state: AppState): string {
  const { consent, status } = state.position;
  const on = consent && status !== "denied" && status !== "unsupported";
  const sub =
    status === "denied"
      ? ct.position.denied
      : status === "unsupported"
        ? ct.position.unsupported
        : on
          ? status === "failed"
            ? ct.position.failed
            : status === "paused"
              ? ct.position.paused
              : status === "offline"
                ? ct.position.offline
                : status === "discarded"
                  ? ct.position.discarded
                  : status === "resuming"
                    ? ct.position.resuming
                    : status === "locating"
                      ? ct.position.locating
                      : ct.idle.shareOnSub
          : ct.idle.shareOffSub;
  return (
    `<a class="crun-share" href="#ajustes" data-tab="posicao" data-key="share">` +
    `<i class="crun-share__dot" data-on="${on && status === "sent"}" aria-hidden="true"></i>` +
    `<span class="crun-share__txt"><b>${on ? ct.idle.shareOn : ct.idle.shareOff}</b><span>${esc(sub)}</span></span>` +
    `<i class="crun-chev" aria-hidden="true"></i></a>`
  );
}

function renderIdle(state: AppState, view: CourierRunView): string {
  return (
    `<section class="crun-idle" data-key="idle">` +
    `<div class="crun-beacon" aria-hidden="true"><i class="crun-beacon__pulse"></i><i class="crun-beacon__core"><i></i></i></div>` +
    `<h2 class="crun-idle__title">${ct.idle.title}</h2>` +
    `<p class="crun-idle__body">${ct.idle.body}</p>` +
    `</section>` +
    renderSettlement(state, view) +
    renderToday(view) +
    renderShareRow(state)
  );
}

/* ── Agora · saida nova ──────────────────────────────────────────────────── */

function earnOf(receipt: CourierReceipt | null | undefined): number | null {
  if (!receipt) return null;
  return receipt.earn.cents ?? receipt.earn.calculatedCents;
}

function renderDispatch(
  state: AppState,
  view: CourierRunView,
  options: FormatOptions,
): string {
  const stops = view.run.stops.filter((stop) => stop.status !== "CANCELLED");
  const out = formatTime(
    view.run.dispatchedAt ?? stops[0]?.dispatchedAt ?? null,
    options,
  );
  const back = formatTime(view.run.returnDueAt, options);
  const sub = dispatchedByStore(view)
    ? [out ? ct.dispatch.out(out) : "", back ? ct.dispatch.back(back) : ""]
        .filter(Boolean)
        .join(" · ")
    : ct.dispatch.waitStore;
  const receipt =
    state.receipt && state.receipt.runId === view.run.id
      ? state.receipt.data
      : null;
  const earn = earnOf(receipt);
  const carry = carryFor(view);
  const left =
    earn !== null
      ? `<div class="crun-tile"><span>${ct.dispatch.earn}</span><b class="crun-tile__big">${esc(formatMoney(earn))}</b><small>${ct.dispatch.earnSub}</small></div>`
      : back
        ? `<div class="crun-tile"><span>${ct.dispatch.backTile}</span><b class="crun-tile__big">${esc(back)}</b><small>${ct.dispatch.backTileSub}</small></div>`
        : `<div class="crun-tile"><span>${ct.dispatch.stopsTile}</span><b class="crun-tile__big">${stops.length}</b><small>${esc([...new Set(stops.map((stop) => stop.neighborhood).filter(Boolean))].join(", "))}</small></div>`;
  const carryLines = [
    carry.changeCents > 0
      ? `<b data-tone="cash">${esc(ct.dispatch.change(formatMoney(carry.changeCents)))}</b>`
      : "",
    carry.machines > 0
      ? `<b data-tone="card">${esc(ct.dispatch.machine(carry.machines))}</b>`
      : "",
  ].filter(Boolean);
  const right = `<div class="crun-tile crun-tile--list"><span>${ct.dispatch.carry}</span>${carryLines.length ? carryLines.join("") : `<b data-tone="ok">${ct.dispatch.nothing}</b>`}</div>`;
  const bags = stops
    .map((stop, index) => {
      const on = state.bags.includes(stop.deliveryId);
      const pay = payView(stop);
      return (
        `<button type="button" class="crun-bag" data-action="bag" data-id="${esc(stop.deliveryId)}" aria-pressed="${on}" data-key="bag:${esc(stop.deliveryId)}" aria-label="${esc(ct.dispatch.bagAria(stop.code))}">` +
        `<span class="crun-bag__n" aria-hidden="true">${index + 1}</span>` +
        `<span class="crun-bag__body"><b>${esc(stop.code)} · ${esc(itemsCount(stop))}</b>` +
        `<span>${esc(itemsText(stop))}</span>` +
        `<small>${esc([stop.neighborhood, pay.short].filter(Boolean).join(" · "))}</small></span>` +
        `<span class="crun-bag__box" aria-hidden="true">${on ? "✓" : ""}</span></button>`
      );
    })
    .join("");
  return (
    `<section class="crun-dispatch" data-key="dsp">` +
    tag("accent", ct.dispatch.tag) +
    `<h2 class="crun-dispatch__title">${esc(ct.dispatch.title(stops.length))}</h2>` +
    (sub ? `<p class="crun-dispatch__sub">${esc(sub)}</p>` : "") +
    `</section>` +
    `<div class="crun-duo" data-key="duo">${left}${right}</div>` +
    `<section class="crun-bags" data-key="bags">${eyebrow(ct.dispatch.check)}${bags}</section>` +
    renderReservation(view)
  );
}

/* ── Agora · em rota ─────────────────────────────────────────────────────── */

/**
 * A IDENTIDADE DO CARTAO para o redesenho localizado (`patch.ts`): a entrega E
 * a tentativa. A mesma entrega numa tentativa nova e outro cartao — nada do
 * anterior (rascunho, campo, foco) passa para ele. Id do servidor que nao
 * cabe no alfabeto fica sem chave, e o cartao vale pela posicao.
 */
const SAFE_ATTR = /^[A-Za-z0-9_:.-]+$/;

function stopKey(stop: CourierStop, prefix = "s"): string {
  return SAFE_ATTR.test(stop.deliveryId)
    ? ` data-key="${prefix}:${stop.deliveryId}:${stop.attempt?.no ?? ""}"`
    : "";
}

/** A linha de pagamento com o ponto colorido. */
function payLine(stop: CourierStop): string {
  const pay = payView(stop);
  return `<p class="crun-payline" data-tone="${pay.tone}"><i aria-hidden="true"></i><span>${esc(pay.label)}</span></p>`;
}

function openIncidents(stop: CourierStop): readonly CourierIncident[] {
  return (stop.incidents ?? []).filter(
    (entry) => entry.resolution !== "ADDRESS_CORRECTED" || entry.instruction,
  );
}

/**
 * A PARADA DA VEZ, ABERTA (desenho v2): a etiqueta (a caminho / no local), o
 * destino como titulo, "Ver detalhes", Navegar · Ligar · Copiar e o que
 * cobrar. O toque principal ("Cheguei no local", "Concluir entrega") mora no
 * botao preso embaixo — um so, sempre o proximo passo.
 */
function renderActiveStop(
  stop: CourierStop,
  state: StopState,
  position: number,
  app: AppState,
  options: FormatOptions,
): string {
  const address = splitAddress(stop.address);
  const arrived = state === "arrived";
  const arrivedTime = arrived ? formatTime(stop.arrivedAt, options) : "";
  const stateText = arrived ? ct.route.atDoor(arrivedTime) : ct.route.onTheWay;
  const detail = [address.detail, stop.neighborhood]
    .filter(Boolean)
    .join(" · ");
  const fixed = stop.incidents?.some(
    (entry) => entry.resolution === "ADDRESS_CORRECTED",
  );
  return (
    `<article class="crun-stop" data-state="${state}" data-stop="${esc(stop.deliveryId)}" tabindex="-1" aria-label="${esc(ct.stop.ariaOpen(position, stateText))}"${stopKey(stop)}>` +
    `<button type="button" class="crun-stop__open" data-action="open-stop" data-id="${esc(stop.deliveryId)}">` +
    `<span class="crun-stop__top">${tag(arrived ? "ok" : "accent", stateText)}<span class="crun-stop__seq">${esc(ct.route.stop(position, stop.code))}</span></span>` +
    `<span class="crun-stop__addr">${esc(address.street)}</span>` +
    (detail ? `<span class="crun-stop__hood">${esc(detail)}</span>` : "") +
    `<span class="crun-stop__who">${esc(stop.customerName)}</span>` +
    (fixed
      ? `<span class="crun-stop__fixed">✓ ${ct.inc.done.ADDRESS_CORRECTED}</span>`
      : "") +
    `<span class="crun-stop__more">${ct.route.details} <span aria-hidden="true">›</span></span>` +
    `</button>` +
    renderStopActions(stop, app) +
    payLine(stop) +
    (arrived && stop.canDeliver
      ? `<p class="crun-stop__hint">${esc(ct.route.doorHint(stop.requiresCode, dueOf(stop) !== null))}</p>`
      : "") +
    renderIncidents(app, openIncidents(stop), options) +
    (app.screen ? "" : renderUnsettled(app, stop.deliveryId)) +
    (app.screen ? "" : cardError(app, null, stop.deliveryId)) +
    `</article>`
  );
}

/**
 * UMA PARADA COMPACTA (desenho v2): o numero (ou ✓ / !), o endereco e uma
 * meta. A relatada fica esmaecida e diz que espera a baixa da loja; depois da
 * baixa, a regra de PII manda esconder o endereco — so codigo e bairro.
 */
function renderRow(
  stop: CourierStop,
  state: StopState,
  position: number,
  app: AppState,
  options: FormatOptions,
): string {
  const pay = payView(stop);
  const address = splitAddress(stop.address).street;
  const incident = (stop.incidents ?? []).find((entry) => !entry.resolution);
  let dot = String(position);
  let tone = "next";
  let meta = [stop.neighborhood, pay.short].filter(Boolean).join(" · ");
  let title = address;
  if (state === "reported") {
    dot = "✓";
    tone = "done";
    const when = formatTime(
      stop.courierReportedDeliveredAt ?? stop.deliveredAt,
      options,
    );
    meta = `${ct.route.delivered(stop.code, when)} · ${stop.settled ? ct.route.settled : ct.route.awaiting}`;
    if (stop.settled) title = stop.neighborhood ?? stop.code;
  } else if (state === "closed") {
    dot = "–";
    tone = "closed";
    title = stop.code;
    meta = [stop.neighborhood, ct.route.closed].filter(Boolean).join(" · ");
  } else if (state === "returning") {
    dot = "!";
    tone = "warn";
    meta = ct.route.returning;
  } else if (incident) {
    dot = "!";
    tone = "warn";
    meta = ct.route.incident(
      ct.inc.kinds[incident.kind] ?? incident.kind,
      ct.inc.stage[incident.stage] ?? incident.stage,
    );
  }
  const label = ct.route.ariaRow(
    position,
    title,
    state === "reported"
      ? ct.stop.reported(
          formatTime(
            stop.courierReportedDeliveredAt ?? stop.deliveredAt,
            options,
          ),
        )
      : state === "closed"
        ? ct.stop.closed
        : state === "returning"
          ? ct.stop.returning
          : ct.stop.next,
  );
  return (
    `<button type="button" class="crun-stop crun-row" data-state="${state}" data-tone="${tone}" data-stop="${esc(stop.deliveryId)}" data-action="open-stop" data-id="${esc(stop.deliveryId)}" aria-label="${esc(label)}"${stopKey(stop)}>` +
    `<span class="crun-row__dot" aria-hidden="true">${dot}</span>` +
    `<span class="crun-row__body"><b>${esc(title)}</b><span>${esc(meta)}</span></span>` +
    `<i class="crun-chev" aria-hidden="true"></i>` +
    `</button>` +
    (state === "reported" ? renderUnsettled(app, stop.deliveryId) : "")
  );
}

/**
 * A ROTA ATUALIZADA PELA LOJA E AS PARADAS TIRADAS (Entregas V3 5.7), numa
 * regiao propria por corrida e revisao (`data-key`): o aviso entra com a
 * atencao do desenho (pulsa tres vezes) e "Entendi" nunca e condicao para
 * agir. A parada tirada diz para nao ir ate la; nada de cliente — so codigo.
 */
function renderPlan(view: CourierRunView, options: FormatOptions): string {
  const plan = view.planUpdate;
  const removed = view.run.removedStops ?? [];
  if (!plan && !removed.length) return "";
  return (
    `<section class="crun-plan" data-key="plan:${plan ? esc(`${plan.runId}:${plan.revision}`) : ""}">` +
    `<i class="crun-plan__dot" aria-hidden="true"></i><div class="crun-plan__body">` +
    `<h2>${ct.plan.title}</h2>` +
    (plan
      ? `<p>${esc(ct.plan.changed(formatTime(plan.appliedAt, options)))}</p>`
      : "") +
    removed
      .map(
        (stop) =>
          `<p>${esc(ct.plan.removed(stop.code, stop.goodsOnBoard))}</p>`,
      )
      .join("") +
    `</div>` +
    (plan && !plan.acknowledgedAt
      ? `<button type="button" class="crun-plan__ok" data-action="plan-ack" aria-label="${ct.plan.ack}">${ct.plan.ok}</button>`
      : "") +
    `</section>`
  );
}

/**
 * A PROXIMA SAIDA (Entregas V3 3.4): o que a loja ja atribuiu enquanto ele
 * esta com outra saida na tela. FORA da lista de paradas, sem botao: so
 * codigo, bairro e itens — a sacola a separar.
 */
function renderReservation(view: CourierRunView): string {
  const stops = view.reservation?.stops ?? [];
  if (!stops.length) return "";
  return (
    `<section class="crun-rsv" data-key="rsv">${eyebrow(ct.route.reservation)}<ul>` +
    stops
      .map(
        (stop) =>
          `<li${SAFE_ATTR.test(stop.deliveryId) ? ` data-key="r:${stop.deliveryId}"` : ""}><b>${esc(stop.code)}${stop.neighborhood ? ` · ${esc(stop.neighborhood)}` : ""}</b><small>${esc(itemsText(stop))}</small></li>`,
      )
      .join("") +
    `</ul></section>`
  );
}

/**
 * "NAO CONSIGO SEGUIR A ROTA" (4.7, `COURIER_UNABLE`): a saida rara, depois da
 * lista, discreta — abre a mesma folha de "Tive um problema", para a corrida.
 */
function renderRunReport(
  state: AppState,
  view: CourierRunView,
  _options: FormatOptions,
): string {
  return view.canReport &&
    view.run.id &&
    view.run.stops.some((stop) => stop.status !== "CANCELLED") &&
    !view.run.returnedAt
    ? `<div class="crun-run-report" data-key="rr">` +
        `<button type="button" class="crun-link" data-action="incident-open" data-id="run">${ct.route.runProblem}</button>` +
        (state.sheet ? "" : renderUnsettled(state, "run")) +
        `</div>`
    : "";
}

function renderRoute(
  app: AppState,
  view: CourierRunView,
  options: FormatOptions,
): string {
  const stops = view.run.stops;
  const states = stopStates(stops);
  const shown = stops
    .map((stop, index) => ({ stop, index, state: states[index] ?? "next" }))
    .filter(({ stop }) => stop.status !== "CANCELLED" || isReported(stop));
  const liveCount = shown.length;
  const done = shown.filter(({ state }) => state === "reported").length;
  const out = formatTime(
    view.run.dispatchedAt ?? stops[0]?.dispatchedAt ?? null,
    options,
  );
  const bars = shown
    .map(({ stop, state }) => {
      const incident = (stop.incidents ?? []).some(
        (entry) => !entry.resolution,
      );
      const tone =
        state === "reported"
          ? "done"
          : state === "returning" || incident
            ? "warn"
            : state === "active" || state === "arrived"
              ? "now"
              : "next";
      return `<i data-tone="${tone}"></i>`;
    })
    .join("");
  const list = stops
    .map((stop, index) => {
      const state = states[index] ?? "next";
      return state === "active" || state === "arrived"
        ? renderActiveStop(stop, state, index + 1, app, options)
        : renderRow(stop, state, index + 1, app, options);
    })
    .join("");
  const due = formatTime(view.run.returnDueAt, options);
  const state = app;
  return (
    renderPlan(view, options) +
    `<section class="crun-route" data-key="route-head">` +
    `<div class="crun-route__head"><b>${esc(ct.route.head(out, liveCount))}</b><span>${esc(ct.route.done(done, liveCount))}</span></div>` +
    `<div class="crun-route__bars" role="progressbar" aria-label="Entregas relatadas na rota" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${liveCount}">${bars}</div>` +
    // A ocorrencia da corrida (4.7) e a loja falando: no topo da rota. O
    // gatilho "Não consigo seguir a rota" fica depois das paradas.
    renderIncidents(app, view.run.incidents, options) +
    `</section>` +
    `<div class="crun-stops">${list}` +
    `<div class="crun-home-row"><span class="crun-home-row__ic" aria-hidden="true">⌂</span>` +
    `<span class="crun-home-row__txt"><b>${ct.route.backHome}</b><span>${esc(ct.route.backSub(view.branch.address ?? view.branch.name, due))}</span></span></div>` +
    `</div>` +
    renderRunReport(state, view, options) +
    renderReservation(view)
  );
}

/* ── Agora · retorno e espera da loja ────────────────────────────────────── */

/** A comida que volta com ele (4.5, INC03), pelo servidor. So codigo. */
function renderGoods(view: CourierRunView): string {
  const goods = view.run.goodsToReturn ?? [];
  return goods.length
    ? `<section class="crun-goods" data-key="goods">${eyebrow(ct.ret2.goods)}<ul>${goods
        .map(
          (entry) =>
            `<li><i aria-hidden="true">!</i><span>${esc(`${entry.code ?? ""} · ${ct.back.why[entry.reason] ?? entry.reason}`)}</span></li>`,
        )
        .join("")}</ul></section>`
    : "";
}

/** O resumo da saida: uma linha por parada (✓ entregue, ! ocorrencia). */
function renderSummary(view: CourierRunView, options: FormatOptions): string {
  const rows = view.run.stops
    .filter((stop) => stop.status !== "CANCELLED" || isReported(stop))
    .map((stop) => {
      const reported = isReported(stop);
      const incident = (stop.incidents ?? [])[0];
      const resolved =
        incident?.resolution && ct.inc.done[incident.resolution]
          ? ` · ${ct.inc.done[incident.resolution]}`
          : "";
      const when = formatTime(
        stop.courierReportedDeliveredAt ?? stop.deliveredAt,
        options,
      );
      const title = stop.settled
        ? (stop.neighborhood ?? stop.code)
        : splitAddress(stop.address).street;
      const meta = reported
        ? ct.route.delivered(stop.code, when)
        : stop.returningGoods
          ? `${stop.code} · ${ct.route.returning}${resolved}`
          : incident
            ? `${ct.detail.incident}: ${ct.inc.kinds[incident.kind] ?? incident.kind}${resolved}`
            : stop.code;
      return (
        `<button type="button" class="crun-sum__row" data-action="open-stop" data-id="${esc(stop.deliveryId)}" data-tone="${reported ? "done" : "warn"}">` +
        `<span class="crun-row__dot" aria-hidden="true">${reported ? "✓" : "!"}</span>` +
        `<span class="crun-row__body"><b>${esc(title)}</b><span>${esc(meta)}</span></span></button>`
      );
    })
    .join("");
  return rows
    ? `<section class="crun-sum" data-key="sum">${eyebrow(ct.ret2.summary)}${rows}</section>`
    : "";
}

/**
 * A VOLTA (desenho v2): "Volte para a loja", o endereco dela, a previsao — e,
 * atrasado, a hora de agora com "a loja já sabe" (o servidor declarou o
 * atraso). O "Voltei para a loja" e o botao preso embaixo.
 */
function renderReturnPhase(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
  options: FormatOptions,
): string {
  const run = view.run;
  const due = formatTime(run.returnDueAt, options);
  const late = run.returnLate;
  const serverMs = serverNowMs(view, state.receivedAt, env.nowPerf);
  const now = Number.isFinite(serverMs)
    ? formatTime(new Date(serverMs).toISOString(), options)
    : "";
  const place = {
    lat: view.branch.lat ?? null,
    lng: view.branch.lng ?? null,
    address: view.branch.address,
  };
  const nav = navControl(
    place,
    "branch",
    state,
    "crun-btn crun-btn--wide",
    `<span>${ct.ret2.navigate}</span>`,
  );
  const eta = due
    ? `<div class="crun-ret__eta" data-late="${late}">` +
      `<span class="crun-ret__when"><span>${esc(late ? ct.ret2.due(due) : ct.ret2.dueOnTime(due))}</span>` +
      `<b>${esc(late ? ct.ret2.late(lateMinutes(view, serverMs)) : ct.ret2.onTime)}</b></span>` +
      `<span class="crun-ret__clock">${esc(late && now ? now : due)}</span></div>`
    : "";
  // De onde a previsao saiu (V3-RUN05): a ultima entrega de FATO, nao a
  // ultima parada da lista.
  const legend = !late ? returnLegend(view) : null;
  return (
    `<section class="crun-ret" data-state="${late ? "late" : "return"}" tabindex="-1" data-key="ret">` +
    tag("warn", ct.ret2.tag) +
    `<div class="crun-ret__head"><h2>${ct.ret2.title}</h2><p>${esc(view.branch.address || view.branch.name)}</p></div>` +
    eta +
    (legend
      ? `<p class="crun-ret__legend">${esc(ct.ret.legend(legend.minutes, legend.neighborhood))}</p>`
      : "") +
    nav +
    `</section>` +
    renderGoods(view) +
    renderSummary(view, options) +
    renderUnsettled(state, null) +
    cardError(state, "return", null) +
    renderReservation(view)
  );
}

/**
 * ESPERANDO A LOJA (desenho v2): ele avisou que voltou; quem confirma e a loja.
 * O resumo do acerto vem do RECIBO do servidor — o dinheiro esperado ja
 * calculado la, nunca somado aqui —, com a frase de indisponivel quando ele
 * nao chegou.
 */
function renderWaiting(
  state: AppState,
  view: CourierRunView,
  options: FormatOptions,
): string {
  const stops = view.run.stops.filter(
    (stop) => stop.status !== "CANCELLED" || isReported(stop),
  );
  const done = stops.filter(isReported).length;
  const receipt =
    state.receipt && state.receipt.runId === view.run.id
      ? state.receipt.data
      : undefined;
  const cash =
    receipt === undefined
      ? "…"
      : receipt === null
        ? "—"
        : receipt.expectedCashCents === null
          ? ct.ret2.waitCashUnknown
          : formatMoney(receipt.expectedCashCents);
  const cards = receipt
    ? receipt.electronic.filter(
        (entry) =>
          entry.method === "CREDIT_MACHINE" || entry.method === "DEBIT_MACHINE",
      ).length
    : stops.filter((stop) => payKind(stop) === "card").length;
  const earn = earnOf(receipt);
  const row = (label: string, value: string, tone = "") =>
    `<p><span>${label}</span><b${tone ? ` data-tone="${tone}"` : ""}>${esc(value)}</b></p>`;
  const reported = formatTime(view.run.courierReportedReturnAt, options);
  return (
    `<section class="crun-ret crun-wait" data-state="reported" tabindex="-1" data-key="wait">` +
    `<i class="crun-wait__spin" aria-hidden="true"></i>` +
    `<h2>${ct.ret2.waitTitle}</h2>` +
    `<p>${ct.ret2.waitBody}</p>` +
    (reported
      ? `<p class="crun-fine">${esc(ct.ret.reportedAt(reported))}</p>`
      : "") +
    `</section>` +
    `<section class="crun-ledger" data-key="ledger">` +
    row(ct.ret2.waitDeliveries, ct.ret2.of(done, stops.length)) +
    row(ct.ret2.waitCash, cash, "cash") +
    (cards > 0 ? row(ct.ret2.waitCard, ct.ret2.waitCardVias(cards)) : "") +
    (earn !== null ? row(ct.ret2.waitEarn, formatMoney(earn)) : "") +
    `</section>` +
    renderGoods(view) +
    (receipt === null
      ? renderCustody(null)
      : receipt
        ? `<details class="crun-fold" data-detail="custody"><summary>${ct.ret2.receipt}</summary><div class="crun-fold__body">${renderCustody(receipt)}</div></details>`
        : "") +
    renderReservation(view)
  );
}

/**
 * O ACERTO PENDENTE (Entregas V3 4.5/4.7): a corrida ja foi recolhida e a loja
 * ainda nao fechou o dinheiro. Com o que cada conta deve COMO O SERVIDOR DIZ —
 * nenhuma soma, e nenhuma palavra de "pago" ou "encerrada".
 */
function renderSettlement(state: AppState, view: CourierRunView): string {
  const settlement = view.run.settlement;
  return settlement
    ? `<section class="crun-stl" data-key="stl"><h2>${ct.back.pending}</h2>` +
        (settlement.reason === "CASH_REGISTER_CLOSED"
          ? `<p>${ct.back.closed}</p>`
          : "") +
        `<ul>${settlement.pending
          .map(
            (entry) =>
              `<li>${esc(
                [
                  entry.code,
                  ct.inc.kinds[entry.kind] ?? entry.kind,
                  entry.openCents === null
                    ? ""
                    : ct.back.open(formatMoney(entry.openCents)),
                ]
                  .filter(Boolean)
                  .join(" · "),
              )}</li>`,
          )
          .join("")}</ul>${
          state.receipt?.runId === settlement.runId
            ? renderCustody(state.receipt.data)
            : ""
        }</section>`
    : "";
}

/** O estado do dinheiro da corrida, pelo servidor — pendente nunca e "encerrada". */
const moneyState = (financial: string) =>
  financial.startsWith("PENDING")
    ? ct.fin.pending
    : (ct.fin.state[financial] ?? financial);

/**
 * O DINHEIRO DA LOJA NESTA CORRIDA (Entregas V3 6.6, FIN06) — a custodia do
 * recibo do servidor, VERBATIM. "Esperado" nulo vira frase, nunca numero.
 */
function renderCustody(receipt: CourierReceipt | null | undefined): string {
  if (receipt === undefined) return "";
  if (receipt === null) return `<p class="crun-fine">${ct.fin.failed}</p>`;
  const row = (label: string, cents: number | null) =>
    cents === null
      ? ""
      : `<dt>${label}</dt><dd>${esc(formatMoney(cents))}</dd>`;
  const lines = [
    ...receipt.electronic.map((entry) => [
      entry.stopCode,
      ct.declare.method(entry.method),
      formatMoney(entry.cents),
    ]),
    ...receipt.notReceived.map((entry) => [
      entry.stopCode,
      ct.fin.missing,
      formatMoney(entry.remainingCents),
    ]),
  ];
  return (
    `<div class="crun-cst" data-section="custody"><p class="crun-eyebrow">${esc(ct.fin.title(receipt.code))}</p><dl>` +
    row(ct.fin.expected, receipt.expectedCashCents) +
    row(ct.fin.sales, receipt.cashSalesCents) +
    row(ct.fin.fund, receipt.changeFundCents) +
    row(ct.fin.counted, receipt.countedCashCents) +
    row(ct.fin.diff, receipt.differenceCents) +
    `</dl>` +
    (receipt.expectedCashCents === null
      ? `<p>${esc(ct.fin.unknown(receipt.unknown))}</p>`
      : "") +
    (lines.length
      ? `<ul>${lines.map((line) => `<li>${esc(line.join(" · "))}</li>`).join("")}</ul>`
      : "") +
    `<p class="crun-fine">${esc(moneyState(receipt.financial))}</p></div>`
  );
}

/**
 * O GANHO DELE NESTA CORRIDA (6.7, FIN07) — bloco IRMAO da custodia, nunca
 * somado a ela. So com o valor que o servidor calculou, e nunca "pago".
 */
function renderEarnings(receipt: CourierReceipt | null | undefined): string {
  if (!receipt) return "";
  const cents = earnOf(receipt);
  return (
    `<div class="crun-earn" data-section="earnings"><p class="crun-eyebrow">${ct.fin.earn}</p>` +
    (cents === null
      ? ""
      : `<p class="crun-earn__value">${esc(formatMoney(cents))}</p>`) +
    `<p class="crun-fine">${esc(ct.fin.earned[receipt.earn.state] ?? receipt.earn.state)}</p></div>`
  );
}

/* ── O detalhe da entrega (tela empurrada) ───────────────────────────────── */

function journeyButton(id: string): string {
  return `<button class="crun-link crun-link--row" type="button" data-action="journey" data-id="${esc(id)}"><span>${ct.detail.journey}</span><span aria-hidden="true">›</span></button>`;
}

/** O bloco "o que receber" do detalhe, colorido pelo tipo da porta. */
function renderPayBlock(stop: CourierStop): string {
  const pay = payView(stop);
  const kind = payKind(stop);
  const lines: [string, string][] = [];
  let detail: string = ct.pay2.nothingDetail;
  if (pay.due !== null) {
    if (kind === "cash") {
      lines.push([ct.pay2.charge, formatMoney(pay.due)]);
      if (pay.note !== null) {
        lines.push([ct.pay2.paysWith, formatMoney(pay.note)]);
        lines.push([ct.pay2.change, formatMoney(pay.note - pay.due)]);
        detail = ct.pay2.cashDetail(
          formatMoney(pay.note),
          formatMoney(pay.note - pay.due),
        );
      } else detail = ct.pay2.cashDetailExact(formatMoney(pay.due));
    } else if (kind === "card") {
      lines.push([ct.pay2.chargeCard, formatMoney(pay.due)]);
      detail = ct.pay2.cardDetail;
    } else {
      lines.push([ct.pay2.total, formatMoney(pay.due)]);
      detail = ct.pay2.otherDetail(formatMoney(pay.due));
    }
  }
  const told = stop.payment?.declaration;
  return (
    `<div class="crun-payblock" data-tone="${pay.tone}">` +
    `<b class="crun-payblock__label">${esc(pay.label)}</b>` +
    lines
      .map(
        ([key, value]) =>
          `<p class="crun-payblock__line"><span>${esc(key)}</span><b>${esc(value)}</b></p>`,
      )
      .join("") +
    `<p class="crun-payblock__detail">${esc(told ? ct.pay.told(toldText(told)) : detail)}</p>` +
    `</div>`
  );
}

/** "Ao concluir, você informa: recebeu R$ 84,90 em dinheiro." */
function commitText(label: string, action: "deliver" | "payment"): string {
  if (label === ct.pay.done)
    return "Ao concluir, você confirma a entrega deste pedido.";
  return `Ao ${action === "payment" ? "corrigir" : "concluir"}, você informa: ${label
    .replace(/^Concluir\s*(?:·\s*)?/, "")
    .replace(/^recebi /, "recebeu ")
    .replace(/^sem receber$/, "não recebeu o pagamento")
    .replace(/^forma não informada$/, "não sabe a forma de pagamento")}.`;
}

/** "Pagou de outro jeito?" — as excecoes da porta v2 (4.3), recolhidas. */
function renderPayModes(
  stop: CourierStop,
  app: AppState,
  locked: boolean,
): string {
  const due = doorDue(stop);
  if (due === null) return "";
  const draft =
    app.declarationDraft?.stopId === stop.deliveryId
      ? app.declarationDraft
      : null;
  const mode = draft?.mode ?? null;
  const allowed = stop.payment?.allowedMethods ?? [];
  const method = payChoice(stop, draft).method ?? draft?.method ?? null;
  const typed = parseTendered(draft?.amount ?? "");
  const cents =
    typed.kind === "cents" && typed.cents < due ? typed.cents : null;
  const id = esc(stop.deliveryId);
  const field = (kind: string, value: string, label: string) =>
    `<label class="crun-field"><span>${esc(label)}</span>` +
    `<input class="crun-field__input" type="text" inputmode="decimal" autocomplete="off" ` +
    `data-action="${kind}" data-id="${id}" value="${esc(value)}"${locked ? " disabled" : ""}/></label>`;
  return (
    chips(
      "pay",
      stop.deliveryId,
      "mode",
      Object.keys(ct.pay.modes),
      (value) => ct.pay.modes[value] ?? value,
      mode,
      locked,
      true,
    ) +
    (mode === "split" || mode === "partial"
      ? field("pay-amount", draft?.amount ?? "", ct.pay.value)
      : "") +
    (mode === "split"
      ? chips(
          "pay",
          stop.deliveryId,
          "method2",
          allowed.filter((option) => option !== method),
          ct.declare.method,
          draft?.method2,
          locked,
        ) +
        (cents === null
          ? ""
          : `<p class="crun-hint">${formatMoney(cents)} + ${formatMoney(due - cents)} = ${formatMoney(due)} ✓</p>`)
      : "") +
    (mode === "partial" && cents !== null
      ? `<p class="crun-hint">${ct.pay.left(formatMoney(due - cents))}</p>`
      : "") +
    (mode === "partial" || mode === "none"
      ? chips(
          "pay",
          stop.deliveryId,
          "reason",
          PAY_REASONS,
          (value) => ct.pay.reasons[value] ?? value,
          draft?.reason,
          locked,
        )
      : "") +
    (mode === "none" ? `<p class="crun-hint">${ct.pay.noneHint}</p>` : "")
  );
}

/**
 * A CORRECAO DO PAGAMENTO JA INFORMADO (4.3/D2, tela no 4.7): o mesmo
 * seletor da porta, com o botao "Corrigir pagamento" — outro comando, mesma
 * base. So enquanto a loja nao recolheu.
 */
function renderCorrection(stop: CourierStop, app: AppState): string {
  const told = stop.payment?.declaration;
  if (
    stop.settled ||
    !told ||
    !app.view?.doorV2 ||
    !told.correctable ||
    doorDue(stop) === null
  )
    return "";
  const id = esc(stop.deliveryId);
  const locked = blocked(app, "payment", stop.deliveryId);
  const busy = sending(app, "payment", stop.deliveryId);
  const draft =
    app.declarationDraft?.stopId === stop.deliveryId
      ? app.declarationDraft
      : null;
  const choice = payChoice(stop, draft);
  const allowed = stop.payment?.allowedMethods ?? [];
  const failure =
    app.declarationError?.stopId === stop.deliveryId
      ? app.declarationError.text
      : "";
  return (
    `<details class="crun-fold" data-detail="fix:${id}"><summary>${ct.pay.fix}</summary>` +
    `<div class="crun-fold__body">` +
    chips(
      "pay",
      stop.deliveryId,
      "method",
      allowed,
      ct.declare.method,
      draft?.method,
      locked,
      true,
    ) +
    renderPayModes(stop, app, locked) +
    `<p class="crun-commit">${esc(choice.wait ? choice.label : commitText(choice.label, "payment"))}</p>` +
    `<p class="crun-hint">Esta correção atualiza o relato; não faz estorno.</p>` +
    `<button type="button" class="crun-btn crun-btn--primary" data-action="payment" data-id="${id}"` +
    `${locked || choice.wait ? " disabled" : ""}${busy ? ' aria-busy="true"' : ""}>${busy ? `${spinner()}<span>${ct.status.sending}</span>` : ct.pay.fix}</button>` +
    `<p class="crun-declare__err" role="alert">${esc(failure)}</p>` +
    renderUnsettled(app, stop.deliveryId) +
    cardError(app, null, stop.deliveryId) +
    `</div></details>`
  );
}

function renderStopDetail(
  app: AppState,
  view: CourierRunView,
  stop: CourierStop,
  position: number,
  options: FormatOptions,
): string {
  const states = stopStates(view.run.stops);
  const state = states[position - 1] ?? "next";
  const active = activeStop(view);
  const isActive = active?.stop.deliveryId === stop.deliveryId;
  const reported = state === "reported";
  const incident = (stop.incidents ?? []).find((entry) => !entry.resolution);
  const settled = stop.settled;
  const address = splitAddress(stop.address);
  const tagText = reported
    ? ct.detail.tagDone
    : incident
      ? ct.detail.tagIncident
      : state === "arrived"
        ? ct.detail.tagArrived
        : state === "closed"
          ? ct.detail.tagClosed
          : isActive
            ? ct.route.onTheWay
            : ct.detail.tagNext;
  const tone = reported
    ? "ok"
    : incident
      ? "warn"
      : state === "closed"
        ? "neutral"
        : "accent";
  const when = formatTime(
    stop.courierReportedDeliveredAt ?? stop.deliveredAt,
    options,
  );
  const tel = settled ? null : telHref(stop.phone);
  const place = stopPlace(stop);
  const open = !settled && state !== "closed";
  const mapNav = open
    ? navControl(
        place,
        stop.deliveryId,
        app,
        "crun-map__open",
        `<span>${ct.detail.mapOpen}</span>`,
      )
    : "";
  const runOut = view.run.dispatchedAt ?? stop.dispatchedAt ?? null;
  const moments: [string, string | null, boolean][] = [
    [ct.detail.left, runOut, false],
    [ct.detail.arrived, stop.arrivedAt, false],
    incident && !reported
      ? [ct.detail.incident, null, true]
      : [
          ct.detail.delivered,
          stop.courierReportedDeliveredAt ?? stop.deliveredAt,
          false,
        ],
  ];
  const before =
    active && !isActive && !reported && state !== "closed"
      ? splitAddress(active.stop.address).street
      : null;
  return (
    `<section class="crun-detail" data-stop="${esc(stop.deliveryId)}" tabindex="-1"${stopKey(stop, "detail")}>` +
    `<div class="crun-map"><span class="crun-map__label">${esc(ct.detail.mapLabel(open ? (stop.neighborhood ?? "") : ""))}</span>` +
    `<span class="crun-map__chip">${esc(stop.code)}</span>${mapNav}</div>` +
    `<div class="crun-detail__head">` +
    `<p class="crun-detail__tags">${tag(tone, tagText)}<span>${esc(stop.code)}</span></p>` +
    (settled
      ? `<h2 class="crun-detail__addr">${esc(stop.neighborhood ?? stop.code)}</h2>`
      : `<h2 class="crun-detail__addr">${esc(address.street)}</h2>` +
        `<p class="crun-detail__hood">${esc([address.detail, stop.neighborhood].filter(Boolean).join(" · "))}</p>`) +
    `</div>` +
    (reported
      ? `<div class="crun-done" data-tone="ok"><b>${esc(ct.detail.doneTitle(when))}</b><span>${settled ? ct.detail.settledSub : ct.detail.doneSub}</span></div>`
      : "") +
    // A ocorrencia aberta e o acompanhamento dela: a etapa que o servidor
    // escolheu, a instrucao da loja e o "Entendi" — no lugar da caixa fixa do
    // prototipo, que so repetiria "a loja foi avisada".
    renderIncidents(app, openIncidents(stop), options) +
    (open
      ? `<div class="crun-duo crun-duo--acts">` +
        navControl(
          place,
          stop.deliveryId,
          app,
          "crun-btn crun-btn--tile",
          `${PIN}<span>${ct.route.navigate}</span>`,
        ) +
        `<button type="button" class="crun-btn crun-btn--tile" data-action="copy-address" data-id="${esc(stop.deliveryId)}">${ct.detail.copyAddress}</button>` +
        `</div>`
      : "") +
    (tel
      ? `<div class="crun-contact"><span class="crun-contact__mark" aria-hidden="true">${esc(initials(stop.customerName) || "·")}</span>` +
        `<span class="crun-contact__who"><b>${esc(stop.customerName)}</b><span>${esc(stop.phone ?? "")}</span></span>` +
        `<a class="crun-contact__call" href="${esc(tel)}" data-action="call" data-id="${esc(stop.deliveryId)}" aria-label="${esc(ct.stop.callTo(stop.customerName))}">${ct.route.call}</a></div>`
      : "") +
    (stop.note && !settled
      ? `<div class="crun-note"><p class="crun-eyebrow">${ct.detail.note}</p><p>“${esc(stop.note)}”</p></div>`
      : "") +
    renderPayBlock(stop) +
    (stop.items.length
      ? `<div class="crun-items"><p class="crun-eyebrow">${esc(ct.detail.order(itemsCount(stop)))}</p><ul>${stop.items
          .map(
            (item) =>
              `<li><b>${item.quantity}×</b><span>${esc(item.name)}</span></li>`,
          )
          .join("")}</ul></div>`
      : "") +
    renderCorrection(stop, app) +
    `<div class="crun-timeline"><p class="crun-eyebrow">${ct.detail.timeline}</p><ol>` +
    moments
      .map(([label, at, warn]) => {
        const time = warn ? ct.detail.now : formatTime(at, options) || "—";
        const reached = warn || Boolean(at);
        return `<li data-reached="${reached}"${warn ? ' data-tone="warn"' : ""}><i aria-hidden="true"></i><span>${esc(label)}</span><time>${esc(time)}</time></li>`;
      })
      .join("") +
    `</ol></div>` +
    (before
      ? `<p class="crun-detail__later">${esc(ct.detail.later(position, before))}</p>`
      : "") +
    (isActive && view.canReport
      ? `<button type="button" class="crun-link crun-link--center" data-action="incident-open" data-id="${esc(stop.deliveryId)}">${ct.detail.problem}</button>`
      : "") +
    (isActive
      ? renderUnsettled(app, stop.deliveryId) +
        cardError(app, null, stop.deliveryId)
      : "") +
    journeyButton(stop.deliveryId) +
    `</section>`
  );
}

/* ── A porta, passo a passo (tela empurrada) ─────────────────────────────── */

/**
 * O CODIGO DA PORTA, passo 1. Sem desfecho do "Conferir", o campo mostra o que
 * FOI enviado e nao aceita dedo. Travado (as tentativas acabaram), o telefone
 * da loja mora aqui dentro — e a saida da trava. IDS FIXOS: so a parada da
 * vez desenha este bloco, e um id derivado do `deliveryId` seria texto do
 * SERVIDOR num seletor.
 */
function renderCodeStep(stop: CourierStop, app: AppState): string {
  const sent = sentBody(app, "code", stop.deliveryId);
  const draft =
    sent?.code ??
    (app.codeDraft?.stopId === stop.deliveryId ? app.codeDraft.value : "");
  const failure =
    app.codeError?.stopId === stop.deliveryId ? app.codeError : null;
  const locked = failure?.locked === true;
  const call = callStore(app, " crun-btn--primary crun-btn--wide");
  const callBranch = !locked
    ? ""
    : call || `<p class="crun-fine">${ct.code.lockedNoPhone}</p>`;
  const shake = failure && !locked ? (app.shake % 2 ? "a" : "b") : "";
  return (
    `<form class="crun-code" data-code data-id="${esc(stop.deliveryId)}" data-key="code:${esc(stop.deliveryId)}:${stop.attempt?.no ?? ""}" novalidate>` +
    `<input class="crun-code__field" id="crun-code-input" type="text" inputmode="numeric" maxlength="${CODE_FIELD_MAXLENGTH}" ` +
    `autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="000000" ` +
    `enterkeyhint="done" data-action="code" data-id="${esc(stop.deliveryId)}" ` +
    `value="${esc(draft)}" aria-label="${ct.code.label}"${failure ? ' aria-invalid="true"' : ""}` +
    `${shake ? ` data-shake="${shake}"` : ""} ` +
    `aria-describedby="crun-code-dica crun-code-erro"${locked || sent ? " disabled" : ""}/>` +
    `<p class="crun-code__err" id="crun-code-erro" role="alert">${failure ? esc(failure.text) : ""}</p>` +
    `<p class="crun-code__hint" id="crun-code-dica">${ct.code.hint}</p>` +
    callBranch +
    `</form>`
  );
}

type Line = Readonly<{
  key: string;
  value: string;
  tone: string;
  big: boolean;
}>;

/**
 * O PAGAMENTO NA PORTA, passo 2: o titulo diz o que fazer ("Receba R$ 84,90
 * em dinheiro", "Cobre R$ 129,90 no cartão"), as linhas dizem quanto, e as
 * escolhas que o servidor pede (credito/debito, a forma, a nota) ficam aqui.
 * "Pagou de outro jeito?" abre as excecoes; o "Entreguei" do passo 3 e quem
 * envia — um envio so, com a mesma chave.
 */
function payStep(
  stop: CourierStop,
  app: AppState,
): Readonly<{
  title: string;
  sub: string;
  body: string;
  lines: readonly Line[];
}> {
  const pay = payView(stop);
  const due = pay.due ?? 0;
  const kind = payKind(stop);
  const v2 = app.view?.doorV2 === true;
  const id = stop.deliveryId;
  const locked = blocked(app, "deliver", id);
  const draft =
    app.declarationDraft?.stopId === id ? app.declarationDraft : null;
  const money = formatMoney(due);
  const lines: Line[] = [];
  let title: string = ct.door.otherTitle(money);
  let sub: string = ct.door.otherSub;
  if (kind === "cash") {
    title = ct.door.cashTitle(money);
    if (pay.note !== null) {
      sub = ct.door.cashSub;
      lines.push({
        key: ct.door.paysWith,
        value: formatMoney(pay.note),
        tone: "",
        big: false,
      });
      lines.push({
        key: ct.door.giveChange,
        value: formatMoney(pay.note - due),
        tone: "cash",
        big: true,
      });
    } else {
      sub = ct.door.cashSubExact;
      lines.push({
        key: ct.door.toReceive,
        value: money,
        tone: "cash",
        big: true,
      });
    }
  } else if (kind === "card") {
    title = ct.door.cardTitle(money);
    sub = ct.door.cardSub;
    lines.push({ key: ct.door.onCard, value: money, tone: "card", big: true });
  } else if (kind === "pix") {
    title = ct.door.pixTitle(money);
    sub = ct.door.pixSub;
    lines.push({
      key: ct.door.toReceive,
      value: money,
      tone: "card",
      big: true,
    });
  } else {
    lines.push({
      key: ct.door.toReceive,
      value: money,
      tone: kind === "voucher" ? "card" : "cash",
      big: true,
    });
  }
  let body = "";
  if (v2) {
    const mode = draft?.mode ?? null;
    const allowed = stop.payment?.allowedMethods ?? [];
    const cardChoices =
      kind === "card"
        ? allowed.filter(
            (option) =>
              option === "CREDIT_MACHINE" || option === "DEBIT_MACHINE",
          )
        : [];
    const choice = payChoice(stop, draft);
    if (mode === null && cardChoices.length)
      body +=
        `<p class="crun-door__ask">${ct.door.cardType}</p>` +
        chips(
          "pay",
          id,
          "method",
          cardChoices,
          ct.declare.method,
          draft?.method,
          locked,
          true,
        );
    else if (
      mode === null &&
      kind !== "cash" &&
      kind !== "pix" &&
      !choice.method
    )
      body +=
        `<p class="crun-door__ask">${ct.door.method}</p>` +
        chips(
          "pay",
          id,
          "method",
          allowed,
          ct.declare.method,
          draft?.method,
          locked,
          true,
        );
    if (mode === null && choice.method === "CASH" && pay.note === null)
      body +=
        `<label class="crun-field"><span>${ct.door.tendered}</span><input class="crun-field__input" type="text" inputmode="decimal" autocomplete="off" ` +
        `data-action="declare-tendered" data-id="${esc(id)}" value="${esc(draft?.tendered ?? "")}" placeholder="${esc(formatTenderedInput(due))}"${locked ? " disabled" : ""}/></label>`;
    body +=
      `<details class="crun-fold" data-detail="pay:${esc(id)}"${mode ? " open" : ""}><summary>${ct.door.otherWay}</summary>` +
      `<div class="crun-fold__body">` +
      // A FORMA QUE O CLIENTE DE FATO USOU (4.3): Pix no lugar do dinheiro,
      // debito no lugar do credito — as formas que esta porta aceita, fora as
      // ja oferecidas acima.
      (mode === null
        ? `<p class="crun-door__ask">${ct.door.method}</p>` +
          chips(
            "pay",
            id,
            "method",
            allowed.filter(
              (option) => !(cardChoices as readonly string[]).includes(option),
            ),
            ct.declare.method,
            draft?.method,
            locked,
            true,
          )
        : "") +
      renderPayModes(stop, app, locked) +
      `</div></details>` +
      (choice.wait
        ? ""
        : `<p class="crun-commit">${esc(commitText(choice.label, "deliver"))}</p>`);
  } else {
    // A API anterior (sem porta v2): o seletor curto "Como o cliente pagou",
    // so quando o servidor pede a declaracao (`needsDeclaration`).
    const plan = declarationPlan(stop);
    const sentDecl = sentBody(app, "deliver", id);
    if (plan) {
      const selected =
        plan.choices.length === 0
          ? "CASH"
          : sentDecl
            ? (sentDecl.paymentMethod ?? null)
            : (draft?.method ?? null);
      if (plan.choices.length)
        body +=
          `<p class="crun-door__ask">${ct.declare.title}</p><div class="crun-chips crun-chips--wide" role="group" aria-label="${ct.declare.title}">` +
          plan.choices
            .map(
              (choice) =>
                `<button type="button" class="crun-chip" data-action="declare" data-id="${esc(id)}" data-method="${choice.method}" aria-pressed="${selected === choice.method}"${locked ? " disabled" : ""}>${esc(choice.label)}</button>`,
            )
            .join("") +
          `</div>`;
      if (selected === "CASH") {
        const value = sentDecl
          ? sentDecl.tenderedCents === undefined
            ? ""
            : formatTenderedInput(sentDecl.tenderedCents)
          : (draft?.tendered ??
            (plan.tenderedPrefillCents === null
              ? ""
              : formatTenderedInput(plan.tenderedPrefillCents)));
        body +=
          `<label class="crun-field"><span>${ct.declare.tendered}</span><input class="crun-field__input" type="text" inputmode="decimal" autocomplete="off" ` +
          `data-action="declare-tendered" data-id="${esc(id)}" value="${esc(value)}"${sentDecl ? " disabled" : ""}/></label>` +
          `<p class="crun-hint">${ct.declare.tenderedHint}</p>`;
      }
    }
  }
  const failure =
    app.declarationError?.stopId === id ? app.declarationError.text : "";
  body += `<p class="crun-declare__err" role="alert">${esc(failure)}</p>`;
  return { title, sub, body, lines };
}

/** A forma que a porta mostra: a escolhida (`DEBIT_MACHINE`...), senao a combinada. */
function chosenKind(kind: PayKind, method: string | null | undefined): PayKind {
  if (method === "CASH") return "cash";
  if (method === "CREDIT_MACHINE" || method === "DEBIT_MACHINE") return "card";
  if (method === "PIX_EXTERNAL") return "pix";
  if (method === "VOUCHER") return "voucher";
  return kind;
}

/** O troco de verdade: a nota que ele informou menos o que ficou. */
function changeOf(choice: PayChoice): number | null {
  const parts = choice.payment?.parts;
  const first = Array.isArray(parts)
    ? (parts[0] as Readonly<Record<string, unknown>> | undefined)
    : undefined;
  const note = first?.tenderedCents;
  const amount = first?.amountCents;
  return typeof note === "number" && typeof amount === "number" && note > amount
    ? note - amount
    : null;
}

/** O que ficou feito antes do "Entreguei", em verde. */
function doneList(
  stop: CourierStop,
  app: AppState,
  steps: readonly DoorStep[],
): string[] {
  const out: string[] = [];
  if (steps.includes("code")) out.push(ct.door.codeDone);
  if (!steps.includes("pay")) return out;
  const pay = payView(stop);
  if (pay.due === null) return out;
  const kind = payKind(stop);
  const draft =
    app.declarationDraft?.stopId === stop.deliveryId
      ? app.declarationDraft
      : null;
  if (app.view?.doorV2) {
    const choice = payChoice(stop, draft);
    // A forma que ele ESCOLHEU na porta, nao a combinada no pedido.
    const shown = chosenKind(kind, choice.method);
    if (draft?.mode)
      out.push(
        ct.door.payDone(
          commitText(choice.label, "deliver")
            .replace(/^Ao concluir, você informa: /, "")
            .replace(/\.$/, ""),
        ),
      );
    else if (shown === "card")
      out.push(
        `${ct.door.cardDone(formatMoney(pay.due))}${choice.method ? ` · ${ct.declare.method(choice.method).toLowerCase()}` : ""}`,
      );
    else if (shown === "cash") {
      const change = changeOf(choice);
      out.push(ct.door.cashDone(change === null ? "" : formatMoney(change)));
    } else
      out.push(
        ct.door.payDone(
          choice.method
            ? `${formatMoney(pay.due)} · ${ct.declare.method(choice.method).toLowerCase()}`
            : formatMoney(pay.due),
        ),
      );
    return out;
  }
  // API antiga: vale o que o entregador ESCOLHEU na porta, nao o combinado
  // no pedido — quem pagou em debito um pedido "dinheiro" nao recebeu troco.
  const method = draft?.method ?? null;
  if (method === "CASH" || (method === null && kind === "cash"))
    out.push(
      ct.door.cashDone(
        pay.note !== null ? formatMoney(pay.note - pay.due) : "",
      ),
    );
  else if (
    method === "CREDIT_MACHINE" ||
    method === "DEBIT_MACHINE" ||
    (method === null && kind === "card")
  )
    out.push(
      `${ct.door.cardDone(formatMoney(pay.due))}${method ? ` · ${ct.declare.method(method).toLowerCase()}` : ""}`,
    );
  else
    out.push(
      ct.door.payDone(
        method
          ? `${formatMoney(pay.due)} · ${ct.declare.method(method).toLowerCase()}`
          : formatMoney(pay.due),
      ),
    );
  return out;
}

function doorState(stop: CourierStop, app: AppState) {
  const codeChecked = app.codeOk?.stopId === stop.deliveryId;
  const paid = app.doorPaid?.stopId === stop.deliveryId;
  const steps = doorSteps(stop, codeChecked);
  const step = doorStep(stop, paid);
  return { steps, step, index: Math.max(0, steps.indexOf(step)) };
}

function renderDoor(app: AppState, stop: CourierStop): string {
  const { steps, step, index } = doorState(stop, app);
  const address = splitAddress(stop.address);
  const where = [address.street, address.detail, stop.customerName]
    .filter(Boolean)
    .join(" · ");
  let title = "";
  let sub = "";
  let body = "";
  if (step === "code") {
    title = ct.door.codeTitle;
    sub = ct.door.codeSub;
    body = renderCodeStep(stop, app);
  } else if (step === "pay") {
    const pay = payStep(stop, app);
    title = pay.title;
    sub = pay.sub;
    body =
      `<div class="crun-lines">${pay.lines
        .map(
          (line) =>
            `<p class="crun-lines__row" data-tone="${line.tone}" data-big="${line.big}"><span>${esc(line.key)}</span><b>${esc(line.value)}</b></p>`,
        )
        .join("")}</div>` + pay.body;
  } else {
    title = ct.door.finalTitle(firstName(stop.customerName));
    sub = ct.door.finalSub;
    const done = doneList(stop, app, steps);
    body =
      `<ul class="crun-door__items">${stop.items
        .map(
          (item) =>
            `<li><b>${item.quantity}×</b><span>${esc(item.name)}</span></li>`,
        )
        .join("")}</ul>` +
      (done.length
        ? `<ul class="crun-door__done">${done.map((line) => `<li>✓ ${esc(line)}</li>`).join("")}</ul>`
        : "");
  }
  return (
    `<section class="crun-door" data-stop="${esc(stop.deliveryId)}" tabindex="-1"${stopKey(stop, "door")}>` +
    `<div class="crun-door__top">` +
    `<div class="crun-door__steps" aria-hidden="true">` +
    steps
      .map(
        (name, at) =>
          `<span data-state="${at < index ? "done" : at === index ? "now" : "next"}"><i></i>${esc(name === "code" ? ct.door.steps.code : name === "pay" ? ct.door.steps.pay : ct.door.steps.final)}</span>`,
      )
      .join("") +
    `</div>` +
    `<p class="crun-door__where">${esc(where)}</p></div>` +
    `<div class="crun-door__step" data-key="step:${step}:${esc(stop.deliveryId)}">` +
    `<p class="crun-eyebrow">${esc(ct.door.step(index + 1, steps.length))}</p>` +
    `<h2 class="crun-door__title">${esc(title)}</h2>` +
    `<p class="crun-door__sub">${esc(sub)}</p>` +
    `</div>` +
    `<div class="crun-door__body">${body}</div>` +
    renderUnsettled(app, stop.deliveryId) +
    cardError(app, null, stop.deliveryId) +
    `<div class="crun-door__fill"></div>` +
    (app.view?.canReport
      ? `<button type="button" class="crun-link crun-link--center" data-action="incident-open" data-id="${esc(stop.deliveryId)}">${ct.door.problem}</button>`
      : "") +
    `</section>`
  );
}

/** O botao preso embaixo da porta, pelo passo. */
function doorCta(app: AppState, stop: CourierStop): Cta | null {
  const { step } = doorState(stop, app);
  const id = stop.deliveryId;
  if (step === "code") {
    const locked = app.codeError?.stopId === id && app.codeError.locked;
    if (locked) return null;
    const sent = sentBody(app, "code", id);
    const typed = normalizarCodigoDigitado(
      sent?.code ?? (app.codeDraft?.stopId === id ? app.codeDraft.value : ""),
    );
    const ready = typed.length === CODE_DIGITS;
    const busy = sending(app, "code", id);
    return {
      action: "code-go",
      id,
      label: ct.door.codeGo,
      tone: ready || busy ? "accent" : "off",
      hint: ready || busy ? null : ct.door.codeHint,
      busy,
      busyLabel: ct.code.checking,
      disabled: !busy && blocked(app, "code", id),
    };
  }
  if (step === "pay") {
    const kind = payKind(stop);
    const pay = payView(stop);
    const v2 = app.view?.doorV2 === true;
    const draft =
      app.declarationDraft?.stopId === id ? app.declarationDraft : null;
    const choice = v2 ? payChoice(stop, draft) : null;
    const problem = choice
      ? (choice.error ??
        (choice.wait
          ? kind === "card" && !draft?.mode
            ? ct.door.pickCard
            : choice.label
          : null))
      : null;
    const shown = chosenKind(kind, choice?.method);
    const none = draft?.mode === "none";
    const label = none
      ? ct.door.noneOk
      : draft?.mode
        ? ct.door.otherOk
        : shown === "cash"
          ? (choice ? changeOf(choice) !== null : pay.note !== null)
            ? ct.door.cashOk
            : ct.door.cashOkExact
          : shown === "card"
            ? ct.door.cardOk
            : ct.door.otherOk;
    return {
      action: "pay-ok",
      id,
      label,
      // "Nao recebi" e um aviso a loja, nao um recebimento: o tom diz isso.
      tone: problem ? "off" : none ? "warn" : "accent",
      hint: problem,
      disabled: blocked(app, "deliver", id),
    };
  }
  const busy =
    sending(app, "deliver", id) ||
    (app.completion?.stopId === id && app.completion.phase === "delivering");
  return {
    action: "deliver",
    id,
    label: ct.door.finalCta,
    tone: "ok",
    busy,
    disabled: !busy && blocked(app, "deliver", id),
  };
}

/** O botao da parada da vez (cartao aberto e detalhe): chegar ou concluir. */
function stopCta(app: AppState, stop: CourierStop): Cta | null {
  const id = stop.deliveryId;
  if (stop.canArrive && stop.arrivedAt === null) {
    const busy = sending(app, "arrive", id);
    return {
      action: "arrive",
      id,
      label: ct.route.arrive,
      tone: "accent",
      busy,
      disabled: !busy && blocked(app, "arrive", id),
    };
  }
  if (stop.canDeliver || stop.requiresCode)
    return { action: "door", id, label: ct.route.conclude, tone: "accent" };
  return null;
}

/* ── Corridas ────────────────────────────────────────────────────────────── */

function renderPeriodSwitch(period: Period): string {
  const button = (id: Period, label: string) =>
    `<button type="button" data-period="${id}" aria-pressed="${period === id}">${label}</button>`;
  return (
    `<div class="crun-period" role="group" aria-label="${ct.today.periodLabel}">` +
    button("today", ct.today.today) +
    button("days7", ct.today.days7) +
    button("days30", ct.today.days30) +
    `</div>`
  );
}

function renderTotals(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
  options: FormatOptions,
): string {
  const totals = totalsFor(view, state.period);
  const block = payBlock(totals.pay);
  const serverMs = serverNowMs(view, state.receivedAt, env.nowPerf);
  // Quantas do total ainda esperam a volta registrada (6.7) e, no dia, quantas
  // ainda nao tem acerto com a loja (V3-UX08): o servidor conta, a tela diz.
  const legend =
    block.legend +
    (totals.estimated ? ct.today.estimatedLegend(totals.estimated) : "");
  const plus =
    state.period === "today"
      ? totals.reported > 0
        ? ct.today.reportedNow(totals.reported)
        : ""
      : periodRangeLabel(state.period, serverMs, options);
  const pay = totals.pay;
  const model = ct.today.payModel(pay.model);
  const kicker =
    pay.estado === "parcial"
      ? ct.runs2.earnPartial(model)
      : ct.runs2.earn(model);
  const note =
    pay.pendentes > 0
      ? `<div class="crun-note-warn"><i aria-hidden="true"></i><div><p><b>${esc(ct.runs2.pending(pay.pendentes))}</b>` +
        pay.motivos.map((motivo) => ` ${esc(motivo.motivo)}`).join("") +
        `</p><p class="crun-note-warn__who">${esc(ct.today.pendingWho)}</p></div></div>`
      : "";
  return (
    `<section class="crun-earncard" data-key="totals:${state.period}">` +
    `<div class="crun-pay" data-pay="${block.kind}"><span>${esc(kicker)}</span><b class="crun-earncard__value" data-kind="${block.kind}">${esc(block.hero)}</b>` +
    (legend
      ? `<small class="crun-earncard__legend">${esc(legend)}</small>`
      : "") +
    `</div>` +
    `<div class="crun-earncard__grid"><p><b>${totals.delivered}</b><span>${ct.runs2.delivered}</span>${plus ? `<small>${esc(plus)}</small>` : ""}</p><p><b>${esc(formatKm(totals.km))}</b><span>${ct.runs2.km}</span></p></div>` +
    note +
    `</section>`
  );
}

function renderHistory(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
  options: FormatOptions,
): string {
  const serverMs = serverNowMs(view, state.receivedAt, env.nowPerf);
  const entries = historyFor(view, state.period, serverMs, options);
  if (!entries.length)
    return `<p class="crun-empty crun-hist__empty">${ct.today.empty}</p>`;
  const groups: { day: string; rows: string[] }[] = [];
  for (const entry of entries) {
    // O MESMO carimbo do total (`deliveredAt ?? dispatchedAt`, ver
    // `historyFor`): a linha cai no dia em que o servidor a conta.
    const day = dayTitle(
      Date.parse(entry.deliveredAt ?? entry.dispatchedAt ?? ""),
      serverMs,
      options,
    );
    const pending = entry.payCents === null;
    const estimated = !pending && entry.payState === "ESTIMATED";
    const times = `${formatTime(entry.dispatchedAt, options) || "—"} → ${formatTime(entry.deliveredAt, options) || "—"}`;
    const meta = [
      entry.code,
      times,
      entry.km > 0 ? formatKm(entry.km) : ct.today.noKm,
    ].join(" · ");
    const value = pending ? ct.runs2.noValue : formatMoney(entry.payCents ?? 0);
    const flag = pending
      ? ' data-pay="pending"'
      : estimated
        ? ' data-pay="estimated"'
        : "";
    const inner =
      `<span class="crun-hist__body"><b>${esc(entry.neighborhood ?? entry.code)}</b><span>${esc(meta)}</span></span>` +
      `<span class="crun-hist__pay"${pending ? ' data-tone="warn"' : ""}>${esc(value)}${estimated ? `<small>${ct.today.estimated}</small>` : ""}</span>`;
    const row = entry.deliveryId
      ? `<button type="button" class="crun-hist" data-action="journey" data-id="${esc(entry.deliveryId)}"${flag}>${inner}<i class="crun-chev" aria-hidden="true"></i></button>`
      : `<div class="crun-hist"${flag}>${inner}</div>`;
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.rows.push(row);
    else groups.push({ day, rows: [row] });
  }
  return groups
    .map(
      (group) =>
        `<section class="crun-day">${eyebrow(group.day)}${group.rows.join("")}</section>`,
    )
    .join("");
}

/**
 * OS RECIBOS DAS CORRIDAS (Entregas V3 6.6, P8) — fora do caminho critico:
 * nada e lido ate o toque, e cada pagina vem pelo cursor do servidor.
 */
function renderRuns(
  state: AppState,
  serverMs: number,
  options: FormatOptions,
): string {
  const runs = state.runs;
  const more = (id: string, label: string) =>
    `<button type="button" class="crun-btn crun-btn--quiet" data-action="runs"${id ? ` data-id="${id}"` : ""}${runs?.busy ? ' disabled aria-busy="true"' : ""}>${label}</button>`;
  return (
    `<section class="crun-runs" data-key="runs">${eyebrow(ct.runs2.receipts)}` +
    (!runs
      ? more("", ct.fin.show)
      : (runs.items.length
          ? `<ul>${runs.items
              .map(
                (row) =>
                  `<li><button type="button" class="crun-runs__row" data-action="run" data-id="${esc(row.runId)}" aria-expanded="${runs.open === row.runId}"${runs.open === row.runId && runs.detail === undefined ? ' aria-busy="true"' : ""}>` +
                  `<b>${esc(row.code)}</b><span>${esc(
                    `${historyDayLabel({ dispatchedAt: row.dispatchedAt } as never, serverMs, options)} ${formatTime(row.dispatchedAt, options)}`,
                  )}</span><small>${esc(moneyState(row.financial))}</small></button>` +
                  (runs.open === row.runId
                    ? runs.detail === undefined
                      ? `<p class="crun-fine" role="status">${ct.fin.loading}</p>`
                      : renderCustody(runs.detail) + renderEarnings(runs.detail)
                    : "") +
                  `</li>`,
              )
              .join("")}</ul>`
          : runs.busy
            ? ""
            : `<p class="crun-empty">${ct.fin.empty}</p>`) +
        (runs.failed ? `<p class="crun-fine">${ct.fin.failed}</p>` : "") +
        (runs.next ? more("more", ct.fin.more) : "")) +
    `</section>`
  );
}

/* ── Ajustes ─────────────────────────────────────────────────────────────── */

/**
 * A LINHA DO GPS E UMA REGIAO SO DELA (`data-key="gps"`, Entregas V3.5): a
 * posicao muda em sua propria cadencia e so ela muda. Permissao negada e
 * navegador sem geolocalizacao desligam o interruptor — e a frase que
 * explica POR QUE ele desligou sobrevive a isso.
 */
function positionPill(state: AppState, env: RenderEnv): string {
  const { consent, status, lastObservedAt } = state.position;
  const pill = (tone: string, inner: string) =>
    `<p class="crun-gps" data-tone="${tone}" data-key="gps">${inner}</p>`;
  if (status === "denied") return pill("late", esc(ct.position.denied));
  if (status === "unsupported")
    return pill("late", esc(ct.position.unsupported));
  // Desligada, a frase do interruptor ja diz tudo: a linha fica vazia (a
  // regiao continua de pe, para a proxima mudanca ser dita).
  if (!consent) return pill("off", "");
  const observation = lastObservedAt === null
    ? ""
    : `<span data-live-seconds="${lastObservedAt}">${esc(ct.position.observed(secondsSince(lastObservedAt, env.nowPerf)))}</span>`;
  const detail = (text: string) =>
    `<span>${esc(text)}${observation ? `<br>${observation}` : ""}</span>`;
  switch (status) {
    case "sent": {
      return pill(
        "ok",
        `<i class="crun-gps__dot" aria-hidden="true"></i>${detail(observation ? ct.position.sharing : ct.position.noTimestamp)}`,
      );
    }
    case "locating":
      return pill("wait", detail(ct.position.locating));
    case "resuming":
      return pill("wait", detail(ct.position.resuming));
    case "paused":
      return pill("wait", detail(ct.position.paused));
    case "offline":
      return pill("warn", detail(ct.position.offline));
    case "discarded":
      return pill("warn", detail(ct.position.discarded));
    case "failed":
      return pill("warn", detail(ct.position.failed));
    default:
      return pill("wait", esc(ct.position.waiting));
  }
}

function toggle(
  action: string,
  title: string,
  sub: string,
  on: boolean,
  extra = "",
): string {
  return (
    `<button type="button" class="crun-switch" role="switch" aria-checked="${on}" data-action="${action}"${extra}>` +
    `<span class="crun-switch__txt"><b>${esc(title)}</b><span>${esc(sub)}</span></span>` +
    `<i class="crun-switch__track" aria-hidden="true"><i></i></i></button>`
  );
}

function renderSettings(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
): string {
  const choices: [NavigationApp | null, string][] = [
    ["google", NAVIGATION_APPS.google],
    ["waze", NAVIGATION_APPS.waze],
    [null, ct.settings.ask],
  ];
  const radios = choices
    .map(([provider, label]) => {
      const on = state.navigationApp === provider;
      return provider
        ? `<button type="button" class="crun-radio" role="radio" aria-checked="${on}" data-action="navigation-preference" data-provider="${provider}"><span>${esc(label)}</span><i aria-hidden="true"></i></button>`
        : `<button type="button" class="crun-radio" role="radio" aria-checked="${on}" data-action="navigation-reset"><span>${esc(label)}</span><i aria-hidden="true"></i></button>`;
    })
    .join("");
  const tracking = view.tracking;
  const branchTel = telHref(view.branch.phone);
  return (
    `<h2 class="crun-title">${ct.settings.title}</h2>` +
    `<section class="crun-set" data-key="navigation-settings">${eyebrow(ct.settings.navTitle)}` +
    `<div class="crun-group" role="radiogroup" aria-label="${ct.settings.navTitle}">${radios}</div></section>` +
    `<section class="crun-set" data-key="pos">${eyebrow(ct.settings.privacy)}<div class="crun-group">` +
    toggle(
      "toggle-position",
      ct.settings.share,
      state.position.consent ? ct.settings.shareOn : ct.settings.shareOff,
      state.position.consent,
    ) +
    `<div class="crun-group__pad">${positionPill(state, env)}</div>` +
    (tracking
      ? `<i class="crun-group__rule" aria-hidden="true"></i>` +
        toggle(
          "toggle-tracking",
          ct.settings.record,
          state.trackingBusy
            ? ct.settings.recordBusy
            : ct.settings.recordSub(tracking.retentionDays),
          tracking.enabled,
          ` aria-describedby="crun-tracking-consent"${state.trackingBusy ? ' disabled aria-busy="true"' : ""}`,
        ) +
        (tracking.enabled && !state.position.consent
          ? `<p class="crun-group__warn">${ct.settings.recordOff}</p>`
          : "")
      : "") +
    `<details class="crun-privacy" data-detail="privacy"><summary><span class="crun-privacy__more">${ct.settings.more}</span><span class="crun-privacy__less">${ct.settings.less}</span></summary>` +
    `<div class="crun-privacy__body">` +
    `<p><b>${ct.position.whatTitle}:</b> ${esc(ct.position.what)}</p>` +
    `<p><b>${ct.position.whoTitle}:</b> ${esc(ct.position.who(view.branch.name, view.positionFreshMinutes))}</p>` +
    `<p><b>${ct.position.stopsTitle}:</b> ${esc(ct.position.stops)}</p>` +
    `<p><b>${ct.position.keptTitle}:</b> ${esc(tracking?.enabled ? "O registro do trajeto está ativado. A última posição também aparece no mapa da loja." : ct.position.kept)}</p>` +
    (tracking
      ? `<p id="crun-tracking-consent">Ao ativar o registro, você autoriza o MaWall a registrar sua localização, precisão e horários durante as entregas e a volta à loja. O histórico fica associado ao seu entregador por ${tracking.retentionDays} dias e você pode consultá-lo neste portal. Ao abrir o mapa da viagem, os pontos são enviados ao Mapbox para desenhar o trajeto. O registro precisa desta página visível; ao abrir outro app, bloquear a tela ou perder conexão, podem faltar trechos. Os quilômetros registrados não alteram seu pagamento.</p>`
      : "") +
    `<p class="crun-fine">${esc(ct.position.fine)}</p>` +
    `</div></details>` +
    `</div></section>` +
    `<section class="crun-storecard"><span class="crun-storecard__txt"><b>${ct.settings.store}</b><span>${esc(view.branch.phone ?? ct.settings.noPhone)}</span></span>` +
    (branchTel
      ? `<a class="crun-storecard__call" href="${esc(branchTel)}">${ct.route.call}</a>`
      : "") +
    `</section>`
  );
}

/* ── Vencido, carregando, falhou ─────────────────────────────────────────── */

export function renderGone(state: AppState): string {
  const branch = state.goneBranch;
  const tel = branch ? telHref(branch.phone) : null;
  const call =
    branch && tel
      ? `<a class="crun-btn crun-btn--primary crun-btn--wide" href="${esc(tel)}">${esc(ct.gone.call(branch.name))}</a>` +
        `<p class="crun-gone__phone">${esc(branch.phone ?? "")}</p>` +
        `<p class="crun-fine">${ct.gone.cached}</p>`
      : `<p class="crun-fine">${ct.gone.noPhone}</p>`;
  return (
    `<main class="crun-gone">` +
    `<div class="crun-gone__mark" aria-hidden="true"><i></i></div>` +
    `<h1>${ct.gone.title}</h1>` +
    `<p>${ct.gone.body}</p>` +
    call +
    `</main>`
  );
}

function renderLoading(): string {
  return `<main class="crun-main crun-main--center"><i class="crun-wait__spin" aria-hidden="true"></i><p class="crun-loading" role="status" aria-live="polite">${ct.status.loading}</p></main>`;
}

function renderFailed(state: AppState): string {
  const message = failureMessage(state.failure ?? "other");
  const busy = state.sync.loadingSnapshot;
  return (
    `<main class="crun-main crun-main--center"><div class="crun-fail" role="alert">` +
    `<i class="crun-fail__mark" aria-hidden="true">!</i>` +
    `<p>${esc(message)}</p>` +
    `<button type="button" class="crun-btn crun-btn--primary" data-action="retry"${busy ? ' disabled aria-busy="true"' : ""}>${busy ? `${spinner()}<span>${ct.status.retry}</span>` : ct.status.retry}</button>` +
    `</div></main>`
  );
}

/* ── O foco depois do redesenho ──────────────────────────────────────────── */

/**
 * ONDE O FOCO CAI DEPOIS DO REDESENHO — na ordem em que `app.ts` tenta.
 *
 * Primeiro o mesmo controle, enquanto ele existir. Mas o sucesso de "Cheguei"
 * APAGA justamente o botao que foi tocado, e "Entreguei" troca a parada da
 * vez: sem plano B o foco caia no `body` e o leitor de tela ficava sem
 * ancora. O plano B e o cartao da propria parada (`data-stop`).
 *
 * Valor que nao sirva de seletor (o `deliveryId` e texto do SERVIDOR) fica de
 * fora em vez de virar um seletor quebrado.
 */
export function focusSelectors(
  key: string | null,
  stopId: string | null,
  controlId: string | null = null,
  method: string | null = null,
): string[] {
  const out: string[] = [];
  if (key && SAFE_ATTR.test(key)) {
    if (controlId && SAFE_ATTR.test(controlId)) {
      // Os alvos do seletor de pagamento partilham acao e alvo; o que os
      // distingue e a forma. Sem ela o foco voltaria sempre ao primeiro.
      if (method && SAFE_ATTR.test(method))
        out.push(
          `[data-action="${key}"][data-id="${controlId}"][data-method="${method}"]`,
        );
      out.push(`[data-action="${key}"][data-id="${controlId}"]`);
    }
    out.push(
      `[data-action="${key}"]`,
      `[data-tab="${key}"]`,
      `[data-period="${key}"]`,
    );
  }
  if (stopId && SAFE_ATTR.test(stopId)) out.push(`[data-stop="${stopId}"]`);
  return out;
}

/* ── A pagina ────────────────────────────────────────────────────────────── */

/** A tela empurrada valida para esta view, ou nenhuma. */
function shownScreen(
  state: AppState,
  view: CourierRunView,
): Readonly<{
  type: "stop" | "door";
  stop: CourierStop;
  position: number;
}> | null {
  const screen = state.screen;
  if (!screen || state.tab !== "agora") return null;
  const index = view.run.stops.findIndex(
    (stop) => stop.deliveryId === screen.id,
  );
  const stop = index === -1 ? null : view.run.stops[index];
  if (!stop) return null;
  if (screen.type === "door") {
    const active = activeStop(view);
    if (
      active?.stop.deliveryId === stop.deliveryId &&
      (stop.canDeliver || stop.requiresCode)
    )
      return { type: "door", stop, position: index + 1 };
  }
  return { type: "stop", stop, position: index + 1 };
}

function overlays(state: AppState): string {
  return renderSheet(state) + renderCelebrate(state) + renderToast(state);
}

function homeCta(
  state: AppState,
  view: CourierRunView,
  phase: AgoraPhase,
): Cta | null {
  if (phase === "dispatch") {
    const stops = view.run.stops.filter((stop) => stop.status !== "CANCELLED");
    if (!dispatchedByStore(view))
      return {
        action: "depart",
        label: ct.dispatch.waiting,
        tone: "off",
        hint: ct.dispatch.waitingHint,
      };
    return stops.every((stop) => state.bags.includes(stop.deliveryId))
      ? { action: "depart", label: ct.dispatch.go, tone: "accent" }
      : {
          action: "depart",
          label: ct.dispatch.go,
          tone: "off",
          hint: ct.dispatch.hint(stops.length),
        };
  }
  if (phase === "route") {
    const active = activeStop(view);
    return active ? stopCta(state, active.stop) : null;
  }
  if (phase === "return") {
    const stops = view.run.stops;
    const last = stops[stops.length - 1];
    const busy = sending(state, "return", null);
    return view.run.canReturn && last
      ? {
          action: "return",
          label: ct.ret2.cta,
          tone: "warn",
          busy,
          disabled: !busy && blocked(state, "return", last.deliveryId),
        }
      : null;
  }
  return null;
}

export function renderApp(state: AppState, env: RenderEnv): string {
  if (state.phase === "gone")
    return `<div class="crun" data-phase="gone">${renderGone(state)}</div>`;
  if (state.phase === "loading" || !state.view) {
    return `<div class="crun" data-phase="${state.phase}">${
      state.phase === "failed" ? renderFailed(state) : renderLoading()
    }</div>`;
  }
  const view = state.view;
  // UMA REGUA SO PARA A TELA INTEIRA: o fuso da filial quando a view o traz, o
  // do aparelho quando nao.
  const zone = timeZoneFor(view, env.timeZone);
  const options: FormatOptions = zone ? { timeZone: zone } : {};
  if (state.journey) {
    const back = state.tab === "hoje" ? ct.runs2.title : ct.detail.back;
    return (
      `<div class="crun" data-phase="ready" data-journey="true" data-screen="trip">` +
      renderPushHeader(
        "journey-close",
        back,
        ct.trip.title,
        `Voltar para ${back}`,
      ) +
      renderAnnouncer(state) +
      renderBanner(state) +
      renderJourney(state, options, env.mapToken ?? null, env.dark ?? true) +
      overlays(state) +
      `</div>`
    );
  }
  const phase = agoraPhase(view, state.departed);
  const screen = shownScreen(state, view);
  if (screen) {
    const active = activeStop(view);
    const isActive = active?.stop.deliveryId === screen.stop.deliveryId;
    const title =
      screen.type === "door" ? ct.door.title : ct.detail.title(screen.position);
    const main =
      screen.type === "door"
        ? renderDoor(state, screen.stop)
        : renderStopDetail(state, view, screen.stop, screen.position, options);
    const cta =
      screen.type === "door"
        ? doorCta(state, screen.stop)
        : isActive && phase === "route"
          ? stopCta(state, screen.stop)
          : null;
    return (
      `<div class="crun" data-phase="ready" data-tab="agora" data-screen="${screen.type}">` +
      renderPushHeader("back", ct.detail.back, title, "Voltar para a rota") +
      renderAnnouncer(state) +
      renderBanner(state) +
      `<main class="crun-main" data-key="main:${screen.type}:${esc(screen.stop.deliveryId)}">${main}</main>` +
      `<div class="crun-foot">${renderCta(cta)}</div>` +
      overlays(state) +
      `</div>`
    );
  }
  let main = "";
  let cta: Cta | null = null;
  if (state.tab === "agora") {
    main =
      phase === "idle"
        ? renderIdle(state, view)
        : phase === "dispatch"
          ? renderDispatch(state, view, options)
          : phase === "route"
            ? renderRoute(state, view, options)
            : phase === "return"
              ? renderReturnPhase(state, view, env, options)
              : renderWaiting(state, view, options);
    cta = homeCta(state, view, phase);
    main = `<main class="crun-main" data-key="main:agora:${phase}">${main}</main>`;
  } else if (state.tab === "hoje") {
    main =
      `<main class="crun-main" data-key="main:hoje">` +
      `<h2 class="crun-title">${ct.runs2.title}</h2>` +
      renderPeriodSwitch(state.period) +
      renderTotals(state, view, env, options) +
      renderHistory(state, view, env, options) +
      renderRuns(
        state,
        serverNowMs(view, state.receivedAt, env.nowPerf),
        options,
      ) +
      `</main>`;
  } else {
    main = `<main class="crun-main" data-key="main:posicao">${renderSettings(state, view, env)}</main>`;
  }
  return (
    `<div class="crun" data-phase="ready" data-tab="${state.tab}" data-screen="home">` +
    renderHomeHeader(state, view, phase, env) +
    renderAnnouncer(state) +
    renderBanner(state) +
    main +
    `<div class="crun-foot">${renderCta(cta)}${renderTabs(state.tab)}</div>` +
    overlays(state) +
    `</div>`
  );
}

/**
 * Only these escaped, local builders may create DOM. Neither export accepts
 * arbitrary markup. This is not a sanitizer for third-party HTML: every dynamic
 * value must still go through esc()/telHref in the builders above.
 */
export function buildApp(
  state: AppState,
  env: RenderEnv,
): Readonly<{
  html: string;
  fragment(document: Document): DocumentFragment;
}> {
  // Keep the exact rendered snapshot for comparison and lazy DOM creation.
  // The fragment never rereads state or accepts markup from its caller.
  const html = renderApp(state, env);
  return Object.freeze({
    html,
    fragment: (document: Document) =>
      document.createRange().createContextualFragment(html),
  });
}

export function renderAppFragment(
  state: AppState,
  env: RenderEnv,
  document: Document,
): DocumentFragment {
  return buildApp(state, env).fragment(document);
}

export function renderGoneFragment(
  state: AppState,
  document: Document,
): DocumentFragment {
  return document.createRange().createContextualFragment(renderGone(state));
}
