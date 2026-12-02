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
 *
 * ONDA F6 (o que o servidor S3 passou a entregar; todo campo novo e OPCIONAL,
 * porque o painel pode subir antes do servidor):
 *  - as tres escritas devolvem `channels` (o que foi para cada canal);
 *  - `expectedPriceCents` no corpo do preco: o Desfazer SEGURO (409
 *    `PRICE_CHANGED` se o preco ja nao e o que esta tela gravou);
 *  - `GET /products?withPriceFrom=true`: o "a partir de" OFICIAL. Pedido SO
 *    pelo cardapio (`productsForMenu`); a lista leve `ownerApi.products()`
 *    da aba Hoje e dos avisos continua sem o parametro.
 * O servidor ANTIGO responde 400 ao parametro e ao campo que nao conhece
 * (`forbidNonWhitelisted`): quem chama cai no jeito de antes.
 *
 * CHAVES DE CONSULTA nos prefixos que o tempo real ja invalida em todo evento
 * de cardapio (`products`, `modifier-groups`) e de venda (`report`).
 */
import { apiFetch, type Modifier, type ModifierGroup, type Product, type ProductsReport } from "../../lib/api";
import { ApiError } from "../../lib/api-error";
import type { OwnerMenuProduct } from "../../lib/owner-menu-model";
import type { OwnerReadOptions, OwnerWriteOptions } from "../owner-api";

/** Um desfecho por conexao e por troca (`products/channel-outcome.ts`). */
export type MenuChannelOutcome = {
  provider: string;
  displayName: string;
  brandId: string | null;
  change: "PRICE" | "AVAILABILITY";
  decision: string;
};

/** O que as escritas devolvem: o item salvo e, no servidor novo, `channels`. */
export type MenuWritten<T> = T & { channels?: MenuChannelOutcome[] };

/**
 * O servidor desta pagina ja recusou `withPriceFrom` (400): ate recarregar,
 * o cardapio pede sem o parametro e usa a reserva do cliente.
 */
let priceFromRefused = false;

/** Para a sonda e os testes: o servidor recusou o parametro nesta pagina? */
export function menuPriceFromRefused() {
  return priceFromRefused;
}

const isBadRequest = (error: unknown) => error instanceof ApiError && error.status === 400;

export const menuApi = {
  /**
   * `GET /products?withPriceFrom=true` (`product.view`): a lista do CARDAPIO,
   * com o "a partir de" oficial em `priceFromCents`. 400 (servidor antigo):
   * repete sem o parametro na mesma chamada e lembra disso ate recarregar.
   */
  async productsForMenu(options?: OwnerReadOptions): Promise<OwnerMenuProduct[]> {
    if (!priceFromRefused) {
      try {
        return await apiFetch<OwnerMenuProduct[]>("/products", {
          query: { withPriceFrom: "true" },
          signal: options?.signal,
        });
      } catch (error) {
        if (!isBadRequest(error)) throw error;
        priceFromRefused = true;
      }
    }
    return apiFetch<OwnerMenuProduct[]>("/products", { signal: options?.signal });
  },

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
    return apiFetch<MenuWritten<Product>>(`/products/${encodeURIComponent(id)}/availability`, {
      method: "PATCH",
      body: { isAvailable },
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  /**
   * O preco do produto (SO `priceCents` no corpo). Com `expectedPriceCents`
   * (o Desfazer): so grava se o preco de agora for esse; senao 409
   * `PRICE_CHANGED` com `currentPriceCents`. Servidor antigo: 400.
   */
  setPrice(id: string, priceCents: number, options: OwnerWriteOptions & { expectedPriceCents?: number }) {
    return apiFetch<MenuWritten<Product>>(`/products/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body:
        options.expectedPriceCents === undefined
          ? { priceCents }
          : { priceCents, expectedPriceCents: options.expectedPriceCents },
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  /**
   * Preco ou pausa de um sabor (SO o campo que mudou no corpo). O Desfazer
   * do preco manda tambem `expectedPriceCents` (mesma regra do produto).
   */
  updateFlavor(
    groupId: string,
    modifierId: string,
    change: { priceCents: number; expectedPriceCents?: number } | { isActive: boolean },
    options: OwnerWriteOptions,
  ) {
    return apiFetch<MenuWritten<Modifier>>(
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
  /**
   * A lista do CARDAPIO (com o "a partir de"), no prefixo `products` que o
   * tempo real invalida; separada da leve `ownerKeys.products()` para um
   * formato nunca cruzar com o outro no cache.
   */
  products: () => ["products", "owner", "menu"] as const,
  groups: () => ["modifier-groups", "owner", "list"] as const,
  /** Vendidos de um periodo (o dia e os 7 dias), toda a casa. */
  sales: (from: string, to: string) => ["report", "owner", "products-range", from, to] as const,
};
