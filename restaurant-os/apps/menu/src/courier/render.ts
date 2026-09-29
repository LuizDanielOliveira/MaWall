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
 * A composicao V4 mantem a tarefa atual em fluxo: destino, navegacao,
 * recebimento e conclusao. Corridas e Ajustes preservam os contratos de
 * leitura, privacidade e posicao. Estados usam texto e cor, sem depender
 * de uma borda ou de uma animacao para comunicar o desfecho.
 */

import type {
  CourierIncident,
  CourierReceipt,
  CourierRunView,
  CourierStop,
} from "./api.ts";
import {
  agreedNote,
  declarationPlan,
  doorDue,
  formatKm,
  formatMoney,
  formatTenderedInput,
  formatTime,
  headerPill,
  historyDayLabel,
  historyFor,
  lateMinutes,
  payBlock,
  PAY_REASONS,
  payChoice,
  parseTendered,
  paymentLine,
  periodRangeLabel,
  returnLegend,
  returnSummary,
  secondsSince,
  serverNowMs,
  stopStates,
  telHref,
  timeZoneFor,
  toldText,
  totalsFor,
  type FormatOptions,
  type Period,
  type StopState,
} from "./model.ts";
import type { AppState, Tab } from "./state.ts";
import {
  canStart,
  CODE_FIELD_MAXLENGTH,
  commandFor,
  commandTarget,
  connectionLabel,
  failureMessage,
} from "./state.ts";
import type { CommandKind } from "./api.ts";

/**
 * O "OCUPADO" DE CADA BOTAO, derivado dos comandos em voo (Entregas V3):
 * `sending` e o proprio botao tocado; `blocked`, qualquer um que nao possa
 * comecar agora. Uma leitura que chega no meio nao mexe em nenhum dos dois.
 */
function sending(app: AppState, kind: CommandKind, id: string | null): boolean {
  return commandFor(app, kind, id)?.phase === "sending";
}

function blocked(app: AppState, kind: CommandKind, id: string): boolean {
  return !canStart(app, kind, commandTarget(app.view, kind, id));
}

/**
 * O COMANDO SEM DESFECHO de um cartao (Entregas V3 3.3): incerto ou sendo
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
      }>)
    : null;
}

/**
 * "SEM CONFIRMACAO DO ENVIO" — dentro do cartao do alvo, logo abaixo do botao
 * que foi tocado: e ali que o polegar e o olho estao, e a faixa do topo pode
 * ter rolado para fora da tela. Diz o que se sabe (nada, ainda) e oferece
 * "Conferir envio", que manda o MESMO envelope. Sem `role`: quem anuncia e o
 * anunciador, uma vez so.
 */
function renderUnsettled(app: AppState, deliveryId: string | null): string {
  const command = unsettled(app, deliveryId);
  if (!command) return "";
  const checking = command.phase === "reconciling";
  return (
    `<div class="crun-unsettled" data-phase="${command.phase}">` +
    `<p>${icon(ICON.alert)}<span>${checking ? ct.command.reconciling : ct.command.uncertain}</span></p>` +
    `<button type="button" class="crun-btn" data-action="reconcile" data-id="${esc(command.envelope.intentId)}"` +
    `${checking ? ' disabled aria-busy="true"' : ""}>${ct.command.reconcile}</button>` +
    `</div>`
  );
}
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

/* ── Ícones: viewBox 24, traço 1,75, pontas redondas, `currentColor` ─────── */

