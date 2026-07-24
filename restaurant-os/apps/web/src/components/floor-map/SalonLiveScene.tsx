import {
  ArrowRight,
  Banknote,
  BellRing,
  Check,
  ChefHat,
  Droplets,
  Layers3,
  Lock,
  Maximize2,
  ScanLine,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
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
  clampFloorZoom,
  createFloorSceneState,
  floorCameraViewBox,
  floorSceneReducer,
} from "./floor-scene-state";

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

/** Ícone do estado operacional — estado nunca é só cor (a11y). */
const STATE_ICONS: Partial<
  Record<SalonTableTelemetry["stateKey"], typeof Users>
> = {
  occupied: Users,
  waiting: BellRing,
  producing: ChefHat,
  ready: Check,
  payment: Banknote,
  cleaning: Droplets,
  blocked: Lock,
};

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
          <circle className="salon-arch-station" cx={-w * 0.35} cy={-h * 0.25} r={3} />
          <circle className="salon-arch-station" cx={w * 0.35} cy={-h * 0.25} r={3} />
        </>
      );
    case "entrance":
    case "door": {
      // Símbolo arquitetônico: batentes + folha + arco de abertura.
      const r = Math.min(h * 1.6, w * 0.6);
      return (
        <>
          <line
            className="salon-arch-jamb"
            x1={-w * 0.6}
            y1={-4}
            x2={-w * 0.6}
            y2={4}
          />
          <line
            className="salon-arch-jamb"
            x1={0}
            y1={-4}
            x2={0}
            y2={4}
          />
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
        </>
      );
    }
    default:
      return null;
  }
}

type SalonLiveSceneProps = {
  geometry: SalonSceneGeometry;
  telemetry: ReadonlyMap<string, SalonTableTelemetry>;
  pending: boolean;
  viewMode: "operation" | "xray" | "heatmap";
  selectedTableId: string | null;
  movements: readonly SalonMovement[];
  /** Mesas fora do foco atual (spotlight) — renderizadas esmaecidas. */
  dimmedTableIds: ReadonlySet<string>;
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
  onSelectTable: (tableId: string | null) => void;
  onOpenTable: (tableId: string) => void;
  onOpenMovementQueue: () => void;
};

const CAMERA_STEP = 0.15;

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

