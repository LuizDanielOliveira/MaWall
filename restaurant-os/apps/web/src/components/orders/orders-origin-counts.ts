import type { Order, OrderOrigin, OrderStatus } from "../../lib/api";

/**
 * A CONTAGEM POR ORIGEM DA FAIXA SEGMENTADA -- ou nenhum numero.
 *
 * A faixa chegou a dizer "Todos 0 | iFood 0 | Loja online 0 | Casa 0" ao lado
 * de "Prontos p/ sair 5". Com dados frescos e coerentes isso e impossivel: as
 * tres origens sao TODAS as origens que existem, e o agregado de cada uma
 * inclui o READY. Um zero ao lado de um cinco so sai de consulta que falhou
 * (o react-query guarda o ultimo dado depois de um refetch com erro), que
 * ainda nao respondeu ou que ficou para tras.
 *
 * Numero que a tela nao pode garantir e afirmacao falsa. As origens usam o
 * agregado unico quando completo e coerente. Em APIs antigas, cada consulta
 * precisa responder sem erro e no mesmo compasso do agregado do periodo;
 * "Todos" so aparece quando as tres partes existem e sua soma nao fica
 * abaixo do total do periodo.
 */

/** Status que ainda pedem alguma coisa: a mesma leitura do rotulo e da lista. */
export const ORIGIN_ACTIVE_STATUSES: readonly OrderStatus[] = [
  "DRAFT",
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
];

/** Uma batida de refetch das consultas de resumo (30 s). */
export const ORIGIN_COUNT_STALE_MS = 30_000;

export type OriginSummaryData = {
  byStatus: Partial<Record<OrderStatus, number>>;
  activeByOrigin?: Record<OrderOrigin, number>;
};

/** O recorte de uma consulta do react-query que esta regra precisa ler. */
export type OriginSummarySource = {
  data?: OriginSummaryData | null;
  isError: boolean;
  isPlaceholderData?: boolean;
  dataUpdatedAt: number;
};

export type OriginCounts = Partial<Record<"ALL" | OrderOrigin, number>>;

export function activeFromSummary(data?: OriginSummaryData | null): number | undefined {
  if (!data) return undefined;
  return ORIGIN_ACTIVE_STATUSES.reduce(
    (sum, status) => sum + (data.byStatus[status] ?? 0),
    0,
  );
}

/** Only a complete, coherent response can replace the three legacy queries. */
export function activeByOriginFromSummary(
  data?: OriginSummaryData | null,
): Record<OrderOrigin, number> | undefined {
  const counts = data?.activeByOrigin;
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) return undefined;
  // `NINETYNINE_FOOD` e opcional: servidor antigo nao manda a chave, e a
  // ausencia conta como zero — a soma continua fechando com o total.
  const values = [
    counts.IFOOD,
    counts.PUBLIC_LINK,
    counts.INTERNAL,
    counts.NINETYNINE_FOOD ?? 0,
  ];
  if (!values.every((value) => Number.isSafeInteger(value) && value >= 0)) return undefined;
  if (values.reduce((sum, value) => sum + value, 0) !== activeFromSummary(data)) return undefined;
  return counts;
}

/** Wait for the first response; older/failed APIs retain the previous path. */
export function needsLegacyOriginSummaries(
  source: OriginSummarySource | null | undefined,
): boolean {
  if (!source) return false;
  if (source.isError) return true;
  if (source.isPlaceholderData || !source.data) return false;
  return activeByOriginFromSummary(source.data) === undefined;
}

/** A leitura e confiavel: respondeu, sem erro, e tem dado. */
function trusted(source: OriginSummarySource | null | undefined): source is OriginSummarySource & {
  data: OriginSummaryData;
} {
  return Boolean(
    source && !source.isError && !source.isPlaceholderData &&
    source.dataUpdatedAt > 0 && source.data,
  );
}

/**
 * O ativo de UMA origem, ou `undefined` quando a tela nao pode afirmar.
 *
 * `reference` e o agregado do periodo inteiro: quando ele e mais novo que a
 * origem por mais de uma batida, a origem esta atrasada em relacao ao chip
 * "Prontos p/ sair" que le o agregado, e os dois numeros se contradiriam.
 */
export function originActiveCount(
  source: OriginSummarySource | null | undefined,
  reference: OriginSummarySource | null | undefined,
  staleMs = ORIGIN_COUNT_STALE_MS,
): number | undefined {
  if (!trusted(source)) return undefined;
  if (
    trusted(reference) &&
    reference.dataUpdatedAt - source.dataUpdatedAt > staleMs
  ) {
    return undefined;
  }
  return activeFromSummary(source.data);
}

export function buildOriginCounts(input: {
  ifood: OriginSummarySource | null | undefined;
  link: OriginSummarySource | null | undefined;
  house: OriginSummarySource | null | undefined;
  /** O agregado do periodo sem recorte de origem (o dos chips). */
  total: OriginSummarySource | null | undefined;
  /** Pedidos visiveis fora do grupo concluido, para detectar agregado incompleto. */
  visibleOperationalOrders?: readonly Pick<Order, "id" | "origin" | "status">[];
  staleMs?: number;
}): OriginCounts {
  const staleMs = input.staleMs ?? ORIGIN_COUNT_STALE_MS;
  // DELIVERED legado ainda em rota (ou cancelado com disputa) nao pertence
  // aos status somados pelo endpoint. A evidencia na lista invalida aquele
  // numero: nao inventamos um incremento sobre um agregado de outra leitura.
  const incompleteOrigins = new Set(
    (input.visibleOperationalOrders ?? [])
      .filter((order) => !ORIGIN_ACTIVE_STATUSES.includes(order.status))
      .map((order) => order.origin ?? "INTERNAL"),
  );
  const shared = trusted(input.total)
    ? activeByOriginFromSummary(input.total.data)
    : undefined;
  const IFOOD = incompleteOrigins.has("IFOOD") ? undefined : shared?.IFOOD ?? originActiveCount(input.ifood, input.total, staleMs);
  const PUBLIC_LINK = incompleteOrigins.has("PUBLIC_LINK") ? undefined : shared?.PUBLIC_LINK ?? originActiveCount(input.link, input.total, staleMs);
  const INTERNAL = incompleteOrigins.has("INTERNAL") ? undefined : shared?.INTERNAL ?? originActiveCount(input.house, input.total, staleMs);
  const totalActive = trusted(input.total)
    ? activeFromSummary(input.total.data)
    : undefined;
  // A 99Food ainda nao tem botao proprio no filtro: os pedidos dela entram
  // em "Todos". Sem consulta legada por origem, so o agregado compartilhado
  // sabe conta-los; ausente, vale zero.
  const NINETYNINE_FOOD = incompleteOrigins.has("NINETYNINE_FOOD")
    ? undefined
    : (shared?.NINETYNINE_FOOD ?? 0);
  const parts = [IFOOD, PUBLIC_LINK, INTERNAL, NINETYNINE_FOOD];
  const sum = parts.every((part) => part !== undefined)
    ? parts.reduce<number>((acc, part) => acc + (part ?? 0), 0)
    : undefined;
  // "Todos" precisa das tres partes E do total do periodo: a soma abaixo do
  // total quer dizer que alguma parte ficou para tras.
  const ALL =
    sum !== undefined && totalActive !== undefined && sum >= totalActive
      ? sum
      : undefined;
  return { ALL, IFOOD, PUBLIC_LINK, INTERNAL };
}
