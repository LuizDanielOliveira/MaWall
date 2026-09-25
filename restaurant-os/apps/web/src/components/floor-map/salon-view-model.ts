import type { LucideIcon } from "lucide-react";
import {
  Banknote,
  BellRing,
  ChefHat,
  Droplets,
  HandPlatter,
  Lock,
  TriangleAlert,
  Users,
} from "lucide-react";
import type { TFunction } from "i18next";
import type { RestaurantTable, TableStatus } from "../../lib/api";
import { tableHasReadyToServe } from "../../lib/ready-to-serve.js";
import type {
  FloorPriority,
  HeatMode,
  TableMeta,
  tableHeatBy,
  tableRisk,
  tableTurnPrediction,
} from "../../lib/floor-intel";
import type { SalonTableTelemetry } from "./SalonLiveScene";

/**
 * Modelo da tela do salao: modos, focos, filtros, rotulos, paletas e DESENHO
 * por estado. Saiu de `SalonView.tsx` em 06/09/2026 (divida da varredura de
 * 03/09: "um arquivo de 4.703 linhas segura o salao inteiro"), byte a byte, e
 * sem comportamento novo — o componente continua dono do estado; aqui so vive
 * o que qualquer tela poderia reler.
 *
 * Nao ha componente nem estado aqui, mas ha React: `salonStateIcon` guarda
 * REFERENCIAS de componente de icone (nunca markup), porque as tres metades da
 * identidade de um estado — cor (`stateToneVar`), rotulo (`statusLabelOf`) e
 * desenho (`salonStateIcon`) — so ficam alinhadas entre a planta 2D e a
 * maquete 3D se morarem juntas.
 */

/** Uma linha do salao como `SalonView` a deriva de cada mesa. */
export type SalonRow = {
  table: RestaurantTable;
  meta: TableMeta;
  risk: ReturnType<typeof tableRisk>;
  heat: ReturnType<typeof tableHeatBy>;
  prediction: ReturnType<typeof tableTurnPrediction>;
};

/** Ordenacoes da visualizacao em lista (mesma uniao do `useState` da tela). */
export type SalonListSort = "default" | "wait" | "open" | "bill" | "payment";

export type SalonViewMode = "operation" | "xray" | "heatmap";
export type SalonSurfaceMode = "spatial" | "list";

export const SALON_VIEW_MODES: readonly SalonViewMode[] = [
  "operation",
  "xray",
  "heatmap",
];
export const SALON_HEAT_MODES: readonly HeatMode[] = [
  "consumo",
  "permanencia",
  "atraso",
  "movimento",
];

export type HeroItem = {
  id: string;
  text: string;
  cta: string | null;
  tableId: string | null;
  severity: "info" | "warning" | "critical";
  fromAi: boolean;
};

export function extractTableRef(evidenceRefs: string[]): string | null {
  const ref = evidenceRefs.find((item) => item.startsWith("table:"));
  return ref ? ref.slice("table:".length) : null;
}

const statusLabelKeys: Record<TableStatus, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

export function statusLabelOf(t: TFunction, status: TableStatus) {
  return t(`floor.status.${statusLabelKeys[status]}`);
}

export const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--status-free)",
  OCCUPIED: "var(--status-occupied)",
  WAITING_SERVICE: "var(--status-waiting)",
  ORDER_IN_PROGRESS: "var(--status-production)",
  WAITING_PAYMENT: "var(--status-payment)",
  DIRTY: "var(--status-cleaning)",
  BLOCKED: "var(--status-blocked)",
};

/**
 * Paleta OPERACIONAL por estado. A cor NAO se decide aqui: cada estado le a
 * ponte `--status-*` de `features/floor/floor-v2.css`, que aponta para a
 * paleta de mesa de `design-system/v2/tokens.css` —
 *
 *   free      -> --ros-table-available    producing -> --ros-table-progress
 *   occupied  -> --ros-table-occupied     ready     -> --ros-table-ready
 *   waiting   -> --ros-table-service      payment   -> --ros-table-payment
 *   cleaning  -> --ros-table-dirty        blocked   -> --ros-table-blocked
 *   attention -> --ros-danger (defeito, nao estado de mesa)
 *
 * Os nomes de matiz ficam em tokens.css, nao aqui: a lista de matizes que
 * morava neste comentario ja nao batia com os tokens (dava azul a ocupada,
 * que e ocre; amarelo a aguardando, que e coral; laranja a producao, que e
 * azul), e comentario velho tambem mente. Nunca so cor: texto+icone
 * acompanham (`salonStateIcon`, `statusLabelOf`).
 *
 * `ready` era o unico que pulava a ponte, emprestando `--ros-success` — o
 * verde que, no escuro, ficava colado no de `free`. Desde 24/09/2026 ele le
 * `--status-ready` -> `--ros-table-ready` (Lima, escolha do dono): o mesmo
 * "pronto" da maquete 3D, da fila de Mesas e do garcom.
 */
