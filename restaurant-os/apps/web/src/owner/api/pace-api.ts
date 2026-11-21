/**
 * O RITMO DA VENDA: `GET /reports/sales-pace` (`report.view`), a leitura que a
 * aba Hoje (comparacao "ate esta hora" e a curva do dia) e a aba Relatorios
 * (barras do periodo com a marca do periodo anterior) dividem. Um arquivo so
 * para as duas, e UMA chave de consulta por (periodo, marca): quem abre Hoje e
 * depois Relatorios no periodo "Hoje" le do mesmo cache.
 *
 * O contrato e o do servidor (`services/api/src/reports/reports.service.ts`,
 * `salesPace`, com a explicacao completa no comentario de la). Em resumo:
 *  - `today`: baldes por HORA do dia de calendario da filial. `current.buckets`
 *    vai da hora da primeira venda (de hoje ou do dia comparado) ate a hora de
 *    agora; `previous.buckets` e o mesmo dia da semana passada, INTEIRO.
 *  - `7d` / `30d`: baldes por DIA da filial; `previous` sao os N dias
 *    imediatamente antes.
 *  - `previous.totalUntilSameTimeCents`: quanto o periodo anterior tinha
 *    vendido ate o MESMO horario local de agora. E com ele que se compara o
 *    periodo em andamento; `previous.totalCents` e o periodo anterior inteiro.
 *  - `start` de cada balde e um instante ISO (UTC): a hora ou o dia LOCAL sai
 *    dele com o `timeZone` da resposta, nunca com o fuso do aparelho.
 *
 * A soma de `current.buckets` fecha no centavo com `channels.totals` do mesmo
 * dia e da mesma marca (mesma regra de venda no servidor).
 */
import { apiFetch } from "../../lib/api";
import type { OwnerBrandFilter, OwnerReadOptions } from "../owner-api";

export type PacePeriod = "today" | "7d" | "30d";

export type PaceBucket = {
  /** Inicio do balde (hora cheia ou meia-noite local), em ISO/UTC. */
  start: string;
  revenueCents: number;
  orders: number;
};

export type SalesPace = {
  /** O relogio do servidor quando a resposta foi montada (ISO/UTC). */
  asOf: string;
  /** Fuso da filial (IANA), para ler `start` e `asOf` como hora local. */
  timeZone: string;
  period: PacePeriod;
  bucket: "hour" | "day";
  current: {
    buckets: PaceBucket[];
    totalCents: number;
    orders: number;
  };
  previous: {
    buckets: PaceBucket[];
    totalCents: number;
    orders: number;
    totalUntilSameTimeCents: number;
    ordersUntilSameTime: number;
  };
};

export const paceApi = {
  salesPace(period: PacePeriod, brandId: OwnerBrandFilter, options?: OwnerReadOptions) {
    return apiFetch<SalesPace>("/reports/sales-pace", {
      query: { period, brandId: brandId ?? undefined },
      signal: options?.signal,
    });
  },
};

/**
 * Prefixo `report`: o tempo real ja invalida em conta, pagamento, caixa e
 * estoque. Pedido novo NAO invalida `report`; quem mostra venda ao vivo renova
 * por intervalo, como `tabs/today/use-today-data.ts`.
 */
export const paceKeys = {
  salesPace: (period: PacePeriod, brandId: OwnerBrandFilter) =>
    ["report", "owner", "sales-pace", period, brandId ?? "all"] as const,
};
