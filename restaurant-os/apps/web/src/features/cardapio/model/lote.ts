import type { Product } from "../../../lib/api";
import type { BulkAction, BulkItem, Change } from "./historico";

/*
 * MARCAR VARIOS (onda 3): quem entra em cada acao, o antes e o depois de cada
 * produto e o contrario de cada lote.
 * - Pausar, voltar a vender e tirar do cardapio vao pela rota de lote do
 *   servidor (PATCH /products/bulk), ate 100 por vez, atomica por lote. O
 *   servidor recusa o lote INTEIRO de "voltar a vender" se houver produto
 *   fora do cardapio (products.service.ts): esses saem antes.
 * - Reajuste, trocar categoria e trocar estacao sao N chamadas de um produto
 *   (o lote do servidor so aceita UM preco para todos), 4 de cada vez, e a
 *   falha vem com o nome do produto.
 * - Por de volta (Prato, 29/11) e o tempo de preparo em lote tambem sao N
 *   chamadas: a rota de lote nao tem "ativar" nem tempo. Por de volta so pega
 *   quem esta fora do cardapio e volta PAUSADO, para o dono conferir antes de
 *   vender ("Pos 37 de volta, pausados").
 * Comentario sem acento (catraca de i18n).
 */

export const BULK_BATCH = 100;
export const POOL_SIZE = 4;

export type ServerBulkAction = "pause" | "resume" | "deactivate";

/**
 * As acoes de lote da casa. "restore" e "prep" tambem entram no historico
 * (`BulkAction` de `historico.ts`); a uniao daqui deixa este arquivo valer
 * antes e depois de o historico conhece-las.
 */
export type LoteAcao = BulkAction | "restore" | "prep";

/** O tempo de preparo que o lote aceita, em minutos (o passo da Producao vai de 1 a 240). */
export const TEMPO_MIN = 1;
export const TEMPO_MAX = 240;

export function chunk<T>(list: readonly T[], size = BULK_BATCH): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < list.length; start += size) out.push(list.slice(start, start + size));
  return out;
}

/** Fora do cardapio nao entra em pausar, voltar a vender nem tirar (ja esta fora). */
export function splitForBulk(products: readonly Product[]): { targets: Product[]; skipped: Product[] } {
  const targets: Product[] = [];
  const skipped: Product[] = [];
  for (const product of products) (product.isActive ? targets : skipped).push(product);
  return { targets, skipped };
}

/** O tempo do lote e um inteiro de minutos dentro do passo (a ultima porta antes de gravar). */
export function tempoDeLoteValido(value: number | string | null | undefined): boolean {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) return false;
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= TEMPO_MIN && minutes <= TEMPO_MAX;
}

/** O estado que a acao deixa num produto. */
export function afterOf(action: LoteAcao, value?: number | string | null): Change {
  if (action === "pause") return { isActive: true, isAvailable: false };
  if (action === "resume") return { isActive: true, isAvailable: true };
  if (action === "deactivate") return { isActive: false, isAvailable: false };
  if (action === "restore") return { isActive: true, isAvailable: false };
  if (action === "price") return { priceCents: Number(value) };
  if (action === "prep") return { preparationTimeMinutes: Number(value) };
  if (action === "category") return { categoryId: typeof value === "string" ? value : null };
  return { kitchenStationId: typeof value === "string" ? value : null };
}

const NULLABLE = new Set<keyof Change>(["categoryId", "kitchenStationId", "preparationTimeMinutes"]);

function pick(product: Product, change: Change): Change {
  const before: Record<string, unknown> = {};
  for (const key of Object.keys(change) as (keyof Change)[])
    before[key] = NULLABLE.has(key) ? (product[key] ?? null) : product[key];
  return before as Change;
}

function differs(before: Change, after: Change): boolean {
  return (Object.keys(after) as (keyof Change)[]).some((key) => (before[key] ?? null) !== (after[key] ?? null));
}

/** Os produtos que mudam de fato, com o antes e o depois de cada um. */
export function bulkItems(
  products: readonly Product[],
  action: LoteAcao,
  valueOf: (product: Product) => number | string | null | undefined = () => undefined,
): BulkItem[] {
  const items: BulkItem[] = [];
  for (const product of products) {
    // Por de volta so mexe em quem esta fora: o que ja esta no cardapio fica como esta (nunca pausa quem vende).
    if (action === "restore" && product.isActive) continue;
    const after = afterOf(action, valueOf(product));
    const before = pick(product, after);
    if (differs(before, after)) items.push({ productId: product.id, productName: product.name, before, after });
  }
  return items;
}

/** Roda `fn` em cada item, no maximo `limit` ao mesmo tempo; o resultado fica na ordem dos itens. */
export async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = { status: "fulfilled", value: await fn(items[index]) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}

/** Pausar e voltar a vender se desfazem num lote atomico; o resto, um produto por vez. */
export function isAtomicUndo(action: LoteAcao): boolean {
  return action === "pause" || action === "resume";
}

export type BulkInverse =
  | { mode: "atomic"; action: "pause" | "resume"; ids: string[] }
  | { mode: "many"; calls: { item: BulkItem; body: Change }[] };

/** O contrario de um lote, a partir do "antes" de cada produto. */
export function bulkInverse(bulk: { action: LoteAcao; items: readonly BulkItem[] }): BulkInverse {
  const ids = bulk.items.map((item) => item.productId);
  if (bulk.action === "pause") return { mode: "atomic", action: "resume", ids };
  if (bulk.action === "resume") return { mode: "atomic", action: "pause", ids };
  return {
    mode: "many",
    calls: bulk.items.map((item) => {
      if (bulk.action === "deactivate")
        return { item, body: { isActive: true, isAvailable: Boolean(item.before.isAvailable) } };
      // Voltar para fora basta `isActive: false`: o servidor zera a disponibilidade junto (como a inversa de um produto so).
      if (bulk.action === "restore") return { item, body: { isActive: false } };
      if (bulk.action === "price") return { item, body: { priceCents: item.before.priceCents ?? 0 } };
      if (bulk.action === "prep") return { item, body: { preparationTimeMinutes: item.before.preparationTimeMinutes ?? null } };
      if (bulk.action === "category") return { item, body: { categoryId: item.before.categoryId ?? null } };
      return { item, body: { kitchenStationId: item.before.kitchenStationId ?? null } };
    }),
  };
}