function icon(paths: readonly string[], size = 18): string {
  return (
    `<svg class="crun-ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    paths.map((d) => `<path d="${d}"/>`).join("") +
    `</svg>`
  );
}

const ICON = {
  check: ["M5 12.5l5 5L19.5 7"],
  copy: ["M9 9h11v12H9z", "M5 16H3V3h12v2"],
  phone: [
    "M5 4h3.5l1.5 4-2 1.2a11 11 0 0 0 6.8 6.8L16 14l4 1.5V19a1.5 1.5 0 0 1-1.6 1.5A16 16 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z",
  ],
  store: [
    "M4 10.5 5.5 5h13L20 10.5",
    "M4 10.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0",
    "M5.5 12.5V20h13v-7.5",
    "M10 20v-5h4v5",
  ],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 8v.01"],
  alert: ["M12 4.5l9.2 15.5H2.8z", "M12 10.5v4", "M12 17.5v.01"],
  target: [
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
    "M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22",
  ],
  eye: [
    "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z",
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  ],
  pin: [
    "M12 21.5s-7-6.4-7-11.3A7 7 0 0 1 19 10.2c0 4.9-7 11.3-7 11.3z",
    "M12 12.7a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z",
  ],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7.5v5l3 2"],
  cash: [
    "M4.5 6h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
    "M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
    "M6 12h.01M18 12h.01",
  ],
  linkOff: [
    "M10.5 13.5a4 4 0 0 0 5.6 0l2.9-2.9a4 4 0 0 0-5.6-5.6l-1.2 1.2",
    "M13.5 10.5a4 4 0 0 0-5.6 0L5 13.4a4 4 0 0 0 5.6 5.6l1.2-1.2",
    "M4 4l16 16",
  ],
  close: ["M6 6l12 12", "M18 6L6 18"],
} as const;

/* ── Cabeçalho e navegação ───────────────────────────────────────────────── */

function renderHeader(view: CourierRunView): string {
  const pill = headerPill(view);
  const tone = pill.tone === "neutral" ? "" : ` crun-pill--${pill.tone}`;
  return (
    `<header class="crun-hd" data-key="hd">` +
    `<h1 class="crun-hd__store">${icon(ICON.store)}${esc(view.branch.name)}</h1>` +
    `<div class="crun-hd__row">` +
    `<p class="crun-hd__name">${esc(view.courier.name)}</p>` +
    `<span class="crun-pill${tone}"><i class="crun-dot" aria-hidden="true"></i>${esc(pill.text)}</span>` +
    `</div></header>`
  );
}

function renderNav(tab: Tab): string {
  const symbols = { agora: ICON.pin, hoje: ICON.clock, posicao: ICON.target };
  const link = (id: Tab, label: string) =>
    `<a href="#${id}" data-tab="${id}"${tab === id ? ' aria-current="page"' : ""}>${icon(symbols[id], 20)}<span>${label}</span></a>`;
  return (
    `<nav class="crun-nav" aria-label="${ct.nav.label}">` +
    link("agora", ct.nav.now) +
    link("hoje", ct.nav.today) +
    link("posicao", ct.nav.position) +
    `</nav>`
  );
}

/**
 * A FAIXA DA PAGINA (conexao, avisos) e, logo depois, o ANUNCIADOR: uma regiao
 * `role="status"` que existe SEMPRE, escondida da vista, com o desfecho do
 * ultimo comando (`state.announce`). A faixa nasce e some com o aviso — e uma
 * regiao viva inserida ja com texto nem sempre e lida; o anunciador ja esta
 * la quando o texto muda, entao o leitor de tela anuncia o desfecho uma vez,
 * sem reler a lista inteira.
 */
function renderNotice(state: AppState): string {
  // A rota nova (5.7) e dita enquanto o aparelho nao a carimbou como
  // recebida; o desfecho de um toque tem a vez. Carimbada, a frase sai, e a
  // PROXIMA revisao volta a ser mudanca no anunciador.
  const announcer = `<p class="crun-sr" role="status" data-key="announce">${esc(state.announce || (state.view?.planUpdate?.receivedAt === null ? ct.plan.announce : ""))}</p>`;
  if (!state.notice) return announcer;
  // A FAIXA NAO REPETE O ANUNCIADOR (V3-UX07): o desfecho de um toque ja e
  // dito la, uma vez; como regiao viva a faixa o diria de novo. Ela so fala
  // quando diz outra coisa (a falha de leitura, o aviso do trajeto).
  const role =
    state.notice.text === state.announce
      ? ""
      : ` role="${state.notice.tone === "error" ? "alert" : "status"}"`;
  return (
    `<div class="crun-notice" data-tone="${state.notice.tone}"${role} data-key="notice">` +
    icon(state.notice.tone === "error" ? ICON.alert : ICON.info) +
    `<span>${esc(state.notice.text)}</span>` +
    `<button type="button" class="crun-notice__close" data-action="dismiss" aria-label="${ct.status.dismiss}">${icon(ICON.close, 20)}</button>` +
    `</div>` +
    announcer
  );
}

/**
 * A FAIXA DE CONEXAO (Entregas V3 3.6): regiao propria (`data-key="conn"`),
 * separada do aviso da pagina — "Conectado", "Atualizado há N min",
 * "Reconectando…", "Sem conexão — mostrando a última leitura". Sem frase, sem
 * faixa.
 */
function renderConnection(state: AppState, env: RenderEnv): string {
  const label = connectionLabel(state, env.nowPerf);
  // So o ESTADO e dito (V3-UX07): "Atualizado ha N min" mudaria a cada
  // redesenho (a batida do GPS, a leitura) e narraria o relogio. A regiao
  // continua de pe e volta a falar na queda ou na volta do canal.
  return label
    ? `<p class="crun-conn" data-key="conn" data-state="${state.sync.connection}" aria-live="${state.sync.connection === "polling" ? "off" : "polite"}">${esc(label)}</p>`
    : "";
}

function journeyButton(id: string): string {
  return `<button class="crun-journey-link" type="button" data-action="journey" data-id="${esc(id)}">${icon(ICON.pin)}<span>Ver viagem e trajeto</span><span aria-hidden="true">↗</span></button>`;
}

function renderNavigation(
  place: NavigationPlace,
  id: string,
  app: AppState,
  contact = "",
): string {
  const links = navigationLinks(place);
  if (!links) return contact;
  const external =
    'target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"';
  const destinationLabel = place.address
    ? ` até ${place.address}`
    : " até o ponto no mapa";
  const preferred = app.navigationApp ?? null;
  const link = (provider: NavigationApp, main = false) => {
    const href = links[provider];
    return href
      ? `<a class="${main ? "crun-navigation-main" : "crun-navigation-option"}" href="${esc(href)}" data-action="navigate" data-provider="${provider}" data-id="${esc(id)}" aria-label="${esc(`Navegar com ${NAVIGATION_APPS[provider]}${destinationLabel}`)}" ${external}>${icon(ICON.pin)}<span>${main ? `Navegar <small>· ${NAVIGATION_APPS[provider]}</small>` : NAVIGATION_APPS[provider]}</span></a>`
      : "";
  };
  const choices = `<div class="crun-navigation-options">${link("google")}${link("waze")}</div>`;
  return (
    `<div class="crun-navigate${contact ? " crun-navigate--contact" : ""}" aria-label="Navegar até o endereço">` +
    (preferred && links[preferred]
      ? `${link(preferred, true)}${contact}<details class="crun-navigation-choice crun-navigation-swap" data-detail="navigator:${esc(id)}"><summary>Trocar aplicativo</summary>${choices}</details>`
      : `<details class="crun-navigation-choice" data-detail="navigator:${esc(id)}"><summary class="crun-navigation-main">${icon(ICON.pin)}Navegar</summary><p>Escolha o aplicativo. Vamos lembrar para a próxima parada.</p>${choices}</details>${contact}`) +
    (place.address
      ? `<button type="button" data-action="copy-address" data-id="${esc(id)}" aria-label="Copiar endereço">${icon(ICON.copy, 20)}<span>Copiar</span></button>`
      : "") +
    `</div>`
  );
}

function renderRouteOverview(
  state: AppState,
  view: CourierRunView,
  options: FormatOptions,
): string {
  const stops = view.run.stops.filter((stop) => stop.status !== "CANCELLED");
  const done = stops.filter(
    (stop) => stop.courierReportedDeliveredAt || stop.deliveredAt,
  ).length;
  const branchTel = telHref(view.branch.phone);
  const contact = branchTel
    ? `<a class="crun-route-contact" href="${esc(branchTel)}" aria-label="Falar com a loja" title="Falar com a loja">${icon(ICON.phone, 20)}</a>`
    : "";
  const title =
    !stops.length || view.run.returnedAt
      ? "Pronto para a próxima"
      : view.run.courierReportedReturnAt
        ? "Seu retorno foi informado"
        : done === stops.length
          ? "Hora de voltar à loja"
          : "Sua próxima entrega";
  // O acompanhamento da ocorrencia da corrida (4.7) fica aqui, no topo: e a
  // loja falando. O gatilho "Tive um problema na corrida" desceu para depois
  // das paradas (`renderRunReport`).
  return `<section class="crun-route-overview" data-key="ov"><div><h2>${title}</h2>${stops.length ? `<p class="crun-route-progress-label">${done} de ${stops.length} entregas relatadas</p>` : ""}</div>${contact}${stops.length ? `<div class="crun-route-progress" role="progressbar" aria-label="Entregas relatadas na rota" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${stops.length}">${stops.map((_, index) => `<i data-complete="${index < done}"></i>`).join("")}</div>` : ""}${renderIncidents(state, view.run.incidents, options)}</section>`;
}

/**
 * "TIVE UM PROBLEMA NA CORRIDA" (4.7, `COURIER_UNABLE`), com a corrida na rua e
 * a API recebendo — DEPOIS DAS PARADAS desde o incremento 7 (V3-UX01,
 * 28/09/2026). No resumo do topo ele ocupava uma linha inteira da primeira
 * dobra em toda tela, e empurrava o "Concluir" da porta para baixo da borda;
 * e a saida rara, e continua na mesma aba, logo depois da lista.
 */
function renderRunReport(state: AppState, view: CourierRunView): string {
  return view.canReport &&
    view.run.id &&
    view.run.stops.some((stop) => stop.status !== "CANCELLED") &&
    !view.run.returnedAt
    ? `<section class="crun-run-report" data-key="rr">${
        renderReport(state, "run", ["COURIER_UNABLE"]) +
        renderUnsettled(state, "run") +
        cardError(state, null, "run")
      }</section>`
    : "";
}

function renderReturnNavigation(view: CourierRunView, app: AppState): string {
  const place = {
    lat: view.branch.lat ?? null,
    lng: view.branch.lng ?? null,
    address: view.branch.address,
  };
  if (!navigationLinks(place)) return "";
  return `<div class="crun-return-directions"><p class="crun-kicker">Voltar à loja · ${esc(view.branch.name)}</p><h2>${esc(place.address || view.branch.name)}</h2>${renderNavigation(place, "branch", app)}</div>`;
}

/* ── Agora: as paradas ───────────────────────────────────────────────────── */

function stateLabel(state: StopState): string {
  switch (state) {
    case "arrived":
      return ct.stop.atDoor;
    case "active":
      return ct.stop.onTheWay;
    case "closed":
      return ct.stop.closed;
    case "returning":
      return ct.stop.returning;
    default:
      return ct.stop.next;
  }
}

/**
 * A PARADA RELATADA — e ela ainda e uma PARADA enquanto o operador nao baixa.
 *
 * O toque em "Entreguei" acontece de luva, no sol, andando: as vezes no cartao
 * errado. Ate 19/09/2026 o cartao relatado escondia endereco e telefone na
 * hora, e o motoboy perdia justamente o para-onde-ir de uma entrega que ele
 * ainda tem na mochila — sem desfazer possivel, porque o unico desfecho que a
 * Central oferece para aquele cartao e a baixa com dinheiro.
 *
 * Agora ele so colapsa quando o RESTAURANTE conferiu (`stop.settled`): ai e
 * historico, e a regra de PII manda esconder. Antes disso, endereco, bairro e
 * "Ligar" ficam. Botao nenhum nos dois casos — relatar de novo nao existe, e a
 * baixa nao e dele.
 *
 * A FONTE DESSE BOOLEANO MUDOU EM 19/09/2026, e so ela. Ate ali bastava
 * `deliveredAt`/`DELIVERED`, porque so a baixa do operador os produzia. Desde
 * que o toque do motoboy marca a entrega, essa deducao passaria a colapsar o
 * cartao no segundo em que ELE tocou — ressuscitando, letra por letra, o
 * defeito que este docblock diz ter consertado — e ainda escreveria
 * "confirmada pelo restaurante" sobre dinheiro que esta no bolso de quem esta
 * lendo a tela. Quem responde "o restaurante conferiu" e `settledAt`, e ele
 * chega pronto do servidor em `stop.settled`.
 */
function renderReportedStop(
  stop: CourierStop,
  position: number,
  app: AppState,
  options: FormatOptions,
): string {
  const settled = stop.settled;
  /*
   * O QUE ELE INFORMOU NA PORTA e, enquanto a loja nao recolheu, a CORRECAO
   * (4.3/D2, tela no 4.7): o mesmo bloco da conclusao, com a revisao da
   * declaracao na base que vai no corpo.
   */
  const told = stop.payment?.declaration;
  const fix =
    settled || !told
      ? ""
      : `<p class="crun-stop__note">${esc(ct.pay.told(toldText(told)))}</p>` +
        (app.view?.doorV2 && told.correctable && doorDue(stop) !== null
          ? `<details class="crun-stop-details" data-detail="fix:${esc(stop.deliveryId)}"><summary>${ct.pay.fix}</summary>` +
            renderPay(
              stop,
              app,
              blocked(app, "payment", stop.deliveryId),
              sending(app, "payment", stop.deliveryId),
              "payment",
            ) +
            `</details>` +
            renderUnsettled(app, stop.deliveryId) +
            cardError(app, null, stop.deliveryId)
          : "");
  const confirmed = settled;
  const when = formatTime(
    stop.courierReportedDeliveredAt ?? stop.deliveredAt,
    options,
  );
  const label = confirmed ? ct.stop.confirmed(when) : ct.stop.reported(when);
  const mark = settled
    ? ct.stop.restaurantConfirmed
    : ct.stop.restaurantConfirms;
  const tel = settled ? null : telHref(stop.phone);
  const call = tel
    ? `<a class="crun-call" href="${esc(tel)}" aria-label="${esc(ct.stop.callTo(stop.customerName))}">${icon(ICON.phone, 20)}${ct.stop.call}</a>`
    : "";
  const body = settled
    ? ""
    : `<div class="crun-stop__body"><div class="crun-stop__who">` +
      `<p class="crun-stop__addr">${esc(stop.address)}</p>` +
      (stop.neighborhood
        ? `<p class="crun-stop__hood">${esc(stop.neighborhood)}</p>`
        : "") +
      `</div>${call}</div>`;
  // A LINHA DO TEMPO DO PROPRIO MOTOBOY. Ate 19/09/2026 o carimbo "Cheguei"
  // so existia no cartao ABERTO: o toque em "Entreguei" trocava o cartao e
  // apagava o unico rastro do primeiro toque — o dono leu "Entreguei 12:26" e
  // concluiu, com razao, que "Cheguei" nao tinha feito nada. Enquanto a
  // entrega nao e baixada, a nota conta os dois relatos na ordem em que
  // aconteceram; depois da baixa vale a regra de PII (bairro e mais nada).
  const arrived = settled ? "" : formatTime(stop.arrivedAt, options);
  const note = (
    settled
      ? [stop.neighborhood, mark]
      : [arrived ? ct.stop.arrivedShort(arrived) : "", label, mark]
  )
    .filter(Boolean)
    .map((part) => esc(part as string))
    .join(" · ");
  return (
    `<article class="crun-stop crun-stop--done" data-state="reported" aria-label="${esc(ct.stop.ariaReported(position))}" data-stop="${esc(stop.deliveryId)}" tabindex="-1"${stopKey(stop)}>` +
    `<div class="crun-stop__meta"><b>${position}</b><span>${esc(stop.customerName)}</span>` +
    `<span class="crun-stop__state">${icon(ICON.check)}${esc(label)}</span></div>` +
    `<p class="crun-stop__note">${esc(mark)}</p>` +
    renderIncidents(app, stop.incidents, options) +
    fix +
    `<details class="crun-stop-details" data-detail="reported:${esc(stop.deliveryId)}"><summary>Detalhes da entrega</summary>` +
    `<p class="crun-stop__note">${note}</p>` +
    (!settled
      ? `${body}${renderNavigation({ lat: stop.lat ?? null, lng: stop.lng ?? null, address: stop.address }, stop.deliveryId, app)}`
      : "") +
    journeyButton(stop.deliveryId) +
    `</details>` +
    `</article>`
  );
}

function renderClosedStop(stop: CourierStop, position: number): string {
  return (
    `<article class="crun-stop crun-stop--done" data-state="closed" aria-label="${esc(ct.stop.ariaOpen(position, ct.stop.closed))}"${stopKey(stop)}>` +
    `<div class="crun-stop__meta"><b>${position}</b><span>${esc(stop.code)}</span>` +
    `<span class="crun-stop__state">${esc(ct.stop.closed)}</span></div>` +
    `</article>`
  );
}

function renderPayment(stop: CourierStop): string {
  const line = paymentLine(stop.payment);
  if (!line) return "";
  const due = doorDue(stop);
  const amount = due === null ? line.details[0] : formatMoney(due);
  return (
    `<div class="crun-stop__pay" aria-label="${ct.stop.payment}">${icon(ICON.cash)}` +
    `<div><p class="crun-payment-caption">${due !== null ? "Saldo atual a receber" : stop.payment?.state === "PAID" || stop.payment?.state === "COURTESY" ? "Pagamento" : "Combinado no pedido"}</p>` +
    `<p class="crun-payment-main"><b>${stop.payment?.state === "DUE" ? "Combinado: " : ""}${esc(line.method)}</b>${amount ? ` <strong class="crun-payment-value">${esc(amount)}</strong>` : ""}</p>` +
    (line.details.length > 1
      ? `<p>${line.details.slice(1).map(esc).join(" · ")}</p>`
      : "") +
    `</div></div>`
  );
}

/**
 * "LIGAR PARA <LOJA>" — o telefone da FILIAL (da view, ou do cache da tela
 * "Vencido"), ou nada quando nao ha numero: a tela nunca manda ligar para um
 * telefone que ela nao tem. O codigo travado e "Tive um problema" o usam.
 */
function callStore(state: AppState, tone = ""): string {
  const branch = state.view?.branch ?? state.goneBranch;
  const tel = branch ? telHref(branch.phone) : null;
  return branch && tel
    ? `<a class="crun-btn${tone}" href="${esc(tel)}">${icon(ICON.phone, 20)}${esc(ct.gone.call(branch.name))}</a>`
    : "";
}

/**
 * AS FICHAS DE ESCOLHA (`aria-pressed`) da porta v2 e de "Tive um problema":
 * o campo e o valor viajam no proprio botao (`data-method="campo:valor"`), e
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
): string {
  return (
    `<div class="crun-declare__seg" role="group">` +
    values
      .map(
        (value) =>
          `<button type="button" data-action="${action}" data-id="${esc(id)}" data-method="${field}:${value}" ` +
          `aria-pressed="${held === value}"${off ? " disabled" : ""}>${esc(label(value))}</button>`,
      )
      .join("") +
    `</div>`
  );
}

/**
 * O ACOMPANHAMENTO DA OCORRENCIA (Entregas V3 4.7, INC01/INC04) — dentro do
 * cartao, com identidade propria (`i:<ocorrencia>`), e nao um toast: fica ate
 * o servidor dizer outra coisa. A etapa e a que o servidor escolheu (enviado,
 * avisada, em analise, resolvendo) ou, resolvida, a resolucao. A instrucao da
 * loja vem com "Entendi", que nunca e condicao para agir; confirmada, a hora
 * da confirmacao dele. Enviado, recebido e visto sao fatos do servidor, e a
 * tela nao deduz um do outro.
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
      return (
        `<div class="crun-inc" data-key="i:${id}"><p><b>${esc(ct.inc.kinds[entry.kind] ?? entry.kind)}</b> · ${esc(
          (entry.resolution && ct.inc.done[entry.resolution]) ??
            ct.inc.stage[entry.stage] ??
            entry.stage,
        )}</p>` +
        (said
          ? `<p class="crun-inc__say">${esc(ct.inc.store(said.text))}</p>` +
            (said.acked
              ? `<p class="crun-fine">${esc(ct.inc.acked(formatTime(said.ackedAt, options)))}</p>`
              : `<button type="button" class="crun-btn" data-action="ack" data-id="${id}"${blocked(app, "ack", entry.id) ? " disabled" : ""}>${ct.plan.ack}</button>`)
          : "") +
        renderUnsettled(app, entry.id) +
        `</div>`
      );
    })
    .join("");
}

/**
 * "TIVE UM PROBLEMA" (Entregas V3 4.7): uma divulgacao dentro do cartao
 * ativo — ou da corrida (`id: "run"`) —, com chave propria no `<details>`:
 * tipo (alvos grandes), sub-motivo quando o tipo tem, observacao opcional,
 * "Enviar a loja" e o telefone dela. Sem envio sem tipo. Com o relato sem
 * desfecho, o painel mostra o que FOI enviado e nao aceita dedo: outra
 * escolha agora seria outra intencao por cima de uma incerta.
 */
function renderReport(
  app: AppState,
  id: string,
  kinds: readonly string[],
): string {
  const sent = sentBody(app, "incident", id) as Readonly<{
    kind?: string;
    reasonCode?: string;
    note?: string;
  }> | null;
  const draft = sent
    ? { kind: sent.kind, reason: sent.reasonCode, note: sent.note }
    : app.incident?.stopId === id
      ? app.incident
      : null;
  const off = !!sent || blocked(app, "incident", id);
  const busy = sending(app, "incident", id);
  const reasons =
    draft?.kind === "ORDER_PROBLEM"
      ? ["ITEM_MISSING", "WRONG_ITEM", "DAMAGED", "CUSTOMER_REFUSED"]
      : draft?.kind === "PAYMENT_PROBLEM"
        ? PAY_REASONS
        : [];
  const label = (value: string) =>
    ct.inc.kinds[value] ?? ct.pay.reasons[value] ?? value;
  return (
    `<details class="crun-stop-details crun-report" data-detail="inc:${esc(id)}"><summary>${id === "run" ? ct.inc.run : ct.inc.open}</summary>` +
    chips("inc", id, "kind", kinds, label, draft?.kind, off) +
    (reasons.length
      ? chips("inc", id, "reason", reasons, label, draft?.reason, off)
      : "") +
    `<label class="crun-declare__tendered"><span>${ct.inc.note}</span><input class="crun-declare__field" type="text" maxlength="140" autocomplete="off" ` +
    `data-action="inc-note" data-id="${esc(id)}" value="${esc(draft?.note ?? "")}"${sent ? " disabled" : ""}/></label>` +
    `<button type="button" class="crun-btn crun-btn--primary" data-action="report" data-id="${esc(id)}"` +
    `${off || !draft?.kind ? " disabled" : ""}${busy ? ' aria-busy="true"' : ""}>${busy ? ct.status.sending : ct.inc.send}</button>` +
    callStore(app) +
    `</details>`
  );
}

/** The proof input is part of the single completion form. No independent
 * verification CTA: the coordinator owns verification followed by delivery.
 * Pending proof keeps its submitted value immutable and errors local. */
function renderCodeField(stop: CourierStop, state: AppState): string {
  // Sem desfecho do "Conferir", o campo mostra o que FOI enviado e nao aceita
  // dedo: outro codigo agora seria outra intencao por cima de uma incerta.
  const sent = sentBody(state, "code", stop.deliveryId);
  const draft =
    sent?.code ??
    (state.codeDraft?.stopId === stop.deliveryId ? state.codeDraft.value : "");
  const failure =
    state.codeError?.stopId === stop.deliveryId ? state.codeError : null;
  const locked = failure?.locked === true;
  /*
   * TRAVOU: O TELEFONE DA LOJA TEM DE ESTAR AQUI DENTRO.
   *
   * A frase do travamento manda ligar para a loja (`ct.code.locked`) e, ate
   * 19/09/2026, a vista normal do portal nao desenhava telefone nenhum da
   * filial: os unicos `tel:` da tela eram os dos CLIENTES de cada parada —
   * justamente quem nao consegue liberar a entrega. Ele ficava na calcada com
   * uma ordem e nenhum jeito de cumpri-la, e o unico numero clicavel a mao era
   * o errado.
   *
   * E o MESMO botao da tela "Vencido" (`renderGone`), e por isso a mesma
   * classe: `.crun-btn` ja nasce com 56 px de altura e a linha inteira de
   * largura, bem acima dos 44 px que um dedo de luva exige. Ele mora numa
   * segunda `.crun-code__row` porque e essa regra que da o espaco de cima e a
   * quebra de linha — sem inventar classe nova na folha.
   *
   * SEM TELEFONE NA VIEW, A TELA DIZ QUE NAO SABE.
   */
  const call = callStore(state, " crun-btn--primary");
  const callBranch = !locked
    ? ""
    : call
      ? `<div class="crun-code__row">${call}</div>`
      : `<p class="crun-fine">${icon(ICON.info)}<span>${ct.code.lockedNoPhone}</span></p>`;
  /*
   * ID FIXO, e ele pode ser fixo: so a parada ATIVA desenha este bloco, e so
   * existe uma ativa por vez. Um id derivado do `deliveryId` seria texto do
   * SERVIDOR dentro de um seletor e de um `aria-describedby`.
   */
  const hintId = "crun-code-dica";
  const errorId = "crun-code-erro";
  return (
    `<div class="crun-code-fields" data-key="code:${esc(stop.deliveryId)}:${stop.attempt?.no ?? ""}">` +
    `<label class="crun-code__title" for="crun-code-input">${ct.code.title}</label>` +
    `<p class="crun-code__hint" id="${hintId}">${ct.code.hint}</p>` +
    `<div class="crun-code__row">` +
    `<input class="crun-code__field" id="crun-code-input" type="text" inputmode="numeric" maxlength="${CODE_FIELD_MAXLENGTH}" ` +
    `autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" ` +
    `enterkeyhint="done" data-action="code" data-id="${esc(stop.deliveryId)}" ` +
    `value="${esc(draft)}" aria-label="${ct.code.label}"${failure ? ' aria-invalid="true"' : ""} ` +
    `aria-describedby="${hintId} ${errorId}"${locked || sent ? " disabled" : ""}/>` +
    `</div>` +
    // A faixa de erro e SEMPRE desenhada (vazia, a folha a esconde): assim o
    // `aria-describedby` acima nunca aponta para um id que nao existe.
    `<p class="crun-code__err" id="${errorId}" role="alert">${failure ? esc(failure.text) : ""}</p>` +
    // A saida da trava vem DEPOIS da frase que a anuncia: ele le por que parou
    // e ja encontra o botao que resolve, sem procurar noutro canto da tela.
    callBranch +
    `</div>`
  );
}

