import { useQuery } from "@tanstack/react-query";
import { api, type IntegrationReadinessItem } from "./api";
import { usePermissions } from "../auth/permissions";

/**
 * Leitura do checklist de PRONTIDAO PARA PRODUCAO, fora do componente.
 *
 * Mora aqui, e nao dentro de `IntegrationReadinessPanel.tsx`, porque dois
 * lugares consomem o mesmo dado — o painel e o badge do cabecalho — e um
 * arquivo de componente que exporta funcao quebra o fast refresh do Vite
 * (`react-refresh/only-export-components`, erro no lint, sem orcamento).
 */

/**
 * Ordem de urgencia entre os nao-prontos. BLOCKED impede a loja de operar;
 * ACTION_REQUIRED e trabalho conhecido; UNKNOWN e o que nem da para provar
 * daqui e por isso vai por ultimo — mandar o dono perseguir o improvavel antes
 * do impeditivo seria mentir sobre a prioridade.
 */
const BLOCKER_RANK: Record<IntegrationReadinessItem["status"], number> = {
  BLOCKED: 0,
  ACTION_REQUIRED: 1,
  UNKNOWN: 2,
  READY: 3,
};

/** Acoes da tela de integracoes que o checklist pode disparar por um item. */
export type ReadinessAction = "sync" | "test";

export interface IntegrationReadinessSummary {
  items: IntegrationReadinessItem[];
  readyCount: number;
  totalCount: number;
  nextBlocker: IntegrationReadinessItem | null;
  /** O canal parou de receber evento: e o que faz "Ativa" mentir no topo. */
  notReceiving: boolean;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

/**
 * O proximo bloqueio: o nao-pronto mais urgente, desempatado pela ORDEM DO
 * SERVIDOR — que ja vem em sequencia operacional (conexao antes de cardapio,
 * cardapio antes de widget). Sem o desempate estavel, dois itens BLOCKED
 * alternariam a cada refetch e o dono nunca terminaria o primeiro.
 */
export function nextReadinessBlocker(items: IntegrationReadinessItem[]) {
  let best: IntegrationReadinessItem | null = null;
  for (const item of items) {
    const rank = BLOCKER_RANK[item.status] ?? BLOCKER_RANK.READY;
    if (rank === BLOCKER_RANK.READY) continue;
    if (!best || rank < BLOCKER_RANK[best.status]) best = item;
  }
  return best;
}

/**
 * Uma consulta so, dois consumidores: o painel e o badge do cabecalho. A
 * `queryKey` e a mesma de sempre — o react-query dedupe, entao o badge nao
 * custa uma segunda ida ao servidor.
 */
export function useIntegrationReadiness(
  token: string | null | undefined,
  /**
   * O checklist e do iFood. Numa conta sem essa conexao nao ha o que checar, e
   * o cabecalho chamaria o servidor para nao mostrar nada — por isso o chamador
   * decide. Default `true` mantem o painel, que so renderiza sob uma conexao
   * iFood, funcionando sem passar nada.
   */
  enabled = true,
  connectionPublicId?: string,
): IntegrationReadinessSummary {
  const { can } = usePermissions();
  const canView = can("settings.view");
  const readiness = useQuery({
    queryKey: ["integrations", "readiness", connectionPublicId ?? null],
    queryFn: () =>
      api.integrationReadiness(token as string, connectionPublicId),
    enabled: Boolean(token) && canView && enabled,
  });

  const data = readiness.data ?? null;
  const items = data?.items ?? [];
  // Placar do servidor e a fonte; a contagem local so existe como rede de
  // seguranca se um payload antigo nao trouxer os totais. READY e o UNICO
  // status que conta — UNKNOWN nao e meio pronto.
  const readyCount =
    typeof data?.readyCount === "number"
      ? data.readyCount
      : items.filter((item) => item.status === "READY").length;
  const totalCount =
    typeof data?.totalCount === "number" ? data.totalCount : items.length;

  return {
    items,
    readyCount,
    totalCount,
    nextBlocker: nextReadinessBlocker(items),
    // Sem item nenhum a resposta honesta e `false`: "nao recebendo" e uma
    // AFIRMACAO sobre o canal, e afirmar isso a partir de uma lista vazia
    // (checklist carregando, ou usuario sem permissao) poria um alarme na tela
    // por falta de dado.
    notReceiving: items.some(
      (item) => item.key === "polling_recent" && item.status !== "READY",
    ),
    isLoading: readiness.isLoading,
    isError: readiness.isError,
    refetch: () => void readiness.refetch(),
  };
}
