import {
  ArrowRight,
  Check,
  Layers3,
  Maximize2,
  ScanLine,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  FLOOR_CAMERA_MAX_ZOOM,
  FLOOR_CAMERA_MIN_ZOOM,
  centeredFloorItemBounds,
  clampFloorZoom,
  mergeFloorBounds,
  topLeftFloorItemBounds,
  type FloorCamera,
} from "./floor-camera";
import { useFloorCamera } from "./use-floor-camera";
import { salonStateIcon } from "./salon-view-model";

export type SalonSceneTableGeometry = Readonly<{
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  shape: "round" | "square" | "rect";
  persisted: boolean;
}>;

export type SalonSceneObjectGeometry = Readonly<{
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  synthetic: boolean;
  signal: { value: string; detail: string } | null;
}>;

export type SalonSceneObjectSignal = Readonly<{
  value: string;
  detail: string;
}>;

export type SalonSceneAreaGeometry = Readonly<{
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}>;

export type SalonSceneGeometry = Readonly<{
  width: number;
  height: number;
  tables: readonly SalonSceneTableGeometry[];
  objects: readonly SalonSceneObjectGeometry[];
  areas: readonly SalonSceneAreaGeometry[];
}>;

export type SalonTableTelemetry = Readonly<{
  id: string;
  code: string;
  name: string;
  areaName: string;
  statusKey: string;
  statusLabel: string;
  tone: string;
  capacity: number;
  partySize: number;
  elapsedLabel: string;
  billLabel: string;
  /** Segunda linha do nó, já resolvida por estado (spec: mesa operacional). */
  detailLabel: string;
  /** Estado OPERACIONAL derivado (inclui produção/pronto, além do status). */
  stateKey:
    | "free"
    | "occupied"
    | "waiting"
    | "producing"
    | "ready"
    | "payment"
    | "cleaning"
    | "blocked"
    | "attention";
  occupied: boolean;
  free: boolean;
  attention: boolean;
  riskLevel: string;
  riskScore: number;
  heat: number;
  predictionLabel: string | null;
  customerName: string | null;
  showTimer: boolean;
  showCustomer: boolean;
  ai: boolean;
  reserved: boolean;
}>;

export type SalonMovement = Readonly<{
  id: string;
  title: string;
  detail: string;
  action: string;
  priority: "high" | "medium" | "low";
  tableId: string | null;
}>;

/** One-tap contextual table action that avoids opening the full dialog. */
export type SalonQuickAction = Readonly<{
  id: string;
  label: string;
  tone: "accent" | "success" | "danger" | "neutral";
  icon: ReactNode;
  run: () => void;
}>;

/** Rastro breve do modo Fluxo (mesa → cozinha/caixa) — some sozinho. */
export type SalonFlowTrail = Readonly<{
  id: string;
  fromTableId: string;
  toObjectId: string;
}>;

/**
 * Detalhes arquitetônicos por tipo (spec: bar/cozinha/caixa não são cards
 * cinza). Desenhados no espaço local do objeto (origem no centro).
 */
function architectureFor(
  type: string,
  width: number,
  height: number,
): ReactNode {
  const w = width / 2;
  const h = height / 2;
  const horizontal = width >= height;

  switch (type) {
    case "bar": {
      // Balcão linear + pontos de estação ao longo da borda de serviço.
      const dots = [-0.5, 0, 0.5].map((f) => (
        <circle
          key={f}
          className="salon-arch-station"
          cx={horizontal ? f * width * 0.7 : w - 12}
          cy={horizontal ? h - 12 : f * height * 0.7}
          r={3.2}
        />
      ));
      return (
        <>
          <line
            className="salon-arch-counter"
            x1={horizontal ? -w + 12 : -w + 16}
            y1={horizontal ? h - 20 : -h + 12}
            x2={horizontal ? w - 12 : -w + 16}
            y2={horizontal ? h - 20 : h - 12}
          />
          {dots}
        </>
      );
    }
    case "kitchen":
      // Área técnica com o PASSE indicado na borda voltada ao salão.
      return (
        <rect
          className="salon-arch-pass"
          x={horizontal ? -w * 0.6 : w - 14}
          y={horizontal ? h - 12 : -h * 0.6}
          width={horizontal ? width * 0.6 : 9}
          height={horizontal ? 9 : height * 0.6}
          rx={4}
        />
      );
    case "cashier":
      // Balcão compacto com terminal.
      return (
        <rect
          className="salon-arch-terminal"
          x={w - 16}
          y={-h + 7}
          width={9}
          height={7}
          rx={2}
        />
      );
    case "reception":
      // Balcão de recepção + espera.
      return (
        <>
          <line
            className="salon-arch-counter"
            x1={-w * 0.55}
            y1={h - 14}
            x2={w * 0.55}
            y2={h - 14}
          />
          <circle
            className="salon-arch-station"
            cx={-w * 0.35}
            cy={-h * 0.25}
            r={3}
          />
          <circle
            className="salon-arch-station"
            cx={w * 0.35}
            cy={-h * 0.25}
            r={3}
          />
        </>
      );
    case "entrance":
    case "door": {
      // Símbolo arquitetônico: batentes + folha + arco de abertura.
      const r = Math.min(h * 1.6, w * 0.6);
      // O simbolo assenta na borda de CIMA do objeto (translate de -h): no
      // centro, o batente em x = 0 e o fim do arco riscavam o titulo
      // ("Entrada"), que e desenhado centrado no mesmo ponto.
      return (
        <g transform={`translate(0 ${-h})`}>
          <line
            className="salon-arch-jamb"
            x1={-w * 0.6}
            y1={-4}
            x2={-w * 0.6}
            y2={4}
          />
          <line className="salon-arch-jamb" x1={0} y1={-4} x2={0} y2={4} />
          <line
            className="salon-arch-leaf"
            x1={-w * 0.6}
            y1={0}
            x2={-w * 0.6}
            y2={-r}
          />
          <path
            className="salon-arch-swing"
            d={`M ${-w * 0.6} ${-r} A ${r} ${r} 0 0 1 0 0`}
          />
        </g>
      );
    }
    default:
      return null;
  }
}