/**
 * "COMO O CLIENTE PAGOU" — o seletor curto que acompanha o "Entreguei"
 * (26/09/2026), no MESMO cartao, logo acima do botao.
 *
 * SO QUANDO O SERVIDOR PEDE (`payment.needsDeclaration`), e so com o que faz
 * sentido naquela porta (`declarationPlan`): cartao mostra Credito/Debito;
 * balcao sem forma mostra as cinco; dinheiro sem nota combinada mostra so o
 * campo "Nota recebida", ja com o total. Um toque escolhe (`aria-pressed`), e e
 * o "Entreguei" que envia — nao ha botao "salvar" a mais para o dedo de luva.
 *
 * NUNCA BLOQUEIA: os alvos ficam apagados enquanto ha acao em voo, como os
 * irmaos, mas nenhuma escolha e exigida para o "Entreguei" funcionar. O unico
 * alerta que este bloco emite e a nota ilegivel, dentro dele.
 *
 * IDS FIXOS pelo mesmo motivo do campo do codigo: so a parada ATIVA desenha
 * isto, e um id derivado do `deliveryId` seria texto do SERVIDOR num seletor.
 */
function renderDeclaration(stop: CourierStop, app: AppState): string {
  const plan = declarationPlan(stop);
  if (!plan) return "";
  const draft =
    app.declarationDraft?.stopId === stop.deliveryId
      ? app.declarationDraft
      : null;
  const failure =
    app.declarationError?.stopId === stop.deliveryId
      ? app.declarationError
      : null;
  const anyBusy = blocked(app, "deliver", stop.deliveryId);
  // "Entreguei" sem desfecho: o seletor mostra o que FOI declarado, travado.
  const sent = sentBody(app, "deliver", stop.deliveryId);
  const selected =
    plan.choices.length === 0
      ? "CASH"
      : sent
        ? (sent.paymentMethod ?? null)
        : (draft?.method ?? null);
  const seg =
    plan.choices.length === 0
      ? ""
      : `<div class="crun-declare__seg" role="group" aria-label="${ct.declare.title}">` +
        plan.choices
          .map(
            (choice) =>
              `<button type="button" data-action="declare" data-id="${esc(stop.deliveryId)}" ` +
              `data-method="${choice.method}" aria-pressed="${selected === choice.method}"` +
              `${anyBusy ? " disabled" : ""}>${esc(choice.label)}</button>`,
          )
          .join("");
  const segClose = plan.choices.length === 0 ? "" : `</div>`;
  const hintId = "crun-declare-dica";
  const errorId = "crun-declare-erro";
  // O campo da nota so com dinheiro: escolhido, ou a unica duvida da parada.
  // O valor vem do rascunho quando ele mexeu; senao, o total a receber.
  const tenderedValue = sent
    ? sent.tenderedCents === undefined
      ? ""
      : formatTenderedInput(sent.tenderedCents)
    : (draft?.tendered ??
      (plan.tenderedPrefillCents === null
        ? ""
        : formatTenderedInput(plan.tenderedPrefillCents)));
  const field =
    selected === "CASH"
      ? `<label class="crun-declare__tendered"><span>${ct.declare.tendered}</span>` +
        `<input class="crun-declare__field" type="text" inputmode="decimal" ` +
        `autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" ` +
        `data-action="declare-tendered" data-id="${esc(stop.deliveryId)}" ` +
        `value="${esc(tenderedValue)}" aria-describedby="${hintId} ${errorId}"${sent ? " disabled" : ""}/></label>` +
        `<p class="crun-declare__hint" id="${hintId}">${ct.declare.tenderedHint}</p>`
      : "";
  return (
    `<div class="crun-declare" data-declare data-id="${esc(stop.deliveryId)}">` +
    `<p class="crun-declare__title">${ct.declare.title}</p>` +
    (plan.choices.length > 0
      ? `<p class="crun-declare__hint">${ct.declare.hint}</p>`
      : "") +
    seg +
    segClose +
    field +
    // A faixa de erro existe SEMPRE (vazia, a folha a esconde): o
    // `aria-describedby` do campo nunca aponta para um id ausente.
    `<p class="crun-declare__err" id="${errorId}" role="alert">${failure ? esc(failure.text) : ""}</p>` +
    `</div>`
  );
}

