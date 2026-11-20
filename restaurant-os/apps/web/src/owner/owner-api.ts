/**
 * AS LEITURAS E ESCRITAS DO APP DO DONO, finas e tipadas sobre `apiFetch`.
 *
 * Regras (o teste `owner-app-wiring-contract` cobra parte delas):
 *  - So `apiFetch` e `import type` de `lib/api`. O OBJETO `api` viaja no fecho
 *    de toda rota do painel; metodo novo nele cobra bytes de todo mundo.
 *  - Uma funcao por rota. Quem precisar de rota nova acrescenta a sua aqui
 *    (e a chave em `ownerKeys`), sem mexer nas outras.
 *  - CHAVES DE CONSULTA com o prefixo que o tempo real JA invalida
 *    (`realtime/realtime-query-router.ts`): `report` (conta, pagamento, caixa
 *    e estoque), `orders` (todo evento de pedido), `operational-alerts` e
 *    `operational-alerts-summary` (avisos), `products` (cardapio) e
 *    `storefront-brands` (a mesma chave da lente do painel). Chave fora desses
 *    prefixos nunca e renovada pelo socket.
 *  - MUTACAO: uma `Idempotency-Key` por INTENCAO, repetida em cada nova
 *    tentativa da MESMA intencao. O `apiFetch` inventa uma por chamada quando
 *    nao recebe; aqui ela vem de `ownerIntentKey()` guardada por quem chama
 *    (ex.: no `useRef` do botao) e so troca quando a pessoa muda o pedido.
 *
 * Exemplo de mutacao para as proximas ondas:
 *
 *   const intent = useRef(ownerIntentKey());
 *   await ownerApi.acknowledgeAlert(id, { idempotencyKey: intent.current });
 *   // falhou e a pessoa tocou "Tentar de novo": MESMA chave.
 *   // deu certo, ou a pessoa mudou o que pediu: intent.current = ownerIntentKey();
 */
import {
  apiFetch,
  type AlertSummary,
  type ChannelsReport,
  type OperationalAlert,
  type OrdersSummary,
  type Product,
  type ProductsReport,
  type StorefrontBrand,
} from "../lib/api";

type FetchOptions = NonNullable<Parameters<typeof apiFetch>[1]>;

/** O que toda leitura aceita: o sinal de cancelamento do React Query. */
export type OwnerReadOptions = { signal?: AbortSignal };

/** O que toda escrita aceita: a chave da intencao (obrigatoria) e o sinal. */
export type OwnerWriteOptions = { idempotencyKey: string; signal?: AbortSignal };

/** `null` = todas as marcas; `"none"` = loja principal. */
export type OwnerBrandFilter = string | null;

/** Uma chave nova por INTENCAO de escrita (nao por tentativa). */
export function ownerIntentKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function read<T>(path: string, query: FetchOptions["query"], options?: OwnerReadOptions) {
  return apiFetch<T>(path, { query, signal: options?.signal });
}

function write<T>(
  path: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  body: unknown,
  options: OwnerWriteOptions,
) {
  return apiFetch<T>(path, {
    method,
    body,
    idempotencyKey: options.idempotencyKey,
    signal: options.signal,
  });
}

/** O dia do relatorio: `from=to=` o dia da FILIAL (`AAAA-MM-DD`). */
export type OwnerDay = string;

export const ownerApi = {
  /** `GET /reports/channels` (`report.view`): total, pedidos, por canal e por marca. */
  channels(day: OwnerDay, brandId: OwnerBrandFilter, options?: OwnerReadOptions) {
    return read<ChannelsReport>(
      "/reports/channels",
      { from: day, to: day, brandId: brandId ?? undefined },
      options,
    );
  },

  /** `GET /reports/products` (`report.view`): por produto, ordenado por faturamento. */
  productSales(day: OwnerDay, brandId: OwnerBrandFilter, options?: OwnerReadOptions) {
    return read<ProductsReport>(
      "/reports/products",
      { from: day, to: day, brandId: brandId ?? undefined },
      options,
    );
  },

  /** `GET /orders/summary` (`order.view`): `activeByOrigin` e o "em andamento". */
  ordersSummary(brandId: OwnerBrandFilter, options?: OwnerReadOptions) {
    return read<OrdersSummary>(
      "/orders/summary",
      { brandId: brandId ?? undefined },
      options,
    );
  },

  /** `GET /operational-alerts?status=OPEN` (`alert.view`): critico primeiro. */
  openAlerts(options?: OwnerReadOptions) {
    return read<OperationalAlert[]>("/operational-alerts", { status: "OPEN" }, options);
  },

  /** `GET /operational-alerts/summary` (`alert.view`): o numero do sino. */
  alertsSummary(options?: OwnerReadOptions) {
    return read<AlertSummary>("/operational-alerts/summary", undefined, options);
  },

  /** `GET /products` (`product.view`): o cardapio inteiro (foto em `imageUrl`). */
  products(options?: OwnerReadOptions) {
    return read<Product[]>("/products", undefined, options);
  },

  /** `GET /v1/storefront/brands` (`branch.manage`): marcas com logo e capa. */
  brands(options?: OwnerReadOptions) {
    return read<StorefrontBrand[]>("/v1/storefront/brands", undefined, options);
  },

  /** `PATCH /operational-alerts/:id/acknowledge` (`alert.manage`): "Estou cuidando". */
  acknowledgeAlert(id: string, options: OwnerWriteOptions) {
    return write<OperationalAlert>(
      `/operational-alerts/${encodeURIComponent(id)}/acknowledge`,
      "PATCH",
      undefined,
      options,
    );
  },
};

/**
 * As chaves de consulta do app. O PRIMEIRO item e o prefixo que o tempo real
 * invalida; o segundo (`"owner"`) separa estas leituras das do painel com o
 * mesmo prefixo, para um formato de dado nunca cruzar com outro no cache.
 *
 * Renovar na mao (ex.: ao voltar para o app) e chave por chave, exata:
 *   queryClient.invalidateQueries({ queryKey: ownerKeys.openAlerts(), exact: true });
 * (veja `tabs/today/use-today-data.ts`). Nao ha prefixo comum do app: cada
 * chave mora no prefixo que o tempo real conhece.
 */
export const ownerKeys = {
  channels: (day: OwnerDay, brandId: OwnerBrandFilter) =>
    ["report", "owner", "channels", day, brandId ?? "all"] as const,
  productSales: (day: OwnerDay, brandId: OwnerBrandFilter) =>
    ["report", "owner", "products", day, brandId ?? "all"] as const,
  ordersSummary: (brandId: OwnerBrandFilter) =>
    ["orders", "owner", "summary", brandId ?? "all"] as const,
  openAlerts: () => ["operational-alerts", "owner", "open"] as const,
  alertsSummary: () => ["operational-alerts-summary", "owner"] as const,
  products: () => ["products", "owner", "list"] as const,
  /** A MESMA chave da lente do painel: logo trocado la aparece aqui. */
  brands: (branchId: string | null) => ["storefront-brands", branchId] as const,
};
