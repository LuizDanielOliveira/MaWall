import type { AppState } from "./state.ts";
import { formatKm, formatTime, type FormatOptions } from "./model.ts";
import { buildJourneyMapUrl } from "./journey-map.ts";

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );

export function renderJourney(
  state: AppState,
  options: FormatOptions,
  mapToken: string | null,
  dark: boolean,
): string {
  const current = state.journey;
  if (!current) return "";
  const head = `<header class="crun-trip-head"><button class="crun-trip-back" type="button" data-action="journey-close" aria-label="Voltar para minhas entregas">←</button><div><p class="crun-kicker">Minha viagem</p><h1>${escape(current.data?.code ?? "Detalhes da entrega")}</h1></div></header>`;
  if (!current.data)
    return (
      head +
      `<main class="crun-main crun-trip"><section class="crun-card crun-trip-message" role="status"><h2>${current.error ? "Não consegui abrir a viagem" : "Buscando seu trajeto…"}</h2><p>${escape(current.error ?? "As informações vêm do registro desta entrega.")}</p>${current.error ? '<button class="crun-btn" type="button" data-action="journey-retry">Tentar novamente</button>' : ""}</section></main>`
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
    ["Saiu para a entrega", journey.timeline.dispatchedAt],
    ["Chegou ao destino", journey.timeline.arrivedAt],
    ["Entrega relatada", journey.timeline.deliveredAt],
    ["Volta relatada", journey.timeline.reportedReturnAt],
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
  return (
    head +
    `<main class="crun-main crun-trip">` +
    (current.error
      ? `<p class="crun-trip-warning" role="status">${escape(current.error)}</p>`
      : "") +
    `<section class="crun-card crun-trip-route"><div class="crun-trip-route__head"><div><p class="crun-kicker">Ida e volta</p><h2>${escape(journey.neighborhood ?? "Seu percurso")}</h2></div><span class="crun-trip-tag">${observed ? "GPS registrado" : "Rota prevista"}</span></div>` +
    segmentButtons(
      "source",
      [
        ["planned", "Previsto"],
        ["observed", "Meu trajeto"],
      ],
      current.source,
    ) +
    `<figure class="crun-trip-map">${imageUrl ? `<img data-journey-map src="${escape(imageUrl)}" alt="Mapa de ${current.leg === "all" ? "ida e volta" : current.leg === "outbound" ? "ida" : "volta"}: ${observed ? "posições registradas pelo GPS" : "percurso previsto"}" width="640" height="400" referrerpolicy="origin" decoding="async"/>` : `<div class="crun-trip-map__empty"><span aria-hidden="true">↗</span><p>${noMap}</p></div>`}<figcaption><span><i class="crun-trip-dot crun-trip-dot--out"></i>Ida</span><span><i class="crun-trip-dot crun-trip-dot--back"></i>Volta</span><span>A · saída / B · entrega</span></figcaption></figure>` +
    segmentButtons(
      "leg",
      [
        ["all", "Tudo"],
        ["outbound", "Ida"],
        ["returning", "Volta"],
      ],
      current.leg,
    ) +
    `<div class="crun-trip-metrics"><div><b>${distance === null ? "—" : escape(formatKm(distance / 1000))}</b><span>${observed ? "distância registrada" : "distância prevista"}</span></div><div><b>${minutes === null ? "Em andamento" : `${minutes} min`}</b><span>${minutes === null ? "sem retorno relatado" : "da saída ao retorno"}</span></div></div>` +
    (partialDistanceMessage
      ? `<p class="crun-trip-caption">${partialDistanceMessage}</p>`
      : "") +
    `<p class="crun-trip-caption">${observed ? "O GPS registra apenas os trechos recebidos. Ao abrir Maps ou Waze, bloquear a tela ou ficar sem conexão, o registro pode pausar. Lacunas não entram na distância." : "Este é o caminho calculado para a entrega. Ele pode ser diferente do caminho que você fez."}</p>` +
    (observed
      ? `<p class="crun-trip-caption">${points} ${points === 1 ? "posição" : "posições"}${gaps ? ` · ${gaps} ${gaps === 1 ? "interrupção" : "interrupções"}` : ""}${legs.some((leg) => leg.limited) ? " · limite de registro atingido" : ""}. ${journey.observed.expiresAt ? `Trajeto disponível até ${escape(new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", ...options }).format(new Date(journey.observed.expiresAt)))}.` : "Ative o registro em Posição para as próximas viagens."}</p>`
      : "") +
    `</section><section class="crun-card crun-trip-timeline"><h2>Cada etapa da entrega</h2><ol>${moments.map(([label, at]) => `<li data-complete="${Boolean(at)}"><span class="crun-trip-check" aria-hidden="true">${at ? "✓" : "·"}</span><span>${label}</span><time>${escape(formatTime(at, options) || "—")}</time></li>`).join("")}</ol></section>` +
    `<aside class="crun-card crun-trip-info"><h2>Seu registro, com clareza</h2><p>Os quilômetros do GPS ficam no histórico desta viagem. Seu pagamento continua seguindo a regra combinada com a loja, mostrada em Hoje.</p><p>Em uma rota com várias entregas, a volta à loja fica na última entrega, sem contar duas vezes.</p></aside></main>`
  );
}