/** Payment preparation with one action and an adjacent explicit declaration.
 * The same projection supports audited corrections after delivery. The optional
 * proof field stays inside this context; it does not create a second action. */
function renderPay(
  stop: CourierStop,
  app: AppState,
  locked: boolean,
  busy: boolean,
  // A CORRECAO DA DECLARACAO (4.7) e o mesmo bloco: o botao e `payment`, e o
  // rotulo diz "Corrigir" onde a conclusao diz "Concluir".
  action = "deliver",
  beforeAction = "",
  submit = false,
): string {
  const id = esc(stop.deliveryId);
  const button = (label: string, method = "", danger = false, off = false) =>
    `<button type="${submit ? "submit" : "button"}" class="crun-btn crun-btn--primary${danger ? " crun-btn--danger" : ""}${submit ? " crun-code__go" : ""}" data-action="${submit ? "code-go" : action}" data-id="${id}"` +
    `${method ? ` data-method="${method}"` : ""}${locked || off ? " disabled" : ""}${busy ? ' aria-busy="true"' : ""} aria-label="${esc(action === "deliver" ? `Concluir entrega${label !== ct.pay.done ? `. ${label.replace(/^Concluir\s*(?:·\s*)?/, "")}` : ""}` : `Corrigir pagamento. ${label.replace(/^Concluir\s*(?:·\s*)?/, "")}`)}">` +
    `${busy ? (sending(app, "code", stop.deliveryId) ? ct.code.checking : ct.status.sending) : action === "deliver" ? ct.pay.done : "Corrigir pagamento"}</button>`;
  const due = doorDue(stop);
  if (due === null)
    return (
      beforeAction +
      `<p class="crun-payment-commit">Ao concluir, você confirma a entrega deste pedido.</p>` +
      button(ct.pay.done)
    );
  const draft =
    app.declarationDraft?.stopId === stop.deliveryId
      ? app.declarationDraft
      : null;
  const mode = draft?.mode ?? null;
  const choice = payChoice(stop, draft);
  const allowed = stop.payment?.allowedMethods ?? [];
  const pick = (
    field: string,
    values: readonly string[],
    label: (value: string) => string,
    held: string | null | undefined,
  ) => chips("pay", stop.deliveryId, field, values, label, held, locked);
  const field = (kind: string, value: string, label: string) =>
    `<label class="crun-declare__tendered"><span>${esc(label)}</span>` +
    `<input class="crun-declare__field" type="text" inputmode="decimal" autocomplete="off" ` +
    `data-action="${kind}" data-id="${id}" value="${esc(value)}"${locked ? " disabled" : ""}/></label>`;
  const method = choice.method ?? draft?.method ?? null;
  const note = agreedNote(stop);
  // Card subtype is data entry, not a second competing conclusion command.
  const card: readonly string[] =
    mode === null && stop.payment?.method === "CARD_ON_DELIVERY"
      ? allowed.filter(
          (option) => option === "CREDIT_MACHINE" || option === "DEBIT_MACHINE",
        )
      : [];
  const typed = parseTendered(draft?.amount ?? "");
  const cents =
    typed.kind === "cents" && typed.cents < due ? typed.cents : null;
  const inner =
    pick(
      "method",
      allowed.filter((option) => !card.includes(option)),
      ct.declare.method,
      draft?.method,
    ) +
    pick(
      "mode",
      Object.keys(ct.pay.modes),
      (value) => ct.pay.modes[value] ?? value,
      mode,
    ) +
    (mode === "split" || mode === "partial"
      ? field("pay-amount", draft?.amount ?? "", ct.pay.value)
      : "") +
    (mode === "split"
      ? pick(
          "method2",
          allowed.filter((option) => option !== method),
          ct.declare.method,
          draft?.method2,
        ) +
        (cents === null
          ? ""
          : `<p class="crun-declare__hint">${formatMoney(cents)} + ${formatMoney(due - cents)} = ${formatMoney(due)} ✓</p>`)
      : "") +
    (mode === "partial" && cents !== null
      ? `<p class="crun-declare__hint">${ct.pay.left(formatMoney(due - cents))}</p>`
      : "") +
    (mode === "partial" || mode === "none"
      ? pick(
          "reason",
          PAY_REASONS,
          (value) => ct.pay.reasons[value] ?? value,
          draft?.reason,
        )
      : "") +
    (mode === "none"
      ? `<p class="crun-declare__hint">${ct.pay.noneHint}</p>`
      : "");
  const failure =
    app.declarationError?.stopId === stop.deliveryId
      ? app.declarationError.text
      : "";
  const cashField =
    method === "CASH" && (mode === null || mode === "split")
      ? field(
          "declare-tendered",
          draft?.tendered ?? (note === null ? "" : formatTenderedInput(note)),
          ct.declare.tendered +
            (note === null ? "" : ct.pay.agreed(formatMoney(note))),
        )
      : "";
  const parts = choice.payment?.parts;
  const cash = Array.isArray(parts)
    ? (parts.find((part) => part.method === "CASH") as
        { amountCents?: number; tenderedCents?: number } | undefined)
    : undefined;
  const cashNote =
    !choice.error &&
    typeof cash?.amountCents === "number" &&
    typeof cash.tenderedCents === "number"
      ? `<p class="crun-payment-note">Você informa: nota ${formatMoney(cash.tenderedCents)} · troco ${formatMoney(cash.tenderedCents - cash.amountCents)}.</p>`
      : "";
  return (
    `<div class="crun-declare" data-key="payment:${id}:${stop.attempt?.no ?? ""}">` +
    (note === null ? cashField : "") +
    (card.length
      ? `<p class="crun-declare__title">${method && !card.includes(method) ? "Cartão combinado no pedido" : "Qual tipo de cartão?"}</p>${pick("method", card, ct.declare.method, draft?.method)}`
      : "") +
    `<details class="crun-stop-details" data-detail="pay:${id}"${choice.wait && mode === null && !card.length ? " open" : ""}>` +
    `<summary>${ct.pay.other}</summary>${note === null ? "" : cashField}${inner}</details>` +
    cashNote +
    beforeAction +
    `<p class="crun-payment-commit">${esc(
      choice.wait
        ? choice.label
        : choice.label === ct.pay.done
          ? "Ao concluir, você confirma a entrega deste pedido."
          : `Ao ${action === "payment" ? "corrigir" : "concluir"}, você informa: ${choice.label
              .replace(/^Concluir\s*(?:·\s*)?/, "")
              .replace(/^recebi /, "recebeu ")
              .replace(/^sem receber$/, "não recebeu o pagamento")
              .replace(
                /^forma não informada$/,
                "não sabe a forma de pagamento",
              )}.`,
    )}</p>` +
    (action === "payment"
      ? `<p class="crun-declare__hint">Esta correção atualiza o relato; não faz estorno.</p>`
      : "") +
    button(choice.label, "", choice.danger, choice.wait) +
    `<p class="crun-declare__err" role="alert">${esc(failure)}</p>` +
    `</div>`
  );
}