export const stateToneVar: Record<SalonTableTelemetry["stateKey"], string> = {
  free: "var(--status-free)",
  occupied: "var(--status-occupied)",
  waiting: "var(--status-waiting)",
  producing: "var(--status-production)",
  ready: "var(--status-ready)",
  payment: "var(--status-payment)",
  cleaning: "var(--status-cleaning)",
  blocked: "var(--status-blocked)",
  attention: "var(--status-attention)",
};

/**
 * O DESENHO DE CADA ESTADO — a mesma tabela para a planta 2D e para a 3D.
 *
 * Antes cada tela tinha a sua, e elas discordavam. O caso caro era o 3D dar o
 * MESMO `Check` a `free` e a `ready`, em dois verdes separados por 1,24:1 num
 * chip de 21 px: na captura do dono sete das oito mesas desenhavam o mesmo
 * sinal, e um salao tranquilo virava a mesma imagem que um salao em panico.
 * `waiting`, `payment` e `cleaning` tambem divergiam entre as duas telas.
 *
 *  - `free` NAO tem desenho. Livre e a AUSENCIA de estado — e assim que a
 *    planta 2D ja fazia, e e o que faz o resto do salao saltar aos olhos.
 *  - `ready` tem desenho PROPRIO (bandeja na mao, o gesto de servir): prato
 *    pronto esfriando no passe nao pode parecer mesa vazia.
 *
 * Cor continua vindo do sistema (`stateToneVar`) e o rotulo de
 * `statusLabelOf`: aqui mora so o desenho. Estado nunca e so cor, e nunca e o
 * mesmo desenho em dois estados.
 */
export const salonStateIcon: Record<
  SalonTableTelemetry["stateKey"],
  LucideIcon | null
> = {
  free: null,
  occupied: Users,
  waiting: BellRing,
  producing: ChefHat,
  ready: HandPlatter,
  payment: Banknote,
  cleaning: Droplets,
  blocked: Lock,
  attention: TriangleAlert,
};

/**
 * Sem telemetria (editor, previa, mesa ainda sem sessao) o status cru do
 * servidor precisa cair no MESMO estado desenhado — senao a maquete voltaria a
 * ter uma segunda tabela de icones, que foi exatamente o defeito.
 */
export const tableStatusStateKey: Record<
  TableStatus,
  SalonTableTelemetry["stateKey"]
> = {
  AVAILABLE: "free",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waiting",
  ORDER_IN_PROGRESS: "producing",
  WAITING_PAYMENT: "payment",
  DIRTY: "cleaning",
  BLOCKED: "blocked",
};

/**
 * ARRASTAR A CAMERA NAO TROCA A MESA SELECIONADA.
 *
 * A selecao acontecia no APERTAR, sem limiar: qualquer arrasto que comecasse
 * em cima de um movel trocava a mesa selecionada antes de a mao andar um
 * pixel — e a selecao e o que arma a transferencia e a fusao de comandas.
 * Agora o apertar so anota onde o dedo pousou; quem seleciona e o soltar, e so
 * se o ponteiro andou menos que esta folga. O clique unico continua sendo
 * SELECIONAR (abrir a mesa e o duplo clique).
 *
 * 7 px e a folga classica de toque: menor que o tremor de um dedo num tablet,
 * e muito menor que o menor arrasto util de camera.
 */
export const SALON_TAP_SLOP_PX = 7;

export function salonPointerWasTap(
  start: { x: number; y: number } | null,
  end: { x: number; y: number },
  slop: number = SALON_TAP_SLOP_PX,
): boolean {
  if (!start) return false;
  return Math.hypot(end.x - start.x, end.y - start.y) <= slop;
}

export const priorityDotColor: Record<FloorPriority, string> = {
  high: "var(--ros-danger)",
  medium: "var(--ros-warning)",
  low: "var(--ros-text-muted)",
};

export const INSIGHT_ROTATION_MS = 4800;
export type SalonFocus =
  | "all"
  | "free"
  | "occupied"
  | "service"
  | "producing"
  | "payment"
  | "cleaning"
  | "action";

