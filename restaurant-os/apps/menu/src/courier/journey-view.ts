/**
 * A VIAGEM DE UMA ENTREGA — "Viagem" no desenho v2 (Claude Design, 30/09/2026).
 *
 * O mapa com a ida e a volta, o bairro como titulo, o que ele recebe, a
 * distancia e a duracao, e a linha do tempo. O cabecalho ("‹ Corridas") e de
 * `render.ts`; aqui e so o corpo.
 *
 * NADA E INVENTADO: a distancia e a do trecho escolhido (prevista ou
 * registrada pelo GPS), o valor e o do historico do periodo quando ele tem
 * esta entrega, e a duracao so existe com saida e volta relatadas.
 */

import type { AppState } from "./state.ts";
import {
  formatKm,
  formatMoney,
  formatTime,
  serverNowMs,
  type FormatOptions,
} from "./model.ts";
import { dayTitle } from "./portal-model.ts";
import { buildJourneyMapUrl } from "./journey-map.ts";
import { esc } from "./html.ts";
import { ct } from "./strings.ts";

export function renderJourney(
  state: AppState,
  options: FormatOptions,
  mapToken: string | null,
  dark: boolean,
): string {
  const current = state.journey;
  if (!current) return "";
  if (!current.data)
    return (
      `<main class="crun-main crun-trip" data-key="trip:${esc(current.id)}:wait">` +
      `<section class="crun-trip-message" role="status">` +
      (current.error
        ? ""
        : `<i class="crun-wait__spin" aria-hidden="true"></i>`) +
      `<h2>${current.error ? "Não consegui abrir a viagem" : "Buscando seu trajeto…"}</h2>` +
      `<p>${esc(current.error ?? "As informações vêm do registro desta entrega.")}</p>` +
      (current.error
        ? '<button class="crun-btn crun-btn--primary" type="button" data-action="journey-retry">Tentar novamente</button>'
        : "") +
      `</section></main>`
    );
  const journey = current.data;
  const observed = current.source === "observed";
  const imageUrl = current.mapFailed
    ? null
    : buildJourneyMapUrl(journey, {
        leg: current.leg,
        source: current.source,
        token: mapToken,
        dark,
      });
  const legs =
    current.leg === "all"
      ? [journey.observed.outbound, journey.observed.returning]
      : [journey.observed[current.leg]];
  const points = legs.reduce((sum, leg) => sum + leg.samples, 0);
  const gaps = legs.reduce((sum, leg) => sum + leg.gaps, 0);
  const distance = observed
    ? points
      ? legs.reduce((sum, leg) => sum + leg.meters, 0)
      : null
    : current.leg === "all"
      ? journey.planned.outboundMeters === null ||
        journey.planned.returnMeters === null
        ? null
        : journey.planned.outboundMeters + journey.planned.returnMeters
      : current.leg === "outbound"
        ? journey.planned.outboundMeters
        : journey.planned.returnMeters;
  const partialPlannedDistance =
    !observed &&
    current.leg === "all" &&
    (journey.planned.outboundMeters === null) !==
      (journey.planned.returnMeters === null);
  const partialDistanceMessage = partialPlannedDistance
    ? journey.planned.outboundMeters === null
      ? "A distância prevista de ida não está disponível. Selecione Volta para consultar o trecho conhecido."
      : "A distância prevista de volta não está disponível. Selecione Ida para consultar o trecho conhecido."
    : null;
  const segmentButtons = (
    group: string,
    values: [string, string][],
    selected: string,
  ) =>
    `<div class="crun-trip-segment" role="group" aria-label="${group === "source" ? "Origem do trajeto" : "Trecho da viagem"}">${values.map(([id, label]) => `<button type="button" data-action="journey-${group}" data-id="${id}" aria-pressed="${selected === id}">${label}</button>`).join("")}</div>`;
  const moments: [string, string | null][] = [
    ["Saiu da loja", journey.timeline.dispatchedAt],
    ["Chegou", journey.timeline.arrivedAt],
    ["Entregue", journey.timeline.deliveredAt],
    ["Avisou que voltou", journey.timeline.reportedReturnAt],
    ["Volta confirmada pela loja", journey.timeline.returnedAt],
  ];
  const durationStart = journey.timeline.dispatchedAt
    ? Date.parse(journey.timeline.dispatchedAt)
    : NaN;
  const durationEndText =
    journey.timeline.reportedReturnAt ?? journey.timeline.returnedAt;
  const durationEnd = durationEndText ? Date.parse(durationEndText) : NaN;
  const minutes =
    Number.isFinite(durationStart) &&
    Number.isFinite(durationEnd) &&
    durationEnd >= durationStart
      ? Math.round((durationEnd - durationStart) / 60000)
      : null;
  const noMap =
    observed && !points
      ? "Ainda não há posições registradas neste trecho."
      : "A imagem do mapa não carregou. Os dados da viagem continuam disponíveis.";
  // O VALOR DESTA ENTREGA, do historico que a view ja trouxe — sem ele, o
  // bloco diz "a calcular", nunca um zero.
  const entry = state.view?.history.find(
    (item) => item.deliveryId === journey.deliveryId,
  );
  const pay =
    entry === undefined
      ? null
      : entry.payCents === null
        ? null
        : formatMoney(entry.payCents);
  const serverMs = state.view
    ? serverNowMs(state.view, state.receivedAt, state.receivedAt)
    : NaN;
  const day = dayTitle(
    Date.parse(journey.timeline.dispatchedAt ?? ""),
    serverMs,
    options,
  );
  const legName =
    current.leg === "all"
      ? "ida e volta"
      : current.leg === "outbound"
        ? "ida"
        : "volta";
  return (
    `<main class="crun-main crun-trip" data-key="trip:${esc(current.id)}">` +
    (current.error
      ? `<p class="crun-trip-warning" role="status">${esc(current.error)}</p>`
      : "") +
    `<figure class="crun-trip-map">` +
    (imageUrl
      ? `<img data-journey-map src="${esc(imageUrl)}" alt="Mapa de ${legName}: ${observed ? "posições registradas pelo GPS" : "percurso previsto"}" width="640" height="400" referrerpolicy="origin" decoding="async"/>`
      : current.mapFailed || (observed && !points)
        ? `<div class="crun-trip-map__empty"><p>${noMap}</p></div>`
        : "") +
    // AS ETIQUETAS DO MAPA SAO OS FILTROS (Portal v2): "— Ida" mostra so a
    // ida, "— Volta" so a volta, e tocar de novo volta a tudo.
    `<figcaption class="crun-trip-segment--legs" role="group" aria-label="Trecho da viagem">` +
    `<button type="button" class="crun-trip-chip" data-leg="out" data-action="journey-leg" data-id="outbound" aria-pressed="${current.leg === "outbound"}">${ct.trip.out}</button>` +
    `<button type="button" class="crun-trip-chip" data-leg="back" data-action="journey-leg" data-id="returning" aria-pressed="${current.leg === "returning"}">${ct.trip.back}</button>` +
    `</figcaption>` +
    `<span class="crun-trip-map__label">${imageUrl ? (observed ? "trajeto registrado · imagem Mapbox" : "rota prevista · imagem Mapbox") : ct.trip.noMap}</span>` +
    `</figure>` +
    `<div class="crun-trip-route__head"><p>${esc([journey.code, day].filter(Boolean).join(" · "))}</p><h2>${esc(journey.neighborhood ?? "Seu percurso")}</h2></div>` +
    segmentButtons(
      "source",
      [
        ["planned", "Previsto"],
        ["observed", "Meu trajeto"],
      ],
      current.source,
    ) +
    `<div class="crun-trip-metrics">` +
    `<div><b${pay === null ? ' data-tone="warn"' : ""}>${esc(pay ?? ct.runs2.noValue)}</b><span>${ct.trip.pay}</span></div>` +
    `<div><b>${distance === null ? "—" : esc(formatKm(distance / 1000))}</b><span>${observed ? "registrado" : current.leg === "all" ? ct.trip.km : legName}</span></div>` +
    `<div><b>${minutes === null ? "—" : `${minutes} min`}</b><span>${minutes === null ? ct.trip.running : ct.trip.dur}</span></div>` +
    `</div>` +
    (partialDistanceMessage
      ? `<p class="crun-trip-caption">${partialDistanceMessage}</p>`
      : "") +
    `<section class="crun-timeline crun-trip-timeline"><p class="crun-eyebrow">Linha do tempo</p><ol>${moments
      .map(
        ([label, at]) =>
          `<li data-reached="${Boolean(at)}" data-complete="${Boolean(at)}"><i aria-hidden="true"></i><span>${label}</span><time>${esc(formatTime(at, options) || "—")}</time></li>`,
      )
      .join("")}</ol></section>` +
    `<p class="crun-trip-note">${
      observed
        ? `O GPS registra apenas os trechos recebidos: ${points} ${points === 1 ? "posição" : "posições"}${gaps ? ` · ${gaps} ${gaps === 1 ? "interrupção" : "interrupções"}` : ""}${legs.some((leg) => leg.limited) ? " · limite de registro atingido" : ""}. Ao abrir Maps ou Waze, bloquear a tela ou ficar sem conexão, o registro pode pausar. ${journey.observed.expiresAt ? `Trajeto disponível até ${esc(new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", ...options }).format(new Date(journey.observed.expiresAt)))}.` : "Ative o registro em Ajustes para as próximas viagens."}`
        : pay === null && entry
          ? "A distância desta entrega ainda não foi medida. O valor aparece quando a rota for registrada."
          : "A distância é informativa. O pagamento segue a regra combinada com a loja, mostrada em Corridas. Numa rota com várias entregas, a volta à loja fica na última entrega, sem contar duas vezes."
    }</p>` +
    `</main>`
  );
}
