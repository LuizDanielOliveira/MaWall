import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  FLOOR_CAMERA_STORAGE_VERSION,
  centerFloorTarget,
  ensureFloorTargetVisible,
  fitFloorCamera,
  floorCameraViewBox,
  floorViewportBucket,
  panFloorCameraByPixels,
  zoomFloorCameraAtPoint,
  type FloorCamera,
  type FloorSafeInsets,
  type FloorViewport,
  type FloorWorldRect,
} from "./floor-camera";

const STORAGE_PREFIX = "restaurant-os:floor-camera:v2";
const CAMERA_DURATION_MS = 320;

type StoredFloorCamera = {
  version: typeof FLOOR_CAMERA_STORAGE_VERSION;
  centerX: number;
  centerY: number;
  zoom: number;
};

function sameCamera(left: FloorCamera, right: FloorCamera) {
  return (
    Math.abs(left.centerX - right.centerX) < 0.01 &&
    Math.abs(left.centerY - right.centerY) < 0.01 &&
    Math.abs(left.zoom - right.zoom) < 0.001
  );
}

function validStoredCamera(value: unknown): value is StoredFloorCamera {
  if (!value || typeof value !== "object") return false;
  const camera = value as Partial<StoredFloorCamera>;
  return (
    camera.version === FLOOR_CAMERA_STORAGE_VERSION &&
    Number.isFinite(camera.centerX) &&
    Number.isFinite(camera.centerY) &&
    Number.isFinite(camera.zoom)
  );
}

function storageKey(identity: string, viewport: FloorViewport) {
  return `${STORAGE_PREFIX}:${identity}:${floorViewportBucket(viewport)}`;
}

function easeOutCubic(progress: number) {
  return 1 - (1 - progress) ** 3;
}

