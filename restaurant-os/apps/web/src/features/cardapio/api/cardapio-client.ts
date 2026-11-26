import { apiFetch, type Category, type Modifier, type ModifierGroup, type ModifierGroupInput, type ModifierInput } from "../../../lib/api";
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

/*
 * CATEGORIAS E GRUPOS (ondas 7 e 8): o PATCH do servidor e parcial (so mexe
 * no campo enviado), mas o cliente do formulario de antes (`catalogFormApi`)
 * exige o corpo inteiro. Aqui o corpo e so o que mudou.
 * Lojas (`brandIds`/`mainStoreHidden`) so para quem tem `branch.manage`.
 */
export type CategoryPatch = Partial<{
  name: string;
  sortOrder: number;
  isActive: boolean;
  publicNote: string | null;
  isFeatured: boolean;
  brandIds: string[];
  mainStoreHidden: boolean;
}>;

export function patchCategory(token: string, id: string, body: CategoryPatch) {
  return apiFetch<Category>(`/categories/${id}`, { token, method: "PATCH", body });
}

export function createCategory(token: string, body: CategoryPatch & { name: string }) {
  return apiFetch<Category>(`/categories`, { token, method: "POST", body });
}

export function patchGroup(token: string, id: string, body: Partial<ModifierGroupInput>) {
  return apiFetch<ModifierGroup>(`/modifier-groups/${id}`, { token, method: "PATCH", body });
}

export function createGroup(token: string, body: ModifierGroupInput) {
  return apiFetch<ModifierGroup>(`/modifier-groups`, { token, method: "POST", body });
}

export function createModifier(token: string, groupId: string, body: ModifierInput) {
  return apiFetch<Modifier>(`/modifier-groups/${groupId}/modifiers`, { token, method: "POST", body });
}