type SalonLiveSceneProps = {
  geometry: SalonSceneGeometry;
  telemetry: ReadonlyMap<string, SalonTableTelemetry>;
  objectSignals?: ReadonlyMap<string, SalonSceneObjectSignal>;
  pending: boolean;
  viewMode: "operation" | "xray" | "heatmap";
  selectedTableId: string | null;
  movements: readonly SalonMovement[];
  /** Mesas fora do foco atual (spotlight) — renderizadas esmaecidas. */
  dimmedTableIds: ReadonlySet<string>;
  /**
   * Mover/juntar: as mesas que PODEM receber a operacao agora.
   *
   * Esmaecer as outras nao basta — "apagado" ja significa "fora do filtro" no
   * mapa. O destino precisa de marca POSITIVA para o toque ser uma escolha, e
   * nao um chute entre mesas que parecem iguais.
   */
  eligibleTableIds?: ReadonlySet<string>;
  /** Mesas com atividade/mudança recente ganham um rastro discreto. */
  pulsingTableIds?: ReadonlySet<string>;
  /** Linhas breves mesa→cozinha/caixa (somem sozinhas). */
  flowTrails?: readonly SalonFlowTrail[];
  /** Tela cheia: permite o quick view mínimo ancorado à mesa. */
  quickView?: boolean;
  /** Drawer lateral aberto: a planta cede espaço e reenquadra suave. */
  drawerOpen?: boolean;
  /** Incremento externo dispara "Enquadrar" (botão Ajustar da toolbar). */
  fitNonce?: number;
  cameraStorageIdentity: string;
  locateRequest?: Readonly<{ tableId: string; nonce: number }> | null;
  onSelectTable: (tableId: string | null) => void;
  onOpenTable: (tableId: string) => void;
  onOpenMovementQueue: () => void;
};

const CAMERA_STEP = 1.16;

function floorTone(priority: SalonMovement["priority"]) {
  if (priority === "high") return "var(--ros-danger)";
  if (priority === "medium") return "var(--ros-warning)";
  return "var(--ros-text-muted)";
}

function geometryTransform(item: { x: number; y: number; rotation: number }) {
  return `translate(${item.x} ${item.y}) rotate(${item.rotation})`;
}

function tableSeatNodes(width: number, height: number, capacity: number) {
  const seatCount = Math.max(2, Math.min(8, capacity));
  const radiusX = width / 2 + 11;
  const radiusY = height / 2 + 11;
  return Array.from({ length: seatCount }, (_, index) => {
    const angle = (Math.PI * 2 * index) / seatCount - Math.PI / 2;
    const x = Math.cos(angle) * radiusX;
    const y = Math.sin(angle) * radiusY;
    return (
      <rect
        key={index}
        className="salon-live-seat"
        x={x - 5}
        y={y - 3}
        width={10}
        height={6}
        rx={3}
        transform={`rotate(${(angle * 180) / Math.PI + 90} ${x} ${y})`}
        aria-hidden="true"
      />
    );
  });
}


type SceneTableProps = {
  table: SalonSceneTableGeometry;
  info: SalonTableTelemetry;
  selected: boolean;
  tabbable: boolean;
  picking: boolean;
  dimmed: boolean;
  eligible: boolean;
  pulsing: boolean;
  highlighted: boolean;
  viewMode: SalonLiveSceneProps["viewMode"];
  registerTable: (id: string, node: SVGGElement | null) => void;
  selectTable: (id: string | null) => void;
  onOpenTable: (id: string) => void;
  onFocusTable: (id: string) => void;
  onKeyDownTable: (event: ReactKeyboardEvent<SVGGElement>, id: string) => void;
};

function sameFlatValues<T extends object>(left: T, right: T) {
  if (left === right) return true;
  const keys = Object.keys(left) as (keyof T)[];
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.is(left[key], right[key]));
}