function renderOpenStop(
  stop: CourierStop,
  state: StopState,
  position: number,
  total: number,
  app: AppState,
  options: FormatOptions,
): string {
  const tel = telHref(stop.phone);
  const items = stop.items
    .map((item) =>
      esc(item.quantity > 1 ? `${item.quantity}x ${item.name}` : item.name),
    )
    .map((text) => `<li>${text}</li>`)
    .join("");
  const call = tel
    ? `<a class="crun-call" href="${esc(tel)}" aria-label="${esc(ct.stop.callTo(stop.customerName))}">${icon(ICON.phone, 20)}<span>${ct.stop.call}</span></a>`
    : "";
  const isActive = state === "active" || state === "arrived";
  const arriveBusy = sending(app, "arrive", stop.deliveryId);
  const deliverBusy = sending(app, "deliver", stop.deliveryId);
  const arriveLocked = blocked(app, "arrive", stop.deliveryId);
  const deliverLocked = blocked(app, "deliver", stop.deliveryId);
  // A RESPOSTA AO "CHEGUEI" NO TOPO DO CARTAO, longe do polegar: o chip do
  // carimbo nasce debaixo do dedo que acabou de tocar, e quem esta de luva no
  // sol nao ve movimento nenhum fora da area que a propria mao cobriu. A linha
  // de estado ja mudava de "A caminho" para "Na porta"; agora ela leva a hora.
  const arrivedTime =
    state === "arrived" ? formatTime(stop.arrivedAt, options) : "";
  const stateText = arrivedTime
    ? ct.stop.atDoorSince(arrivedTime)
    : stateLabel(state);
  let actions = "";
  // D9 (4.5): a volta autorizada nao tira a conclusao — se o cliente
  // aparecer, o fato fisico vence. Ela fica dentro de "Ver esta entrega".
  if (isActive || state === "returning") {
    const stamp =
      stop.arrivedAt !== null
        ? `<div class="crun-stop__done">${icon(ICON.check)}${esc(ct.stop.arrivedAt(formatTime(stop.arrivedAt, options)))}</div>`
        : "";
    const arrive =
      stop.canArrive && stop.arrivedAt === null
        ? `<button type="button" class="crun-btn" data-action="arrive" data-id="${esc(stop.deliveryId)}"${arriveLocked ? " disabled" : ""}${arriveBusy ? ' aria-busy="true"' : ""}>${arriveBusy ? ct.status.sending : ct.stop.arrive}</button>`
        : "";
    // ENQUANTO A PARADA PEDIR CODIGO, o lugar do "Entreguei" e do campo: o
    // botao ali seria um convite para o 409 da guarda do servidor.
    const v2 = app.view?.doorV2 === true;
    const codeBusy = sending(app, "code", stop.deliveryId);
    const completion =
      app.completion?.stopId === stop.deliveryId ? app.completion : null;
    const codeLocked =
      app.codeError?.stopId === stop.deliveryId && app.codeError.locked;
    const completionLocked = deliverLocked || Boolean(codeLocked);
    const code = stop.requiresCode ? renderCodeField(stop, app) : "";
    const body = v2
      ? renderPay(
          stop,
          app,
          completionLocked,
          deliverBusy || codeBusy,
          "deliver",
          code,
          Boolean(stop.requiresCode),
        )
      : renderDeclaration(stop, app) +
        code +
        `<button type="${stop.requiresCode ? "submit" : "button"}" class="crun-btn crun-btn--primary${stop.requiresCode ? " crun-code__go" : ""}" data-action="${stop.requiresCode ? "code-go" : "deliver"}" data-id="${esc(stop.deliveryId)}"${completionLocked ? " disabled" : ""}${deliverBusy || codeBusy ? ' aria-busy="true"' : ""}>${codeBusy ? ct.code.checking : deliverBusy ? ct.status.sending : ct.stop.deliver}</button>`;
    const cancel =
      completion &&
      completion.phase !== "delivering" &&
      !commandFor(app, "deliver", stop.deliveryId)
        ? `<button type="button" class="crun-completion-cancel" data-action="completion-cancel" data-id="${esc(stop.deliveryId)}">Cancelar conclusão</button>`
        : "";
    const deliver = !stop.canDeliver
      ? ""
      : stop.requiresCode
        ? `<form class="crun-code crun-completion" data-code data-complete data-id="${esc(stop.deliveryId)}">${body}${cancel}</form>`
        : `<div class="crun-completion">${body}${cancel}</div>`;
    // V3-CMD04: o codigo passou e a conclusao ainda nao — dito no cartao.
    const codeOk =
      app.codeOk?.stopId === stop.deliveryId && stop.canDeliver
        ? `<p class="crun-fine">${icon(ICON.check)}<span>${completion?.phase === "delivering" ? "Código conferido · confirmando a entrega" : ct.pay.code}</span></p>`
        : "";
    actions =
      stamp +
      codeOk +
      (arrive || deliver
        ? `<div class="crun-stop__actions">${deliver}${arrive}</div>`
        : "") +
      renderUnsettled(app, stop.deliveryId) +
      cardError(app, null, stop.deliveryId) +
      // "Tive um problema" sempre encontravel na parada ativa (4.7), quando a
      // API recebe o relato.
      (isActive && app.view?.canReport
        ? renderReport(
            app,
            stop.deliveryId,
            Object.keys(ct.inc.kinds).slice(0, 5),
          )
        : "");
  }
  /*
   * O DESTINO CORRIGIDO PELA LOJA (4.6, V3-INC02; tela no incremento 7): a
   * frase mora com o endereco novo, que e o que ela qualifica. A linha da
   * ocorrencia resolvida sem instrucao sairia repetindo a mesma frase.
   */
  const fixed = stop.incidents?.some(
    (entry) => entry.resolution === "ADDRESS_CORRECTED",
  );
  return (
    `<article class="crun-stop" data-state="${state}" aria-label="${esc(ct.stop.ariaOpen(position, stateText))}" data-stop="${esc(stop.deliveryId)}" tabindex="-1"${stopKey(stop)}>` +
    `<div class="crun-stop__meta"><b>${esc(ct.stop.of(position, total))}</b><span>·</span><b>${esc(stop.code)}</b>` +
    `<span class="crun-stop__state">${esc(stateText)}</span></div>` +
    (!isActive
      ? `<details class="crun-stop-details crun-next-details" data-detail="next:${esc(stop.deliveryId)}"><summary>${esc(stop.customerName)}${stop.neighborhood ? ` · ${esc(stop.neighborhood)}` : ""}<span>Ver entrega</span></summary>`
      : "") +
    `<div class="crun-stop__body"><div class="crun-stop__who">` +
    `<h2 class="crun-stop__addr">${esc(stop.address)}</h2>` +
    `<p class="crun-stop__name">${esc(stop.customerName)}</p>` +
    (stop.neighborhood
      ? `<p class="crun-stop__hood">${esc(stop.neighborhood)}</p>`
      : "") +
    (fixed
      ? `<p class="crun-stop__fixed">${icon(ICON.check)}${ct.inc.done.ADDRESS_CORRECTED}</p>`
      : "") +
    `</div></div>` +
    // A instrucao da loja logo abaixo do destino: e ela que muda o que fazer.
    renderIncidents(
      app,
      stop.incidents?.filter(
        (entry) =>
          entry.resolution !== "ADDRESS_CORRECTED" || entry.instruction,
      ),
      options,
    ) +
    renderNavigation(
      { lat: stop.lat ?? null, lng: stop.lng ?? null, address: stop.address },
      stop.deliveryId,
      app,
      call,
    ) +
    (stop.note
      ? `<aside class="crun-stop-instructions"><b>Recado para esta entrega</b><p>${esc(stop.note)}</p></aside>`
      : "") +
    renderPayment(stop) +
    actions +
    /*
     * OS ITENS DEPOIS DA ACAO (V3-UX01, 28/09/2026). Na primeira dobra de
     * 360x800 o "Cheguei" ficava abaixo da borda, empurrado pela lista de
     * itens fechada; a navegacao, o que cobrar e a acao sao o que ele usa
     * andando. Os itens ficam logo abaixo do botao, para conferir na porta.
     */
    (items
      ? `<details class="crun-stop-details" data-detail="items:${esc(stop.deliveryId)}"><summary>${ct.stop.items}<span>${stop.items.length} ${stop.items.length === 1 ? "item" : "itens"}</span></summary><ul class="crun-stop__items" aria-label="${ct.stop.items}">${items}</ul></details>`
      : "") +
    (isActive
      ? `<details class="crun-stop-details crun-arrival-guide" data-detail="arrival:${esc(stop.deliveryId)}"><summary>Ajuda nesta entrega${icon(ICON.info)}</summary><ol><li>Com o veículo parado, confira o endereço e os itens. <b>Cheguei</b> é opcional.</li><li>Confira o recebimento mostrado e preencha o <b>Código da entrega</b> quando solicitado.</li><li>Depois de entregar, toque em <b>Concluir entrega</b>. Na volta, use <b>Cheguei à loja</b>.</li></ol><p>GPS e navegação são opcionais. Eles não confirmam uma entrega nem um pagamento.</p>${callStore(app)}</details>`
      : "") +
    journeyButton(stop.deliveryId) +
    (!isActive ? `</details>` : "") +
    `</article>`
  );
}

