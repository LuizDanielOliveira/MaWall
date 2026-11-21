/**
 * AS LEITURAS DA ABA RELATORIOS que nao sao de um dia so.
 *
 * Vendas, pedidos e mais vendidos sao as MESMAS rotas da aba Hoje
 * (`ownerApi.channels`/`productSales`), mas num intervalo `from..to`. No
 * periodo "Hoje" (`from === to`) a chave e a mesma da aba Hoje: um cache so,
 * a tela nao le duas vezes o mesmo numero. O ritmo da venda (barras e frase)
 * vem de `pace-api.ts`, que as duas abas dividem.
 *
 * Pagamento e producao NAO aceitam marca (o servidor recusa o campo,
 * `BrandReportQueryDto`): sao da casa inteira, e a tela diz isso.
 *
 * Chaves com o prefixo `report`, que o tempo real ja invalida (conta,
 * pagamento, caixa e estoque). Pedido novo nao invalida `report`: a aba renova
 * por intervalo, como a aba Hoje.
 */
import {
  apiFetch,
  type ChannelsReport,
  type PaymentsReport,
  type ProductionReport,
  type ProductsReport,
} from "../../lib/api";
import { ownerKeys, type OwnerBrandFilter, type OwnerReadOptions } from "../owner-api";

/** Intervalo inclusive em dias da filial (`AAAA-MM-DD`). */
export type ReportRange = { from: string; to: string };

const brandQuery = (range: ReportRange, brandId: OwnerBrandFilter) => ({
  from: range.from,
  to: range.to,
  brandId: brandId ?? undefined,
});

export const reportsApi = {
  /** `GET /reports/channels` (`report.view`): total, pedidos, cancelados e custo por canal. */
  channels(range: ReportRange, brandId: OwnerBrandFilter, options?: OwnerReadOptions) {
    return apiFetch<ChannelsReport>("/reports/channels", {
      query: brandQuery(range, brandId),
      signal: options?.signal,
    });
  },

  /** `GET /reports/products` (`report.view`): por produto, pela conta fechada. */
  products(range: ReportRange, brandId: OwnerBrandFilter, options?: OwnerReadOptions) {
    return apiFetch<ProductsReport>("/reports/products", {
      query: brandQuery(range, brandId),
      signal: options?.signal,
    });
  },

  /** `GET /reports/payments` (`report.view`): a casa inteira, sem marca. */
  payments(range: ReportRange, options?: OwnerReadOptions) {
    return apiFetch<PaymentsReport>("/reports/payments", {
      query: { from: range.from, to: range.to },
      signal: options?.signal,
    });
  },

  /** `GET /reports/production` (`report.view`): preparo e atrasados, sem marca. */
  production(range: ReportRange, options?: OwnerReadOptions) {
    return apiFetch<ProductionReport>("/reports/production", {
      query: { from: range.from, to: range.to },
      signal: options?.signal,
    });
  },
};

export const reportsKeys = {
  /** Um dia so: a MESMA chave da aba Hoje (mesma rota, mesma resposta). */
  channels: (range: ReportRange, brandId: OwnerBrandFilter) =>
    range.from === range.to
      ? ownerKeys.channels(range.to, brandId)
      : (["report", "owner", "channels-range", range.from, range.to, brandId ?? "all"] as const),
  products: (range: ReportRange, brandId: OwnerBrandFilter) =>
    range.from === range.to
      ? ownerKeys.productSales(range.to, brandId)
      : (["report", "owner", "products-range", range.from, range.to, brandId ?? "all"] as const),
  payments: (range: ReportRange) =>
    ["report", "owner", "payments", range.from, range.to] as const,
  production: (range: ReportRange) =>
    ["report", "owner", "production", range.from, range.to] as const,
};
