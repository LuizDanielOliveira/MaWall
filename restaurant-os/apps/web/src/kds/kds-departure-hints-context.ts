import { createContext } from "react";
import type { KdsDepartureHint } from "./kds-departure-hints";

/**
 * As dicas de saida por `orderId`, do board para o cartao do ticket. Contexto
 * em vez de prop porque o cartao e montado por quatro vistas (colunas, fluxo,
 * foco, passe) e nenhuma delas tem opiniao sobre a dica: passar a prop por
 * todas seria quatro copias do mesmo fio. O mapa vazio e o padrao — sem
 * board (testes, previas) nao ha selo.
 */
export const EMPTY_DEPARTURE_HINTS: ReadonlyMap<string, KdsDepartureHint> =
  new Map();

export const KdsDepartureHintsContext = createContext<
  ReadonlyMap<string, KdsDepartureHint>
>(EMPTY_DEPARTURE_HINTS);