/**
 * A LISTA NAO E REGIAO VIVA (Entregas V3, V3-UX07, 28/09/2026). Ate aqui era:
 * depois de "Entreguei" o cartao inteiro trocava e o leitor de tela lia a
 * lista de novo, com o relogio e a proxima parada inteira no meio. Quem diz o
 * desfecho e a proxima tarefa e o anunciador (`renderNotice`), numa frase so,
 * e o foco vai para o cartao da parada da vez (`app.ts`).
 */
function renderStops(
  state: AppState,
  view: CourierRunView,
  options: FormatOptions,
): string {
  const stops = view.run.stops;
  const live = (inner: string) => `<div class="crun-stops">${inner}</div>`;
  if (stops.length === 0) {
    return live(
      `<div class="crun-empty"><p>${ct.stop.none}</p><p class="crun-empty__hint">${ct.stop.noneHint}</p></div>`,
    );
  }
  const states = stopStates(stops);
  const groups: ReadonlyArray<
    Readonly<{ title: string; states: readonly StopState[] }>
  > = [
    // A parada cuja comida volta (4.5) fica junto da ativa: e o que ele leva.
    { title: "Agora", states: ["active", "arrived", "returning"] },
    { title: "Depois desta", states: ["next"] },
    { title: "Finalizadas nesta rota", states: ["reported", "closed"] },
  ];
  return live(
    groups
      .map((group) => {
        const entries = stops
          .map((stop, index) => ({ stop, index }))
          .filter(({ index }) =>
            group.states.includes(states[index] ?? "next"),
          );
        if (!entries.length) return "";
        const heading =
          group.title === "Agora"
            ? ""
            : `<h2 class="crun-route-section">${group.title}<span>${entries.length}</span></h2>`;
        return (
          heading +
          entries
            .map(({ stop, index }) => {
              const position = index + 1;
              const stopState = states[index] ?? "next";
              if (stopState === "reported")
                return renderReportedStop(stop, position, state, options);
              if (stopState === "closed")
                return renderClosedStop(stop, position);
              return renderOpenStop(
                stop,
                stopState,
                position,
                stops.length,
                state,
                options,
              );
            })
            .join("")
        );
      })
      .join(""),
  );
}

const SAFE_ATTR = /^[A-Za-z0-9_:.-]+$/;

/**
 * A ROTA ATUALIZADA PELA LOJA E AS PARADAS TIRADAS (Entregas V3 5.7), numa
 * regiao propria por corrida e revisao (`data-key`): o aviso nao pisca a cada
 * leitura e uma revisao nova e outra regiao. A proxima parada e o cartao
 * ativo logo abaixo, com o Maps/Waze dela — o banner nao a repete, e
 * "Entendi" nunca e condicao para agir. A parada tirada diz para nao ir ate
 * la; com a sacola a bordo, para traze-la de volta. Nada de nome, telefone
 * ou endereco: so codigo.
 */
function renderPlan(view: CourierRunView, options: FormatOptions): string {
  const plan = view.planUpdate;
  const removed = view.run.removedStops ?? [];
  if (!plan && !removed.length) return "";
  return `<section class="crun-card crun-plan" data-key="plan:${plan ? esc(`${plan.runId}:${plan.revision}`) : ""}">${
    plan
      ? `<h2>${esc(ct.plan.updated(formatTime(plan.appliedAt, options)))}</h2>`
      : ""
  }${removed
    .map(
      (stop) => `<p>${esc(ct.plan.removed(stop.code, stop.goodsOnBoard))}</p>`,
    )
    .join("")}${
    plan && !plan.acknowledgedAt
      ? `<button type="button" class="crun-btn" data-action="plan-ack">${ct.plan.ack}</button>`
      : ""
  }</section>`;
}

/**
 * A PROXIMA SAIDA (Entregas V3 3.4): o que a loja ja atribuiu enquanto ele
 * esta com outra saida na tela. Regiao propria (`data-key="rsv"`), FORA da
 * lista de paradas — nenhuma delas vira "a proxima entrega" desta corrida, e
 * nada nela tem botao. So codigo, bairro e itens: a sacola a separar.
 */
function renderReservation(view: CourierRunView): string {
  const stops = view.reservation?.stops ?? [];
  if (!stops.length) return "";
  return `<section class="crun-card crun-rsv" data-key="rsv"><h2 class="crun-route-section">${ct.stop.reservation}<span>${stops.length}</span></h2><ul>${stops
    .map(
      (stop) =>
        `<li${SAFE_ATTR.test(stop.deliveryId) ? ` data-key="r:${stop.deliveryId}"` : ""}><strong>${esc(stop.code)}</strong>${stop.neighborhood ? ` · ${esc(stop.neighborhood)}` : ""}<small>${esc(stop.items.map((item) => (item.quantity > 1 ? `${item.quantity}x ${item.name}` : item.name)).join(", "))}</small></li>`,
    )
    .join("")}</ul></section>`;
}

/**
 * A IDENTIDADE DO CARTAO para o redesenho localizado (`patch.ts`): a entrega E
 * a tentativa. A mesma entrega numa tentativa nova e outro cartao — nada do
 * anterior (rascunho, campo, foco) passa para ele. Id do servidor que nao
 * cabe no alfabeto fica sem chave, e o cartao vale pela posicao.
 */
function stopKey(stop: CourierStop): string {
  return SAFE_ATTR.test(stop.deliveryId)
    ? ` data-key="s:${stop.deliveryId}:${stop.attempt?.no ?? ""}"`
    : "";
}

/**
 * ONDE O FOCO CAI DEPOIS DO REDESENHO — na ordem em que `app.ts` tenta.
 *
 * Primeiro o mesmo controle, enquanto ele existir. Mas o sucesso de "Cheguei"
 * APAGA justamente o botao que foi tocado, e "Entreguei" troca o cartao aberto
 * pelo relatado: sem plano B o `querySelector` devolvia `null`, o foco caia no
 * `body` e o leitor de tela ficava sem ancora. O plano B e o cartao da propria
 * parada, que continua na tela com `data-stop` e `tabindex="-1"`.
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
      // Os alvos do seletor "Como o cliente pagou" partilham acao e alvo; o que
      // os distingue e a forma. Sem ela o foco voltaria sempre ao primeiro.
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

/* Return stays in document flow: neither its address nor completed stops
 * may be clipped by a fixed panel, including with the mobile keyboard open. */

function renderReturn(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
  options: FormatOptions,
): string {
  const run = view.run;
  if (!run.canReturn && !run.courierReportedReturnAt && !run.returnedAt)
    return "";
  const reported = Boolean(run.courierReportedReturnAt);
  const confirmed = Boolean(run.returnedAt);
  const awaitingReturn = !reported && !confirmed;
  const late = run.returnLate && awaitingReturn;
  const due = formatTime(run.returnDueAt, options);
  const serverMs = serverNowMs(view, state.receivedAt, env.nowPerf);
  let head = "";
  if (reported && !confirmed) {
    head = `<span class="crun-kicker">${ct.ret.awaitingConfirmation}</span>`;
  } else if (late) {
    head =
      `<span class="crun-kicker">${esc(due ? ct.ret.kickerAt(due) : ct.ret.kicker)}</span>` +
      `<span class="crun-hero crun-hero--txt">${esc(ct.ret.late(lateMinutes(view, serverMs)))}</span>` +
      `<span class="crun-legend">${ct.ret.lateLegend}</span>`;
  } else if (due && awaitingReturn) {
    const legend = returnLegend(view);
    head =
      `<span class="crun-kicker">${ct.ret.kicker}</span>` +
      `<span class="crun-hero">${esc(due)}</span>` +
      (legend
        ? `<span class="crun-legend">${esc(ct.ret.legend(legend.minutes, legend.neighborhood))}</span>`
        : "");
  }
  // Sem parada nenhuma nao ha rota para encerrar — e nao ha alvo para a chave
  // de idempotencia do relato (ver `idempotencyKeyFor`). O botao some em vez
  // de sair um POST que o servidor recusaria.
  const last = run.stops[run.stops.length - 1];
  const returning = sending(state, "return", null);
  const button =
    awaitingReturn && run.canReturn && last
      ? `<button type="button" class="crun-btn crun-btn--primary" data-action="return"${blocked(state, "return", last.deliveryId) ? " disabled" : ""}${returning ? ' aria-busy="true"' : ""}>${returning ? ct.status.sending : `${icon(ICON.store, 22)}${ct.ret.back}`}</button>`
      : "";
  // A NOTA DIZ COISA DIFERENTE ANTES E DEPOIS DO TOQUE. Ate 19/09/2026 ela
  // nascia "Relatado · o restaurante confirma" com o botao "Voltei" ainda
  // intocado, e depois do toque virava "Relatado as 12:26 · ...": mesma
  // primeira palavra, so com a hora no meio — como resposta a um toque, era
  // indistinguivel de nada. Antes do relato ela manda FAZER; a palavra
  // "Relatado" so aparece quando ha relato.
  let note: string = ct.ret.notYet;
  if (run.returnedAt)
    note = ct.ret.confirmed(formatTime(run.returnedAt, options));
  else if (run.courierReportedReturnAt) {
    note = ct.ret.reportedAt(formatTime(run.courierReportedReturnAt, options));
  }
  /*
   * Confirmacao e relato encerram a acao do motoboy, mesmo que a view ainda
   * traga um prazo vencido. A espera pela loja nao vira atraso do entregador
   * nem oferece outro "Voltei". Sem relato, vale o atraso do servidor.
   * O estado e o que deixa a tela auditavel de fora: e por
   * `data-state="reported"` que o portao sabe que o POST do retorno foi aceito.
   */
  const retState = confirmed
    ? "confirmed"
    : reported
      ? "reported"
      : late
        ? "late"
        : "return";
  /*
   * O RESUMO CURTO DA VOLTA (26/09/2026): depois da ultima parada, este
   * cartao e o que ele le — quantas entregas relatou e quantas ja levam a
   * forma de pagamento informada. Contagens da view, nunca dinheiro, e sem
   * repetir a confirmacao parada a parada: essa fica na lista de baixo.
   */
  const summary = returnSummary(view);
  const summaryLine =
    !confirmed && summary.reported > 0
      ? `<p class="crun-ret__summary">${esc(ct.ret.summary(summary.reported, summary.declared))}</p>`
      : "";
  // A COMIDA QUE VOLTA COM ELE (4.5, INC03): volta autorizada ou parada
  // cancelada na rua, pelo servidor. So codigo — nada de cliente.
  const goods = run.goodsToReturn ?? [];
  const goodsList = goods.length
    ? `<p class="crun-ret__summary">${ct.back.goods}</p><ul class="crun-ret__goods">${goods
        .map(
          (entry) =>
            `<li>${esc(`${entry.code ?? ""} · ${ct.back.why[entry.reason] ?? entry.reason}`)}</li>`,
        )
        .join("")}</ul>`
    : "";
  return (
    // Sem `aria-live` (V3-UX07): "Passou N min" anda a cada redesenho, e o
    // cartao inteiro seria relido a cada minuto.
    `<section class="crun-ret" data-state="${retState}" tabindex="-1">` +
    (awaitingReturn ? renderReturnNavigation(view, state) : "") +
    `<div class="crun-ret__timing">${icon(awaitingReturn ? ICON.clock : ICON.check, 22)}<div>${head}</div></div>` +
    summaryLine +
    goodsList +
    // O dinheiro da loja desta volta, pelo recibo do servidor (6.6).
    (state.receipt && state.receipt.runId === run.id
      ? renderCustody(state.receipt.data)
      : "") +
    button +
    renderUnsettled(state, null) +
    cardError(state, "return", null) +
    `<p class="crun-ret__note">${icon(ICON.info)}${esc(note)}</p>` +
    `</section>`
  );
}

