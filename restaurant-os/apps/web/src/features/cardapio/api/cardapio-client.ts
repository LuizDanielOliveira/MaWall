import { apiFetch } from "../../../lib/api";
import type { ServerBulkAction } from "../model/lote";

/*
 * O LOTE DE PRODUTOS do Cardapio novo: PATCH /products/bulk com ate 100 ids,
 * atomico (ou muda todos, ou nenhum). Fora de `api.ts` porque so existe no
 * pedaco da tela nova; o contrato que cruza cliente e servidor
 * (`api-routes-exist-contract`) le este arquivo tambem.
 * A mesma conferencia da tela de antes (`components/menu/catalog-bulk.ts`):
 * resposta parcial ou malformada nunca marca como salvo quem o servidor nao
 * confirmou. Copia e nao import, para o pedaco novo nao dividir modulo com o
 * pedaco do Cardapio de antes.
 * Comentario sem acento (catraca de i18n).
 */

type BulkResponse = { updatedIds: string[]; unchangedIds: string[] };

export async function bulkProducts(token: string, productIds: readonly string[], action: ServerBulkAction): Promise<BulkResponse> {
  if (new Set(productIds).size !== productIds.length) throw new Error("Duplicate catalog product");
  const response = await apiFetch<BulkResponse>(`/products/bulk`, {
    token,
    method: "PATCH",
    body: { productIds: [...productIds], action },
  });
  const updated = Array.isArray(response?.updatedIds) ? response.updatedIds : null;
  const unchanged = Array.isArray(response?.unchangedIds) ? response.unchangedIds : null;
  const confirmed = new Set([...(updated ?? []), ...(unchanged ?? [])]);
  if (!updated || !unchanged || confirmed.size !== productIds.length || productIds.some((id) => !confirmed.has(id)))
    throw new Error("Invalid catalog bulk response");
  return response;
}