export function useFloorCamera(input: {
  contentBounds: FloorWorldRect;
  safeInsets?: Partial<FloorSafeInsets>;
  selectedBounds?: FloorWorldRect | null;
  storageIdentity: string;
}) {
  // Os chamadores podem reconstruir o objeto de entrada a cada render. Estas
  // versoes memoizadas preservam a identidade enquanto a geometria efetiva nao
  // muda, para que ajustar a camera nao dispare ciclos de efeito espurios.
  const contentBounds = useMemo(
    () => input.contentBounds,
    [
      input.contentBounds.height,
      input.contentBounds.width,
      input.contentBounds.x,
      input.contentBounds.y,
    ],
  );
  const safeInsets = useMemo(
    () => input.safeInsets,
    [
      input.safeInsets?.bottom,
      input.safeInsets?.left,
      input.safeInsets?.right,
      input.safeInsets?.top,
    ],
  );
  // A selected rectangle is often reconstructed by the SVG scene each frame.
  // Depending on that object restarted the 320ms tween on every camera commit.
  const {
    x: selectedX, y: selectedY, width: selectedWidth, height: selectedHeight,
  } = input.selectedBounds ?? {};
  const selectedBounds = useMemo(
    () => selectedX === undefined || selectedY === undefined ||
      selectedWidth === undefined || selectedHeight === undefined
      ? null
      : { x: selectedX, y: selectedY, width: selectedWidth, height: selectedHeight },
    [selectedX, selectedY, selectedWidth, selectedHeight],
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<FloorViewport>({
    width: 0,
    height: 0,
  });
  const initialCenter = {
    centerX: contentBounds.x + contentBounds.width / 2,
    centerY: contentBounds.y + contentBounds.height / 2,
    zoom: 1,
  };
  const [camera, setCamera] = useState<FloorCamera>(initialCenter);
  const cameraRef = useRef(camera);
  const animationFrameRef = useRef(0);
  const manuallyAdjustedRef = useRef(false);
  const activeStorageKeyRef = useRef("");
  const contentKey = `${contentBounds.x}:${contentBounds.y}:${contentBounds.width}:${contentBounds.height}`;
  cameraRef.current = camera;

  const commitCamera = useCallback((next: FloorCamera) => {
    cameraRef.current = next;
    setCamera((current) => (sameCamera(current, next) ? current : next));
  }, []);

  const animateCamera = useCallback(
    (target: FloorCamera, duration = CAMERA_DURATION_MS) => {
      window.cancelAnimationFrame(animationFrameRef.current);
      const start = cameraRef.current;
      const reduceMotion = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      if (reduceMotion || duration <= 0 || sameCamera(start, target)) {
        commitCamera(target);
        return;
      }

      const startedAt = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = easeOutCubic(progress);
        commitCamera({
          centerX: start.centerX + (target.centerX - start.centerX) * eased,
          centerY: start.centerY + (target.centerY - start.centerY) * eased,
          zoom: start.zoom + (target.zoom - start.zoom) * eased,
        });
        if (progress < 1) {
          animationFrameRef.current = window.requestAnimationFrame(tick);
        } else {
          animationFrameRef.current = 0;
        }
      };
      animationFrameRef.current = window.requestAnimationFrame(tick);
    },
    [commitCamera],
  );

  useEffect(
    () => () => window.cancelAnimationFrame(animationFrameRef.current),
    [],
  );

  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = {
        width: element.clientWidth,
        height: element.clientHeight,
      };
      if (next.width <= 0 || next.height <= 0) return;
      setViewport((current) =>
        current.width === next.width && current.height === next.height
          ? current
          : next,
      );
    };
    const queueMeasure = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };
    queueMeasure();
    const observer = new ResizeObserver(queueMeasure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, []);

  const fittedCamera = useMemo(
    () =>
      fitFloorCamera({
        content: contentBounds,
        viewport,
        insets: safeInsets,
      }),
    [contentKey, contentBounds, safeInsets, viewport],
  );

  useLayoutEffect(() => {
    if (viewport.width <= 0 || viewport.height <= 0) return;
    const key = storageKey(input.storageIdentity, viewport);
    if (activeStorageKeyRef.current !== key) {
      // Chave nova por dois motivos MUITO diferentes: a superficie acabou de
      // nascer (ref vazia) ou o viewport cruzou um limiar de balde no meio do
      // uso — o drawer de contexto tira ~20px de altura e o balde
      // "desktop"/"compact" vira exatamente em 520px. Tratar o segundo caso
      // como nascimento refazia o fit por cima de selecao e de zoom manual
      // (0.647 → 0.571 medido no gate, bombeando o zoom a cada abrir/fechar).
      // Superficie ja inicializada sem camera guardada no balde novo cai nas
      // regras normais logo abaixo: selecao traduz, ajuste manual sobrevive e
      // o resto segue o fit animado.
      const initialized = activeStorageKeyRef.current !== "";
      activeStorageKeyRef.current = key;
      let storedApplied = false;
      try {
        const parsed = JSON.parse(localStorage.getItem(key) ?? "null");
        if (validStoredCamera(parsed)) {
          manuallyAdjustedRef.current = true;
          commitCamera({
            centerX: parsed.centerX,
            centerY: parsed.centerY,
            zoom: parsed.zoom,
          });
          storedApplied = true;
        }
      } catch {
        // Persistência de câmera nunca pode bloquear o mapa.
      }
      if (storedApplied) return;
      if (!initialized) {
        manuallyAdjustedRef.current = false;
        commitCamera(fittedCamera);
        return;
      }
    }

    if (selectedBounds) {
      animateCamera(
        ensureFloorTargetVisible({
          camera: cameraRef.current,
          target: selectedBounds,
          viewport,
          insets: safeInsets,
        }),
      );
      return;
    }

    if (!manuallyAdjustedRef.current) {
      animateCamera(fittedCamera);
    }
  }, [
    animateCamera,
    commitCamera,
    contentKey,
    fittedCamera,
    safeInsets,
    selectedBounds,
    input.storageIdentity,
    viewport,
  ]);

  useEffect(() => {
    if (
      !manuallyAdjustedRef.current ||
      !activeStorageKeyRef.current ||
      viewport.width <= 0
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          activeStorageKeyRef.current,
          JSON.stringify({
            version: FLOOR_CAMERA_STORAGE_VERSION,
            centerX: camera.centerX,
            centerY: camera.centerY,
            zoom: camera.zoom,
          } satisfies StoredFloorCamera),
        );
      } catch {
        // Storage privado/cheio: a câmera continua funcional em memória.
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [camera, viewport.width]);

  const fitToContent = useCallback(
    (animate = true) => {
      manuallyAdjustedRef.current = false;
      if (activeStorageKeyRef.current) {
        try {
          localStorage.removeItem(activeStorageKeyRef.current);
        } catch {
          // Sem impacto funcional.
        }
      }
      if (animate) animateCamera(fittedCamera);
      else commitCamera(fittedCamera);
    },
    [animateCamera, commitCamera, fittedCamera],
  );

  const setManualCamera = useCallback(
    (next: FloorCamera, animate = false) => {
      manuallyAdjustedRef.current = true;
      if (animate) animateCamera(next);
      else {
        // A drag/wheel takes over immediately, even while a fit is animating.
        window.cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = 0;
        commitCamera(next);
      }
    },
    [animateCamera, commitCamera],
  );

  const zoomAtPoint = useCallback(
    (pointX: number, pointY: number, nextZoom: number) => {
      setManualCamera(
        zoomFloorCameraAtPoint({
          camera: cameraRef.current,
          viewport,
          pointX,
          pointY,
          nextZoom,
        }),
      );
    },
    [setManualCamera, viewport],
  );

  const panByPixels = useCallback(
    (deltaX: number, deltaY: number) => {
      setManualCamera(
        panFloorCameraByPixels(cameraRef.current, deltaX, deltaY),
      );
    },
    [setManualCamera],
  );

  const focusBounds = useCallback(
    (target: FloorWorldRect) => {
      setManualCamera(
        centerFloorTarget({
          camera: cameraRef.current,
          target,
          viewport,
          insets: safeInsets,
        }),
        true,
      );
    },
    [safeInsets, setManualCamera, viewport],
  );

  const viewBox = useMemo(
    () =>
      floorCameraViewBox(camera, {
        width: viewport.width || contentBounds.width,
        height: viewport.height || contentBounds.height,
      }),
    [camera, contentBounds.height, contentBounds.width, viewport],
  );

  return {
    viewportRef: viewportRef as RefObject<HTMLDivElement>,
    viewport,
    camera,
    fittedCamera,
    viewBox,
    fitToContent,
    focusBounds,
    panByPixels,
    setManualCamera,
    zoomAtPoint,
  };
}