/** Ordem da spec: Todas · Livres · Ocupadas · Aguardando · Producao · Conta · Limpeza · Atencao. */
export const SALON_FOCUSES: readonly SalonFocus[] = [
  "all",
  "free",
  "occupied",
  "service",
  "producing",
  "payment",
  "cleaning",
  "action",
];

export function tableHasProducingOrders(table: RestaurantTable): boolean {
  const orders =
    table.sessions?.find((session) => session.status === "OPEN")?.orders ?? [];
  return orders.some(
    (order) =>
      order.status === "SENT" ||
      order.status === "IN_PREPARATION" ||
      order.status === "PARTIALLY_READY",
  );
}

/**
 * A LINHA DE PEDIDOS DO PAINEL LATERAL: pronto, em producao ou servido.
 *
 * Morava num bloco dentro de `SalonView.tsx`, com a regra antiga de "pronto"
 * (so o pedido inteiro `READY`), e so um teste de texto a vigiava. Aqui ela e
 * uma funcao que o contrato `mesa-pronta-e-a-mesma-nas-tres-telas` CHAMA: o
 * painel diz "pronto" exatamente quando o no do mapa diz, pela regra de
 * `lib/ready-to-serve`.
 */
export function salonDrawerOrdersStatus(
  table: RestaurantTable,
): "ready" | "producing" | "served" {
  if (tableHasReadyToServe(table)) return "ready";
  if (tableHasProducingOrders(table)) return "producing";
  return "served";
}

/** Spotlight dims tables that do not match the selected operational focus. */
export function tableMatchesFocus(
  focus: SalonFocus,
  table: RestaurantTable,
  meta: TableMeta,
  riskLevel: string,
): boolean {
  switch (focus) {
    case "service":
      return table.status === "WAITING_SERVICE";
    case "payment":
      return table.status === "WAITING_PAYMENT";
    case "free":
      return table.status === "AVAILABLE";
    case "occupied":
      return meta.occupied;
    case "producing":
      return meta.occupied && tableHasProducingOrders(table);
    case "cleaning":
      return table.status === "DIRTY";
    case "action":
      return (
        table.status === "WAITING_SERVICE" ||
        table.status === "WAITING_PAYMENT" ||
        table.status === "DIRTY" ||
        riskLevel === "high" ||
        riskLevel === "critical" ||
        (table.status === "OCCUPIED" &&
          meta.orders === 0 &&
          meta.elapsedMin > 7)
      );
    default:
      return true;
  }
}

/**
 * "Proxima acao" sugerida por estado — coluna da visualizacao em lista.
 *
 * Ela acompanha o estado que o no desenha (`salon-telemetry.ts`), com a MESMA
 * condicao: mesa que nao esta livre, com sessao, e prato no passe pela regra
 * de `lib/ready-to-serve`. Prato no passe manda servir ANTES de receber a
 * conta ou atender o chamado — a precedencia que o dono decidiu em 24/09/2026,
 * a da fila de Mesas. Se esta condicao e a da telemetria divergirem, a coluna
 * diz "servir" ao lado de um no que nao diz "pronto"; o contrato
 * `mesa-pronta-e-a-mesma-nas-tres-telas` prende as duas juntas.
 */
export function nextActionLabelOf(
  t: TFunction,
  table: RestaurantTable,
  meta: TableMeta,
): string {
  if (
    table.status !== "AVAILABLE" &&
    meta.occupied &&
    tableHasReadyToServe(table)
  ) {
    return t("floor.nextAction.serve");
  }
  switch (table.status) {
    case "AVAILABLE":
      return t("floor.nextAction.open");
    case "WAITING_SERVICE":
      return t("floor.nextAction.attend");
    case "WAITING_PAYMENT":
      return t("floor.nextAction.closeBill");
    case "DIRTY":
      return t("floor.nextAction.clean");
    case "BLOCKED":
      return t("floor.nextAction.unblock");
    default: {
      if (tableHasProducingOrders(table)) return t("floor.nextAction.follow");
      return meta.orders === 0
        ? t("floor.nextAction.takeOrder")
        : t("floor.nextAction.addOrder");
    }
  }
}

/** Filtros adicionais (Filtros · N): area, tempo aberto e faixa de consumo. */
export type SalonExtraFilters = {
  areaId: string;
  minOpenMin: number;
  minBillCents: number;
};

export const SALON_EXTRA_DEFAULTS: SalonExtraFilters = {
  areaId: "ALL",
  minOpenMin: 0,
  minBillCents: 0,
};
