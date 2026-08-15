import type { KdsSnapshot } from "./kds-model";

/**
 * Duas decisoes do KDS que precisam ser exercitadas por teste de verdade, nao
 * so lidas no fonte: a praca travada pela URL (?station=) e a fila que a tela
 * NAO pode derivar.
 *
 * Modulo proprio e sem import de runtime de proposito — `kds-model.ts` puxa
 * utilitarios de producao e por isso nao carrega direto no `node --test`.
 */

export type KdsPinnedStationResolution = {
  /** Praca em vigor para filtro e som; null quando a URL nao pinou nada. */
  stationId: string | null;
  /** A praca da URL casou com alguma praca presente na fila exibida. */
  known: boolean;
};

/**
 * Resolve `?station=` (id OU nome) contra as pracas presentes na fila.
 *
 * Quando nao casa, o filtro CONTINUA valendo — um monitor travado na Grelha
 * nao pode passar a mostrar comida da Fritadeira porque a praca foi renomeada.
 * O que muda e `known: false`: a tela fica obrigada a avisar que a praca nao
 * foi encontrada, em vez de exibir fila vazia, sem som e sem saida.
 */
export function resolvePinnedStation(
  pinnedStation: string | null | undefined,
  stations: { id: string; name: string }[],
): KdsPinnedStationResolution {
  if (!pinnedStation) return { stationId: null, known: false };
  const normalized = pinnedStation.trim().toLowerCase();
  const match = stations.find(
    (station) =>
      station.id.toLowerCase() === normalized ||
      station.name.toLowerCase() === normalized,
  );
  return { stationId: match?.id ?? pinnedStation, known: match !== undefined };
}

/**
 * Snapshot de uma fila que a tela NAO pode derivar.
 *
 * Existe para um caso so: sessao sem filial ativa (branchId null). Sem a
 * regionalizacao da filial nao ha locale para ordenar as pracas, e o board
 * prefere devolver vazio explicito a inventar um idioma. Quem recebe este
 * valor renderiza o aviso de "sem filial" — nunca uma fila vazia.
 */
export const EMPTY_KDS_SNAPSHOT: KdsSnapshot = {
  tickets: [],
  counts: {
    open: 0,
    preparing: 0,
    ready: 0,
    late: 0,
    nearLate: 0,
    activeItems: 0,
    averageMinutes: 0,
  },
  pressure: { level: "low", score: 0, detailParts: [], stations: [] },
  stations: [],
  passOrders: [],
};