export function SalonLiveScene({
  geometry,
  telemetry,
  pending,
  viewMode,
  selectedTableId,
  movements,
  dimmedTableIds,
  pulsingTableIds,
  flowTrails,
  quickView,
  drawerOpen,
  fitNonce,
  onSelectTable,
  onOpenTable,
  onOpenMovementQueue,
}: SalonLiveSceneProps) {
  const { t } = useTranslation();
  const [dockOpen, setDockOpen] = useState(false);
  const [scene, dispatch] = useReducer(
    floorSceneReducer,
    { width: geometry.width, height: geometry.height },
    (bounds) => createFloorSceneState(bounds, selectedTableId),
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  const tableRefs = useRef(new Map<string, SVGGElement>());
  const suppressSelectionFocusRef = useRef<string | null>(null);
  const panRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    scale: number;
  } | null>(null);
  const pendingPanRef = useRef({ deltaX: 0, deltaY: 0 });
  const panAnimationFrameRef = useRef(0);
  const telemetryVersionRef = useRef(0);
  // Espelho sincrono do estado da cena para o listener nativo de wheel, que e
  // registrado uma unica vez mas precisa sempre da camera/bounds atuais.
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  useEffect(() => {
    dispatch({
      type: "geometry",
      bounds: { width: geometry.width, height: geometry.height },
    });
  }, [geometry.height, geometry.width]);

  // Scroll do mouse = zoom, ancorado no cursor (a "melhor interacao"). Listener
  // NATIVO com { passive: false }: o onWheel do React e passivo, entao
  // preventDefault nao funcionaria e a pagina rolaria em vez de dar zoom.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheelNative = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const { camera, bounds } = sceneRef.current;
      const rect = viewport.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const vbWidth = bounds.width / camera.zoom;
      const vbHeight = bounds.height / camera.zoom;
      const baseScale = Math.min(rect.width / vbWidth, rect.height / vbHeight);
      if (!Number.isFinite(baseScale) || baseScale <= 0) return;
      // Compensa o letterbox do preserveAspectRatio="xMidYMid meet".
      const offsetX = (rect.width - vbWidth * baseScale) / 2;
      const offsetY = (rect.height - vbHeight * baseScale) / 2;
      const pointerX =
        camera.centerX -
        vbWidth / 2 +
        (event.clientX - rect.left - offsetX) / baseScale;
      const pointerY =
        camera.centerY -
        vbHeight / 2 +
        (event.clientY - rect.top - offsetY) / baseScale;
      // Normaliza deltaMode (linhas/paginas) e limita o passo por evento.
      let delta = event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= rect.height;
      delta = Math.max(-240, Math.min(240, delta));
      const nextZoom = clampFloorZoom(camera.zoom * Math.exp(-delta * 0.0016));
      if (nextZoom === camera.zoom) return;
      userAdjustedRef.current = true;
      const ratio = camera.zoom / nextZoom;
      dispatch({
        type: "camera",
        centerX: pointerX - (pointerX - camera.centerX) * ratio,
        centerY: pointerY - (pointerY - camera.centerY) * ratio,
        zoom: nextZoom,
      });
    };
    viewport.addEventListener("wheel", onWheelNative, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheelNative);
  }, []);

  useEffect(() => {
    dispatch({ type: "select", tableId: selectedTableId });
  }, [selectedTableId]);

  // ---- Fit-to-floor (spec: a planta preenche a área útil) ------------------
  // Bounding box do CONTEÚDO real (mesas + objetos + áreas), não do canvas
  // persistido — plantas editadas num canvas grande não viram "folha vazia".
  const contentBox = useMemo(() => {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    const grow = (x: number, y: number, w: number, h: number) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    };
    for (const table of geometry.tables) {
      grow(table.x, table.y, table.width, table.height);
    }
    for (const object of geometry.objects) {
      grow(object.x, object.y, object.width, object.height);
    }
    for (const area of geometry.areas) {
      grow(area.x, area.y, area.width, area.height);
    }
    if (!Number.isFinite(minX)) {
      return { x: 0, y: 0, width: geometry.width, height: geometry.height };
    }
    // Padding operacional entre 24 e 48 conforme o tamanho do conteúdo.
    const pad = Math.min(48, Math.max(24, (maxX - minX) * 0.04));
    return {
      x: Math.max(0, minX - pad),
      y: Math.max(0, minY - pad),
      width: Math.min(geometry.width, maxX - minX + pad * 2),
      height: Math.min(geometry.height, maxY - minY + pad * 2),
    };
  }, [geometry]);

  // Zoom/pan manual do usuário é preservado; o auto-fit só governa até o
  // primeiro gesto (e volta a governar quando ele toca em "Enquadrar").
  const userAdjustedRef = useRef(false);

  const fitToContent = useCallback(() => {
    const zoom = clampFloorZoom(
      Math.min(
        scene.bounds.width / Math.max(1, contentBox.width),
        scene.bounds.height / Math.max(1, contentBox.height),
      ),
    );
    dispatch({
      type: "camera",
      centerX: contentBox.x + contentBox.width / 2,
      centerY: contentBox.y + contentBox.height / 2,
      zoom,
    });
  }, [contentBox, scene.bounds.width, scene.bounds.height]);

  // Padrão da casa: a página SEMPRE inicia em 70%, centrada no conteúdo.
  // "Enquadrar", 1:1 e os zooms ficam por conta do operador depois disso.
  const frameInitial = useCallback(() => {
    dispatch({
      type: "camera",
      centerX: contentBox.x + contentBox.width / 2,
      centerY: contentBox.y + contentBox.height / 2,
      zoom: clampFloorZoom(0.7),
    });
  }, [contentBox]);

  // O viewBox depende só do conteúdo (o SVG escala sozinho com o container),
  // então basta re-enquadrar quando a geometria muda e o usuário não navegou.
  useEffect(() => {
    if (!userAdjustedRef.current) frameInitial();
  }, [frameInitial]);

  useEffect(() => {
    telemetryVersionRef.current += 1;
    dispatch({ type: "telemetry", version: telemetryVersionRef.current });
  }, [telemetry]);

  useEffect(
    () => () => window.cancelAnimationFrame(panAnimationFrameRef.current),
    [],
  );

  const viewBox = floorCameraViewBox(scene);
  const viewBoxValue = `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`;
  const selectedTelemetry = scene.selectedTableId
    ? (telemetry.get(scene.selectedTableId) ?? null)
    : null;
  const selectedGeometry = scene.selectedTableId
    ? (geometry.tables.find((table) => table.id === scene.selectedTableId) ??
      null)
    : null;

  // Ancoragem do popover: projeta o TOPO da mesa (user space) para pixels da
  // viewport via getScreenCTM (respects viewBox, preserveAspectRatio and camera).
  // Recalculates when the camera or table changes, following pan and zoom.
  const [popoverPos, setPopoverPos] = useState<{
    x: number;
    y: number;
    below: boolean;
  } | null>(null);
  // Tracks the table frame by frame while the popover is open. It follows
  // camera animation, pan and zoom, and only renders after a meaningful move.
  useEffect(() => {
    if (!scene.selectedTableId) {
      setPopoverPos(null);
      return;
    }
    const tableId = scene.selectedTableId;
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
    // Measure immediately, even before the animation frame loop starts.
    let last = measure();
    if (last) setPopoverPos(last);
    let raf = 0;
    const tick = () => {
      const m = measure();
      if (
        m &&
        (!last ||
          Math.abs(m.x - last.x) > 0.5 ||
          Math.abs(m.y - last.y) > 0.5 ||
          m.below !== last.below)
      ) {
        last = m;
        setPopoverPos(m);
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [scene.selectedTableId]);

  // Seleção CONTROLADA pelo pai: a cena só reporta o clique; o reducer local
  // é sincronizado pelo efeito em [selectedTableId]. Sem isso, um clique que o
  // pai rejeita (ex.: modo "juntar mesas") deixaria a cena destacando a mesa B
  // enquanto o drawer/ações continuam na mesa A — e o inspector executaria
  // ações na mesa errada.
  const selectTable = useCallback(
    (tableId: string | null) => {
      onSelectTable(tableId);
    },
    [onSelectTable],
  );

  const closeInspector = useCallback(() => {
    const tableId = scene.selectedTableId;
    const trigger = tableId ? tableRefs.current.get(tableId) : null;
    if (tableId) suppressSelectionFocusRef.current = tableId;
    selectTable(null);
    window.requestAnimationFrame(() => {
      trigger?.focus({ preventScroll: true });
    });
  }, [scene.selectedTableId, selectTable]);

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

  function handleTableKeyDown(
    event: ReactKeyboardEvent<SVGGElement>,
    tableId: string,
  ) {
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
      onOpenTable(tableId);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      selectTable(null);
    }
  }

  const zoomTo = useCallback((zoom: number) => {
    userAdjustedRef.current = true;
    dispatch({ type: "zoom", zoom });
  }, []);

  const resetToFit = useCallback(() => {
    userAdjustedRef.current = false;
    fitToContent();
  }, [fitToContent]);

  // Botão "Ajustar" da toolbar (fora da cena) dispara o enquadramento.
  const lastFitNonceRef = useRef(0);
  useEffect(() => {
    if ((fitNonce ?? 0) > lastFitNonceRef.current) {
      lastFitNonceRef.current = fitNonce ?? 0;
      resetToFit();
    }
  }, [fitNonce, resetToFit]);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as Element;
    if (target.closest("[data-floor-table-id], button, a")) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scale = Math.min(
      viewport.clientWidth / viewBox.width,
      viewport.clientHeight / viewBox.height,
    );
    panRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      scale: Math.max(0.001, scale),
    };
    viewport.setPointerCapture(event.pointerId);
    viewport.dataset.panning = "true";
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const origin = panRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    userAdjustedRef.current = true;
    const deltaX = -(event.clientX - origin.x) / origin.scale;
    const deltaY = -(event.clientY - origin.y) / origin.scale;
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
        dispatch({
          type: "pan",
          deltaX: pending.deltaX,
          deltaY: pending.deltaY,
        });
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
      dispatch({
        type: "pan",
        deltaX: pending.deltaX,
        deltaY: pending.deltaY,
      });
    }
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
    const amount = 90 / scene.camera.zoom;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      userAdjustedRef.current = true;
      dispatch({ type: "pan", deltaX: -amount, deltaY: 0 });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      userAdjustedRef.current = true;
      dispatch({ type: "pan", deltaX: amount, deltaY: 0 });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      userAdjustedRef.current = true;
      dispatch({ type: "pan", deltaX: 0, deltaY: -amount });
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      userAdjustedRef.current = true;
      dispatch({ type: "pan", deltaX: 0, deltaY: amount });
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomTo(scene.camera.zoom + CAMERA_STEP);
    } else if (event.key === "-") {
      event.preventDefault();
      zoomTo(scene.camera.zoom - CAMERA_STEP);
    } else if (event.key === "0" || event.key === "Home") {
      event.preventDefault();
      resetToFit();
    }
  }

  const orderedTables = useMemo(
    () =>
      geometry.tables.slice().sort((left, right) => left.zIndex - right.zIndex),
    [geometry.tables],
  );

  return (
    <div
      ref={viewportRef}
      className={`salon-map-viewport salon-live-viewport${drawerOpen ? " has-drawer" : ""}`}
      data-floor-scene="svg"
      data-camera-x={scene.camera.centerX.toFixed(2)}
      data-camera-y={scene.camera.centerY.toFixed(2)}
      data-camera-zoom={scene.camera.zoom.toFixed(2)}
      data-telemetry-version={scene.telemetryVersion}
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
        className={`salon-live-scene zoom-${scene.camera.zoom < 0.95 ? "far" : scene.camera.zoom < 1.35 ? "mid" : "near"}`}
        data-floor-scene="svg-camera"
        data-camera-x={scene.camera.centerX.toFixed(2)}
        data-camera-y={scene.camera.centerY.toFixed(2)}
        data-camera-zoom={scene.camera.zoom.toFixed(2)}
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
            <text x={area.x + 18} y={area.y + 28}>
              {area.label}
            </text>
          </g>
        ))}

        {geometry.objects.map((object) => {
          const slim = object.width <= 30 || object.height <= 30;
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
              aria-label={`${object.label}${object.signal ? `, ${object.signal.detail}` : ""}`}
              role="img"
            >
              <rect
                x={-object.width / 2}
                y={-object.height / 2}
                width={object.width}
                height={object.height}
                rx={slim ? Math.min(object.width, object.height) / 2 : 14}
              />
              {!slim && architectureFor(object.type, object.width, object.height)}
              {!slim && (
                <>
                  <text
                    className="salon-live-object-title"
                    textAnchor="middle"
                    y={object.signal ? -3 : 4}
                  >
                    {object.label}
                  </text>
                  {object.signal && (
                    <text
                      className="salon-live-object-signal"
                      textAnchor="middle"
                      y={17}
                    >
                      {object.signal.value} · {object.signal.detail}
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}

        {/* Rastros do Fluxo: linha breve mesa→cozinha/caixa, sem loop. */}
        {(flowTrails ?? []).map((trail) => {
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
              x1={from.x + from.width / 2}
              y1={from.y + from.height / 2}
              x2={to.x + to.width / 2}
              y2={to.y + to.height / 2}
              aria-hidden="true"
            />
          );
        })}

        <g role="listbox" aria-label={t("floor.scene.tablesAria")}>
          {orderedTables.map((table, index) => {
            const info = telemetry.get(table.id);
            if (!info) return null;
            const selected = scene.selectedTableId === table.id;
            const radius =
              table.shape === "round"
                ? Math.min(table.width, table.height) / 2
                : 16;
            return (
              <g
                key={table.id}
                ref={(node) => {
                  if (node) tableRefs.current.set(table.id, node);
                  else tableRefs.current.delete(table.id);
                }}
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
                  dimmedTableIds.has(table.id) ? "is-dimmed" : "",
                  pulsingTableIds?.has(table.id) ? "is-flow-recent" : "",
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
                aria-label={`${t("floor.scene.tableAria", { name: info.name, status: info.statusLabel, capacity: info.capacity })}${info.occupied ? t("floor.scene.tableAriaOccupied", { elapsed: info.elapsedLabel, bill: info.billLabel }) : ""}`}
                tabIndex={
                  selected || (!scene.selectedTableId && index === 0) ? 0 : -1
                }
                onPointerDown={(event) => {
                  event.stopPropagation();
                  event.currentTarget.focus({ preventScroll: true });
                }}
                onPointerUp={(event) => event.stopPropagation()}
                onFocus={() => {
                  if (suppressSelectionFocusRef.current === table.id) {
                    suppressSelectionFocusRef.current = null;
                    return;
                  }
                  selectTable(table.id);
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  selectTable(table.id);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onOpenTable(table.id);
                }}
                onKeyDown={(event) => handleTableKeyDown(event, table.id)}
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
                  const StateIcon = STATE_ICONS[info.stateKey];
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
          })}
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
          onClick={() => zoomTo(scene.camera.zoom - CAMERA_STEP)}
          disabled={scene.camera.zoom <= FLOOR_CAMERA_MIN_ZOOM}
          aria-label={t("floor.scene.zoomOut")}
          title={t("floor.scene.zoomOut")}
        >
          <ZoomOut size={16} />
        </button>
        <button
          type="button"
          onClick={() => zoomTo(scene.camera.zoom + CAMERA_STEP)}
          disabled={scene.camera.zoom >= FLOOR_CAMERA_MAX_ZOOM}
          aria-label={t("floor.scene.zoomIn")}
          title={t("floor.scene.zoomIn")}
        >
          <ZoomIn size={16} />
        </button>
        <button
          type="button"
          onClick={() => zoomTo(1)}
          title={t("floor.scene.zoomHundred")}
          aria-label={t("floor.scene.zoomHundred")}
        >
          <span className="salon-live-camera-hundred">1:1</span>
        </button>
        {scene.selectedTableId && (
          <button
            type="button"
            onClick={() => {
              const target = geometry.tables.find(
                (table) => table.id === scene.selectedTableId,
              );
              if (!target) return;
              dispatch({
                type: "camera",
                centerX: target.x + target.width / 2,
                centerY: target.y + target.height / 2,
                zoom: Math.max(scene.camera.zoom, 1.2),
              });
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
          onClick={resetToFit}
          title={`${t("floor.scene.fit")} · ${Math.round(scene.camera.zoom * 100)}%`}
          aria-label={t("floor.scene.zoomAria", {
            percent: Math.round(scene.camera.zoom * 100),
          })}
        >
          <Maximize2 size={15} />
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
      {!dockOpen ? (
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
                    movement.tableId && onSelectTable(movement.tableId)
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
      )}

      <span
        id="salon-live-navigation-hint"
        className="salon-live-navigation-hint"
      >
        {t("floor.scene.navHint")}
      </span>
    </div>
  );
}