/**
 * O ACERTO PENDENTE (Entregas V3 4.5/4.7, INC07 e FIN05): a corrida ja foi
 * recolhida e a loja ainda nao fechou o dinheiro. Regiao propria
 * (`data-key="stl"`), com o que cada conta ainda deve COMO O SERVIDOR DIZ —
 * nenhuma soma aqui, e nenhuma palavra de "pago" ou "encerrada": a presenca
 * foi registrada, o dinheiro nao.
 */
function renderSettlement(state: AppState, view: CourierRunView): string {
  const settlement = view.run.settlement;
  return settlement
    ? `<section class="crun-card crun-stl" data-key="stl"><h2>${ct.back.pending}</h2>` +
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
 * recibo do servidor, VERBATIM: esperado, vendas em dinheiro, fundo e, depois
 * do recolhimento, o contado e a diferenca que a LOJA registrou; os
 * eletronicos e os nao recebidos por parada. "Esperado" nulo (parada sem
 * forma) vira frase, nunca numero. Nenhuma conta aqui. Lendo: nada; sem
 * resposta: a frase de indisponivel.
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
    `<div class="crun-cst" data-section="custody"><p class="crun-kicker">${esc(ct.fin.title(receipt.code))}</p><dl>` +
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
 * dentro dela nem somado a ela. O valor so aparece quando o servidor o
 * calculou (em parte, com a frase que diz que e parte); e nunca "pago": nao
 * ha registro de repasse.
 */
function renderEarnings(receipt: CourierReceipt | null | undefined): string {
  if (!receipt) return "";
  const cents = receipt.earn.cents ?? receipt.earn.calculatedCents;
  return (
    `<div class="crun-earn" data-section="earnings"><p class="crun-kicker">${ct.fin.earn}</p>` +
    (cents === null
      ? ""
      : `<p class="crun-hero crun-hero--pay">${esc(formatMoney(cents))}</p>`) +
    `<p class="crun-fine">${esc(ct.fin.earned[receipt.earn.state] ?? receipt.earn.state)}</p></div>`
  );
}

/**
 * "SUAS CORRIDAS" (Entregas V3 6.6, P8) — fora do caminho critico: nada e
 * lido ate o toque, e cada pagina vem pelo cursor do servidor. Uma linha por
 * corrida (codigo, dia, estado do dinheiro); o toque abre o recibo dela com
 * os dois blocos separados.
 */
function renderRuns(
  state: AppState,
  serverMs: number,
  options: FormatOptions,
): string {
  const runs = state.runs;
  const more = (id: string, label: string) =>
    `<button type="button" class="crun-btn" data-action="runs"${id ? ` data-id="${id}"` : ""}${runs?.busy ? " disabled" : ""}>${label}</button>`;
  return (
    `<section class="crun-card crun-runs" data-key="runs"><h2 class="crun-sect">${ct.fin.runs}</h2>` +
    (!runs
      ? more("", ct.fin.show)
      : (runs.items.length
          ? `<ul>${runs.items
              .map(
                (row) =>
                  `<li><button type="button" data-action="run" data-id="${esc(row.runId)}" aria-expanded="${runs.open === row.runId}"${runs.open === row.runId && runs.detail === undefined ? ' aria-busy="true"' : ""}>` +
                  `<b>${esc(row.code)}</b> ${esc(
                    `${historyDayLabel({ dispatchedAt: row.dispatchedAt } as never, serverMs, options)} ${formatTime(row.dispatchedAt, options)}`,
                  )}<span>${esc(moneyState(row.financial))}</span></button>` +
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
            : `<p class="crun-empty__hint">${ct.fin.empty}</p>`) +
        (runs.failed ? `<p class="crun-fine">${ct.fin.failed}</p>` : "") +
        (runs.next ? more("more", ct.fin.more) : "")) +
    `</section>`
  );
}

/**
 * O ERRO DO TOQUE, NO CARTAO QUE O RECEBEU — logo abaixo do botao que falhou,
 * onde o polegar e o olho estao (`state.cardError`). A faixa do topo pode
 * estar fora da tela, e a proxima leitura a apaga; esta linha fica ate o
 * proximo toque. Sem `role`: quem anuncia e o anunciador, uma vez so.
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

/* ── Hoje / Período ──────────────────────────────────────────────────────── */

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
  const serverMs = serverNowMs(view, state.receivedAt, env.nowPerf);
  const plus =
    state.period === "today"
      ? totals.reported > 0
        ? ct.today.reportedNow(totals.reported)
        : ""
      : periodRangeLabel(state.period, serverMs, options);
  const pay = totals.pay;
  const block = payBlock(pay);
  // Os motivos chegam como OBJETO (`codigo` + frase pt-BR pronta): este portal
  // nao tem catalogo de traducao, entao a frase que o servidor escreveu e a
  // que aparece. `pendingWho` fecha a nota dizendo de quem e a acao.
  const note =
    pay.pendentes > 0
      ? `<div class="crun-note"><b>${icon(ICON.alert)}${esc(ct.today.pendingTitle(pay.pendentes))}</b>` +
        pay.motivos.map((motivo) => `<p>${esc(motivo.motivo)}</p>`).join("") +
        `<p>${esc(ct.today.pendingWho)}</p>` +
        `</div>`
      : "";
  return (
    `<section class="crun-card crun-stats">` +
    `<div class="crun-stats__grid">` +
    `<div><span class="crun-big">${totals.delivered}</span><span class="crun-lbl">${ct.today.delivered}</span></div>` +
    `<div><span class="crun-big">${esc(formatKm(totals.km))}</span><span class="crun-lbl">${ct.today.km}</span></div>` +
    `</div>` +
    (plus ? `<p class="crun-stats__plus">${esc(plus)}</p>` : "") +
    // `data-pay` e o estado da caixa lido de fora: "reason" significa que
    // NENHUMA moeda foi impressa aqui, porque o servidor nao mandou centavos.
    `<div class="crun-pay" data-pay="${block.kind}">` +
    `<span class="crun-kicker">${esc(block.kicker)}</span>` +
    `<span class="crun-hero crun-hero--${block.kind === "money" ? "pay" : "txt"}">${esc(block.hero)}</span>` +
    // Quantas do total ainda esperam a volta registrada (6.7): o servidor
    // conta, a tela so diz.
    `<span class="crun-legend">${esc(block.legend + (totals.estimated ? ct.today.estimatedLegend(totals.estimated) : ""))}</span>` +
    `</div>` +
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
  const title =
    state.period === "today"
      ? ct.today.sectionToday
      : state.period === "days7"
        ? ct.today.section7
        : ct.today.section30;
  const rows = entries
    .map((entry) => {
      const pending = entry.payCents === null;
      // O valor ainda sem a volta registrada (6.7, FIN07): estimado, e dito.
      const estimated = !pending && entry.payState === "ESTIMATED";
      const day =
        state.period === "today"
          ? ""
          : historyDayLabel(entry, serverMs, options);
      const left = [entry.neighborhood, day]
        .filter(Boolean)
        .map((part) => esc(part as string))
        .join(" · ");
      // Travessao dos DOIS lados: `dispatchedAt` e `deliveredAt` sao nulaveis
      // no servidor, e uma hora que falta e dita, nunca fingida.
      const times = `${formatTime(entry.dispatchedAt, options) || "—"} → ${formatTime(entry.deliveredAt, options) || "—"}`;
      return (
        `<li${pending ? ' data-pay="pending"' : estimated ? ' data-pay="estimated"' : ""}>` +
        `<div class="crun-hist__l"><b>${esc(entry.code)}</b>${left ? `<span>${left}</span>` : ""}</div>` +
        `<div class="crun-hist__m">${esc(times)}</div>` +
        `<div class="crun-hist__r"><b>${pending ? ct.today.noValue : esc(formatMoney(entry.payCents ?? 0))}</b>` +
        `<span>${entry.km > 0 ? esc(formatKm(entry.km)) : ct.today.noKm}</span>${estimated ? `<span>${ct.today.estimated}</span>` : ""}</div>` +
        (entry.deliveryId ? journeyButton(entry.deliveryId) : "") +
        `</li>`
      );
    })
    .join("");
  return (
    `<h2 class="crun-sect">${title}<span>${ct.today.sectionHint}</span></h2>` +
    (rows
      ? `<ul class="crun-hist">${rows}</ul>`
      : `<p class="crun-empty__hint crun-hist__empty">${ct.today.empty}</p>`)
  );
}

/* ── Posição ─────────────────────────────────────────────────────────────── */

/**
 * A PILULA DO GPS E UMA REGIAO SO DELA (`data-key="gps"`, Entregas V3.5): a
 * posicao muda a cada 30 s e so ela muda — o resto da tela (interruptores,
 * rota, pagamento) nao e tocado por isso (V3-UX04, V3-SYN09).
 */
function positionPill(state: AppState, env: RenderEnv): string {
  const { consent, status, lastSentAt } = state.position;
  const pill = (tone: string, inner: string) =>
    `<p class="crun-pill${tone} crun-pill--wide" data-key="gps">${inner}</p>`;
  // Permissao negada e navegador sem geolocalizacao desligam o interruptor
  // (app.ts) — e a frase que explica POR QUE ele desligou tem de sobreviver
  // a isso, senao o entregador le "desligado" e liga de novo para nada.
  if (status === "denied") return pill(" crun-pill--late", ct.position.denied);
  if (status === "unsupported")
    return pill(" crun-pill--late", ct.position.unsupported);
  if (!consent) return pill("", ct.position.off);
  switch (status) {
    case "sent": {
      const seconds =
        lastSentAt === null ? 0 : secondsSince(lastSentAt, env.nowPerf);
      return pill(
        " crun-pill--ok",
        `<i class="crun-dot crun-dot--live" aria-hidden="true"></i><span data-live-seconds="${lastSentAt ?? ""}">${esc(ct.position.sending(seconds))}</span>`,
      );
    }
    case "locating":
      return pill("", ct.position.locating);
    case "failed":
      return pill(" crun-pill--warn", ct.position.failed);
    default:
      return pill("", ct.position.waiting);
  }
}

function renderPosition(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
): string {
  const on = state.position.consent;
  const fact = (paths: readonly string[], title: string, text: string) =>
    `<li>${icon(paths, 20)}<div><b>${title}</b><span>${esc(text)}</span></div></li>`;
  return (
    `<section class="crun-card crun-pos" data-key="pos">` +
    `<div class="crun-pos__head"><h2 class="crun-pos__title" id="crun-pos-title">${ct.position.title}</h2>` +
    `<button type="button" class="crun-switch" role="switch" aria-checked="${on}" aria-labelledby="crun-pos-title" data-action="toggle-position"><i aria-hidden="true"></i></button></div>` +
    `<p class="crun-pos__sub">${ct.position.sub}</p>` +
    positionPill(state, env) +
    `<ul class="crun-facts">` +
    fact(ICON.target, ct.position.whatTitle, ct.position.what) +
    fact(
      ICON.eye,
      ct.position.whoTitle,
      ct.position.who(view.branch.name, view.positionFreshMinutes),
    ) +
    fact(
      ICON.pin,
      ct.position.keptTitle,
      view.tracking?.enabled
        ? "O registro do trajeto está ativado abaixo. A última posição também aparece no mapa da loja."
        : ct.position.kept,
    ) +
    fact(ICON.clock, ct.position.stopsTitle, ct.position.stops) +
    `</ul></section>` +
    (view.tracking
      ? `<section class="crun-card crun-tracking"><div class="crun-pos__head"><h2 class="crun-pos__title" id="crun-tracking-title">Registrar meu trajeto</h2><button type="button" class="crun-switch" role="switch" aria-checked="${view.tracking.enabled}" aria-labelledby="crun-tracking-title" aria-describedby="crun-tracking-consent" data-action="toggle-tracking"${state.trackingBusy ? ' disabled aria-busy="true"' : ""}><i aria-hidden="true"></i></button></div><p class="crun-trip-tag">${state.trackingBusy ? "Salvando sua escolha…" : view.tracking.enabled ? "Registro autorizado" : "Opcional · desligado"}</p><p id="crun-tracking-consent">Ao ativar, você autoriza o MaWall a registrar sua localização, precisão e horários durante as entregas e a volta à loja. O histórico fica associado ao seu entregador por ${view.tracking.retentionDays} dias e você pode consultá-lo neste portal.</p><ul class="crun-tracking-facts"><li>A loja continua vendo sua posição recente no mapa de entregas.</li><li>Ao abrir o mapa da viagem, os pontos são enviados ao Mapbox para desenhar o trajeto.</li><li>O registro precisa desta página visível e da permissão de localização. Ao abrir outro app, bloquear a tela ou perder conexão, podem faltar trechos.</li><li>Desligue quando quiser. Isso interrompe novos registros; os trechos anteriores expiram em ${view.tracking.retentionDays} dias.</li><li>Os quilômetros registrados não alteram seu pagamento.</li></ul>${view.tracking.enabled && !state.position.consent ? '<p class="crun-trip-warning">Registro autorizado, mas a localização neste aparelho está desligada. Ligue “Compartilhar minha posição” para registrar.</p>' : ""}</section>`
      : "") +
    `<p class="crun-fine">${icon(ICON.info)}<span>${ct.position.fine}</span></p>`
  );
}

/* ── Vencido, carregando, falhou ─────────────────────────────────────────── */

export function renderGone(state: AppState): string {
  const branch = state.goneBranch;
  const tel = branch ? telHref(branch.phone) : null;
  const call =
    branch && tel
      ? `<a class="crun-btn crun-btn--primary crun-btn--xl" href="${esc(tel)}">${icon(ICON.phone, 24)}${esc(ct.gone.call(branch.name))}</a>` +
        `<p class="crun-gone__phone">${esc(branch.phone ?? "")}</p>` +
        `<p class="crun-fine">${icon(ICON.info)}<span>${ct.gone.cached}</span></p>`
      : `<p class="crun-fine">${icon(ICON.info)}<span>${ct.gone.noPhone}</span></p>`;
  return (
    `<main class="crun-gone">` +
    `<div class="crun-gone__ic">${icon(ICON.linkOff, 34)}</div>` +
    `<h1>${ct.gone.title}</h1>` +
    `<p>${ct.gone.body}</p>` +
    call +
    `</main>`
  );
}

function renderLoading(): string {
  return `<main class="crun-main"><p class="crun-loading" role="status" aria-live="polite">${ct.status.loading}</p></main>`;
}

function renderFailed(state: AppState): string {
  const message = failureMessage(state.failure ?? "other");
  return (
    `<main class="crun-main"><div class="crun-fail" role="alert">` +
    `<p>${esc(message)}</p>` +
    `<button type="button" class="crun-btn" data-action="retry"${state.sync.loadingSnapshot ? " disabled" : ""}>${ct.status.retry}</button>` +
    `</div></main>`
  );
}

/** Preferences contain no operational facts and never change the active run. */
function renderSettings(
  state: AppState,
  view: CourierRunView,
  env: RenderEnv,
): string {
  const preferences = (Object.keys(NAVIGATION_APPS) as NavigationApp[])
    .map(
      (provider) =>
        `<button type="button" data-action="navigation-preference" data-provider="${provider}" aria-pressed="${state.navigationApp === provider}">${NAVIGATION_APPS[provider]}</button>`,
    )
    .join("");
  return (
    `<header class="crun-section-head"><p class="crun-kicker">Seu portal</p><h2>Ajustes</h2><p>Preferências e privacidade, no seu tempo.</p></header>` +
    `<section class="crun-card crun-settings" data-key="navigation-settings"><h3>Aplicativo de navegação</h3><p>Escolha onde abrir o destino. Você também pode trocar junto de Navegar.</p><div class="crun-declare__seg" role="group" aria-label="Aplicativo de navegação">${preferences}</div><button type="button" class="crun-settings-reset" data-action="navigation-reset">Perguntar no próximo uso</button></section>` +
    renderPosition(state, view, env) +
    `<section class="crun-card crun-settings"><h3>Aparência e movimento</h3><p>O tema e o movimento acompanham as preferências do aparelho.</p></section>` +
    `<section class="crun-card crun-settings"><h3>Precisa da loja?</h3><p>Para liberar um código, corrigir o pedido ou resolver o acerto da corrida.</p>${callStore(state)}</section>`
  );
}

/* ── A página ────────────────────────────────────────────────────────────── */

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
  // do aparelho quando nao. O total de "Hoje" ja vem fechado no dia civil da
  // filial; a lista embaixo dele tem de ser lida com o mesmo relogio.
  const zone = timeZoneFor(view, env.timeZone);
  const options: FormatOptions = zone ? { timeZone: zone } : {};
  if (state.journey)
    return `<div class="crun" data-phase="ready" data-journey="true">${renderNotice(state)}${renderJourney(state, options, env.mapToken ?? null, env.dark ?? false)}</div>`;
  let main = "";
  if (state.tab === "agora") {
    const returnPanel = renderReturn(state, view, env, options);
    main = `<main class="crun-main" data-key="main:agora">${renderRouteOverview(state, view, options)}${renderPlan(view, options)}${returnPanel}${renderSettlement(state, view)}${renderStops(state, view, options)}${renderRunReport(state, view)}${renderReservation(view)}</main>`;
  } else if (state.tab === "hoje") {
    main =
      `<main class="crun-main" data-key="main:hoje">` +
      `<header class="crun-section-head"><p class="crun-kicker">Sua atividade</p><h2>Corridas</h2><p>Entregas e ganhos calculados. O dinheiro da loja aparece separado em cada recibo.</p></header>` +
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
    `<div class="crun" data-phase="ready" data-tab="${state.tab}">` +
    renderHeader(view) +
    renderConnection(state, env) +
    renderNotice(state) +
    main +
    renderNav(state.tab) +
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
