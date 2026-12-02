import type { Product } from "../../../../../lib/api";
import type { CasaContexto, CasaTexto } from "../../casa-contexto";

/*
 * O valor da parte "Preparo" na lista "Partes deste produto" (conceito 4.3):
 * "Cozinha, 25 min". A praca e a propria do produto, senao a padrao para onde
 * ele vai (`fallbackStation`, o que o servidor diz); sem nenhuma praca ligada,
 * o produto nao vende e a parte diz isso. Servico nao vai para a cozinha.
 * Puro e pequeno: mora no pedaco principal.
 * Comentario sem acento (catraca de i18n).
 */
export function valorPreparo(produto: Product, ctx: CasaContexto): CasaTexto | null {
  if (produto.type === "SERVICE") return { key: "cardapio.casa.produto.valor.servico" };
  const propria = produto.kitchenStationId ? ctx.data.stations.find((praca) => praca.id === produto.kitchenStationId) : undefined;
  const nome = propria?.name ?? produto.kitchenStation?.name ?? produto.fallbackStation?.name ?? null;
  if (!nome) return produto.fallbackStation === null || !ctx.data.stations.some((praca) => praca.isActive) ? { key: "cardapio.casa.produto.valor.preparoSemPraca" } : null;
  const minutos = produto.preparationTimeMinutes;
  return typeof minutos === "number" && minutos > 0
    ? { key: "cardapio.casa.produto.valor.preparo", params: { praca: nome, minutos } }
    : { key: "cardapio.casa.produto.valor.preparoSemTempo", params: { praca: nome } };
}