// Table snapshots can be rebuilt by telemetry without changing any visible field.
// Keep unchanged SVG trees and refs intact when a single table changes.
const SceneTable = memo(function SceneTable({
  table, info, selected, tabbable, picking, dimmed, eligible, pulsing,
  highlighted, viewMode, registerTable, selectTable, onOpenTable,
  onFocusTable, onKeyDownTable,
}: SceneTableProps) {
  const { t } = useTranslation();
  const setTableRef = useCallback((node: SVGGElement | null) => {
    registerTable(table.id, node);
  }, [registerTable, table.id]);
  const radius =
    table.shape === "round"
      ? Math.min(table.width, table.height) / 2
      : 16;
  return (
    <g
      ref={setTableRef}
      data-floor-table-id={table.id}
      data-floor-geometry-x={table.x}
      data-floor-geometry-y={table.y}
      data-floor-geometry-width={table.width}
      data-floor-geometry-height={table.height}
      className={[
        "salon-live-table",
        `status-${info.statusKey}`,
        `state-${info.stateKey}`,
        `risk-${info.riskLevel}`,
        selected ? "is-selected" : "",
        info.attention ? "is-attention" : "",
        viewMode === "heatmap" ? "is-heatmap" : "",
        dimmed ? "is-dimmed" : "",
        eligible ? "is-eligible" : "",
        pulsing ? "is-flow-recent" : "",
        highlighted ? "is-located" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      transform={geometryTransform(table)}
      style={
        {
          "--table-tone": info.tone,
          "--table-heat": info.heat.toFixed(3),
        } as CSSProperties
      }
      role="option"
      aria-selected={selected}
      aria-disabled={
        picking && !eligible ? true : undefined
      }
      aria-label={`${t("floor.scene.tableAria", { name: info.name, status: info.statusLabel, capacity: info.capacity })}${info.occupied ? t("floor.scene.tableAriaOccupied", { elapsed: info.elapsedLabel, bill: info.billLabel }) : ""}`}
      tabIndex={
        tabbable ? 0 : -1
      }
      onPointerDown={(event) => {
        event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
      }}
      onPointerUp={(event) => event.stopPropagation()}
      onFocus={() => {
        onFocusTable(table.id);
      }}
      onClick={(event) => {
        event.stopPropagation();
        selectTable(table.id);
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (picking) return;
        onOpenTable(table.id);
      }}
      onKeyDown={(event) => onKeyDownTable(event, table.id)}
    >
      {tableSeatNodes(table.width, table.height, info.capacity)}
      <rect
        className="salon-live-table-halo"
        x={-table.width / 2 - 7}
        y={-table.height / 2 - 7}
        width={table.width + 14}
        height={table.height + 14}
        rx={radius + 7}
        aria-hidden="true"
      />
      <rect
        className="salon-live-table-body"
        x={-table.width / 2}
        y={-table.height / 2}
        width={table.width}
        height={table.height}
        rx={radius}
        filter="url(#salon-table-shadow)"
      />
      {/* Faixa fina de estado: cor sem transformar a mesa em borda. */}
      <rect
        className="salon-live-table-band"
        x={-table.width / 2 + radius * 0.6}
        y={-table.height / 2 + 2.5}
        width={table.width - radius * 1.2}
        height={4}
        rx={2}
        aria-hidden="true"
      />
      <circle
        className="salon-live-status-dot"
        cx={-table.width / 2 + 14}
        cy={-table.height / 2 + 14}
        r={4}
      />
      {(() => {
        /*
         * Icone do estado operacional: estado nunca e so cor (a11y).
         * A tabela mora em `salon-view-model` e e a MESMA que a
         * maquete 3D le, entao `livre` nao desenha icone em nenhuma
         * das duas telas.
         *
         * SEM ACENTO DE PROPOSITO: check-i18n-adoption.mjs conta
         * caractere acentuado em todo .ts/.tsx fora de src/i18n,
         * inclusive dentro de comentario, com catraca monotonica por
         * arquivo. Escrever "Icone" aqui custa uma letra; afrouxar a
         * catraca para caber um comentario custaria a catraca.
         */
        const StateIcon = salonStateIcon[info.stateKey];
        return StateIcon ? (
          <StateIcon
            className="salon-live-state-icon"
            size={11}
            x={-table.width / 2 + 21}
            y={-table.height / 2 + 8.5}
            aria-hidden="true"
          />
        ) : null;
      })()}
      {/* Hierarquia da spec: nome → ESTADO · pessoas → tempo. */}
      <text
        className="salon-live-table-name"
        textAnchor="middle"
        y={-12}
      >
        {info.name}
      </text>
      <text
        className="salon-live-table-status"
        textAnchor="middle"
        y={4}
      >
        {info.statusLabel.toUpperCase()}
        {info.occupied
          ? ` · ${info.partySize || 0}/${info.capacity}`
          : ""}
      </text>
      <text
        className="salon-live-table-detail"
        textAnchor="middle"
        y={20}
      >
        {info.detailLabel}
      </text>
      {(info.ai || info.reserved) && (
        <g
          className="salon-live-table-badge"
          transform={`translate(${table.width / 2 - 7} ${table.height / 2 - 7})`}
        >
          <circle r={9} />
          <text textAnchor="middle" y={3}>
            {info.ai
              ? t("floor.scene.badgeAi")
              : t("floor.scene.badgeReserved")}
          </text>
        </g>
      )}
      {viewMode === "xray" && info.riskLevel !== "calm" && (
        <g
          className="salon-live-risk"
          transform={`translate(${-table.width / 2 + 9} ${table.height / 2 - 8})`}
        >
          <circle r={11} />
          <text textAnchor="middle" y={3}>
            {info.riskScore}
          </text>
        </g>
      )}
    </g>
  );
}, (previous, next) => {
  const { table: previousTable, info: previousInfo, ...previousState } = previous;
  const { table: nextTable, info: nextInfo, ...nextState } = next;
  return sameFlatValues(previousTable, nextTable) &&
    sameFlatValues(previousInfo, nextInfo) && sameFlatValues(previousState, nextState);
});

export function SalonLiveScene({
  geometry,
  telemetry,
  objectSignals,
  pending,
  viewMode,
  selectedTableId,
  movements,
  dimmedTableIds,
  eligibleTableIds,
  pulsingTableIds,
  flowTrails,
  quickView,
  drawerOpen,
  fitNonce,
  cameraStorageIdentity,
  locateRequest,
  onSelectTable,
  onOpenTable,
  onOpenMovementQueue,
}: SalonLiveSceneProps) {
  const { t } = useTranslation();
  const [dockOpen, setDockOpen] = useState(false);
  const [highlightedTableId, setHighlightedTableId] = useState<string | null>(
    null,
  );
  const [compactViewport, setCompactViewport] = useState(
    () => window.matchMedia?.("(max-width: 899px)").matches,
  );
  const tableRefs = useRef(new Map<string, SVGGElement>());
  const suppressSelectionFocusRef = useRef<string | null>(null);
  const panRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const touchPointsRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    distance: number;
    midpointX: number;
    midpointY: number;
    camera: FloorCamera;
  } | null>(null);
  const pendingPanRef = useRef({ deltaX: 0, deltaY: 0 });
  const panAnimationFrameRef = useRef(0);
  const highlightTimerRef = useRef(0);
  const telemetryVersionRef = useRef(0);
  const contentBox = useMemo(() => {
    const rects = [
      ...geometry.tables.map(centeredFloorItemBounds),
      ...geometry.objects.map(centeredFloorItemBounds),
      ...geometry.areas.map(topLeftFloorItemBounds),
    ];
    const rawBounds = mergeFloorBounds(rects, {
      x: 0,
      y: 0,
      width: geometry.width,
      height: geometry.height,
    });
    const padding = Math.min(
      52,
      Math.max(28, Math.max(rawBounds.width, rawBounds.height) * 0.035),
    );
    return mergeFloorBounds(rects, rawBounds, padding);
  }, [geometry]);
  const selectedGeometry = selectedTableId
    ? (geometry.tables.find((table) => table.id === selectedTableId) ?? null)
    : null;
  const selectedBounds = selectedGeometry
    ? centeredFloorItemBounds(selectedGeometry)
    : null;
  // No layout compacto o contexto vira uma folha abaixo do mapa, sem cobrir o
  // viewport SVG. Reservar sua altura dentro da câmera reduzia o espaço útil a
  // poucos pixels e empurrava a mesa selecionada para fora do topo. Em telas
  // largas o drawer realmente sobrepõe a lateral direita e precisa do inset.
  const safeInsets =
    drawerOpen && !compactViewport ? { right: 376 } : undefined;
  const {
    viewportRef,
    viewport,
    camera,
    viewBox,
    fitToContent,
    focusBounds,
    panByPixels,
    setManualCamera,
    zoomAtPoint,
  } = useFloorCamera({
    contentBounds: contentBox,
    safeInsets,
    selectedBounds,
    storageIdentity: cameraStorageIdentity,
  });
  const cameraRef = useRef<FloorCamera>(camera);
  cameraRef.current = camera;
  const viewBoxValue = `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`;
  const selectedTelemetry = selectedTableId
    ? (telemetry.get(selectedTableId) ?? null)
    : null;

  useEffect(() => {
    const query = window.matchMedia?.("(max-width: 899px)");
    if (!query) return;
    const update = () => setCompactViewport(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    telemetryVersionRef.current += 1;
  }, [telemetry]);

  const locateSceneTable = useCallback(
    (tableId: string) => {
      const target = geometry.tables.find((table) => table.id === tableId);
      if (!target) return;
      onSelectTable(tableId);
      focusBounds(centeredFloorItemBounds(target));
      setHighlightedTableId(tableId);
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(
        () => setHighlightedTableId(null),
        800,
      );
    },
    [focusBounds, geometry.tables, onSelectTable],
  );

  useEffect(() => () => window.clearTimeout(highlightTimerRef.current), []);

  useEffect(() => {
    const viewportElement = viewportRef.current;
    if (!viewportElement) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        Math.abs(event.deltaX) > Math.abs(event.deltaY) * 0.8
      ) {
        panByPixels(-event.deltaX, -event.deltaY);
        return;
      }
      const rect = viewportElement.getBoundingClientRect();
      let delta = event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= rect.height;
      delta = Math.max(-240, Math.min(240, delta));
      zoomAtPoint(
        event.clientX - rect.left,
        event.clientY - rect.top,
        clampFloorZoom(cameraRef.current.zoom * Math.exp(-delta * 0.0016)),
      );
    };
    viewportElement.addEventListener("wheel", onWheel, { passive: false });
    return () => viewportElement.removeEventListener("wheel", onWheel);
  }, [panByPixels, viewportRef, zoomAtPoint]);

  const lastFitNonceRef = useRef(0);
  useEffect(() => {
    if ((fitNonce ?? 0) <= lastFitNonceRef.current) return;
    lastFitNonceRef.current = fitNonce ?? 0;
    fitToContent();
  }, [fitNonce, fitToContent]);

  const lastLocateNonceRef = useRef(0);
  useEffect(() => {
    if (!locateRequest || locateRequest.nonce <= lastLocateNonceRef.current) {
      return;
    }
    lastLocateNonceRef.current = locateRequest.nonce;
    locateSceneTable(locateRequest.tableId);
  }, [locateRequest, locateSceneTable]);

  useEffect(
    () => () => window.cancelAnimationFrame(panAnimationFrameRef.current),
    [],
  );

  // Ancoragem do popover: projeta o TOPO da mesa (user space) para pixels da
  // viewport via getScreenCTM (respects viewBox, preserveAspectRatio and camera).
  // Recalculates when the camera or table changes, following pan and zoom.
  const [popoverPos, setPopoverPos] = useState<{
    x: number;
    y: number;
    below: boolean;
  } | null>(null);
  // Camera commits and viewport resize already describe every position change.
  // Do not keep forcing layout reads on every idle frame while a card is open.
  useEffect(() => {
    if (!quickView || !selectedTableId) {
      setPopoverPos(null);
      return;
    }
    const tableId = selectedTableId;
    const measure = () => {
      const viewport = viewportRef.current;
      const node = tableRefs.current.get(tableId);
      if (!viewport || !node) return null;
      const rect = viewport.getBoundingClientRect();
      const nodeRect = node.getBoundingClientRect();
      // Detecção de borda: o quick view nunca pode ser cortado pelo header
      // ou pelas laterais do viewport.
      const x = Math.min(
        rect.width - 130,
        Math.max(130, nodeRect.left + nodeRect.width / 2 - rect.left),
      );
      const topY = nodeRect.top - rect.top;
      const bottomY = Math.min(rect.height - 12, nodeRect.bottom - rect.top);
      const below = topY < 96;
      return { x, y: below ? bottomY : Math.max(60, topY), below };
    };
    const raf = window.requestAnimationFrame(() => {
      const next = measure();
      if (!next) return;
      setPopoverPos((previous) => previous &&
        Math.abs(next.x - previous.x) <= 0.5 &&
        Math.abs(next.y - previous.y) <= 0.5 && next.below === previous.below
          ? previous : next);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [quickView, selectedTableId, selectedGeometry, viewportRef,
    viewport.width, viewport.height, camera.centerX, camera.centerY, camera.zoom]);

  // Seleção CONTROLADA pelo pai: a cena só reporta o clique; o reducer local
  // é sincronizado pelo efeito em [selectedTableId]. Sem isso, um clique que o
  // pai rejeita (ex.: modo "juntar mesas") deixaria a cena destacando a mesa B
  // enquanto o drawer/ações continuam na mesa A — e o inspector executaria
  // ações na mesa errada.
  /*
   * SELECIONAR UMA MESA E UMA TRANSICAO (04/10/2026). A selecao mora no
   * painel (OperationalDashboard), e o toque re-renderizava o painel inteiro
   * antes do proximo quadro — no Mac Intel emulado (CPU 4x) o toque numa
   * mesa segurava 120-270 ms. O foco (anel) acende na hora; a selecao e
   * a ficha vem na transicao, que o navegador interrompe para pintar.
   */
  const selectTable = useCallback(
    (tableId: string | null) => {
      startTransition(() => onSelectTable(tableId));
    },
    [onSelectTable],
  );

  /*
   * ESCOLHER DESTINO E UM MODO, E O TECLADO PRECISA SABER DISSO.
   *
   * Fora do modo, focar uma mesa ja a seleciona e Enter abre a tela dela. Se
   * essas duas regras seguissem valendo aqui, andar com as setas pelo mapa
   * abriria a confirmacao de "mover" na primeira mesa elegivel que recebesse
   * foco, e Enter levaria para a tela da mesa em vez de escolher o destino.
   */
  const picking = Boolean(eligibleTableIds);

  const closeInspector = useCallback(() => {
    const tableId = selectedTableId;
    const trigger = tableId ? tableRefs.current.get(tableId) : null;
    if (tableId) suppressSelectionFocusRef.current = tableId;
    selectTable(null);
    window.requestAnimationFrame(() => {
      trigger?.focus({ preventScroll: true });
    });
  }, [selectedTableId, selectTable]);

  const focusSpatialNeighbor = useCallback(
    (
      tableId: string,
      direction: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
    ) => {
      const current = geometry.tables.find((table) => table.id === tableId);
      if (!current) return;
      const horizontal =
        direction === "ArrowLeft" || direction === "ArrowRight";
      const positive = direction === "ArrowRight" || direction === "ArrowDown";
      const next = geometry.tables
        .filter((candidate) => {
          if (candidate.id === tableId) return false;
          const primaryDelta = horizontal
            ? candidate.x - current.x
            : candidate.y - current.y;
          return positive ? primaryDelta > 8 : primaryDelta < -8;
        })
        .map((candidate) => ({
          candidate,
          score:
            Math.abs(
              horizontal ? candidate.x - current.x : candidate.y - current.y,
            ) +
            Math.abs(
              horizontal ? candidate.y - current.y : candidate.x - current.x,
            ) *
              0.72,
        }))
        .sort((left, right) => left.score - right.score)[0]?.candidate;
      if (!next) return;
      selectTable(next.id);
      tableRefs.current.get(next.id)?.focus({ preventScroll: true });
    },
    [geometry.tables, selectTable],
  );

  const handleTableKeyDown = useCallback((
    event: ReactKeyboardEvent<SVGGElement>,
    tableId: string,
  ) => {
    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowDown"
    ) {
      event.preventDefault();
      focusSpatialNeighbor(tableId, event.key);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (picking) {
        selectTable(tableId);
        return;
      }
      onOpenTable(tableId);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      selectTable(null);
    }
  }, [focusSpatialNeighbor, onOpenTable, picking, selectTable]);

  const registerTable = useCallback((id: string, node: SVGGElement | null) => {
    if (node) tableRefs.current.set(id, node);
    else tableRefs.current.delete(id);
  }, []);
  const focusTable = useCallback((id: string) => {
    if (suppressSelectionFocusRef.current === id) {
      suppressSelectionFocusRef.current = null;
      return;
    }
    if (!picking) selectTable(id);
  }, [picking, selectTable]);

  const zoomTo = useCallback(
    (zoom: number) => {
      zoomAtPoint(
        viewport.width / 2,
        viewport.height / 2,
        clampFloorZoom(zoom),
      );
    },
    [viewport.height, viewport.width, zoomAtPoint],
  );

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as Element;
    if (target.closest("[data-floor-table-id], button, a")) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (event.pointerType === "touch") {
      touchPointsRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      if (touchPointsRef.current.size === 2) {
        const [first, second] = [...touchPointsRef.current.values()];
        pinchRef.current = {
          distance: Math.hypot(second.x - first.x, second.y - first.y),
          midpointX: (first.x + second.x) / 2,
          midpointY: (first.y + second.y) / 2,
          camera: cameraRef.current,
        };
      }
    }
    panRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    viewport.setPointerCapture(event.pointerId);
    viewport.dataset.panning = "true";
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (touchPointsRef.current.has(event.pointerId)) {
      touchPointsRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
      const points = [...touchPointsRef.current.values()];
      const pinch = pinchRef.current;
      const viewportElement = viewportRef.current;
      if (points.length >= 2 && pinch && viewportElement) {
        const [first, second] = points;
        const distance = Math.max(
          1,
          Math.hypot(second.x - first.x, second.y - first.y),
        );
        const midpointX = (first.x + second.x) / 2;
        const midpointY = (first.y + second.y) / 2;
        const rect = viewportElement.getBoundingClientRect();
        const nextZoom = clampFloorZoom(
          pinch.camera.zoom * (distance / Math.max(1, pinch.distance)),
        );
        const startPointX = pinch.midpointX - rect.left;
        const startPointY = pinch.midpointY - rect.top;
        const nextPointX = midpointX - rect.left;
        const nextPointY = midpointY - rect.top;
        const worldX =
          pinch.camera.centerX +
          (startPointX - rect.width / 2) / pinch.camera.zoom;
        const worldY =
          pinch.camera.centerY +
          (startPointY - rect.height / 2) / pinch.camera.zoom;
        setManualCamera({
          centerX: worldX - (nextPointX - rect.width / 2) / nextZoom,
          centerY: worldY - (nextPointY - rect.height / 2) / nextZoom,
          zoom: nextZoom,
        });
        return;
      }
    }
    const origin = panRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - origin.x;
    const deltaY = event.clientY - origin.y;
    origin.x = event.clientX;
    origin.y = event.clientY;
    pendingPanRef.current.deltaX += deltaX;
    pendingPanRef.current.deltaY += deltaY;
    if (panAnimationFrameRef.current) return;
    panAnimationFrameRef.current = window.requestAnimationFrame(() => {
      panAnimationFrameRef.current = 0;
      const pending = pendingPanRef.current;
      pendingPanRef.current = { deltaX: 0, deltaY: 0 };
      if (pending.deltaX || pending.deltaY) {
        panByPixels(pending.deltaX, pending.deltaY);
      }
    });
  }

  function finishPan(pointerId?: number, releaseCapture = true) {
    const viewport = viewportRef.current;
    if (panAnimationFrameRef.current) {
      window.cancelAnimationFrame(panAnimationFrameRef.current);
      panAnimationFrameRef.current = 0;
    }
    const pending = pendingPanRef.current;
    pendingPanRef.current = { deltaX: 0, deltaY: 0 };
    if (pending.deltaX || pending.deltaY) {
      panByPixels(pending.deltaX, pending.deltaY);
    }
    if (pointerId != null) touchPointsRef.current.delete(pointerId);
    if (touchPointsRef.current.size < 2) pinchRef.current = null;
    if (
      releaseCapture &&
      viewport &&
      pointerId != null &&
      viewport.hasPointerCapture(pointerId)
    ) {
      viewport.releasePointerCapture(pointerId);
    }
    if (viewport) delete viewport.dataset.panning;
    panRef.current = null;
  }

  function handleViewportKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      panByPixels(90, 0);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      panByPixels(-90, 0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      panByPixels(0, 90);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      panByPixels(0, -90);
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomTo(camera.zoom * CAMERA_STEP);
    } else if (event.key === "-") {
      event.preventDefault();
      zoomTo(camera.zoom / CAMERA_STEP);
    } else if (
      event.key === "0" ||
      event.key === "Home" ||
      event.key.toLowerCase() === "f"
    ) {
      event.preventDefault();
      fitToContent();
    }
  }

  const orderedTables = useMemo(
    () =>
      geometry.tables.slice().sort((left, right) => left.zIndex - right.zIndex),
    [geometry.tables],
  );

  const architectureNodes = useMemo(() => <>
        {/* Piso sem moldura/grade: operação não é folha de editor. */}
        <rect
          className="salon-live-ground"
          x={0}
          y={0}
          width={geometry.width}
          height={geometry.height}
        />
        {/* Perímetro arquitetônico abraça o CONTEÚDO, não o canvas inteiro. */}
        <rect
          className="salon-live-perimeter"
          x={contentBox.x}
          y={contentBox.y}
          width={contentBox.width}
          height={contentBox.height}
          rx={10}
          aria-hidden="true"
        />

        {geometry.areas.map((area) => (
          <g key={area.id} className="salon-live-area" aria-hidden="true">
            <rect
              x={area.x}
              y={area.y}
              width={area.width}
              height={area.height}
              rx={24}
            />
            {/*
             * O nome mora na borda de BAIXO da area. Em cima ele ficava a
             * 28 unidades do topo, e a area projetada encosta no topo (o
             * piso de y = 116 abaixo do bar e da cozinha) a menos de 20
             * unidades da primeira fileira: a Mesa 01 cobria metade do nome.
             * Embaixo sobra a folga de 42 unidades da area, livre das
             * cadeiras.
             */}
            <text x={area.x + 18} y={area.y + area.height - 14}>
              {area.label}
            </text>
          </g>
        ))}

        {geometry.objects.map((object) => {
          const slim = object.width <= 30 || object.height <= 30;
          const signal = objectSignals?.get(object.id) ?? object.signal;
          return (
            <g
              key={object.id}
              data-floor-object-id={object.id}
              data-floor-geometry-x={object.x}
              data-floor-geometry-y={object.y}
              data-floor-geometry-width={object.width}
              data-floor-geometry-height={object.height}
              className={`salon-live-object object-${object.type}${slim ? " is-slim" : ""}`}
              transform={geometryTransform(object)}
              aria-label={`${object.label}${signal ? `, ${signal.detail}` : ""}`}
              role="img"
            >
              <rect
                x={-object.width / 2}
                y={-object.height / 2}
                width={object.width}
                height={object.height}
                rx={slim ? Math.min(object.width, object.height) / 2 : 14}
              />
              {!slim &&
                architectureFor(object.type, object.width, object.height)}
              {!slim && (
                <>
                  <text
                    className="salon-live-object-title"
                    textAnchor="middle"
                    y={signal ? -3 : 4}
                  >
                    {object.label}
                  </text>
                  {signal && (
                    <text
                      className="salon-live-object-signal"
                      textAnchor="middle"
                      y={17}
                    >
                      {signal.value} · {signal.detail}
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}

  </>, [geometry, contentBox, objectSignals]);

  const tableNodes = useMemo(() => orderedTables.map((table, index) => {
    const info = telemetry.get(table.id);
    if (!info) return null;
    return <SceneTable
      key={table.id} table={table} info={info}
      selected={selectedTableId === table.id}
      tabbable={selectedTableId === table.id || (!selectedTableId && index === 0)}
      picking={picking} dimmed={dimmedTableIds.has(table.id)}
      eligible={eligibleTableIds?.has(table.id) ?? false}
      pulsing={pulsingTableIds?.has(table.id) ?? false}
      highlighted={highlightedTableId === table.id} viewMode={viewMode}
      registerTable={registerTable} selectTable={selectTable} onOpenTable={onOpenTable}
      onFocusTable={focusTable} onKeyDownTable={handleTableKeyDown}
    />;
  }), [orderedTables, telemetry, selectedTableId, picking, dimmedTableIds,
    eligibleTableIds, pulsingTableIds, highlightedTableId, viewMode,
    registerTable, selectTable, onOpenTable, focusTable, handleTableKeyDown]);

  return (
    <div
      ref={viewportRef}
      className={`salon-map-viewport salon-live-viewport${drawerOpen ? " has-drawer" : ""}`}
      data-floor-scene="svg"
      data-camera-x={camera.centerX.toFixed(2)}
      data-camera-y={camera.centerY.toFixed(2)}
      data-camera-zoom={camera.zoom.toFixed(3)}
      data-telemetry-version={telemetryVersionRef.current}
      role="region"
      aria-label={t("floor.scene.viewportAria")}
      aria-describedby="salon-live-navigation-hint"
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishPan(event.pointerId)}
      onPointerCancel={(event) => finishPan(event.pointerId)}
      onLostPointerCapture={() => finishPan(undefined, false)}
      onBlur={() => finishPan()}
      onKeyDown={handleViewportKeyDown}
    >
      {pending && (
        <div className="salon-live-loading" role="status" aria-live="polite">
          <Layers3 size={18} aria-hidden="true" />
          <span>{t("floor.scene.syncing")}</span>
        </div>
      )}

      <svg
        className={`salon-live-scene zoom-${camera.zoom < 0.72 ? "far" : camera.zoom < 1.1 ? "mid" : "near"}`}
        data-floor-scene="svg-camera"
        data-camera-x={camera.centerX.toFixed(2)}
        data-camera-y={camera.centerY.toFixed(2)}
        data-camera-zoom={camera.zoom.toFixed(3)}
        viewBox={viewBoxValue}
        preserveAspectRatio="xMidYMid meet"
        aria-label={t("floor.scene.svgAria")}
      >
        <defs>
          <filter
            id="salon-table-shadow"
            x="-35%"
            y="-35%"
            width="170%"
            height="170%"
          >
            <feDropShadow dx="0" dy="5" stdDeviation="6" floodOpacity="0.12" />
          </filter>
        </defs>
        {architectureNodes}
        {/* Rastros do Fluxo: linha breve mesa→cozinha/caixa, sem loop. */}
        {(viewMode === "heatmap" ? (flowTrails ?? []) : []).map((trail) => {
          const from = geometry.tables.find(
            (table) => table.id === trail.fromTableId,
          );
          const to = geometry.objects.find(
            (object) => object.id === trail.toObjectId,
          );
          if (!from || !to) return null;
          return (
            <line
              key={trail.id}
              className="salon-live-trail"
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              aria-hidden="true"
            />
          );
        })}

        <g role="listbox" aria-label={t("floor.scene.tablesAria")}>
          {tableNodes}
        </g>
      </svg>

      {/* Controles discretos: sem % permanente, sem cara de editor. */}
      <div
        className="salon-live-camera is-quiet"
        role="group"
        aria-label={t("floor.scene.cameraAria")}
      >
        <button
          type="button"
          onClick={() => zoomTo(camera.zoom / CAMERA_STEP)}
          disabled={camera.zoom <= FLOOR_CAMERA_MIN_ZOOM}
          aria-label={t("floor.scene.zoomOut")}
          title={t("floor.scene.zoomOut")}
        >
          <ZoomOut size={16} />
        </button>
        <button
          type="button"
          onClick={() => zoomTo(camera.zoom * CAMERA_STEP)}
          disabled={camera.zoom >= FLOOR_CAMERA_MAX_ZOOM}
          aria-label={t("floor.scene.zoomIn")}
          title={t("floor.scene.zoomIn")}
        >
          <ZoomIn size={16} />
        </button>
        {selectedTableId && (
          <button
            type="button"
            onClick={() => {
              const target = geometry.tables.find(
                (table) => table.id === selectedTableId,
              );
              if (!target) return;
              focusBounds(centeredFloorItemBounds(target));
            }}
            title={t("floor.scene.centerSelected")}
            aria-label={t("floor.scene.centerSelected")}
          >
            <ScanLine size={15} />
          </button>
        )}
        <button
          type="button"
          className="salon-live-camera-fit"
          onClick={() => fitToContent()}
          title={t("floor.scene.fit")}
          aria-label={t("floor.scene.zoomAria", {
            percent: Math.round(camera.zoom * 100),
          })}
        >
          <Maximize2 size={15} aria-hidden="true" />
          {/* Pilula so de icone: o rotulo fica para leitor de tela, nunca
              vazando da caixa de 32px (o nome vem do aria-label acima). */}
          <span className="ros-sr-only">{t("floor.scene.fit")}</span>
        </button>
      </div>

      {/* Quick view MÍNIMO (só em tela cheia): status + tempo, nunca um card
          duplicando o drawer. No integrado a seleção mostra apenas o halo. */}
      {quickView && selectedTelemetry && selectedGeometry && popoverPos && (
        <aside
          className={`salon-live-inspector is-mini is-anchored${popoverPos.below ? " is-below" : ""}`}
          style={
            {
              "--salon-inspector-x": `${popoverPos.x}px`,
              "--salon-inspector-y": `${popoverPos.y}px`,
              "--table-tone": selectedTelemetry.tone,
            } as CSSProperties
          }
          data-floor-inspector={selectedTelemetry.id}
          aria-label={t("floor.scene.inspectorAria", {
            name: selectedTelemetry.name,
          })}
        >
          <span className="salon-live-inspector-code">
            {selectedTelemetry.code}
          </span>
          <span className="salon-live-inspector-mini-copy">
            <strong>{selectedTelemetry.statusLabel}</strong>
            <small>{selectedTelemetry.detailLabel}</small>
          </span>
          <button
            type="button"
            data-floor-inspector-close
            onClick={closeInspector}
            aria-label={t("floor.scene.inspectorClose")}
          >
            <X size={14} />
          </button>
        </aside>
      )}

      {/* Radar operacional: gaveta recolhível — pílula compacta por padrão,
          nunca uma faixa permanente de largura inteira. */}
      {viewMode === "heatmap" &&
        movements.length > 0 &&
        (!dockOpen ? (
          <button
            type="button"
            className={`salon-live-dock-pill${movements.length === 0 ? " is-calm" : ""}`}
            data-floor-movement-dock
            onClick={() => setDockOpen(true)}
            aria-expanded={false}
            aria-label={t("floor.scene.radarPill", { count: movements.length })}
            title={t("floor.scene.radarPill", { count: movements.length })}
          >
            <ScanLine size={14} aria-hidden="true" />
            {/* Sem eventos, o radar recolhe num botão mínimo — zero espaço morto. */}
            {movements.length > 0 &&
              t("floor.scene.radarPill", { count: movements.length })}
          </button>
        ) : (
          <section
            className="salon-live-movement-dock"
            data-floor-movement-dock
            aria-label={t("floor.stream.kicker")}
          >
            <div className="salon-live-dock-label">
              <ScanLine size={15} aria-hidden="true" />
              <span>
                <small>{t("floor.drawer.radarKicker")}</small>
                <strong>{t("floor.stream.kicker")}</strong>
              </span>
            </div>
            <div className="salon-live-dock-items">
              {movements.length === 0 ? (
                <span className="salon-live-dock-calm">
                  <Check size={15} aria-hidden="true" />
                  {t("floor.scene.dockCalm")}
                </span>
              ) : (
                movements.slice(0, 3).map((movement, index) => (
                  <button
                    key={movement.id}
                    type="button"
                    className="salon-live-dock-item"
                    onClick={() =>
                      // "Localizar": centraliza/destaca a mesa e abre o drawer.
                      movement.tableId && locateSceneTable(movement.tableId)
                    }
                    disabled={!movement.tableId}
                  >
                    <i
                      style={{ background: floorTone(movement.priority) }}
                      aria-hidden="true"
                    />
                    <span>
                      <small>0{index + 1}</small>
                      <strong>{movement.title}</strong>
                      <em>{movement.detail}</em>
                    </span>
                  </button>
                ))
              )}
            </div>
            <button
              type="button"
              className="salon-live-dock-more"
              onClick={onOpenMovementQueue}
            >
              {t("floor.scene.seeQueue")}
              <ArrowRight size={14} />
            </button>
            <button
              type="button"
              className="salon-live-dock-collapse"
              onClick={() => setDockOpen(false)}
              aria-label={t("floor.scene.radarCollapse")}
            >
              <X size={14} />
            </button>
          </section>
        ))}

      <span
        id="salon-live-navigation-hint"
        className="salon-live-navigation-hint"
      >
        {t("floor.scene.navHint")}
      </span>
    </div>
  );
}
