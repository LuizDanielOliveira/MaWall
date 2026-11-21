/**
 * AS LEITURAS E ESCRITAS DO CARDAPIO (aba Cardapio e folha do produto), finas
 * sobre `apiFetch`, no estilo de `owner-api.ts`: uma funcao por rota e a chave
 * de idempotencia vinda de quem chama (uma por INTENCAO).
 *
 * Todas as escritas sao `product.manage` e mandam SO o campo que mudou:
 *  - `PATCH /products/:id/availability {isAvailable}`: a chave de venda;
 *  - `PATCH /products/:id {priceCents}`: o preco. O servidor monta o `data` so
 *    com os campos presentes no corpo (`products.service.ts`, `update()`: "if
 *    (dto.priceCents !== undefined) data.priceCents = ..."), entao etiquetas,
 *    meio a meio, foto e o "preco de antes" ficam como estavam;
 *  - `PATCH /modifier-groups/:id/modifiers/:modifierId {priceCents | isActive}`:
 *    preco e pausa de um sabor.
 *
 * CHAVES DE CONSULTA nos prefixos que o tempo real ja invalida em todo evento
 * de cardapio (`products`, `modifier-groups`) e de venda (`report`).
 */
import { apiFetch, type Modifier, type ModifierGroup, type Product, type ProductsReport } from "../../lib/api";
import type { OwnerReadOptions, OwnerWriteOptions } from "../owner-api";

export const menuApi = {
  /** `GET /modifier-groups` (`product.view`): todos os grupos com as opcoes (sem paginacao). */
  groups(options?: OwnerReadOptions) {
    return apiFetch<ModifierGroup[]>("/modifier-groups", { signal: options?.signal });
  },

  /** `GET /products/:id` (`product.view`): o preco de agora, antes do Desfazer. */
  product(id: string, options?: OwnerReadOptions) {
    return apiFetch<Product>(`/products/${encodeURIComponent(id)}`, { signal: options?.signal });
  },

  /** `GET /modifier-groups/:id` (`product.view`): o preco de agora do sabor, antes do Desfazer. */
  group(id: string, options?: OwnerReadOptions) {
    return apiFetch<ModifierGroup>(`/modifier-groups/${encodeURIComponent(id)}`, { signal: options?.signal });
  },

  /** `GET /reports/products?from&to` (`report.view`): vendidos por produto no periodo. */
  sales(from: string, to: string, options?: OwnerReadOptions) {
    return apiFetch<ProductsReport>("/reports/products", { query: { from, to }, signal: options?.signal });
  },

  /** A chave de venda do produto. */
  setAvailability(id: string, isAvailable: boolean, options: OwnerWriteOptions) {
    return apiFetch<Product>(`/products/${encodeURIComponent(id)}/availability`, {
      method: "PATCH",
      body: { isAvailable },
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  /** O preco do produto (SO `priceCents` no corpo). */
  setPrice(id: string, priceCents: number, options: OwnerWriteOptions) {
    return apiFetch<Product>(`/products/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { priceCents },
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  /** Preco ou pausa de um sabor (SO o campo que mudou no corpo). */
  updateFlavor(
    groupId: string,
    modifierId: string,
    change: { priceCents: number } | { isActive: boolean },
    options: OwnerWriteOptions,
  ) {
    return apiFetch<Modifier>(
      `/modifier-groups/${encodeURIComponent(groupId)}/modifiers/${encodeURIComponent(modifierId)}`,
      {
        method: "PATCH",
        body: change,
        idempotencyKey: options.idempotencyKey,
        signal: options.signal,
      },
    );
  },
};

export const menuKeys = {
  groups: () => ["modifier-groups", "owner", "list"] as const,
  /** Vendidos de um periodo (o dia e os 7 dias), toda a casa. */
  sales: (from: string, to: string) => ["report", "owner", "products-range", from, to] as const,
};
